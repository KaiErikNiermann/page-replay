// The recording format: what the recorder (browser) writes and the replayer (Node) reads. Pure
// types, one version constant and a validator; no DOM and no Node imports, so a host page can
// bundle it.

/** Format version of a recording; bump it whenever the shape changes. */
export const RECORDING_VERSION = 1;

interface Timed {
  /** Milliseconds since the recording started. */
  readonly t: number;
}

export type PointerPhase = "move" | "down" | "up" | "cancel";

export interface PointerRecEvent extends Timed {
  readonly type: PointerPhase;
  readonly x: number;
  readonly y: number;
  readonly button: number;
  readonly buttons: number;
  readonly pointerId: number;
  /** "mouse", "pen" or "touch". */
  readonly pointerType: string;
  readonly isPrimary: boolean;
  readonly pressure: number;
  /** Contact size in CSS px (touch and pen; 1 for a mouse). */
  readonly width: number;
  readonly height: number;
  /** The host's own annotation of the target, from the recorder's `annotate` option. */
  readonly note?: string;
}

export interface WheelRecEvent extends Timed {
  readonly type: "wheel";
  readonly x: number;
  readonly y: number;
  /** Pixels (lines and pages are converted when recording). */
  readonly dx: number;
  readonly dy: number;
}

export interface ScrollRecEvent extends Timed {
  readonly type: "scroll";
  /** "window", or a CSS selector path of the scrolled element. */
  readonly target: string;
  readonly x: number;
  readonly y: number;
}

export interface ResizeRecEvent extends Timed {
  readonly type: "resize";
  readonly w: number;
  readonly h: number;
}

/** The visual viewport (pinch zoom, the on-screen keyboard); recorded, not replayable. */
export interface ViewportRecEvent extends Timed {
  readonly type: "viewport";
  readonly w: number;
  readonly h: number;
  readonly scale: number;
  readonly left: number;
  readonly top: number;
}

export interface KeyRecEvent extends Timed {
  readonly type: "keydown" | "keyup";
  readonly key: string;
  readonly code: string;
  /** The legacy key code; 229 marks a key an IME consumed. */
  readonly keyCode: number;
  readonly repeat: boolean;
  readonly isComposing: boolean;
}

export interface InputRecEvent extends Timed {
  readonly type: "beforeinput" | "input";
  readonly inputType: string;
  readonly data: string | null;
  readonly isComposing: boolean;
  /** A real key press is behind it, so replaying that key press produces it again. */
  readonly viaKey: boolean;
  /** CSS selector path of the editing host. */
  readonly target: string;
}

export interface CompositionRecEvent extends Timed {
  readonly type: "compositionstart" | "compositionupdate" | "compositionend";
  readonly data: string;
}

export type RecEvent =
  | PointerRecEvent
  | WheelRecEvent
  | ScrollRecEvent
  | ResizeRecEvent
  | ViewportRecEvent
  | KeyRecEvent
  | InputRecEvent
  | CompositionRecEvent;

export type RecEventType = RecEvent["type"];

export interface RecordedStorage {
  readonly local: Readonly<Record<string, string>>;
  readonly session: Readonly<Record<string, string>>;
}

export interface Recording {
  readonly version: number;
  /** Path and query the page was loaded with. */
  readonly url: string;
  readonly startedAt: string;
  readonly userAgent: string;
  readonly viewport: { readonly w: number; readonly h: number; readonly dpr: number };
  /** Whether the device has a touch screen (`navigator.maxTouchPoints > 0`). */
  readonly hasTouch: boolean;
  readonly scroll: { readonly x: number; readonly y: number };
  /** The storage entries the recorder was asked to keep, restored before the replay. */
  readonly storage: RecordedStorage;
  readonly durationMs: number;
  readonly events: readonly RecEvent[];
}

type Kind = "number" | "string" | "boolean" | "string|null";

const POINTER_FIELDS = {
  x: "number",
  y: "number",
  button: "number",
  buttons: "number",
  pointerId: "number",
  pointerType: "string",
  isPrimary: "boolean",
  pressure: "number",
  width: "number",
  height: "number",
} as const;

const KEY_FIELDS = {
  key: "string",
  code: "string",
  keyCode: "number",
  repeat: "boolean",
  isComposing: "boolean",
} as const;

const INPUT_FIELDS = {
  inputType: "string",
  data: "string|null",
  isComposing: "boolean",
  viaKey: "boolean",
  target: "string",
} as const;

/** Required fields (beyond `t`) of every event type, with their kinds. */
const EVENT_FIELDS: Readonly<Record<RecEventType, Readonly<Record<string, Kind>>>> = {
  move: POINTER_FIELDS,
  down: POINTER_FIELDS,
  up: POINTER_FIELDS,
  cancel: POINTER_FIELDS,
  wheel: { x: "number", y: "number", dx: "number", dy: "number" },
  scroll: { target: "string", x: "number", y: "number" },
  resize: { w: "number", h: "number" },
  viewport: { w: "number", h: "number", scale: "number", left: "number", top: "number" },
  keydown: KEY_FIELDS,
  keyup: KEY_FIELDS,
  beforeinput: INPUT_FIELDS,
  input: INPUT_FIELDS,
  compositionstart: { data: "string" },
  compositionupdate: { data: "string" },
  compositionend: { data: "string" },
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

const isEventType = (v: unknown): v is RecEventType =>
  typeof v === "string" && Object.hasOwn(EVENT_FIELDS, v);

function isKind(value: unknown, kind: Kind): boolean {
  return kind === "string|null" ? value === null || typeof value === "string" : typeof value === kind;
}

function checkFields(
  where: string,
  obj: Record<string, unknown>,
  fields: Readonly<Record<string, Kind>>,
): void {
  for (const [name, kind] of Object.entries(fields)) {
    if (!isKind(obj[name], kind)) throw new Error(`${where}: "${name}" must be ${kind}`);
  }
}

function checkEvent(e: unknown, i: number, previousT: number): number {
  const where = `events[${String(i)}]`;
  if (!isRecord(e)) throw new TypeError(`${where}: not an object`);
  if (!isEventType(e["type"])) throw new Error(`${where}: unknown type ${String(e["type"])}`);
  const t = e["t"];
  if (typeof t !== "number" || !Number.isFinite(t)) throw new TypeError(`${where}: "t" must be a number`);
  if (t < previousT) throw new Error(`${where}: time goes backwards (${String(t)} < ${String(previousT)})`);
  checkFields(where, e, EVENT_FIELDS[e["type"]]);
  return t;
}

const HEADER_FIELDS: Readonly<Record<string, Kind>> = {
  url: "string",
  startedAt: "string",
  userAgent: "string",
  hasTouch: "boolean",
  durationMs: "number",
};

/**
 * Checks that parsed JSON is a recording of this version and returns it typed. Throws an error
 * naming the first field that is wrong, so a file from another version or tool fails loudly.
 */
export function parseRecording(json: unknown): Recording {
  if (!isRecord(json)) throw new TypeError("recording: not an object");
  if (json["version"] !== RECORDING_VERSION)
    throw new Error(
      `recording: version ${String(json["version"])} is not ${String(RECORDING_VERSION)}`,
    );
  checkFields("recording", json, HEADER_FIELDS);
  const { viewport, scroll, storage, events } = json;
  if (!isRecord(viewport)) throw new TypeError("recording: viewport missing");
  checkFields("viewport", viewport, { w: "number", h: "number", dpr: "number" });
  if (!isRecord(scroll)) throw new TypeError("recording: scroll missing");
  checkFields("scroll", scroll, { x: "number", y: "number" });
  if (!isRecord(storage) || !isRecord(storage["local"]) || !isRecord(storage["session"]))
    throw new TypeError("recording: storage.local and storage.session are required");
  if (!Array.isArray(events)) throw new TypeError("recording: events must be an array");
  let previousT = 0;
  for (const [i, e] of (events as unknown[]).entries()) previousT = checkEvent(e, i, previousT);
  return json as unknown as Recording;
}

/** Whether an event is a pointer event (`move`, `down`, `up` or `cancel`). */
export const isPointerEvent = (e: RecEvent): e is PointerRecEvent =>
  e.type === "move" || e.type === "down" || e.type === "up" || e.type === "cancel";
