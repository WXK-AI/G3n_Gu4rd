/** Reads the text layer of PDFs with pdf.js. */
import * as pdfjs from 'pdfjs-dist';
import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import { warn } from './log.ts';

pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('assets/pdf.worker.min.mjs');

const MAX_PAGES = 20;

export async function readPdf(dataUrl: string): Promise<string> {
    const data = new Uint8Array(await (await fetch(dataUrl)).arrayBuffer());
    const task = pdfjs.getDocument({
        data,
        // Character maps for Chinese, Japanese and Korean PDFs that don't embed their own
        cMapUrl: chrome.runtime.getURL('assets/cmaps/'),
        cMapPacked: true,
        useWorkerFetch: false,
        isEvalSupported: false,
        useSystemFonts: true,
    });

    try {
        const pdf = await task.promise;
        const pages: string[] = [];
        for (let number = 1; number <= Math.min(pdf.numPages, MAX_PAGES); number++) {
            const text = await readPage(pdf, number);
            if (text) pages.push(`[Page ${number}]\n${text}`);
        }
        if (pages.length > 0 && pdf.numPages > MAX_PAGES) {
            pages.push(`[Truncated: ${pdf.numPages - MAX_PAGES} more pages not processed]`);
        }
        return pages.join('\n\n');
    } catch (error) {
        if (error instanceof Error && error.name === 'PasswordException') {
            throw new Error('This PDF is protected with a password.');
        }
        throw error;
    } finally {
        await task.destroy();
    }
}

async function readPage(pdf: pdfjs.PDFDocumentProxy, number: number): Promise<string> {
    try {
        const page = await pdf.getPage(number);
        const { items } = await page.getTextContent();
        page.cleanup();
        // pdf.js adds its own items for the gaps between words, so nothing goes between the parts
        return items
            .filter((item): item is TextItem => 'str' in item)
            .map(item => item.str + (item.hasEOL ? '\n' : ''))
            .join('')
            .trim();
    } catch (error) {
        warn(`PDF page ${number} failed:`, error);
        return '[Error processing page]';
    }
}
