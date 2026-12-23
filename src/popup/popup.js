(function () {
  "use strict";

  const core = globalThis.GlassTubeCore;
  if (!core) return;

  const glass = globalThis.LumenGlass;
  const panel = document.querySelector(".popup-group");
  core.addGlassReflection(panel);
  glass.attach(panel, 13);
  const replay = document.getElementById("replay");
  const previewStatus = document.getElementById("preview-status");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const opaque = matchMedia("(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)");
  core.addGlassReflection(replay);
  glass.attach(replay);
  const mode = document.getElementById("mode-status");
  const error = document.getElementById("popup-error");
  let settings = core.DEFAULT_SETTINGS;
  const draft = {};
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));

  function selectTab(active) {
    for (const tab of tabs) {
      tab.tabIndex = tab === active ? 0 : -1;
      tab.setAttribute("aria-selected", String(tab === active));
      document.getElementById(tab.getAttribute("aria-controls")).hidden = tab !== active;
    }
    active.focus();
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => selectTab(tab));
    tab.addEventListener("keydown", (event) => {
      const positions = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 };
      if (!Object.hasOwn(positions, event.key)) return;
      event.preventDefault();
      selectTab(tabs[core.wrapIndex(positions[event.key], tabs.length)]);
    });
  });

  function updatePreview() {
    const current = { ...settings, ...draft };
    glass.configure(current);
    replay.disabled = reduced.matches || !current.springBounce;
    replay.querySelector("span").textContent = reduced.matches ? "Reduced motion"
      : current.springBounce ? "Replay spring" : "Springs off";
    previewStatus.textContent = opaque.matches ? "Solid glass override"
      : current.enabled ? "Live preview" : "Popup preview only";
  }

  let lastReplay = -Infinity;
  function replaySpring() {
    if (replay.disabled) return;
    lastReplay = performance.now();
    glass.spring(replay, 0, (offset, done) => {
      replay.style.transform = done ? "" : `translateY(${offset}px) scale(${1 - Math.abs(offset) * 0.0018})`;
    }, { impulse: -790, damping: 0.8, response: 0.37 });
  }

  replay.addEventListener("click", replaySpring);
  reduced.addEventListener("change", updatePreview);
  opaque.addEventListener("change", updatePreview);

  // Connect to this extension's content scripts using tab IDs only. Preview
  // packets never consume sync-storage writes or require a new permission.
  const ports = new Set();
  let connecting = false;
  let previewFrame = 0;
  const sendDraft = () => {
    for (const port of ports) {
      try { port.postMessage(draft); } catch { ports.delete(port); }
    }
  };
  async function previewTabs() {
    if (!ports.size && !connecting && globalThis.chrome?.tabs) {
      connecting = true;
      try {
        const openTabs = await chrome.tabs.query({ discarded: false });
        for (const tab of openTabs) {
          if (!Number.isInteger(tab.id) || tab.id < 0) continue;
          const port = chrome.tabs.connect(tab.id, { name: "lumen-glass-preview", frameId: 0 });
          port.onDisconnect.addListener(() => {
            // Tabs without Lumen have no receiver.
            void chrome.runtime.lastError;
            ports.delete(port);
          });
          ports.add(port);
        }
      } catch {
        // The local preview and synced settings work without an open tab.
      } finally {
        connecting = false;
      }
    }
    if (!previewFrame) {
      previewFrame = requestAnimationFrame(() => {
        previewFrame = 0;
        sendDraft();
      });
    }
  }
  const controls = {
    enabled: document.getElementById("opt-enabled"),
    showHero: document.getElementById("opt-hero"),
    compactRail: document.getElementById("opt-compact"),
    hideShorts: document.getElementById("opt-shorts"),
    ambientLight: document.getElementById("opt-ambient"),
  };

  const ambientTuning = document.getElementById("ambient-tuning");
  const sliders = [
    { key: "glassTransparency", el: document.getElementById("opt-transparency"), val: document.getElementById("val-transparency"), unit: "%" },
    { key: "glassBlur", el: document.getElementById("opt-glass-blur"), val: document.getElementById("val-glass-blur"), unit: "px" },
    { key: "refractionStrength", el: document.getElementById("opt-refraction"), val: document.getElementById("val-refraction"), unit: "%" },
    { key: "springBounce", el: document.getElementById("opt-spring"), val: document.getElementById("val-spring"), unit: "%" },
    { key: "ambientBlur", el: document.getElementById("opt-blur"), val: document.getElementById("val-blur"), unit: "px" },
    { key: "ambientSpread", el: document.getElementById("opt-spread"), val: document.getElementById("val-spread"), unit: "%" },
    { key: "ambientIntensity", el: document.getElementById("opt-intensity"), val: document.getElementById("val-intensity"), unit: "%" },
  ];

  const countEl = document.getElementById("fb-count");
  const copyBtn = document.getElementById("copy-fb");

  function updateRangeFill(input) {
    const min = Number(input.min) || 0;
    const max = Number(input.max) || 100;
    const val = Number(input.value);
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    input.style.setProperty("--gt-range-fill", `${Math.max(0, Math.min(100, pct))}%`);
  }

  function updateSlider(s, value) {
    const display = s.key === "springBounce" && !value ? "Off" : `${value}${s.unit}`;
    s.el.value = String(value);
    s.el.setAttribute("aria-valuetext", display);
    s.val.textContent = display;
    updateRangeFill(s.el);
  }

  function syncUi(raw) {
    const state = core.normalizeSettings(raw);
    settings = state;
    updatePreview();
    mode.textContent = state.enabled ? "Glass Mode" : "Classic";
    mode.classList.toggle("is-active", state.enabled);
    for (const [key, input] of Object.entries(controls)) {
      if (input instanceof HTMLInputElement) {
        glass.setSwitch(input, Boolean(state[key]));
      }
    }
    if (ambientTuning) ambientTuning.hidden = !state.ambientLight;
    for (const s of sliders) updateSlider(s, draft[s.key] ?? state[s.key]);
  }

  async function save(patch) {
    const previous = settings;
    for (const key of Object.keys(patch)) delete draft[key];
    syncUi({ ...settings, ...patch });
    error.hidden = true;
    try {
      await store.sync.set(patch);
    } catch {
      const restored = { ...settings };
      for (const key of Object.keys(patch)) {
        if (settings[key] === patch[key]) restored[key] = previous[key];
      }
      syncUi(restored);
      error.textContent = "Could not save this setting. Try again.";
      error.hidden = false;
    } finally {
      if (ports.size) sendDraft();
    }
  }

  document.getElementById("reset-glass").addEventListener("click", () => {
    save(core.GLASS_DEFAULTS);
    replaySpring();
  });

  for (const [key, input] of Object.entries(controls)) {
    if (!(input instanceof HTMLInputElement)) continue;
    input.addEventListener("change", () => {
      save({ [key]: input.checked });
    });
  }

  for (const s of sliders) {
    if (!(s.el instanceof HTMLInputElement)) continue;
    s.el.addEventListener("input", () => {
      const value = Number(s.el.value);
      updateSlider(s, value);
      if (!Object.hasOwn(core.GLASS_DEFAULTS, s.key)) return;
      draft[s.key] = value;
      updatePreview();
      previewTabs();
      if (s.key === "springBounce" && performance.now() - lastReplay > 320) replaySpring();
    });
    s.el.addEventListener("change", () => {
      save({ [s.key]: Number(s.el.value) });
      if (s.key === "springBounce" && performance.now() - lastReplay > 150) replaySpring();
    });
  }

  const store = typeof chrome !== "undefined" && chrome.storage ? chrome.storage : null;

  function readNotes(done) {
    if (!store || !store.local) {
      done([]);
      return;
    }
    store.local.get({ betaFeedback: [] }, (res) => {
      if (chrome.runtime.lastError) {
        countEl.textContent = "Could not read notes";
        copyBtn.disabled = true;
        return;
      }
      done(Array.isArray(res && res.betaFeedback) ? res.betaFeedback : []);
    });
  }

  function showNoteCount(list) {
    if (countEl) {
      countEl.textContent =
        list.length === 0 ? "No notes saved" : `${list.length} note${list.length === 1 ? "" : "s"} saved`;
    }
    if (copyBtn) {
      copyBtn.disabled = list.length === 0;
      copyBtn.title = list.length === 0 ? "No notes saved yet" : "";
    }
  }

  // Fall back to defaults so a failed read never shows every toggle switched off.
  if (store && store.sync) {
    store.sync.get(core.DEFAULT_SETTINGS, (stored) => {
      const failed = chrome.runtime && chrome.runtime.lastError;
      syncUi(failed ? null : stored);
    });
    if (chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.betaFeedback) {
          const next = changes.betaFeedback.newValue;
          showNoteCount(Array.isArray(next) ? next : []);
          return;
        }
        if (area !== "sync") return;
        const patch = {};
        for (const key of Object.keys(core.DEFAULT_SETTINGS)) {
          if (changes[key] && changes[key].newValue !== settings[key]) {
            patch[key] = changes[key].newValue;
          }
        }
        if (Object.keys(patch).length) syncUi({ ...settings, ...patch });
      });
    }
  } else {
    syncUi(null);
  }

  readNotes(showNoteCount);

  if (copyBtn) {
    const label = copyBtn.textContent;
    let resetTimer = null;
    copyBtn.addEventListener("click", () => {
      readNotes(async (list) => {
        if (list.length === 0) {
          showNoteCount(list);
          return;
        }
        let message;
        try {
          await navigator.clipboard.writeText(JSON.stringify(list, null, 2));
          message = `Copied ${list.length}`;
        } catch {
          message = "Copy failed";
        }
        copyBtn.textContent = message;
        if (resetTimer) clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          copyBtn.textContent = label;
        }, 1800);
      });
    });
  }
})();
