/** The OCR steps that are plain maths, kept apart from the browser and model APIs. */

export interface Box {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

/**
 * Longest side the detection model sees. 640 made the text of an ordinary full-screen screenshot
 * too small to detect at all.
 */
export const DET_MAX_SIDE = 1280;
/** Small images are enlarged, but not beyond this, because it adds work without adding detail. */
const DET_MAX_UPSCALE = 2;
/** The model needs sides that are multiples of this. */
const DET_STRIDE = 32;
/** The recognition model has a fixed input height. */
export const REC_HEIGHT = 48;

const DET_THRESHOLD = 0.2;
const MIN_BOX_WIDTH = 4;
const MIN_BOX_HEIGHT = 2;
/** The detector marks a shrunken core of each line. These grow it back, in units of its height. */
const PAD_X = 0.8;
const PAD_Y = 0.5;

export const DET_NORM = { mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225] };
export const REC_NORM = { mean: [0.5, 0.5, 0.5], std: [0.5, 0.5, 0.5] };

export function detectionSize(imageWidth: number, imageHeight: number) {
    const scale = Math.min(DET_MAX_SIDE / Math.max(imageWidth, imageHeight), DET_MAX_UPSCALE);
    const width = Math.max(1, Math.round(imageWidth * scale));
    const height = Math.max(1, Math.round(imageHeight * scale));
    return {
        scale,
        width,
        height,
        paddedWidth: Math.ceil(width / DET_STRIDE) * DET_STRIDE,
        paddedHeight: Math.ceil(height / DET_STRIDE) * DET_STRIDE,
    };
}

/** RGBA pixels to a normalised [3, height, width] tensor. */
export function toPlanarRgb(rgba: Uint8ClampedArray, { mean, std }: typeof DET_NORM): Float32Array {
    const pixels = rgba.length / 4;
    const out = new Float32Array(3 * pixels);
    for (let c = 0; c < 3; c++) {
        for (let i = 0; i < pixels; i++) {
            out[c * pixels + i] = (rgba[i * 4 + c] / 255 - mean[c]) / std[c];
        }
    }
    return out;
}

/** Finds connected areas in the detection map and returns them as boxes in image pixels. */
export function findTextBoxes(
    map: ArrayLike<number>,
    mapWidth: number,
    mapHeight: number,
    scale: number,
    imageWidth: number,
    imageHeight: number,
): Box[] {
    const boxes: Box[] = [];
    const seen = new Uint8Array(mapWidth * mapHeight);
    const stack: number[] = [];

    for (let start = 0; start < seen.length; start++) {
        if (seen[start] || map[start] <= DET_THRESHOLD) continue;

        let left = mapWidth, right = 0, top = mapHeight, bottom = 0;
        seen[start] = 1;
        stack.push(start);

        while (stack.length > 0) {
            const at = stack.pop()!;
            const x = at % mapWidth;
            const y = (at - x) / mapWidth;
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);

            for (let ny = Math.max(y - 1, 0); ny <= Math.min(y + 1, mapHeight - 1); ny++) {
                for (let nx = Math.max(x - 1, 0); nx <= Math.min(x + 1, mapWidth - 1); nx++) {
                    const next = ny * mapWidth + nx;
                    if (!seen[next] && map[next] > DET_THRESHOLD) {
                        seen[next] = 1;
                        stack.push(next);
                    }
                }
            }
        }

        const width = right - left;
        const height = bottom - top;
        if (width < MIN_BOX_WIDTH || height < MIN_BOX_HEIGHT) continue;

        const padX = Math.max(2, height * PAD_X);
        const padY = Math.max(2, height * PAD_Y);
        const box = {
            left: Math.max(0, (left - padX) / scale),
            top: Math.max(0, (top - padY) / scale),
            right: Math.min(imageWidth, (right + padX) / scale),
            bottom: Math.min(imageHeight, (bottom + padY) / scale),
        };
        // A box can lie entirely in the padding next to the image
        if (box.right > box.left && box.bottom > box.top) boxes.push(box);
    }

    return boxes;
}

/** Groups boxes into lines, top to bottom, and orders each line left to right. */
export function groupIntoLines(boxes: Box[]): Box[][] {
    const middle = (b: Box) => (b.top + b.bottom) / 2;
    const height = (b: Box) => b.bottom - b.top;
    const lines: Box[][] = [];

    for (const box of [...boxes].sort((a, b) => middle(a) - middle(b))) {
        const line = lines.at(-1);
        const last = line?.at(-1);
        if (line && last && middle(box) - middle(last) < Math.min(height(box), height(last)) / 2) {
            line.push(box);
        } else {
            lines.push([box]);
        }
    }

    return lines.map(line => line.sort((a, b) => a.left - b.left));
}

/** Greedy CTC decoding of a [1, steps, characters] output. Index 0 is the blank. */
export function decodeCtc(output: ArrayLike<number>, steps: number, characters: number, dictionary: string[]): string {
    let text = '';
    let previous = 0;
    for (let t = 0; t < steps; t++) {
        let best = 0;
        for (let c = 1; c < characters; c++) {
            if (output[t * characters + c] > output[t * characters + best]) best = c;
        }
        if (best !== 0 && best !== previous) text += dictionary[best] ?? '';
        previous = best;
    }
    return text.trim();
}

/** The file holds one character per line. The model adds a blank before them and a space after. */
export function parseDictionary(file: string): string[] {
    return ['', ...file.replace(/\r/g, '').replace(/\n+$/, '').split('\n'), ' '];
}
