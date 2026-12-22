import { defineConfig } from 'vite';
import { crx } from '@crxjs/vite-plugin';
import { viteStaticCopy } from 'vite-plugin-static-copy';
import manifest from './manifest.json';

export default defineConfig({
    plugins: [
        crx({ manifest }),
        // Files that are loaded by address at run time, so the bundler can't find them itself.
        // Vite itself copies public/ and the WebAssembly file of ONNX Runtime.
        viteStaticCopy({
            targets: [
                {
                    src: ['node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'node_modules/pdfjs-dist/cmaps'],
                    dest: 'assets',
                },
                {
                    src: 'THIRD_PARTY_NOTICES.md',
                    dest: '.',
                },
            ],
        }),
    ],
    build: {
        outDir: 'dist',
        rollupOptions: {
            input: {
                // Opened by the background worker, so the manifest doesn't mention it
                offscreen: 'src/offscreen.html',
            },
        },
    },
});
