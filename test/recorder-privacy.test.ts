// Nothing typed into a password field is recorded, however the field is reached.

import path from "node:path";

import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Recording } from "../src/format.js";

const ROOT = path.resolve(import.meta.dirname, "..");
let browser: Browser;
let recorderJs = "";

const PAGE = `<!doctype html><meta charset="utf-8">
<input id="plain"><input id="pw" type="password"><input id="auto" autocomplete="current-password">
<input id="newpw" type="text" autocomplete="new-password"><div id="host"></div>
<script>
  const root = document.getElementById("host").attachShadow({ mode: "open" });
  root.innerHTML = '<input id="shadow-pw" type="password"><input id="shadow-plain">';
</script>`;

async function recordTyping(page: Page, focus: string, text: string): Promise<Recording> {
  await page.evaluate(() => {
    const g = globalThis as unknown as { PageReplayRecorder: { createRecorder(): { start(): void } } };
    const recorder = g.PageReplayRecorder.createRecorder();
    Reflect.set(globalThis, "recorder", recorder);
    recorder.start();
  });
  await page.locator(focus).focus();
  await page.keyboard.type(text);
  await page.keyboard.insertText(text);
  return await page.evaluate(() => (Reflect.get(globalThis, "recorder") as { stop(): Recording }).stop());
}

const textual = (rec: Recording): string =>
  JSON.stringify(rec.events.filter((e) => e.type !== "move" && e.type !== "scroll"));

beforeAll(async () => {
  const bundle = await build({
    entryPoints: [path.join(ROOT, "src", "recorder", "index.ts")],
    bundle: true,
    format: "iife",
    target: "es2020",
    globalName: "PageReplayRecorder",
    write: false,
  });
  recorderJs = bundle.outputFiles[0]?.text ?? "";
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser.close();
});

async function fresh(): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent(PAGE);
  await page.addScriptTag({ content: recorderJs });
  return page;
}

describe("recorder redaction", () => {
  it.each(["#pw", "#auto", "#newpw", "#host >>> #shadow-pw"])(
    "records no key or text typed into %s",
    async (selector) => {
      const page = await fresh();
      const rec = await recordTyping(page, selector, "hunter2");
      expect(textual(rec)).not.toMatch(/hunter2|"key":"h"|keydown|beforeinput/);
      await page.close();
    },
  );

  it("still records an ordinary field, also inside a shadow root", async () => {
    for (const selector of ["#plain", "#host >>> #shadow-plain"]) {
      const page = await fresh();
      const rec = await recordTyping(page, selector, "abc");
      expect(rec.events.filter((e) => e.type === "keydown")).toHaveLength(3);
      expect(textual(rec)).toContain("abc");
      await page.close();
    }
  });

  it("resumes recording once the focus leaves the password field", async () => {
    const page = await fresh();
    await page.evaluate(() => {
      const g = globalThis as unknown as { PageReplayRecorder: { createRecorder(): { start(): void } } };
      const recorder = g.PageReplayRecorder.createRecorder();
      Reflect.set(globalThis, "recorder", recorder);
      recorder.start();
    });
    await page.locator("#pw").focus();
    await page.keyboard.type("secret");
    await page.locator("#plain").focus();
    await page.keyboard.type("ok");
    const rec = await page.evaluate(() => (Reflect.get(globalThis, "recorder") as { stop(): Recording }).stop());
    expect(textual(rec)).not.toContain("secret");
    expect(rec.events.filter((e) => e.type === "keydown")).toHaveLength(2);
    await page.close();
  });
});
