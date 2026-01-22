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
    textEl.title = prompt.text;

    const actionsEl = document.createElement('div');
    actionsEl.className = 'prompt-actions';

    const charCount = document.createElement('span');
    charCount.className = 'prompt-index';
    charCount.textContent = `${prompt.text.length} chars`;

    const copyBtn = document.createElement('button');
    copyBtn.className = 'copy-btn';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', async () => {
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
 * Fetch current prompt from content script
 */
async function fetchPrompt(): Promise<void> {
    showState('loading');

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
    } catch (error) {
        console.error('[AI Prompt Reader] Error:', error);

        // Try storage fallback
        try {
            const stored = await chrome.storage.local.get(['currentPrompt']);
            if (stored.currentPrompt?.text) {
                const platformName = getPlatformName(stored.currentPrompt.url);
                renderPrompt(stored.currentPrompt, platformName);
            } else {
                showState('error');
            }
        } catch {
            showState('error');
        }
    }
}

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    fetchPrompt();

    // Refresh button
    refreshBtn.addEventListener('click', () => {
        fetchPrompt();
    });

    // Auto-refresh every 1 second to show real-time updates
    setInterval(fetchPrompt, 1000);
});
