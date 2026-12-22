import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractKind, isTextFile, normalizePrompt, textPreview } from '../src/files.ts';

test('a PDF is recognised with and without a MIME type', () => {
    assert.equal(extractKind({ name: 'a.pdf', type: 'application/pdf' }), 'pdf');
    assert.equal(extractKind({ name: 'a.PDF', type: '' }), 'pdf');
    assert.equal(extractKind({ name: 'a.pdf', type: 'application/octet-stream' }), 'pdf');
});

test('images are read, except vector images', () => {
    assert.equal(extractKind({ name: 'shot', type: 'image/png' }), 'image');
    assert.equal(extractKind({ name: 'shot.jpg', type: '' }), 'image');
    assert.equal(extractKind({ name: 'logo.svg', type: 'image/svg+xml' }), null);
    assert.equal(extractKind({ name: 'notes.txt', type: 'text/plain' }), null);
});

test('text files are recognised by type or name', () => {
    assert.ok(isTextFile({ name: 'a', type: 'text/csv' }));
    assert.ok(isTextFile({ name: 'a.md', type: '' }));
    assert.ok(!isTextFile({ name: 'a.zip', type: 'application/zip' }));
});

test('a text preview is cut and marked', () => {
    assert.equal(textPreview('short', true), 'short');
    assert.equal(textPreview('x'.repeat(501), true), 'x'.repeat(500) + '...');
    assert.equal(textPreview('half\uFFFD', false), 'half...');
});

test('a prompt keeps its lines and indentation', () => {
    assert.equal(normalizePrompt('one\n\n\n\ntwo'), 'one\n\ntwo');
    assert.equal(normalizePrompt('\nif x:  \r\n\u00a0 \u00a0 go()\t\n'), 'if x:\n    go()');
    assert.equal(normalizePrompt(null), '');
});
