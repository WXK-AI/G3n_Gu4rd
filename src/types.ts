/** Types, messages and limits shared by the content script, worker, offscreen page and popup. */

export type Platform = 'gemini' | 'chatgpt' | 'unknown';

export interface CurrentPrompt {
    text: string;
    timestamp: number;
    url: string;
    platform: Platform;
}

export type ExtractStatus = 'pending' | 'processing' | 'done' | 'error' | 'skipped';

export interface CapturedFile {
    id: string;
    name: string;
    type: string;
    size: number;
    lastModified: number;
    /** Small thumbnail for images, first characters for text files, otherwise null. */
    preview: string | null;
    /** Extracted text, or a readable reason when `ocrStatus` is `error`. */
    extractedText: string | null;
    ocrStatus: ExtractStatus;
    capturedAt: number;
}

/** What the offscreen page has to do with a file. */
export type ExtractKind = 'image' | 'pdf';

/**
 * `runtime.sendMessage` reaches every extension page, so each message type has exactly one
 * receiver. The `offscreen:` prefix marks the ones only the offscreen page answers.
 */
export type Message =
    // popup -> content script
    | { type: 'getPrompt' }
    // content script -> background
    | { type: 'captureFile'; file: CapturedFile; kind: ExtractKind | null; dataUrl: string | null }
    // popup -> background
    | { type: 'clearFiles' }
    | { type: 'benchmark' }
    // background -> offscreen
    | { type: 'offscreen:extract'; id: string; kind: ExtractKind; dataUrl: string }
    | { type: 'offscreen:benchmark' }
    // offscreen -> background
    | { type: 'extractResult'; id: string; ok: boolean; text: string };

export const MAX_FILES = 10;
/** Messages are limited to 64 MiB and base64 adds a third, so larger files can't be handed over. */
export const MAX_EXTRACT_BYTES = 40 * 1024 * 1024;
/** Keeps ten long PDFs well under the ~10 MB quota of `chrome.storage.local`. */
export const MAX_STORED_TEXT = 200_000;
/** Thumbnails are a few KB; anything bigger comes from versions that stored whole images. */
export const MAX_STORED_PREVIEW = 64 * 1024;
