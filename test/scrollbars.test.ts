// A recording keeps the recording browser's scrollbar width, and a replay launched with
// `launchOptionsFor` has the same scrollbars, so a press on a scrollbar lands on it again.
// Headless Chromium only: Playwright's headless Firefox hides scrollbars in a way no option undoes.

import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Recording } from "../src/format.js";
import { launchOptionsFor, scrollbarMismatch } from "../src/replay/replayer.js";
import { type FixtureServer, serveFixtures, startRecorder, stopRecorder } from "./harness.js";
import { replayWitness, witnessOf } from "./witness.js";

let server: FixtureServer;
/** Launched as Playwright does by default: scrollbars hidden. */
let hidden: Browser;
/** Launched with classic scrollbars, as a desktop browser has them. */
let shown: Browser;

beforeAll(async () => {
  server = await serveFixtures();
  hidden = await chromium.launch({ headless: true });
  shown = await chromium.launch({ headless: true, ignoreDefaultArgs: ["--hide-scrollbars"] });
});
afterAll(async () => {
  await Promise.all([hidden.close(), shown.close()]);
  server.close();
});

/** Records a press 4 px inside the right edge of #inner, which is on its scrollbar when it has one. */
async function pressInnerEdge(browser: Browser): Promise<{ recording: Recording; log: readonly string[] }> {
  const context = await browser.newContext({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
  try {
    const page: Page = await context.newPage();
    await page.goto(`${server.baseUrl}/witness.html`);
    await startRecorder(page);
    const box = await page.locator("#inner").boundingBox();
    if (box === null) throw new Error("#inner is not laid out");
    await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
    const live = await witnessOf(page);
    return { recording: await stopRecorder(page), log: live.log };
  } finally {
    await context.close();
  }
}

describe("scrollbars in Chromium", () => {
  it("records the scrollbar width the browser has", async () => {
    expect((await pressInnerEdge(hidden)).recording.scrollbar).toBe(0);
    expect((await pressInnerEdge(shown)).recording.scrollbar).toBeGreaterThan(0);
  });

  it("asks for scrollbars only when the recording had them", () => {
    const base = { scrollbar: 0 } as Recording;
    expect(launchOptionsFor(base)).toEqual({});
    expect(launchOptionsFor({ ...base, scrollbar: 15 })).toEqual({ ignoreDefaultArgs: ["--hide-scrollbars"] });
    // A recording from before the width was recorded.
    expect(launchOptionsFor({} as Recording)).toEqual({});
  });

  it("replays a press on a scrollbar onto the scrollbar, and says when the replay has none", async () => {
    const { recording, log } = await pressInnerEdge(shown);
    // On the scrollbar the press targets the scroller itself, not its content.
    expect(log).toContain("pointerdown inner mouse 0");
    const replay = await chromium.launch({ headless: true, ...launchOptionsFor(recording) });
    try {
      const { replayed } = await replayWitness(replay, server.baseUrl, recording);
      expect(replayed.log).toContain("pointerdown inner mouse 0");
      const page = await (await replay.newContext()).newPage();
      await page.goto(`${server.baseUrl}/witness.html`);
      expect(await scrollbarMismatch(page, recording)).toBeUndefined();
    } finally {
      await replay.close();
    }
    const page = await (await hidden.newContext()).newPage();
    await page.goto(`${server.baseUrl}/witness.html`);
    expect(await scrollbarMismatch(page, recording)).toEqual({ recorded: recording.scrollbar, replay: 0 });
    // Without scrollbars the same press goes through to the content under them.
    const { replayed } = await replayWitness(hidden, server.baseUrl, recording);
    expect(replayed.log).not.toContain("pointerdown inner mouse 0");
  }, 60_000);
});
