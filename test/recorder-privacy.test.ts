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
<input id="toggle" type="password"><input id="never-focused" type="password">
<input id="confirm" name="user_passwd"><input id="PasswordConfirm"><div id="closedslot"></div>
<script>
  const closedHost = document.createElement("secure-field");
  const closedRoot = closedHost.attachShadow({ mode: "closed" });
  closedRoot.innerHTML = '<input id="inner" type="password">';
  window.closedInner = closedRoot.querySelector("input");
  document.getElementById("closedslot").append(closedHost);
  const root = document.getElementById("host").attachShadow({ mode: "open" });
  root.innerHTML = '<input id="shadow-pw" type="password"><input id="shadow-plain">';
</script>`;

interface RecorderApi {
  createRecorder(options?: object): { start(): void };
}

async function startRecording(page: Page, options: object = {}): Promise<void> {
  await page.evaluate((o) => {
    const g = globalThis as unknown as { PageReplayRecorder: RecorderApi };
    const recorder = g.PageReplayRecorder.createRecorder(o);
    Reflect.set(globalThis, "recorder", recorder);
    recorder.start();
  }, options);
}

const stopRecording = (page: Page): Promise<Recording> =>
  page.evaluate(() => (Reflect.get(globalThis, "recorder") as { stop(): Recording }).stop());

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

  it.each(["#confirm", "#PasswordConfirm"])("redacts %s, whose name or id says password", async (selector) => {
    const page = await fresh();
    const rec = await recordTyping(page, selector, "hunter2");
    expect(textual(rec)).not.toMatch(/hunter2|keydown|beforeinput/);
    await page.close();
  });

  it("keeps redacting a password field after a show-password toggle changes its type", async () => {
    const page = await fresh();
    await startRecording(page);
    await page.locator("#toggle").focus();
    await page.keyboard.type("ab");
    await page.evaluate(() => {
      const input = document.querySelector<HTMLInputElement>("#toggle");
      if (input) input.type = "text";
    });
    await page.keyboard.type("cd");
    await page.locator("#plain").focus();
    await page.keyboard.type("ok");
    const rec = await stopRecording(page);
    const keys = rec.events.flatMap((e) => (e.type === "keydown" ? e.key : []));
    expect(keys).toEqual(["o", "k"]);
    expect(textual(rec)).not.toMatch(/"data":"[abcd]"/);
    await page.close();
  });

  it("redacts a password field toggled to text before it was ever focused", async () => {
    const page = await fresh();
    await startRecording(page);
    await page.evaluate(() => {
      const input = document.querySelector<HTMLInputElement>("#never-focused");
      if (input) input.type = "text";
    });
    await page.locator("#never-focused").focus();
    await page.keyboard.type("zz");
    const rec = await stopRecording(page);
    expect(rec.events.filter((e) => e.type === "keydown")).toEqual([]);
    await page.close();
  });

  it("records a key in a closed shadow root without its value", async () => {
    const page = await fresh();
    await startRecording(page);
    await page.evaluate(() => {
      (Reflect.get(globalThis, "closedInner") as HTMLElement).focus();
    });
    await page.keyboard.type("hunter2");
    await page.keyboard.insertText("hunter2");
    const rec = await stopRecording(page);
    const downs = rec.events.filter((e) => e.type === "keydown");
    expect(downs).toHaveLength(7);
    expect(JSON.stringify(rec.events)).not.toMatch(/hunter2|"key":"h"|"data":"[a-z0-9]/);
    expect(downs.every((e) => e.type === "keydown" && e.key === "Unidentified")).toBe(true);
    await page.close();
  });

  it("records the closed-shadow key in full when the redaction is switched off", async () => {
    const page = await fresh();
    await startRecording(page, { redactOpaqueFocus: false });
    await page.evaluate(() => {
      (Reflect.get(globalThis, "closedInner") as HTMLElement).focus();
    });
    await page.keyboard.type("ab");
    const rec = await stopRecording(page);
    expect(rec.events.flatMap((e) => (e.type === "keydown" ? e.key : []))).toEqual(["a", "b"]);
    await page.close();
  });
});
