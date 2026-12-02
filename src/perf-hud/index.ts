// Performance overlay in the manner of MangoHud, for any page: frame rate, frame times and a
// frametime graph against the 60 Hz budget, the app's own work per frame (when the app reports
// it), long animation frames, memory, the GPU's name, and optional app counters.
//
//   import { attachPerfHud } from "page-replay/perf-hud";
//   const hud = attachPerfHud({ stats: () => [["live", String(n)]] });
//   // in the app's frame callback: const t0 = performance.now(); ...; hud.record(performance.now() - t0);
//
// It shows on Shift+F12 (MangoHud's key), on a `?hud` query parameter, or from `hud.show(true)`;
// the choice is remembered per viewer in localStorage. It runs its own rAF loop only while
// shown, redraws its text and graph four times a second (a canvas redrawn every frame cost
// Firefox's software compositor most of its frames), and takes no pointer input.
//
// What a page cannot see, it says so: no web API gives system CPU or GPU utilisation, so "CPU"
// is the share of each frame spent in the work the app reports through `record`, and the GPU
// row is the renderer's name. The heap and long-frame rows exist in Chromium only.
//
// Styles: perf-hud.css (one layer; the --hud-* custom properties are the inputs a host rebinds).

export interface PerfHudOptions {
  /** Element to append the overlay to; default document.body. */
  readonly parent?: HTMLElement;
  /** localStorage key remembering the shown state; default "perf-hud". */
  readonly storageKey?: string;
  /** Keyboard toggle; default Shift+F12. Pass null to disable. */
  readonly key?: { readonly key: string; readonly shiftKey?: boolean } | null;
  /** A checkbox kept in sync with the shown state, which also toggles it. */
  readonly checkbox?: HTMLInputElement;
  /** App counters shown as extra rows, read four times a second: [label, value] pairs. */
  readonly stats?: () => readonly (readonly [string, string])[];
}

export interface PerfHud {
  /** Records `ms` of app work done in one frame (shown as the CPU row). */
  record(ms: number): void;
  show(isShown: boolean): void;
  /** Shows the overlay when hidden and hides it when shown. */
  toggle(): void;
  readonly shown: boolean;
  /** Removes the overlay and its listeners. */
  detach(): void;
}

/** Frames kept for the graph and percentiles, about five seconds at 60 Hz. */
const HISTORY = 300;
const TEXT_MS = 250;
const LOAF_WINDOW_MS = 10_000;
const GRAPH_MAX_MS = 50;
const BUDGET_MS = 1000 / 60;

interface Row {
  readonly label: HTMLElement;
  readonly value: HTMLElement;
}

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

function heapInfo(): { used: number; limit: number } | undefined {
  const m: unknown = Reflect.get(performance, "memory");
  if (typeof m !== "object" || m === null) return undefined;
  const used: unknown = Reflect.get(m, "usedJSHeapSize");
  const limit: unknown = Reflect.get(m, "jsHeapSizeLimit");
  return typeof used === "number" && typeof limit === "number"
    ? { used, limit }
    : undefined;
}

/** The GPU's name as WebGL reports it; Firefox and Safari return a coarse or masked name. */
function gpuName(): string {
  const gl = document.createElement("canvas").getContext("webgl");
  if (!gl) return "no WebGL";
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name: unknown = gl.getParameter(
    info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER,
  );
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return typeof name === "string"
    ? name.replace(/^ANGLE \((.*)\)$/, "$1")
    : "unknown";
}

function quantile(xs: readonly number[], q: number): number {
  const s = [...xs].toSorted((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0;
}

const mb = (bytes: number): string => (bytes / 2 ** 20).toFixed(1);

export function attachPerfHud(options: PerfHudOptions = {}): PerfHud {
  const storageKey = options.storageKey ?? "perf-hud";
  const toggleKey =
    options.key === undefined ? { key: "F12", shiftKey: true } : options.key;
  const el = document.createElement("aside");
  el.className = "perf-hud";
  el.setAttribute("aria-label", "Performance overlay");
  el.hidden = true;

  const row = (kind: string, label: string): Row => {
    const l = document.createElement("span");
    l.className = `perf-hud-label perf-hud-${kind}`;
    l.textContent = label;
    const v = document.createElement("span");
    v.className = "perf-hud-value";
    el.append(l, v);
    return { label: l, value: v };
  };
  const gpu = row("gpu", "GPU");
  const gpuNote = row("gpu", "");
  gpuNote.value.className = "perf-hud-value perf-hud-note";
  gpuNote.value.textContent = "utilisation: no web API";
  const cpu = row("cpu", "CPU");
  const loaf = row("cpu", "LoAF");
  const ram = row("ram", "RAM");
  const dom = row("ram", "DOM");
  const fps = row("fps", "FPS");
  const graph = document.createElement("canvas");
  graph.className = "perf-hud-graph";
  graph.setAttribute("aria-hidden", "true");
  el.append(graph);
  const ft = row("fps", "FT");
  const app: Row[] = [];
  (options.parent ?? document.body).append(el);

  const frames: number[] = [];
  const stamps: number[] = [];
  const loafs: { at: number; blocking: number }[] = [];
  let work = 0;
  let workFrames = 0;
  let raf = 0;
  let last = 0;
  let lastText = 0;
  let gpuText: string | undefined;
  let colours = { line: "", budget: "" };
  let observer: PerformanceObserver | undefined;

  function observeLongFrames(): void {
    if (
      !PerformanceObserver.supportedEntryTypes.includes("long-animation-frame")
    ) {
      setText(loaf.value, "n/a in this browser");
      return;
    }
    observer = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        const b: unknown = Reflect.get(e, "blockingDuration");
        loafs.push({
          at: e.startTime,
          blocking: typeof b === "number" ? b : 0,
        });
      }
    });
    observer.observe({ type: "long-animation-frame", buffered: false });
  }

  function text(now: number): void {
    const recent = frames.filter((_, i) => (stamps[i] ?? 0) > now - 1000);
    const avg =
      recent.length > 0 ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
    setText(fps.value, `${String(recent.length)} · ${avg.toFixed(1)} ms`);
    const p99 = quantile(frames, 0.99);
    const max = Math.max(0, ...recent);
    setText(
      ft.value,
      `1% low ${p99 > 0 ? String(Math.round(1000 / p99)) : "–"} · max ${max.toFixed(1)} ms`,
    );
    const perFrame = workFrames > 0 ? work / workFrames : 0;
    setText(
      cpu.value,
      `app ${perFrame.toFixed(2)} ms/frame · ${((work / TEXT_MS) * 100).toFixed(0)}%`,
    );
    work = 0;
    workFrames = 0;
    if (observer) {
      while (loafs.length > 0 && (loafs[0]?.at ?? now) < now - LOAF_WINDOW_MS)
        loafs.shift();
      const blocking = loafs.reduce((s, l) => s + l.blocking, 0);
      setText(
        loaf.value,
        `${String(loafs.length)} in 10 s · ${blocking.toFixed(0)} ms blocking`,
      );
    }
    const heap = heapInfo();
    setText(
      ram.value,
      heap
        ? `${mb(heap.used)} / ${mb(heap.limit)} MB heap`
        : "heap n/a in this browser",
    );
    const dm: unknown = Reflect.get(navigator, "deviceMemory");
    const dev = typeof dm === "number" ? ` · device ${String(dm)} GB` : "";
    setText(
      dom.value,
      // The live collection counts without building a list; querySelectorAll would allocate one.
      // eslint-disable-next-line unicorn/prefer-query-selector
      `${String(document.getElementsByTagName("*").length)} nodes${dev}`,
    );
    const extra = options.stats?.() ?? [];
    while (app.length < extra.length) app.push(row("app", ""));
    for (const [i, [label, value]] of extra.entries()) {
      const r = app[i];
      if (!r) continue;
      setText(r.label, label);
      setText(r.value, value);
    }
  }

  // Graph size in device px from a ResizeObserver, so drawing never forces a layout.
  let size = { w: 0, h: 0 };
  const sizer = new ResizeObserver(([entry]) => {
    const box = entry?.devicePixelContentBoxSize[0];
    const dpr = window.devicePixelRatio || 1;
    size = box
      ? { w: box.inlineSize, h: box.blockSize }
      : {
          w: Math.round((entry?.contentRect.width ?? 0) * dpr),
          h: Math.round((entry?.contentRect.height ?? 0) * dpr),
        };
  });
  sizer.observe(graph);

  function drawGraph(): void {
    const dpr = window.devicePixelRatio || 1;
    const { w, h } = size;
    if (w === 0 || h === 0) return;
    if (graph.width !== w || graph.height !== h) {
      graph.width = w;
      graph.height = h;
    }
    const g = graph.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, w, h);
    const y = (ms: number): number =>
      h - (Math.min(ms, GRAPH_MAX_MS) / GRAPH_MAX_MS) * h;
    g.fillStyle = colours.budget;
    g.fillRect(0, Math.round(y(BUDGET_MS)), w, Math.max(1, Math.round(dpr)));
    g.strokeStyle = colours.line;
    g.lineWidth = Math.max(1, dpr);
    g.beginPath();
    const n = frames.length;
    for (const [i, ms] of frames.entries()) {
      const x = w - ((n - 1 - i) / (HISTORY - 1)) * w;
      if (i === 0) g.moveTo(x, y(ms));
      else g.lineTo(x, y(ms));
    }
    g.stroke();
  }

  const frame = (now: number): void => {
    raf = requestAnimationFrame(frame);
    if (last) {
      frames.push(now - last);
      stamps.push(now);
      if (frames.length > HISTORY) {
        frames.shift();
        stamps.shift();
      }
    }
    last = now;
    if (now - lastText < TEXT_MS) return;
    // The graph redraws with the text, not every frame: a canvas updated every frame took
    // Firefox's software compositor from 60 to 24 fps with 60 compositor animations on screen.
    drawGraph();
    text(now);
    lastText = now;
  };

  function show(isShown: boolean): void {
    if (options.checkbox) options.checkbox.checked = isShown;
    try {
      localStorage.setItem(storageKey, isShown ? "1" : "0");
    } catch {
      // Storage can be blocked (private mode); the choice is just not remembered.
    }
    if (isShown === !el.hidden) return;
    el.hidden = !isShown;
    if (!isShown) {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      observer = undefined;
      return;
    }
    gpuText ??= gpuName();
    setText(gpu.value, gpuText);
    const css = getComputedStyle(graph);
    colours = {
      line: css.getPropertyValue("--hud-line"),
      budget: css.getPropertyValue("--hud-budget"),
    };
    observeLongFrames();
    frames.length = 0;
    stamps.length = 0;
    last = 0;
    raf = requestAnimationFrame(frame);
  }

  const onKey = (e: KeyboardEvent): void => {
    if (
      !toggleKey ||
      e.key !== toggleKey.key ||
      e.shiftKey !== (toggleKey.shiftKey ?? false)
    )
      return;
    e.preventDefault();
    show(el.hidden === true);
  };
  const onCheck = (): void => {
    if (options.checkbox) show(options.checkbox.checked);
  };
  addEventListener("keydown", onKey);
  options.checkbox?.addEventListener("change", onCheck);

  let wanted = new URLSearchParams(location.search).has("hud");
  try {
    wanted ||= localStorage.getItem(storageKey) === "1";
  } catch {
    // As above.
  }
  show(wanted);

  return {
    record(ms: number): void {
      if (el.hidden) return;
      work += ms;
      workFrames += 1;
    },
    show,
    toggle(): void {
      show(el.hidden === true);
    },
    get shown(): boolean {
      return !el.hidden;
    },
    detach(): void {
      show(false);
      removeEventListener("keydown", onKey);
      options.checkbox?.removeEventListener("change", onCheck);
      sizer.disconnect();
      el.remove();
    },
  };
}
