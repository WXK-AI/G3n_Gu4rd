# Privacy

AI Prompt Reader works entirely on your device. It has no server, no account, no analytics and no ads, and it does not send your data anywhere.

## What it reads

Only on `gemini.google.com`, `chatgpt.com` and `chat.openai.com`:

- the text in the prompt box, while you type
- the files you attach with the file picker, by drag and drop, or by paste

## What it stores

In Chrome's local storage for this extension, on your computer and not synced:

- the latest prompt, with its time and the address of the page
- the last 10 files you attached: name, type, size, dates, a small thumbnail of images, the first 500 characters of text files, and the text read from images and PDFs

The files themselves are not stored. They are held in memory while their text is read.

This data is not encrypted by the extension. Anyone who can use your Chrome profile can see it.

## How to delete it

- A new prompt replaces the previous one.
- **Clear** in the popup removes all captured files.
- Removing the extension from Chrome deletes everything.

## Permissions

| Permission | Why |
|---|---|
| Access to the three sites above | To read the prompt box and the files you attach there |
| `storage` | To keep the latest prompt and the file list on your computer |
| `offscreen` | To run the text recognition and the PDF reader, which can't run in the background worker |
