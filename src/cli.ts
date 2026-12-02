#!/usr/bin/env node
// replay RECORDING.json --url BASE [--browser chromium|firefox] [--speed X] [--headed]
//                       [--screenshot FILE]
//
// Plays a recording (written by the recorder) into a fresh browser page at BASE, through
// Playwright's real input path, and prints what was played as JSON.

/* eslint-disable security/detect-non-literal-fs-filename -- the recording path is the command-line argument */
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";

import { chromium, firefox } from "playwright";

import { parseRecording } from "./format.js";
import { openRecording, replay } from "./replay/replayer.js";

const USAGE =
  "usage: replay RECORDING.json --url BASE [--browser chromium|firefox] [--speed X] [--headed] [--screenshot FILE]";

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      url: { type: "string" },
      browser: { type: "string", default: "chromium" },
      speed: { type: "string", default: "1" },
      headed: { type: "boolean", default: false },
      screenshot: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  const [file] = positionals;
  if (file === undefined || values.url === undefined) throw new Error(USAGE);
  if (values.browser !== "chromium" && values.browser !== "firefox")
    throw new Error(`--browser must be chromium or firefox, got ${values.browser}`);
  const speed = Number(values.speed);
  const rec = parseRecording(JSON.parse(await readFile(file, "utf8")) as unknown);
  const browser = await (values.browser === "chromium" ? chromium : firefox).launch({
    headless: !values.headed,
  });
  try {
    const { page } = await openRecording(browser, rec, { baseUrl: values.url });
    page.on("pageerror", (error) => {
      process.stderr.write(`page error: ${error.message}\n`);
    });
    const result = await replay(page, rec, { speed });
    if (values.screenshot !== undefined) await page.screenshot({ path: values.screenshot });
    process.stdout.write(`${JSON.stringify(result, undefined, 2)}\n`);
  } finally {
    await browser.close();
  }
}

try {
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
