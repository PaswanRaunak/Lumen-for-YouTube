import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const core = require("../src/content/core.js");
const glass = require("../src/content/glass.js");
const rootDir = path.resolve(import.meta.dirname, "..");

test("lens normals point inward, converge at rounded corners and leave the center neutral", () => {
  const map = glass.lensMap(100, 60, 20, 16, 100, 60);
  const pixel = (x, y) => [...map.slice((y * 100 + x) * 4, (y * 100 + x + 1) * 4)];
  assert.deepEqual(pixel(50, 30), [128, 128, 255, 255]);
  assert.ok(pixel(1, 30)[0] > pixel(9, 30)[0] && pixel(9, 30)[0] > 128);
  assert.ok(pixel(98, 30)[0] < 128);
  assert.ok(pixel(50, 1)[1] > 128 && pixel(50, 58)[1] < 128);
  const [red, green, frost] = pixel(6, 6);
  assert.equal(red, green);
  assert.ok(red > 128 && frost < 10);
});

test("springs preserve momentum on reversal and settle independently of frame rate", () => {
  for (const damping of [0.78, 1]) {
    const initial = { value: 0, velocity: 0, target: 1, response: 0.32, damping };
    const a = { ...initial }, b = { ...initial };
    for (let i = 0; i < 4; i++) glass.advance(a, 1 / 60);
    for (let i = 0; i < 8; i++) glass.advance(b, 1 / 120);
    assert.ok(Math.abs(a.value - b.value) < 1e-9);
    assert.ok(Math.abs(a.velocity - b.velocity) < 1e-9);
    a.target = 0;
    glass.advance(a, 0.002);
    assert.ok(a.value > b.value && a.velocity > 0);
    glass.advance(a, 1);
    assert.ok(Math.abs(a.value) < 0.001 && Math.abs(a.velocity) < 0.001);
  }
});

test("manifest.json is valid MV3 and references existing files", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes("storage"));

  const iconPaths = Object.values(manifest.icons);
  for (const rel of iconPaths) {
    const buf = fs.readFileSync(path.join(rootDir, rel));
    assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  }

  assert.ok(fs.existsSync(path.join(rootDir, manifest.action.default_popup)));
  for (const scriptBlock of manifest.content_scripts) {
    for (const file of [...scriptBlock.css, ...scriptBlock.js]) {
      assert.ok(fs.existsSync(path.join(rootDir, file)), `Missing ${file}`);
    }
  }
});

test("normalizeSettings merges defaults, clamps sliders, and ignores bad types", () => {
  assert.deepEqual(core.normalizeSettings(null), core.DEFAULT_SETTINGS);
  assert.deepEqual(
    core.normalizeSettings({
      enabled: false,
      compactRail: "yes",
      ambientLight: false,
      ambientBlur: 500,
      ambientSpread: 40,
      ambientIntensity: "bad",
    }),
    {
      ...core.GLASS_DEFAULTS,
      enabled: false,
      compactRail: false,
      hideShorts: true,
      showHero: true,
      ambientLight: false,
      ambientBlur: 120,
      ambientSpread: 100,
      ambientIntensity: 90,
    }
  );
});

test("glass controls preserve zeroes, clamp extremes and keep the previous default look", () => {
  const defaults = core.normalizeSettings({ ambientBlur: 78 });
  assert.equal(defaults.glassTransparency, 52);
  assert.equal(defaults.glassBlur, 12);
  assert.equal(defaults.refractionStrength, 100);
  assert.equal(defaults.springBounce, 50);
  const limited = core.normalizeSettings({
    glassTransparency: -30, glassBlur: 120, refractionStrength: 400, springBounce: 0,
  });
  assert.equal(limited.glassTransparency, 0);
  assert.equal(limited.glassBlur, 36);
  assert.equal(limited.refractionStrength, 200);
  assert.equal(limited.springBounce, 0);
  assert.equal(core.normalizeSettings({ glassBlur: null }).glassBlur, 12);
  assert.equal(core.normalizeSettings({ refractionStrength: 0 }).refractionStrength, 0);
  assert.deepEqual(glass.springParameters(0.3, 0.87, 50), { response: 0.3, damping: 0.87 });
  assert.ok(glass.springParameters(0.3, 0.87, 100).damping < glass.springParameters(0.3, 0.87, 5).damping);
});

test("findLetterboxCrop trims dark horizontal and vertical bars", () => {
  const w = 10;
  const h = 10;
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const isBar = y < 2 || y >= 8 || x < 1 || x >= 9;
      const val = isBar ? 0 : 180;
      const i = (y * w + x) * 4;
      px[i] = val;
      px[i + 1] = val;
      px[i + 2] = val;
      px[i + 3] = 255;
    }
  }
  const crop = core.findLetterboxCrop(px, w, h);
  assert.equal(crop.topRatio, 0.2);
  assert.equal(crop.bottomRatio, 0.8);
  assert.equal(crop.leftRatio, 0.1);
  assert.equal(crop.rightRatio, 0.9);
});

test("sampleAmbientColors computes left and right palette averages", () => {
  const pixels = new Uint8ClampedArray([
    200, 40, 40, 255,   40, 220, 80, 255,
    200, 40, 40, 255,   40, 220, 80, 255,
  ]);
  const res = core.sampleAmbientColors(pixels, 2, 2);
  assert.deepEqual(res.left, [200, 40, 40]);
  assert.deepEqual(res.right, [40, 220, 80]);
  const fallback = core.sampleAmbientColors(null, 0, 0);
  assert.deepEqual(fallback.left, [10, 132, 255]);
});

test("detectRoute classifies core YouTube routes", () => {
  assert.equal(core.detectRoute("/", ""), "home");
  assert.equal(core.detectRoute("/watch", "?v=dQw4w9WgXcQ"), "watch");
  assert.equal(core.detectRoute("/feed/subscriptions", ""), "subscriptions");
  assert.equal(core.detectRoute("/feed/history", ""), "history");
  assert.equal(core.detectRoute("/feed/playlists", ""), "playlists");
  assert.equal(core.detectRoute("/playlist", "?list=WL"), "watch-later");
  assert.equal(core.detectRoute("/playlist", "?list=LL"), "liked");
  assert.equal(core.detectRoute("/results", "?search_query=music"), "search");
});

test("routes honor path boundaries, query keys and full playlist IDs", () => {
  assert.equal(core.detectRoute("/playlist", "?list=WLbackup"), "browse");
  assert.equal(core.detectRoute("/playlist", "?otherlist=LL"), "browse");
  assert.equal(core.detectRoute("/playlist/", "?index=4&list=%57L"), "watch-later");
  assert.equal(core.detectRoute("/watchlist", ""), "browse");
  assert.equal(core.detectRoute("/live/abcdef01234", ""), "watch");
  assert.equal(core.detectRoute("/shorts/abcdef01234", ""), "shorts");
  assert.equal(core.extractVideoId("https://example.org/watch?v=abcdef01234"), null);
  assert.equal(core.extractVideoId("/results?v=abcdef01234"), null);
});

test("invalid slider types and incomplete pixel data use real defaults", () => {
  for (const value of [false, null, [], " ", {}, Infinity]) {
    assert.equal(core.normalizeSettings({ ambientSpread: value }).ambientSpread, 260);
  }
  assert.equal(core.normalizeSettings({ ambientBlur: "85.9" }).ambientBlur, 86);
  const pixels = new Uint8ClampedArray(4);
  assert.deepEqual(core.sampleAmbientColors(pixels, 4, 8), core.sampleAmbientColors(null, 0, 0));
  assert.deepEqual(core.findLetterboxCrop(new Uint8ClampedArray(32 * 18 * 4), 32, 18),
    { leftRatio: 0, topRatio: 0, rightRatio: 1, bottomRatio: 1 });
  assert.equal(core.wrapIndex(NaN, 3), 0);
});

test("extractVideoId and buildHighResThumbnail handle valid and fallback URLs", () => {
  assert.equal(core.extractVideoId("https://www.youtube.com/watch?v=abc123XYZ_0"), "abc123XYZ_0");
  assert.equal(core.extractVideoId("/shorts/xyz987654"), "xyz987654");
  assert.equal(core.extractVideoId("/feed/subscriptions"), null);
  assert.equal(
    core.buildHighResThumbnail("abc123XYZ_0", "fallback.jpg"),
    "https://i.ytimg.com/vi/abc123XYZ_0/hq720.jpg"
  );
  assert.equal(core.buildHighResThumbnail(null, "fallback.jpg"), "fallback.jpg");
});

test("wrapIndex wraps carousel indices cleanly", () => {
  assert.equal(core.wrapIndex(0, 5), 0);
  assert.equal(core.wrapIndex(5, 5), 0);
  assert.equal(core.wrapIndex(-1, 5), 4);
  assert.equal(core.wrapIndex(7, 5), 2);
  assert.equal(core.wrapIndex(2, 0), 0);
});

test("createFeedbackEntry sanitizes sentiment and truncates notes", () => {
  const entry = core.createFeedbackEntry({
    sentiment: "invalid-value",
    note: `  ${"a".repeat(320)}  `,
    route: "watch",
    viewport: "1440x900",
  });
  assert.equal(entry.sentiment, "clean");
  assert.equal(entry.note.length, 280);
  assert.equal(entry.route, "watch");
  assert.equal(entry.viewport, "1440x900");
  assert.ok(entry.createdAt.length > 0);
});

test("CSS includes required accessibility media queries and grid layout", () => {
  const tokensCss = fs.readFileSync(path.join(rootDir, "src/styles/tokens.css"), "utf8");
  const ottCss = fs.readFileSync(path.join(rootDir, "src/styles/glass-ott.css"), "utf8");

  assert.match(tokensCss, /prefers-reduced-transparency:\s*reduce/);
  assert.match(tokensCss, /prefers-contrast:\s*more/);
  assert.match(tokensCss, /prefers-reduced-motion:\s*reduce/);
  assert.match(ottCss, /color-scheme:\s*dark/);
  assert.match(ottCss, /min-height:\s*100dvh/);
  assert.match(ottCss, /grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(310px,\s*1fr\)\)/);
  assert.match(ottCss, /touch-action:\s*manipulation/);
  assert.match(ottCss, /overscroll-behavior:\s*contain/);
  assert.match(ottCss, /content-visibility:\s*auto/);
  assert.match(ottCss, /scale\(calc\(var\(--gt-ambient-spread,\s*2\.6\)\s*\*\s*2\.4\)\)/);
  assert.match(ottCss, /:focus-visible/);
  assert.equal(
    /(^|[\s:(])[\d.]+rem\b/.test(ottCss),
    false,
    "Avoid rem units in YouTube content CSS (html is 10px)"
  );
});

test("UI files contain zero em-dashes", () => {
  const uiFiles = [
    "src/content/glass.js",
    "src/popup/popup.html",
    "src/popup/popup.js",
    "src/content/core.js",
    "src/content/main.js",
  ];
  for (const rel of uiFiles) {
    const text = fs.readFileSync(path.join(rootDir, rel), "utf8");
    assert.equal(text.includes("\u2014"), false, `Unexpected em-dash in ${rel}`);
  }
});

test("project files contain no emoji", () => {
  const emoji =
    /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{1F1E6}-\u{1F1FF}]/u;
  const files = [
    "README.md",
    "manifest.json",
    "src/content/glass.js",
    "src/content/core.js",
    "src/content/main.js",
    "src/popup/popup.html",
    "src/popup/popup.js",
    "src/styles/tokens.css",
    "src/styles/glass-ott.css",
    "src/popup/popup.css",
  ];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(rootDir, rel), "utf8");
    assert.equal(emoji.test(text), false, `Unexpected emoji in ${rel}`);
  }
});

test("createFeedbackEntry keeps ids unique inside one millisecond", () => {
  const ids = new Set();
  for (let i = 0; i < 250; i++) {
    ids.add(core.createFeedbackEntry({ note: `note-${i}` }).id);
  }
  assert.equal(ids.size, 250);
});

test("hero glow is not collapsed behind the card and controls respond to slide count", () => {
  const ottCss = fs.readFileSync(path.join(rootDir, "src/styles/glass-ott.css"), "utf8");

  const glowBlock = ottCss.match(/#gt-hero-glow\s*\{[^}]*\}/);
  assert.ok(glowBlock, "Missing #gt-hero-glow rule");
  assert.equal(
    /height:\s*0\s*;/.test(glowBlock[0]),
    false,
    "A zero-height glow box hides the whole backlight behind the opaque hero card"
  );
  assert.match(
    glowBlock[0],
    /margin:\s*0 auto (calc\(|-\d)/,
    "Glow must not consume layout space"
  );

  assert.match(
    ottCss,
    /#gt-hero\.gt-hero-single \.gt-hero-controls\s*\{[^}]*display:\s*none/,
    "Single-slide heroes must hide the carousel controls"
  );
  assert.match(ottCss, /#gt-toast\s*\{/, "The toast element needs styles");
  assert.match(
    ottCss,
    /html\.gt-route-watch #gt-collapse-trigger\s*\{[^}]*display:\s*none/,
    "Watch Mode forces the compact rail, so the collapse toggle must be hidden"
  );
  assert.equal(ottCss.includes("#gt-ambient-glow"), false, "Dead selector left behind");
});

test("grid keeps non-video cells from leaving a dead column", () => {
  const ottCss = fs.readFileSync(path.join(rootDir, "src/styles/glass-ott.css"), "utf8");

  assert.match(
    ottCss,
    /grid-column:\s*1\s*\/\s*-1/,
    "Tab bars and shelves must span the row instead of occupying the first cell"
  );
  assert.match(
    ottCss,
    /ytd-rich-item-renderer:not\(:has\(a\[href\]\)\)/,
    "Empty placeholders must not occupy a grid cell"
  );
  assert.match(ottCss, /ytd-ad-slot-renderer/);
  assert.match(
    ottCss,
    /ytd-playlist-header-renderer[\s\S]{0,120}height:\s*fit-content/,
    "The playlist side panel must not stretch to the list height"
  );
});

test("bundled font faces resolve to real woff2 files and are web accessible", () => {
  const cssPath = path.join(rootDir, "src/styles/fonts.css");
  const css = fs.readFileSync(cssPath, "utf8");
  const refs = [...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1].trim());
  assert.ok(refs.length > 0, "fonts.css declares no font source");

  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
  const resourceGlobs = (manifest.web_accessible_resources || []).flatMap(
    (entry) => entry.resources || []
  );
  const globToRe = (glob) =>
    new RegExp("^" + glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$");

  for (const ref of refs) {
    const resolved = path.resolve(path.dirname(cssPath), ref);
    assert.ok(fs.existsSync(resolved), `Font file missing for url(${ref}): ${resolved}`);
    const buf = fs.readFileSync(resolved);
    assert.equal(buf.subarray(0, 4).toString("ascii"), "wOF2", `Not a woff2 file: ${ref}`);

    const rel = path.relative(rootDir, resolved).split(path.sep).join("/");
    assert.ok(
      resourceGlobs.some((glob) => globToRe(glob).test(rel)),
      `${rel} is not covered by web_accessible_resources`
    );
  }
});

test("filter chips and playlist actions use the accent instead of stock white", () => {
  const ottCss = fs.readFileSync(path.join(rootDir, "src/styles/glass-ott.css"), "utf8");

  assert.ok(
    ottCss.includes("ytd-feed-filter-chip-bar-renderer yt-chip-shape[selected]"),
    "History, Playlists and Liked filter chips must use the accent selected state"
  );
  assert.ok(
    ottCss.includes("ytd-playlist-header-renderer .yt-spec-button-shape-next--filled"),
    "Playlist Play all must not keep the stock white filled pill"
  );
});

test("fullscreen video stands down the glass chrome and the player frame", () => {
  const ottCss = fs.readFileSync(path.join(rootDir, "src/styles/glass-ott.css"), "utf8");
  const mainJs = fs.readFileSync(path.join(rootDir, "src/content/main.js"), "utf8");

  // YouTube fullscreens <html> on current builds, so :fullscreen (and :has(:fullscreen)
  // for player-level fullscreen) must both hide the injected chrome.
  for (const marker of [":fullscreen #gt-rail", ":has(:fullscreen) #gt-rail"]) {
    assert.ok(ottCss.includes(marker), `Missing fullscreen hide rule for ${marker}`);
  }
  assert.match(
    ottCss,
    /:fullscreen[^{]*#page-manager\.ytd-app\s*\{[^}]*margin:\s*0 !important/,
    "Fullscreen must zero the #page-manager margins or the player is pushed off-center"
  );
  assert.match(
    ottCss,
    /:fullscreen[^{]*#movie_player[^{]*\{[^}]*border-radius:\s*0 !important/,
    "Fullscreen must strip the rounded player frame"
  );

  assert.match(
    mainJs,
    /document\.fullscreenElement[^;]*return/,
    "The ambient loop must not keep painting while a video is fullscreen"
  );
  assert.ok(
    mainJs.includes('"fullscreenchange"'),
    "Leaving fullscreen must resume the ambient loop"
  );
});

test("manifest allows clipboard writes and declares a Chrome floor", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
  assert.ok(manifest.permissions.includes("clipboardWrite"));
  assert.equal(typeof manifest.minimum_chrome_version, "string");
  assert.ok(Number(manifest.minimum_chrome_version) >= 105);
});

test("pickChannelName skips view counts and upload times", () => {
  assert.equal(
    core.pickChannelName(["", "   ", "1.2M views", "2 days ago", "MKBHD"]),
    "MKBHD"
  );
  assert.equal(core.pickChannelName(["1.2M views • 2 days ago"]), "");
  assert.equal(core.pickChannelName(["   Zero Lab   "]), "Zero Lab");
  assert.equal(core.pickChannelName(null), "");
  assert.equal(core.pickChannelName([]), "");
});

test("hero card keeps its declared banner ratio and never repeats the badge label", () => {
  const ottCss = fs.readFileSync(path.join(rootDir, "src/styles/glass-ott.css"), "utf8");
  const mainJs = fs.readFileSync(path.join(rootDir, "src/content/main.js"), "utf8");

  const heroBlock = ottCss.match(/\n#gt-hero\s*\{[^}]*\}/);
  assert.ok(heroBlock, "Missing #gt-hero rule");
  assert.match(heroBlock[0], /aspect-ratio:\s*24\s*\/\s*9/);
  assert.equal(
    /max-height:\s*336px/.test(heroBlock[0]),
    false,
    "A 336px cap wins over the 24/9 ratio on desktop and renders a sliced 4:1 strip"
  );
  assert.match(heroBlock[0], /max-height:\s*var\(--gt-hero-height\)/);

  assert.equal(
    mainJs.includes('|| "Featured"'),
    false,
    "Channel must not fall back to the badge word, which printed it twice"
  );
  assert.match(mainJs, /meta\.hidden = !item\.channel/);
});

test("rail tooltips escape the scrollable nav and follow compact rail states", () => {
  const ottCss = fs.readFileSync(path.join(rootDir, "src/styles/glass-ott.css"), "utf8");
  const mainJs = fs.readFileSync(path.join(rootDir, "src/content/main.js"), "utf8");

  assert.equal(
    ottCss.includes("[data-tooltip]:hover::after"),
    false,
    "Pseudo-element tooltips are clipped by the nav scroll container"
  );
  assert.match(ottCss, /#gt-rail-tooltip\s*\{[^}]*position:\s*fixed/);
  assert.match(mainJs, /function showRailTooltip/);
  assert.match(mainJs, /document\.body\.appendChild\(railTooltipEl\)/);
  assert.match(mainJs, /window\.matchMedia\("\(max-width: 960px\)"\)/);
  assert.match(mainJs, /aria-describedby/);
});

test("tablet and watch compact rails drop the empty header and align popovers", () => {
  const ottCss = fs.readFileSync(path.join(rootDir, "src/styles/glass-ott.css"), "utf8");
  const tablet = ottCss.match(/@media \(max-width: 960px\)\s*\{[\s\S]*?\n\}/);
  assert.ok(tablet, "Missing tablet breakpoint");
  assert.match(tablet[0], /\.gt-rail-header\s*\{[^}]*display:\s*none/);
  assert.match(
    tablet[0],
    /#gt-feedback-popover,\s*#gt-ambient-popover\s*\{[^}]*left:\s*calc\(var\(--gt-rail-compact-width\) \+ 28px\)/,
    "Popovers must follow the auto-compact rail on tablets"
  );
  assert.match(ottCss, /html\.gt-route-watch \.gt-rail-header\s*\{[^}]*display:\s*none/);
});

test("popovers and toast stay inside narrow viewports", () => {
  const ottCss = fs.readFileSync(path.join(rootDir, "src/styles/glass-ott.css"), "utf8");
  const popover = ottCss.match(/#gt-feedback-popover,\s*#gt-ambient-popover\s*\{[^}]*\}/);
  assert.ok(popover, "Missing popover base rule");
  assert.match(popover[0], /box-sizing:\s*border-box/);
  assert.match(popover[0], /max-height:\s*calc\(100dvh - 48px\)/);
  assert.match(popover[0], /overflow-y:\s*auto/);

  const mobile = ottCss.match(/@media \(max-width: 767px\)\s*\{[\s\S]*?\n\}/);
  assert.ok(mobile, "Missing mobile breakpoint");
  assert.match(
    mobile[0],
    /html\.gt-enabled #gt-feedback-popover,\s*html\.gt-enabled #gt-ambient-popover\s*\{[^}]*left:\s*12px/,
    "Mobile popover offset must outrank the compact rail rule"
  );
  assert.match(mobile[0], /#gt-toast\s*\{[^}]*bottom:\s*84px/, "Toast must clear the bottom dock");
});

test("popover controls have hover, press, and open-state feedback", () => {
  const ottCss = fs.readFileSync(path.join(rootDir, "src/styles/glass-ott.css"), "utf8");

  assert.match(ottCss, /#gt-feedback-trigger\[aria-expanded="true"\]/);
  assert.match(ottCss, /#gt-ambient-trigger\[aria-expanded="true"\]/);
  assert.match(ottCss, /\.gt-fb-chip:hover\s*\{/);
  assert.match(ottCss, /\.gt-feedback-btn--ghost:hover\s*\{/);
  assert.match(ottCss, /\.gt-fb-chip:active,\s*\.gt-feedback-btn:active\s*\{/);
});

test("ambient sliders show a live accent fill in the popover and popup", () => {
  const ottCss = fs.readFileSync(path.join(rootDir, "src/styles/glass-ott.css"), "utf8");
  const popupCss = fs.readFileSync(path.join(rootDir, "src/popup/popup.css"), "utf8");
  const mainJs = fs.readFileSync(path.join(rootDir, "src/content/main.js"), "utf8");
  const popupJs = fs.readFileSync(path.join(rootDir, "src/popup/popup.js"), "utf8");

  assert.match(ottCss, /\.gt-amb-range\s*\{[^}]*var\(--gt-range-fill/);
  assert.match(popupCss, /\.popup-range\s*\{[^}]*var\(--gt-range-fill/);
  assert.match(mainJs, /function updateRangeFill/);
  assert.match(popupJs, /function updateRangeFill/);
  assert.match(popupJs, /chrome\.storage\.onChanged\.addListener/);
});

test("feedback copy falls back to a selection copy when the async clipboard is blocked", () => {
  const mainJs = fs.readFileSync(path.join(rootDir, "src/content/main.js"), "utf8");
  assert.match(mainJs, /function writeClipboardText/);
  assert.match(mainJs, /execCommand\("copy"\)/);
  assert.match(mainJs, /writeClipboardText\(JSON\.stringify\(list/);
});
