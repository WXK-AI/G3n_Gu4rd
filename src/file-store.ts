/**
 * The list of captured files in `chrome.storage.local`.
 *
 * Only the background worker writes it, one change at a time. Tabs therefore can't overwrite each
 * other's files, and a result is matched by id even if the list changed while it was computed.
 */
import { createSerialQueue } from './serial-queue.ts';
import { MAX_FILES, MAX_STORED_PREVIEW, MAX_STORED_TEXT, type CapturedFile } from './types.ts';

export interface StorageArea {
    get(keys: string[]): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
}

const INTERRUPTED = 'Interrupted before it finished. Attach the file again to retry.';

export class FileStore {
    #storage: StorageArea;
    #enqueue = createSerialQueue();

    constructor(storage: StorageArea) {
        this.#storage = storage;
    }

    /**
     * Adds a file and returns true, or returns false when the same file is already listed. An
     * earlier attempt that failed is replaced, so attaching the file again retries it.
     */
    add(file: CapturedFile): Promise<boolean> {
        return this.#enqueue(async () => {
            const files = await this.#read();
            const same = files.find(f => f.name === file.name && f.size === file.size);
            if (same && same.ocrStatus !== 'error') return false;
            await this.#write([...files.filter(f => f !== same), file].slice(-MAX_FILES));
            return true;
        });
    }

    /** Changes a file. Does nothing if it was cleared or pushed off the list in the meantime. */
    update(id: string, change: Partial<Pick<CapturedFile, 'ocrStatus' | 'extractedText'>>): Promise<void> {
        return this.#enqueue(async () => {
            const files = await this.#read();
            if (!files.some(f => f.id === id)) return;
            await this.#write(files.map(f => (f.id === id ? { ...f, ...change } : f)));
        });
    }

    clear(): Promise<void> {
        return this.#enqueue(() => this.#storage.set({ capturedFiles: [] }));
    }

    /**
     * Run when the worker starts. Shrinks entries saved by versions that stored whole images, and
     * closes files whose extraction died with the offscreen page.
     */
    repair(isExtracting: () => Promise<boolean>): Promise<void> {
        return this.#enqueue(async () => {
            const files = await this.#read();
            if (files.length === 0) return;
            const alive = await isExtracting();
            await this.#write(files.map(f => {
                const unfinished = f.ocrStatus === 'pending' || f.ocrStatus === 'processing';
                return unfinished && !alive ? { ...f, ocrStatus: 'error', extractedText: INTERRUPTED } : f;
            }));
        });
    }

    async #read(): Promise<CapturedFile[]> {
        const { capturedFiles } = await this.#storage.get(['capturedFiles']);
        return Array.isArray(capturedFiles) ? capturedFiles : [];
    }

    #write(files: CapturedFile[]): Promise<void> {
        return this.#storage.set({ capturedFiles: files.map(toStored) });
    }
}

function toStored(file: CapturedFile): CapturedFile {
    const { preview, extractedText } = file;
    return {
        ...file,
        id: file.id ?? `${file.capturedAt}-${file.name}`,
        preview: preview && preview.length > MAX_STORED_PREVIEW ? null : preview,
        extractedText: extractedText && extractedText.length > MAX_STORED_TEXT
            ? extractedText.slice(0, MAX_STORED_TEXT) + '\n[Truncated]'
            : extractedText,
    };
}
