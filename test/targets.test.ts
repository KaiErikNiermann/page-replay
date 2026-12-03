import { describe, expect, it } from "vitest";

import { aimPoint, anchorSelector, createShifts } from "../src/replay/targets.js";
import { createPlanner } from "../src/replay/plan.js";
import { pointer } from "./helpers.js";

const target = { anchor: "card-a", dx: 10, dy: 20, w: 100, h: 40 };

describe("aimPoint", () => {
  it("puts the press at the recorded offset in the box", () => {
    expect(aimPoint(target, { left: 300, top: 500, width: 100, height: 40 })).toEqual({ x: 310, y: 520 });
  });

  it("scales the offset when the box has changed size", () => {
    expect(aimPoint(target, { left: 0, top: 0, width: 200, height: 20 })).toEqual({ x: 20, y: 10 });
  });

  it("keeps the offset when either box has no size to scale by", () => {
    expect(aimPoint({ ...target, w: 0 }, { left: 5, top: 5, width: 50, height: 40 })).toEqual({ x: 15, y: 25 });
    expect(aimPoint(target, { left: 5, top: 5, width: 0, height: 0 })).toEqual({ x: 15, y: 25 });
  });
});

describe("anchorSelector", () => {
  it("builds an attribute selector and escapes the value", () => {
    expect(anchorSelector("data-src", "a/b")).toBe('[data-src="a/b"]');
    expect(anchorSelector("data-src", 'a"b\\c')).toBe(String.raw`[data-src="a\"b\\c"]`);
  });

  it("asks the host's function when given one", () => {
    expect(anchorSelector((a) => `#${a}`, "x")).toBe("#x");
  });
});

describe("createShifts", () => {
  it("moves a pointer's events by the shift its press set, until it is cleared", () => {
    const shifts = createShifts();
    shifts.set(1, 100, -5);
    expect(shifts.apply(pointer("move", 1))).toMatchObject({ x: 110, y: 15 });
    expect(shifts.apply(pointer("up", 2))).toMatchObject({ x: 110, y: 15 });
    expect(shifts.apply(pointer("move", 3, { pointerId: 2 }))).toMatchObject({ x: 10, y: 20 });
    shifts.clear(1);
    expect(shifts.has(1)).toBe(false);
    expect(shifts.apply(pointer("move", 4))).toMatchObject({ x: 10, y: 20 });
  });
});

describe("the planner", () => {
  it("leaves recorded errors to the page: it reports them, it does not play them", () => {
    expect(createPlanner(600).decide({ t: 1, type: "error", source: "console", message: "x" })).toEqual({
      kind: "skip",
      reason: "error-observation",
    });
  });
});
