/**
 * Snapshots of a page at chosen moments of a replay: a screenshot and the page's HTML at each recording
 * time asked for, written to a directory beside the replay. Taken from the replayer's `sample` hook,
 * so each one waits for the replay to reach its time; taking it holds the replay for as long as the
 * screenshot takes (tens of ms), which shows in the result's maxLagMs.
 */
/* eslint-disable security/detect-non-literal-fs-filename -- the directory is the caller's (a CLI argument) */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Page } from "playwright";

import type { ReplayOptions } from "./replayer.js";

export interface Snapshot {
  /** The recording time it was asked for, ms. */
  readonly atMs: number;
  /** The recording time it was taken at: the first sample at or after `atMs`. */
  readonly takenMs: number;
  readonly screenshot: string;
  readonly html: string;
}

/** How often the replay is sampled for snapshots, in recording ms: the most a snapshot can come late. */
export const SNAPSHOT_STEP_MS = 25;

/** The page as the snapshot of `atMs` keeps it: `at-<ms>.png` and `at-<ms>.html` in `dir`. */
const take = async (page: Pick<Page, "screenshot" | "content">, dir: string, atMs: number, takenMs: number): Promise<Snapshot> => {
  const base = path.join(dir, `at-${String(Math.round(atMs))}`);
  const screenshot = `${base}.png`;
  const html = `${base}.html`;
  await page.screenshot({ path: screenshot });
  await writeFile(html, await page.content());
  return { atMs, takenMs, screenshot, html };
};

/**
 * A `sample` for `replay` that snapshots the page at each of `times` (recording ms) into `dir`, and the
 * snapshots taken so far. Times are taken in order; one past the recording's end is never reached.
 */
export const snapshotsAt = (times: readonly number[], dir: string): { readonly sample: NonNullable<ReplayOptions["sample"]>; readonly taken: Snapshot[] } => {
  const pending = times.toSorted((a, b) => a - b);
  const taken: Snapshot[] = [];
  let made = false;
  const run = async (page: Page, elapsedMs: number): Promise<void> => {
    if (!made) { await mkdir(dir, { recursive: true }); made = true; }
    while (pending.length > 0 && (pending[0] ?? Infinity) <= elapsedMs) {
      const atMs = pending.shift() ?? 0;
      taken.push(await take(page, dir, atMs, elapsedMs));
    }
  };
  return { sample: { everyMs: SNAPSHOT_STEP_MS, run }, taken };
};
