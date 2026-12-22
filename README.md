# g3n_gu4rd (AI Prompt Reader)

A Chrome extension (Manifest V3) that shows the prompt you are typing into Google Gemini or ChatGPT in real time, lists the files you attach, and extracts the text of images and PDFs on your device with ONNX-based OCR and pdf.js.

The extension's display name is **AI Prompt Reader** (`manifest.json`, version 1.1.0).

## Features

- **Live prompt** on `gemini.google.com`, `chatgpt.com` and `chat.openai.com`. The content script finds the prompt box, follows it when the site replaces it, and keeps the line breaks.
- **File list** of what you add on those sites with the file picker, drag and drop, or paste. It keeps the last 10 files (duplicates are matched by name and size), a 96 px thumbnail of images, and the first 500 characters of text-like files (`.txt`, `.md`, `.json`, `.js`, `.ts`, `.py`, `.html`, `.css`, `.xml`, `.csv`).
- **On-device OCR for images.** A text-detection model (`det.onnx`) finds the lines and a recognition model (`rec.onnx`) reads them. They run in an offscreen page with `onnxruntime-web`, on the GPU through WebGPU where possible and otherwise on the CPU (WASM).
- **PDF text extraction** from the PDF's text layer with `pdfjs-dist`, up to 20 pages per file.
- **Popup** that:
  - shows the live prompt with a character count, click-to-expand and a Copy button
  - lists the files with their status and the first 200 characters of the extracted text (hover for all of it)
  - can clear the file list
  - runs a speed benchmark that times model loading and reading on the GPU (WebGPU) and the CPU (WASM)
- **Local processing.** Nothing is sent to a server. The models, the WASM files and the PDF worker are part of the extension.

## Requirements

- Google Chrome 116 or newer
- To build: Bun (the repo includes `bun.lock`), or Node.js with npm
- To run the tests: Node.js 22.18 or newer

## Installation

```bash
git clone https://github.com/WXK-AI/g3n_gu4rd.git
cd g3n_gu4rd
bun install
bun run build
```

With npm, run `npm install` and then `npm run build` instead.

To load the result in Chrome:

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select the `dist/` folder.
4. Reload any Gemini or ChatGPT tab that was already open.

## Usage

1. Open Gemini or ChatGPT and start typing in the prompt box.
2. Click the extension's toolbar icon. The popup shows the current prompt as you type.
3. Attach an image or a PDF in the chat. It appears under **Captured Files**, and its text shows once it has been read.
4. Click **Clear** to remove all captured files.

The popup shows "Could not connect" when the active tab is not one of the supported sites, or when the tab was open before the extension was installed or updated.

## Development

| Command             | What it does                                                    |
|---------------------|-----------------------------------------------------------------|
| `bun run dev`       | Rebuilds into `dist/` on every change, with debug logs          |
| `bun run build`     | Production build into `dist/`                                   |
| `bun run typecheck` | Type-checks with `tsc --noEmit`                                 |
| `bun run test`      | Unit tests with Node's own test runner                          |
| `bun run test:e2e`  | Loads `dist/` in Chromium and uses it on stand-in pages (see below) |

After a rebuild, click the reload button on the extension card in `chrome://extensions`.

The browser test needs `CHROME_PATH` to point to Chromium or Chrome for Testing, because the regular Chrome no longer loads extensions from the command line. GitHub runs all of these checks on every pull request and on `main`, and keeps the tested build and a picture of the popup. The pages it uses are stand-ins, so it can't notice when Gemini or ChatGPT change.

The icon is drawn by `tools/draw-icons.py`, which needs Python with Pillow. Run it only to change the icon.

**Debugging:** open `chrome://extensions`, find the extension and click **service worker**, or **offscreen.html** while files are being read. Logs never contain prompt text, file names or extracted text.

## How it works

```text
Gemini / ChatGPT tab
  └─ src/content.ts ──(prompt)──> chrome.storage.local
        │  captureFile {file, kind, dataUrl}
        ▼
  src/background.ts (service worker) ──(file list)──> chrome.storage.local
        │  offscreen:extract {id, kind, dataUrl}          │
        ▼                                                 ▼
  src/offscreen.ts, one file at a time               popup/popup.ts
        ├─ src/ocr.ts: onnxruntime-web, images       (asks the tab for the prompt every
        └─ src/pdf.ts: pdfjs-dist, PDF text layer     second, follows the file list)
        │  extractResult {id, ok, text}
        ▼
  src/background.ts stores the text
```

`chrome.runtime.sendMessage` reaches every page of the extension, so each message type has exactly one receiver. The types are in `src/types.ts`:

| Message               | From → To                   | Purpose                                      |
|-----------------------|-----------------------------|----------------------------------------------|
| `getPrompt`           | popup → content script      | Get the current prompt                       |
| `captureFile`         | content script → background | List a file and extract its text             |
| `clearFiles`          | popup → background          | Empty the file list                          |
| `benchmark`           | popup → background          | Time each backend                            |
| `offscreen:extract`   | background → offscreen      | Read an image or PDF; answered at once       |
| `offscreen:benchmark` | background → offscreen      | Run the benchmark                            |
| `extractResult`       | offscreen → background      | The text, or why it could not be read        |

## Configuration

There are no environment variables or settings pages. You can change these values in the source:

| Setting | Location | Default |
|---------|----------|---------|
| Detection size (longest side, px) | `DET_MAX_SIDE` in `src/ocr-core.ts` | `1280` |
| Detection threshold and box padding | `DET_THRESHOLD`, `PAD_X`, `PAD_Y` in `src/ocr-core.ts` | `0.2`, `0.8`, `0.5` |
| Max PDF pages | `MAX_PAGES` in `src/pdf.ts` | `20` |
| Files kept, largest file, longest stored text | `src/types.ts` | 10, 40 MB, 200,000 characters |
| Prompt-box selectors | `GEMINI_INPUT_SELECTORS`, `CHATGPT_INPUT_SELECTORS` in `src/content.ts` | see file |
| Supported sites | `host_permissions` and `content_scripts.matches` in `manifest.json` | Gemini, ChatGPT |

## Privacy

Everything stays on your device. The latest prompt and the file list (names, thumbnails, extracted text) are kept in `chrome.storage.local` until they are replaced, cleared or the extension is removed. See [PRIVACY.md](PRIVACY.md).

## Known limitations

- The prompt-box selectors depend on how Gemini and ChatGPT build their pages and may break when those sites change.
- OCR reads English and other Latin-script text, plus Greek letters and common symbols. The bundled model can't read Chinese, Japanese, Korean, Arabic, Tamil and other scripts.
- PDFs are read from their text layer only, so a scanned PDF gives "No text found".
- Rotated, curved or very small text is not read well.
- SVG images are listed but not read.

## Publishing

[docs/chrome-web-store.md](docs/chrome-web-store.md) has the store text, the reason for each permission and what is still to be done.

## Third-party components

The OCR models are PaddleOCR models. [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists where they and the bundled libraries come from, and their licenses.
