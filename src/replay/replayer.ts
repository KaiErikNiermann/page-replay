// Plays a recording back into a page through Playwright's real input path: `page.mouse`,
// `page.keyboard` and `page.touchscreen` go through the Chrome DevTools Protocol's Input domain
// in Chromium and through Juggler in Firefox, so the page sees trusted events. Nothing here
// dispatches a synthetic event (`dispatchEvent`): those are `isTrusted: false` and behave
// differently (default actions, focus, text input, hit testing).

import type { Browser, BrowserContext, CDPSession, LaunchOptions, Page } from "playwright";

import {
  isErrorEvent,
  type ErrorRecEvent,
  type InputRecEvent,
  type PointerRecEvent,
  type PressTarget,
  type RecEvent,
  type Recording,
} from "../format.js";
import { watchPageErrors } from "../page-errors.js";
import { scrollbarWidth } from "../scrollbar.js";
import { createPlanner, inputAction, type SkipReason } from "./plan.js";
import { createClickCounter } from "./clicks.js";
import { playSchedule, systemClock, type Clock, type Sampler } from "./schedule.js";
import {
  aimPoint,
  anchorSelector,
  createShifts,
  type AnchorBy,
  type Box,
  type FallbackReason,
} from "./targets.js";

export interface ReplayOptions {
  /** 1 plays at the recorded timing; default 1. */
  readonly speed?: number;
  /** Called about every `everyMs` of recording time while the replay runs. */
  readonly sample?: {
    readonly everyMs: number;
    readonly run: (page: Page, elapsedMs: number) => Promise<void>;
  };
  /** A scroll this soon after a wheel or scrolling key, in its direction, is left to the browser; default 600. */
  readonly scrollAfterInputMs?: number;
  /** Recording time kept after the last event; default 1000. */
  readonly tailMs?: number;
  readonly clock?: Clock;
  /**
   * Aims a press at the element it landed on rather than the recorded coordinates, for events
   * that carry a `target` (the recorder's `anchor` option). A string is the attribute that holds
   * the anchor (`"data-src"` finds `[data-src="<anchor>"]`); a function maps an anchor to a CSS
   * selector. The press goes to the element's box at the recorded offset (scaled when the box
   * has changed size) when exactly one element matches; otherwise it goes to the recorded
   * coordinates and is counted in the result's `fallbacks`. Without it targets are ignored.
   */
  readonly anchorBy?: AnchorBy;
  /**
   * The CSS selector whose added elements' text counts as a page error while replaying, as the
   * recorder's `errorSelector` did; without it recorded `element` errors are not compared.
   */
  readonly errorSelector?: string;
}

/** The errors of a replay next to the recorded ones, so a caller can tell if it ended alike. */
export interface ReplayErrors {
  /** The recording's `error` events. */
  readonly recorded: readonly ErrorRecEvent[];
  /** Errors seen while replaying, `t` in recording ms (scaled by the replay's speed). */
  readonly replayed: readonly ErrorRecEvent[];
  /**
   * Whether the replayed errors are the recorded ones, in order, by source and message. `element`
   * errors count only when the replay was given an `errorSelector`.
   */
  readonly same: boolean;
  /** True when the page was left or reloaded during the replay, so `replayed` is incomplete. */
  readonly lost: boolean;
}

export interface ReplayResult {
  readonly events: number;
  /** Events played into the page. */
  readonly applied: number;
  /** Pointer moves, scrolls and resizes the next one had already overtaken. */
  readonly dropped: number;
  /** Events the replayer cannot or should not play, by reason. */
  readonly skipped: Readonly<Partial<Record<SkipReason | "touch-gesture-in-firefox", number>>>;
  readonly maxLagMs: number;
  readonly elapsedMs: number;
  /** Presses aimed at their anchored element (`anchorBy`), counted once per press (its release follows it). */
  readonly retargeted: number;
  /** Presses with a target that went to their recorded coordinates instead, by reason. */
  readonly fallbacks: Readonly<Partial<Record<FallbackReason, number>>>;
  /**
   * Scroll targets at rest set back to their recorded offset before a press or key, or at the end,
   * where the replay had drifted.
   */
  readonly resynced: number;
  readonly errors: ReplayErrors;
}

export interface OpenOptions {
  /** Origin and base path the recording's URL is resolved against, e.g. http://127.0.0.1:5173. */
  readonly baseUrl: string;
  /** Wait after load and the scroll restore, ms; default 300. */
  readonly settleMs?: number;
}

export interface ReplayPage {
  readonly context: BrowserContext;
  readonly page: Page;
}

/** A touch must stay within this many px of where it began to count as a tap in Firefox. */
const TAP_SLOP_PX = 12;
const SCROLL_AFTER_INPUT_MS = 600;
const DEFAULT_SETTLE_MS = 300;
const RESTORED_FLAG = "__page_replay_restored__";

const TOUCH_TYPE = {
  down: "touchStart",
  move: "touchMove",
  up: "touchEnd",
  cancel: "touchCancel",
} as const;

const buttonOf = (b: number): "left" | "middle" | "right" => {
  if (b === 2) return "right";
  if (b === 1) return "middle";
  return "left";
};

/**
 * Launch options that give the replay browser the recording's scrollbars where Playwright allows
 * it. Headless Chromium hides scrollbars (Playwright passes --hide-scrollbars), so for a recording
 * made with classic scrollbars the flag is left out; content boxes then have the same room and a
 * press on a scrollbar lands on it. Headless Firefox hides them with a stylesheet no option
 * undoes (Juggler's); `scrollbarMismatch` reports that, and a headed Firefox has them.
 */
export const launchOptionsFor = (rec: Recording): LaunchOptions =>
  (rec.scrollbar ?? 0) > 0 ? { ignoreDefaultArgs: ["--hide-scrollbars"] } : {};

/**
 * The recording's scrollbar width and the replay page's, when they differ; undefined when they
 * match or the recording is from before the width was recorded.
 */
export async function scrollbarMismatch(
  page: Page,
  rec: Recording,
): Promise<{ readonly recorded: number; readonly replay: number } | undefined> {
  if (rec.scrollbar === undefined) return undefined;
  const replay = await page.evaluate(scrollbarWidth);
  return replay === rec.scrollbar ? undefined : { recorded: rec.scrollbar, replay };
}

/**
 * A page in the recording's starting state: its viewport, device pixel ratio and touch support,
 * its storage entries (written before any page script runs, once per session), loaded at its
 * URL under `baseUrl`, scrolled to its starting scroll.
 */
export async function openRecording(
  browser: Browser,
  rec: Recording,
  options: OpenOptions,
): Promise<ReplayPage> {
  const context = await browser.newContext({
    viewport: { width: rec.viewport.w, height: rec.viewport.h },
    deviceScaleFactor: rec.viewport.dpr,
    hasTouch: rec.hasTouch,
  });
  const url = new URL(rec.url, options.baseUrl);
  await context.addInitScript(
    (init: { origin: string; flag: string; storage: Recording["storage"] }) => {
      if (location.origin !== init.origin) return;
      try {
        if (sessionStorage.getItem(init.flag) !== null) return;
        sessionStorage.setItem(init.flag, "1");
        for (const [k, v] of Object.entries(init.storage.local)) localStorage.setItem(k, v);
        for (const [k, v] of Object.entries(init.storage.session)) sessionStorage.setItem(k, v);
      } catch {
        // Storage blocked: the page starts without it.
      }
    },
    { origin: url.origin, flag: RESTORED_FLAG, storage: rec.storage },
  );
  const page = await context.newPage();
  await page.goto(url.href);
  await syncScroll(page, [{ target: "window", ...rec.scroll }], 0);
  // A deliberate, caller-set pause for the page's own load-time work to settle.
  // eslint-disable-next-line sonarjs/no-fixed-wait-in-tests
  await page.waitForTimeout(options.settleMs ?? DEFAULT_SETTLE_MS);
  return { context, page };
}

/** Sets a scroll position: the window's, or the element a selector path names. */
interface ScrollTo {
  readonly target: string;
  readonly x: number;
  readonly y: number;
}

/**
 * Scrolls each target (`window` or a selector path) to its offset, instantly, where it is more
 * than `tolerance` px away; a target that is not on the page is left out, and with `atRest` so is
 * one whose offset changed over one animation frame. Resolves to the targets it moved.
 */
async function syncScroll(page: Page, to: readonly ScrollTo[], tolerance: number, atRest = false): Promise<string[]> {
  return await page.evaluate(
    async ({ list, slack, still }) => {
      // Runs in the page: each target's box (undefined for the window) and its offset now.
      const read = list
        .map(({ target, x, y }) => ({ target, x, y, el: target === "window" ? null : document.querySelector(target) }))
        .filter(({ target, el }) => target === "window" || el !== null)
        .map((t) => ({ ...t, at: t.el ? [t.el.scrollLeft, t.el.scrollTop] : [scrollX, scrollY] }));
      if (still) await new Promise((resolve) => requestAnimationFrame(resolve));
      const moved: string[] = [];
      for (const { target, x, y, el, at } of read) {
        const [cx, cy] = el ? [el.scrollLeft, el.scrollTop] : [scrollX, scrollY];
        if (still && (at[0] !== cx || at[1] !== cy)) continue;
        if (Math.abs(cx - x) <= slack && Math.abs(cy - y) <= slack) continue;
        (el ?? globalThis).scrollTo({ left: x, top: y, behavior: "instant" });
        moved.push(target);
      }
      return moved;
    },
    { list: to, slack: tolerance, still: atRest },
  );
}

/**
 * How far a replayed scroll offset may be from the recorded one before it is set, px: none. An
 * instant scroll played while a smooth scroll was still running ends a fraction of a pixel off
 * (Firefox 159 went on one more frame, to 0.15-0.9 px past it), and a later wheel or key scrolls on
 * from there, so the replay ended at 100.4 where the recording had 100.
 */
const RESYNC_TOLERANCE_PX = 0;

interface TouchPoint {
  x: number;
  y: number;
  readonly id: number;
  readonly radiusX: number;
  readonly radiusY: number;
  readonly force: number;
}

const touchPointOf = (e: PointerRecEvent): TouchPoint => ({
  x: e.x,
  y: e.y,
  id: e.pointerId,
  radiusX: Math.max(e.width / 2, 1),
  radiusY: Math.max(e.height / 2, 1),
  force: e.pressure > 0 ? e.pressure : 0.5,
});

/**
 * Touch through the real input path. Chromium takes whole gestures through the DevTools
 * Protocol (`Input.dispatchTouchEvent`); Playwright's own `touchscreen` can only tap, which is
 * all Firefox gets: a touch that stays within a few px is a tap, a drag is not replayed.
 */
class TouchPlayer {
  private readonly active = new Map<number, TouchPoint>();
  private readonly begin = new Map<number, { x: number; y: number }>();

  constructor(
    private readonly page: Page,
    private readonly cdp: CDPSession | undefined,
  ) {}

  private async playCdp(cdp: CDPSession, e: PointerRecEvent): Promise<void> {
    const isDown = e.type === "down";
    // A move of a touch we never saw start has nothing to move.
    if (!isDown && e.type === "move" && !this.active.has(e.pointerId)) return;
    if (isDown || e.type === "move") this.active.set(e.pointerId, touchPointOf(e));
    const touchPoints = [...this.active.values()].filter((p) => e.type !== "up" || p.id !== e.pointerId);
    await cdp.send("Input.dispatchTouchEvent", { type: TOUCH_TYPE[e.type], touchPoints });
    if (e.type === "up" || e.type === "cancel") this.active.delete(e.pointerId);
  }

  private async playTap(e: PointerRecEvent): Promise<boolean> {
    if (e.type === "down") {
      this.begin.set(e.pointerId, { x: e.x, y: e.y });
      return true;
    }
    if (e.type !== "up") return true;
    const from = this.begin.get(e.pointerId);
    this.begin.delete(e.pointerId);
    if (!from || Math.hypot(e.x - from.x, e.y - from.y) > TAP_SLOP_PX) return false;
    await this.page.touchscreen.tap(from.x, from.y);
    return true;
  }

  /** Returns false when the replayer cannot play it. */
  async play(e: PointerRecEvent): Promise<boolean> {
    if (!this.cdp) return await this.playTap(e);
    await this.playCdp(this.cdp, e);
    return true;
  }
}

type Counts = Partial<Record<SkipReason | "touch-gesture-in-firefox", number>>;

/** The anchored element's box, or why there is none: no match, or several. */
async function anchorBox(page: Page, selector: string): Promise<Box | FallbackReason> {
  const { count, box } = await page.evaluate((sel) => {
    const found = document.querySelectorAll(sel);
    const rect = found.length === 1 ? found[0]?.getBoundingClientRect() : undefined;
    return {
      count: found.length,
      box: rect && { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    };
  }, selector);
  if (box !== undefined) return box;
  return count === 0 ? "target-missing" : "target-ambiguous";
}

class Replayer {
  private readonly planner;
  private readonly at = { x: NaN, y: NaN };
  /** Each press's place in its click series, which a release repeats (a double click needs it: clicks.ts). */
  private readonly clicks = createClickCounter();
  private readonly shifts = createShifts();
  private clickCount = 1;
  readonly skipped: Counts = {};
  readonly fallbacks: Partial<Record<FallbackReason, number>> = {};
  retargeted = 0;
  resynced = 0;

  constructor(
    private readonly page: Page,
    private readonly touch: TouchPlayer,
    scrollAfterInputMs: number,
    startScroll: Recording["scroll"],
    private readonly wheelScale: number,
    private readonly anchorBy: AnchorBy | undefined,
  ) {
    this.planner = createPlanner(scrollAfterInputMs, startScroll);
  }

  private count(reason: keyof Counts): void {
    this.skipped[reason] = (this.skipped[reason] ?? 0) + 1;
  }

  /** Moves the mouse to (x, y); a recorded move is sent even when the mouse is there already. */
  private async moveTo(x: number, y: number, always = false): Promise<void> {
    if (!always && x === this.at.x && y === this.at.y) return;
    await this.page.mouse.move(x, y);
    this.at.x = x;
    this.at.y = y;
  }

  /** How far the press `e` is aimed from where it was recorded: zero without a usable target. */
  private async aim(e: PointerRecEvent, target: PressTarget | undefined): Promise<{ dx: number; dy: number }> {
    if (target === undefined || this.anchorBy === undefined) return { dx: 0, dy: 0 };
    const box = await anchorBox(this.page, anchorSelector(this.anchorBy, target.anchor));
    if (typeof box === "string") {
      this.fallbacks[box] = (this.fallbacks[box] ?? 0) + 1;
      return { dx: 0, dy: 0 };
    }
    this.retargeted += 1;
    const to = aimPoint(target, box);
    return { dx: to.x - e.x, dy: to.y - e.y };
  }

  /**
   * The event as it is played. A press fixes the shift for its pointer, which the moves and the
   * release after it keep; a release with no press before it aims by its own target.
   */
  private async shifted(e: PointerRecEvent): Promise<PointerRecEvent> {
    if (e.type === "down" || (e.type === "up" && !this.shifts.has(e.pointerId))) {
      const { dx, dy } = await this.aim(e, e.target);
      this.shifts.set(e.pointerId, dx, dy);
    }
    const out = this.shifts.apply(e);
    if (e.type === "up" || e.type === "cancel") this.shifts.clear(e.pointerId);
    return out;
  }

  private async pointer(recorded: PointerRecEvent): Promise<void> {
    const e = await this.shifted(recorded);
    if (e.pointerType === "touch") {
      if (!(await this.touch.play(e))) this.count("touch-gesture-in-firefox");
      return;
    }
    await this.moveTo(e.x, e.y, e.type === "move");
    if (e.type === "down") {
      // The browser's own count when the recording has it; the counter keeps its series either way.
      const counted = this.clicks.press(recorded);
      this.clickCount = recorded.clicks ?? counted;
      await this.page.mouse.down({ button: buttonOf(e.button), clickCount: this.clickCount });
    } else if (e.type === "up") await this.page.mouse.up({ button: buttonOf(e.button), clickCount: this.clickCount });
  }

  private async input(e: InputRecEvent): Promise<void> {
    const action = inputAction(e.inputType, e.data);
    if (action.kind === "text") await this.page.keyboard.insertText(action.text);
    else if (action.kind === "press") await this.page.keyboard.press(action.key);
    else this.count(action.reason);
  }

  /**
   * Puts each scroll target at rest back where the recording had it. The recorder notes every
   * offset that moved before a press, a key or the end of the recording, so a scroll the replay
   * ended elsewhere (another engine scrolls by other steps, and lays the page out to another
   * height) is where it was when the person acted. A target still moving is left alone: setting
   * its offset does not stop a smooth scroll the browser is playing (Chromium 159 and Firefox
   * 159, headless), so the two would add up.
   */
  async resync(): Promise<void> {
    const offsets = [...this.planner.offsets()].map(([target, o]) => ({ target, ...o }));
    const moved = await syncScroll(this.page, offsets, RESYNC_TOLERANCE_PX, true);
    this.resynced += moved.length;
  }

  async play(e: RecEvent): Promise<void> {
    if (e.type === "cancel") this.shifts.clear(e.pointerId);
    else if (e.type === "down" || e.type === "keydown") await this.resync();
    const decision = this.planner.decide(e);
    if (decision.kind === "skip") {
      this.count(decision.reason);
      return;
    }
    switch (e.type) {
      case "move":
      case "down":
      case "up":
      case "cancel": {
        await this.pointer(e);
        break;
      }
      case "wheel": {
        await this.moveTo(e.x, e.y);
        await this.page.mouse.wheel(e.dx * this.wheelScale, e.dy * this.wheelScale);
        // Playwright returns before the wheel's scroll lands, so a key played soon after ran
        // against the unscrolled page (a recorded ArrowUp 15 ms after a wheel scrolled nothing).
        // The page handles the wheel at its next frame; the frame after that has the scroll.
        await this.page.evaluate(
          () =>
            new Promise<void>((resolve) => {
              requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                  resolve();
                });
              });
            }),
        );
        break;
      }
      case "scroll": {
        await syncScroll(this.page, [e], 0);
        break;
      }
      case "resize": {
        await this.page.setViewportSize({ width: e.w, height: e.h });
        break;
      }
      case "keydown": {
        await this.page.keyboard.down(e.key);
        break;
      }
      case "keyup": {
        await this.page.keyboard.up(e.key);
        break;
      }
      case "beforeinput": {
        await this.input(e);
        break;
      }
      case "compositionend": {
        // The committed text; the composition's own steps are the IME's, not replayable.
        if (e.data === "") this.count("empty-text");
        else await this.page.keyboard.insertText(e.data);
        break;
      }
      default: {
        break;
      }
    }
  }
}

interface KeptError {
  readonly source: ErrorRecEvent["source"];
  readonly message: string;
  /** `performance.now()` in the page. */
  readonly at: number;
}

const errorKey = (e: ErrorRecEvent): string => `${e.source}\n${e.message}`;

/** Stops the page's error watch and sets what it saw beside what the recording had. */
async function collectErrors(
  page: Page,
  rec: Recording,
  watchedElements: boolean,
  watchStart: number,
  speed: number,
): Promise<ReplayErrors> {
  let kept: KeptError[] | undefined;
  try {
    kept = await page.evaluate(() => {
      const watch = Reflect.get(globalThis, "__page_replay_watch__") as
        | { readonly events: KeptError[]; readonly stop: () => void }
        | undefined;
      watch?.stop();
      return watch?.events;
    });
  } catch {
    // The page is gone (closed, crashed): nothing to collect.
  }
  const recorded = rec.events.filter(isErrorEvent);
  const replayed = (kept ?? []).map(
    (e): ErrorRecEvent => ({
      t: Math.round((e.at - watchStart) * speed * 10) / 10,
      type: "error",
      source: e.source,
      message: e.message,
    }),
  );
  const comparable = (e: ErrorRecEvent): boolean => watchedElements || e.source !== "element";
  const want = recorded.filter((e) => comparable(e)).map((e) => errorKey(e));
  const got = replayed.filter((e) => comparable(e)).map((e) => errorKey(e));
  return { recorded, replayed, same: want.length === got.length && want.every((k, i) => k === got[i]), lost: kept === undefined };
}

/**
 * Plays `rec` into `page`, which must be in the recording's starting state (`openRecording`).
 * Events keep their recorded timing; moves and scrolls the next one overtook are dropped when
 * the replay runs behind.
 */
export async function replay(
  page: Page,
  rec: Recording,
  options: ReplayOptions = {},
): Promise<ReplayResult> {
  const needsCdp = rec.events.some((e) => "pointerType" in e && e.pointerType === "touch");
  const cdp =
    needsCdp && page.context().browser()?.browserType().name() === "chromium"
      ? await page.context().newCDPSession(page)
      : undefined;
  // Measured at DPR 2 (test/e2e.test.ts): Chromium reports a wheel the page receives as the
  // delta Playwright sent divided by the device pixel ratio (300 sent, deltaY 150, scrolled
  // 300 px); Firefox reports it unchanged. Sending delta x DPR makes Chromium's page see the
  // recorded delta again.
  const isChromium = page.context().browser()?.browserType().name() === "chromium";
  const player = new Replayer(
    page,
    new TouchPlayer(page, cdp),
    options.scrollAfterInputMs ?? SCROLL_AFTER_INPUT_MS,
    rec.scroll,
    isChromium ? rec.viewport.dpr : 1,
    options.anchorBy,
  );
  // The same function the recorder runs, run in the page (Playwright sends its source).
  await page.evaluate(watchPageErrors as (o: object) => unknown, {
    ...(options.errorSelector !== undefined && { selector: options.errorSelector }),
  });
  const watchStart = await page.evaluate(() => performance.now());
  const sample = options.sample;
  const sampler: Sampler | undefined = sample && {
    everyMs: sample.everyMs,
    run: (elapsedMs) => sample.run(page, elapsedMs),
  };
  const stats = await playSchedule(rec.events, rec.durationMs, {
    clock: options.clock ?? systemClock,
    speed: options.speed ?? 1,
    apply: (e) => player.play(e),
    ...(sampler && { sampler }),
    ...(options.tailMs !== undefined && { tailMs: options.tailMs }),
  });
  await player.resync();
  await cdp?.detach();
  const skippedTotal = Object.values(player.skipped).reduce((a, b) => a + b, 0);
  const errors = await collectErrors(page, rec, options.errorSelector !== undefined, watchStart, options.speed ?? 1);
  // The schedule counts an event as applied once the replayer has looked at it.
  return {
    events: rec.events.length,
    ...stats,
    applied: stats.applied - skippedTotal,
    skipped: player.skipped,
    retargeted: player.retargeted,
    fallbacks: player.fallbacks,
    resynced: player.resynced,
    errors,
  };
}
