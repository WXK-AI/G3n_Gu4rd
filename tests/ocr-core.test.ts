import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    decodeCtc, detectionSize, findTextBoxes, groupIntoLines, parseDictionary, toPlanarRgb, type Box,
} from '../src/ocr-core.ts';

test('a full HD screenshot keeps enough detail, and tiny images are not blown up', () => {
    assert.deepEqual(detectionSize(1920, 1080), {
        scale: 1280 / 1920, width: 1280, height: 720, paddedWidth: 1280, paddedHeight: 736,
    });
    assert.equal(detectionSize(100, 20).scale, 2);
    const strip = detectionSize(10000, 1);
    assert.ok(strip.height >= 1 && strip.paddedHeight === 32);
});

test('pixels become normalised colour planes', () => {
    const planes = toPlanarRgb(new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]), { mean: [0, 0, 0], std: [1, 1, 1] });
    assert.deepEqual([...planes], [1, 0, 0, 1, 0, 0]);
});

function mapWith(width: number, height: number, areas: [number, number, number, number][]): Float32Array {
    const map = new Float32Array(width * height);
    for (const [x0, y0, x1, y1] of areas) {
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) map[y * width + x] = 0.9;
    }
    return map;
}

test('separate areas become separate boxes in image pixels', () => {
    const map = mapWith(100, 60, [[10, 10, 40, 14], [60, 30, 90, 34]]);
    const boxes = findTextBoxes(map, 100, 60, 0.5, 200, 120);
    assert.equal(boxes.length, 2);
    assert.deepEqual(boxes[0], { left: (10 - 3.2) * 2, top: 16, right: (40 + 3.2) * 2, bottom: 32 });
});

test('boxes stay inside the image, and specks and padding are ignored', () => {
    const map = mapWith(100, 60, [[0, 0, 99, 10], [50, 30, 51, 31], [10, 50, 60, 56]]);
    const boxes = findTextBoxes(map, 100, 60, 1, 100, 40);
    assert.deepEqual(boxes, [{ left: 0, top: 0, right: 100, bottom: 15 }]);
});

test('one area that fills the whole map is found quickly', () => {
    const map = new Float32Array(1280 * 1280).fill(1);
    const start = performance.now();
    assert.equal(findTextBoxes(map, 1280, 1280, 1, 1280, 1280).length, 1);
    assert.ok(performance.now() - start < 2000);
});

test('boxes are read line by line, left to right', () => {
    const box = (left: number, top: number, height = 20): Box => ({ left, top, right: left + 50, bottom: top + height });
    const a = box(0, 3), b = box(100, 0), c = box(0, 22), d = box(100, 25);
    assert.deepEqual(groupIntoLines([d, b, c, a]), [[a, b], [c, d]]);
    // Small print: lines closer than 20 px are still separate lines
    assert.equal(groupIntoLines([box(50, 0, 10), box(0, 12, 10)]).length, 2);
    assert.deepEqual(groupIntoLines([]), []);
});

test('decoding drops blanks and repeats', () => {
    const dictionary = parseDictionary('a\r\nb\n');
    assert.deepEqual(dictionary, ['', 'a', 'b', ' ']);
    const steps = [1, 1, 0, 1, 3, 2, 2, 0];
    const output = steps.flatMap(best => dictionary.map((_, i) => (i === best ? 1 : 0)));
    assert.equal(decodeCtc(output, steps.length, dictionary.length, dictionary), 'aa b');
});
