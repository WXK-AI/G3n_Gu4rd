/**
 * Background service worker: owns the list of captured files and hands extraction work to the
 * offscreen page.
 */
import { FileStore } from './file-store.ts';
import { errorMessage, warn } from './log.ts';
import { hasOffscreen, sendToOffscreen } from './offscreen-host.ts';
import type { Message } from './types.ts';

const store = new FileStore(chrome.storage.local);

store.repair(hasOffscreen).catch(error => warn('Could not repair the file list:', error));

/**
 * Resolves once the offscreen page has accepted the work. The result comes back later as its own
 * message, which wakes this worker if Chrome has stopped it by then.
 */
async function captureFile({ file, kind, dataUrl }: Extract<Message, { type: 'captureFile' }>): Promise<void> {
    if (!await store.add(file) || !kind || !dataUrl) return;

    try {
        await store.update(file.id, { ocrStatus: 'processing' });
        await sendToOffscreen({ type: 'offscreen:extract', id: file.id, kind, dataUrl });
    } catch (error) {
        warn('Could not start text extraction:', error);
        await store.update(file.id, { ocrStatus: 'error', extractedText: errorMessage(error) });
    }
}

function handle(message: Message, sender: chrome.runtime.MessageSender): Promise<unknown> | null {
    switch (message.type) {
        case 'captureFile':
            return sender.tab ? captureFile(message) : null;
        case 'extractResult':
            return store.update(message.id, {
                ocrStatus: message.ok ? 'done' : 'error',
                extractedText: message.text,
            });
        case 'clearFiles':
            return store.clear();
        case 'benchmark':
            return sendToOffscreen({ type: 'offscreen:benchmark' });
        default:
            return null;
    }
}

chrome.runtime.onMessage.addListener((message: Message, sender, sendResponse) => {
    const work = handle(message, sender);
    if (!work) return false;
    work.then(
        result => sendResponse(result ?? { ok: true }),
        error => sendResponse({ error: errorMessage(error) }),
    );
    return true; // sendResponse is called later
});
