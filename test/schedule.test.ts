import { describe, expect, it } from "vitest";

import type { RecEvent } from "../src/format.js";
import { isOvertaken, playSchedule, type Clock } from "../src/replay/schedule.js";
import { pointer } from "./helpers.js";

/** A virtual clock: sleeping advances it, and so does the work a test's `apply` charges. */
function fakeClock(): Clock & { advance(ms: number): void } {
  let t = 0;
  return {
    now: () => t,
    sleep: (ms) => {
      t += ms;
      return Promise.resolve();
    },
    advance: (ms) => {
      t += ms;
    },
  };
}

const moves = (n: number, every: number, pointerId = 1): RecEvent[] =>
  Array.from({ length: n }, (_, i) => pointer("move", i * every, { pointerId, x: i }));

describe("isOvertaken", () => {
  const events = moves(3, 10);

  it("is false while the next move is not yet due", () => {
    expect(isOvertaken(events, 0, 5)).toBe(false);
  });

  it("is true once the next move of the same pointer is due", () => {
    expect(isOvertaken(events, 0, 10)).toBe(true);
    expect(isOvertaken(events, 0, 500)).toBe(true);
  });

  it("is false for the last event", () => {
    expect(isOvertaken(events, 2, 500)).toBe(false);
  });

  it("is false when another pointer's move follows", () => {
    const mixed = [pointer("move", 0, { pointerId: 1 }), pointer("move", 1, { pointerId: 2 })];
    expect(isOvertaken(mixed, 0, 500)).toBe(false);
  });

  it("never overtakes a press or a release", () => {
    const seq = [pointer("down", 0), pointer("up", 1)];
    expect(isOvertaken(seq, 0, 500)).toBe(false);
  });

  it("overtakes scroll positions of one target but not of two", () => {
    const same: RecEvent[] = [
      { t: 0, type: "scroll", target: "window", x: 0, y: 1 },
      { t: 1, type: "scroll", target: "window", x: 0, y: 2 },
    ];
    const other: RecEvent[] = [
      { t: 0, type: "scroll", target: "window", x: 0, y: 1 },
      { t: 1, type: "scroll", target: "#box", x: 0, y: 2 },
    ];
    expect(isOvertaken(same, 0, 50)).toBe(true);
    expect(isOvertaken(other, 0, 50)).toBe(false);
  });

  it("never overtakes wheel deltas, which add up", () => {
    const wheel: RecEvent[] = [
      { t: 0, type: "wheel", x: 0, y: 0, dx: 0, dy: 10 },
      { t: 1, type: "wheel", x: 0, y: 0, dx: 0, dy: 10 },
    ];
    expect(isOvertaken(wheel, 0, 50)).toBe(false);
  });
});

describe("playSchedule", () => {
  it("plays every event on time when each costs little", async () => {
    const clock = fakeClock();
    const events = moves(100, 10);
    const stats = await playSchedule(events, 1000, {
      clock,
      speed: 1,
      apply: () => {
        clock.advance(1);
        return Promise.resolve();
      },
    });
    expect(stats.dropped).toBe(0);
    expect(stats.applied).toBe(100);
    expect(stats.maxLagMs).toBeLessThan(2);
  });

  it("drops overtaken moves when each call costs more than the gap, and keeps the timing", async () => {
    const clock = fakeClock();
    // 200 moves 5 ms apart, then a press: every move costs 20 ms to play.
    const events: RecEvent[] = [...moves(200, 5), pointer("down", 1000), pointer("up", 1010)];
    const played: RecEvent[] = [];
    const stats = await playSchedule(events, 1010, {
      clock,
      speed: 1,
      tailMs: 0,
      apply: (e) => {
        played.push(e);
        clock.advance(20);
        return Promise.resolve();
      },
    });
    expect(stats.dropped).toBeGreaterThan(100);
    expect(stats.applied + stats.dropped).toBe(events.length);
    // The press and release are never dropped, and they are on time: the replay caught up.
    expect(played.at(-2)?.type).toBe("down");
    expect(played.at(-1)?.type).toBe("up");
    // Observed 30 ms: about one and a half calls. Playing all 200 moves would end 3 s behind.
    expect(stats.maxLagMs).toBeLessThan(45);
    // It ends within a call or two of the last event (observed 1060), not seconds after.
    expect(stats.elapsedMs).toBeLessThan(1010 + 2 * 20 + 20);
  });

  it("plays at twice the speed", async () => {
    const clock = fakeClock();
    const stats = await playSchedule([pointer("down", 1000)], 1000, {
      clock,
      speed: 2,
      tailMs: 0,
      apply: () => Promise.resolve(),
    });
    expect(clock.now()).toBeCloseTo(500, 0);
    expect(stats.elapsedMs).toBeCloseTo(1000, 0);
  });

  it("samples about every interval while it waits", async () => {
    const clock = fakeClock();
    const samples: number[] = [];
    await playSchedule([pointer("down", 1000)], 1000, {
      clock,
      speed: 1,
      tailMs: 0,
      apply: () => Promise.resolve(),
      sampler: {
        everyMs: 200,
        run: (t) => {
          samples.push(Math.round(t / 100) * 100);
          return Promise.resolve();
        },
      },
    });
    expect(samples).toEqual([0, 200, 400, 600, 800]);
  });

  it("rejects a speed that is not positive", async () => {
    await expect(
      playSchedule([], 0, { clock: fakeClock(), speed: 0, apply: () => Promise.resolve() }),
    ).rejects.toThrow(/speed/);
  });
});
