/**
 * Popup Script - AI Prompt Reader
 * 
 * Displays the current prompt being typed in real-time from Gemini or ChatGPT.
 */

interface CurrentPrompt {
    text: string;
    timestamp: number;
    url: string;
    platform?: 'gemini' | 'chatgpt' | 'unknown';
}

interface CapturedFile {
    name: string;
    type: string;
    size: number;
    lastModified: number;
    preview: string | null;
    extractedText: string | null;
    ocrStatus: 'pending' | 'processing' | 'done' | 'error' | 'skipped';
    capturedAt: number;
}

// Supported domains
const SUPPORTED_DOMAINS = [
    'gemini.google.com',
    'chatgpt.com',
    'chat.openai.com',
];

// DOM Elements
const loadingEl = document.getElementById('loading')!;
const promptsListEl = document.getElementById('prompts-list')!;
const emptyStateEl = document.getElementById('empty-state')!;
const errorStateEl = document.getElementById('error-state')!;
const refreshBtn = document.getElementById('refresh-btn')!;
const filesSectionEl = document.getElementById('files-section')!;
const filesListEl = document.getElementById('files-list')!;
const clearFilesBtn = document.getElementById('clear-files-btn')!;

// State Tracking
let lastPromptText = '';
let lastFilesSignature = '';

/**
 * Check if URL is a supported AI platform
 */
function isSupportedUrl(url: string | undefined): boolean {
    if (!url) return false;
    return SUPPORTED_DOMAINS.some(domain => url.includes(domain));
}

/**
 * Get platform name from URL
 */
function getPlatformName(url: string | undefined): string {
    if (!url) return 'AI';
    if (url.includes('gemini.google.com')) return 'Gemini';
    if (url.includes('chatgpt.com') || url.includes('chat.openai.com')) return 'ChatGPT';
    return 'AI';
}

/**
 * Show a specific state and hide others
 */
function showState(state: 'loading' | 'prompts' | 'empty' | 'error'): void {
    loadingEl.classList.toggle('hidden', state !== 'loading');
    promptsListEl.classList.toggle('hidden', state !== 'prompts');
    emptyStateEl.classList.toggle('hidden', state !== 'empty');
    errorStateEl.classList.toggle('hidden', state !== 'error');
}

/**
 * Copy text to clipboard
 */
async function copyToClipboard(text: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        try {
            document.execCommand('copy');
            return true;
        } catch {
            return false;
        } finally {
            textarea.remove();
        }
    }
}

/**
 * Render the current prompt
 */
function renderPrompt(prompt: CurrentPrompt, platformName: string): void {
    // Check if content changed
    // Check if content changed
    if (prompt.text === lastPromptText) {
        // Ensure we are not stuck in loading state even if content is same
        if (prompt.text) {
            showState('prompts');
        } else if (emptyStateEl.classList.contains('hidden')) {
            // Only show empty if not already showing (to match original logic, though simply showing 'empty' is safer)
            showState('empty');
        }
        return;
    }

    lastPromptText = prompt.text;

    promptsListEl.innerHTML = '';

    if (!prompt.text) {
        showState('empty');
        return;
    }

    const card = document.createElement('div');
    card.className = 'prompt-card';

    const label = document.createElement('div');
    label.className = 'prompt-label';
    label.textContent = `📝 ${platformName} Prompt:`;

    const textEl = document.createElement('div');
    textEl.className = 'prompt-text';
    textEl.textContent = prompt.text;
    textEl.title = 'Click to expand/collapse';
    textEl.style.cursor = 'pointer';

    // Auto-expand if short, otherwise click to toggle
    textEl.addEventListener('click', () => {
        textEl.classList.toggle('expanded');
    });

    const actionsEl = document.createElement('div');
    actionsEl.className = 'prompt-actions';

    const charCount = document.createElement('span');
    charCount.className = 'prompt-index';
    charCount.textContent = `${prompt.text.length} chars ${prompt.text.length > 100 ? '(Click text to expand)' : ''}`;

    const copyBtn = document.createElement('button');
    copyBtn.className = 'copy-btn';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', async (e) => {
        e.stopPropagation(); // Prevent card click
        const success = await copyToClipboard(prompt.text);
        if (success) {
            copyBtn.textContent = 'Copied!';
            copyBtn.classList.add('copied');
            setTimeout(() => {
                copyBtn.textContent = 'Copy';
                copyBtn.classList.remove('copied');
            }, 1500);
        }
    });

    actionsEl.appendChild(charCount);
    actionsEl.appendChild(copyBtn);

    card.appendChild(label);
    card.appendChild(textEl);
    card.appendChild(actionsEl);

    promptsListEl.appendChild(card);
    showState('prompts');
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
 * Get file type icon
 */
function getFileIcon(type: string): string {
    if (type.startsWith('image/')) return '🖼️';
    if (type.startsWith('video/')) return '🎥';
    if (type.startsWith('audio/')) return '🎵';
    if (type.includes('pdf')) return '📄';
    if (type.includes('text') || type.includes('json')) return '📝';
    if (type.includes('zip') || type.includes('rar')) return '📦';
    return '📁';
}

/**
 * Render captured files
 */
// Generate a unique signature for the file list
function getFilesSignature(files: CapturedFile[]): string {
    if (!files || files.length === 0) return 'empty';
    return files.map(f => `${f.name}-${f.capturedAt}-${f.ocrStatus}-${f.extractedText?.length || 0}`).join('|');
}

/**
 * Render captured files
 */
function renderFiles(files: CapturedFile[]): void {
    const currentSignature = getFilesSignature(files);

    if (currentSignature === lastFilesSignature) {
        // Ensure files section is visible if we have files
        if (files && files.length > 0) {
            filesSectionEl.classList.remove('hidden');
        }
        return;
    }

    lastFilesSignature = currentSignature;

    if (!files || files.length === 0) {
        filesSectionEl.classList.add('hidden');
        return;
    }

    filesListEl.innerHTML = '';
    filesSectionEl.classList.remove('hidden');

    for (const file of files) {
        const card = document.createElement('div');
        card.className = 'file-card';

        // Image preview or icon
        if (file.preview && file.type.startsWith('image/')) {
            const img = document.createElement('img');
            img.className = 'file-preview';
            img.src = file.preview;
            img.alt = file.name;
            card.appendChild(img);
        } else {
            const icon = document.createElement('span');
            icon.className = 'file-icon';
            icon.textContent = getFileIcon(file.type);
            card.appendChild(icon);
        }

        const info = document.createElement('div');
        info.className = 'file-info';

        const name = document.createElement('div');
        name.className = 'file-name';
        name.textContent = file.name;
        name.title = file.name;

        const meta = document.createElement('div');
        meta.className = 'file-meta';

        // Show OCR status in meta
        let ocrBadge = '';
        if (file.ocrStatus === 'processing') {
            ocrBadge = ' • 🔄 OCR...';
        } else if (file.ocrStatus === 'done') {
            ocrBadge = ' • ✅ OCR';
        } else if (file.ocrStatus === 'error') {
            ocrBadge = ' • ❌ OCR';
        }
        meta.textContent = `${formatFileSize(file.size)} • ${file.type.split('/')[1] || 'file'}${ocrBadge}`;

        info.appendChild(name);
        info.appendChild(meta);

        // Show extracted text or error
        if (file.extractedText && (file.ocrStatus === 'done' || file.ocrStatus === 'error')) {
            const textEl = document.createElement('div');
            textEl.className = file.ocrStatus === 'error' ? 'extracted-text error' : 'extracted-text';
            textEl.textContent = file.extractedText.slice(0, 200) + (file.extractedText.length > 200 ? '...' : '');
            if (file.ocrStatus === 'error') {
                textEl.style.color = '#ff6b6b';
            }
            textEl.title = file.extractedText;
            info.appendChild(textEl);
        }

        card.appendChild(info);
        filesListEl.appendChild(card);
    }
}

/**
 * Fetch current prompt from content script
 */
async function fetchPrompt(showLoading: boolean = true): Promise<void> {
    if (showLoading) {
        showState('loading');
    }

    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

        // Check if we're on a supported platform
        if (!tab?.id || !isSupportedUrl(tab.url)) {
            showState('error');
            return;
        }

        const platformName = getPlatformName(tab.url);

        // Request current prompt from content script
        const response = await chrome.tabs.sendMessage(tab.id, { type: 'getPrompts' });

        if (response?.currentPrompt) {
            renderPrompt(response.currentPrompt, platformName);
        } else {
            // Try getting from storage as fallback
            const stored = await chrome.storage.local.get(['currentPrompt']);
            if (stored.currentPrompt?.text) {
                renderPrompt(stored.currentPrompt, platformName);
            } else {
                showState('empty');
            }
        }

        // Render files
        if (response?.capturedFiles) {
            renderFiles(response.capturedFiles);
        } else {
            const stored = await chrome.storage.local.get(['capturedFiles']);
            renderFiles(stored.capturedFiles || []);
        }
    } catch (error) {
        console.error('[AI Prompt Reader] Error:', error);

        // Try storage fallback
        try {
            const stored = await chrome.storage.local.get(['currentPrompt', 'capturedFiles']);
            if (stored.currentPrompt?.text) {
                const platformName = getPlatformName(stored.currentPrompt.url);
                renderPrompt(stored.currentPrompt, platformName);
            } else {
                showState('error');
            }
            renderFiles(stored.capturedFiles || []);
        } catch {
            showState('error');
        }
    }
}

/**
 * Clear all captured files
 */
async function clearFiles(): Promise<void> {
    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.id) {
            await chrome.tabs.sendMessage(tab.id, { type: 'clearFiles' });
        }
        await chrome.storage.local.set({ capturedFiles: [] });
        renderFiles([]);
    } catch (error) {
        console.error('[AI Prompt Reader] Failed to clear files:', error);
    }
}

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    fetchPrompt();

    // Refresh button
    refreshBtn.addEventListener('click', () => {
        fetchPrompt();
    });

    // Clear files button
    clearFilesBtn.addEventListener('click', () => {
        clearFiles();
    });

    // Benchmark button
    const benchmarkBtn = document.getElementById('benchmark-btn') as HTMLButtonElement;
    const benchmarkResults = document.getElementById('benchmark-results')!;

    benchmarkBtn.addEventListener('click', async () => {
        benchmarkBtn.textContent = 'Running... (Wait ~5s)';
        benchmarkBtn.disabled = true;
        benchmarkResults.textContent = '';

        try {
            const response = await chrome.runtime.sendMessage({ type: 'benchmark' });
            if (response && response.results) {
                let text = '';
                for (const [provider, result] of Object.entries(response.results)) {
                    text += `${provider.toUpperCase()}:\n${result}\n\n`;
                }
                benchmarkResults.textContent = text;
            } else {
                benchmarkResults.textContent = 'No results returned.';
            }
        } catch (e) {
            benchmarkResults.textContent = 'Error: ' + (e instanceof Error ? e.message : String(e));
        } finally {
            benchmarkBtn.textContent = '🚀 Run Speed Benchmark';
            benchmarkBtn.disabled = false;
        }
    });

    // Auto-refresh every 1 second to show real-time updates
    setInterval(() => fetchPrompt(false), 1000);
});

export { };
