/** Reads text in images with the bundled PaddleOCR models and ONNX Runtime. */
import * as ort from 'onnxruntime-web';
import { debug, errorMessage, warn } from './log.ts';
import {
    DET_NORM, REC_HEIGHT, REC_NORM,
    decodeCtc, detectionSize, findTextBoxes, groupIntoLines, parseDictionary, toPlanarRgb,
    type Box,
} from './ocr-core.ts';

export type Provider = 'webgpu' | 'wasm';

interface Models {
    provider: Provider;
    detection: ort.InferenceSession;
    recognition: ort.InferenceSession;
    dictionary: string[];
}

// More threads need SharedArrayBuffer, which this page doesn't have
ort.env.wasm.numThreads = 1;
// Its warnings about the processor would show up as errors of the extension
ort.env.logLevel = 'error';

let models: Models | null = null;
/** Set once the GPU failed on this machine, so that later images don't try it again. */
let gpuFailed = false;

/** Callers must not overlap: a session can only do one run at a time. */
export async function readImage(dataUrl: string): Promise<string> {
    const image = await createImageBitmap(await (await fetch(dataUrl)).blob());
    try {
        const loaded = await loadBestModels();
        try {
            return await recognize(loaded, image);
        } catch (error) {
            if (loaded.provider === 'wasm') throw error;
            warn('GPU text recognition failed, using the CPU:', error);
            gpuFailed = true;
            return await recognize(await loadModels('wasm'), image);
        }
    } finally {
        image.close();
    }
}

async function loadBestModels(): Promise<Models> {
    if (models) return models;
    if (!gpuFailed && await hasWebGpu()) {
        try {
            return await loadModels('webgpu');
        } catch (error) {
            warn('Could not load the models on the GPU, using the CPU:', error);
            gpuFailed = true;
        }
    }
    return loadModels('wasm');
}

async function hasWebGpu(): Promise<boolean> {
    const gpu = (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    return !!await gpu?.requestAdapter().catch(() => null);
}

async function loadModels(provider: Provider): Promise<Models> {
    await releaseModels();

    const load = (file: string) =>
        ort.InferenceSession.create(chrome.runtime.getURL(`models/${file}`), { executionProviders: [provider] });

    const detection = await load('det.onnx');
    try {
        const recognition = await load('rec.onnx');
        const dictionary = parseDictionary(await (await fetch(chrome.runtime.getURL('models/dict.txt'))).text());
        debug('Models loaded on', provider);
        return models = { provider, detection, recognition, dictionary };
    } catch (error) {
        await detection.release();
        throw error;
    }
}

async function releaseModels(): Promise<void> {
    const old = models;
    models = null;
    await Promise.allSettled([old?.detection.release(), old?.recognition.release()]);
}

async function recognize({ detection, recognition, dictionary }: Models, image: ImageBitmap): Promise<string> {
    const { scale, width, height, paddedWidth, paddedHeight } = detectionSize(image.width, image.height);

    const map = await run(detection, draw(paddedWidth, paddedHeight, ctx => {
        ctx.drawImage(image, 0, 0, width, height);
    }), DET_NORM);

    const boxes = findTextBoxes(
        map.data as Float32Array, map.dims[3], map.dims[2], scale, image.width, image.height,
    );
    debug('Text regions:', boxes.length);

    const lines: string[] = [];
    for (const line of groupIntoLines(boxes)) {
        const words: string[] = [];
        for (const box of line) {
            const output = await run(recognition, crop(image, box), REC_NORM);
            const text = decodeCtc(output.data as Float32Array, output.dims[1], output.dims[2], dictionary);
            if (text) words.push(text);
        }
        if (words.length > 0) lines.push(words.join(' '));
    }
    return lines.join('\n');
}

function crop(image: ImageBitmap, { left, top, right, bottom }: Box): ImageData {
    const width = Math.max(10, Math.round((right - left) * REC_HEIGHT / (bottom - top)));
    return draw(width, REC_HEIGHT, ctx => {
        ctx.drawImage(image, left, top, right - left, bottom - top, 0, 0, width, REC_HEIGHT);
    });
}

function draw(width: number, height: number, paint: (ctx: OffscreenCanvasRenderingContext2D) => void): ImageData {
    const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = 'white'; // Also what transparent images are shown on
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = 'high';
    paint(ctx);
    return ctx.getImageData(0, 0, width, height);
}

async function run(session: ort.InferenceSession, pixels: ImageData, norm: typeof DET_NORM): Promise<ort.Tensor> {
    const input = new ort.Tensor('float32', toPlanarRgb(pixels.data, norm), [1, 3, pixels.height, pixels.width]);
    const output = await session.run({ [session.inputNames[0]]: input });
    return output[session.outputNames[0]];
}

/** Times loading and one image on each backend. A backend that fails reports why. */
export async function runBenchmark(): Promise<Record<Provider, string>> {
    const canvas = new OffscreenCanvas(640, 480);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 640, 480);
    ctx.fillStyle = 'black';
    ctx.font = '30px Arial';
    ctx.fillText('Benchmark Test Text', 50, 50);
    const image = canvas.transferToImageBitmap();

    const results = {} as Record<Provider, string>;
    try {
        for (const provider of ['webgpu', 'wasm'] as const) {
            try {
                const start = performance.now();
                const loaded = await loadModels(provider);
                const ready = performance.now();
                await recognize(loaded, image);
                const done = performance.now();
                results[provider] = `Load ${Math.round(ready - start)} ms, read ${Math.round(done - ready)} ms`;
            } catch (error) {
                results[provider] = `Not available (${errorMessage(error).split('\n')[0].slice(0, 120)})`;
            }
        }
    } finally {
        image.close();
        // The next image picks the best backend again
        await releaseModels();
    }
    return results;
}
