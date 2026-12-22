# Publishing on the Chrome Web Store

Text and answers for the store's forms. Nothing here has been submitted.

## Listing

**Name:** AI Prompt Reader

**Summary** (from `manifest.json`, at most 132 characters): See the prompt you are typing in Gemini or ChatGPT, and the text of images and PDFs you attach, read on your own device.

**Category:** Tools

**Language:** English

**Description:**

> AI Prompt Reader shows you exactly what you are about to send to Gemini or ChatGPT.
>
> - See the prompt you are typing, with its length, and copy it with one click.
> - See the last 10 files you attached with the file picker, drag and drop, or paste.
> - Read the text of attached images (PNG, JPG and WebP) and PDFs, to check what is in them.
>
> Everything happens on your device. The text recognition models are part of the extension, and nothing you type or attach is sent anywhere by it.
>
> Good to know: images are read in English and other languages that use the Latin alphabet. PDFs are read from their text, up to 20 pages, so scanned PDFs show no text.
>
> This is an independent extension. It is not made or endorsed by Google or OpenAI.

## Privacy tab

**Single purpose:** Shows the prompt that the user is typing in Gemini or ChatGPT, and the text of the files they attach there.

**Why each permission is needed:**

| Permission | Reason |
|---|---|
| `storage` | Keeps the latest prompt and the list of the last 10 attached files on the user's computer, so that the popup can show them. |
| `offscreen` | Runs the bundled text recognition models and the PDF reader. They need a canvas, WebGPU and web workers, which a service worker doesn't have. |
| Host access to `gemini.google.com`, `chatgpt.com` and `chat.openai.com` | Reads the prompt box and the files that the user attaches on these three sites. The extension has no access to other sites. |

**Remote code:** No. All scripts, WebAssembly files and models are in the package.

**Data use:** The extension handles *website content* (the prompt text, and attached files and the text in them) and *personal communications* (prompts can be messages to a chat service). It processes and stores them only on the user's computer. The three certifications on that page (no sale of data, no use for unrelated purposes, no use for credit decisions) match what the code does. The publisher has to confirm them.

**Privacy policy address:** `https://github.com/WXK-AI/g3n_gu4rd/blob/main/PRIVACY.md`

## Package

Every run of the [Test workflow](https://github.com/WXK-AI/g3n_gu4rd/actions/workflows/test.yml) on `main` keeps the tested build as `extension`. To make it yourself:

```bash
bun install --frozen-lockfile
bun run build
cd dist && zip -r ../ai-prompt-reader.zip .
```

Raise `version` in `manifest.json` and `package.json` for every upload after the first.

## Still to be done by the publisher

- [ ] Choose a license for this repository. Without one, others have no right to reuse the code.
- [ ] Try the extension on the live Gemini and ChatGPT sites. The automatic test uses stand-in pages.
- [ ] Look at the icon. It is a blue letter G, which could be mistaken for a Google product, and the store rejects icons that imply that.
- [ ] Take at least one screenshot of 1280 x 800 pixels, and a promotional image of 440 x 280.
- [ ] Register as a Chrome Web Store developer, which has a one-time fee, then upload the zip, fill in the forms and submit.
