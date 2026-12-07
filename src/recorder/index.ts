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
// is recorded: type=password, an autocomplete, name or id that says password or passwd, also
// inside open shadow roots and after a show-password toggle has changed the type. Key, text and
// composition events are dropped while one has the focus, and recorded without their values
// while the focus is in a custom element whose shadow root is closed.

import {
  RECORDING_VERSION,
  type PointerPhase,
  type PointerRecEvent,
  type RecEvent,
  type Recording,
  type RecordedStorage,
} from "../format.js";
import { watchPageErrors } from "../page-errors.js";
import { scrollbarWidth } from "../scrollbar.js";
import { pressTarget, type AnchorFn } from "./anchor.js";

export type { AnchorFn } from "./anchor.js";

export interface RecorderOptions {
  /** An element whose own input is not recorded (the recorder's controls). */
  readonly ignore?: Element;
  /** Input on elements matching this selector is not recorded, besides password fields (always). */
  readonly ignoreSelector?: string;
  /** Storage keys starting with one of these are kept in the recording; default none. */
  readonly storagePrefixes?: readonly string[];
  /** A label for a pointer event's target, stored as its `note` (a card id, a widget name). */
  readonly annotate?: (target: Element) => string | undefined;
  /**
   * Names the element a press landed on (`el.closest("[data-src]")?.getAttribute("data-src")`),
   * called with the pressed element and then its ancestors until one gets a name. A `down` or
   * `up` on a named element records `target`: the name, where in the element's box the press was
   * and the box's size, so a replay can aim at the same spot when the layout has moved. The
   * anchored element is the outermost ancestor that gets the same name.
   */
  readonly anchor?: AnchorFn;
  /**
   * Also record page errors while recording: uncaught errors, unhandled rejections and
   * `console.error` calls (wrapped only until `stop()`), and, with `errorSelector`, the text of
   * elements matching that CSS selector at the moment they are added to the page (an error
   * toast). Error text can hold what the page logs, so it is off unless `errors` is true or
   * `errorSelector` is given.
   */
  readonly errors?: boolean;
  readonly errorSelector?: string;
  /**
   * While the focus is on an element whose shadow root cannot be read (a custom element with a
   * closed root, which may hold a password field), key, text and composition events are
   * recorded without their values: that a key was pressed, not which. Default true.
   */
  readonly redactOpaqueFocus?: boolean;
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

/**
 * Password fields, by type, by what the autofill hint says they hold, or by a name or id that
 * says so. Always redacted, and remembered once seen (a show-password toggle changes the type).
 */
const SECRET_SELECTOR = [
  'input[type="password" i]',
  'input[autocomplete*="password" i]',
  'input[name*="password" i]',
  'input[id*="password" i]',
  'input[name*="passwd" i]',
  'input[id*="passwd" i]',
].join(", ");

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

/**
 * A focused custom element with no readable shadow root: its root is closed (or it has none),
 * and what has the focus inside cannot be told, so it may be a password field.
 */
const isOpaqueHost = (el: Element): boolean =>
  el.shadowRoot === null && el.localName.includes("-") && !(el as HTMLElement).isContentEditable;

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
  const redactOpaque = options.redactOpaqueFocus ?? true;
  let events: RecEvent[] = [];
  let t0 = 0;
  let header: Omit<Recording, "durationMs" | "events"> | undefined;
  let controller: AbortController | undefined;
  const watchErrors = options.errors === true || options.errorSelector !== undefined;
  /** The key press that currently drives text input, if any. */
  let drivingKey: string | undefined;

  const now = (): number => Math.round((performance.now() - t0) * 10) / 10;
  type Verdict = "keep" | "drop" | "redact";
  /** Every element seen as a password field, which stays one when its type changes. */
  const secrets = new WeakSet<Element>();
  const isSecret = (el: Element): boolean => {
    if (secrets.has(el)) return true;
    if (!el.matches(SECRET_SELECTOR)) return false;
    secrets.add(el);
    return true;
  };
  const typeWatcher = new MutationObserver((records) => {
    for (const r of records) {
      if (r.oldValue?.toLowerCase() === "password" && r.target instanceof Element) secrets.add(r.target);
    }
  });
  const watch = (root: Document | ShadowRoot): void => {
    typeWatcher.observe(root, { attributes: true, attributeFilter: ["type"], attributeOldValue: true, subtree: true });
    for (const el of root.querySelectorAll(SECRET_SELECTOR)) secrets.add(el);
    for (const el of root.querySelectorAll("*")) if (el.shadowRoot) watch(el.shadowRoot);
  };
  /** The focused element, looking into the shadow roots that can be read. */
  const deepActiveElement = (): Element | null => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  };

  /**
   * What to do with an event. The real target is the first of the composed path: for an event
   * from inside a shadow root `event.target` is only the host. Key, text and composition events
   * are dropped while a secret field has the focus, and redacted while the focus is somewhere
   * that cannot be inspected.
   */
  const classify = (e: Event, isTextual = false): Verdict => {
    const path = e.composedPath();
    const el = targetElement(path[0] ?? e.target);
    if (el === null) return "keep";
    if (options.ignore !== undefined && path.includes(options.ignore)) return "drop";
    if (isSecret(el) || (ignoreSelector !== "" && el.closest(ignoreSelector) !== null)) return "drop";
    if (!isTextual) return "keep";
    const focus = deepActiveElement();
    if (focus === null) return "keep";
    if (isSecret(focus)) return "drop";
    return redactOpaque && isOpaqueHost(focus) ? "redact" : "keep";
  };
  const isIgnored = (e: Event): boolean => classify(e) === "drop";
  const push = (event: RecEvent): void => {
    events.push(event);
  };

  /** The last recorded offset of each scrolled target; elements start at 0. */
  let offsets = new Map<string, { x: number; y: number }>();
  /** Records a scroll of `target` to (x, y) unless that is where it was last recorded. */
  const scrolled = (target: string, x: number, y: number): void => {
    const last = offsets.get(target) ?? { x: 0, y: 0 };
    if (last.x === x && last.y === y) return;
    offsets.set(target, { x, y });
    push({ t: now(), type: "scroll", target, x, y });
  };
  /**
   * Records the scroll offsets of the window and of `el`'s ancestors where they moved since
   * their last scroll event. Browsers fire scroll events at the next frame, so a press, a key or
   * the end of the recording can arrive between a scroll and its event; without this the
   * recording would place it at the old offset. The replayer sets these offsets again before it
   * plays the input, and once more at the end.
   */
  const catchUpScroll = (el: Element | null): void => {
    for (let node = el?.parentElement; node && node !== document.documentElement; node = node.parentElement) {
      if (node.scrollLeft !== 0 || node.scrollTop !== 0 || offsets.has(elementPath(node)))
        scrolled(elementPath(node), node.scrollLeft, node.scrollTop);
    }
    scrolled("window", scrollX, scrollY);
  };

  /** The last recorded press of a mouse or pen, the template for a native drag's moves. */
  let lastPress: PointerRecEvent | undefined;
  /** Where in `events` the last mouse or pen press is, for its `mousedown` to add the click count. */
  let pressIndex = -1;
  /** The native drag in progress: its press and the last position recorded for it. */
  let nativeDrag: { press: PointerRecEvent; x: number; y: number } | undefined;

  const onPointer = (type: PointerPhase) => (e: PointerEvent) => {
    if (isIgnored(e)) return;
    const el = targetElement(e.composedPath()[0] ?? e.target);
    if (type === "down" || type === "up") catchUpScroll(el);
    const note = el ? options.annotate?.(el) : undefined;
    const target =
      el && options.anchor && (type === "down" || type === "up")
        ? pressTarget(el, options.anchor, e.clientX, e.clientY)
        : undefined;
    const event: PointerRecEvent = {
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
      ...(target !== undefined && { target }),
    };
    push(event);
    if (type !== "down") return;
    lastPress = e.pointerType === "touch" ? undefined : event;
    pressIndex = lastPress ? events.length - 1 : -1;
  };

  /*
   * The browser counts a double click from its own settings (the OS double-click time and
   * distance), which a replay cannot read: mousedown's `detail` says what it counted, so the press
   * keeps it. The mousedown follows its pointerdown, and does not come at all when the page
   * cancelled the pointerdown.
   */
  const onMouseDown = (e: MouseEvent): void => {
    const i = pressIndex;
    pressIndex = -1;
    const press = events[i];
    if (press?.type !== "down" || e.detail < 1) return;
    events[i] = { ...press, clicks: e.detail };
  };

  /*
   * A press that turns into a native drag (of selected text, a link, an image) ends its pointer
   * events with pointercancel: the moves that follow arrive only as dragover and the release only
   * as dragend (Chromium 159 and Firefox 159). They are recorded as the pointer's moves and its
   * release, so a replay's mouse moves and release drive the same drag. Firefox reports dragend
   * at a wrong position, so the release is placed at the last dragover.
   */
  const pointerAt = (press: PointerRecEvent, type: "move" | "up", x: number, y: number): PointerRecEvent => ({
    t: now(),
    type,
    x,
    y,
    button: type === "move" ? -1 : press.button,
    buttons: type === "move" ? press.buttons : 0,
    pointerId: press.pointerId,
    pointerType: press.pointerType,
    isPrimary: press.isPrimary,
    pressure: type === "move" ? press.pressure : 0,
    width: press.width,
    height: press.height,
  });
  const onDragStart = (e: DragEvent): void => {
    if (lastPress === undefined || isIgnored(e)) return;
    nativeDrag = { press: lastPress, x: lastPress.x, y: lastPress.y };
  };
  const onDragOver = (e: DragEvent): void => {
    if (!nativeDrag || (e.clientX === nativeDrag.x && e.clientY === nativeDrag.y)) return;
    nativeDrag.x = e.clientX;
    nativeDrag.y = e.clientY;
    push(pointerAt(nativeDrag.press, "move", e.clientX, e.clientY));
  };
  const onDragEnd = (): void => {
    if (!nativeDrag) return;
    push(pointerAt(nativeDrag.press, "up", nativeDrag.x, nativeDrag.y));
    nativeDrag = undefined;
  };

  const onWheel = (e: WheelEvent): void => {
    // No catchUpScroll here: Chromium has often scrolled by this wheel already when the event
    // arrives, and that scroll is the wheel's own.
    if (isIgnored(e)) return;
    const k = wheelUnit(e.deltaMode);
    push({ t: now(), type: "wheel", x: e.clientX, y: e.clientY, dx: e.deltaX * k, dy: e.deltaY * k });
  };

  const onScroll = (e: Event): void => {
    const el = e.target instanceof Element ? e.target : undefined;
    if (el && isIgnored(e)) return;
    if (el) scrolled(elementPath(el), el.scrollLeft, el.scrollTop);
    else scrolled("window", scrollX, scrollY);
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
    const verdict = classify(e, true);
    if (verdict === "drop") return;
    if (type === "keydown") catchUpScroll(deepActiveElement());
    if (verdict === "redact") {
      push({ t: now(), type, key: "Unidentified", code: "", keyCode: 0, repeat: false, isComposing: false });
      return;
    }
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
    if (!(e instanceof InputEvent)) return;
    const verdict = classify(e, true);
    if (verdict === "drop") return;
    if (verdict === "redact") {
      const isComposing = e.isComposing;
      push({ t: now(), type, inputType: e.inputType, data: null, isComposing, viaKey: false, target: "" });
      return;
    }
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
    if (!(e instanceof CompositionEvent)) return;
    const verdict = classify(e, true);
    if (verdict !== "drop") push({ t: now(), type, data: verdict === "redact" ? "" : e.data });
  };

  /** Records page errors until `signal` aborts, when asked to by the options. */
  function watchErrorsUntil(signal: AbortSignal): void {
    if (!watchErrors) return;
    const stopWatch = watchPageErrors({
      ...(options.errorSelector !== undefined && { selector: options.errorSelector }),
      report: (source, message) => {
        push({ t: now(), type: "error", source, message });
      },
    });
    signal.addEventListener("abort", stopWatch);
  }

  function listen(signal: AbortSignal): void {
    const opts = { capture: true, passive: true, signal };
    watch(document);
    signal.addEventListener("abort", () => {
      typeWatcher.disconnect();
    });
    // First sight of a field in a shadow root: watch its root for type changes too.
    addEventListener(
      "focusin",
      (e) => {
        const el = targetElement(e.composedPath()[0] ?? e.target);
        const root = el?.getRootNode();
        if (el && isSecret(el) && root instanceof ShadowRoot) watch(root);
      },
      opts,
    );
    for (const type of ["move", "down", "up", "cancel"] as const)
      addEventListener(`pointer${type}`, onPointer(type), opts);
    addEventListener("mousedown", onMouseDown, opts);
    addEventListener("dragstart", onDragStart, opts);
    addEventListener("dragover", onDragOver, opts);
    addEventListener("dragend", onDragEnd, opts);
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
      lastPress = undefined;
      pressIndex = -1;
      nativeDrag = undefined;
      offsets = new Map([["window", { x: scrollX, y: scrollY }]]);
      t0 = performance.now();
      header = {
        version: RECORDING_VERSION,
        url: location.pathname + location.search,
        startedAt: new Date().toISOString(),
        userAgent: navigator.userAgent,
        viewport: { w: innerWidth, h: innerHeight, dpr: globalThis.devicePixelRatio || 1 },
        hasTouch: navigator.maxTouchPoints > 0,
        scroll: { x: scrollX, y: scrollY },
        scrollbar: scrollbarWidth(),
        storage: snapshot(prefixes),
      };
      controller = new AbortController();
      listen(controller.signal);
      watchErrorsUntil(controller.signal);
    },
    stop() {
      const h = header;
      if (!h) throw new Error("recorder: stop without start");
      // A scroll whose event has not fired yet ends the recording where it went: the replayer
      // puts the page back at the recorded offsets once it has played every event.
      catchUpScroll(deepActiveElement());
      controller?.abort();
      header = undefined;
      // Some engines report no touch points even when touch input arrives (Firefox under test).
      const hasTouch = h.hasTouch || events.some((e) => "pointerType" in e && e.pointerType === "touch");
      return { ...h, hasTouch, durationMs: now(), events };
    },
  };
}

/**
 * Saves a recording: POSTed to `options.endpoint` when that takes it, else downloaded as a file.
 * Resolves to where it went.
 */
/** How long a save to a recordings endpoint may take before it falls back to a download, ms. */
const SAVE_TIMEOUT_MS = 10_000;

export async function saveRecording(rec: Recording, options: SaveOptions = {}): Promise<string> {
  const body = JSON.stringify(rec);
  if (options.endpoint !== undefined) {
    try {
      // Bounded: a server that never answers would otherwise hold the save, and its download fallback, forever.
      const res = await fetch(options.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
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
