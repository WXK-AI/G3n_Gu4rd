/** Pure helpers that decide how a file is handled and turn text into its stored form. */
import type { ExtractKind } from './types.ts';

interface FileInfo {
    name: string;
    type: string;
}

const IMAGE_NAME = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;
const TEXT_NAME = /\.(txt|md|json|js|ts|py|html|css|xml|csv)$/i;
const TEXT_PREVIEW_CHARS = 500;

/** Browsers leave `type` empty when the OS doesn't know the extension, so the name counts too. */
export function extractKind({ name, type }: FileInfo): ExtractKind | null {
    if (type === 'application/pdf' || (isUnknown(type) && /\.pdf$/i.test(name))) return 'pdf';
    if (type === 'image/svg+xml') return null; // Vector images can't be decoded for OCR
    if (type.startsWith('image/') || (isUnknown(type) && IMAGE_NAME.test(name))) return 'image';
    return null;
}

function isUnknown(type: string): boolean {
    return type === '' || type === 'application/octet-stream';
}

export function isTextFile({ name, type }: FileInfo): boolean {
    return type.startsWith('text/') || TEXT_NAME.test(name);
}

/** First characters of a text file. The end of `text` may be a character that was cut in half. */
export function textPreview(text: string, isWholeFile: boolean): string {
    const clean = isWholeFile ? text : text.replace(/\uFFFD+$/, '');
    const cut = clean.slice(0, TEXT_PREVIEW_CHARS);
    return cut + (isWholeFile && clean.length <= TEXT_PREVIEW_CHARS ? '' : '...');
}

/** Drops what the editor adds, but keeps lines and indentation, for example of pasted code. */
export function normalizePrompt(text: string | null | undefined): string {
    return (text ?? '')
        .replace(/\r\n?/g, '\n')
        .replace(/\u00a0/g, ' ') // Editors use these to keep spaces next to each other
        .replace(/[^\S\n]+$/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/^\n+|\n+$/g, '');
}
