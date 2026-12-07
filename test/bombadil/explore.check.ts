// Bombadil as an input generator for the record-replay round trip. Bombadil explores the witness
// page (test/bombadil/spec.ts) while the page records itself in segments; each segment is then
// replayed and checked as the fast-check round trip checks its runs: every input event the page
// received is in the recording, and the replay received the same events and ended in the same
// state. Segments are recorded in Bombadil's Chromium; the replay in Chromium must match, the one
// in Firefox is reported only, since another engine may lay text out and scroll differently.
//
// Opt-in, minutes long: `just bombadil [TIME]` (BOMBADIL_TIME, default 3m). Output, the trace
// and a report of every mismatch go to .scratch/bombadil/, which each run starts afresh; the
// segments that did not replay to the same state, with their report entries and Bombadil's log,
// are also kept in .scratch/bombadil-kept/<start time>/, which later runs leave alone.

import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { chromium, firefox, type Browser } from "playwright";
import { expect, it } from "vitest";

import { parseRecording } from "../../src/format.js";
import { serveFixtures } from "../harness.js";
import { captureMismatch, type Mismatch, replayMismatches, replayWitness, type WitnessState } from "../witness.js";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const OUT = path.join(ROOT, ".scratch", "bombadil");
const SEGMENTS = path.join(OUT, "segments");
const KEPT = path.join(ROOT, ".scratch", "bombadil-kept");
const TIME = process.env["BOMBADIL_TIME"] ?? "3m";

/** Runs Bombadil to its time limit; resolves to its exit code (non-zero on a violated property). */
async function explore(url: string): Promise<number> {
  const log = createWriteStream(path.join(OUT, "run.log"));
  const child = spawn(
    path.join(ROOT, "node_modules", ".bin", "bombadil"),
    [
      "browser", "test", "--headless", "--no-sandbox", "--time-limit", TIME,
      "--output-path", path.join(OUT, "trace"), "--output-path-overwrite",
      url, path.join(ROOT, "test", "bombadil", "spec.ts"),
    ],
    { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  return await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => {
      log.end();
      resolve(code ?? 1);
    });
  });
}

interface Finding {
  readonly segment: string;
  readonly engine: string;
  readonly events: number;
  readonly mismatches: readonly Mismatch[];
  readonly skipped?: unknown;
}

/**
 * The replay browsers, set up as Bombadil's Chromium is. It starts with --disable-smooth-scrolling,
 * --disable-threaded-scrolling and --disable-threaded-animation, so a wheel or a scrolling key
 * moves the page at once; with smooth scrolling a press that followed a scroll in the recording
 * lands while the replay is still scrolling, on another element. And it shows scrollbars, which
 * Playwright's headless Chromium hides (--hide-scrollbars): a press on a scrollbar went through to
 * the content under it.
 */
const ENGINES = [
  [
    "chromium",
    () =>
      chromium.launch({
        headless: true,
        args: ["--disable-smooth-scrolling", "--disable-threaded-scrolling", "--disable-threaded-animation"],
        ignoreDefaultArgs: ["--hide-scrollbars"],
      }),
  ],
  ["firefox", () => firefox.launch({ headless: true, firefoxUserPrefs: { "general.smoothScroll": false } })],
] as const satisfies readonly (readonly [string, () => Promise<Browser>])[];

/** Copies the segments that did not replay to the same state, their findings and Bombadil's log, under KEPT. */
async function keepFailures(findings: readonly Finding[], startedAt: string): Promise<string | undefined> {
  const failed = findings.filter((f) => f.mismatches.length > 0);
  if (failed.length === 0) return undefined;
  const dir = path.join(KEPT, startedAt.replaceAll(":", "-"));
  await mkdir(dir, { recursive: true });
  const segments = new Set(failed.map((f) => f.segment));
  for (const segment of segments) await copyFile(path.join(SEGMENTS, segment), path.join(dir, segment));
  await copyFile(path.join(OUT, "run.log"), path.join(dir, "run.log"));
  await writeFile(path.join(dir, "report.json"), JSON.stringify(failed, undefined, 2));
  return dir;
}

/** Replays each segment in Chromium and Firefox and lists what each replay found. */
async function replaySegments(baseUrl: string, files: readonly string[]): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const [engine, launch] of ENGINES) {
    const browser = await launch();
    try {
      for (const file of files) {
        const saved = JSON.parse(await readFile(path.join(SEGMENTS, file), "utf8")) as { recording: unknown; live: WitnessState };
        const recording = parseRecording(saved.recording);
        if (recording.events.length === 0) continue;
        // The capture check does not depend on the engine replaying, so it runs once.
        const capture = engine === "chromium" ? captureMismatch(saved.live, recording) : undefined;
        const { result, replayed } = await replayWitness(browser, baseUrl, recording);
        const mismatches = [...(capture ? [capture] : []), ...replayMismatches(saved.live, replayed)];
        findings.push({ segment: file, engine, events: recording.events.length, mismatches, skipped: result.skipped });
      }
    } finally {
      await browser.close();
    }
  }
  return findings;
}

it(
  "replays every segment Bombadil recorded to the same state",
  async () => {
    const startedAt = new Date().toISOString();
    await rm(OUT, { recursive: true, force: true });
    await mkdir(SEGMENTS, { recursive: true });
    const server = await serveFixtures({ segmentsDir: SEGMENTS });
    try {
      const exit = await explore(`${server.baseUrl}/explore.html`);
      const files = (await readdir(SEGMENTS)).filter((f) => f.endsWith(".json")).toSorted((a, b) => a.localeCompare(b));
      const findings = await replaySegments(server.baseUrl, files);
      await writeFile(path.join(OUT, "report.json"), JSON.stringify(findings, undefined, 2));
      const kept = await keepFailures(findings, startedAt);
      const failed = (engine: string): Finding[] => findings.filter((f) => f.engine === engine && f.mismatches.length > 0);
      console.info(
        `bombadil exit ${String(exit)}; ${String(files.length)} segments; ` +
          `chromium mismatches ${String(failed("chromium").length)}, firefox ${String(failed("firefox").length)} (report.json)` +
          (kept === undefined ? "" : `; failing segments kept in ${kept}`),
      );
      expect(files.length, "segments saved").toBeGreaterThan(0);
      expect(exit, "Bombadil properties (run.log)").toBe(0);
      expect(failed("chromium").map((f) => [f.segment, f.mismatches.map((m) => m.check)])).toEqual([]);
    } finally {
      server.close();
    }
  },
  60 * 60_000,
);
