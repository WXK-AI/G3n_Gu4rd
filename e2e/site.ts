/** Stand-ins for the sites, and what a test does on them. */
import type { CapturedFile } from '../src/types.ts';
import { until, type Target } from './browser.ts';

const EXTRACT_TIMEOUT_MS = 30_000;

export const GEMINI = `<!doctype html><title>Stand-in for Gemini</title>
    <rich-textarea><div class="ql-editor" contenteditable="true" role="textbox"><p><br></p></div></rich-textarea>
    <input type="file" multiple>`;
export const CHATGPT = `<!doctype html><title>Stand-in for ChatGPT</title>
    <form><div id="prompt-textarea" class="ProseMirror" contenteditable="true"><p><br></p></div>
    <input type="file" multiple></form>`;

export const SCREENSHOT_LINES = [
    'Quarterly report for the Northern region',
    'Total revenue: $48,250 (up 12% from last year)',
    'Please review before Friday, 17 October',
];

/** Attaches one file through the page's file input. `blob` is an expression that runs in the page. */
export function attach(page: Target, name: string, type: string, blob: string): Promise<void> {
    return page.evaluate(`(async () => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([${blob}], ${JSON.stringify(name)}, { type: '${type}' }));
        const input = document.querySelector('input[type=file]');
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        input.value = ''; // What the sites do, so that the same file can be picked again
    })()`);
}

export const attachPdf = (page: Target, name: string, pdf: Buffer) =>
    attach(page, name, 'application/pdf', `Uint8Array.fromBase64
        ? Uint8Array.fromBase64('${pdf.toString('base64')}')
        : Uint8Array.from(atob('${pdf.toString('base64')}'), c => c.charCodeAt(0))`);

/** Attaches a picture of a window with a few lines of text in it. */
export const attachImage = (page: Target, name: string, width: number, height: number, lines: string[]) =>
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

export const storage = <T>(worker: Target, key: string) => worker.evaluate<T>(
    `chrome.storage.local.get('${key}').then(items => items['${key}'])`,
);

export const files = async (worker: Target) => await storage<CapturedFile[] | undefined>(worker, 'capturedFiles') ?? [];

/** Waits until a file is no longer waiting or being read. */
export const finished = (worker: Target, name: string, timeoutMs = EXTRACT_TIMEOUT_MS) => until(`${name} to be read`, async () => {
    const file = (await files(worker)).find(f => f.name === name);
    return file && ['done', 'error'].includes(file.ocrStatus) ? file : null;
}, timeoutMs);

/** Recognition may get a space or a dot wrong, which these tests are not about. */
export const onlyLetters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
