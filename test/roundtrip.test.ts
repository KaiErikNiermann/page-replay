// Round-trip property: fast-check generates a sequence of input actions, Playwright performs them
// on the witness fixture while the recorder runs, the recording is replayed into a fresh page,
// and two things are compared:
//
// - capture: every discrete input event the page received is in the recording, counted by kind;
// - replay: the replayed page received the same discrete events in the same order and ended in
//   the same state (text, caret, scroll offsets, drags, focus, viewport).
//
// A failure is shrunk to a short action list and printed with its seed; the last failing run's
// actions, recording and both states are written to .scratch/roundtrip/. ROUNDTRIP_RUNS and
// ROUNDTRIP_SEED raise the run count and change the seed (`just roundtrip RUNS SEED`);
// ROUNDTRIP_PATH, with the seed, reruns one case fast-check printed (its `path`).

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import fc from "fast-check";
import { chromium, firefox, type Browser, type BrowserType, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { isPointerEvent, type Recording } from "../src/format.js";
import type { ReplayResult } from "../src/replay/replayer.js";
import { type FixtureServer, serveFixtures, startRecorder, stopRecorder } from "./harness.js";
import { captureMismatch, replayMismatches, replayWitness, type WitnessState, witnessOf } from "./witness.js";

const OUT = path.resolve(import.meta.dirname, "..", ".scratch", "roundtrip");
const RUNS = Number(process.env["ROUNDTRIP_RUNS"] ?? 3);
const SEED = Number(process.env["ROUNDTRIP_SEED"] ?? 20_261_207);
const PATH = process.env["ROUNDTRIP_PATH"];
const MAX_ACTIONS = 14;
/** Time for a smooth scroll a wheel started to finish before the next action. */
const WHEEL_SETTLE_MS = 400;

const TARGETS = ["btn", "check", "area", "editor", "outer", "inner", "pad"] as const;
type Target = (typeof TARGETS)[number];

type Action =
  | { readonly kind: "click" | "dblclick"; readonly target: Target; readonly fx: number; readonly fy: number }
  | { readonly kind: "drag"; readonly from: readonly [number, number]; readonly to: readonly [number, number]; readonly steps: number }
  | { readonly kind: "type" | "insert"; readonly text: string }
  | { readonly kind: "press"; readonly key: string }
  | { readonly kind: "wheel"; readonly target: Target; readonly dy: number }
  | { readonly kind: "resize"; readonly w: number; readonly h: number }
  | { readonly kind: "wait"; readonly ms: number };

/** A fraction of an element's box, away from its edges. */
const frac = fc.integer({ min: 1, max: 9 }).map((n) => n / 10);
const point = fc.tuple(frac, frac);

const KEYS = [
  "Enter", "Backspace", "Delete", "Tab", "Shift+Tab", "Space", "Escape",
  "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Shift+ArrowLeft", "Control+a",
] as const;

const action: fc.Arbitrary<Action> = fc.oneof(
  { arbitrary: fc.record({ kind: fc.constantFrom("click", "dblclick"), target: fc.constantFrom(...TARGETS), fx: frac, fy: frac }), weight: 4 },
  { arbitrary: fc.record({ kind: fc.constant("drag"), from: point, to: point, steps: fc.integer({ min: 1, max: 8 }) }), weight: 2 },
  { arbitrary: fc.record({ kind: fc.constant("type"), text: fc.stringMatching(/^[a-z ]{1,6}$/) }), weight: 3 },
  { arbitrary: fc.record({ kind: fc.constant("insert"), text: fc.constantFrom("é", "✓", "日本", "ß ü") }), weight: 1 },
  { arbitrary: fc.record({ kind: fc.constant("press"), key: fc.constantFrom(...KEYS) }), weight: 3 },
  {
    arbitrary: fc.record({
      kind: fc.constant("wheel"),
      target: fc.constantFrom(...TARGETS),
      dy: fc.integer({ min: -6, max: 6 }).filter((n) => n !== 0).map((n) => n * 50),
    }),
    weight: 2,
  },
  { arbitrary: fc.record({ kind: fc.constant("resize"), w: fc.constantFrom(640, 800, 1024), h: fc.constantFrom(480, 600, 720) }), weight: 1 },
  { arbitrary: fc.record({ kind: fc.constant("wait"), ms: fc.integer({ min: 0, max: 300 }) }), weight: 1 },
);

const clamp = (v: number, max: number): number => Math.min(Math.max(v, 1), max - 2);

/**
 * Waits until no scroll offset on the page changed for a few frames. Playwright scrolls an element
 * into view through the browser's protocol, which stops a smooth scroll a key started; a page's
 * own instant `scrollTo` did not stop one in Chromium 159 or Firefox 159 (headless), so the replay
 * could not do the same. A person aims once the page stops moving, too.
 */
async function scrollingStopped(page: Page): Promise<void> {
  await page.evaluate(async () => {
    // Runs in the page, so no helper from this module can be used.
    const scrollers = [document.scrollingElement, ...document.querySelectorAll("#outer, #inner")];
    let still = 0;
    let last = "";
    for (let i = 0; i < 120 && still < 3; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = scrollers.map((el) => `${String(el?.scrollLeft)},${String(el?.scrollTop)}`).join(" ");
      still = now === last ? still + 1 : 0;
      last = now;
    }
  });
}

/** A point inside `#target`, scrolled into view first (that scroll is recorded too). */
async function pointIn(page: Page, target: Target, fx: number, fy: number): Promise<{ x: number; y: number }> {
  await scrollingStopped(page);
  const locator = page.locator(`#${target}`);
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error(`#${target} has no box`);
  const size = page.viewportSize() ?? { width: 800, height: 600 };
  return { x: clamp(box.x + box.width * fx, size.width), y: clamp(box.y + box.height * fy, size.height) };
}

async function perform(page: Page, a: Action): Promise<void> {
  switch (a.kind) {
    case "click":
    case "dblclick": {
      const { x, y } = await pointIn(page, a.target, a.fx, a.fy);
      await (a.kind === "click" ? page.mouse.click(x, y) : page.mouse.dblclick(x, y));
      break;
    }
    case "drag": {
      const from = await pointIn(page, "pad", ...a.from);
      const to = await pointIn(page, "pad", ...a.to);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: a.steps });
      await page.mouse.up();
      break;
    }
    case "type": {
      await page.keyboard.type(a.text);
      break;
    }
    case "insert": {
      await page.keyboard.insertText(a.text);
      break;
    }
    case "press": {
      await page.keyboard.press(a.key);
      break;
    }
    case "wheel": {
      const { x, y } = await pointIn(page, a.target, 0.5, 0.5);
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, a.dy);
      await page.waitForTimeout(WHEEL_SETTLE_MS);
      break;
    }
    case "resize": {
      await page.setViewportSize({ width: a.w, height: a.h });
      break;
    }
    case "wait": {
      await page.waitForTimeout(a.ms);
      break;
    }
  }
}

interface Run {
  readonly actions: readonly Action[];
  recording?: Recording;
  live?: WitnessState;
  replayed?: WitnessState;
  result?: ReplayResult;
}

/** The click count the recording gives each press. */
const pressClicks = (run: Run): (number | undefined)[] =>
  (run.recording?.events ?? []).filter(isPointerEvent).filter((e) => e.type === "down").map((e) => e.clicks);

async function roundTrip(browser: Browser, baseUrl: string, run: Run): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
  try {
    const page = await context.newPage();
    await page.goto(`${baseUrl}/witness.html`);
    await startRecorder(page);
    for (const a of run.actions) await perform(page, a);
    run.live = await witnessOf(page);
    run.recording = await stopRecorder(page);
  } finally {
    await context.close();
  }
  const capture = captureMismatch(run.live, run.recording);
  expect(capture?.actual, "capture: recorded events by kind").toEqual(capture?.expected);
  const replayed = await replayWitness(browser, baseUrl, run.recording);
  run.result = replayed.result;
  run.replayed = replayed.replayed;
  for (const m of replayMismatches(run.live, run.replayed)) expect(m.actual, `replay: ${m.check}`).toEqual(m.expected);
}

describe.each([
  ["chromium", chromium],
  ["firefox", firefox],
] as const satisfies readonly (readonly [string, BrowserType])[])("round trip in %s", (name, type) => {
  let server: FixtureServer;
  let browser: Browser;

  beforeAll(async () => {
    server = await serveFixtures();
    browser = await type.launch({ headless: true });
  });
  afterAll(async () => {
    await browser.close();
    server.close();
  });

  it("replays a press that turned into a native drag of selected text", async () => {
    // Found by seed 42: the drag ended in pointercancel and no release was recorded, so the
    // replay held the mouse down (Chromium) or never started the drag (Firefox).
    const run: Run = {
      actions: [
        { kind: "press", key: "Control+a" },
        { kind: "drag", from: [0.1, 0.1], to: [0.1, 0.2], steps: 1 },
        { kind: "type", text: "a" },
      ],
    };
    await roundTrip(browser, server.baseUrl, run);
    expect(run.live?.log).toEqual(expect.arrayContaining([expect.stringMatching(/^dragend /), "keydown body a KeyA"]));
  }, 60_000);

  it("replays a second drag of the selection from where the first began", async () => {
    // Found by the Bombadil explorer: two presses at one point within the double-click time, each
    // sent as a first click, both drag the selection. Counted as a double click, the second
    // selected a word instead and the replay never started the drag.
    const drag = { kind: "drag", from: [0.1, 0.1], to: [0.1, 0.2], steps: 1 } as const;
    const run: Run = { actions: [{ kind: "press", key: "Control+a" }, drag, drag] };
    await roundTrip(browser, server.baseUrl, run);
    expect(pressClicks(run)).toEqual([1, 1]);
    expect(run.live?.log.filter((l) => l.startsWith("dragstart"))).toHaveLength(2);
  }, 60_000);

  it("replays two quick single clicks as the browser counted them", async () => {
    // Found by the Bombadil explorer: input that says each press is a first click gets no
    // dblclick, however close the presses; the replay counted them by time and distance instead.
    const click = { kind: "click", target: "btn", fx: 0.5, fy: 0.5 } as const;
    const run: Run = { actions: [click, click] };
    await roundTrip(browser, server.baseUrl, run);
    expect(pressClicks(run)).toEqual([1, 1]);
    expect(run.live?.log.filter((l) => l.startsWith("dblclick"))).toEqual([]);
  }, 60_000);

  it("replays a double click", async () => {
    const run: Run = { actions: [{ kind: "dblclick", target: "btn", fx: 0.5, fy: 0.5 }] };
    await roundTrip(browser, server.baseUrl, run);
    expect(pressClicks(run)).toEqual([1, 2]);
  }, 60_000);

  it(
    "captures every input event and replays it to the same state",
    async () => {
      await fc.assert(
        fc.asyncProperty(fc.array(action, { minLength: 1, maxLength: MAX_ACTIONS }), async (actions) => {
          const run: Run = { actions };
          try {
            await roundTrip(browser, server.baseUrl, run);
          } catch (error) {
            await mkdir(OUT, { recursive: true });
            await writeFile(path.join(OUT, `${name}-last-failure.json`), JSON.stringify(run, undefined, 2));
            throw error;
          }
        }),
        { numRuns: RUNS, seed: SEED, ...(PATH !== undefined && { path: PATH }), verbose: fc.VerbosityLevel.Verbose },
      );
    },
    RUNS * 60_000,
  );
});
