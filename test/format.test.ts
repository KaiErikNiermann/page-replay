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
