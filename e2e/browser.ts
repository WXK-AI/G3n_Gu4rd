/** Starts Chrome with the built extension and drives it over the DevTools protocol. */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const DIST = resolve(import.meta.dirname, '../dist');
const COMMAND_TIMEOUT_MS = 30_000;

type Params = Record<string, unknown>;
type Handler = (params: any, sessionId?: string) => void;

export async function until<T>(what: string, check: () => Promise<T> | T, timeoutMs = 10_000): Promise<NonNullable<T>> {
    const end = Date.now() + timeoutMs;
    for (;;) {
        const value = await check();
        if (value) return value;
        if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
        await new Promise(done => setTimeout(done, 100));
    }
}

/** One attached page or worker. */
export class Target {
    #browser: Browser;
    readonly targetId: string;
    readonly sessionId: string;

    constructor(browser: Browser, targetId: string, sessionId: string) {
        this.#browser = browser;
        this.targetId = targetId;
        this.sessionId = sessionId;
    }

    send(method: string, params: Params = {}): Promise<any> {
        return this.#browser.send(method, params, this.sessionId);
    }

    /** Listeners that the content script has on an element. The page's own are not counted. */
    async countContentScriptListeners(selector: string): Promise<number> {
        const { result } = await this.send('Runtime.evaluate', {
            expression: `document.querySelector('${selector}')`,
            contextId: this.#browser.contentScriptOf(this.sessionId),
        });
        const { listeners } = await this.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
        return listeners.length;
    }

    /** Runs an expression and returns its value, or throws what it threw. */
    async evaluate<T>(expression: string): Promise<T> {
        const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
            expression, awaitPromise: true, returnByValue: true, userGesture: true,
        });
        if (exceptionDetails) {
            throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        }
        return result.value;
    }
}

export class Browser {
    #process: ChildProcess;
    #profile: string;
    #socket: WebSocket;
    #nextId = 1;
    #waiting = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
    #handlers = new Map<string, Handler[]>();
    #contentScripts = new Map<string, number>();
    /** Errors that extension pages and the worker reported. */
    readonly extensionErrors: string[] = [];

    private constructor(process: ChildProcess, profile: string, socket: WebSocket) {
        this.#process = process;
        this.#profile = profile;
        this.#socket = socket;
        socket.addEventListener('message', event => this.#receive(JSON.parse(String(event.data))));
    }

    /**
     * `CHROME_PATH` has to be Chromium or Chrome for Testing: the branded Chrome no longer takes
     * `--load-extension`.
     */
    static async launch(extraFlags: string[] = []): Promise<Browser> {
        const executable = process.env.CHROME_PATH;
        if (!executable) throw new Error('Set CHROME_PATH to a Chromium or Chrome for Testing executable.');

        const profile = await mkdtemp(join(tmpdir(), 'prompt-reader-'));
        const child = spawn(executable, [
            '--headless=new',
            '--no-first-run',
            '--no-default-browser-check',
            '--remote-debugging-port=0',
            // The default screen is so small that Chrome shortens the popup
            '--screen-info={1600x1200}',
            '--window-size=1280,1000',
            // Every page is served by the test, so a request that gets out would be a fault
            '--host-resolver-rules=MAP * ~NOTFOUND',
            `--user-data-dir=${profile}`,
            `--disable-extensions-except=${DIST}`,
            `--load-extension=${DIST}`,
            ...(process.env.CI ? ['--no-sandbox'] : []),
            ...extraFlags,
            'about:blank',
        ], { stdio: ['ignore', 'ignore', 'pipe'] });

        let log = '';
        const url = await new Promise<string>((found, failed) => {
            const timer = setTimeout(() => failed(new Error(`The browser did not start:\n${log}`)), 30_000);
            child.stderr!.on('data', chunk => {
                log += chunk;
                const match = /DevTools listening on (ws:\S+)/.exec(log);
                if (match) {
                    clearTimeout(timer);
                    found(match[1]);
                }
            });
            child.on('error', failed);
            child.on('exit', code => failed(new Error(`The browser exited with code ${code}:\n${log}`)));
        });

        const socket = new WebSocket(url);
        await new Promise((open, failed) => {
            socket.addEventListener('open', open);
            socket.addEventListener('error', () => failed(new Error('Could not connect to the browser')));
        });

        const browser = new Browser(child, profile, socket);
        browser.#recordErrors();
        browser.on('Runtime.executionContextCreated', ({ context }, sessionId) => {
            if (sessionId && context.auxData?.type === 'isolated' && context.origin.startsWith('chrome-extension://')) {
                browser.#contentScripts.set(sessionId, context.id);
            }
        });
        browser.#watchOffscreenPages();
        await browser.send('Target.setDiscoverTargets', { discover: true });
        return browser;
    }

    async close(): Promise<void> {
        const exited = new Promise(done => this.#process.once('exit', done));
        await this.send('Browser.close').catch(() => this.#process.kill());
        await exited;
        await rm(this.#profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }

    send(method: string, params: Params = {}, sessionId?: string): Promise<any> {
        const id = this.#nextId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.#waiting.delete(id);
                reject(new Error(`${method} did not answer`));
            }, COMMAND_TIMEOUT_MS);
            this.#waiting.set(id, { resolve, reject, timer });
            this.#socket.send(JSON.stringify({ id, method, params, sessionId }));
        });
    }

    on(event: string, handler: Handler): void {
        this.#handlers.set(event, [...this.#handlers.get(event) ?? [], handler]);
    }

    contentScriptOf(sessionId: string): number {
        const contextId = this.#contentScripts.get(sessionId);
        if (contextId === undefined) throw new Error('The content script is not running in this tab.');
        return contextId;
    }

    async targets(): Promise<{ targetId: string; type: string; url: string }[]> {
        return (await this.send('Target.getTargets', { filter: [{}] })).targetInfos;
    }

    async attach(targetId: string): Promise<Target> {
        const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
        const target = new Target(this, targetId, sessionId);
        await target.send('Runtime.enable');
        await target.send('Log.enable').catch(() => {}); // Not available in every kind of target
        return target;
    }

    /** Waits for a target whose address contains the text, and attaches to it. */
    async waitForTarget(urlPart: string): Promise<Target> {
        const { targetId } = await until(`a target at ${urlPart}`,
            async () => (await this.targets()).find(target => target.url.includes(urlPart)));
        return this.attach(targetId);
    }

    /** Opens a tab in which every web request is answered with this page. */
    async openSite(url: string, html: string): Promise<Target> {
        const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' });
        const page = await this.attach(targetId);
        this.on('Fetch.requestPaused', ({ requestId }, sessionId) => {
            if (sessionId !== page.sessionId) return;
            page.send('Fetch.fulfillRequest', {
                requestId,
                responseCode: 200,
                responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
                body: Buffer.from(html).toString('base64'),
            }).catch(() => {});
        });
        await page.send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });
        await page.send('Page.enable');
        await page.send('Page.navigate', { url });
        await until(`${url} to load`, () => page.evaluate<boolean>(
            'location.protocol === "https:" && document.readyState === "complete"',
        ));
        return page;
    }

    #receive(message: any): void {
        const waiting = this.#waiting.get(message.id);
        if (waiting) {
            this.#waiting.delete(message.id);
            clearTimeout(waiting.timer);
            if (message.error) waiting.reject(new Error(message.error.message));
            else waiting.resolve(message.result);
            return;
        }
        for (const handler of this.#handlers.get(message.method) ?? []) handler(message.params, message.sessionId);
    }

    /** The extension opens these itself, so the errors in them are only seen by attaching at once. */
    #watchOffscreenPages(): void {
        const seen = new Set<string>();
        const watch: Handler = ({ targetInfo: { targetId, url } }) => {
            if (seen.has(targetId) || !url.endsWith('/src/offscreen.html')) return;
            seen.add(targetId);
            this.attach(targetId).catch(() => {});
        };
        this.on('Target.targetCreated', watch);
        this.on('Target.targetInfoChanged', watch);
    }

    #recordErrors(): void {
        const isExtension = (url: string | undefined) => !!url?.startsWith('chrome-extension://');

        this.on('Runtime.exceptionThrown', ({ exceptionDetails: details }) => {
            const url = details.url ?? details.stackTrace?.callFrames[0]?.url;
            if (isExtension(url)) this.extensionErrors.push(details.exception?.description ?? details.text);
        });
        this.on('Runtime.consoleAPICalled', ({ type, args, stackTrace }) => {
            if ((type === 'error' || type === 'warning') && isExtension(stackTrace?.callFrames[0]?.url)) {
                this.extensionErrors.push(args.map((arg: any) => arg.value ?? arg.description).join(' '));
            }
        });
        this.on('Log.entryAdded', ({ entry }) => {
            if (entry.level === 'error' && isExtension(entry.url)) this.extensionErrors.push(entry.text);
        });
    }
}
