/**
 * Offscreen document for OCR processing
 * Runs in a full browser context where ONNX Runtime works properly
 */

import * as ort from 'onnxruntime-web';
import * as pdfjsLib from 'pdfjs-dist';

// Configure PDF.js worker
pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('assets/pdf.worker.mjs');

// Proxy logs to background script
const originalLog = console.log;
const originalError = console.error;
const originalWarn = console.warn;

function proxyLog(type: 'log' | 'error' | 'warn', args: any[]) {
    // Convert args to string for safety
    const message = args.map(arg =>
        typeof arg === 'object' ? JSON.stringify(arg, null, 2) : String(arg)
    ).join(' ');

    chrome.runtime.sendMessage({
        type: 'log',
        level: type,
        message: `[Offscreen] ${message}`
    }).catch(() => {
        // Ignore errors if background is not listening yet
    });
}

console.log = (...args) => {
    originalLog(...args);
    proxyLog('log', args);
};

console.error = (...args) => {
    originalError(...args);
    proxyLog('error', args);
};

console.warn = (...args) => {
    originalWarn(...args);
    proxyLog('warn', args);
};

// Model URLs (relative to extension)
const DET_MODEL_URL = chrome.runtime.getURL('models/det.onnx');
const REC_MODEL_URL = chrome.runtime.getURL('models/rec.onnx');
const DICT_URL = chrome.runtime.getURL('models/dict.txt');

// Model sessions
let detSession: ort.InferenceSession | null = null;
let recSession: ort.InferenceSession | null = null;
let dictionary: string[] = [];

const DET_INPUT_SIZE = 640;
const REC_INPUT_HEIGHT = 48; // PaddleOCR rec model expects 48px height

/**
 * Load dictionary
 */
async function loadDictionary(): Promise<string[]> {
    if (dictionary.length > 0) return dictionary;

    try {
        const response = await fetch(DICT_URL);
        const text = await response.text();
        dictionary = ['blank', ...text.trim().split('\n'), ' '];
        console.log(`[OCR Offscreen] Loaded dictionary: ${dictionary.length} chars`);
        return dictionary;
    } catch (error) {
        console.error('[OCR Offscreen] Dictionary load failed:', error);
        return [];
    }
}

/**
 * Initialize ONNX models
 */
async function initModels(provider: string = 'auto'): Promise<boolean> {
    // If requesting specific provider, force re-init
    if (provider !== 'auto') {
        if (detSession) {
            try { await detSession.release(); } catch (e) { }
            detSession = null;
        }
        if (recSession) {
            try { await recSession.release(); } catch (e) { }
            recSession = null;
        }
    }

    if (detSession && recSession) return true;

    try {
        // Use local WASM files bundled by vite
        ort.env.wasm.wasmPaths = chrome.runtime.getURL('assets/');
        // Disable multi-threading to avoid SharedArrayBuffer issues
        ort.env.wasm.numThreads = 1;

        // Disable verbose logging after verification
        // ort.env.logLevel = 'verbose';

        const providers = provider === 'auto'
            ? ['webgpu', 'webgl', 'wasm']
            : [provider];

        console.log(`[OCR Offscreen] Loading models with provider: ${provider} (${providers.join(',')})...`);

        detSession = await ort.InferenceSession.create(DET_MODEL_URL, {
            executionProviders: providers,
        });

        recSession = await ort.InferenceSession.create(REC_MODEL_URL, {
            executionProviders: providers,
        });

        // Environment checks
        const hasWebGPU = typeof (navigator as any).gpu !== 'undefined';
        const hasWebGL = (() => {
            try {
                const canvas = new OffscreenCanvas(1, 1);
                return !!canvas.getContext('webgl');
            } catch (e) {
                return false;
            }
        })();

        console.log(`[OCR Offscreen] Environment Check - WebGPU: ${hasWebGPU}, WebGL: ${hasWebGL}`);

        // Try to identify the provider from internal properties
        try {
            // Attempt to get backend name
            // @ts-ignore
            let detProvider = (detSession as any).handler?.backendName || (detSession as any).executionProvider || 'unknown';

            // Heuristic explanation for the user
            if (detProvider === 'unknown' && hasWebGPU) {
                detProvider = 'unknown (Likely WebGPU/JSEP)';
            }

            proxyLog('log', [`[OCR INFO] Active Provider: ${detProvider}`]);
            proxyLog('log', [`[OCR INFO] Hardware Acceleration: WebGPU=${hasWebGPU}, WebGL=${hasWebGL}`]);

        } catch (e) {
            console.log('[OCR Offscreen] Error checking provider:', e);
        }

        await loadDictionary();
        console.log('[OCR Offscreen] Models ready');
        return true;
    } catch (error) {
        console.error('[OCR Offscreen] Model init failed:', error);
        return false;
    }
}

/**
 * Load image from base64 (uses createImageBitmap for offscreen compatibility)
 */
async function loadImage(src: string): Promise<ImageBitmap> {
    // Fetch the base64 data and convert to blob
    const response = await fetch(src);
    const blob = await response.blob();
    return await createImageBitmap(blob);
}

/**
 * Preprocess for detection
 */
function preprocessForDetection(img: ImageBitmap): { tensor: ort.Tensor; scale: number } {
    const scale = Math.min(DET_INPUT_SIZE / img.width, DET_INPUT_SIZE / img.height);
    const newWidth = Math.round(img.width * scale);
    const newHeight = Math.round(img.height * scale);

    const paddedWidth = Math.ceil(newWidth / 32) * 32;
    const paddedHeight = Math.ceil(newHeight / 32) * 32;

    const canvas = new OffscreenCanvas(paddedWidth, paddedHeight);
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, paddedWidth, paddedHeight);
    ctx.drawImage(img, 0, 0, newWidth, newHeight);

    const imageData = ctx.getImageData(0, 0, paddedWidth, paddedHeight);
    const data = imageData.data;

    const mean = [0.485, 0.456, 0.406];
    const std = [0.229, 0.224, 0.225];

    const float32Data = new Float32Array(3 * paddedHeight * paddedWidth);

    for (let i = 0; i < paddedHeight * paddedWidth; i++) {
        float32Data[i] = (data[i * 4] / 255 - mean[0]) / std[0];
        float32Data[paddedHeight * paddedWidth + i] = (data[i * 4 + 1] / 255 - mean[1]) / std[1];
        float32Data[2 * paddedHeight * paddedWidth + i] = (data[i * 4 + 2] / 255 - mean[2]) / std[2];
    }

    return {
        tensor: new ort.Tensor('float32', float32Data, [1, 3, paddedHeight, paddedWidth]),
        scale,
    };
}

/**
 * Preprocess for recognition
 */
function preprocessForRecognition(img: ImageBitmap, box: number[][]): ort.Tensor {
    const minX = Math.min(...box.map(p => p[0]));
    const maxX = Math.max(...box.map(p => p[0]));
    const minY = Math.min(...box.map(p => p[1]));
    const maxY = Math.max(...box.map(p => p[1]));

    const width = maxX - minX;
    const height = maxY - minY;

    const scale = REC_INPUT_HEIGHT / height;
    const newWidth = Math.max(Math.round(width * scale), 10);

    const canvas = new OffscreenCanvas(newWidth, REC_INPUT_HEIGHT);
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, newWidth, REC_INPUT_HEIGHT);
    ctx.drawImage(img, minX, minY, width, height, 0, 0, newWidth, REC_INPUT_HEIGHT);

    const imageData = ctx.getImageData(0, 0, newWidth, REC_INPUT_HEIGHT);
    const data = imageData.data;

    const float32Data = new Float32Array(3 * REC_INPUT_HEIGHT * newWidth);

    for (let i = 0; i < REC_INPUT_HEIGHT * newWidth; i++) {
        float32Data[i] = (data[i * 4] / 255 - 0.5) / 0.5;
        float32Data[REC_INPUT_HEIGHT * newWidth + i] = (data[i * 4 + 1] / 255 - 0.5) / 0.5;
        float32Data[2 * REC_INPUT_HEIGHT * newWidth + i] = (data[i * 4 + 2] / 255 - 0.5) / 0.5;
    }

    return new ort.Tensor('float32', float32Data, [1, 3, REC_INPUT_HEIGHT, newWidth]);
}

/**
 * Decode recognition output
 */
function decodeRecognition(output: Float32Array, dims: readonly number[]): string {
    const seqLen = dims[1];
    const vocabSize = dims[2];

    let result = '';
    let prevIdx = 0;

    for (let t = 0; t < seqLen; t++) {
        let maxIdx = 0;
        let maxVal = -Infinity;

        for (let v = 0; v < vocabSize; v++) {
            const val = output[t * vocabSize + v];
            if (val > maxVal) {
                maxVal = val;
                maxIdx = v;
            }
        }

        if (maxIdx !== 0 && maxIdx !== prevIdx && maxIdx < dictionary.length) {
            result += dictionary[maxIdx];
        }
        prevIdx = maxIdx;
    }

    return result.trim();
}

/**
 * Extract text boxes from detection output using better algorithm
 */
function extractBoxes(detOutput: Float32Array, dims: readonly number[], scale: number): number[][][] {
    const height = dims[2];
    const width = dims[3];
    const threshold = 0.2; // Lower threshold for more detections
    const minBoxHeight = 5;
    const minBoxWidth = 10;

    // Create binary mask
    const mask = new Uint8Array(height * width);
    for (let i = 0; i < height * width; i++) {
        mask[i] = detOutput[i] > threshold ? 1 : 0;
    }

    const boxes: number[][][] = [];
    const visited = new Uint8Array(height * width);

    // Simple connected component labeling
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const idx = y * width + x;
            if (mask[idx] === 0 || visited[idx] === 1) continue;

            // BFS to find connected region
            let minX = x, maxX = x, minY = y, maxY = y;
            const queue: number[][] = [[x, y]];
            visited[idx] = 1;

            while (queue.length > 0) {
                const [cx, cy] = queue.shift()!;

                // 8-directional neighbors
                const neighbors = [
                    [cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1],
                    [cx - 1, cy - 1], [cx + 1, cy - 1], [cx - 1, cy + 1], [cx + 1, cy + 1]
                ];

                for (const [nx, ny] of neighbors) {
                    if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
                        const nidx = ny * width + nx;
                        if (mask[nidx] === 1 && visited[nidx] === 0) {
                            visited[nidx] = 1;
                            queue.push([nx, ny]);
                            minX = Math.min(minX, nx);
                            maxX = Math.max(maxX, nx);
                            minY = Math.min(minY, ny);
                            maxY = Math.max(maxY, ny);
                        }
                    }
                }
            }

            const boxWidth = maxX - minX;
            const boxHeight = maxY - minY;

            // Filter by size and aspect ratio
            if (boxWidth >= minBoxWidth && boxHeight >= minBoxHeight) {
                // Add padding
                const padX = Math.max(2, boxWidth * 0.05);
                const padY = Math.max(2, boxHeight * 0.1);

                const box = [
                    [(minX - padX) / scale, (minY - padY) / scale],
                    [(maxX + padX) / scale, (minY - padY) / scale],
                    [(maxX + padX) / scale, (maxY + padY) / scale],
                    [(minX - padX) / scale, (maxY + padY) / scale],
                ];
                boxes.push(box);
            }
        }
    }

    // Sort boxes top-to-bottom, left-to-right
    boxes.sort((a, b) => {
        const aY = (a[0][1] + a[2][1]) / 2;
        const bY = (b[0][1] + b[2][1]) / 2;
        if (Math.abs(aY - bY) > 20) return aY - bY;
        return a[0][0] - b[0][0];
    });

    return boxes;
}


/**
 * Extract text from image
 */
async function extractText(imageBase64: string): Promise<string> {
    try {
        const initialized = await initModels();
        if (!initialized || !detSession || !recSession) {
            return '[OCR Error: Models not loaded]';
        }

        // Check if input is PDF
        if (imageBase64.startsWith('data:application/pdf') || imageBase64.includes('application/pdf')) {
            console.log('[OCR Offscreen] Detected PDF input');

            // Load PDF document
            const pdfData = await fetch(imageBase64).then(res => res.arrayBuffer());
            const pdfBytes = new Uint8Array(pdfData);

            console.log(`[OCR Offscreen] Loading PDF... (Size: ${pdfBytes.length})`);

            if (!pdfjsLib.getDocument) {
                throw new Error('pdfjsLib.getDocument is undefined. Import failed.');
            }

            // Disable worker - workers don't work in offscreen documents
            const loadingTask = pdfjsLib.getDocument({
                data: pdfBytes,
                useWorkerFetch: false,
                isEvalSupported: false,
                useSystemFonts: true,
            } as any);
            const pdf = await loadingTask.promise;

            const totalPages = pdf.numPages;
            const MAX_PAGES = 20; // Limit for performance
            const pagesToProcess = Math.min(totalPages, MAX_PAGES);

            console.log(`[OCR Offscreen] PDF loaded with ${totalPages} pages (processing ${pagesToProcess})`);

            const results: string[] = [];

            // Process each page (with limit)
            for (let i = 1; i <= pagesToProcess; i++) {
                const pageStart = performance.now();
                console.log(`[OCR Offscreen] Processing page ${i}/${pagesToProcess}...`);

                try {
                    const page = await pdf.getPage(i);

                    // Use getTextContent - extracts text directly without rendering
                    const textContent = await page.getTextContent();

                    // Extract text from items
                    const pageText = textContent.items
                        .map((item: any) => item.str || '')
                        .filter((s: string) => s.trim().length > 0)
                        .join(' ');

                    const pageTime = Math.round(performance.now() - pageStart);
                    console.log(`[OCR Offscreen] Page ${i}/${pagesToProcess} done in ${pageTime}ms`);

                    if (pageText.trim().length > 0) {
                        results.push(`[Page ${i}]\n${pageText}`);
                    }
                } catch (pageError) {
                    console.warn(`[OCR Offscreen] Page ${i} failed:`, pageError);
                    results.push(`[Page ${i}]\n[Error processing page]`);
                }
            }

            // Add truncation notice if there are more pages
            if (totalPages > MAX_PAGES) {
                results.push(`\n[Truncated: ${totalPages - MAX_PAGES} more pages not processed]`);
            }

            return results.join('\n\n') || '[No text extracted from PDF]';
        }

        const img = await loadImage(imageBase64);
        console.log(`[OCR Offscreen] Processing ${img.width}x${img.height}`);

        // Detection
        const { tensor: detInput, scale } = preprocessForDetection(img);

        // Get actual input name from model
        const detInputName = detSession.inputNames[0];
        const detOutputName = detSession.outputNames[0];

        const detResults = await detSession.run({ [detInputName]: detInput });
        const detOutput = detResults[detOutputName];
        const data = detOutput.data as Float32Array;

        const boxes = extractBoxes(data, detOutput.dims, scale);
        console.log(`[OCR Offscreen] Found ${boxes.length} text regions`);

        if (boxes.length === 0) return '[No text detected]';

        // Recognition
        const texts: string[] = [];
        for (const box of boxes) {
            try {
                const recInput = preprocessForRecognition(img, box);
                const recInputName = recSession.inputNames[0];
                const recResults = await recSession.run({ [recInputName]: recInput });
                const recOutput = recResults[recSession.outputNames[0]];
                const text = decodeRecognition(recOutput.data as Float32Array, recOutput.dims);
                if (text.length > 0) texts.push(text);
            } catch (e) {
                console.warn('[OCR Offscreen] Recognition failed:', e);
            }
        }

        return texts.join(' ') || '[No text recognized]';

    } catch (error) {
        console.error('[OCR Offscreen] Error:', error);
        return `[OCR Error: ${error instanceof Error ? error.message : 'Unknown'}]`;
    }
}

// Listen for messages from background script
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === 'ocr') {
        extractText(message.imageBase64).then(text => {
            sendResponse({ text });
        });
        return true; // Keep channel open for async response
    }

    if (message.type === 'benchmark') {
        runBenchmark().then(results => {
            sendResponse({ results });
        });
        return true;
    }
});

/**
 * Run benchmark for all providers
 */
async function runBenchmark(): Promise<Record<string, string>> {
    const providers = ['webgpu', 'webgl', 'wasm'];
    const results: Record<string, string> = {};

    // Create a dummy image for testing
    const canvas = new OffscreenCanvas(640, 480);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 640, 480);
    ctx.fillStyle = 'black';
    ctx.font = '30px Arial';
    ctx.fillText('Benchmark Test Text', 50, 50);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    const reader = new FileReader();
    const base64 = await new Promise<string>(resolve => {
        reader.onload = () => resolve(reader.result as string);
        reader.readAsDataURL(blob);
    });

    console.log('[OCR Offscreen] Starting benchmark...');

    for (const provider of providers) {
        try {
            console.log(`[OCR Offscreen] Benchmarking ${provider}...`);
            const startInit = performance.now();
            await initModels(provider);
            const initTime = Math.round(performance.now() - startInit);

            const startInfer = performance.now();
            await extractText(base64);
            const inferTime = Math.round(performance.now() - startInfer);

            results[provider] = `Init: ${initTime}ms | Infer: ${inferTime}ms`;
            console.log(`[OCR Offscreen] ${provider}: ${results[provider]}`);
        } catch (e) {
            console.error(`[OCR Offscreen] ${provider} failed:`, e);
            results[provider] = 'Failed';
        }
    }

    // Restore auto mode
    await initModels('auto');
    return results;
}

console.log('[OCR Offscreen] Ready');
