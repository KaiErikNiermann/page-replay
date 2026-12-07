// The witness fixture's state and the checks a record-replay round trip runs on it: shared by the
// fast-check round-trip test and the Bombadil explorer, which record sessions differently.

import type { Browser, Page } from "playwright";

import type { RecEventType, Recording } from "../src/format.js";
import { openRecording, replay, type ReplayResult } from "../src/replay/replayer.js";
import { settled } from "./harness.js";

/** What `witnessState()` in test/fixture/witness.html returns. */
export interface WitnessState {
  readonly log: readonly string[];
  readonly untrusted: number;
  readonly count: number;
  readonly checked: boolean;
  readonly area: string;
  readonly areaSelection: readonly [number, number];
  readonly editor: string;
  readonly outerTop: number;
  readonly innerTop: number;
  readonly windowY: number;
  readonly viewport: readonly [number, number];
  readonly focus: string;
  readonly drags: readonly unknown[];
  /** The selection when each press began: its type, anchor and focus (element:offset) and text. */
  readonly pressSelections: readonly string[];
}

/** The witness page's state once it stops changing. */
export const witnessOf = (page: Page): Promise<WitnessState> =>
  settled(page, () => page.evaluate(() => (Reflect.get(globalThis, "witnessState") as () => WitnessState)()));

/**
 * The page's own events and the recording's events they must appear as. Text input counts only
 * as an InputEvent: the plain `input` Event of a checkbox is the click's doing, not recorded. A
 * native drag ends in dragend, not pointerup, and is recorded as the pointer's release.
 */
const CAPTURED: readonly (readonly [readonly string[], RecEventType])[] = [
  [["pointerdown"], "down"],
  [["pointerup", "dragend"], "up"],
  [["pointercancel"], "cancel"],
  [["keydown"], "keydown"],
  [["keyup"], "keyup"],
  [["beforeinput"], "beforeinput"],
  [["input"], "input"],
];

/** A difference a round trip found: what the check expected and what it got. */
export interface Mismatch {
  readonly check: "capture" | "untrusted" | "event log" | "end state";
  readonly expected: unknown;
  readonly actual: unknown;
}

/** How many events of each captured kind the page saw, against how many the recording holds. */
export function captureMismatch(live: WitnessState, recording: Recording): Mismatch | undefined {
  const page: Record<string, number> = {};
  const recorded: Record<string, number> = {};
  for (const [pageTypes, recType] of CAPTURED) {
    page[recType] = live.log.filter(
      (line) => pageTypes.some((type) => line.startsWith(`${type} `)) && !line.endsWith(" (Event)"),
    ).length;
    recorded[recType] = recording.events.filter((e) => e.type === recType).length;
  }
  return JSON.stringify(page) === JSON.stringify(recorded)
    ? undefined
    : { check: "capture", expected: page, actual: recorded };
}

/** Replays `recording` into a fresh page of `browser` and reads the witness state at the end. */
export async function replayWitness(
  browser: Browser,
  baseUrl: string,
  recording: Recording,
): Promise<{ result: ReplayResult; replayed: WitnessState }> {
  const opened = await openRecording(browser, recording, { baseUrl });
  try {
    const result = await replay(opened.page, recording, { tailMs: 300 });
    return { result, replayed: await witnessOf(opened.page) };
  } finally {
    await opened.context.close();
  }
}

/** How the replayed page differs from the recorded one, most telling first. */
export function replayMismatches(live: WitnessState, replayed: WitnessState): Mismatch[] {
  if (replayed.untrusted !== 0) return [{ check: "untrusted", expected: 0, actual: replayed.untrusted }];
  if (JSON.stringify(replayed.log) !== JSON.stringify(live.log))
    return [{ check: "event log", expected: live.log, actual: replayed.log }];
  return JSON.stringify(replayed) === JSON.stringify(live) ? [] : [{ check: "end state", expected: live, actual: replayed }];
}
