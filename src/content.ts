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

interface CapturedFile {
    name: string;
    type: string;
    size: number;
    lastModified: number;
    preview: string | null; // base64 for images, text snippet for text files
    extractedText: string | null; // OCR extracted text
    ocrStatus: 'pending' | 'processing' | 'done' | 'error' | 'skipped';
    capturedAt: number;
}

let currentPrompt: CurrentPrompt | null = null;
let inputElement: HTMLElement | null = null;
let capturedFiles: CapturedFile[] = [];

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
 * Format file size for display
 */
function formatFileSize(bytes: number): string {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

/**
 * Read file and generate preview
 */
async function readFilePreview(file: File): Promise<string | null> {
    return new Promise((resolve) => {
        // For images, create base64 preview
        if (file.type.startsWith('image/')) {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(file);
            return;
        }

        // For text files, read first 500 chars
        if (file.type.startsWith('text/') || file.name.match(/\.(txt|md|json|js|ts|py|html|css|xml|csv)$/i)) {
            const reader = new FileReader();
            reader.onload = () => {
                const text = reader.result as string;
                resolve(text.slice(0, 500) + (text.length > 500 ? '...' : ''));
            };
            reader.onerror = () => resolve(null);
            reader.readAsText(file.slice(0, 1000));
            return;
        }

        // For PDFs, read as DataURL (base64) for processing
        if (file.type === 'application/pdf' || file.name.match(/\.pdf$/i)) {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(file);
            return;
        }

        resolve(null);
    });
}

/**
 * Process and store a captured file
 */
async function captureFile(file: File): Promise<void> {
    // Avoid duplicates by checking name and size
    const exists = capturedFiles.some(
        f => f.name === file.name && f.size === file.size
    );
    if (exists) return;

    const preview = await readFilePreview(file);
    const isImage = file.type.startsWith('image/');

    const capturedFile: CapturedFile = {
        name: file.name,
        type: file.type || 'application/octet-stream',
        size: file.size,
        lastModified: file.lastModified,
        preview: file.type === 'application/pdf' ? null : preview, // DB quota optimization: Don't store PDF Base64
        extractedText: null,
        ocrStatus: (isImage || file.type === 'application/pdf') && preview ? 'pending' : 'skipped',
        capturedAt: Date.now(),
    };

    capturedFiles.push(capturedFile);

    // Keep only last 10 files
    if (capturedFiles.length > 10) {
        capturedFiles = capturedFiles.slice(-10);
    }

    try {
        await chrome.storage.local.set({ capturedFiles });
        console.log(`[AI Prompt Reader] File captured: ${file.name} (${formatFileSize(file.size)})`);
    } catch (error) {
        console.error('[AI Prompt Reader] Failed to save file:', error);
    }

    // Run OCR for images/PDFs asynchronously
    if ((isImage || file.type === 'application/pdf') && preview) {
        runOCR(capturedFile, preview);
    }
}

/**
 * Run OCR on an image via background script
 */
async function runOCR(file: CapturedFile, imageBase64: string): Promise<void> {
    const fileIndex = capturedFiles.findIndex(f => f.name === file.name && f.capturedAt === file.capturedAt);
    if (fileIndex === -1) return;

    try {
        capturedFiles[fileIndex].ocrStatus = 'processing';
        await chrome.storage.local.set({ capturedFiles });

        console.log(`[AI Prompt Reader] Requesting OCR for ${file.name}...`);

        // Debug: Check runtime ID
        if (!chrome.runtime?.id) {
            throw new Error('Extension context invalidated (no runtime ID)');
        }

        console.log('[AI Prompt Reader] Sending message to background...');

        // Send to background script for OCR processing
        const response = await chrome.runtime.sendMessage({
            type: 'runOCR',
            imageBase64,
        }).catch(err => {
            console.error('[AI Prompt Reader] sendMessage failed:', err);
            throw err;
        });

        console.log('[AI Prompt Reader] Received response from background:', response);


        const text = response?.text || '[No response]';

        capturedFiles[fileIndex].extractedText = text;
        capturedFiles[fileIndex].ocrStatus = 'done';
        await chrome.storage.local.set({ capturedFiles });

        console.log(`[AI Prompt Reader] OCR complete for ${file.name}: "${text.slice(0, 50)}..."`);
    } catch (error) {
        console.error('[AI Prompt Reader] OCR failed:', error);
        capturedFiles[fileIndex].ocrStatus = 'error';
        capturedFiles[fileIndex].extractedText = `[Error: ${error instanceof Error ? error.message : 'Unknown'}]`;
        await chrome.storage.local.set({ capturedFiles });
    }
}

/**
 * Process FileList from various sources
 */
async function processFiles(files: FileList | File[]): Promise<void> {
    for (const file of Array.from(files)) {
        await captureFile(file);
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
            capturedFiles,
        });
    }
    if (message.type === 'clearFiles') {
        capturedFiles = [];
        chrome.storage.local.set({ capturedFiles: [] });
        sendResponse({ success: true });
    }
    return true;
});

/**
 * Set up file interception handlers
 */
function setupFileInterception(): void {
    // 1. Monitor file input elements
    document.addEventListener('change', (e) => {
        const target = e.target as HTMLInputElement;
        if (target.type === 'file' && target.files?.length) {
            processFiles(target.files);
        }
    }, true);

    // 2. Monitor drag-and-drop
    document.addEventListener('drop', (e) => {
        if (e.dataTransfer?.files?.length) {
            processFiles(e.dataTransfer.files);
        }
    }, true);

    // 3. Monitor paste events for files/images
    document.addEventListener('paste', (e) => {
        if (e.clipboardData?.files?.length) {
            processFiles(e.clipboardData.files);
        }
    }, true);

    console.log('[AI Prompt Reader] File interception enabled');
}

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
    setupFileInterception();

    // Load previously captured files from storage
    chrome.storage.local.get(['capturedFiles']).then((data) => {
        if (data.capturedFiles) {
            capturedFiles = data.capturedFiles;
        }
    });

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

export { };
