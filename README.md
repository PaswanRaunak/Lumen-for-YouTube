# Lumen for YouTube (Phase 1 MV3 Extension)

Transforms `youtube.com` into a calm, light streaming interface with a responsive thumbnail grid, collapsible category rail, Hero banner, Cinema Watch framing, and an integrated Beta Feedback tool.

Made by Raunak Paswan - [github.com/PaswanRaunak](https://github.com/PaswanRaunak)

## Demo

[![Watch demo](https://img.youtube.com/vi/6LP0kPXDR1o/0.jpg)](https://youtu.be/6LP0kPXDR1o)

## Load Unpacked (Chrome / Edge / Brave / Arc)

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** and select this folder
4. Open [YouTube](https://www.youtube.com) and use the extension popup to toggle **Glass Mode**, **Hero banner**, **Compact sidebar**, or **Hide Shorts shelves**.

## Design notes

- Typography: [Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans) (variable), bundled locally under `assets/fonts` under the SIL Open Font License 1.1 (`assets/fonts/PlusJakartaSans-OFL.txt`). No font requests leave the browser.
- Fullscreen: while a video is fullscreen the rail, ambient glow and player frame stand down automatically.

## Automated Verification

```powershell
node --test tests/verify.mjs
```
