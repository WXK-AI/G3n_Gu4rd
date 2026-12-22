/**
 * Offscreen page: extracts text from files. It exists because a service worker can't use the GPU,
 * canvas and worker APIs that this needs.
 */
import { errorMessage, warn } from './log.ts';
import { readImage, runBenchmark } from './ocr.ts';
import { readPdf } from './pdf.ts';
import { createSerialQueue } from './serial-queue.ts';
import type { ExtractKind, Message } from './types.ts';

// The models can only do one thing at a time, and a benchmark replaces the loaded models
const enqueue = createSerialQueue();

async function extract(id: string, kind: ExtractKind, dataUrl: string): Promise<void> {
    let result: { ok: boolean; text: string };
    try {
        result = { ok: true, text: await (kind === 'pdf' ? readPdf(dataUrl) : readImage(dataUrl)) };
    } catch (error) {
        warn('Text extraction failed:', error);
        result = { ok: false, text: errorMessage(error) };
    }
    const message: Message = { type: 'extractResult', id, ...result };
    await chrome.runtime.sendMessage(message);
}

chrome.runtime.onMessage.addListener((message: Message, _sender, sendResponse) => {
    if (message.type === 'offscreen:extract') {
        enqueue(() => extract(message.id, message.kind, message.dataUrl))
            .catch(error => warn('Could not return the extracted text:', error));
        sendResponse({ ok: true });
        return false;
    }
    if (message.type === 'offscreen:benchmark') {
        enqueue(runBenchmark).then(
            results => sendResponse({ results }),
            error => sendResponse({ error: errorMessage(error) }),
        );
        return true; // sendResponse is called later
    }
    return false;
});
