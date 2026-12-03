// Record a session on the fixture page with Playwright's real input while the recorder runs in
// the page, replay the recording into a fresh page, and compare the end states.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

import { build } from "esbuild";
import { chromium, firefox, type Browser, type BrowserType, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { isErrorEvent, isPointerEvent, parseRecording, type Recording } from "../src/format.js";
import { openRecording, replay } from "../src/replay/replayer.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, ".scratch", "e2e");

interface FixtureState {
  readonly text: string;
  readonly count: number;
  readonly hits: number;
  readonly scrollerTop: number;
  readonly windowY: number;
  readonly theme: string | null;
  readonly other: string | null;
  readonly dpr: number;
  readonly innerWidth: number;
  readonly trusted: { readonly yes: number; readonly no: number };
}

let server: http.Server;
let baseUrl = "";

async function serve(): Promise<void> {
  const bundle = await build({
    entryPoints: [path.join(ROOT, "src", "recorder", "index.ts")],
    bundle: true,
    format: "iife",
    target: "es2020",
    globalName: "PageReplayRecorder",
    write: false,
  });
  const recorderJs = bundle.outputFiles[0]?.text ?? "";
  const html = await readFile(path.join(ROOT, "test", "fixture", "index.html"));
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/recorder.js") {
      res.setHeader("content-type", "text/javascript");
      res.end(recorderJs);
    } else if (url.pathname === "/index.html") {
      res.setHeader("content-type", "text/html");
      res.end(html);
    } else {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}

const stateOf = (page: Page): Promise<FixtureState> =>
  page.evaluate(() => (Reflect.get(globalThis, "fixtureState") as () => FixtureState)());

/** The state once it stops changing (smooth scrolling settles on its own). */
async function settledState(page: Page): Promise<FixtureState> {
  let previous = JSON.stringify(await stateOf(page));
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(150);
    const now = JSON.stringify(await stateOf(page));
    if (now === previous) return JSON.parse(now) as FixtureState;
    previous = now;
  }
  throw new Error("the page never settled");
}

/** A session driven only through Playwright's real input: it is what a person would do. */
async function drive(page: Page): Promise<void> {
  await page.mouse.move(40, 150, { steps: 4 });
  for (let i = 0; i < 4; i++) await page.click("#btn");
  await page.click("#editor");
  await page.keyboard.type("hello world");
  await page.keyboard.insertText(" é✓");
  await page.keyboard.press("Enter");
  await page.keyboard.type("second");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  const scroller = await page.locator("#scroller").boundingBox();
  if (!scroller) throw new Error("no scroller");
  await page.mouse.move(scroller.x + 50, scroller.y + 40, { steps: 6 });
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(400);
  await page.mouse.move(400, 500, { steps: 6 });
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(400);
}

async function record(
  browser: Browser,
  driver: (page: Page) => Promise<void>,
  hasTouch: boolean,
): Promise<{ recording: Recording; expected: FixtureState; consoleAfterStop: string }> {
  const context = await browser.newContext({
    viewport: { width: 800, height: 600 },
    deviceScaleFactor: 2,
    hasTouch,
  });
  const page = await context.newPage();
  await page.goto(`${baseUrl}/index.html?x=1`);
  await page.evaluate(() => {
    localStorage.setItem("app:theme", "dark");
    localStorage.setItem("other:key", "not recorded");
    const recorder = (
      globalThis as unknown as {
        PageReplayRecorder: { createRecorder(o: object): { start(): void } };
      }
    ).PageReplayRecorder.createRecorder({
      storagePrefixes: ["app:"],
      anchor: (el: Element) => el.closest<HTMLElement>("[data-src]")?.dataset["src"] ?? null,
      errors: true,
      errorSelector: ".toast",
    });
    Reflect.set(globalThis, "recorder", recorder);
    recorder.start();
  });
  await driver(page);
  const expected = await settledState(page);
  const recording = parseRecording(
    await page.evaluate(() => (Reflect.get(globalThis, "recorder") as { stop(): unknown }).stop()),
  );
  const consoleAfterStop = await page.evaluate(() => String(console.error));
  await context.close();
  return { recording, expected, consoleAfterStop };
}

const dblclickCard = async (page: Page): Promise<void> => {
  await page.dblclick("#anchored");
  await page.waitForTimeout(100);
};

const failOnce = async (page: Page): Promise<void> => {
  await page.click("#fail");
  await page.waitForTimeout(200);
};

/** Records a double click on the anchored card, then replays it on the page at `?query`. */
async function replayAt(
  type: BrowserType,
  query: string,
  options: Parameters<typeof replay>[2],
): Promise<{ result: Awaited<ReturnType<typeof replay>>; state: FixtureState; recording: Recording }> {
  const browser = await type.launch({ headless: true });
  try {
    const { recording } = await record(browser, dblclickCard, false);
    const { context, page } = await openRecording(browser, { ...recording, url: `/index.html?${query}` }, { baseUrl });
    const result = await replay(page, recording, { tailMs: 200, ...options });
    const state = await settledState(page);
    await context.close();
    return { result, state, recording };
  } finally {
    await browser.close();
  }
}

beforeAll(serve);
afterAll(() => {
  server.close();
});

describe.each([
  ["chromium", chromium],
  ["firefox", firefox],
] as const satisfies readonly (readonly [string, BrowserType])[])("record then replay in %s", (name, type) => {
  it("ends in the same state", async () => {
    const browser = await type.launch({ headless: true });
    try {
      const { recording, expected } = await record(browser, drive, false);
      await mkdir(OUT, { recursive: true });
      await writeFile(path.join(OUT, `${name}.json`), JSON.stringify(recording));

      expect(expected.text).toBe("hello world é✓\nseco");
      expect(expected.count).toBe(4);
      expect(expected.scrollerTop).toBeGreaterThan(0);
      expect(expected.windowY).toBeGreaterThan(0);
      expect(expected.trusted.no).toBe(0);
      expect(recording.storage.local).toEqual({ "app:theme": "dark" });
      // Firefox also reports composition events around Playwright's insertText.
      const seen = new Set(recording.events.map((e) => e.type));
      for (const type of ["move", "down", "up", "wheel", "scroll", "keydown", "keyup", "beforeinput", "input"] as const)
        expect(seen).toContain(type);

      const { context, page } = await openRecording(browser, recording, { baseUrl });
      const start = await stateOf(page);
      // The starting state is restored: storage (only the recorded keys), DPR, viewport.
      expect(start).toMatchObject({ theme: "dark", other: null, dpr: 2, innerWidth: 800, text: "", count: 0 });

      const result = await replay(page, recording, { tailMs: 300 });
      const actual = await settledState(page);
      await writeFile(path.join(OUT, `${name}-result.json`), JSON.stringify({ result, expected, actual }, undefined, 2));

      expect(actual.text).toBe(expected.text);
      expect(actual.count).toBe(expected.count);
      expect(actual.scrollerTop).toBe(expected.scrollerTop);
      expect(actual.windowY).toBe(expected.windowY);
      // Every event the page saw during the replay came from the browser's real input path.
      expect(actual.trusted.no).toBe(0);
      expect(actual.trusted.yes).toBe(expected.trusted.yes);
      expect(result.applied + result.dropped + Object.values(result.skipped).reduce((a, b) => a + b, 0)).toBe(
        result.events,
      );
      await context.close();
    } finally {
      await browser.close();
    }
  });

  it("replays a touch tap through the real touch input path", async () => {
    const browser = await type.launch({ headless: true });
    try {
      const tap = async (page: Page): Promise<void> => {
        for (let i = 0; i < 2; i++) {
          const box = await page.locator("#btn").boundingBox();
          if (!box) throw new Error("no button");
          await page.touchscreen.tap(box.x + 10, box.y + 10);
          await page.waitForTimeout(100);
        }
      };
      const { recording, expected } = await record(browser, tap, true);
      expect(recording.hasTouch).toBe(true);
      expect(expected.count).toBe(2);
      expect(new Set(recording.events.filter(isPointerEvent).map((e) => e.pointerType))).toContain("touch");
      const { context, page } = await openRecording(browser, recording, { baseUrl });
      const result = await replay(page, recording, { tailMs: 200 });
      expect((await settledState(page)).count).toBe(2);
      expect((await stateOf(page)).trusted.no).toBe(0);
      expect(result.skipped).not.toHaveProperty("touch-gesture-in-firefox");
      await context.close();
    } finally {
      await browser.close();
    }
  });

  describe("when the layout changes between recording and replay", () => {
    it("records the anchored element a press landed on", async () => {
      const { recording } = await replayAt(type, "", { anchorBy: "data-src" });
      const presses = recording.events.filter(isPointerEvent).filter((e) => e.type === "down" || e.type === "up");
      expect(presses).toHaveLength(4);
      for (const e of presses) expect(e.target).toMatchObject({ anchor: "card-a", w: 202, h: 52 });
      expect(recording.events.filter(isPointerEvent).find((e) => e.type === "move")).not.toHaveProperty("target");
    });

    it("still hits the anchored element when a spacer pushed it down", async () => {
      const { result, state } = await replayAt(type, "gap=150", { anchorBy: "data-src" });
      expect(state.hits).toBe(2);
      expect(result.retargeted).toBe(2);
      expect(result.fallbacks).toEqual({});
    });

    it("misses it by the recorded coordinates alone", async () => {
      const { result, state } = await replayAt(type, "gap=150", {});
      expect(state.hits).toBe(0);
      expect(result.retargeted).toBe(0);
    });

    it("falls back to the coordinates, and counts it, when the anchor is gone", async () => {
      const { result, state } = await replayAt(type, "anchor=", { anchorBy: "data-src" });
      expect(state.hits).toBe(2);
      expect(result.retargeted).toBe(0);
      expect(result.fallbacks).toEqual({ "target-missing": 2 });
    });

    it("falls back to the coordinates, and counts it, when the anchor is ambiguous", async () => {
      const { result, state } = await replayAt(type, "dup=1", { anchorBy: (anchor) => `[data-src="${anchor}"]` });
      expect(state.hits).toBe(2);
      expect(result.fallbacks).toEqual({ "target-ambiguous": 2 });
    });
  });

  describe("page errors", () => {
    it("records them and reports what the replay saw next to them", async () => {
      const browser = await type.launch({ headless: true });
      try {
        const { recording, consoleAfterStop } = await record(browser, failOnce, false);
        const errors = recording.events.filter(isErrorEvent);
        expect(errors.map((e) => [e.source, e.message])).toEqual([
          ["console", 'boom {"code":7}'],
          ["element", "Could not save"],
          ["unhandledrejection", "Error: rejected"],
          ["window", expect.stringContaining("thrown") as string],
        ]);
        // The recorder put console.error back when it stopped.
        expect(consoleAfterStop).toContain("[native code]");

        for (const errorSelector of [".toast", undefined]) {
          const { context, page } = await openRecording(browser, recording, { baseUrl });
          const result = await replay(page, recording, { tailMs: 200, ...(errorSelector && { errorSelector }) });
          expect(result.errors.recorded).toEqual(errors);
          expect(result.errors.replayed.map((e) => e.source)).toEqual(
            errorSelector ? errors.map((e) => e.source) : errors.map((e) => e.source).filter((s) => s !== "element"),
          );
          expect(result.errors.same).toBe(true);
          expect(result.errors.lost).toBe(false);
          expect(await page.evaluate(() => String(console.error))).toContain("[native code]");
          await context.close();
        }
      } finally {
        await browser.close();
      }
    });

    it("says so when the replay ends differently", async () => {
      const browser = await type.launch({ headless: true });
      try {
        const { recording } = await record(browser, failOnce, false);
        const { context, page } = await openRecording(browser, recording, { baseUrl });
        // Cut the replay short of the click, so none of the recorded errors happen.
        const result = await replay(page, { ...recording, events: recording.events.filter((e) => e.type === "move" || e.type === "error") }, { tailMs: 50 });
        expect(result.errors.same).toBe(false);
        expect(result.errors.replayed).toEqual([]);
        await context.close();
      } finally {
        await browser.close();
      }
    });
  });
});
