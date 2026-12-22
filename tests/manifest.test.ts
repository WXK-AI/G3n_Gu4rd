import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url));
const manifest = JSON.parse(read('manifest.json').toString());
const pkg = JSON.parse(read('package.json').toString());

test('the package and the extension have the same version', () => {
    assert.equal(pkg.version, manifest.version);
});

test('the popup carries the extension name', () => {
    assert.ok(read('popup/popup.html').toString().includes(`<title>${manifest.name}</title>`));
});

test('the store accepts the description', () => {
    assert.ok(manifest.description.length <= 132);
});

test('websites can not load the models or other extension files', () => {
    assert.equal(manifest.web_accessible_resources, undefined);
});

test('icons are PNG files of the size they claim', () => {
    for (const [size, path] of Object.entries<string>(manifest.icons)) {
        const file = read(path);
        assert.equal(file.toString('latin1', 1, 4), 'PNG', path);
        assert.deepEqual([file.readUInt32BE(16), file.readUInt32BE(20)], [Number(size), Number(size)], path);
    }
});
