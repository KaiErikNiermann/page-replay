import { describe, expect, it } from "vitest";
import { CLICK_INTERVAL_MS, CLICK_SLOP_PX, createClickCounter } from "../src/replay/clicks.js";

const press = (t: number, x = 10, y = 10, button = 0) => ({ t, x, y, button });

describe("createClickCounter", () => {
  it("counts quick presses in place as one series: a double and a triple click", () => {
    const c = createClickCounter();
    expect([c.press(press(0)), c.press(press(80)), c.press(press(160))]).toEqual([1, 2, 3]);
  });

  it("starts a new series after the interval, past the slop, or on another button", () => {
    const c = createClickCounter();
    expect(c.press(press(0))).toBe(1);
    expect(c.press(press(CLICK_INTERVAL_MS + 1))).toBe(1);
    expect(c.press(press(CLICK_INTERVAL_MS + 50, 10 + CLICK_SLOP_PX + 1))).toBe(1);
    expect(c.press(press(CLICK_INTERVAL_MS + 100, 10 + CLICK_SLOP_PX + 1, 10, 2))).toBe(1);
  });
});
