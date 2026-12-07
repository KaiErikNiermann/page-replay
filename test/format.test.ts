import { describe, expect, it } from "vitest";

import { RECORDING_VERSION, isPointerEvent, parseRecording } from "../src/format.js";
import { pointer, recordingOf } from "./helpers.js";

const roundTrip = (value: unknown): unknown => structuredClone(value);

describe("parseRecording", () => {
  it("accepts every event type the recorder writes", () => {
    const rec = recordingOf([
      pointer("down", 1),
      pointer("move", 2),
      pointer("up", 3),
      pointer("cancel", 4),
      { t: 5, type: "wheel", x: 1, y: 2, dx: 0, dy: 100 },
      { t: 6, type: "scroll", target: "window", x: 0, y: 40 },
      { t: 7, type: "resize", w: 500, h: 400 },
      { t: 8, type: "viewport", w: 500, h: 300, scale: 1, left: 0, top: 0 },
      { t: 9, type: "keydown", key: "a", code: "KeyA", keyCode: 65, repeat: false, isComposing: false },
      { t: 10, type: "keyup", key: "a", code: "KeyA", keyCode: 65, repeat: false, isComposing: false },
      { t: 11, type: "beforeinput", inputType: "insertText", data: "a", isComposing: false, viaKey: true, target: "#e" },
      { t: 12, type: "input", inputType: "deleteContentBackward", data: null, isComposing: false, viaKey: false, target: "#e" },
      { t: 13, type: "compositionstart", data: "" },
      { t: 14, type: "compositionupdate", data: "に" },
      { t: 15, type: "compositionend", data: "に" },
    ]);
    expect(parseRecording(roundTrip(rec))).toEqual(rec);
  });

  it("accepts a version 1 recording written before press targets and error events", () => {
    // The shape the recorder wrote at the first release: no `target`, no `error` events.
    const press = { button: 0, buttons: 1, pointerId: 1, pointerType: "mouse", isPrimary: true, pressure: 0.5, width: 1, height: 1 };
    const old: unknown = {
      version: 1,
      url: "/index.html?x=1",
      startedAt: "2026-12-01T00:00:00.000Z",
      userAgent: "Mozilla/5.0",
      viewport: { w: 800, h: 600, dpr: 2 },
      hasTouch: false,
      scroll: { x: 0, y: 0 },
      storage: { local: {}, session: {} },
      durationMs: 40,
      events: [
        { t: 10, type: "down", x: 10, y: 20, note: "card", ...press },
        { t: 20, type: "up", x: 10, y: 20, ...press, buttons: 0 },
        { t: 30, type: "scroll", target: "window", x: 0, y: 40 },
      ],
    };
    expect(parseRecording(old)).toEqual(old);
  });

  it("accepts a press target and error events, and names the target field that is wrong", () => {
    const target = { anchor: "card-a", dx: 3, dy: 4, w: 100, h: 50 };
    const rec = recordingOf([
      pointer("down", 1, { target }),
      pointer("up", 2, { target }),
      { t: 3, type: "error", source: "console", message: "boom" },
    ]);
    expect(parseRecording(roundTrip(rec))).toEqual(rec);
    const bad = recordingOf([pointer("down", 1, { target: { ...target, dx: "3" } as never })]);
    expect(() => parseRecording(bad)).toThrow(/events\[0\]\.target: "dx" must be number/);
    const notObject = recordingOf([pointer("down", 1, { target: 5 as never })]);
    expect(() => parseRecording(notObject)).toThrow(/"target" must be an object/);
    expect(() => parseRecording(recordingOf([{ t: 1, type: "error", source: 1, message: "x" } as never]))).toThrow(
      /"source" must be string/,
    );
  });

  it("accepts a press's click count and rejects one that is not a whole number from 1", () => {
    const rec = recordingOf([pointer("down", 1, { clicks: 2 })]);
    expect(parseRecording(roundTrip(rec))).toEqual(rec);
    for (const clicks of [0, 1.5, "2"])
      expect(() => parseRecording(recordingOf([pointer("down", 1, { clicks: clicks as never })]))).toThrow(/"clicks"/);
  });

  it("accepts a scrollbar width and rejects one that cannot be a width", () => {
    for (const scrollbar of [0, 15, 17.5]) expect(parseRecording({ ...recordingOf([]), scrollbar }).scrollbar).toBe(scrollbar);
    for (const scrollbar of [-1, 100, NaN, "15"])
      expect(() => parseRecording({ ...recordingOf([]), scrollbar })).toThrow(/"scrollbar" must be a width/);
  });

  it("carries the current version", () => {
    expect(recordingOf([]).version).toBe(RECORDING_VERSION);
  });

  it("rejects another version", () => {
    expect(() => parseRecording({ ...recordingOf([]), version: RECORDING_VERSION + 1 })).toThrow(/version/);
  });

  it("names the field that is wrong", () => {
    const bad = { ...recordingOf([pointer("move", 1)]), events: [{ ...pointer("move", 1), x: "10" }] };
    expect(() => parseRecording(bad)).toThrow(/events\[0\]: "x" must be number/);
  });

  it("rejects an unknown event type", () => {
    const bad = { ...recordingOf([]), events: [{ t: 1, type: "teleport" }] };
    expect(() => parseRecording(bad)).toThrow(/unknown type teleport/);
  });

  it("rejects time going backwards", () => {
    const bad = recordingOf([pointer("move", 5), pointer("move", 4)]);
    expect(() => parseRecording(bad)).toThrow(/backwards/);
  });

  it("rejects a missing storage section", () => {
    const rec = Object.fromEntries(Object.entries(recordingOf([])).filter(([k]) => k !== "storage"));
    expect(() => parseRecording(rec)).toThrow(/storage/);
  });

  it("rejects what is not an object", () => {
    expect(() => parseRecording(null)).toThrow(/not an object/);
  });
});

describe("isPointerEvent", () => {
  it("tells pointer events from the rest", () => {
    expect(isPointerEvent(pointer("down", 1))).toBe(true);
    expect(isPointerEvent({ t: 1, type: "resize", w: 1, h: 1 })).toBe(false);
  });
});
