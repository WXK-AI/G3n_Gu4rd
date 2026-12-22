/**
 * Follows the prompt box of a page that builds and replaces it at any time, and reports its text.
 */
import { normalizePrompt } from './files.ts';

const FIND_DELAY_MS = 250;
const READ_DELAY_MS = 150;
const INPUT_EVENTS = ['input', 'keyup', 'paste'];
const BLOCK_TAGS = /^(P|DIV|UL|OL|PRE|BLOCKQUOTE|H[1-6])$/;

/** The text of an editor, in which every line that was typed is usually its own block. */
function editorText(box: HTMLElement): string {
    const nodes = [...box.childNodes];
    const isBlock = (node: Node): node is HTMLElement => BLOCK_TAGS.test(node.nodeName);
    // innerText of the whole box would put an empty line between two <p>
    return nodes.length > 0 && nodes.every(isBlock)
        ? nodes.map(node => node.innerText.replace(/\n+$/, '')).join('\n')
        : box.innerText;
}

export class PromptWatcher {
    #find: () => HTMLElement | null;
    #onText: (text: string) => void;
    #box: HTMLElement | null = null;
    #boxObserver = new MutationObserver(() => this.#scheduleRead());
    #pageObserver = new MutationObserver(() => {
        // Replies stream in as many changes, so do nothing while the box is still there
        if (!this.#box?.isConnected) this.#scheduleFind();
    });
    #findTimer: ReturnType<typeof setTimeout> | undefined;
    #readTimer: ReturnType<typeof setTimeout> | undefined;

    constructor(find: () => HTMLElement | null, onText: (text: string) => void) {
        this.#find = find;
        this.#onText = onText;
    }

    start(page: HTMLElement): void {
        this.#pageObserver.observe(page, { childList: true, subtree: true });
        this.refresh();
    }

    stop(): void {
        this.#pageObserver.disconnect();
        this.#detach();
        clearTimeout(this.#findTimer);
        this.#findTimer = undefined;
    }

    /** Looks for the box again. Safe to call any number of times. */
    refresh(): void {
        const box = this.#find();
        if (box === this.#box) return;
        this.#detach();
        if (!box) return;
        this.#box = box;
        for (const type of INPUT_EVENTS) box.addEventListener(type, this.#scheduleRead);
        this.#boxObserver.observe(box, { characterData: true, childList: true, subtree: true });
        this.#onText(this.text());
    }

    text(): string {
        const box = this.#box;
        if (!box) return '';
        return normalizePrompt('value' in box ? (box as HTMLTextAreaElement).value : editorText(box));
    }

    #detach(): void {
        this.#boxObserver.disconnect();
        for (const type of INPUT_EVENTS) this.#box?.removeEventListener(type, this.#scheduleRead);
        this.#box = null;
        clearTimeout(this.#readTimer);
        this.#readTimer = undefined;
    }

    #scheduleFind(): void {
        this.#findTimer ??= setTimeout(() => {
            this.#findTimer = undefined;
            this.refresh();
        }, FIND_DELAY_MS);
    }

    #scheduleRead = (): void => {
        this.#readTimer ??= setTimeout(() => {
            this.#readTimer = undefined;
            this.#onText(this.text());
        }, READ_DELAY_MS);
    };
}
