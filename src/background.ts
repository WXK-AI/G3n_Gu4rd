/**
 * Background Service Worker
 * Manages offscreen document for OCR processing
 */

let creatingOffscreen: Promise<void> | null = null;

/**
 * Create offscreen document if it doesn't exist
 */
async function ensureOffscreen(): Promise<void> {
    const existingContexts = await chrome.runtime.getContexts({
        contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
        documentUrls: [chrome.runtime.getURL('src/offscreen.html')],
    });

    if (existingContexts.length > 0) {
        return;
    }

    if (creatingOffscreen) {
        await creatingOffscreen;
        return;
    }

    creatingOffscreen = chrome.offscreen.createDocument({
        url: 'src/offscreen.html',
        reasons: [chrome.offscreen.Reason.DOM_PARSER],
        justification: 'Run ONNX OCR models which require DOM access',
    });

    await creatingOffscreen;
    creatingOffscreen = null;
}

/**
 * Run OCR on an image via offscreen document
 */
async function runOCR(imageBase64: string): Promise<string> {
    await ensureOffscreen();

    // Retry sending message up to 5 times (waitFor offscreen to be ready)
    for (let i = 0; i < 5; i++) {
        try {
            const response = await chrome.runtime.sendMessage({
                type: 'ocr',
                imageBase64,
            });
            return response?.text || '[OCR Error: No response]';
        } catch (e) {
            console.log(`[Background] Failed to send to offscreen (attempt ${i + 1}/5). Waiting...`);
            await new Promise(resolve => setTimeout(resolve, 500));
        }
    }

    return '[OCR Error: Communication failed - check console]';
}

// Listen for OCR requests from content script and logs from offscreen
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'runOCR' && sender.tab) {
        runOCR(message.imageBase64).then(text => {
            sendResponse({ text });
        }).catch(error => {
            sendResponse({ text: `[OCR Error: ${error.message}]` });
        });
        return true; // Keep channel open for async
    }

    if (message.type === 'benchmark') {
        ensureOffscreen().then(() => {
            chrome.runtime.sendMessage({ type: 'benchmark' }).then(response => {
                sendResponse(response);
            }).catch(error => {
                sendResponse({ results: { Error: error.message } });
            });
        });
        return true;
    }

    // Handle proxied logs from offscreen
    if (message.type === 'log') {
        const timestamp = new Date().toISOString().split('T')[1].slice(0, -1);
        const prefix = `[Offscreen ${timestamp}]`;
        if (message.level === 'error') {
            console.error(prefix, message.message);
        } else if (message.level === 'warn') {
            console.warn(prefix, message.message);
        } else {
            console.log(prefix, message.message);
        }
    }
});

console.log('[AI Prompt Reader] Background script loaded');

export { };
