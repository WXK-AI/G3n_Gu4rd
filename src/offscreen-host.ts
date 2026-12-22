/** Creates the offscreen page when it is needed and delivers messages to it. */
import type { Message } from './types.ts';

const PAGE = 'src/offscreen.html';
const SEND_ATTEMPTS = 20;
const RETRY_DELAY_MS = 250;

let creating: Promise<void> | null = null;

export async function hasOffscreen(): Promise<boolean> {
    const contexts = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType],
        documentUrls: [chrome.runtime.getURL(PAGE)],
    });
    return contexts.length > 0;
}

async function ensureOffscreen(): Promise<void> {
    if (await hasOffscreen()) return;

    // Chrome allows one offscreen page, so requests that arrive together share one creation.
    creating ??= chrome.offscreen.createDocument({
        url: PAGE,
        reasons: ['WORKERS', 'BLOBS'] as chrome.offscreen.Reason[],
        justification: 'Extract text from files the user attached, using bundled OCR models and a PDF worker.',
    }).finally(() => {
        // Also after a failure, so that the next request tries again
        creating = null;
    });
    await creating;
}

export async function sendToOffscreen<T>(message: Message): Promise<T> {
    await ensureOffscreen();
    for (let attempt = 1; ; attempt++) {
        try {
            return await chrome.runtime.sendMessage(message);
        } catch (error) {
            // The page exists before its script has added the listener
            const notReady = error instanceof Error && /Receiving end does not exist/i.test(error.message);
            if (!notReady || attempt === SEND_ATTEMPTS) throw error;
            await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
        }
    }
}
