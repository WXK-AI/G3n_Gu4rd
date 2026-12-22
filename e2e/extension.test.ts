/**
 * Loads the built extension in a real browser and uses it on stand-ins for the Gemini and ChatGPT
 * pages. It doesn't contact the real sites, so it can't notice when they change.
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import type { CapturedFile } from '../src/types.ts';
import { Browser, until, type Target } from './browser.ts';
import { createPdf } from './pdf.ts';

const OUTPUT = resolve(import.meta.dirname, '../e2e-output');
const EXTRACT_TIMEOUT_MS = 30_000;

const GEMINI = `<!doctype html><title>Stand-in for Gemini</title>
    <rich-textarea><div class="ql-editor" contenteditable="true" role="textbox"><p><br></p></div></rich-textarea>
    <input type="file" multiple>`;
const CHATGPT = `<!doctype html><title>Stand-in for ChatGPT</title>
    <form><div id="prompt-textarea" class="ProseMirror" contenteditable="true"><p><br></p></div>
    <input type="file" multiple></form>`;

const SCREENSHOT_LINES = [
    'Quarterly report for the Northern region',
    'Total revenue: $48,250 (up 12% from last year)',
    'Please review before Friday, 17 October',
];

let browser: Browser;
let worker: Target;
let gemini: Target;
let chatgpt: Target;

before(async () => {
    await mkdir(OUTPUT, { recursive: true });
    browser = await Browser.launch();
    worker = await browser.waitForTarget('/service-worker-loader.js');
    gemini = await browser.openSite('https://gemini.google.com/app', GEMINI);
    chatgpt = await browser.openSite('https://chatgpt.com/', CHATGPT);
});

after(() => browser?.close());

const storage = <T>(key: string) => worker.evaluate<T>(
    `chrome.storage.local.get('${key}').then(items => items['${key}'])`,
);
const files = async () => await storage<CapturedFile[] | undefined>('capturedFiles') ?? [];

/** Attaches one file through the page's file input. `blob` is an expression that runs in the page. */
function attach(page: Target, name: string, type: string, blob: string): Promise<void> {
    return page.evaluate(`(async () => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([${blob}], ${JSON.stringify(name)}, { type: '${type}' }));
        const input = document.querySelector('input[type=file]');
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        input.value = ''; // What the sites do, so that the same file can be picked again
    })()`);
}

const attachPdf = (page: Target, name: string, pdf: Buffer) =>
    attach(page, name, 'application/pdf', `Uint8Array.fromBase64
        ? Uint8Array.fromBase64('${pdf.toString('base64')}')
        : Uint8Array.from(atob('${pdf.toString('base64')}'), c => c.charCodeAt(0))`);

/** Attaches a picture of a window with a few lines of text in it. */
const attachImage = (page: Target, name: string, width: number, height: number, lines: string[]) =>
    attach(page, name, 'image/png', `await (() => {
        const canvas = new OffscreenCanvas(${width}, ${height});
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, ${width}, ${height});
        ctx.fillStyle = '#202124';
        ctx.font = '20px sans-serif';
        ${JSON.stringify(lines)}.forEach((line, i) => ctx.fillText(line, 120, 200 + i * 48));
        return canvas.convertToBlob({ type: 'image/png' });
    })()`);

const finished = (name: string) => until(`${name} to be read`, async () => {
    const file = (await files()).find(f => f.name === name);
    return file && ['done', 'error'].includes(file.ocrStatus) ? file : null;
}, EXTRACT_TIMEOUT_MS);

const onlyLetters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

test('follows the prompt and keeps its line breaks', async () => {
    for (const [page, url] of [[gemini, 'https://gemini.google.com/app'], [chatgpt, 'https://chatgpt.com/']] as const) {
        await page.send('Page.bringToFront');
        await page.evaluate(`document.querySelector('[contenteditable]').focus()`);
        await page.send('Input.insertText', { text: 'First line' });
        await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        await page.send('Input.insertText', { text: 'Second line' });

        const prompt = await until(`the prompt on ${url}`, async () => {
            const saved = await storage<{ text: string; url: string } | undefined>('currentPrompt');
            return saved?.url === url && saved.text.includes('Second line') ? saved : null;
        });
        assert.equal(prompt.text, 'First line\nSecond line');
    }
});

test('switching tabs many times adds no listeners', async () => {
    const countListeners = async () => {
        const { result } = await gemini.send('Runtime.evaluate', { expression: `document.querySelector('.ql-editor')` });
        const { listeners } = await gemini.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
        return listeners.length;
    };
    const atStart = await countListeners();
    assert.ok(atStart > 0, 'the extension listens to the prompt box');

    for (let i = 0; i < 25; i++) {
        await chatgpt.send('Page.bringToFront');
        await gemini.send('Page.bringToFront');
    }
    await gemini.evaluate(`for (let i = 0; i < 25; i++) document.dispatchEvent(new Event('visibilitychange'))`);
    assert.equal(await countListeners(), atStart);
});

test('follows the prompt box after the site replaces it', async () => {
    await gemini.evaluate(`(() => {
        document.querySelector('rich-textarea').remove();
        const box = document.createElement('rich-textarea');
        box.innerHTML = '<div class="ql-editor" contenteditable="true" role="textbox"><p>After the swap</p></div>';
        document.body.prepend(box);
    })()`);
    await until('the new prompt box', async () =>
        (await storage<{ text: string } | undefined>('currentPrompt'))?.text === 'After the swap');
});

test('reads the text of a full-size screenshot', async () => {
    await attachImage(gemini, 'screenshot.png', 1920, 1080, SCREENSHOT_LINES);
    const file = await finished('screenshot.png');
    console.log(`Text read from the screenshot:\n${file.extractedText}`);
    assert.equal(file.ocrStatus, 'done', file.extractedText ?? '');
    const lines = file.extractedText!.split('\n');
    assert.deepEqual(lines.map(onlyLetters), SCREENSHOT_LINES.map(onlyLetters));
    assert.match(file.preview!, /^data:image\/webp/);
    assert.ok(file.preview!.length < 20_000, 'only a small thumbnail is stored');
});

test('reads PDFs, also Chinese ones without an embedded font', async () => {
    await attachPdf(chatgpt, 'report.pdf', createPdf([
        { font: 'Helvetica', lines: ['Invoice 2041 (final)', 'Due on 5 March'] },
        { font: 'STSong-Light', lines: ['你好世界'] },
    ]));
    const file = await finished('report.pdf');
    assert.equal(file.ocrStatus, 'done', file.extractedText ?? '');
    assert.equal(file.extractedText, '[Page 1]\nInvoice 2041 (final)\nDue on 5 March\n\n[Page 2]\n你好世界');
});

test('says when a PDF is damaged', async () => {
    await attachPdf(chatgpt, 'damaged.pdf', Buffer.from('%PDF-1.4 this is not a PDF'));
    assert.equal((await finished('damaged.pdf')).ocrStatus, 'error');
});

test('keeps every file when two tabs attach at the same time, with the right text', async () => {
    await worker.evaluate(`chrome.storage.local.set({ capturedFiles: [] })`);
    const words = ['ALPHA', 'BRAVO', 'CHARLIE', 'DELTA', 'ECHO', 'FOXTROT'];
    await Promise.all(words.map((word, i) =>
        attachImage(i % 2 ? gemini : chatgpt, `${word}.png`, 640, 480, [`Picture ${word} here`])));

    for (const word of words) {
        const file = await finished(`${word}.png`);
        assert.equal(onlyLetters(file.extractedText!), onlyLetters(`Picture ${word} here`));
    }
    assert.equal((await files()).length, words.length);
});

test('recovers when the offscreen page could not be started', async () => {
    await worker.evaluate(`(async () => {
        await chrome.offscreen.closeDocument();
        globalThis.realCreate = chrome.offscreen.createDocument;
        chrome.offscreen.createDocument = () => Promise.reject(new Error('Simulated failure'));
    })()`);
    await attachImage(gemini, 'retry.png', 640, 480, ['Second attempt works']);
    assert.equal((await finished('retry.png')).extractedText, 'Simulated failure');
    browser.extensionErrors.splice(0); // The warning about the simulated failure

    await worker.evaluate(`chrome.offscreen.createDocument = globalThis.realCreate, undefined`);
    await attachImage(gemini, 'retry.png', 640, 480, ['Second attempt works']);
    await until('the second attempt', async () =>
        (await files()).some(f => f.name === 'retry.png' && f.ocrStatus === 'done'), EXTRACT_TIMEOUT_MS);
});

test('the popup shows the prompt and files, runs the benchmark and clears the list', async () => {
    await gemini.send('Page.bringToFront');
    await worker.evaluate(`chrome.action.openPopup()`);
    const popup = await browser.waitForTarget('/popup/popup.html');
    const text = (selector: string) =>
        popup.evaluate<string>(`document.querySelector('${selector}')?.innerText ?? ''`);

    await until('the prompt in the popup', async () => await text('.prompt-text') === 'After the swap');
    assert.match(await text('#files-list'), /retry\.png[\s\S]*Second attempt works/);
    assert.deepEqual(
        await popup.evaluate(`[document.documentElement.scrollWidth <= innerWidth, document.documentElement.scrollHeight <= innerHeight]`),
        [true, true], 'nothing is cut off',
    );
    const { data } = await popup.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(resolve(OUTPUT, 'popup.png'), Buffer.from(data, 'base64'));

    await popup.evaluate(`document.querySelector('#benchmark-btn').click()`);
    const results = await until('the benchmark', () => text('#benchmark-results'), EXTRACT_TIMEOUT_MS);
    console.log(`Benchmark:\n${results}`);
    assert.match(results, /^WASM: Load \d+ ms, read \d+ ms$/m);

    await popup.evaluate(`document.querySelector('#clear-files-btn').click()`);
    await until('the list to be empty', async () => (await files()).length === 0);
    assert.equal(await popup.evaluate(`document.querySelector('#files-section').classList.contains('hidden')`), true);
});

test('reads images again after a benchmark', async () => {
    await attachImage(chatgpt, 'after.png', 640, 480, ['Still working fine']);
    assert.equal(onlyLetters((await finished('after.png')).extractedText!), 'stillworkingfine');
});

test('no extension page or worker reported an error', () => {
    // The damaged PDF is reported on purpose
    assert.deepEqual(browser.extensionErrors.filter(error => !/Text extraction failed: InvalidPDF/.test(error)), []);
});
