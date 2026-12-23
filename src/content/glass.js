// Shared by the popup and content script. No frame capture, network or page scripts.
(function (root) {
  "use strict";

  // Exact damped oscillator over dt seconds. A retarget keeps the current value
  // and velocity, including when a second press reverses the first one.
  function advance(state, dt) {
    const w = 2 * Math.PI / state.response;
    const decay = w * state.damping;
    const frequency = Math.sqrt(Math.max(0, w * w - decay * decay));
    const exp = Math.exp(-decay * dt);
    const cos = Math.cos(frequency * dt);
    const sin = frequency ? Math.sin(frequency * dt) / frequency : dt;
    const x = state.value - state.target;
    const v = state.velocity;
    state.value = state.target + exp * (x * cos + (v + decay * x) * sin);
    state.velocity = exp * (v * cos - (w * w * x + decay * v) * sin);
  }

  // Bake the curved edge of a rounded rectangle. Red/green store signed UV
  // offsets. Blue is a soft mask for the diffused interior of the glass.
  function lensMap(width, height, radius, bevel, cols, rows) {
    const pixels = new Uint8ClampedArray(cols * rows * 4);
    const halfW = width / 2, halfH = height / 2;
    const r = Math.min(halfW, halfH, radius);
    const index = 1.48;
    for (let j = 0, i = 0; j < rows; j++) {
      const y = (j + 0.5) * height / rows - halfH;
      const dy = Math.max(0, Math.abs(y) - halfH + r);
      for (let k = 0; k < cols; k++, i += 4) {
        const x = (k + 0.5) * width / cols - halfW;
        const dx = Math.max(0, Math.abs(x) - halfW + r);
        const length = Math.sqrt(dx * dx + dy * dy);
        const depth = Math.max(0, r - length);
        let sx = 0, sy = 0;
        if (depth < bevel && length > 0) {
          // Snell's law on a quarter-round bevel. The ray bends towards the
          // center along the inward surface normal, including around corners.
          const slope = 1 - depth / bevel;
          const angle = Math.asin(slope) - Math.asin(slope / index);
          const thickness = 0.72 + Math.sqrt(1 - slope * slope);
          const shift = Math.tan(angle) * thickness / length;
          sx = -Math.sign(x) * dx * shift;
          sy = -Math.sign(y) * dy * shift;
        }
        const u = Math.min(1, depth / bevel);
        pixels[i] = 128 + 127 * sx;
        pixels[i + 1] = 128 + 127 * sy;
        pixels[i + 2] = 255 * u * u * (3 - 2 * u);
        pixels[i + 3] = 255;
      }
    }
    return pixels;
  }

  // Preserve each control's original tuning at the midpoint, with less damping
  // towards the lively end. Keep travel bounded even for the narrow switches.
  function springParameters(response, damping, bounce) {
    const offset = (bounce - 50) / 50;
    return {
      response: response * (1 + offset * 0.21),
      damping: Math.min(1, Math.max(0.59, damping - offset * 0.21)),
    };
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { advance, lensMap, springParameters };
    return;
  }

  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const opaque = matchMedia("(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)");
  const running = new Set();
  const states = new WeakMap();
  let tuning = root.GlassTubeCore.GLASS_DEFAULTS;
  let configured = false;
  let frame = 0;

  function settle(state) {
    running.delete(state);
    state.value = state.target;
    state.velocity = 0;
    state.paint(state.value, true);
  }

  function tick(now) {
    frame = 0;
    for (const state of running) {
      const dt = Math.max(0, (now - state.time) / 1000);
      state.time = now;
      advance(state, dt);
      if (!state.el.isConnected || (Math.abs(state.value - state.target) < 0.001 &&
          Math.abs(state.velocity) < 0.015)) {
        settle(state);
      } else {
        state.paint(state.value, false);
      }
    }
    if (running.size) frame = requestAnimationFrame(tick);
  }

  function spring(el, target, paint, { initial = target, response = 0.31, damping = 0.87, snap = false, impulse = 0 } = {}) {
    let state = states.get(el);
    if (!state) {
      state = { el, value: initial, velocity: 0 };
      states.set(el, state);
    }
    state.baseResponse = response;
    state.baseDamping = damping;
    if (impulse) state.velocity = impulse;
    Object.assign(state, { target, paint }, springParameters(response, damping, tuning.springBounce));
    if (snap || !tuning.springBounce || reduced.matches || document.hidden ||
        (state.value === target && !state.velocity)) {
      settle(state);
      return;
    }
    if (!running.has(state)) {
      state.time = performance.now();
      running.add(state);
    }
    state.paint(state.value, false);
    if (!frame) frame = requestAnimationFrame(tick);
  }

  function stopMotion() {
    cancelAnimationFrame(frame);
    frame = 0;
    for (const state of running) settle(state);
  }

  reduced.addEventListener("change", stopMotion);
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopMotion(); });

  function setSwitch(input, enabled) {
    input.checked = enabled;
    spring(input, Number(enabled), (value) => {
      input.style.setProperty("--gt-switch", value.toFixed(4));
      input.style.setProperty("--gt-stretch", (1 + 0.8 * value * (1 - value)).toFixed(4));
    }, { response: 0.235, damping: 0.78 });
  }

  function setPanel(panel, trigger, open, snap = false) {
    trigger.setAttribute("aria-expanded", String(open));
    if (!open && panel.hidden) return;
    panel.inert = !open;
    if (open && panel.hidden) {
      panel.hidden = false;
      const button = trigger.getBoundingClientRect();
      const box = panel.getBoundingClientRect();
      const x = Math.min(box.width, Math.max(0, button.left + button.width / 2 - box.left));
      const y = Math.min(box.height, Math.max(0, button.top + button.height / 2 - box.top));
      panel.style.transformOrigin = `${x}px ${y}px`;
    }
    spring(panel, Number(open), (value, done) => {
      panel.style.opacity = done ? "" : String(Math.min(1, Math.max(0, value * 1.25)));
      panel.style.transform = done ? "" : `scale(${0.95 + 0.05 * value})`;
      if (done) panel.hidden = !open;
    }, { initial: 0, response: open ? 0.31 : 0.19, damping: open ? 0.85 : 1, snap });
  }

  const svgNS = "http://www.w3.org/2000/svg";
  const surfaces = new Map();
  const supported = CSS.supports("backdrop-filter", "url(#gt-lens)");
  let sequence = 0;
  let defs;
  let enabled = true;

  function updateOptics(el, lens) {
    if (!lens.ready) return;
    const strength = tuning.refractionStrength / 100;
    const blur = tuning.glassBlur / root.GlassTubeCore.GLASS_DEFAULTS.glassBlur;
    // The same geometry works at every strength. Change only the filter parameters.
    lens.displacement.setAttribute("scale", String(2 * lens.bevel * strength));
    lens.frost.setAttribute("stdDeviation", String(lens.blur * blur));
    el.style.setProperty("--gt-refraction",
      `blur(${Math.min(1, blur)}px) url("#${lens.filter.id}") saturate(150%)`);
  }

  function configure(settings) {
    const next = root.GlassTubeCore.normalizeSettings(settings);
    const previous = tuning;
    tuning = next;
    const style = document.documentElement.style;
    if (!configured || previous.glassTransparency !== next.glassTransparency) {
      style.setProperty("--gt-transparency", String(next.glassTransparency / 100));
    }
    if (!configured || previous.glassBlur !== next.glassBlur) {
      style.setProperty("--gt-blur", next.glassBlur + "px");
    }
    configured = true;
    if (previous.glassBlur !== next.glassBlur || previous.refractionStrength !== next.refractionStrength) {
      for (const [el, lens] of surfaces) updateOptics(el, lens);
    }
    if (previous.springBounce === next.springBounce) return;
    if (!next.springBounce) stopMotion();
    for (const state of running) {
      Object.assign(state, springParameters(state.baseResponse, state.baseDamping, next.springBounce));
    }
    if (next.springBounce === 50) {
      style.removeProperty("--gt-ease-spring");
      style.removeProperty("--gt-duration-ui");
      style.removeProperty("--gt-release");
    } else {
      const amount = next.springBounce / 100;
      style.setProperty("--gt-ease-spring", `cubic-bezier(.2, ${0.72 + amount * 0.7}, .36, 1)`);
      style.setProperty("--gt-duration-ui", next.springBounce ? `${200 + amount * 160}ms` : "0ms");
      style.setProperty("--gt-release", "var(--gt-duration-ui) var(--gt-ease-spring)");
    }
  }

  function svg(parent, name, attributes) {
    const node = document.createElementNS(svgNS, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    parent.appendChild(node);
    return node;
  }

  function clearLens(el, lens) {
    clearTimeout(lens.pending);
    el.style.removeProperty("--gt-refraction");
    lens.filter?.remove();
    lens.ready = false;
    lens.displacement = lens.frost = null;
    lens.filter = null;
    lens.size = "";
  }

  function buildLens(el, lens, width, height) {
    if (!el.isConnected || !enabled || opaque.matches) return;
    const shape = el.classList.contains("gt-rail-pane") ? el.parentElement : el;
    const radius = Math.min(parseFloat(getComputedStyle(shape).borderTopLeftRadius), width / 2, height / 2);
    const bevel = Math.min(radius, 20, height * 0.29, width * 0.29);
    if (!Number.isFinite(bevel) || bevel < 2) return;
    const size = [width, height, radius].join("/");
    if (lens.size === size) return;
    clearLens(el, lens);
    lens.size = size;
    // Recompute on geometry changes only. The compositor samples the moving
    // backdrop directly. The map contains geometry, never page or video pixels.
    const density = Math.min(1, 1280 / Math.max(width, height), Math.sqrt(135000 / (width * height)));
    const canvas = document.createElement("canvas");
    const cols = canvas.width = Math.ceil(width * density);
    const rows = canvas.height = Math.ceil(height * density);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const pixels = lensMap(width, height, radius, bevel, cols, rows);
    ctx.putImageData(new ImageData(pixels, cols, rows), 0, 0);
    const url = canvas.toDataURL();
    if (!defs?.isConnected) {
      const host = svg(document.body, "svg", { width: 0, height: 0, "aria-hidden": "true", id: "gt-optics" });
      host.style.cssText = "position:fixed;pointer-events:none;overflow:hidden";
      defs = svg(host, "defs", {});
    }
    const id = "gt-lens-" + (++sequence);
    const filter = lens.filter = svg(defs, "filter", {
      id, x: 0, y: 0, width, height, filterUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB",
    });
    // Chromium needs explicit CSS-pixel extents for feImage inside a backdrop.
    svg(filter, "feImage", { href: url, x: 0, y: 0, width, height, preserveAspectRatio: "none", result: "map" });
    lens.bevel = bevel;
    lens.displacement = svg(filter, "feDisplacementMap", {
      in: "SourceGraphic", in2: "map", scale: 2 * bevel,
      xChannelSelector: "R", yChannelSelector: "G", result: "rim",
    });
    lens.frost = svg(filter, "feGaussianBlur", { in: "SourceGraphic", stdDeviation: lens.blur, edgeMode: "duplicate", result: "frost" });
    svg(filter, "feColorMatrix", {
      in: "map", type: "matrix", values: "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0", result: "mask",
    });
    svg(filter, "feComposite", { in: "frost", in2: "mask", operator: "in", result: "center" });
    svg(filter, "feComposite", { in: "center", in2: "rim", operator: "over" });
    const probe = new Image();
    probe.src = url;
    probe.decode().then(() => {
      if (lens.filter !== filter) return;
      lens.ready = true;
      updateOptics(el, lens);
    }).catch(() => { if (lens.filter === filter) clearLens(el, lens); });
  }

  const observer = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const el = entry.target;
      const lens = surfaces.get(el);
      if (!lens) continue;
      if (!el.isConnected) {
        detach(el);
        continue;
      }
      const box = entry.borderBoxSize[0];
      if (!box.inlineSize || !box.blockSize || !enabled || opaque.matches) continue;
      const width = Math.round(box.inlineSize), height = Math.round(box.blockSize);
      // During a continuous window resize keep the regular frosted material,
      // then bake a single accurate map at the final dimensions.
      clearTimeout(lens.pending);
      const now = performance.now();
      if (now - lens.lastResize < 90) {
        clearLens(el, lens);
        lens.pending = setTimeout(() => buildLens(el, lens, width, height), 90);
      } else {
        buildLens(el, lens, width, height);
      }
      lens.lastResize = now;
    }
  });

  function detach(el) {
    observer.unobserve(el);
    clearLens(el, surfaces.get(el));
    surfaces.delete(el);
  }

  function attach(el, blur = 12) {
    if (!el || !supported || surfaces.has(el)) return;
    surfaces.set(el, { blur });
    if (enabled && !opaque.matches) observer.observe(el, { box: "border-box" });
  }

  function enable(active) {
    enabled = active;
    for (const [el, lens] of surfaces) {
      if (!el.isConnected) {
        detach(el);
      } else if (enabled && !opaque.matches) {
        observer.observe(el, { box: "border-box" });
      } else {
        observer.unobserve(el);
        clearLens(el, lens);
      }
    }
    if (!active) stopMotion();
  }

  opaque.addEventListener("change", () => enable(enabled));
  root.LumenGlass = { attach, configure, enable, spring, setPanel, setSwitch };
})(globalThis);
