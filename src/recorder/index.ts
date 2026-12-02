// Records what a person does on a page: pointer (mouse, pen, touch), wheel, scroll, keys, text
// input (`beforeinput`/`input` and IME composition), window resize and the visual viewport,
// with timestamps, plus the starting state (URL, viewport, DPR, scroll, chosen storage keys).
// The replayer (Node, `../replay`) plays the recording back through Playwright's real input.
//
//   import { createRecorder, saveRecording } from "page-replay/recorder";
//   const recorder = createRecorder({ storagePrefixes: ["app:"] });
//   recorder.start();
//   ...
//   await saveRecording(recorder.stop());
//
// Nothing here touches the page until `start()`: importing the module only defines functions,
// so a host bundles it (esbuild, iife) without side effects. Nothing typed into a password field
// (type=password, or an autocomplete hint naming a password; also inside shadow roots) is
// recorded: key, text and composition events are dropped while one has the focus.

import {
  RECORDING_VERSION,
  type PointerPhase,
  type RecEvent,
  type Recording,
  type RecordedStorage,
} from "../format.js";

export interface RecorderOptions {
  /** An element whose own input is not recorded (the recorder's controls). */
  readonly ignore?: Element;
  /** Input on elements matching this selector is not recorded, besides password fields (always). */
  readonly ignoreSelector?: string;
  /** Storage keys starting with one of these are kept in the recording; default none. */
  readonly storagePrefixes?: readonly string[];
  /** A label for a pointer event's target, stored as its `note` (a card id, a widget name). */
  readonly annotate?: (target: Element) => string | undefined;
}

export interface Recorder {
  readonly isRecording: () => boolean;
  start(): void;
  /** Stops and returns the recording. */
  stop(): Recording;
}

export interface SaveOptions {
  /** A URL that takes the recording as a JSON POST and answers `{ "path": string }`. */
  readonly endpoint?: string;
  /** File name prefix of the download used when there is no endpoint or it fails. */
  readonly filenamePrefix?: string;
}

/** Password fields, by type or by what the autofill hint says they hold. Always redacted. */
const SECRET_SELECTOR = 'input[type="password" i], input[autocomplete*="password" i]';
const WHEEL_LINE_PX = 16;
const IME_KEY_CODE = 229;
/** Keys whose key press produces text or an edit, for telling key-driven input from IME input. */
const EDIT_KEYS = new Set(["Enter", "Backspace", "Delete", "Tab"]);

/** Px per wheel delta unit: pixels, lines (16 px) or pages. */
function wheelUnit(mode: number): number {
  if (mode === WheelEvent.DOM_DELTA_LINE) return WHEEL_LINE_PX;
  if (mode === WheelEvent.DOM_DELTA_PAGE) return innerHeight;
  return 1;
}

/** The focused element, looking into shadow roots. */
function deepActiveElement(): Element | null {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

const isSecretFocused = (): boolean => deepActiveElement()?.matches(SECRET_SELECTOR) ?? false;

function pickStorage(getStore: () => Storage, prefixes: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  if (prefixes.length === 0) return out;
  try {
    // The property getter itself throws when storage is blocked (opaque origin, privacy mode).
    const store = getStore();
    for (const key of Object.keys(store)) {
      const value = store.getItem(key);
      if (value !== null && prefixes.some((p) => key.startsWith(p))) out[key] = value;
    }
  } catch {
    // Storage can be blocked; the recording then just carries none.
  }
  return out;
}

/**
 * A CSS selector path to an element: its id when it has one, else the chain of
 * `tag:nth-child(n)` up to the nearest ancestor with an id (or the document element).
 */
export function elementPath(element: Element): string {
  const parts: string[] = [];
  let node: Element | null = element;
  while (node && node !== document.documentElement) {
    if (node.id !== "") {
      parts.unshift(`#${CSS.escape(node.id)}`);
      break;
    }
    const parent: Element | null = node.parentElement;
    const index = parent ? [...parent.children].indexOf(node) + 1 : 1;
    parts.unshift(`${node.localName}:nth-child(${String(index)})`);
    node = parent;
  }
  return parts.join(" > ") || "html";
}

const targetElement = (target: EventTarget | null): Element | null => {
  if (target instanceof Element) return target;
  return target instanceof Node ? target.parentElement : null;
};

function snapshot(prefixes: readonly string[]): RecordedStorage {
  return { local: pickStorage(() => localStorage, prefixes),
    session: pickStorage(() => sessionStorage, prefixes), };
}

/** A recorder; nothing is attached to the page until `start()`. */
export function createRecorder(options: RecorderOptions = {}): Recorder {
  const ignoreSelector = options.ignoreSelector ?? "";
  const prefixes = options.storagePrefixes ?? [];
  let events: RecEvent[] = [];
  let t0 = 0;
  let header: Omit<Recording, "durationMs" | "events"> | undefined;
  let controller: AbortController | undefined;
  /** The key press that currently drives text input, if any. */
  let drivingKey: string | undefined;

  const now = (): number => Math.round((performance.now() - t0) * 10) / 10;
  /**
   * Whether an event is left out of the recording. The real target is the first of the
   * composed path: for an event from inside a shadow root `event.target` is only the host.
   * Key, text and composition events are also dropped while a secret field has the focus.
   */
  const isIgnored = (e: Event, isTextual = false): boolean => {
    const path = e.composedPath();
    const el = targetElement(path[0] ?? e.target);
    if (el === null) return false;
    if (options.ignore !== undefined && path.includes(options.ignore)) return true;
    if (el.matches(SECRET_SELECTOR) || (ignoreSelector !== "" && el.closest(ignoreSelector) !== null)) return true;
    return isTextual && isSecretFocused();
  };
  const push = (event: RecEvent): void => {
    events.push(event);
  };

  const onPointer = (type: PointerPhase) => (e: PointerEvent) => {
    if (isIgnored(e)) return;
    const el = targetElement(e.composedPath()[0] ?? e.target);
    const note = el ? options.annotate?.(el) : undefined;
    push({
      t: now(),
      type,
      x: e.clientX,
      y: e.clientY,
      button: e.button,
      buttons: e.buttons,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      isPrimary: e.isPrimary,
      pressure: e.pressure,
      width: e.width,
      height: e.height,
      ...(note !== undefined && { note }),
    });
  };

  const onWheel = (e: WheelEvent): void => {
    if (isIgnored(e)) return;
    const k = wheelUnit(e.deltaMode);
    push({ t: now(), type: "wheel", x: e.clientX, y: e.clientY, dx: e.deltaX * k, dy: e.deltaY * k });
  };

  const onScroll = (e: Event): void => {
    const el = e.target instanceof Element ? e.target : undefined;
    if (el && isIgnored(e)) return;
    push(
      el
        ? { t: now(), type: "scroll", target: elementPath(el), x: el.scrollLeft, y: el.scrollTop }
        : { t: now(), type: "scroll", target: "window", x: scrollX, y: scrollY },
    );
  };

  const onResize = (): void => {
    push({ t: now(), type: "resize", w: innerWidth, h: innerHeight });
  };

  const onVisualViewport = (): void => {
    const v = visualViewport;
    if (!v) return;
    push({
      t: now(),
      type: "viewport",
      w: v.width,
      h: v.height,
      scale: v.scale,
      left: v.offsetLeft,
      top: v.offsetTop,
    });
  };

  const onKey = (type: "keydown" | "keyup") => (e: KeyboardEvent) => {
    if (isIgnored(e, true)) return;
    const drives =
      !e.isComposing &&
      // keyCode is deprecated, but 229 is the only mark of a key an IME consumed.
      // eslint-disable-next-line sonarjs/deprecation, @typescript-eslint/no-deprecated, unicorn/prefer-keyboard-event-key
      e.keyCode !== IME_KEY_CODE &&
      !e.ctrlKey &&
      !e.metaKey &&
      (e.key.length === 1 || EDIT_KEYS.has(e.key));
    if (type === "keydown" && drives) drivingKey = e.key;
    else if (type === "keyup" && drivingKey === e.key) drivingKey = undefined;
    push({
      t: now(),
      type,
      key: e.key,
      code: e.code,
      // eslint-disable-next-line sonarjs/deprecation, @typescript-eslint/no-deprecated, unicorn/prefer-keyboard-event-key
      keyCode: e.keyCode,
      repeat: e.repeat,
      isComposing: e.isComposing,
    });
  };

  const onInput = (type: "beforeinput" | "input") => (e: Event) => {
    if (!(e instanceof InputEvent) || isIgnored(e, true)) return;
    const el = targetElement(e.composedPath()[0] ?? e.target);
    push({
      t: now(),
      type,
      inputType: e.inputType,
      data: e.data,
      isComposing: e.isComposing,
      viaKey: drivingKey !== undefined && !e.isComposing,
      target: el ? elementPath(el) : "",
    });
  };

  const onComposition = (type: "compositionstart" | "compositionupdate" | "compositionend") => (e: Event) => {
    if (e instanceof CompositionEvent && !isIgnored(e, true)) push({ t: now(), type, data: e.data });
  };

  function listen(signal: AbortSignal): void {
    const opts = { capture: true, passive: true, signal };
    for (const type of ["move", "down", "up", "cancel"] as const)
      addEventListener(`pointer${type}`, onPointer(type), opts);
    addEventListener("wheel", onWheel, opts);
    // Capture reaches scrolls of elements too, which do not bubble.
    addEventListener("scroll", onScroll, opts);
    // The window's size is what the replay sets, so the window's own event is the record.
    // eslint-disable-next-line unicorn/prefer-observer-apis
    addEventListener("resize", onResize, opts);
    visualViewport?.addEventListener("resize", onVisualViewport, { signal });
    visualViewport?.addEventListener("scroll", onVisualViewport, { signal });
    addEventListener("keydown", onKey("keydown"), opts);
    addEventListener("keyup", onKey("keyup"), opts);
    addEventListener("beforeinput", onInput("beforeinput"), opts);
    addEventListener("input", onInput("input"), opts);
    for (const type of ["compositionstart", "compositionupdate", "compositionend"] as const)
      addEventListener(type, onComposition(type), opts);
  }

  return {
    isRecording: () => header !== undefined,
    start() {
      controller?.abort();
      events = [];
      drivingKey = undefined;
      t0 = performance.now();
      header = {
        version: RECORDING_VERSION,
        url: location.pathname + location.search,
        startedAt: new Date().toISOString(),
        userAgent: navigator.userAgent,
        viewport: { w: innerWidth, h: innerHeight, dpr: globalThis.devicePixelRatio || 1 },
        hasTouch: navigator.maxTouchPoints > 0,
        scroll: { x: scrollX, y: scrollY },
        storage: snapshot(prefixes),
      };
      controller = new AbortController();
      listen(controller.signal);
    },
    stop() {
      controller?.abort();
      const h = header;
      header = undefined;
      if (!h) throw new Error("recorder: stop without start");
      return { ...h, durationMs: now(), events };
    },
  };
}

/**
 * Saves a recording: POSTed to `options.endpoint` when that takes it, else downloaded as a file.
 * Resolves to where it went.
 */
export async function saveRecording(rec: Recording, options: SaveOptions = {}): Promise<string> {
  const body = JSON.stringify(rec);
  if (options.endpoint !== undefined) {
    try {
      const res = await fetch(options.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      if (res.ok) {
        const answer = (await res.json()) as { path?: unknown };
        if (typeof answer.path === "string") return answer.path;
      }
    } catch {
      // Not a server that takes recordings: fall through to a download.
    }
  }
  const name = `${options.filenamePrefix ?? "recording"}-${rec.startedAt.replaceAll(/[:.]/g, "-")}.json`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([body], { type: "application/json" }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
  return `downloaded ${name}`;
}

export { RECORDING_VERSION } from "../format.js";
export type { Recording, RecEvent } from "../format.js";
