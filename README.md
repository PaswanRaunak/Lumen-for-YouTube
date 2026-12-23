# Lumen for YouTube

Lumen is an open-source Chrome extension for YouTube. It adds a dark glass interface, a featured carousel, a collapsible sidebar and ambient lighting that follows the video.

By [PaswanRaunak](https://github.com/PaswanRaunak)

[Download Lumen](https://github.com/PaswanRaunak/Lumen-for-YouTube/releases/latest/download/lumen-for-youTube.zip) · [Release notes](https://github.com/PaswanRaunak/Lumen-for-YouTube/releases/latest)

## Demo

[![Watch demo](https://img.youtube.com/vi/6LP0kPXDR1o/0.jpg)](https://youtu.be/6LP0kPXDR1o)

## Install

1. Extract the release ZIP to a folder you can keep. If you cloned this repository, use the project folder directly.
2. Open `chrome://extensions` in Chrome 108 or later and enable **Developer mode**.
3. Click **Load unpacked** and select the folder containing `manifest.json`.
4. Open or refresh [YouTube](https://www.youtube.com) and open Lumen from the browser toolbar.

To update, replace the files in that folder, click **Reload** on the extensions page and refresh your YouTube tabs.

## Glass & motion

Drag a slider to preview the effect in the popup and on open YouTube tabs. Release to save. If you close the popup mid-drag, the page returns to the last saved value. With Glass Mode off, the preview stays in the popup.

| Control | Range | Default |
| --- | --- | --- |
| Transparency | 0% (opaque) to 100% (clear) | 52% |
| Glass blur | 0 to 36px | 12px |
| Refraction strength | 0% (flat) to 200% | 100% |
| Spring bounce | 0% (off) to 100% | 50% |

Use **Replay spring** to test the motion. Higher bounce adds more overshoot and a longer settle. The blur value sets the preview radius. Large panels use more diffusion and small controls use less. **Reset defaults** restores just these four sliders.

Use **General** for the hero banner, compact sidebar, Shorts shelves, player glow and feedback. Ambient blur controls the glow behind a video independently of glass blur.

## Design notes

- The toolbar, navigation, carousel controls and popup use a curved displacement map to refract the live backdrop. Chromium applies the lens locally. Lumen never captures a screenshot for this effect. Browsers without SVG backdrop filters keep frosted glass.
- Switches, the sidebar, dialogs and the carousel indicator carry their current speed into a new animation when you reverse direction.
- The carousel uses up to five eligible videos from your home feed. Use the arrow keys while it has focus. An empty feed has no banner.
- Classic view restores the native interface. Glass Mode leaves your YouTube account theme unchanged.
- The sidebar and player glow hide in fullscreen. Reduced motion stops animated reflections, slide transitions and continuous video sampling. Reduced transparency switches the panels to solid surfaces.
- [Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans) is bundled in `assets/fonts` under the SIL Open Font License 1.1.
- Feedback stays in extension storage on this device. **Copy feedback JSON** copies up to 50 saved notes.

## Tests

```powershell
node --test tests/verify.mjs
```

The optional browser suite uses a temporary Chromium profile and local test pages. With Node.js 22 or newer, run

```powershell
npm install --no-save --no-package-lock playwright-core
npx playwright-core install chromium
node --test tests/browser.mjs
```

To use an existing Chromium for Testing installation, set `LUMEN_CHROME` to its executable path.

## Package

To package a committed build from a Git checkout, run

```powershell
git archive --format=zip -o lumen-for-youTube.zip HEAD manifest.json src assets LICENSE
```

## License

Lumen uses the [MIT License](LICENSE). Plus Jakarta Sans uses the [SIL Open Font License 1.1](assets/fonts/PlusJakartaSans-OFL.txt).
