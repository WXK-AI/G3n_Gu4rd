import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FileStore } from '../src/file-store.ts';
import { MAX_STORED_TEXT } from '../src/types.ts';
import { FakeStorage, capturedFile } from './helpers.ts';

const TEN_MB = 10 * 1024 * 1024;

test('changes that arrive together are all kept', async () => {
    const storage = new FakeStorage();
    const store = new FileStore(storage);
    await Promise.all([1, 2, 3].map(n => store.add(capturedFile({ id: `${n}`, size: n }))));
    assert.deepEqual(storage.files.map(f => f.id), ['1', '2', '3']);
});

test('the same file is listed once, but a failed one can be retried', async () => {
    const storage = new FakeStorage();
    const store = new FileStore(storage);
    assert.equal(await store.add(capturedFile({ id: '1' })), true);
    assert.equal(await store.add(capturedFile({ id: '2' })), false);
    await store.update('1', { ocrStatus: 'error' });
    assert.equal(await store.add(capturedFile({ id: '3' })), true);
    assert.deepEqual(storage.files.map(f => f.id), ['3']);
});

test('a result goes to its own file after older files were pushed off the list', async () => {
    const storage = new FakeStorage();
    const store = new FileStore(storage);
    for (let n = 0; n < 12; n++) await store.add(capturedFile({ id: `${n}`, size: n }));
    assert.equal(storage.files.length, 10);
    await store.update('5', { ocrStatus: 'done', extractedText: 'five' });
    await store.update('0', { ocrStatus: 'done', extractedText: 'gone' });
    assert.deepEqual(storage.files.filter(f => f.extractedText).map(f => [f.id, f.extractedText]), [['5', 'five']]);
});

test('a result that arrives after clearing is dropped', async () => {
    const storage = new FakeStorage();
    const store = new FileStore(storage);
    await store.add(capturedFile());
    await store.clear();
    await store.update('a', { ocrStatus: 'done', extractedText: 'late' });
    assert.deepEqual(storage.files, []);
});

test('ten very long texts fit in the storage quota', async () => {
    const storage = new FakeStorage(TEN_MB);
    const store = new FileStore(storage);
    for (let n = 0; n < 10; n++) {
        await store.add(capturedFile({ id: `${n}`, size: n }));
        await store.update(`${n}`, { ocrStatus: 'done', extractedText: 'x'.repeat(5_000_000) });
    }
    assert.ok(storage.files.every(f => f.extractedText!.length < MAX_STORED_TEXT + 20));
});

test('repair frees storage that whole images filled and gives old entries an id', async () => {
    const storage = new FakeStorage(TEN_MB);
    const { id: _, ...old } = capturedFile({ preview: 'data:image/png;base64,' + 'A'.repeat(9_900_000), ocrStatus: 'done' });
    storage.data = { capturedFiles: [old] };
    const store = new FileStore(storage);
    await store.repair(async () => false);
    assert.equal(storage.files[0].preview, null);
    assert.ok(storage.files[0].id);
    assert.equal(storage.files[0].ocrStatus, 'done');
});

test('repair closes unfinished files only when nothing is working on them', async () => {
    for (const alive of [true, false]) {
        const storage = new FakeStorage();
        storage.data = { capturedFiles: [capturedFile({ ocrStatus: 'processing' })] };
        await new FileStore(storage).repair(async () => alive);
        assert.equal(storage.files[0].ocrStatus, alive ? 'processing' : 'error');
    }
});

test('a failed write does not block the next one', async () => {
    const storage = new FakeStorage(300);
    const store = new FileStore(storage);
    await assert.rejects(store.add(capturedFile({ name: 'x'.repeat(500) })), /quota/);
    assert.equal(await store.add(capturedFile()), true);
});
