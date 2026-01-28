import { defineConfig } from 'vite';
import { crx } from '@crxjs/vite-plugin';
import { viteStaticCopy } from 'vite-plugin-static-copy';
import manifest from './manifest.json';

export default defineConfig({
    plugins: [
        crx({ manifest }),
        viteStaticCopy({
            targets: [
                {
                    src: 'public/models/*',
                    dest: 'models',
                },
                {
                    src: 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs',
                    dest: 'assets',
                },
                {
                    src: 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm',
                    dest: 'assets',
                },
                {
                    src: 'node_modules/pdfjs-dist/build/pdf.worker.mjs',
                    dest: 'assets',
                },
            ],
        }),
    ],
    build: {
        outDir: 'dist',
        rollupOptions: {
            input: {
                offscreen: 'src/offscreen.html',
            },
            output: {
                manualChunks: undefined,
            },
        },
    },
    optimizeDeps: {
        exclude: ['onnxruntime-web'],
    },
});
