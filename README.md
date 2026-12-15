# g3n_gu4rd (AI Prompt Reader)

A Chrome extension (Manifest V3) that shows the prompt you are typing into Google Gemini or ChatGPT in real time, captures the files you attach, and extracts their text on your device with ONNX-based OCR and pdf.js.

The extension's display name is **AI Prompt Reader** (`manifest.json`, version 1.1.0).

## Features

- **Live prompt capture** on `gemini.google.com`, `chatgpt.com` and `chat.openai.com`. The content script finds the prompt box and updates on every input, key-up, paste and DOM change.
- **File capture** of files you add on those sites with the file picker, drag and drop, or paste. It keeps the last 10 files (duplicates are matched by name and size), stores image previews, and keeps the first 500 characters of text-like files (`.txt`, `.md`, `.json`, `.js`, `.ts`, `.py`, `.html`, `.css`, `.xml`, `.csv`).
- **On-device OCR for images.** A text-detection model (`det.onnx`) finds text regions and a recognition model (`rec.onnx`) reads them with CTC decoding against `dict.txt`. Code comments describe these as PaddleOCR-style models. Inference runs in an offscreen document with `onnxruntime-web`, which tries WebGPU, then WebGL, then WASM.
- **PDF text extraction** from the PDF's text layer with `pdfjs-dist`, up to 20 pages per file.
- **Popup UI** that:
  - shows the live prompt with a character count, click-to-expand and a Copy button
  - lists captured files with OCR status and the first 200 characters of extracted text
  - can clear the file list
  - runs a speed benchmark that times model loading and inference for WebGPU, WebGL and WASM
  - refreshes every second
- **Local processing.** The code sends nothing to external servers. Models, WASM binaries and the PDF worker are bundled with the extension.

## Requirements

- Bun (the repo includes `bun.lock`), or Node.js 18+ with npm
- Google Chrome 116 or newer (the extension uses the Offscreen API and `chrome.runtime.getContexts`)

## Installation

```bash
git clone https://github.com/WXK-AI/g3n_gu4rd.git
cd g3n_gu4rd
bun install
bun run build
```

With npm, run `npm install` and then `npm run build` instead.

The build writes the extension to `dist/`. It copies the models to `dist/models/`, and the ONNX Runtime WASM files and `pdf.worker.mjs` to `dist/assets/`.

To load it in Chrome:

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select the `dist/` folder.

## Usage

1. Open Gemini or ChatGPT and start typing in the prompt box.
2. Click the extension's toolbar icon. The popup shows the current prompt as you type.
3. Attach an image or a PDF in the chat. It appears under **Captured Files**, and the extracted text shows once OCR finishes.
4. Click **Run Speed Benchmark** to compare the WebGPU, WebGL and WASM backends on your machine.
5. Use the trash button to clear captured files.

The popup shows "Could not connect" when the active tab is not one of the supported sites.

## Development

| Command             | What it does                                                    |
|---------------------|-----------------------------------------------------------------|
| `bun run dev`       | Rebuilds into `dist/` on every change (`vite build --watch --mode development`) |
| `bun run build`     | Production build into `dist/`                                  |
| `bun run typecheck` | Type-checks with `tsc --noEmit`                                |

After a rebuild, click the reload button on the extension card in `chrome://extensions`.

**Debugging:** the offscreen document passes its logs to the background service worker. To read OCR logs, open `chrome://extensions`, find the extension and click the **service worker** link. Those lines start with `[Offscreen ...]`. Content-script logs (`[AI Prompt Reader] ...`) appear in the DevTools console of the Gemini or ChatGPT tab.

## How it works

```text
Gemini / ChatGPT tab
  └─ src/content.ts ──(prompt, files)──> chrome.storage.local
        │  runOCR {imageBase64}
        ▼
  src/background.ts (service worker)
        │  creates src/offscreen.html if needed, then sends ocr {imageBase64}
        ▼
  src/offscreen.ts ── onnxruntime-web (det.onnx + rec.onnx) for images
                   └─ pdfjs-dist (text layer) for PDFs
        │  {text}
        ▼
  content.ts saves the extracted text ──> popup/popup.ts
        (polls the tab with getPrompts every second, falls back to storage)
```

Runtime messages:

| Message      | From → To                         | Purpose                                        |
|--------------|-----------------------------------|------------------------------------------------|
| `getPrompts` | popup → content script            | Get the current prompt and captured files      |
| `clearFiles` | popup → content script            | Clear captured files                           |
| `runOCR`     | content script → background       | Extract text from an image or PDF data URL     |
| `ocr`        | background → offscreen            | Run OCR / PDF extraction                       |
| `benchmark`  | popup → background → offscreen    | Time each ONNX execution provider              |
| `log`        | offscreen → background            | Pass offscreen console output to the worker    |

## Configuration

There are no environment variables or settings pages. You can change these values in the source:

| Setting | Location | Default |
|---------|----------|---------|
| Detection input size (longest side, px) | `DET_INPUT_SIZE` in `src/offscreen.ts` | `640` |
| Recognition input height (px) | `REC_INPUT_HEIGHT` in `src/offscreen.ts` | `48` |
| Detection threshold | `threshold` in `extractBoxes()`, `src/offscreen.ts` | `0.2` |
| Max PDF pages | `MAX_PAGES` in `extractText()`, `src/offscreen.ts` | `20` |
| Execution provider order | `initModels()` in `src/offscreen.ts` | `webgpu`, `webgl`, `wasm` |
| Prompt-box selectors | `GEMINI_INPUT_SELECTORS`, `CHATGPT_INPUT_SELECTORS` in `src/content.ts` | see file |
| Supported sites | `host_permissions` and `content_scripts.matches` in `manifest.json` | Gemini, ChatGPT |

## Project structure

```text
g3n_gu4rd/
├── manifest.json          # MV3 manifest (permissions, content script, service worker)
├── vite.config.ts         # Vite + @crxjs/vite-plugin build, static copy of models/WASM
├── package.json           # Scripts and dependencies
├── tsconfig.json
├── bun.lock
├── src/
│   ├── background.ts      # Service worker: manages the offscreen document, relays OCR
│   ├── content.ts         # Content script: prompt and file capture
│   ├── offscreen.html     # Offscreen document host
│   └── offscreen.ts       # ONNX OCR pipeline, PDF text extraction, benchmark
├── popup/
│   ├── popup.html
│   ├── popup.css
│   └── popup.ts           # Popup UI
└── public/
    ├── icon-16.png, icon-32.png, icon-48.png, icon-128.png
    └── models/
        ├── det.onnx       # Text detection model (~2.4 MB)
        ├── rec.onnx       # Text recognition model (~7.8 MB)
        └── dict.txt       # Recognition character dictionary
```

## Privacy

- The current prompt and the captured files, including full image data, are saved in `chrome.storage.local` on your machine. The prompt is overwritten as you type. Files stay until you clear them in the popup or remove the extension.
- Content-script logs include the first 50 characters of each prompt update and appear in the tab's DevTools console.
- Nothing is sent to a remote server.

## Known limitations

- The prompt-box selectors depend on the current Gemini and ChatGPT page structure and may break when those sites change.
- PDFs are read from their text layer only. Scanned PDFs return `[No text extracted from PDF]`.
- OCR uses axis-aligned text boxes, so rotated or curved text is not handled well.
- `chrome.storage.local` holds about 10 MB by default, so several large images can exceed it.
- The source and license of the bundled ONNX models are not documented in this repository.
