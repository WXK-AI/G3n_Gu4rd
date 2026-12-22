/**
 * Debug logging. It is silent in production builds, because the content script shares its console
 * with the page. Never pass prompt text, file names or extracted text to it.
 */
const DEBUG = import.meta.env?.MODE === 'development';

export function debug(...args: unknown[]): void {
    if (DEBUG) console.log('[AI Prompt Reader]', ...args);
}

export function warn(message: string, error?: unknown): void {
    console.warn(`[AI Prompt Reader] ${message}`, error === undefined ? '' : errorMessage(error));
}

export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
