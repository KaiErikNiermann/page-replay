// Before a press the replayer sets each scroll target at rest back to its recorded offset, even a
// fraction of a pixel away: an instant scroll played while a smooth scroll was still running ends
// that far off in Firefox, and a later wheel scrolls on from there.

import { firefox, type Browser } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";

import { openRecording, replay } from "../src/replay/replayer.js";
import { type FixtureServer, serveFixtures } from "./harness.js";
import { pointer, recordingOf } from "./helpers.js";

let server: FixtureServer;
let browser: Browser;

beforeAll(async () => {
  server = await serveFixtures();
  browser = await firefox.launch({ headless: true });
});
afterAll(async () => {
  await browser.close();
  server.close();
});

it("sets a scroll offset a fraction of a pixel off back before a press", async () => {
  const rec = { ...recordingOf([pointer("down", 50, { x: 5, y: 5 }), pointer("up", 60, { x: 5, y: 5 })], 100), url: "/witness.html" };
  const { context, page } = await openRecording(browser, rec, { baseUrl: server.baseUrl });
  try {
    // Where a smooth scroll overtaken by an instant one left the window in a Firefox replay.
    const off = await page.evaluate(() => {
      scrollTo({ top: 0.5, behavior: "instant" });
      return scrollY;
    });
    expect(off).toBe(0.5);
    const result = await replay(page, rec, { tailMs: 0 });
    expect(await page.evaluate(() => scrollY)).toBe(0);
    expect(result.resynced).toBe(1);
  } finally {
    await context.close();
  }
}, 30_000);
