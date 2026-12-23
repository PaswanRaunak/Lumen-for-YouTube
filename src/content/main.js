(function () {
  "use strict";

  const core = globalThis.GlassTubeCore;
  const glass = globalThis.LumenGlass;
  if (!core) return;

  let settings = core.normalizeSettings(null);
  const previews = new Map();

  function updateGlass() {
    const current = { ...settings };
    for (const preview of previews.values()) Object.assign(current, preview);
    glass.configure(current);
  }

  // A popup can close mid-drag. Discard only that popup's temporary changes.
  function connectPreview(port) {
    if (port.name !== "lumen-glass-preview" || port.sender?.id !== chrome.runtime.id) return;
    port.onMessage.addListener((message) => {
      const patch = {};
      for (const key of Object.keys(core.GLASS_DEFAULTS)) {
        if (Number.isFinite(message?.[key])) patch[key] = message[key];
      }
      previews.set(port, patch);
      updateGlass();
    });
    port.onDisconnect.addListener(() => {
      if (previews.delete(port)) updateGlass();
    });
  }
  let heroTimer = null;
  let heroSyncDeadline = 0;
  let ambientTimer = null;
  let ambientVfcId = null;
  let ambientVfcVideo = null;
  let ambientProbeCanvas = null;
  // Set once a tainted probe canvas makes readback impossible.
  let ambientProbeBlocked = false;
  let boundVideoEl = null;
  let videoEvents = null;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let lastAmbientDraw = 0;
  let ambientStaticDrawn = false;
  let observer = null;
  let observerRoot = null;
  let observerRoute = "";
  let heroLoad = 0;
  let lastHeroImage = "";
  let themedBody = null;
  let heroItems = [];
  let heroIndex = 0;
  let lastHeroSignature = "";
  let toastTimer = null;
  let railTooltipEl = null;
  let tooltipTarget = null;

  const ICON_PATHS = {
    brand: "M12 1C13.5 8.3 15.7 10.5 23 12C15.7 13.5 13.5 15.7 12 23C10.5 15.7 8.5 13.5 1 12C8.5 10.5 10.5 8.3 12 1Z",
    home: "M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6h-5v6H4a1 1 0 0 1-1-1z",
    subscriptions: "M4 6h16v12H4zM8 3h8M10 10l5 2.5L10 15z",
    history: "M12 8v4l3 2M3.5 12a8.5 8.5 0 1 0 2.5-6M3 4v4h4",
    "watch-later": "M12 6v6l4 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
    playlists: "M4 7h11M4 12h11M4 17h7M17 13l4 2.5-4 2.5z",
    liked: "M7 11v9H4v-9h3zm3 9h7.2a2 2 0 0 0 1.95-1.56l1.35-6A2 2 0 0 0 18.55 10H14V6.5A2.5 2.5 0 0 0 11.5 4L10 11z",
    collapse: "M15 6l-6 6 6 6",
    next: "M9 6l6 6-6 6",
    ambient: "M12 3v2M12 19v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M3 12h2M19 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
    feedback: "M4 5h16v11H7l-3 3V5z",
    classic: "M12 3a9 9 0 1 0 9 9h-2a7 7 0 1 1-7-7V3zm4.5 2.5L12 10",
    play: "M7 5.5v13l11-6.5z",
    close: "M6 6l12 12M18 6L6 18",
  };

  const FONT_FACES = [
    {
      file: "assets/fonts/Plus_Jakarta_Sans-latin-ext.woff2",
      range:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
    {
      file: "assets/fonts/Plus_Jakarta_Sans-latin.woff2",
      range:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ];

  // A @font-face url() inside injected content script CSS resolves against the page, not
  // the extension, so the font never loads from fonts.css here. Register the faces with
  // absolute extension URLs instead.
  function ensureBundledFont() {
    if (typeof chrome === "undefined" || !chrome.runtime || !chrome.runtime.getURL) return;
    if (!document.fonts || typeof FontFace !== "function") return;
    for (const face of FONT_FACES) {
      try {
        const ff = new FontFace("Plus Jakarta Sans", `url("${chrome.runtime.getURL(face.file)}") format("woff2")`, {
          style: "normal",
          weight: "200 800",
          display: "swap",
          unicodeRange: face.range,
        });
        document.fonts.add(ff);
        ff.load().catch(() => {});
      } catch {
        // A blocked face just falls back to the system stack.
      }
    }
  }

  function createIconSvg(name, className) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", name === "play" || name === "brand" ? "currentColor" : "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.75");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add(className || "gt-rail-svg");

    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", ICON_PATHS[name] || ICON_PATHS.home);
    svg.appendChild(path);
    return svg;
  }

  function animateRailLayout(route) {
    const rail = document.getElementById("gt-rail");
    const feed = document.getElementById("page-manager");
    if (!rail || !feed) return;
    const pane = rail.querySelector(".gt-rail-pane");
    const button = rail.querySelector("#gt-collapse-trigger");
    const target = Number(settings.compactRail);
    const snap = !settings.enabled || route === "watch" || window.matchMedia("(max-width: 960px)").matches;
    const style = getComputedStyle(rail);
    const wide = parseFloat(style.getPropertyValue("--gt-rail-width"));
    const compact = parseFloat(style.getPropertyValue("--gt-rail-compact-width"));
    const width = target ? compact : wide;
    // Only the glass stretches. Keep icons, text and thumbnails at their natural scale.
    glass.spring(rail, target, (value, done) => {
      const delta = (target - value) * (wide - compact);
      const scale = (width + delta) / width;
      pane.style.transform = done ? "" : `scaleX(${scale})`;
      pane.style.borderRadius = done ? "" : `${26 / scale}px / 26px`;
      button.style.translate = done ? "" : `${delta}px`;
      feed.style.translate = done ? "" : `${delta}px`;
      if (done) rail.style.removeProperty("--gt-label-visibility");
      else rail.style.setProperty("--gt-label-visibility", String(Math.max(0, 1 - 2 * value)));
    }, { initial: 1 - target, damping: 0.94, response: 0.36, snap });
  }

  function applyRootClasses() {
    const root = document.documentElement;
    const route = core.detectRoute(location.pathname, location.search);

    updateGlass();
    const railChanged = root.classList.contains("gt-rail-compact") !== settings.compactRail;
    root.classList.toggle("gt-enabled", settings.enabled);
    glass.enable(settings.enabled);
    if (settings.enabled) glass.attach(document.querySelector("ytd-masthead, #masthead:not(:has(ytd-masthead))"), 10);
    // Native components use YouTube's own changing palette variables. Scope its dark
    // palette to this body, leaving the user's theme and the html attribute untouched.
    if (settings.enabled && document.body && !document.body.hasAttribute("dark")) {
      themedBody = document.body;
      themedBody.setAttribute("dark", "");
    } else if (!settings.enabled && themedBody) {
      themedBody.removeAttribute("dark");
      themedBody = null;
    }
    root.classList.toggle("gt-rail-compact", settings.compactRail);
    root.classList.toggle("gt-hide-shorts", settings.hideShorts);
    root.classList.toggle("gt-ambient-light", settings.ambientLight);
    root.classList.toggle("gt-route-watch", route === "watch");
    root.dataset.gtRoute = route;
    if (railChanged) animateRailLayout(route);

    const ambientBtn = document.getElementById("gt-ambient-trigger");
    if (ambientBtn) {
      ambientBtn.setAttribute("aria-pressed", String(settings.ambientLight));
    }
    const collapseBtn = document.getElementById("gt-collapse-trigger");
    if (collapseBtn) {
      collapseBtn.setAttribute("aria-pressed", String(settings.compactRail));
    }
    applyAmbientCssVars();
    syncAmbientControlsUi();
    hideRailTooltip();
    if (!settings.enabled) {
      closeAmbientPopover(false);
      closeFeedbackPopover(false);
    }
  }

  function navigateSpa(href) {
    // Prefer guide/masthead anchors so the click runs through YouTube's router.
    let target;
    try {
      target = new URL(href, location.origin);
    } catch {
      location.assign(href);
      return;
    }

    const matches = [];
    for (const el of document.querySelectorAll("a[href]")) {
      if (!(el instanceof HTMLAnchorElement)) continue;
      if (el.closest("#gt-rail, #gt-hero") || el.target === "_blank" || el.hasAttribute("download")) continue;
      const raw = el.getAttribute("href");
      if (!raw || raw.startsWith("#") || raw.startsWith("javascript:")) continue;
      let resolved;
      try {
        resolved = new URL(raw, location.origin);
      } catch {
        continue;
      }
      if (resolved.origin !== target.origin || resolved.pathname !== target.pathname ||
          resolved.search !== target.search) continue;
      matches.push(el);
    }

    const routerLink = matches.find(
      (el) => el.closest("#guide") || el.closest("#masthead-container") || el.closest("ytd-mini-guide-renderer")
    );
    const chosen = routerLink || matches[0];
    if (chosen) {
      chosen.click();
      return;
    }
    location.assign(href);
  }

  function showGlassToast(message) {
    if (!document.body) return;
    const existing = document.getElementById("gt-toast");
    if (existing) existing.remove();
    if (toastTimer) clearTimeout(toastTimer);
    const toast = document.createElement("div");
    toast.id = "gt-toast";
    toast.setAttribute("role", "status");
    toast.textContent = message;
    document.body.appendChild(toast);
    toastTimer = setTimeout(() => {
      const el = document.getElementById("gt-toast");
      if (el) el.remove();
    }, 4600);
  }

  async function writeClipboardText(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall through to the selection-based copy.
    }
    const previousFocus = document.activeElement;
    let area = null;
    try {
      area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.left = "-9999px";
      area.style.top = "0";
      document.body.appendChild(area);
      area.select();
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      if (area && area.parentNode) area.parentNode.removeChild(area);
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
    }
  }

  function railIsCompact() {
    const root = document.documentElement;
    if (root.classList.contains("gt-rail-compact") || root.classList.contains("gt-route-watch")) {
      return true;
    }
    return window.matchMedia("(max-width: 960px)").matches;
  }

  function hideRailTooltip(target) {
    const el = target instanceof Element ? target : tooltipTarget;
    if (el) el.removeAttribute("aria-describedby");
    tooltipTarget = null;
    if (railTooltipEl) railTooltipEl.hidden = true;
  }

  // Positioned on body so the scrollable nav cannot clip it.
  function showRailTooltip(target) {
    if (!settings.enabled || !(target instanceof HTMLElement) || !railIsCompact() ||
        target.getAttribute("aria-expanded") === "true") return;
    const text = target.getAttribute("data-tooltip");
    if (!text) return;

    if (!railTooltipEl || !railTooltipEl.isConnected) {
      railTooltipEl = document.createElement("div");
      railTooltipEl.id = "gt-rail-tooltip";
      railTooltipEl.setAttribute("role", "tooltip");
      railTooltipEl.hidden = true;
      document.body.appendChild(railTooltipEl);
    }
    if (tooltipTarget && tooltipTarget !== target) {
      tooltipTarget.removeAttribute("aria-describedby");
    }
    tooltipTarget = target;
    railTooltipEl.textContent = text;
    railTooltipEl.hidden = false;

    const rect = target.getBoundingClientRect();
    const tipRect = railTooltipEl.getBoundingClientRect();
    const dock = window.matchMedia("(max-width: 767px)").matches;
    let left;
    let top;
    if (dock) {
      left = rect.left + (rect.width - tipRect.width) / 2;
      top = rect.top - tipRect.height - 10;
    } else {
      left = rect.right + 12;
      top = rect.top + (rect.height - tipRect.height) / 2;
    }
    left = Math.max(8, Math.min(window.innerWidth - tipRect.width - 8, left));
    top = Math.max(8, Math.min(window.innerHeight - tipRect.height - 8, top));
    railTooltipEl.style.left = `${Math.round(left)}px`;
    railTooltipEl.style.top = `${Math.round(top)}px`;
    target.setAttribute("aria-describedby", "gt-rail-tooltip");
  }

  function updateRangeFill(input) {
    if (!(input instanceof HTMLInputElement)) return;
    const min = Number(input.min) || 0;
    const max = Number(input.max) || 100;
    const val = Number(input.value);
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    input.style.setProperty("--gt-range-fill", `${Math.max(0, Math.min(100, pct))}%`);
  }

  function updateRailActiveState() {
    const rail = document.getElementById("gt-rail");
    if (!rail) return;
    const route = core.detectRoute(location.pathname, location.search);
    const links = rail.querySelectorAll(".gt-rail-btn[data-nav-id]");
    links.forEach((el) => {
      if (el.getAttribute("data-nav-id") === route) {
        el.setAttribute("aria-current", "page");
      } else {
        el.removeAttribute("aria-current");
      }
    });
  }

  function saveSettingPatch(patch) {
    settings = core.normalizeSettings({ ...settings, ...patch });
    applyRootClasses();
    if ("enabled" in patch || "showHero" in patch) syncHeroSpotlight();
    if ("ambientLight" in patch) {
      const glow = document.getElementById("gt-hero-glow");
      if (glow) glow.hidden = !settings.ambientLight || !heroItems.length;
    }
    updateObserverScope();
    if ("enabled" in patch || "ambientLight" in patch) syncAmbientLight();
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.sync) {
      chrome.storage.sync.set(patch).catch(() => {
        showGlassToast("Could not sync settings. Changes apply to this tab only.");
      });
    }
  }

  function ensureRail() {
    if (!document.body || document.getElementById("gt-rail")) return;

    const rail = document.createElement("aside");
    rail.id = "gt-rail";
    rail.setAttribute("aria-label", "Lumen Categories");

    const header = document.createElement("div");
    header.className = "gt-rail-header";

    const brandWrap = document.createElement("div");
    brandWrap.className = "gt-rail-brand-wrap";

    const brandDot = document.createElement("span");
    brandDot.className = "gt-rail-brand-mark";
    brandDot.appendChild(createIconSvg("brand", "gt-brand-svg"));

    const brand = document.createElement("span");
    brand.className = "gt-rail-brand";
    brand.setAttribute("translate", "no");
    brand.textContent = "Lumen";

    brandWrap.append(brandDot, brand);

    const collapseBtn = document.createElement("button");
    collapseBtn.type = "button";
    collapseBtn.className = "gt-icon-btn";
    collapseBtn.id = "gt-collapse-trigger";
    collapseBtn.setAttribute("aria-label", "Toggle compact sidebar");
    collapseBtn.setAttribute("aria-pressed", String(settings.compactRail));
    collapseBtn.dataset.tooltip = "Toggle sidebar";
    collapseBtn.appendChild(createIconSvg("collapse"));
    collapseBtn.addEventListener("click", () => {
      saveSettingPatch({ compactRail: !settings.compactRail });
    });

    header.append(brandWrap, collapseBtn);

    const nav = document.createElement("nav");
    nav.className = "gt-rail-nav";
    nav.setAttribute("aria-label", "Main categories");

    core.NAV_ITEMS.forEach((item) => {
      const link = document.createElement("a");
      link.className = "gt-rail-btn";
      link.href = item.href;
      link.dataset.navId = item.id;
      link.dataset.tooltip = item.label;
      link.setAttribute("aria-label", item.label);

      const label = document.createElement("span");
      label.className = "gt-rail-label";
      label.textContent = item.label;

      link.append(createIconSvg(item.id), label);
      link.addEventListener("click", (ev) => {
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
        ev.preventDefault();
        navigateSpa(item.href);
      });
      nav.appendChild(link);
    });

    const footer = document.createElement("div");
    footer.className = "gt-rail-footer";

    const ambientBtn = document.createElement("button");
    ambientBtn.type = "button";
    ambientBtn.id = "gt-ambient-trigger";
    ambientBtn.className = "gt-rail-btn";
    ambientBtn.dataset.tooltip = "Ambient Light";
    ambientBtn.setAttribute("aria-label", "Ambient Light settings");
    ambientBtn.setAttribute("aria-expanded", "false");
    ambientBtn.setAttribute("aria-controls", "gt-ambient-popover");
    ambientBtn.setAttribute("aria-pressed", String(settings.ambientLight));

    const ambientLabel = document.createElement("span");
    ambientLabel.className = "gt-rail-label";
    ambientLabel.textContent = "Ambient Light";
    ambientBtn.append(createIconSvg("ambient"), ambientLabel);
    ambientBtn.addEventListener("click", toggleAmbientPopover);

    const feedbackBtn = document.createElement("button");
    feedbackBtn.type = "button";
    feedbackBtn.id = "gt-feedback-trigger";
    feedbackBtn.className = "gt-rail-btn";
    feedbackBtn.dataset.tooltip = "Feedback";
    feedbackBtn.setAttribute("aria-label", "Feedback");
    feedbackBtn.setAttribute("aria-expanded", "false");
    feedbackBtn.setAttribute("aria-controls", "gt-feedback-popover");

    const fbLabel = document.createElement("span");
    fbLabel.className = "gt-rail-label";
    fbLabel.textContent = "Feedback";
    feedbackBtn.append(createIconSvg("feedback"), fbLabel);
    feedbackBtn.addEventListener("click", toggleFeedbackPopover);

    const classicBtn = document.createElement("button");
    classicBtn.type = "button";
    classicBtn.className = "gt-rail-btn";
    classicBtn.dataset.tooltip = "Classic view";
    classicBtn.setAttribute("aria-label", "Switch to classic YouTube");

    const classicLabel = document.createElement("span");
    classicLabel.className = "gt-rail-label";
    classicLabel.textContent = "Classic view";
    classicBtn.append(createIconSvg("classic"), classicLabel);
    classicBtn.addEventListener("click", () => {
      // This button vanishes with the rail, so say where the switch lives.
      showGlassToast("Classic YouTube restored. Re-enable Glass Mode from the Lumen toolbar button.");
      saveSettingPatch({ enabled: false });
    });

    footer.append(ambientBtn, feedbackBtn, classicBtn);
    const pane = document.createElement("span");
    pane.className = "gt-rail-pane";
    pane.setAttribute("aria-hidden", "true");
    rail.append(pane, header, nav, footer);
    core.addGlassReflection(rail);
    glass.attach(pane, 14);
    document.body.appendChild(rail);
    updateRailActiveState();
  }

  function ensureFeedbackPopover() {
    if (!document.body || document.getElementById("gt-feedback-popover")) return;

    const pop = document.createElement("section");
    pop.id = "gt-feedback-popover";
    pop.hidden = true;
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Lumen feedback");

    const header = document.createElement("div");
    header.className = "gt-fb-header";

    const title = document.createElement("h2");
    title.className = "gt-fb-title";
    title.textContent = "Feedback";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "gt-icon-btn";
    closeBtn.setAttribute("aria-label", "Close feedback dialog");
    closeBtn.appendChild(createIconSvg("close"));
    closeBtn.addEventListener("click", () => closeFeedbackPopover(true));
    header.append(title, closeBtn);

    const sentimentLabel = document.createElement("span");
    sentimentLabel.className = "gt-fb-label";
    sentimentLabel.textContent = "Overall feel";

    const sentiments = document.createElement("div");
    sentiments.className = "gt-fb-sentiments";
    let selectedSentiment = "clean";

    [
      { id: "clean", text: "Clean" },
      { id: "confusing", text: "Confusing" },
      { id: "broken", text: "Broken" },
    ].forEach((opt) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "gt-fb-chip";
      chip.dataset.sentiment = opt.id;
      chip.textContent = opt.text;
      chip.setAttribute("aria-pressed", opt.id === selectedSentiment ? "true" : "false");
      chip.addEventListener("click", () => {
        selectedSentiment = opt.id;
        sentiments.querySelectorAll(".gt-fb-chip").forEach((c) => {
          c.setAttribute("aria-pressed", c.dataset.sentiment === opt.id ? "true" : "false");
        });
      });
      sentiments.appendChild(chip);
    });

    const noteLabel = document.createElement("label");
    noteLabel.className = "gt-fb-label";
    noteLabel.setAttribute("for", "gt-fb-note");
    noteLabel.textContent = "Note (optional)";

    const noteInput = document.createElement("textarea");
    noteInput.id = "gt-fb-note";
    noteInput.name = "feedbackNote";
    noteInput.autocomplete = "off";
    noteInput.className = "gt-fb-input";
    noteInput.placeholder = "What did you notice?";
    noteInput.maxLength = 280;

    const actions = document.createElement("div");
    actions.className = "gt-fb-actions";

    const status = document.createElement("span");
    status.className = "gt-fb-status";
    status.setAttribute("aria-live", "polite");

    let statusTimer = null;
    const flashStatus = (text) => {
      status.textContent = text;
      if (statusTimer) clearTimeout(statusTimer);
      statusTimer = setTimeout(() => {
        status.textContent = "";
      }, 2600);
    };

    const btnGroup = document.createElement("div");
    btnGroup.className = "gt-fb-btn-group";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "gt-feedback-btn gt-feedback-btn--ghost";
    copyBtn.textContent = "Copy log";
    copyBtn.addEventListener("click", async () => {
      try {
        const res = await chrome.storage.local.get({ betaFeedback: [] });
        const list = Array.isArray(res.betaFeedback) ? res.betaFeedback : [];
        if (!list.length) return flashStatus("No notes saved yet");
        const ok = await writeClipboardText(JSON.stringify(list, null, 2));
        flashStatus(ok ? "Copied JSON" : "Clipboard blocked");
      } catch {
        flashStatus("Could not read notes");
      }
    });

    const submitBtn = document.createElement("button");
    submitBtn.type = "button";
    submitBtn.className = "gt-feedback-btn";
    submitBtn.textContent = "Save note";

    submitBtn.addEventListener("click", async () => {
      const draft = noteInput.value;
      const entry = core.createFeedbackEntry({
        sentiment: selectedSentiment,
        note: noteInput.value,
        route: core.detectRoute(location.pathname, location.search),
        viewport: `${window.innerWidth}x${window.innerHeight}`,
      });

      submitBtn.disabled = true;
      try {
        const res = await chrome.storage.local.get({ betaFeedback: [] });
        const next = Array.isArray(res.betaFeedback) ? res.betaFeedback.slice(-49) : [];
        next.push(entry);
        await chrome.storage.local.set({ betaFeedback: next });
        if (noteInput.value === draft) noteInput.value = "";
        flashStatus(`Saved (${next.length})`);
      } catch {
        flashStatus("Could not save note");
      } finally {
        submitBtn.disabled = false;
      }
    });

    btnGroup.append(copyBtn, submitBtn);
    actions.append(status, btnGroup);
    pop.append(header, sentimentLabel, sentiments, noteLabel, noteInput, actions);
    core.addGlassReflection(pop);
    glass.attach(pop, 17);
    document.body.appendChild(pop);

    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && !pop.hidden && !pop.inert) {
        closeFeedbackPopover(true);
      }
    });
  }

  function applyAmbientCssVars() {
    const root = document.documentElement;
    root.style.setProperty("--gt-ambient-blur", `${settings.ambientBlur}px`);
    root.style.setProperty("--gt-ambient-spread", String(settings.ambientSpread / 100));
    root.style.setProperty("--gt-ambient-opacity", String(settings.ambientIntensity / 100));
  }

  function syncAmbientControlsUi() {
    const pop = document.getElementById("gt-ambient-popover");
    if (!pop) return;
    const toggle = pop.querySelector("#gt-amb-enabled");
    if (toggle instanceof HTMLInputElement) glass.setSwitch(toggle, settings.ambientLight);
    const sliders = pop.querySelector(".gt-amb-sliders");
    if (sliders) sliders.hidden = !settings.ambientLight;

    const map = [
      ["#gt-amb-blur", "#gt-amb-blur-val", settings.ambientBlur, "px"],
      ["#gt-amb-spread", "#gt-amb-spread-val", settings.ambientSpread, "%"],
      ["#gt-amb-intensity", "#gt-amb-intensity-val", settings.ambientIntensity, "%"],
    ];
    for (const [inputSel, valSel, num, unit] of map) {
      const inp = pop.querySelector(inputSel);
      const val = pop.querySelector(valSel);
      if (inp instanceof HTMLInputElement) {
        inp.value = String(num);
        updateRangeFill(inp);
      }
      if (val) val.textContent = `${num}${unit}`;
    }
  }

  function ensureAmbientPopover() {
    if (!document.body || document.getElementById("gt-ambient-popover")) return;

    const pop = document.createElement("section");
    pop.id = "gt-ambient-popover";
    pop.hidden = true;
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Ambient Light Controls");

    const header = document.createElement("div");
    header.className = "gt-fb-header";

    const title = document.createElement("h2");
    title.className = "gt-fb-title";
    title.textContent = "Ambient Light";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "gt-icon-btn";
    closeBtn.setAttribute("aria-label", "Close Ambient Light controls");
    closeBtn.appendChild(createIconSvg("close"));
    closeBtn.addEventListener("click", () => closeAmbientPopover(true));
    header.append(title, closeBtn);

    const switchRow = document.createElement("label");
    switchRow.className = "gt-amb-switch-row";
    switchRow.setAttribute("for", "gt-amb-enabled");

    const switchLabel = document.createElement("span");
    switchLabel.textContent = "Enable ambient light";

    const switchInput = document.createElement("input");
    switchInput.id = "gt-amb-enabled";
    switchInput.type = "checkbox";
    switchInput.className = "gt-amb-checkbox";
    switchInput.checked = settings.ambientLight;
    switchInput.addEventListener("change", () => {
      saveSettingPatch({ ambientLight: switchInput.checked });
    });
    switchRow.append(switchLabel, switchInput);

    const sliderSpecs = [
      { id: "gt-amb-blur", valId: "gt-amb-blur-val", label: "Blur", min: 8, max: 120, key: "ambientBlur", unit: "px" },
      { id: "gt-amb-spread", valId: "gt-amb-spread-val", label: "Spread", min: 100, max: 320, key: "ambientSpread", unit: "%" },
      { id: "gt-amb-intensity", valId: "gt-amb-intensity-val", label: "Intensity", min: 20, max: 100, key: "ambientIntensity", unit: "%" },
    ];

    const slidersWrap = document.createElement("div");
    slidersWrap.className = "gt-amb-sliders";

    sliderSpecs.forEach((spec) => {
      const row = document.createElement("div");
      row.className = "gt-amb-slider-row";

      const meta = document.createElement("div");
      meta.className = "gt-amb-slider-meta";

      const lbl = document.createElement("label");
      lbl.setAttribute("for", spec.id);
      lbl.textContent = spec.label;

      const readout = document.createElement("span");
      readout.id = spec.valId;
      readout.className = "gt-amb-readout";
      readout.textContent = `${settings[spec.key]}${spec.unit}`;

      meta.append(lbl, readout);

      const range = document.createElement("input");
      range.id = spec.id;
      range.type = "range";
      range.className = "gt-amb-range";
      range.min = String(spec.min);
      range.max = String(spec.max);
      range.value = String(settings[spec.key]);
      updateRangeFill(range);

      range.addEventListener("input", () => {
        const val = Number(range.value);
        settings = core.normalizeSettings({ ...settings, [spec.key]: val });
        readout.textContent = `${val}${spec.unit}`;
        updateRangeFill(range);
        applyAmbientCssVars();
      });

      range.addEventListener("change", () => {
        saveSettingPatch({ [spec.key]: Number(range.value) });
      });

      row.append(meta, range);
      slidersWrap.appendChild(row);
    });

    const footer = document.createElement("div");
    footer.className = "gt-fb-actions";

    const hint = document.createElement("span");
    hint.className = "gt-fb-status";
    hint.textContent = "Adjust the player glow";

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "gt-feedback-btn gt-feedback-btn--ghost";
    resetBtn.textContent = "Reset";
    resetBtn.addEventListener("click", () => {
      saveSettingPatch({
        ambientLight: core.DEFAULT_SETTINGS.ambientLight,
        ambientBlur: core.DEFAULT_SETTINGS.ambientBlur,
        ambientSpread: core.DEFAULT_SETTINGS.ambientSpread,
        ambientIntensity: core.DEFAULT_SETTINGS.ambientIntensity,
      });
    });

    footer.append(hint, resetBtn);
    pop.append(header, switchRow, slidersWrap, footer);
    core.addGlassReflection(pop);
    glass.attach(pop, 17);
    document.body.appendChild(pop);
    syncAmbientControlsUi();

    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && !pop.hidden && !pop.inert) {
        closeAmbientPopover(true);
      }
    });
  }

  function toggleAmbientPopover() {
    ensureAmbientPopover();
    const pop = document.getElementById("gt-ambient-popover");
    const trigger = document.getElementById("gt-ambient-trigger");
    if (!pop || !trigger) return;
    closeFeedbackPopover(false);
    const willOpen = pop.hidden || pop.inert;
    glass.setPanel(pop, trigger, willOpen);
    syncAmbientControlsUi();
    if (willOpen) {
      const toggle = pop.querySelector("#gt-amb-enabled");
      if (toggle instanceof HTMLElement) toggle.focus();
    }
  }

  function closeAmbientPopover(returnFocus) {
    const pop = document.getElementById("gt-ambient-popover");
    const trigger = document.getElementById("gt-ambient-trigger");
    if (pop && trigger) glass.setPanel(pop, trigger, false, !settings.enabled);
    if (trigger) {
      trigger.setAttribute("aria-expanded", "false");
      if (returnFocus) trigger.focus();
    }
  }

  function toggleFeedbackPopover() {
    ensureFeedbackPopover();
    const pop = document.getElementById("gt-feedback-popover");
    const trigger = document.getElementById("gt-feedback-trigger");
    if (!pop || !trigger) return;
    closeAmbientPopover(false);
    const willOpen = pop.hidden || pop.inert;
    glass.setPanel(pop, trigger, willOpen);
    if (willOpen) {
      const firstChip = pop.querySelector(".gt-fb-chip");
      if (firstChip instanceof HTMLElement) firstChip.focus();
    }
  }

  function closeFeedbackPopover(returnFocus) {
    const pop = document.getElementById("gt-feedback-popover");
    const trigger = document.getElementById("gt-feedback-trigger");
    if (pop && trigger) glass.setPanel(pop, trigger, false, !settings.enabled);
    if (trigger) {
      trigger.setAttribute("aria-expanded", "false");
      if (returnFocus) trigger.focus();
    }
  }

  // Channel may be an anchor or plain metadata text; core filters counts and dates.
  function readChannel(item) {
    const names = [];
    let href = "";

    for (const el of item.querySelectorAll(
      "ytd-channel-name a, #channel-name a, a[href^='/@'], a[href^='/channel/']"
    )) {
      if (!(el instanceof HTMLAnchorElement)) continue;
      if (el.origin !== location.origin || !/^\/(?:@|channel\/|c\/|user\/)/.test(el.pathname)) continue;
      if (!href) href = el.href;
      names.push(el.textContent || "");
    }

    for (const el of item.querySelectorAll(
      ".yt-content-metadata-view-model__metadata-text, .yt-lockup-metadata-view-model__metadata-text, .ytContentMetadataViewModelMetadataText, #metadata-line span, ytd-video-meta-block #byline"
    )) {
      names.push(el.textContent || "");
    }

    return { name: core.pickChannelName(names), href };
  }

  function extractFeaturedVideos(homeBrowse, limit) {
    const results = [];
    const seenIds = new Set();
    const items = homeBrowse.getElementsByTagName("ytd-rich-item-renderer");

    for (const item of items) {
      if (results.length >= limit) break;
      if (item.closest("ytd-rich-section-renderer, [hidden]")) continue;
      if (item.querySelector("ytd-ad-slot-renderer")) continue;

      const link = item.querySelector(
        'a[href*="/watch?"], a[href^="/live/"]'
      );
      if (!(link instanceof HTMLAnchorElement) || link.origin !== location.origin) continue;
      const videoId = core.extractVideoId(link.href);
      if (!videoId || seenIds.has(videoId)) continue;
      // Mix and playlist cards link with list= and use stacked artwork, which makes a poor
      // spotlight. Skip them so the hero always features a single video.
      if (/[?&]list=/.test(link.href)) continue;

      const titleEl = item.querySelector(
        "#video-title, #video-title-link, .yt-lockup-metadata-view-model__title, .ytLockupMetadataViewModelTitle, h3 a"
      );
      const channel = readChannel(item);
      const imgEl = link.querySelector("img") || item.querySelector("yt-thumbnail-view-model img, ytd-thumbnail img");
      const fallbackThumb = imgEl?.currentSrc || imgEl?.src || imgEl?.dataset.src || "";
      const title = (
        (titleEl && titleEl.textContent) ||
        link.getAttribute("aria-label") ||
        link.title ||
        ""
      ).trim();
      if (!title) continue;

      seenIds.add(videoId);
      results.push({
        itemEl: item,
        videoId,
        href: link.href,
        title,
        channel: channel.name,
        channelHref: channel.href,
        thumb: core.buildHighResThumbnail(videoId, fallbackThumb),
        fallbackThumb,
      });
    }
    return results;
  }

  function clearHeroSourceMarker() {
    document
      .querySelectorAll('ytd-rich-item-renderer[data-gt-hero-source="true"]')
      .forEach((el) => el.removeAttribute("data-gt-hero-source"));
  }

  // Keep the previous image painted until the replacement has decoded. Discard stale loads
  // when the user advances several slides or the feed changes before the image arrives.
  function swapArtwork(hero, item) {
    const request = ++heroLoad;
    const image = new Image(1280, 720);
    image.className = "gt-hero-backdrop";
    image.alt = "";
    image.fetchPriority = "high";
    let fallback = false;
    const stillCurrent = () => request === heroLoad && hero.isConnected && !hero.hidden;
    const glow = document.getElementById("gt-hero-glow");
    image.onerror = () => {
      if (!stillCurrent()) return;
      if (!fallback && item.fallbackThumb && item.fallbackThumb !== image.src) {
        fallback = true;
        image.src = item.fallbackThumb;
        return;
      }
      lastHeroImage = "";
      hero.querySelector(".gt-hero-backdrop")?.remove();
      glow?.style.removeProperty("--gt-glow-image");
    };
    image.onload = async () => {
      if (!stillCurrent()) return;
      if (!fallback && image.naturalWidth <= 120 && item.fallbackThumb) {
        image.onerror();
        return;
      }
      try { await image.decode(); } catch { /* A loaded image can still paint. */ }
      if (!stillCurrent()) return;
      lastHeroImage = item.videoId;
      const previous = hero.querySelector(".gt-hero-backdrop");
      hero.insertBefore(image, hero.querySelector(".gt-hero-scrim"));
      if (glow) glow.style.setProperty("--gt-glow-image", `url("${image.src}")`);
      if (previous && !reducedMotion.matches) {
        // The new image covers the old one. Retire any earlier crossfade first.
        hero.querySelectorAll(".gt-retiring").forEach((el) => el.remove());
        previous.className = "gt-retiring";
        const fade = image.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: "ease-out" });
        fade.onfinish = fade.oncancel = () => previous.remove();
      } else {
        previous?.remove();
      }
    };
    image.src = item.thumb;
  }

  function renderHeroSlide(hero, animate = true) {
    if (!hero || heroItems.length === 0) return;
    const activeIndex = core.wrapIndex(heroIndex, heroItems.length);
    const item = heroItems[activeIndex];
    if (!item) return;

    const meta = hero.querySelector(".gt-hero-meta");
    const heading = hero.querySelector(".gt-hero-title");
    const playLink = hero.querySelector(".gt-hero-cta--primary");
    const channelBtn = hero.querySelector(".gt-hero-cta--secondary");

    if (item.videoId !== lastHeroImage || !hero.querySelector(".gt-hero-backdrop")) {
      swapArtwork(hero, item);
    } else {
      ++heroLoad;
    }

    if (meta) {
      // Hide the line rather than repeat the badge word.
      meta.textContent = item.channel || "";
      meta.hidden = !item.channel;
    }
    if (heading) heading.textContent = item.title;

    const content = hero.querySelector(".gt-hero-content");
    if (content && animate && !reducedMotion.matches) {
      content.getAnimations().forEach((a) => a.cancel());
      content.animate([
        { opacity: 0.25, transform: "translateY(9px)" },
        { opacity: 1, transform: "none" },
      ], { duration: 300, easing: "cubic-bezier(.22,1,.36,1)" });
    }

    if (playLink instanceof HTMLAnchorElement) playLink.href = item.href;

    if (channelBtn instanceof HTMLAnchorElement) {
      if (item.channelHref) {
        channelBtn.href = item.channelHref;
        channelBtn.hidden = false;
      } else {
        channelBtn.removeAttribute("href");
        channelBtn.hidden = true;
      }
    }

    const dots = hero.querySelectorAll(".gt-hero-dot");
    const strip = hero.querySelector(".gt-hero-dots");
    glass.spring(strip, activeIndex, (value) => {
      strip.style.setProperty("--gt-slide", value.toFixed(4));
    }, { response: 0.29, damping: 0.8, snap: !animate });
    const moveFocus = document.activeElement?.classList.contains("gt-hero-dot");
    dots.forEach((dot, idx) => {
      dot.tabIndex = idx === activeIndex ? 0 : -1;
      dot.setAttribute("aria-selected", idx === activeIndex ? "true" : "false");
      if (moveFocus && idx === activeIndex) dot.focus({ preventScroll: true });
    });
  }

  function stepHero(delta) {
    if (heroItems.length <= 1) return;
    heroIndex = core.wrapIndex(heroIndex + delta, heroItems.length);
    const hero = document.getElementById("gt-hero");
    renderHeroSlide(hero);
  }

  function resetHeroState() {
    ++heroLoad;
    lastHeroImage = "";
    heroItems = [];
    heroIndex = 0;
    lastHeroSignature = "";
    clearHeroSourceMarker();
  }

  function hideHeroChrome(hero, heroGlow, shelfHeader) {
    if (hero) hero.hidden = true;
    if (heroGlow) heroGlow.hidden = true;
    if (shelfHeader) shelfHeader.hidden = true;
    // Clearing the marker stops a feed card staying hidden with no hero to show it.
    resetHeroState();
  }

  function syncHeroSpotlight() {
    const route = core.detectRoute(location.pathname, location.search);
    const homeBrowse = document.querySelector('ytd-browse[page-subtype="home"]:not([hidden])');
    let hero = document.getElementById("gt-hero");
    let heroGlow = document.getElementById("gt-hero-glow");
    let shelfHeader = document.getElementById("gt-shelf-header");

    if (!settings.enabled || !settings.showHero || route !== "home" || !homeBrowse) {
      hideHeroChrome(hero, heroGlow, shelfHeader);
      return;
    }

    const featured = extractFeaturedVideos(homeBrowse, 5);
    if (featured.length === 0) {
      hideHeroChrome(hero, heroGlow, shelfHeader);
      return;
    }

    if (!featured[0].itemEl.hasAttribute("data-gt-hero-source")) {
      clearHeroSourceMarker();
      featured[0].itemEl.setAttribute("data-gt-hero-source", "true");
    }

    const grid = homeBrowse.querySelector("ytd-rich-grid-renderer");

    if (!hero) {
      hero = document.createElement("section");
      hero.id = "gt-hero";
      hero.tabIndex = 0;
      hero.setAttribute("aria-label", "Featured Spotlight Carousel");

      hero.setAttribute("aria-roledescription", "carousel");

      const scrim = document.createElement("div");
      scrim.className = "gt-hero-scrim";

      const content = document.createElement("div");
      content.className = "gt-hero-content";

      const badge = document.createElement("span");
      badge.className = "gt-hero-badge";
      badge.textContent = "Featured";

      const meta = document.createElement("span");
      meta.className = "gt-hero-meta";

      const heading = document.createElement("h2");
      heading.className = "gt-hero-title";
      heading.setAttribute("aria-live", "polite");
      content.id = "gt-spotlight-slide";
      content.setAttribute("role", "tabpanel");

      const actions = document.createElement("div");
      actions.className = "gt-hero-actions";

      const playLink = document.createElement("a");
      playLink.className = "gt-hero-cta gt-hero-cta--primary";
      const playLabel = document.createElement("span");
      playLabel.textContent = "Play";
      playLink.append(createIconSvg("play", "gt-cta-svg"), playLabel);

      const channelBtn = document.createElement("a");
      channelBtn.className = "gt-hero-cta gt-hero-cta--secondary";
      channelBtn.textContent = "Channel";

      actions.append(playLink, channelBtn);
      content.append(badge, meta, heading, actions);

      const controls = document.createElement("div");
      controls.className = "gt-hero-controls";

      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "gt-hero-nav-btn";
      prevBtn.setAttribute("aria-label", "Previous spotlight video");
      prevBtn.appendChild(createIconSvg("collapse", "gt-hero-nav-svg"));
      prevBtn.addEventListener("click", () => stepHero(-1));

      const dotsWrap = document.createElement("div");
      dotsWrap.className = "gt-hero-dots";
      dotsWrap.setAttribute("role", "tablist");
      dotsWrap.setAttribute("aria-label", "Spotlight slides");

      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "gt-hero-nav-btn";
      nextBtn.setAttribute("aria-label", "Next spotlight video");
      nextBtn.appendChild(createIconSvg("next", "gt-hero-nav-svg"));
      nextBtn.addEventListener("click", () => stepHero(1));

      controls.append(prevBtn, dotsWrap, nextBtn);
      core.addGlassReflection(controls);
      glass.attach(controls, 7);
      glass.attach(channelBtn, 8);
      hero.append(scrim, content, controls);

      hero.addEventListener("keydown", (ev) => {
        if (ev.altKey || ev.metaKey || ev.ctrlKey || heroItems.length < 2) return;
        if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") ev.stopPropagation();
        if (ev.key === "ArrowLeft") {
          ev.preventDefault();
          stepHero(-1);
        } else if (ev.key === "ArrowRight") {
          ev.preventDefault();
          stepHero(1);
        }
      });

    }

    // ytd-browse is rebuilt on filter changes; re-anchor next to the live grid.
    const heroHost = (grid && grid.parentNode) || homeBrowse;
    if (heroHost && hero.parentNode !== heroHost) {
      if (grid && grid.parentNode === heroHost) heroHost.insertBefore(hero, grid);
      else heroHost.prepend(hero);
    }

    if (!heroGlow && hero.parentNode) {
      heroGlow = document.createElement("div");
      heroGlow.id = "gt-hero-glow";
      heroGlow.setAttribute("aria-hidden", "true");
      hero.parentNode.insertBefore(heroGlow, hero);
    } else if (heroGlow && hero.parentNode && heroGlow.parentNode !== hero.parentNode) {
      hero.parentNode.insertBefore(heroGlow, hero);
    }

    if (!shelfHeader) {
      shelfHeader = document.createElement("div");
      shelfHeader.id = "gt-shelf-header";

      const shelfTitle = document.createElement("h2");
      shelfTitle.className = "gt-shelf-title";
      shelfTitle.textContent = "Home feed";

      shelfHeader.append(shelfTitle);
      if (grid && grid.parentNode) {
        grid.parentNode.insertBefore(shelfHeader, grid);
      } else if (hero.parentNode) {
        hero.parentNode.insertBefore(shelfHeader, hero.nextSibling);
      }
    } else if (grid && grid.parentNode && shelfHeader.parentNode !== grid.parentNode) {
      grid.parentNode.insertBefore(shelfHeader, grid);
    }

    hero.hidden = false;
    if (heroGlow) heroGlow.hidden = !settings.ambientLight;
    shelfHeader.hidden = false;

    const sig = JSON.stringify(featured.map(({ videoId, title, channel, channelHref, href }) =>
      [videoId, title, channel, channelHref, href]));
    const dotsWrap = hero.querySelector(".gt-hero-dots");
    const previous = heroItems[heroIndex];
    const nextIndex = featured.findIndex((item) => item.videoId === previous?.videoId);
    const changed = sig !== lastHeroSignature || dotsWrap.children.length !== featured.length;
    heroItems = featured;
    heroIndex = Math.max(0, nextIndex);
    if (changed) {
      lastHeroSignature = sig;
      hero.classList.toggle("gt-hero-single", featured.length <= 1);
      while (dotsWrap.children.length > featured.length) dotsWrap.lastChild.remove();
      featured.forEach((item, idx) => {
        let dot = dotsWrap.children[idx];
        if (!dot) {
          dot = document.createElement("button");
          dot.type = "button";
          dot.className = "gt-hero-dot";
          dot.setAttribute("role", "tab");
          dot.setAttribute("aria-controls", "gt-spotlight-slide");
          dot.addEventListener("click", () => {
            if (heroIndex === idx) return;
            heroIndex = idx;
            renderHeroSlide(hero);
          });
          dotsWrap.appendChild(dot);
        }
        dot.setAttribute("aria-label", `Spotlight ${idx + 1}: ${item.title}`);
      });
      renderHeroSlide(hero, !!previous && previous.videoId !== featured[heroIndex].videoId);
    } else if (!lastHeroImage && previous?.fallbackThumb !== featured[heroIndex].fallbackThumb) {
      swapArtwork(hero, featured[heroIndex]);
    }
  }

  function scheduleHeroSync() {
    // Debounce with a hard deadline so continuous feed mutations cannot starve it.
    const now = Date.now();
    if (heroTimer === null) heroSyncDeadline = now + 600;
    else clearTimeout(heroTimer);
    const wait = Math.max(0, Math.min(120, heroSyncDeadline - now));
    heroTimer = setTimeout(() => {
      heroTimer = null;
      syncHeroSpotlight();
      updateObserverScope();
    }, wait);
  }

  function ensureAmbientStage() {
    if (!document.body) return null;
    let stage = document.getElementById("gt-ambient-stage");
    if (!stage) {
      stage = document.createElement("div");
      stage.id = "gt-ambient-stage";
      stage.setAttribute("aria-hidden", "true");

      const canvas = document.createElement("canvas");
      canvas.id = "gt-ambient-canvas";
      canvas.width = 64;
      canvas.height = 36;

      const vignette = document.createElement("div");
      vignette.className = "gt-ambient-vignette";

      stage.append(canvas, vignette);
      document.body.prepend(stage);
    }
    return stage;
  }

  function drawFallbackAmbient(ctx) {
    const grad = ctx.createLinearGradient(0, 0, 64, 36);
    grad.addColorStop(0, "#103a7a");
    grad.addColorStop(0.55, "#0a84ff");
    grad.addColorStop(1, "#1e3a5f");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 36);
  }

  function stopAmbientLoop() {
    if (ambientTimer) {
      clearTimeout(ambientTimer);
      ambientTimer = null;
    }
    if (ambientVfcId !== null) {
      // Cancel on the element the callback was registered on.
      const host = ambientVfcVideo || boundVideoEl;
      if (host && typeof host.cancelVideoFrameCallback === "function") {
        host.cancelVideoFrameCallback(ambientVfcId);
      }
      ambientVfcId = null;
    }
    ambientVfcVideo = null;
  }

  function sampleLetterboxCrop(video) {
    if (ambientProbeBlocked) return null;
    try {
      if (!ambientProbeCanvas) {
        ambientProbeCanvas = document.createElement("canvas");
        ambientProbeCanvas.width = 32;
        ambientProbeCanvas.height = 18;
      }
      const pCtx = ambientProbeCanvas.getContext("2d", { willReadFrequently: true });
      if (!pCtx) return null;
      pCtx.drawImage(video, 0, 0, 32, 18);
      const px = pCtx.getImageData(0, 0, 32, 18).data;
      return core.findLetterboxCrop(px, 32, 18);
    } catch {
      ambientProbeBlocked = true;
      return null;
    }
  }

  function paintAmbientOnce() {
    const route = core.detectRoute(location.pathname, location.search);
    if (!settings.enabled || !settings.ambientLight || route !== "watch" ||
        document.visibilityState !== "visible" || document.fullscreenElement) return false;

    const canvas = document.getElementById("gt-ambient-canvas");
    if (!(canvas instanceof HTMLCanvasElement)) return false;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;

    const video = boundVideoEl;
    if (!(video instanceof HTMLVideoElement) || video.readyState < 2 || video.videoWidth <= 0) {
      if (!ambientStaticDrawn) {
        drawFallbackAmbient(ctx);
        ambientStaticDrawn = true;
      }
      return false;
    }

    lastAmbientDraw = performance.now();

    let sx = 0;
    let sy = 0;
    let sw = video.videoWidth;
    let sh = video.videoHeight;
    const crop = sampleLetterboxCrop(video);
    if (crop) {
      sx = Math.floor(video.videoWidth * crop.leftRatio);
      sw = Math.max(1, Math.floor(video.videoWidth * (crop.rightRatio - crop.leftRatio)));
      sy = Math.floor(video.videoHeight * crop.topRatio);
      sh = Math.max(1, Math.floor(video.videoHeight * (crop.bottomRatio - crop.topRatio)));
    }

    try {
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, 64, 36);
      ambientStaticDrawn = true;
    } catch {
      // Only a real draw failure falls back to the gradient.
      drawFallbackAmbient(ctx);
    }
    return true;
  }

  function scheduleAmbientTick() {
    stopAmbientLoop();
    const route = core.detectRoute(location.pathname, location.search);
    if (!settings.enabled || !settings.ambientLight || route !== "watch") return;
    if (document.visibilityState !== "visible" || document.fullscreenElement) return;

    if (reducedMotion.matches) return;
    const video = boundVideoEl;
    if (!video?.isConnected || video.paused || video.ended) return;

    const paintLatest = () => {
      ambientTimer = null;
      if (video !== boundVideoEl) return;
      paintAmbientOnce();
      scheduleAmbientTick();
    };
    if (typeof video.requestVideoFrameCallback === "function") {
      ambientVfcVideo = video;
      ambientVfcId = video.requestVideoFrameCallback(() => {
        if (video !== boundVideoEl) return;
        ambientVfcId = null;
        // Keep the last pending frame even if playback becomes idle within the
        // throttle window. No need to wake up on every intervening video frame.
        const delay = 65 - (performance.now() - lastAmbientDraw);
        if (delay > 0) ambientTimer = setTimeout(paintLatest, delay);
        else paintLatest();
      });
    } else {
      ambientTimer = setTimeout(paintLatest, 75);
    }
  }

  function findWatchVideo() {
    // Prefer the watch player over inline previews and the hidden preloaded player.
    return document.querySelector("ytd-watch-flexy:not([hidden]) #movie_player video.html5-main-video") ||
      document.querySelector("#movie_player video.html5-main-video") ||
      document.querySelector("video.html5-main-video");
  }

  function resetVideoSource() {
    // Once tainted, the probe canvas itself must also be discarded.
    ambientProbeCanvas = null;
    ambientProbeBlocked = false;
    ambientStaticDrawn = false;
    lastAmbientDraw = 0;
  }

  function bindWatchVideo(video) {
    if (video === boundVideoEl) return;
    stopAmbientLoop();
    videoEvents?.abort();
    videoEvents = null;
    boundVideoEl = video;
    resetVideoSource();
    if (!video) return;

    videoEvents = new AbortController();
    const options = { signal: videoEvents.signal };
    const onFrameTrigger = () => {
      paintAmbientOnce();
      scheduleAmbientTick();
    };
    video.addEventListener("loadstart", () => {
      stopAmbientLoop();
      resetVideoSource();
      paintAmbientOnce();
    }, options);
    for (const event of ["play", "seeked", "loadeddata", "pause", "ended"]) {
      video.addEventListener(event, onFrameTrigger, options);
    }
  }

  function syncAmbientLight() {
    const route = core.detectRoute(location.pathname, location.search);
    const active = settings.enabled && settings.ambientLight && route === "watch";
    const stage = document.getElementById("gt-ambient-stage");

    if (!active) {
      if (stage) stage.hidden = true;
      stopAmbientLoop();
      bindWatchVideo(null);
      ambientStaticDrawn = false;
      return;
    }

    const hostStage = ensureAmbientStage();
    if (hostStage) hostStage.hidden = false;
    applyAmbientCssVars();

    bindWatchVideo(findWatchVideo());

    paintAmbientOnce();
    scheduleAmbientTick();
  }

  function updateObserverScope() {
    if (!observer || !document.body) return;
    const route = core.detectRoute(location.pathname, location.search);
    const home = settings.showHero && route === "home";
    const watch = settings.ambientLight && route === "watch";
    const target = settings.enabled && (home || watch)
      ? document.querySelector("ytd-page-manager") || document.body
      : null;
    if (observerRoot === target && route === observerRoute) return;
    observer.disconnect();
    observerRoot = target;
    observerRoute = route;
    if (!target) return;
    const options = { childList: true, subtree: true };
    if (home) {
      options.attributeFilter = ["href", "src", "hidden", "page-subtype"];
      options.characterData = true;
    }
    observer.observe(target, options);
  }

  function onPageMutations(records) {
    if (observerRoute === "watch") {
      // Player controls mutate on nearly every frame. Only added videos or a detached
      // source require a new lookup and listener binding.
      if ((boundVideoEl && !boundVideoEl.isConnected) || records.some((record) =>
        Array.from(record.addedNodes).some((node) => node instanceof Element &&
          (node.matches("video") || node.querySelector("video"))))) {
        if (findWatchVideo() !== boundVideoEl) syncAmbientLight();
      }
      return;
    }
    const feedSelector = 'ytd-browse, ytd-rich-grid-renderer, ytd-rich-item-renderer';
    for (const record of records) {
      const el = record.target instanceof Element ? record.target : record.target.parentElement;
      if (!el || el.closest("#gt-hero, #gt-hero-glow, #gt-shelf-header")) continue;
      const item = el.closest("ytd-rich-item-renderer");
      if (item) {
        // Ignore thumbnails and hover previews farther down an infinite feed.
        if (heroItems.length >= 5 && !heroItems.some((entry) => entry.itemEl === item) &&
            (heroItems[4].itemEl.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        if (record.type === "childList" && el.closest("ytd-video-preview, #menu")) continue;
      } else if (!el.matches(feedSelector) && !el.closest("ytd-rich-grid-renderer") &&
          ![...record.addedNodes, ...record.removedNodes].some((node) =>
            node instanceof Element && (node.matches(feedSelector) || node.querySelector(feedSelector)))) {
        continue;
      }
      scheduleHeroSync();
      return;
    }
  }

  function hydrateDom() {
    applyRootClasses();
    if (settings.enabled) {
      ensureRail();
      updateRailActiveState();
    }
    if (settings.enabled && settings.showHero && document.documentElement.dataset.gtRoute === "home") {
      scheduleHeroSync();
    } else {
      clearTimeout(heroTimer);
      heroTimer = null;
      syncHeroSpotlight();
    }
    syncAmbientLight();
    updateObserverScope();
  }

  function init() {
    ensureBundledFont();
    observer = new MutationObserver(onPageMutations);
    let loaded = !globalThis.chrome?.storage?.sync;

    if (typeof chrome !== "undefined" && chrome.storage) {
      chrome.runtime?.onConnect?.addListener(connectPreview);
      // Guarded so a missing sync area cannot abort init.
      if (chrome.storage.sync) {
        chrome.storage.sync.get(core.DEFAULT_SETTINGS, (stored) => {
          settings = core.normalizeSettings(chrome.runtime.lastError ? null : stored);
          loaded = true;
          hydrateDom();
        });
      }

      chrome.storage.onChanged?.addListener((changes, area) => {
        if (area !== "sync") return;
        const patch = {};
        let hasExternalChange = false;
        for (const key of Object.keys(core.DEFAULT_SETTINGS)) {
          if (!changes[key]) continue;
          if (changes[key].newValue === settings[key]) continue;
          patch[key] = changes[key].newValue;
          hasExternalChange = true;
        }
        if (!hasExternalChange) return;
        settings = core.normalizeSettings({ ...settings, ...patch });
        if (Object.keys(patch).every((key) => Object.hasOwn(core.GLASS_DEFAULTS, key))) {
          updateGlass();
          return;
        }
        hydrateDom();
      });
    }

    // Dismiss popovers on an outside click.
    document.addEventListener("pointerdown", (ev) => {
      const target = ev.target;
      if (!(target instanceof Node)) return;
      const pairs = [
        ["gt-feedback-popover", "gt-feedback-trigger", closeFeedbackPopover],
        ["gt-ambient-popover", "gt-ambient-trigger", closeAmbientPopover],
      ];
      for (const [popId, triggerId, close] of pairs) {
        const pop = document.getElementById(popId);
        const trigger = document.getElementById(triggerId);
        if (!pop || pop.hidden || pop.inert) continue;
        if (pop.contains(target) || (trigger && trigger.contains(target))) continue;
        close(false);
      }
    });

    const railTooltipHost = (ev) =>
      ev.target instanceof Element ? ev.target.closest("#gt-rail [data-tooltip]") : null;

    document.addEventListener("mouseover", (ev) => {
      const target = railTooltipHost(ev);
      if (target) showRailTooltip(target);
    });

    document.addEventListener("mouseout", (ev) => {
      const target = railTooltipHost(ev);
      if (!target || target !== tooltipTarget) return;
      const next = ev.relatedTarget instanceof Node ? ev.relatedTarget : null;
      if (next && target.contains(next)) return;
      hideRailTooltip(target);
    });

    document.addEventListener("focusin", (ev) => {
      const target = railTooltipHost(ev);
      if (!target) return;
      try {
        if (!target.matches(":focus-visible")) return;
      } catch {
        return;
      }
      showRailTooltip(target);
    });

    document.addEventListener("focusout", (ev) => {
      const target = railTooltipHost(ev);
      if (target && target === tooltipTarget) hideRailTooltip(target);
    });

    document.addEventListener("pointerdown", () => hideRailTooltip(), true);
    window.addEventListener("resize", () => hideRailTooltip());
    window.addEventListener("blur", () => hideRailTooltip());
    window.addEventListener("scroll", () => hideRailTooltip(), true);

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => { if (loaded) hydrateDom(); }, { once: true });
    } else if (loaded) {
      hydrateDom();
    }

    const refreshPlayback = () => {
      if (document.fullscreenElement || document.visibilityState !== "visible") {
        stopAmbientLoop();
        hideRailTooltip();
        closeAmbientPopover(false);
        closeFeedbackPopover(false);
      } else if (loaded) {
        syncAmbientLight();
      }
    };
    document.addEventListener("visibilitychange", refreshPlayback);
    document.addEventListener("fullscreenchange", refreshPlayback);
    reducedMotion.addEventListener("change", () => {
      if (reducedMotion.matches) {
        document.getElementById("gt-hero")?.getAnimations({ subtree: true }).forEach((a) => a.finish());
      }
      refreshPlayback();
    });

    const onNavigation = () => {
      if (!loaded) return;
      closeAmbientPopover(false);
      closeFeedbackPopover(false);
      resetVideoSource();
      hydrateDom();
    };
    window.addEventListener("yt-navigate-finish", onNavigation);
    window.addEventListener("popstate", onNavigation);
    window.addEventListener("pageshow", (ev) => { if (ev.persisted) onNavigation(); });
  }

  init();
})();
