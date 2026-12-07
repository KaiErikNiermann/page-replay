// Which recorded events the replayer plays itself and which it leaves to the browser. Replaying
// must never double an effect: a key press played through the keyboard produces its own text
// input, so the recorded `beforeinput` behind it is not played again, while text that arrived
// with no key press (an on-screen keyboard, an IME commit) is inserted as text.

import type { RecEvent } from "../format.js";

export type SkipReason =
  | "viewport-not-replayable"
  | "derived-scroll"
  | "key-driven-input"
  | "composing-input"
  | "input-observation"
  | "composition-observation"
  | "error-observation"
  | "unreplayable-key"
  | "unsupported-input-type"
  | "empty-text"
  | "pointercancel";

export type Decision = { readonly kind: "apply" } | { readonly kind: "skip"; readonly reason: SkipReason };

const APPLY: Decision = { kind: "apply" };
const skip = (reason: SkipReason): Decision => ({ kind: "skip", reason });

/** Keys the browser reports for input it handled itself; no keyboard key matches them. */
const UNPLAYABLE_KEYS = new Set(["Unidentified", "Process", "Dead", "Compose"]);

/** The key press that makes an `inputType` that carries no text, as Playwright names keys. */
const EDIT_KEY_FOR_INPUT_TYPE: Readonly<Record<string, string>> = {
  insertParagraph: "Enter",
  insertLineBreak: "Shift+Enter",
  deleteContentBackward: "Backspace",
  deleteContentForward: "Delete",
  deleteWordBackward: "Control+Backspace",
  deleteWordForward: "Control+Delete",
  historyUndo: "Control+z",
  historyRedo: "Control+Shift+z",
};

/** Input types whose `data` is the text to insert. */
const TEXT_INPUT_TYPES = new Set(["insertText", "insertReplacementText"]);

export type InputAction =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "press"; readonly key: string }
  | { readonly kind: "none"; readonly reason: SkipReason };

/** What replays a `beforeinput` that no key press drove. */
export function inputAction(inputType: string, data: string | null): InputAction {
  if (TEXT_INPUT_TYPES.has(inputType)) {
    return data === null || data === "" ? { kind: "none", reason: "empty-text" } : { kind: "text", text: data };
  }
  const key = EDIT_KEY_FOR_INPUT_TYPE[inputType];
  return key === undefined ? { kind: "none", reason: "unsupported-input-type" } : { kind: "press", key };
}

export interface Offset {
  readonly x: number;
  readonly y: number;
}

export interface Planner {
  /** Decides one event; call in recorded order. */
  decide(e: RecEvent): Decision;
  /** The last recorded scroll offset of each target seen so far (`window` or a selector path). */
  offsets(): ReadonlyMap<string, Offset>;
}

/** The sign of a scroll along each axis: -1, 0 or 1. */
type Direction = Offset;

/** Keys that scroll the page or a scroll container, and which way, as `KeyboardEvent.key`. */
const SCROLL_KEYS: Readonly<Record<string, Direction>> = {
  " ": { x: 0, y: 1 },
  PageDown: { x: 0, y: 1 },
  PageUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
  ArrowUp: { x: 0, y: -1 },
  End: { x: 0, y: 1 },
  Home: { x: 0, y: -1 },
  ArrowRight: { x: 1, y: 0 },
  ArrowLeft: { x: -1, y: 0 },
};

/** Whether a step of sign `step` along an axis goes the way `expected` says. */
const agrees = (step: number, expected: number): boolean => step === 0 || step === expected;

/**
 * @param scrollAfterInputMs A scroll this soon after a wheel or a scrolling key is its
 * smooth-scroll consequence, played by the browser when the wheel or key is, and not set again;
 * but only when it goes the way one of those inputs scrolls, and on the target it scrolls. A wheel
 * or key scrolls one target, taken to be the first that moves its way after it. A scroll the other
 * way, along the other axis or of another target has another cause (page code, a link to an
 * anchor, the scrollbar, a drag's autoscroll) and is set.
 * @param start The window's scroll offset when the recording started.
 */
export function createPlanner(scrollAfterInputMs: number, start?: Offset): Planner {
  /** Wheels and scrolling keys still within `scrollAfterInputMs`, oldest first. */
  let drivers: { readonly t: number; readonly direction: Direction; target?: string }[] = [];
  let shift = false;
  /** The last recorded offset of each scrolled target; elements start at 0. */
  const offsets = new Map<string, Offset>([["window", start ?? { x: 0, y: 0 }]]);
  const drive = (t: number, direction: Direction): void => {
    drivers.push({ t, direction });
  };
  /** A smooth scroll of any input in the window: inputs pressed together scroll together. */
  const isDerived = (e: Extract<RecEvent, { type: "scroll" }>): boolean => {
    const from = offsets.get(e.target) ?? { x: 0, y: 0 };
    offsets.set(e.target, { x: e.x, y: e.y });
    drivers = drivers.filter((d) => e.t - d.t <= scrollAfterInputMs);
    const step = { x: Math.sign(e.x - from.x), y: Math.sign(e.y - from.y) };
    const ours = drivers.filter(
      (d) => (d.target ?? e.target) === e.target && agrees(step.x, d.direction.x) && agrees(step.y, d.direction.y),
    );
    for (const d of ours) d.target = e.target;
    return ours.length > 0;
  };
  const onKey = (e: Extract<RecEvent, { type: "keydown" | "keyup" }>): Decision => {
    if (e.key === "Shift") shift = e.type === "keydown";
    const direction = e.type === "keydown" ? SCROLL_KEYS[e.key] : undefined;
    // Shift+Space scrolls up.
    if (direction) drive(e.t, shift && e.key === " " ? { x: 0, y: -1 } : direction);
    return UNPLAYABLE_KEYS.has(e.key) ? skip("unreplayable-key") : APPLY;
  };
  return {
    offsets: () => offsets,
    decide(e) {
      switch (e.type) {
        case "wheel": {
          drive(e.t, { x: Math.sign(e.dx), y: Math.sign(e.dy) });
          return APPLY;
        }
        case "keydown":
        case "keyup": {
          return onKey(e);
        }
        case "scroll": {
          return isDerived(e) ? skip("derived-scroll") : APPLY;
        }
        case "viewport": {
          return skip("viewport-not-replayable");
        }
        case "cancel": {
          // A mouse or pen cancelled with a button held (a press that became a native drag, in
          // Firefox) was cancelled where it then was: played as a move there. A touch cancel, or
          // one with no buttons (Chromium reports a drag's at 0,0), has nothing to play.
          return e.pointerType === "touch" || e.buttons === 0 ? skip("pointercancel") : APPLY;
        }
        case "beforeinput": {
          if (e.isComposing) return skip("composing-input");
          return e.viaKey ? skip("key-driven-input") : APPLY;
        }
        case "input": {
          return skip("input-observation");
        }
        case "error": {
          return skip("error-observation");
        }
        case "compositionstart":
        case "compositionupdate": {
          return skip("composition-observation");
        }
        default: {
          return APPLY;
        }
      }
    },
  };
}
