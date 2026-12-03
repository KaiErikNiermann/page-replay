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

export interface Planner {
  /** Decides one event; call in recorded order. */
  decide(e: RecEvent): Decision;
}

/**
 * @param scrollAfterInputMs A scroll this soon after a wheel or key event is its smooth-scroll
 * consequence, played by the browser when the wheel or key is, and not set again.
 */
export function createPlanner(scrollAfterInputMs: number): Planner {
  let lastDriverT = -Infinity;
  return {
    decide(e) {
      switch (e.type) {
        case "wheel":
        case "keydown": {
          lastDriverT = e.t;
          return e.type === "keydown" && UNPLAYABLE_KEYS.has(e.key) ? skip("unreplayable-key") : APPLY;
        }
        case "keyup": {
          return UNPLAYABLE_KEYS.has(e.key) ? skip("unreplayable-key") : APPLY;
        }
        case "scroll": {
          return e.t - lastDriverT <= scrollAfterInputMs ? skip("derived-scroll") : APPLY;
        }
        case "viewport": {
          return skip("viewport-not-replayable");
        }
        case "cancel": {
          return skip("pointercancel");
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
