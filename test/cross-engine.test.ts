// A recording made in one engine and replayed in the other. Engines scroll by different steps for
// the same key, so the replay puts each scroll target back at its recorded offset before every key
// and press and once at the end.

import { chromium, firefox, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type FixtureServer, serveFixtures, startRecorder, stopRecorder } from "./harness.js";
import { replayWitness, witnessOf } from "./witness.js";

let server: FixtureServer;
let recorder: Browser;
let player: Browser;

beforeAll(async () => {
  server = await serveFixtures();
  // Scrollbars shown, as a desktop Chromium has them; the replay has none (headless Firefox).
  recorder = await chromium.launch({ headless: true, ignoreDefaultArgs: ["--hide-scrollbars"] });
  player = await firefox.launch({ headless: true });
});
afterAll(async () => {
  await Promise.all([recorder.close(), player.close()]);
  server.close();
});

describe("a Chromium recording replayed in Firefox", () => {
  it("ends at the scroll offset the recording ended at", async () => {
    const context = await recorder.newContext({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.goto(`${server.baseUrl}/witness.html`);
    await startRecorder(page);
    for (const key of ["ArrowDown", "ArrowDown", "PageDown", "ArrowDown", "End", "ArrowUp"]) {
      await page.keyboard.press(key);
      await witnessOf(page);
    }
    const live = await witnessOf(page);
    const recording = await stopRecorder(page);
    await context.close();
    expect(live.windowY).toBeGreaterThan(0);

    const { result, replayed } = await replayWitness(player, server.baseUrl, recording);
    expect(replayed.log).toEqual(live.log);
    expect(replayed.windowY).toBe(live.windowY);
    expect(result.resynced).toBeGreaterThan(0);
  }, 60_000);
});
