#!/usr/bin/env node
// replay RECORDING.json --url BASE [--browser chromium|firefox] [--speed X] [--headed]
//                       [--anchor-attribute ATTR] [--error-selector CSS] [--screenshot FILE] [--snapshot-at MS,MS,... --snapshots DIR]
//
// Plays a recording (written by the recorder, bare or inside a copied replay ticket) into a fresh
// browser page at BASE, through Playwright's real input path, and prints what was played as JSON.
// With --snapshot-at, a screenshot and the page's HTML are written to DIR at each recording time.

/* eslint-disable security/detect-non-literal-fs-filename -- the recording path is the command-line argument */
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { parseArgs } from "node:util";

import { chromium, firefox, type Page } from "playwright";

import { parseRecording, type Recording } from "./format.js";
import { launchOptionsFor, openRecording, replay, scrollbarMismatch } from "./replay/replayer.js";
import { snapshotsAt } from "./replay/snapshots.js";

const USAGE =
  "usage: replay [--help | --version] | replay RECORDING.json --url BASE [--browser chromium|firefox] [--speed X] [--headed] [--anchor-attribute ATTR] [--error-selector CSS] [--screenshot FILE] [--snapshot-at MS,MS --snapshots DIR]";

/** The recording in a file: a bare one, or the one inside a replay ticket ({ kind: "page-replay", recording }). */
const recordingIn = (json: unknown): unknown =>
  typeof json === "object" && json !== null && (json as { kind?: unknown }).kind === "page-replay"
    ? (json as { recording?: unknown }).recording
    : json;

/** Says on stderr when the replay page's scrollbars are not as wide as the recording's. */
async function warnOnScrollbars(page: Page, rec: Recording, run: { browser: string; headed: boolean }): Promise<void> {
  const bars = await scrollbarMismatch(page, rec);
  if (!bars) return;
  const hint = run.browser === "firefox" && !run.headed ? " (headless Firefox has none: try --headed)" : "";
  process.stderr.write(
    `warning: the recording had ${String(bars.recorded)} px scrollbars, this browser ${String(bars.replay)} px${hint}; ` +
      "content is laid out with different room and a press on a scrollbar may land on the content\n",
  );
}

/** Prints the usage line or the version when asked; true if it printed one. */
function printedInfo(flags: { help: boolean; version: boolean }): boolean {
  if (flags.help) {
    process.stdout.write(`${USAGE}\n`);
    return true;
  }
  if (flags.version) {
    // ../package.json from both src/ and dist/: the package's own manifest.
    const { version } = createRequire(import.meta.url)("../package.json") as { version: string };
    process.stdout.write(`${version}\n`);
    return true;
  }
  return false;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      url: { type: "string" },
      browser: { type: "string", default: "chromium" },
      speed: { type: "string", default: "1" },
      headed: { type: "boolean", default: false },
      "anchor-attribute": { type: "string" },
      "error-selector": { type: "string" },
      screenshot: { type: "string" },
      "snapshot-at": { type: "string" },
      snapshots: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
  });
  if (printedInfo(values)) return;
  const [file] = positionals;
  if (file === undefined || values.url === undefined) throw new Error(USAGE);
  if (values.browser !== "chromium" && values.browser !== "firefox")
    throw new Error(`--browser must be chromium or firefox, got ${values.browser}`);
  const speed = Number(values.speed);
  const json = JSON.parse(await readFile(file, "utf8")) as unknown;
  const rec = parseRecording(recordingIn(json));
  const times = values["snapshot-at"]?.split(",").map(Number) ?? [];
  const badTime = times.some((t) => !Number.isFinite(t) || t < 0);
  if (badTime) throw new Error(`--snapshot-at takes recording times in ms, got ${values["snapshot-at"] ?? ""}`);
  if (times.length > 0 && values.snapshots === undefined) throw new Error("--snapshot-at needs --snapshots DIR");
  const snaps = times.length > 0 && values.snapshots !== undefined ? snapshotsAt(times, values.snapshots) : null;
  const browser = await (values.browser === "chromium" ? chromium : firefox).launch({
    headless: !values.headed,
    ...launchOptionsFor(rec),
  });
  try {
    const { page } = await openRecording(browser, rec, { baseUrl: values.url });
    await warnOnScrollbars(page, rec, { browser: values.browser, headed: values.headed });
    page.on("pageerror", (error) => {
      process.stderr.write(`page error: ${error.message}\n`);
    });
    const result = await replay(page, rec, {
      speed,
      ...(snaps !== null && { sample: snaps.sample }),
      ...(values["anchor-attribute"] !== undefined && { anchorBy: values["anchor-attribute"] }),
      ...(values["error-selector"] !== undefined && { errorSelector: values["error-selector"] }),
    });
    if (values.screenshot !== undefined) await page.screenshot({ path: values.screenshot });
    process.stdout.write(`${JSON.stringify(snaps === null ? result : { ...result, snapshots: snaps.taken }, undefined, 2)}\n`);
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
