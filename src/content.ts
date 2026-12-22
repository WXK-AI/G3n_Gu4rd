/**
 * Content script: follows the prompt box on Gemini and ChatGPT and picks up the files that are
 * attached there.
 */
import { extractKind, isTextFile, textPreview } from './files.ts';
import { debug, warn } from './log.ts';
import { PromptWatcher } from './prompt-watcher.ts';
import { MAX_EXTRACT_BYTES, type CapturedFile, type CurrentPrompt, type Message, type Platform } from './types.ts';

const GEMINI_INPUT_SELECTORS = [
    'rich-textarea [contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]',
    '.ql-editor[contenteditable="true"]',
    '[contenteditable="true"]',
];

const CHATGPT_INPUT_SELECTORS = [
    '#prompt-textarea',
    'textarea[data-id="root"]',
    'div[contenteditable="true"][data-slate-editor="true"]',
    'textarea[placeholder*="Message"]',
    'textarea[placeholder*="Send a message"]',
    '.ProseMirror[contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]',
];

const THUMBNAIL_PX = 96;

const platform: Platform = location.hostname === 'gemini.google.com' ? 'gemini' : 'chatgpt';
const selectors = platform === 'gemini' ? GEMINI_INPUT_SELECTORS : CHATGPT_INPUT_SELECTORS;

function findPromptBox(): HTMLElement | null {
    for (const selector of selectors) {
        for (const el of document.querySelectorAll<HTMLElement>(selector)) {
            if (el.isContentEditable || el instanceof HTMLTextAreaElement) return el;
        }
    }
    return null;
}

/** False in tabs that were open while the extension was updated or removed. */
function isExtensionAlive(): boolean {
    return !!chrome.runtime?.id;
}

function describePrompt(text: string): CurrentPrompt {
    return { text, timestamp: Date.now(), url: location.href, platform };
}

let savedText: string | null = null;

const watcher = new PromptWatcher(findPromptBox, text => {
    if (!isExtensionAlive()) {
        watcher.stop();
        return;
    }
    if (text === savedText) return;
    savedText = text;
    chrome.storage.local.set({ currentPrompt: describePrompt(text) })
        .catch(error => warn('Could not save the prompt:', error));
});

async function captureFile(file: File): Promise<void> {
    const kind = extractKind(file);
    const tooLarge = kind !== null && file.size > MAX_EXTRACT_BYTES;

    const captured: CapturedFile = {
        id: crypto.randomUUID(),
        name: file.name,
        type: file.type || 'application/octet-stream',
        size: file.size,
        lastModified: file.lastModified,
        preview: await createPreview(file).catch(() => null),
        extractedText: tooLarge ? 'Files over 40 MB are not read.' : null,
        ocrStatus: tooLarge ? 'error' : kind ? 'pending' : 'skipped',
        capturedAt: Date.now(),
    };

    const message: Message = {
        type: 'captureFile',
        file: captured,
        kind,
        dataUrl: kind && !tooLarge ? await readDataUrl(file) : null,
    };
    const response = await chrome.runtime.sendMessage(message);
    if (response?.error) throw new Error(response.error);
    debug('File captured');
}

async function createPreview(file: File): Promise<string | null> {
    if (extractKind(file) === 'image') return createThumbnail(file);
    if (isTextFile(file)) {
        const start = file.slice(0, 2000);
        return textPreview(await start.text(), start.size === file.size);
    }
    return null;
}

/** The popup shows 40 px previews, so whole images never need to be stored. */
async function createThumbnail(file: File): Promise<string> {
    const image = await createImageBitmap(file);
    try {
        const scale = Math.min(1, THUMBNAIL_PX / Math.max(image.width, image.height));
        const width = Math.max(1, Math.round(image.width * scale));
        const height = Math.max(1, Math.round(image.height * scale));
        const canvas = new OffscreenCanvas(width, height);
        canvas.getContext('2d')!.drawImage(image, 0, 0, width, height);
        return await readDataUrl(await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 }));
    } finally {
        image.close();
    }
}

function readDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

function captureFiles(list: FileList | null | undefined): void {
    if (!list?.length || !isExtensionAlive()) return;
    // Copied now, because the page may reset its file input before the first file is read
    const files = [...list];
    void (async () => {
        for (const file of files) {
            await captureFile(file).catch(error => warn('Could not capture a file:', error));
        }
    })();
}

document.addEventListener('change', e => {
    if (e.target instanceof HTMLInputElement && e.target.type === 'file') captureFiles(e.target.files);
}, true);
document.addEventListener('drop', e => captureFiles(e.dataTransfer?.files), true);
document.addEventListener('paste', e => captureFiles(e.clipboardData?.files), true);

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') watcher.refresh();
});
// The site can show a second box, for example to edit an earlier message, and later drop the first
document.addEventListener('focusin', () => watcher.refresh());

chrome.runtime.onMessage.addListener((message: Message, _sender, sendResponse) => {
    if (message.type === 'getPrompt') sendResponse(describePrompt(watcher.text()));
    return false;
});

watcher.start(document.body);
