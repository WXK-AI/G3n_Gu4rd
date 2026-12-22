import type { CapturedFile } from '../src/types.ts';

export function capturedFile(change: Partial<CapturedFile> = {}): CapturedFile {
    return {
        id: 'a', name: 'a.png', type: 'image/png', size: 1, lastModified: 0, preview: null,
        extractedText: null, ocrStatus: 'pending', capturedAt: 0, ...change,
    };
}

/** Storage that is slow, like the real one, and that refuses to grow past a quota. */
export class FakeStorage {
    data: Record<string, unknown> = {};
    writes = 0;
    quota: number;

    constructor(quota = Infinity) {
        this.quota = quota;
    }

    async get(keys: string[]) {
        await tick();
        return structuredClone(Object.fromEntries(keys.filter(k => k in this.data).map(k => [k, this.data[k]])));
    }

    async set(items: Record<string, unknown>) {
        await tick();
        const next = { ...this.data, ...structuredClone(items) };
        if (JSON.stringify(next).length > this.quota) throw new Error('QUOTA_BYTES quota exceeded');
        this.data = next;
        this.writes++;
    }

    get files(): CapturedFile[] {
        return this.data.capturedFiles as CapturedFile[] ?? [];
    }
}

export function tick(ms = 0): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

export async function until(check: () => boolean, ms = 3000): Promise<void> {
    const end = Date.now() + ms;
    while (!check()) {
        if (Date.now() > end) throw new Error('Timed out waiting for the condition');
        await tick(5);
    }
}
