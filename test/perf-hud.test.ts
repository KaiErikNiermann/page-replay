// The HUD runs its requestAnimationFrame loop only while shown: hiding it stops the callbacks,
// showing it again resumes them. Checked in real Chromium and Firefox on a page with no other
// rAF user, so every callback counted below is the HUD's own frame.

import path from "node:path";

import { build } from "esbuild";
import { chromium, firefox, type Browser, type BrowserType, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");

let hudJs = "";

beforeAll(async () => {
  const bundle = await build({
    entryPoints: [path.join(ROOT, "src", "perf-hud", "index.ts")],
    bundle: true,
    format: "iife",
    target: "es2020",
    globalName: "PageReplayPerfHud",
    write: false,
    logLevel: "silent",
  });
  hudJs = bundle.outputFiles[0]?.text ?? "";
});

// waitForFunction polls on rAF by default, which would count as page rAF users: every wait here polls on a timer.

/** Counts the callbacks the page's rAF users have actually run; the page has no user but the HUD. */
const COUNT_FRAMES = `
  window.hudFrames = 0;
  const original = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => original((now) => { window.hudFrames += 1; cb(now); });
  window.realFrames = 0;
  const tick = () => { window.realFrames += 1; original(tick); };
  original(tick);
`;

const hudFrames = (page: Page): Promise<number> =>
  page.evaluate(() => Reflect.get(globalThis, "hudFrames") as number);

const realFrames = (page: Page): Promise<number> =>
  page.evaluate(() => Reflect.get(globalThis, "realFrames") as number);

/** Waits until the browser itself has painted `n` more frames, so "no HUD frame" is not just "no time". */
async function afterRealFrames(page: Page, n: number): Promise<void> {
  const from = await realFrames(page);
  await page.waitForFunction(
    ([start, count]) => (Reflect.get(globalThis, "realFrames") as number) >= (start as number) + (count as number),
    [from, n],
    { polling: 20 },
  );
}

describe.each([
  ["chromium", chromium],
  ["firefox", firefox],
] as const)("perf HUD rAF loop in %s", (_name, type: BrowserType) => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await type.launch();
  });
  afterAll(async () => {
    await browser.close();
  });

  it("stops its frame callbacks while hidden and resumes them when shown again", async () => {
    const page = await browser.newPage();
    try {
      await page.goto("about:blank");
      await page.evaluate(COUNT_FRAMES);
      await page.addScriptTag({ content: hudJs });
      await page.evaluate(() => {
        const hud = (Reflect.get(globalThis, "PageReplayPerfHud") as typeof import("../src/perf-hud/index.js"))
          .attachPerfHud({ key: null, storageKey: "hud-test" });
        Reflect.set(globalThis, "hud", hud);
      });
      const call = (method: "show" | "toggle", arg?: boolean): Promise<void> =>
        page.evaluate(
          ([m, a]) => {
            const hud = Reflect.get(globalThis, "hud") as { show(v: boolean): void; toggle(): void };
            if (m === "show") hud.show(a as boolean);
            else hud.toggle();
          },
          [method, arg] as const,
        );

      // Hidden at attach (no ?hud, nothing stored): no frame callbacks at all.
      await afterRealFrames(page, 10);
      expect(await hudFrames(page)).toBe(0);

      await call("show", true);
      await page.waitForFunction(() => (Reflect.get(globalThis, "hudFrames") as number) >= 10, undefined, {
        polling: 20,
      });

      await call("show", false);
      // A callback already queued for the next frame may still fire once; let it, then expect silence.
      await afterRealFrames(page, 2);
      const frozen = await hudFrames(page);
      await afterRealFrames(page, 30);
      expect(await hudFrames(page)).toBe(frozen);

      await call("toggle");
      await page.waitForFunction((from) => (Reflect.get(globalThis, "hudFrames") as number) >= from + 10, frozen, {
        polling: 20,
      });
    } finally {
      await page.close();
    }
  });
});
