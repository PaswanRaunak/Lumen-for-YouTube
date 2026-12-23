// Run explicitly with playwright-core and Chromium installed. The fixture intercepts all page
// requests so the real MV3 content scripts and storage can run without a YouTube account.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright-core");
const extension = path.resolve(import.meta.dirname, "..");
const fixture = `<!doctype html><html><head><style>
  html { font-size: 10px; } body { margin: 0 }
  ytd-app, ytd-page-manager, ytd-browse, ytd-rich-grid-renderer, ytd-rich-item-renderer { display: block }
  ytd-rich-item-renderer img { width: 100% }
  ytd-masthead { display: block }
  #test-stripes { position: absolute; inset: 0; background: repeating-linear-gradient(
    130deg, #082044 0px 25px, #95cefd 25px 34px, #113459 34px 60px, #ff9a40 60px 69px); }
</style></head><body><ytd-app>
  <div id="test-stripes"></div>
  <div id="masthead-container"><ytd-masthead id="masthead"></ytd-masthead></div>
  <ytd-page-manager id="page-manager" class="ytd-app">
    <ytd-browse page-subtype="home"><ytd-rich-grid-renderer>
      <div id="contents" class="ytd-rich-grid-renderer"></div>
    </ytd-rich-grid-renderer></ytd-browse>
    <ytd-watch-flexy hidden><div id="movie_player"></div></ytd-watch-flexy>
  </ytd-page-manager></ytd-app></body></html>`;

async function addCard(page, index, channel = true) {
  await page.evaluate(({ index, channel }) => {
    const item = document.createElement("ytd-rich-item-renderer");
    item.innerHTML = `<a href="/watch?v=sample0000${index}" class="ytLockupViewModelContentImage">
      <img src="/fallback${index}.svg"></a>
      <h3><a href="/watch?v=sample0000${index}">Film ${index}</a></h3>
      ${channel ? '<a href="/@studio">Studio</a>' : ""}`;
    document.getElementById("contents").append(item);
  }, { index, channel });
}

async function navigate(page, route) {
  await page.evaluate((route) => {
    history.pushState({}, "", route);
    document.querySelector("ytd-browse").hidden = route !== "/";
    document.querySelector("ytd-watch-flexy").hidden = route === "/";
    window.dispatchEvent(new Event("yt-navigate-finish"));
  }, route);
}

async function replaceVideo(page, color) {
  await page.evaluate(async (color) => {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const video = document.createElement("video");
    video.muted = true;
    video.className = "html5-main-video";
    video.srcObject = canvas.captureStream(0);
    const player = document.getElementById("movie_player");
    window.oldVideo = player.firstChild;
    player.replaceChildren(video);
    window.source = ctx;
    window.track = video.srcObject.getVideoTracks()[0];
    window.track.requestFrame();
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await video.play();
  }, color);
}

async function waitForColor(page, component) {
  await page.waitForFunction((component) => {
    const canvas = document.getElementById("gt-ambient-canvas");
    return canvas?.getContext("2d").getImageData(20, 20, 1, 1).data[component] > 230;
  }, component);
}

test("unpacked extension responds to a changing feed, popup and player", async (t) => {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    executablePath: process.env.LUMEN_CHROME || chromium.executablePath(),
    headless: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    viewport: { width: 1280, height: 820 },
  });
  t.after(() => context.close());
  context.setDefaultTimeout(6000);
  const errors = [];
  context.on("weberror", (error) => errors.push(error.error().message));
  const popup = context.pages()[0];
  await popup.goto("chrome://extensions/");
  const id = await popup.locator("extensions-item").first().getAttribute("id");
  await popup.goto(`chrome-extension://${id}/src/popup/popup.html`);
  await popup.locator("#mode-status.is-active").waitFor();
  assert.ok((await popup.locator(".popup-shell").boundingBox()).height <= 600);
  const page = await context.newPage();
  let releaseThumbnail;
  const pendingThumbnail = new Promise((resolve) => { releaseThumbnail = resolve; });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: fixture });
    if (url.pathname.includes("sample00002")) return route.fulfill({ status: 404 });
    if (url.pathname.includes("sample00005")) return pendingThumbnail.then(() => route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"/>',
    }));
    if (!/\.(svg|jpg)$/.test(url.pathname)) return route.abort();
    return route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#205580"/></svg>',
    });
  });
  await page.goto("https://www.youtube.com/");
  const rail = page.locator("#gt-rail");
  const hero = page.locator("#gt-hero");
  const title = page.locator(".gt-hero-title");
  await rail.waitFor();

  await t.test("glass controls preview before commit, persist, reset independently and respect reduced motion", async () => {
    await popup.bringToFront();
    const preview = popup.locator("#replay");
    const blur = popup.locator("#opt-glass-blur");
    const rootValue = (key, value) => page.waitForFunction(([key, value]) =>
      document.documentElement.style.getPropertyValue(key) === value, [key, value]);
    const stored = (key) => popup.evaluate(async (key) => (await chrome.storage.sync.get(key))[key], key);
    const input = (el, value) => el.evaluate((control, value) => {
      control.value = value;
      control.dispatchEvent(new Event("input", { bubbles: true }));
    }, value);
    await preview.waitFor();
    await preview.evaluate((el) => el.click());
    await popup.waitForFunction(() => document.getElementById("replay").getBoundingClientRect().top <
      document.querySelector(".preview").getBoundingClientRect().top + 33);
    await popup.waitForFunction(() => !document.getElementById("replay").style.transform);
    await popup.waitForFunction(() => getComputedStyle(document.getElementById("replay"))
      .backdropFilter.includes("#gt-lens-"));
    const original = await preview.evaluate((el) => getComputedStyle(el).backdropFilter);
    await input(blur, 24);
    await rootValue("--gt-blur", "24px");
    assert.equal(await popup.locator("#val-glass-blur").textContent(), "24px");
    assert.equal(await stored("glassBlur"), undefined, "Preview must not write to sync storage");
    assert.equal(await popup.locator("#gt-optics feGaussianBlur").getAttribute("stdDeviation"), "24");
    assert.equal(await preview.evaluate((el) => getComputedStyle(el).backdropFilter), original);
    await blur.dispatchEvent("change");
    await popup.waitForFunction(async () => (await chrome.storage.sync.get("glassBlur")).glassBlur === 24);

    await input(popup.locator("#opt-transparency"), 82);
    await rootValue("--gt-transparency", "0.82");
    await popup.reload();
    await rootValue("--gt-transparency", "0.52");
    await popup.locator("#mode-status.is-active").waitFor();
    assert.equal(await blur.inputValue(), "24");

    await popup.locator("#opt-refraction").press("Home");
    await page.waitForFunction(() => {
      const maps = [...document.querySelectorAll("#gt-optics feDisplacementMap")];
      return maps.length > 0 && maps.every((el) => el.getAttribute("scale") === "0");
    });
    await popup.locator("#opt-spring").press("Home");
    assert.ok(await preview.isDisabled());
    await popup.locator("#opt-spring").press("End");
    assert.ok(await preview.isEnabled());
    await popup.emulateMedia({ reducedMotion: "reduce" });
    await popup.waitForFunction(() => document.getElementById("replay").disabled);
    await popup.emulateMedia({ reducedMotion: "no-preference" });
    await popup.evaluate(() => chrome.storage.sync.set({ ambientSpread: 216 }));
    await popup.locator("#reset-glass").click();
    await rootValue("--gt-blur", "12px");
    await popup.waitForFunction(async () => (await chrome.storage.sync.get("springBounce")).springBounce === 50);
    assert.equal(await stored("refractionStrength"), 100);
    assert.equal(await stored("ambientSpread"), 216);
    await popup.locator("#tab-glass").press("ArrowRight");
    await popup.locator("#opt-hero").waitFor();
    assert.ok((await popup.locator(".popup-shell").boundingBox()).height <= 600);
    await page.bringToFront();
  });

  await t.test("the masthead refracts moving pixels only at the rim and respects solid mode", async () => {
    const bar = page.locator("ytd-masthead");
    await page.waitForFunction(() => getComputedStyle(document.querySelector("ytd-masthead"))
      .backdropFilter.includes("#gt-lens-"));
    const lens = await bar.evaluate((el) => getComputedStyle(el).backdropFilter.match(/#gt-lens-\d+/)[0]);
    const displacement = page.locator(lens + " feDisplacementMap");
    const scale = await displacement.getAttribute("scale");
    const box = await bar.boundingBox();
    const sample = (dy) => page.screenshot({ clip: { x: box.x + 80, y: box.y + dy, width: 360, height: 6 } });
    const edge = await sample(3);
    const center = await sample(24);
    await displacement.evaluate((el) => el.setAttribute("scale", "0"));
    assert.ok(!edge.equals(await sample(3)), "Changing the lens must shift the stripe edges");
    assert.ok(center.equals(await sample(24)), "The center must stay still");
    await displacement.evaluate((el, value) => el.setAttribute("scale", value), scale);
    assert.ok(edge.equals(await sample(3)), "Restoring the lens must restore the pixels");
    await page.locator("#test-stripes").evaluate((el) => { el.style.backgroundPosition = "15px 0"; });
    assert.ok(!edge.equals(await sample(3)), "The lens should sample the current background");
    await page.emulateMedia({ forcedColors: "active" });
    await page.waitForFunction(() => !document.querySelector("#gt-optics filter"));
    assert.equal(await bar.evaluate((el) => getComputedStyle(el).backdropFilter), "none");
    await page.emulateMedia({ forcedColors: "none" });
    await page.locator("#test-stripes").evaluate((el) => el.remove());
  });

  await t.test("an interrupted panel springs back open without hiding or losing focus", async () => {
    const trigger = page.locator("#gt-ambient-trigger");
    await trigger.click();
    await page.waitForFunction(() => document.querySelector("#gt-ambient-popover").style.opacity === "");
    const continuous = await trigger.evaluate(async (button) => {
      const panel = document.getElementById("gt-ambient-popover");
      button.click();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const before = panel.style.transform;
      button.click();
      return !!before && before === panel.style.transform && !panel.hidden && !panel.inert;
    });
    assert.ok(continuous);
    await page.waitForFunction(() => document.getElementById("gt-ambient-popover").style.transform === "");
    assert.equal(await trigger.getAttribute("aria-expanded"), "true");
    assert.equal(await page.locator("#gt-amb-enabled:focus").count(), 1);
    await page.keyboard.press("Escape");
    await page.locator("#gt-ambient-popover").waitFor({ state: "hidden" });
  });

  await t.test("late cards, thumbnail fallback, keyboard focus and replacement grid", async () => {
    await addCard(page, 1);
    await hero.waitFor();
    assert.equal(await page.locator(".gt-hero-controls").isVisible(), false);
    await addCard(page, 2, false);
    await page.locator(".gt-hero-dot").nth(1).waitFor();
    await page.locator(".gt-hero-dot").first().press("ArrowRight");
    await page.locator('.gt-hero-backdrop[src$="fallback2.svg"]').waitFor();
    assert.equal(await title.textContent(), "Film 2");
    assert.equal(await page.locator(".gt-hero-cta--secondary").isVisible(), false);
    assert.equal(await page.locator(".gt-hero-dot:focus").getAttribute("aria-selected"), "true");
    await addCard(page, 3);
    await page.locator(".gt-hero-dot").nth(2).waitFor();
    assert.equal(await title.textContent(), "Film 2");
    await page.locator(".gt-hero-dot").nth(2).click();
    await page.locator('.gt-hero-backdrop[src*="sample00003"]').waitFor();
    await page.locator("ytd-rich-item-renderer h3 a").nth(2).evaluate((el) => {
      el.firstChild.data = "Updated title";
    });
    await title.filter({ hasText: "Updated title" }).waitFor();
    await page.locator("ytd-rich-grid-renderer").evaluate((grid) => {
      const replacement = grid.cloneNode(true);
      replacement.querySelector("#contents").replaceChildren();
      grid.replaceWith(replacement);
    });
    await hero.waitFor({ state: "hidden" });
    await addCard(page, 4);
    await title.filter({ hasText: "Film 4" }).waitFor();
    assert.equal(await page.locator("[data-gt-hero-source]").count(), 1);
  });

  await t.test("popup sync, compact mode, feedback and Classic restoration", async () => {
    await popup.locator("#tab-general").click();
    const reversed = await page.locator("#gt-collapse-trigger").evaluate(async (button) => {
      const pane = document.querySelector(".gt-rail-pane");
      const width = () => pane.getBoundingClientRect().width;
      const wide = width();
      button.click();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const moving = width();
      button.click();
      return moving < wide && moving > 72 && Math.abs(width() - moving) < 0.1;
    });
    assert.ok(reversed, "Rail width should reverse without a jump");
    await page.waitForFunction(() => !document.querySelector(".gt-rail-pane").style.transform);
    await page.locator("#gt-collapse-trigger").click();
    await popup.locator("#opt-compact:checked").waitFor();
    await page.locator("#gt-feedback-trigger").click();
    await page.locator("#gt-fb-note").fill("Looks good");
    await page.getByRole("button", { name: "Save note" }).click();
    await popup.getByText("1 note saved").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#gt-feedback-trigger:focus").count(), 1);
    await popup.locator("#opt-enabled").uncheck();
    await rail.waitFor({ state: "hidden" });
    assert.equal(await hero.isVisible(), false);
    assert.equal(await page.locator("[data-gt-hero-source]").count(), 0);
    assert.equal(await page.locator("html[dark], body[dark]").count(), 0);
    assert.equal(await page.locator("#gt-optics filter").count(), 0);
    await popup.locator("#opt-enabled").check();
    await hero.waitFor();
    await page.locator("#gt-ambient-trigger").click();
    await page.locator("#gt-amb-blur").press("ArrowRight");
    await popup.getByText("41px").waitFor();
    await page.getByRole("button", { name: "Reset" }).click();
    await popup.getByText("40px").waitFor();
    await page.keyboard.press("Escape");
  });

  await t.test("small screens, reduced motion and visible focus", async () => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await addCard(page, 5);
    await page.locator(".gt-hero-dot").nth(1).waitFor();
    for (const width of [320, 360, 390, 768, 1024]) {
      await page.setViewportSize({ width, height: 720 });
      await page.locator("#gt-ambient-trigger").click();
      const panel = await page.locator("#gt-ambient-popover").boundingBox();
      assert.ok(panel.x >= 0 && panel.y >= 0 && panel.x + panel.width <= width);
      await page.keyboard.press("Escape");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.ok(await page.locator(".gt-rail-nav").evaluate((n) => n.scrollWidth <= n.clientWidth));
    }
    await page.getByLabel("Next spotlight video").click();
    assert.equal(await hero.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
    await page.getByLabel("Previous spotlight video").click();
    const finished = page.waitForEvent("requestfinished", (r) => r.url().includes("sample00005"));
    releaseThumbnail();
    await finished;
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.match(await page.locator(".gt-hero-backdrop").getAttribute("src"), /sample00004/);
    assert.equal(await title.textContent(), "Film 4");
    await page.emulateMedia({ reducedMotion: "no-preference" });
  });

  await t.test("video swaps, stale pause events and fullscreen", async () => {
    await navigate(page, "/watch?v=sample00004");
    await replaceVideo(page, "red");
    await waitForColor(page, 0);
    await replaceVideo(page, "blue");
    await waitForColor(page, 2);
    await page.evaluate(() => {
      window.oldVideo.dispatchEvent(new Event("pause"));
      window.track.requestFrame();
      window.source.fillStyle = "lime";
      window.source.fillRect(0, 0, 300, 150);
    });
    await waitForColor(page, 1);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate(() => new Promise((resolve) => {
      document.querySelector("video").requestVideoFrameCallback(() => resolve());
      window.track.requestFrame();
      window.source.fillStyle = "red";
      window.source.fillRect(0, 0, 300, 150);
    }));
    await waitForColor(page, 1);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await waitForColor(page, 0);
    await page.evaluate(() => document.documentElement.requestFullscreen());
    await rail.waitFor({ state: "hidden" });
    assert.equal(await page.locator("#gt-ambient-stage").isVisible(), false);
    await page.evaluate(() => document.exitFullscreen());
    await rail.waitFor();
    await page.locator("#gt-ambient-stage").waitFor();
    await navigate(page, "/");
    await hero.waitFor();
    assert.equal(await page.locator("#gt-ambient-stage").isVisible(), false);
  });

  assert.deepEqual(errors, []);
});
