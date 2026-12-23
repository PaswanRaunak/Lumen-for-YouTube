(function (root) {
  "use strict";

  const GLASS_DEFAULTS = Object.freeze({
    glassTransparency: 52,
    glassBlur: 12,
    refractionStrength: 100,
    springBounce: 50,
  });

  const DEFAULT_SETTINGS = Object.freeze({
    ...GLASS_DEFAULTS,
    enabled: true,
    compactRail: false,
    hideShorts: true,
    showHero: true,
    ambientLight: true,
    ambientBlur: 40,
    ambientSpread: 260,
    ambientIntensity: 90,
  });

  const NAV_ITEMS = Object.freeze([
    { id: "home", label: "Home", href: "/" },
    { id: "subscriptions", label: "Subscriptions", href: "/feed/subscriptions" },
    { id: "history", label: "History", href: "/feed/history" },
    { id: "watch-later", label: "Watch Later", href: "/playlist?list=WL" },
    { id: "playlists", label: "Playlists", href: "/feed/playlists" },
    { id: "liked", label: "Liked", href: "/playlist?list=LL" },
  ]);

  function clampNumber(val, min, max, fallback) {
    if (typeof val !== "number" && !(typeof val === "string" && val.trim())) return fallback;
    const num = Number(val);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, Math.round(num)));
  }

  function normalizeSettings(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    return {
      glassTransparency: clampNumber(src.glassTransparency, 0, 100, GLASS_DEFAULTS.glassTransparency),
      glassBlur: clampNumber(src.glassBlur, 0, 36, GLASS_DEFAULTS.glassBlur),
      refractionStrength: clampNumber(src.refractionStrength, 0, 200, GLASS_DEFAULTS.refractionStrength),
      springBounce: clampNumber(src.springBounce, 0, 100, GLASS_DEFAULTS.springBounce),
      enabled: typeof src.enabled === "boolean" ? src.enabled : DEFAULT_SETTINGS.enabled,
      compactRail:
        typeof src.compactRail === "boolean" ? src.compactRail : DEFAULT_SETTINGS.compactRail,
      hideShorts:
        typeof src.hideShorts === "boolean" ? src.hideShorts : DEFAULT_SETTINGS.hideShorts,
      showHero: typeof src.showHero === "boolean" ? src.showHero : DEFAULT_SETTINGS.showHero,
      ambientLight:
        typeof src.ambientLight === "boolean" ? src.ambientLight : DEFAULT_SETTINGS.ambientLight,
      ambientBlur: clampNumber(src.ambientBlur, 8, 120, DEFAULT_SETTINGS.ambientBlur),
      ambientSpread: clampNumber(src.ambientSpread, 100, 320, DEFAULT_SETTINGS.ambientSpread),
      ambientIntensity: clampNumber(
        src.ambientIntensity,
        20,
        100,
        DEFAULT_SETTINGS.ambientIntensity
      ),
    };
  }

  function detectRoute(pathname, search) {
    const path = typeof pathname === "string" ? pathname.replace(/\/+$/, "") : "";
    if (!path) return "home";
    if (path === "/watch" || path.startsWith("/live/")) return "watch";
    if (path === "/results") return "search";
    if (path === "/feed/subscriptions") return "subscriptions";
    if (path === "/feed/history") return "history";
    if (path === "/feed/playlists") return "playlists";
    if (path === "/playlist") {
      const list = new URLSearchParams(search).get("list");
      if (list === "WL") return "watch-later";
      if (list === "LL") return "liked";
    }
    if (path === "/shorts" || path.startsWith("/shorts/")) return "shorts";
    return "browse";
  }

  function extractVideoId(href) {
    if (typeof href !== "string" || !href) return null;
    try {
      const url = new URL(href, "https://www.youtube.com");
      if (!["www.youtube.com", "youtube.com", "m.youtube.com"].includes(url.hostname)) return null;
      if (url.protocol !== "https:" && url.protocol !== "http:") return null;
      const v = url.pathname === "/watch" && url.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{6,20}$/.test(v)) return v;
      const parts = url.pathname.split("/").filter(Boolean);
      if ((parts[0] === "shorts" || parts[0] === "live") && parts[1]) {
        return /^[A-Za-z0-9_-]{6,20}$/.test(parts[1]) ? parts[1] : null;
      }
      return null;
    } catch {
      return null;
    }
  }

  function buildHighResThumbnail(videoId, fallbackSrc) {
    if (videoId) {
      return `https://i.ytimg.com/vi/${videoId}/hq720.jpg`;
    }
    return typeof fallbackSrc === "string" ? fallbackSrc : "";
  }

  function wrapIndex(index, length) {
    if (!Number.isInteger(index) || !Number.isInteger(length) || length <= 0) return 0;
    const mod = index % length;
    return mod < 0 ? mod + length : mod;
  }

  function sampleAmbientColors(rgbaPixels, width, height) {
    if (!rgbaPixels || !Number.isInteger(width) || !Number.isInteger(height) ||
        width <= 0 || height <= 0 || rgbaPixels.length < width * height * 4) {
      return { left: [10, 132, 255], right: [72, 168, 255] };
    }
    let lr = 0, lg = 0, lb = 0, lc = 0;
    let rr = 0, rg = 0, rb = 0, rc = 0;
    const mid = Math.max(1, Math.floor(width / 2));

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const a = rgbaPixels[i + 3];
        if (a < 16) continue;
        if (x < mid) {
          lr += rgbaPixels[i];
          lg += rgbaPixels[i + 1];
          lb += rgbaPixels[i + 2];
          lc++;
        } else {
          rr += rgbaPixels[i];
          rg += rgbaPixels[i + 1];
          rb += rgbaPixels[i + 2];
          rc++;
        }
      }
    }

    const boost = (sum, count, fallback) => {
      if (!count) return fallback;
      const val = Math.round(sum / count);
      return Math.min(255, Math.max(24, val));
    };

    return {
      left: [boost(lr, lc, 10), boost(lg, lc, 132), boost(lb, lc, 255)],
      right: [boost(rr, rc, 72), boost(rg, rc, 168), boost(rb, rc, 255)],
    };
  }

  function findLetterboxCrop(rgbaPixels, width, height) {
    if (!rgbaPixels || !Number.isInteger(width) || !Number.isInteger(height) ||
        width < 8 || height < 8 || rgbaPixels.length < width * height * 4) {
      return { leftRatio: 0, rightRatio: 1, topRatio: 0, bottomRatio: 1 };
    }
    const maxCropRows = Math.floor(height * 0.24);
    const maxCropCols = Math.floor(width * 0.24);
    const rowLuma = (y) => {
      let sum = 0;
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        sum += rgbaPixels[i] * 0.299 + rgbaPixels[i + 1] * 0.587 + rgbaPixels[i + 2] * 0.114;
      }
      return sum / width;
    };
    const colLuma = (x, yStart, yEnd) => {
      let sum = 0;
      const count = Math.max(1, yEnd - yStart);
      for (let y = yStart; y < yEnd; y++) {
        const i = (y * width + x) * 4;
        sum += rgbaPixels[i] * 0.299 + rgbaPixels[i + 1] * 0.587 + rgbaPixels[i + 2] * 0.114;
      }
      return sum / count;
    };

    let top = 0;
    while (top < maxCropRows && rowLuma(top) < 16) top++;

    let bottom = height - 1;
    while (bottom > height - 1 - maxCropRows && rowLuma(bottom) < 16) bottom--;

    if (top === maxCropRows && bottom === height - 1 - maxCropRows && rowLuma(top) < 16) {
      return { leftRatio: 0, rightRatio: 1, topRatio: 0, bottomRatio: 1 };
    }
    if (bottom - top < Math.floor(height * 0.45)) {
      top = 0;
      bottom = height - 1;
    }

    let left = 0;
    while (left < maxCropCols && colLuma(left, top, bottom + 1) < 16) left++;

    let right = width - 1;
    while (right > width - 1 - maxCropCols && colLuma(right, top, bottom + 1) < 16) right--;

    if (right - left < Math.floor(width * 0.45)) {
      left = 0;
      right = width - 1;
    }

    return {
      leftRatio: left / width,
      rightRatio: (right + 1) / width,
      topRatio: top / height,
      bottomRatio: (bottom + 1) / height,
    };
  }

  // Keeps ids unique when several notes land in the same millisecond.
  let feedbackSequence = 0;

  // Metadata rows that are counts or dates, never a channel name.
  const METADATA_LINE_PATTERN = /(\bviews?\b|\bago\b|\bsubscribers?\b|\bwatching\b|•)/i;

  function pickChannelName(candidates) {
    if (!Array.isArray(candidates)) return "";
    for (const candidate of candidates) {
      const text = typeof candidate === "string" ? candidate.trim() : "";
      if (!text) continue;
      if (METADATA_LINE_PATTERN.test(text)) continue;
      return text;
    }
    return "";
  }

  function createFeedbackEntry(input) {
    const data = input && typeof input === "object" ? input : {};
    const allowedSentiments = new Set(["clean", "confusing", "broken"]);
    const sentiment = allowedSentiments.has(data.sentiment) ? data.sentiment : "clean";
    const note = typeof data.note === "string" ? data.note.trim().slice(0, 280) : "";
    const route = typeof data.route === "string" && data.route ? data.route : "home";
    const viewport =
      typeof data.viewport === "string" && /^\d+x\d+$/.test(data.viewport)
        ? data.viewport
        : "unknown";

    feedbackSequence += 1;

    return {
      id: `fb_${Date.now()}_${feedbackSequence.toString(36)}`,
      sentiment,
      note,
      route,
      viewport,
      createdAt: new Date().toISOString(),
    };
  }

  // One small, clipped light per glass panel. No animation loop while the pointer is still.
  function addGlassReflection(panel) {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)");
    const light = document.createElement("span");
    light.className = "gt-reflection";
    light.setAttribute("aria-hidden", "true");
    panel.prepend(light);
    let frame = 0;
    let x, y;
    const clear = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      light.classList.remove("is-lit");
    };
    panel.addEventListener("pointermove", (event) => {
      if (motion.matches || event.pointerType === "touch") return;
      x = event.clientX;
      y = event.clientY;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const rect = light.getBoundingClientRect();
        light.style.setProperty("--gt-reflection-x", Math.round(x - rect.left) + "px");
        light.style.setProperty("--gt-reflection-y", Math.round(y - rect.top) + "px");
        light.classList.add("is-lit");
      });
    }, { passive: true });
    panel.addEventListener("pointerleave", clear);
    panel.addEventListener("pointercancel", clear);
  }

  const api = {
    GLASS_DEFAULTS,
    addGlassReflection,
    DEFAULT_SETTINGS,
    NAV_ITEMS,
    clampNumber,
    normalizeSettings,
    detectRoute,
    extractVideoId,
    buildHighResThumbnail,
    wrapIndex,
    sampleAmbientColors,
    findLetterboxCrop,
    pickChannelName,
    createFeedbackEntry,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.GlassTubeCore = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
