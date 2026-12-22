import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { tick } from './helpers.ts';

/** Just enough DOM: observers that are fired by hand and boxes that count their listeners. */
class FakeObserver {
    static all: FakeObserver[] = [];
    target: unknown = null;
    fire: () => void;

    constructor(callback: () => void) {
        this.fire = callback;
        FakeObserver.all.push(this);
    }
    observe(target: unknown) { this.target = target; }
    disconnect() { this.target = null; }
}
(globalThis as { MutationObserver?: unknown }).MutationObserver = FakeObserver;

class FakeBox extends EventTarget {
    isConnected = true;
    innerText = '';
    childNodes: { nodeName: string; innerText?: string }[] = [];
    listeners = 0;
    override addEventListener(...args: Parameters<EventTarget['addEventListener']>) {
        this.listeners++;
        super.addEventListener(...args);
    }
    override removeEventListener(...args: Parameters<EventTarget['removeEventListener']>) {
        this.listeners--;
        super.removeEventListener(...args);
    }
}

const { PromptWatcher } = await import('../src/prompt-watcher.ts');

const page = {} as HTMLElement;
let box: FakeBox | null;
let texts: string[];
const create = () => new PromptWatcher(() => box as unknown as HTMLElement | null, text => texts.push(text));
const firePage = () => FakeObserver.all.filter(o => o.target === page).forEach(o => o.fire());

beforeEach(() => {
    FakeObserver.all = [];
    box = new FakeBox();
    texts = [];
});

test('coming back to the tab many times adds no listeners or observers', () => {
    const watcher = create();
    watcher.start(page);
    for (let n = 0; n < 50; n++) watcher.refresh();
    assert.equal(box!.listeners, 3);
    assert.equal(FakeObserver.all.filter(o => o.target).length, 2);
});

test('a burst of events is read once', async () => {
    const watcher = create();
    watcher.start(page);
    texts = [];
    box!.innerText = 'line one\nline two';
    for (let n = 0; n < 20; n++) box!.dispatchEvent(new Event('input'));
    await tick(200);
    assert.deepEqual(texts, ['line one\nline two']);
});

test('follows the box when the site replaces it', async () => {
    const watcher = create();
    watcher.start(page);
    const old = box!;
    old.isConnected = false;
    box = new FakeBox();
    box.innerText = 'new chat';
    firePage();
    await tick(300);
    assert.equal(watcher.text(), 'new chat');
    assert.equal(old.listeners, 0);
    assert.equal(box.listeners, 3);
});

test('finds a box that appears later', async () => {
    const later = box;
    box = null;
    const watcher = create();
    watcher.start(page);
    assert.equal(watcher.text(), '');
    box = later;
    firePage();
    await tick(300);
    assert.equal(box!.listeners, 3);
});

test('paragraphs are lines, and an empty paragraph is an empty line', () => {
    const watcher = create();
    watcher.start(page);
    box!.innerText = 'one\n\ntwo\n\n\n\nthree'; // What a browser gives for these four <p>
    box!.childNodes = ['one', 'two', '\n', 'three'].map(innerText => ({ nodeName: 'P', innerText }));
    assert.equal(watcher.text(), 'one\ntwo\n\nthree');

    box!.innerText = 'loose text';
    box!.childNodes = [{ nodeName: '#text' }];
    assert.equal(watcher.text(), 'loose text');
});

test('stop removes everything', () => {
    const watcher = create();
    watcher.start(page);
    watcher.stop();
    assert.equal(box!.listeners, 0);
    assert.equal(FakeObserver.all.filter(o => o.target).length, 0);
});
