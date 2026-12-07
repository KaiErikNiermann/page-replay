import { describe, expect, it } from "vitest";

import type { KeyRecEvent, RecEvent } from "../src/format.js";
import { createPlanner, inputAction } from "../src/replay/plan.js";
import { pointer } from "./helpers.js";

const key = (type: "keydown" | "keyup", t: number, k: string): KeyRecEvent => ({
  t,
  type,
  key: k,
  code: "",
  keyCode: 0,
  repeat: false,
  isComposing: false,
});
const beforeinput = (t: number, extra: { viaKey?: boolean; isComposing?: boolean } = {}): RecEvent => ({
  t,
  type: "beforeinput",
  inputType: "insertText",
  data: "x",
  isComposing: extra.isComposing ?? false,
  viaKey: extra.viaKey ?? false,
  target: "#e",
});
const reason = (d: ReturnType<ReturnType<typeof createPlanner>["decide"]>): string =>
  d.kind === "skip" ? d.reason : "apply";

describe("planner", () => {
  it("leaves key-driven text to the key press that replays it", () => {
    const p = createPlanner(600);
    expect(reason(p.decide(beforeinput(1, { viaKey: true })))).toBe("key-driven-input");
  });

  it("plays text that no key press drove", () => {
    expect(reason(createPlanner(600).decide(beforeinput(1)))).toBe("apply");
  });

  it("skips composing input, whose commit is the compositionend", () => {
    const p = createPlanner(600);
    expect(reason(p.decide(beforeinput(1, { isComposing: true })))).toBe("composing-input");
    expect(reason(p.decide({ t: 2, type: "compositionend", data: "に" }))).toBe("apply");
    expect(reason(p.decide({ t: 2, type: "compositionupdate", data: "に" }))).toBe("composition-observation");
  });

  it("never plays the post-hoc input event", () => {
    const e: RecEvent = {
      t: 1,
      type: "input",
      inputType: "insertText",
      data: "x",
      isComposing: false,
      viaKey: false,
      target: "#e",
    };
    expect(reason(createPlanner(600).decide(e))).toBe("input-observation");
  });

  it("skips keys an IME consumed", () => {
    const p = createPlanner(600);
    expect(reason(p.decide(key("keydown", 1, "Unidentified")))).toBe("unreplayable-key");
    expect(reason(p.decide(key("keyup", 2, "Process")))).toBe("unreplayable-key");
    expect(reason(p.decide(key("keydown", 3, "a")))).toBe("apply");
  });

  it("leaves a scroll shortly after a wheel to the browser, but plays a lone one", () => {
    const p = createPlanner(600);
    expect(reason(p.decide({ t: 0, type: "scroll", target: "window", x: 0, y: 5 }))).toBe("apply");
    p.decide({ t: 100, type: "wheel", x: 0, y: 0, dx: 0, dy: 100 });
    expect(reason(p.decide({ t: 300, type: "scroll", target: "window", x: 0, y: 100 }))).toBe("derived-scroll");
    expect(reason(p.decide({ t: 900, type: "scroll", target: "window", x: 0, y: 400 }))).toBe("apply");
  });

  it("plays a scroll that turns back against the smooth scroll a key started", () => {
    const p = createPlanner(600, { x: 0, y: 0 });
    p.decide(key("keydown", 1, " "));
    for (const [t, y] of [[20, 22], [80, 243], [150, 525]] as const)
      expect(reason(p.decide({ t, type: "scroll", target: "window", x: 0, y }))).toBe("derived-scroll");
    // Page code (or scrollIntoView) jumps back to the top while the window is still open.
    expect(reason(p.decide({ t: 178, type: "scroll", target: "window", x: 0, y: 0 }))).toBe("apply");
    // The key scrolls the window only, so another target's scroll has another cause.
    expect(reason(p.decide({ t: 200, type: "scroll", target: "#box", x: 0, y: 40 }))).toBe("apply");
  });

  it("ties a wheel to the first target it scrolls", () => {
    // Found by the Bombadil explorer: a wheel scrolled the window, and a drag's autoscroll of
    // #outer in the same window was left to a browser that would not repeat it.
    const p = createPlanner(600);
    p.decide({ t: 0, type: "wheel", x: 0, y: 0, dx: 0, dy: 100 });
    expect(reason(p.decide({ t: 1, type: "scroll", target: "window", x: 0, y: 100 }))).toBe("derived-scroll");
    expect(reason(p.decide({ t: 100, type: "scroll", target: "#outer", x: 0, y: 30 }))).toBe("apply");
    // A second wheel may scroll another target.
    p.decide({ t: 200, type: "wheel", x: 0, y: 0, dx: 0, dy: 100 });
    expect(reason(p.decide({ t: 201, type: "scroll", target: "#outer", x: 0, y: 130 }))).toBe("derived-scroll");
  });

  it("only counts keys that scroll, each in its own direction", () => {
    const p = createPlanner(600);
    p.decide(key("keydown", 1, " "));
    expect(reason(p.decide({ t: 150, type: "scroll", target: "window", x: 0, y: 525 }))).toBe("derived-scroll");
    // Enter scrolls nothing, so it does not make the jump back look like its smooth scroll.
    p.decide(key("keydown", 154, "Enter"));
    expect(reason(p.decide({ t: 220, type: "scroll", target: "window", x: 0, y: 0 }))).toBe("apply");
    p.decide(key("keydown", 300, "Shift"));
    p.decide(key("keydown", 301, " "));
    expect(reason(p.decide({ t: 350, type: "scroll", target: "window", x: 0, y: 0 }))).toBe("derived-scroll");
    expect(reason(p.decide({ t: 360, type: "scroll", target: "window", x: 40, y: 0 }))).toBe("apply");
  });

  it("measures the first step from where the recording started", () => {
    const p = createPlanner(600, { x: 0, y: 500 });
    p.decide({ t: 0, type: "wheel", x: 0, y: 0, dx: 0, dy: -100 });
    expect(reason(p.decide({ t: 50, type: "scroll", target: "window", x: 0, y: 450 }))).toBe("derived-scroll");
    expect(reason(p.decide({ t: 90, type: "scroll", target: "window", x: 0, y: 400 }))).toBe("derived-scroll");
    expect(reason(p.decide({ t: 120, type: "scroll", target: "window", x: 0, y: 900 }))).toBe("apply");
  });

  it("plays a mouse cancelled with a button held as a move, and skips other cancels", () => {
    const p = createPlanner(600);
    // Firefox: a press that became a native drag, cancelled where the pointer then was.
    expect(reason(p.decide(pointer("cancel", 1, { button: -1, buttons: 1, y: 362 })))).toBe("apply");
    // Chromium reports the same cancel at (0, 0) with no buttons.
    expect(reason(p.decide(pointer("cancel", 2, { x: 0, y: 0, buttons: 0 })))).toBe("pointercancel");
    expect(reason(p.decide(pointer("cancel", 3, { pointerType: "touch", buttons: 1 })))).toBe("pointercancel");
  });

  it("does not replay the visual viewport", () => {
    const e: RecEvent = { t: 1, type: "viewport", w: 1, h: 1, scale: 1, left: 0, top: 0 };
    expect(reason(createPlanner(600).decide(e))).toBe("viewport-not-replayable");
  });
});

describe("inputAction", () => {
  it("inserts text", () => {
    expect(inputAction("insertText", "é")).toEqual({ kind: "text", text: "é" });
  });
  it("presses the key an edit without text stands for", () => {
    expect(inputAction("deleteContentBackward", null)).toEqual({ kind: "press", key: "Backspace" });
    expect(inputAction("insertParagraph", null)).toEqual({ kind: "press", key: "Enter" });
  });
  it("says why it cannot play the rest", () => {
    expect(inputAction("insertText", null)).toEqual({ kind: "none", reason: "empty-text" });
    expect(inputAction("formatBold", null)).toEqual({ kind: "none", reason: "unsupported-input-type" });
  });
});
