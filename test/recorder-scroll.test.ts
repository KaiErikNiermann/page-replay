// A press, or the end of the recording, that arrives before the scroll event of a scroll made just
// before it is recorded at the new offset: browsers fire scroll events at the next frame.

import { chromium, firefox, type Browser, type BrowserType, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { parseRecording, type RecEvent, type Recording } from "../src/format.js";
import { recorderBundle, startRecorder, stopRecorder } from "./harness.js";

const PAGE = `<!doctype html><meta charset="utf-8">
<style>body { margin: 0 } #box { block-size: 100px; overflow: auto } #box > div, #tail { block-size: 2000px }</style>
<div id="box"><div><button id="in">in</button></div></div><div id="tail"></div>`;

let recorderJs = "";

/** The scroll and press events, in recorded order, without timing and pointer details. */
const sequence = (rec: Recording): readonly string[] =>
  rec.events
    .filter((e: RecEvent) => e.type === "scroll" || e.type === "down" || e.type === "up")
    .map((e) => (e.type === "scroll" ? `scroll ${e.target} ${String(e.y)}` : e.type));

/** Scrolls with `scroll` and presses `#in`, both in one task, then lets the scroll events fire. */
async function scrollThenPress(page: Page, scroll: string): Promise<Recording> {
  await startRecorder(page);
  await page.evaluate((how) => {
    if (how === "window") window.scrollTo({ top: 300, behavior: "instant" });
    else document.querySelector("#box")?.scrollTo({ top: 40, behavior: "instant" });
    const target = document.querySelector("#in");
    for (const type of ["pointerdown", "pointerup"])
      target?.dispatchEvent(new PointerEvent(type, { bubbles: true, composed: true, pointerId: 1 }));
  }, scroll);
  await page.waitForTimeout(100);
  return await stopRecorder(page);
}

describe.each([
  ["chromium", chromium],
  ["firefox", firefox],
] as const satisfies readonly (readonly [string, BrowserType])[])("recorder scroll catch-up in %s", (_name, type) => {
  let browser: Browser;

  beforeAll(async () => {
    recorderJs = await recorderBundle();
    browser = await type.launch({ headless: true });
  });
  afterAll(async () => {
    await browser.close();
  });

  const fresh = async (): Promise<Page> => {
    const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
    await page.setContent(PAGE);
    await page.addScriptTag({ content: recorderJs });
    return page;
  };

  it("records a window scroll before the press that followed it", async () => {
    const page = await fresh();
    expect(sequence(await scrollThenPress(page, "window"))).toEqual(["scroll window 300", "down", "up"]);
    await page.close();
  });

  it("records a scroll of the press target's container before the press", async () => {
    const page = await fresh();
    expect(sequence(await scrollThenPress(page, "box"))).toEqual(["scroll #box 40", "down", "up"]);
    await page.close();
  });

  it("records a window scroll that the recording stopped before its event", async () => {
    const page = await fresh();
    await startRecorder(page);
    const rec = parseRecording(
      await page.evaluate(() => {
        window.scrollTo({ top: 300, behavior: "instant" });
        return (Reflect.get(globalThis, "recorder") as { stop(): unknown }).stop();
      }),
    );
    expect(sequence(rec)).toEqual(["scroll window 300"]);
    await page.close();
  });
});
