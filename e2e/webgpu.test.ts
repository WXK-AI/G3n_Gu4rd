/**
 * Most computers read images on the GPU, but GitHub's have none. Here Chromium's software GPU runs
 * the same WebGPU code.
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Browser, type Target } from './browser.ts';
import { GEMINI, SCREENSHOT_LINES, attachImage, finished, onlyLetters } from './site.ts';

let browser: Browser;
let worker: Target;
let gemini: Target;

before(async () => {
    browser = await Browser.launch(['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader']);
    worker = await browser.waitForTarget('/service-worker-loader.js');
    gemini = await browser.openSite('https://gemini.google.com/app', GEMINI);
});

after(() => browser?.close());

test('reads the text of a screenshot with WebGPU', async () => {
    assert.ok(await gemini.evaluate(`navigator.gpu.requestAdapter().then(adapter => !!adapter)`), 'there is a GPU to test');

    // Smaller than a real screenshot, because a software GPU is slow
    await attachImage(gemini, 'screenshot.png', 640, 360, SCREENSHOT_LINES);
    const started = Date.now();
    const file = await finished(worker, 'screenshot.png', 150_000).catch(error => {
        throw new Error(`${error.message}. Messages: ${browser.extensionErrors.join(' | ')}`);
    });
    console.log(`Took ${Date.now() - started} ms`);
    console.log(`Text read with WebGPU:\n${file.extractedText}`);
    assert.equal(file.ocrStatus, 'done', file.extractedText ?? '');
    assert.deepEqual(file.extractedText!.split('\n').map(onlyLetters), SCREENSHOT_LINES.map(onlyLetters));
    assert.deepEqual(browser.extensionErrors.filter(error => /using the CPU/.test(error)), [], 'it did not fall back');
});
