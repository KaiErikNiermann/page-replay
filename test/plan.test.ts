import { describe, expect, it } from "vitest";

import type { KeyRecEvent, RecEvent } from "../src/format.js";
import { createPlanner, inputAction } from "../src/replay/plan.js";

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
