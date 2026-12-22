/**
 * Follows the prompt box of a page that builds and replaces it at any time, and reports its text.
 */
import { normalizePrompt } from './files.ts';

const FIND_DELAY_MS = 250;
const READ_DELAY_MS = 150;
const INPUT_EVENTS = ['input', 'keyup', 'paste'];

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
        // innerText has the line breaks between paragraphs, textContent joins them
        return normalizePrompt('value' in box ? (box as HTMLTextAreaElement).value : box.innerText);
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
