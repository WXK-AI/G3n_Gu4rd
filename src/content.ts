/**
 * Content Script - AI Prompt Reader
 * 
 * Detects user prompt text in REAL-TIME while typing in Gemini and ChatGPT.
 */

// Selectors for Gemini's input box
const GEMINI_INPUT_SELECTORS = [
    'rich-textarea [contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]',
    '.ql-editor[contenteditable="true"]',
    'rich-textarea',
    '[contenteditable="true"]',
];

// Selectors for ChatGPT's input box
const CHATGPT_INPUT_SELECTORS = [
    '#prompt-textarea',
    'textarea[data-id="root"]',
    'div[contenteditable="true"][data-slate-editor="true"]',
    'textarea[placeholder*="Message"]',
    'textarea[placeholder*="Send a message"]',
    '.ProseMirror[contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]',
];

interface CurrentPrompt {
    text: string;
    timestamp: number;
    url: string;
    platform: 'gemini' | 'chatgpt' | 'unknown';
}

let currentPrompt: CurrentPrompt | null = null;
let inputElement: HTMLElement | null = null;

/**
 * Detect which platform we're on
 */
function detectPlatform(): 'gemini' | 'chatgpt' | 'unknown' {
    const hostname = location.hostname.toLowerCase();
    if (hostname.includes('gemini.google.com')) {
        return 'gemini';
    }
    if (hostname.includes('chatgpt.com') || hostname.includes('chat.openai.com')) {
        return 'chatgpt';
    }
    return 'unknown';
}

/**
 * Get the appropriate selectors for current platform
 */
function getInputSelectors(): string[] {
    const platform = detectPlatform();
    if (platform === 'gemini') {
        return GEMINI_INPUT_SELECTORS;
    }
    if (platform === 'chatgpt') {
        return CHATGPT_INPUT_SELECTORS;
    }
    // Return all selectors as fallback
    return [...GEMINI_INPUT_SELECTORS, ...CHATGPT_INPUT_SELECTORS];
}

/**
 * Normalize text by collapsing whitespace
 */
function normalizeText(text: string | null): string {
    return String(text || '').replace(/\s+/g, ' ').trim();
}

/**
 * Find the input element
 */
function findInputElement(): HTMLElement | null {
    const selectors = getInputSelectors();
    for (const selector of selectors) {
        const el = document.querySelector(selector) as HTMLElement;
        if (el) {
            const isEditable = el.isContentEditable ||
                el.tagName.toLowerCase() === 'textarea' ||
                el.getAttribute('contenteditable') === 'true';
            if (isEditable) {
                return el;
            }
        }
    }
    return null;
}

/**
 * Get the current text from the input element
 */
function getInputText(element: HTMLElement): string {
    // For textarea
    if (element.tagName.toLowerCase() === 'textarea') {
        return normalizeText((element as HTMLTextAreaElement).value);
    }
    // For contenteditable
    if (element.isContentEditable) {
        return normalizeText(element.textContent || element.innerText);
    }
    return normalizeText(element.textContent);
}

/**
 * Update the current prompt and save to storage
 */
async function updateCurrentPrompt(): Promise<void> {
    if (!inputElement) {
        inputElement = findInputElement();
    }

    if (!inputElement) {
        return;
    }

    const text = getInputText(inputElement);
    const platform = detectPlatform();

    currentPrompt = {
        text,
        timestamp: Date.now(),
        url: location.href,
        platform,
    };

    try {
        await chrome.storage.local.set({
            currentPrompt,
            lastUpdated: Date.now(),
        });
        console.log(`[AI Prompt Reader] (${platform}) Prompt updated:`, text.slice(0, 50) + (text.length > 50 ? '...' : ''));
    } catch (error) {
        console.error('[AI Prompt Reader] Failed to save prompt:', error);
    }
}

/**
 * Attach input listeners to the input element
 */
function attachInputListeners(element: HTMLElement): void {
    const handleInput = () => {
        updateCurrentPrompt();
    };

    element.addEventListener('input', handleInput);
    element.addEventListener('keyup', handleInput);
    element.addEventListener('paste', handleInput);

    const observer = new MutationObserver(() => {
        updateCurrentPrompt();
    });

    observer.observe(element, {
        characterData: true,
        childList: true,
        subtree: true,
    });

    console.log(`[AI Prompt Reader] Attached listeners on ${detectPlatform()}`);
}

/**
 * Listen for messages from popup
 */
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === 'getPrompts') {
        const text = inputElement ? getInputText(inputElement) : '';
        sendResponse({
            currentPrompt: {
                text,
                timestamp: Date.now(),
                url: location.href,
                platform: detectPlatform(),
            },
        });
    }
    return true;
});

/**
 * Wait for and connect to the input element
 */
function connectToInput(): void {
    inputElement = findInputElement();

    if (inputElement) {
        attachInputListeners(inputElement);
        updateCurrentPrompt();
        return;
    }

    console.log('[AI Prompt Reader] Input not found, waiting...');

    const observer = new MutationObserver(() => {
        const el = findInputElement();
        if (el && el !== inputElement) {
            inputElement = el;
            attachInputListeners(inputElement);
            updateCurrentPrompt();
            console.log('[AI Prompt Reader] Input element found and connected');
        }
    });

    observer.observe(document.body, {
        childList: true,
        subtree: true,
    });
}

/**
 * Initialize
 */
function init(): void {
    const platform = detectPlatform();
    console.log(`[AI Prompt Reader] Loaded on ${platform}`);

    connectToInput();

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            connectToInput();
        }
    });
}

// Run when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
