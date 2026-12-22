/**
 * Loads the built extension in a real browser and uses it on stand-ins for the Gemini and ChatGPT
 * pages. It doesn't contact the real sites, so it can't notice when they change.
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { Browser, until, type Target } from './browser.ts';
import { createPdf } from './pdf.ts';
import {
    CHATGPT, GEMINI, SCREENSHOT_LINES,
    attachImage, attachPdf, files, finished, onlyLetters, storage,
} from './site.ts';

const OUTPUT = resolve(import.meta.dirname, '../e2e-output');
const EXTRACT_TIMEOUT_MS = 30_000;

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

test('follows the prompt and keeps its line breaks', async () => {
    for (const [page, url] of [[gemini, 'https://gemini.google.com/app'], [chatgpt, 'https://chatgpt.com/']] as const) {
        await page.send('Page.bringToFront');
        await page.evaluate(`document.querySelector('[contenteditable]').focus()`);
        await page.send('Input.insertText', { text: 'First line' });
        await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        await page.send('Input.insertText', { text: 'Second line' });

        const prompt = await until(`the prompt on ${url}`, async () => {
            const saved = await storage<{ text: string; url: string } | undefined>(worker, 'currentPrompt');
            return saved?.url === url && saved.text.includes('Second line') ? saved : null;
        });
        assert.equal(prompt.text, 'First line\nSecond line');
    }
});

test('switching tabs many times adds no listeners', async () => {
    const countListeners = () => gemini.countContentScriptListeners('.ql-editor');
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
        (await storage<{ text: string } | undefined>(worker, 'currentPrompt'))?.text === 'After the swap');
});

test('reads the text of a full-size screenshot', async () => {
    await attachImage(gemini, 'screenshot.png', 1920, 1080, SCREENSHOT_LINES);
    const file = await finished(worker, 'screenshot.png');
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
    const file = await finished(worker, 'report.pdf');
    assert.equal(file.ocrStatus, 'done', file.extractedText ?? '');
    assert.equal(file.extractedText, '[Page 1]\nInvoice 2041 (final)\nDue on 5 March\n\n[Page 2]\n你好世界');
});

test('says when a PDF is damaged', async () => {
    await attachPdf(chatgpt, 'damaged.pdf', Buffer.from('%PDF-1.4 this is not a PDF'));
    assert.equal((await finished(worker, 'damaged.pdf')).ocrStatus, 'error');
});

test('keeps every file when two tabs attach at the same time, with the right text', async () => {
    await worker.evaluate(`chrome.storage.local.set({ capturedFiles: [] })`);
    const words = ['ALPHA', 'BRAVO', 'CHARLIE', 'DELTA', 'ECHO', 'FOXTROT'];
    await Promise.all(words.map((word, i) =>
        attachImage(i % 2 ? gemini : chatgpt, `${word}.png`, 640, 480, [`Picture ${word} here`])));

    for (const word of words) {
        const file = await finished(worker, `${word}.png`);
        assert.equal(onlyLetters(file.extractedText!), onlyLetters(`Picture ${word} here`));
    }
    assert.equal((await files(worker)).length, words.length);
});

test('recovers when the offscreen page could not be started', async () => {
    await worker.evaluate(`(async () => {
        await chrome.offscreen.closeDocument();
        globalThis.realCreate = chrome.offscreen.createDocument;
        chrome.offscreen.createDocument = () => Promise.reject(new Error('Simulated failure'));
    })()`);
    await attachImage(gemini, 'retry.png', 640, 480, ['Second attempt works']);
    assert.equal((await finished(worker, 'retry.png')).extractedText, 'Simulated failure');
    browser.extensionErrors.splice(0); // The warning about the simulated failure

    await worker.evaluate(`chrome.offscreen.createDocument = globalThis.realCreate, undefined`);
    await attachImage(gemini, 'retry.png', 640, 480, ['Second attempt works']);
    await until('the second attempt', async () =>
        (await files(worker)).some(f => f.name === 'retry.png' && f.ocrStatus === 'done'), EXTRACT_TIMEOUT_MS);
});

test('the popup shows the prompt and files, runs the benchmark and clears the list', async () => {
    await gemini.send('Page.bringToFront');
    await worker.evaluate(`chrome.action.openPopup()`);
    const popup = await browser.waitForTarget('/popup/popup.html');
    const text = (selector: string) =>
        popup.evaluate<string>(`document.querySelector('${selector}')?.innerText ?? ''`);

    await until('the prompt in the popup', async () => await text('.prompt-text') === 'After the swap');
    assert.match(await text('#files-list'), /retry\.png[\s\S]*Second attempt works/);
    const { data } = await popup.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(resolve(OUTPUT, 'popup.png'), Buffer.from(data, 'base64'));

    const size = await popup.evaluate<Record<string, number>>(`(() => {
        const { scrollWidth, scrollHeight } = document.documentElement;
        return { innerWidth, innerHeight, scrollWidth, scrollHeight, body: document.body.offsetHeight };
    })()`);
    console.log('Popup size:', JSON.stringify(size));
    assert.ok(size.scrollWidth <= size.innerWidth && size.scrollHeight <= size.innerHeight, 'nothing is cut off');

    await popup.evaluate(`document.querySelector('#benchmark-btn').click()`);
    const results = await until('the benchmark', () => text('#benchmark-results'), EXTRACT_TIMEOUT_MS);
    console.log(`Benchmark:\n${results}`);
    assert.match(results, /^WASM: Load \d+ ms, read \d+ ms$/m);

    await popup.evaluate(`document.querySelector('#clear-files-btn').click()`);
    await until('the list to be empty', async () => (await files(worker)).length === 0);
    assert.equal(await popup.evaluate(`document.querySelector('#files-section').classList.contains('hidden')`), true);
});

test('reads images again after a benchmark', async () => {
    await attachImage(chatgpt, 'after.png', 640, 480, ['Still working fine']);
    assert.equal(onlyLetters((await finished(worker, 'after.png')).extractedText!), 'stillworkingfine');
});

test('no extension page or worker reported an error', () => {
    // The damaged PDF is reported on purpose
    assert.deepEqual(browser.extensionErrors.filter(error => !/Text extraction failed: InvalidPDF/.test(error)), []);
});
