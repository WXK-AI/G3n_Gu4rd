import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { Message } from '../src/types.ts';
import { FakeStorage, capturedFile } from './helpers.ts';

type Listener = (message: Message, sender: unknown, respond: (r: unknown) => void) => boolean;

const storage = new FakeStorage();
let listener: Listener;
let pageExists: boolean;
let creations: number;
let createFails: boolean;
/** How many sends fail because the offscreen page's script isn't ready. */
let notReady: number;
let toOffscreen: Message[];

(globalThis as { chrome?: unknown }).chrome = {
    storage: { local: storage },
    runtime: {
        getURL: (path: string) => `chrome-extension://id/${path}`,
        getContexts: async () => (pageExists ? [{}] : []),
        onMessage: { addListener: (l: Listener) => { listener = l; } },
        sendMessage: async (message: Message) => {
            if (notReady-- > 0) throw new Error('Could not establish connection. Receiving end does not exist.');
            toOffscreen.push(message);
            return message.type === 'offscreen:benchmark' ? { results: { wasm: 'ok' } } : { ok: true };
        },
    },
    offscreen: {
        createDocument: async () => {
            creations++;
            await new Promise(resolve => setTimeout(resolve, 10));
            if (createFails) throw new Error('No page for you');
            pageExists = true;
        },
    },
};

await import('../src/background.ts');

const send = (message: Message, sender: unknown = { tab: { id: 1 } }) =>
    new Promise<any>(resolve => {
        if (!listener(message, sender, resolve)) resolve(undefined);
    });
const capture = (id: string, size = 1): Message =>
    ({ type: 'captureFile', file: capturedFile({ id, size }), kind: 'image', dataUrl: 'data:image/png;base64,AA' });

beforeEach(() => {
    storage.data = {};
    pageExists = createFails = false;
    creations = notReady = 0;
    toOffscreen = [];
});

test('a captured file is handed over once and its result is stored', async () => {
    await send(capture('a'));
    assert.deepEqual(toOffscreen.map(m => m.type), ['offscreen:extract']);
    assert.equal(storage.files[0].ocrStatus, 'processing');
    await send({ type: 'extractResult', id: 'a', ok: true, text: 'hello' }, {});
    assert.deepEqual([storage.files[0].ocrStatus, storage.files[0].extractedText], ['done', 'hello']);
    assert.ok(!JSON.stringify(storage.data).includes('base64'), 'the file itself is not stored');
});

test('a failed extraction is stored as an error', async () => {
    await send(capture('a'));
    await send({ type: 'extractResult', id: 'a', ok: false, text: 'broken' }, {});
    assert.equal(storage.files[0].ocrStatus, 'error');
});

test('files that arrive together share one offscreen page', async () => {
    await Promise.all([1, 2, 3].map(n => send(capture(`${n}`, n))));
    assert.equal(creations, 1);
    assert.equal(toOffscreen.length, 3);
});

test('a failed offscreen start is reported and tried again next time', async () => {
    createFails = true;
    await send(capture('a'));
    assert.deepEqual([storage.files[0].ocrStatus, storage.files[0].extractedText], ['error', 'No page for you']);
    assert.deepEqual(await send({ type: 'benchmark' }, {}), { error: 'No page for you' });

    createFails = false;
    await send(capture('b'));
    assert.equal(creations, 3);
    assert.equal(storage.files.at(-1)!.ocrStatus, 'processing');
});

test('waits for the offscreen script to be ready', async () => {
    notReady = 2;
    await send(capture('a'));
    assert.equal(toOffscreen.length, 1);
});

test('a benchmark runs once under a name only the offscreen page answers', async () => {
    assert.deepEqual(await send({ type: 'benchmark' }, {}), { results: { wasm: 'ok' } });
    assert.deepEqual(toOffscreen, [{ type: 'offscreen:benchmark' }]);
});

test('clearing empties the list, and only tabs can add files', async () => {
    await send(capture('a'));
    await send({ type: 'clearFiles' }, {});
    assert.deepEqual(storage.files, []);
    assert.equal(await send(capture('b'), {}), undefined);
    assert.deepEqual(storage.files, []);
});
