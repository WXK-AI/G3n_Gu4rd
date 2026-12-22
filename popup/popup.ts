/**
 * Popup: shows the prompt in the current tab, the captured files and their text.
 */
import { errorMessage, warn } from '../src/log.ts';
import type { CapturedFile, CurrentPrompt, Message } from '../src/types.ts';

const PLATFORMS: Record<string, string> = {
    'gemini.google.com': 'Gemini',
    'chatgpt.com': 'ChatGPT',
    'chat.openai.com': 'ChatGPT',
};

const REFRESH_MS = 1000;
const SHOWN_TEXT_CHARS = 200;

const states = {
    loading: byId('loading'),
    prompts: byId('prompts-list'),
    empty: byId('empty-state'),
    error: byId('error-state'),
};
const filesSection = byId('files-section');
const filesList = byId('files-list');
const benchmarkBtn = byId<HTMLButtonElement>('benchmark-btn');
const benchmarkResults = byId('benchmark-results');

/** What is on screen. Rebuilding an unchanged card would undo a click on it. */
let shownPrompt = '';

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
    return document.getElementById(id) as T;
}

function element<K extends keyof HTMLElementTagNameMap>(
    tag: K, className: string, text = '',
): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
}

function showState(state: keyof typeof states): void {
    for (const [name, el] of Object.entries(states)) el.classList.toggle('hidden', name !== state);
}

/** Name of the supported site at this address, or null. */
function platformOf(url: string | undefined): string | null {
    return url && URL.canParse(url) ? PLATFORMS[new URL(url).hostname] ?? null : null;
}

async function refreshPrompt(): Promise<void> {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    // Without access to the site, Chrome leaves the address out
    const platform = platformOf(tab?.url);
    if (!tab?.id || !platform) {
        showState('error');
        return;
    }

    let prompt: CurrentPrompt;
    try {
        const message: Message = { type: 'getPrompt' };
        prompt = await chrome.tabs.sendMessage(tab.id, message);
    } catch {
        // The tab was open before the extension was installed or updated
        showState('error');
        return;
    }
    renderPrompt(prompt.text, platform);
}

function renderPrompt(text: string, platform: string): void {
    if (!text) {
        shownPrompt = '';
        showState('empty');
        return;
    }
    if (text !== shownPrompt) {
        shownPrompt = text;
        states.prompts.replaceChildren(promptCard(text, platform));
    }
    showState('prompts');
}

function promptCard(text: string, platform: string): HTMLElement {
    const textEl = element('div', 'prompt-text', text);
    textEl.title = 'Click to expand or collapse';
    textEl.addEventListener('click', () => textEl.classList.toggle('expanded'));

    const copyBtn = element('button', 'copy-btn', 'Copy');
    copyBtn.addEventListener('click', async () => {
        let copied = true;
        await navigator.clipboard.writeText(text).catch(() => { copied = false; });
        copyBtn.textContent = copied ? 'Copied!' : 'Copy failed';
        copyBtn.classList.toggle('copied', copied);
        setTimeout(() => {
            copyBtn.textContent = 'Copy';
            copyBtn.classList.remove('copied');
        }, 1500);
    });

    const actions = element('div', 'prompt-actions');
    actions.append(element('span', 'prompt-index', `${text.length} chars`), copyBtn);

    const card = element('div', 'prompt-card');
    card.append(element('div', 'prompt-label', `📝 ${platform} prompt`), textEl, actions);
    return card;
}

function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileIcon(type: string): string {
    if (type.startsWith('image/')) return '🖼️';
    if (type.startsWith('video/')) return '🎥';
    if (type.startsWith('audio/')) return '🎵';
    if (type.includes('pdf')) return '📄';
    if (type.includes('text') || type.includes('json')) return '📝';
    if (type.includes('zip') || type.includes('rar')) return '📦';
    return '📁';
}

const STATUS_LABELS: Record<CapturedFile['ocrStatus'], string> = {
    pending: ' • 🔄 Waiting',
    processing: ' • 🔄 Reading text',
    done: ' • ✅ Text read',
    error: ' • ❌ Not read',
    skipped: '',
};

function renderFiles(files: CapturedFile[]): void {
    filesSection.classList.toggle('hidden', files.length === 0);
    filesList.replaceChildren(...files.map(fileCard));
}

function fileCard(file: CapturedFile): HTMLElement {
    const card = element('div', 'file-card');

    if (file.preview?.startsWith('data:image/')) {
        const img = element('img', 'file-preview');
        img.src = file.preview;
        img.alt = '';
        card.append(img);
    } else {
        card.append(element('span', 'file-icon', fileIcon(file.type)));
    }

    const name = element('div', 'file-name', file.name);
    name.title = file.name;
    const kind = file.type.split('/')[1] || 'file';
    const meta = element('div', 'file-meta',
        `${formatFileSize(file.size)} • ${kind}${STATUS_LABELS[file.ocrStatus]}`);

    const info = element('div', 'file-info');
    info.append(name, meta);

    if (file.ocrStatus === 'done' || file.ocrStatus === 'error') {
        const text = file.extractedText || 'No text found.';
        const short = text.length > SHOWN_TEXT_CHARS ? text.slice(0, SHOWN_TEXT_CHARS) + '...' : text;
        const textEl = element('div', `extracted-text ${file.ocrStatus}`, short);
        textEl.title = text;
        info.append(textEl);
    }

    card.append(info);
    return card;
}

async function loadFiles(): Promise<void> {
    const { capturedFiles } = await chrome.storage.local.get(['capturedFiles']);
    renderFiles(capturedFiles ?? []);
}

async function clearFiles(): Promise<void> {
    const message: Message = { type: 'clearFiles' };
    await chrome.runtime.sendMessage(message);
}

async function runBenchmark(): Promise<void> {
    const label = benchmarkBtn.textContent;
    benchmarkBtn.textContent = 'Running, this can take a while...';
    benchmarkBtn.disabled = true;
    benchmarkResults.textContent = '';

    try {
        const message: Message = { type: 'benchmark' };
        const response = await chrome.runtime.sendMessage(message);
        if (!response?.results) throw new Error(response?.error ?? 'No results returned.');
        benchmarkResults.textContent = Object.entries(response.results)
            .map(([provider, result]) => `${provider.toUpperCase()}: ${result}`)
            .join('\n');
    } catch (error) {
        benchmarkResults.textContent = `Error: ${errorMessage(error)}`;
    } finally {
        benchmarkBtn.textContent = label;
        benchmarkBtn.disabled = false;
    }
}

/** Runs a task and logs a failure instead of leaving an unhandled rejection. */
function attempt(task: () => Promise<void>): void {
    task().catch(error => warn('Popup action failed:', error));
}

byId('refresh-btn').addEventListener('click', () => {
    showState('loading');
    attempt(refreshPrompt);
    attempt(loadFiles);
});
byId('clear-files-btn').addEventListener('click', () => attempt(clearFiles));
benchmarkBtn.addEventListener('click', () => attempt(runBenchmark));

chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.capturedFiles) renderFiles(changes.capturedFiles.newValue ?? []);
});

attempt(refreshPrompt);
attempt(loadFiles);
setInterval(() => attempt(refreshPrompt), REFRESH_MS);
