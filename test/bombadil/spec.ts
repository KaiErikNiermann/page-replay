/**
 * Bombadil specification for the explorer (test/bombadil/explore.check.ts): random input on the
 * witness page (/explore.html), which records itself in segments. The properties only check that
 * the page and its segments are sound; whether each segment was captured and replays to the same
 * state is checked after the run, by replaying it.
 *
 * Bombadil 0.8.1. No Back, Forward or Reload: the recorder lives in the page, so a navigation
 * ends a segment unsaved. Segments end at the `checkpoint` action instead.
 *
 * Left out because Bombadil makes them in ways no person can, which a replay through real input
 * cannot repeat (the fast-check round trip covers each with real input):
 * - DoubleClick: one press with a click count of 2, so the page sees a dblclick after a single
 *   pointerdown.
 * - PressKey 32 (Space): its events carry an empty `code`.
 * - PressKey 9 (Tab): from past the last focusable element, Bombadil's headless shell wraps focus
 *   to the first one, where Playwright's Chromium leaves the page.
 */
import { always } from "@antithesishq/bombadil";
import { actions, extract, getFingerprint, registerCustomAction, weighted } from "@antithesishq/bombadil/browser";

// Uncaught exceptions, unhandled rejections, error logs, HTTP 4xx/5xx.
export * from "@antithesishq/bombadil/browser/defaults/properties";

/** Elements of the witness page worth pressing, typing into and scrolling. */
const TARGETS = "#btn, #check, #area, #editor, #outer, #inner, #pad";

// A type alias, not an interface: an extractor's result must be assignable to Bombadil's JSON.
type Box = {
  fingerprint: ReturnType<typeof getFingerprint>;
  x: [number, number];
  y: [number, number];
};

/** Each target's visible part, inset by 2 px, as ranges Bombadil picks a point from. */
const boxes = extract((s) => {
  const out: Box[] = [];
  for (const el of s.document.querySelectorAll(TARGETS)) {
    const r = el.getBoundingClientRect();
    const x: [number, number] = [Math.max(r.left, 0) + 2, Math.min(r.right, s.window.innerWidth) - 2];
    const y: [number, number] = [Math.max(r.top, 0) + 2, Math.min(r.bottom, s.window.innerHeight) - 2];
    // Bombadil aborts on a negative coordinate; a box out of view has nothing to press.
    if (x[1] - x[0] < 4 || y[1] - y[0] < 4) continue;
    out.push({ fingerprint: getFingerprint(el), x, y });
  }
  return out;
});

/** The pad's visible part, the drop target for drags, or null when it is not all in view. */
const padBox = extract((s): { x: [number, number]; y: [number, number] } | null => {
  const r = s.document.querySelector("#pad")?.getBoundingClientRect();
  const inView = r !== undefined && r.top >= 0 && r.left >= 0 && r.bottom <= s.window.innerHeight && r.right <= s.window.innerWidth;
  return inView ? { x: [r.left + 2, r.right - 2], y: [r.top + 2, r.bottom - 2] } : null;
});

/** Set by the page when the server did not take a segment. */
const segmentError = extract((s) => s.document.documentElement.dataset["segmentError"] ?? null);

export const segmentsSaved = always(() => segmentError.current === null);

/** Ends the segment: the page settles, posts the recording and its state, and reloads. */
const checkpoint = registerCustomAction("checkpoint", async (_document, window) => {
  await (Reflect.get(window, "checkpoint") as () => Promise<void>)();
});

const KEY = {
  backspace: 8,
  enter: 13,
  escape: 27,
  pageDown: 34,
  end: 35,
  home: 36,
  left: 37,
  up: 38,
  right: 39,
  down: 40,
  delete: 46,
} as const;

const point = (b: Box): { x: [number, number]; y: [number, number] } => ({ x: b.x, y: b.y });
const mid = ([a, b]: readonly [number, number]): number => (a + b) / 2;

const clicks = actions(() => boxes.current.map((b) => ({ Click: { fingerprint: b.fingerprint, point: point(b) } })));
const typing = actions(() => [{ TypeText: { text: { Regexp: "[a-z ]{1,6}" } } }]);
const keys = actions(() => Object.values(KEY).map((code) => ({ PressKey: { code } })));
/** Drags from each target's middle to points on the pad (a selection there becomes a native drag). */
const drags = actions(() => {
  const to = padBox.current;
  if (to === null) return [];
  const ends = [
    { x: to.x[0], y: to.y[0] },
    { x: mid(to.x), y: mid(to.y) },
    { x: to.x[1], y: to.y[1] },
  ];
  return boxes.current.flatMap((from) =>
    ends.map((end) => ({
      MouseDrag: { from: { x: mid(from.x), y: mid(from.y) }, to: end, steps: [1, 8] as [number, number], delayMillis: [0, 30] as [number, number] },
    })),
  );
});
const scrolls = actions(() =>
  boxes.current.flatMap((b) => [
    { ScrollDown: { origin: { x: b.x[0], y: b.y[0] }, distance: [50, 400] as [number, number] } },
    { ScrollUp: { origin: { x: b.x[0], y: b.y[0] }, distance: [50, 400] as [number, number] } },
  ]),
);
const viewport = actions(() => [{ SetViewport: { width: [600, 1100] as [number, number], height: [450, 800] as [number, number] } }]);

/** One export, so the weights hold across kinds (each export would get an equal share). */
export const explore = weighted([
  [10, clicks],
  [6, typing],
  [6, keys],
  [4, drags],
  [4, scrolls],
  [1, viewport],
  [1, actions(() => ["Wait"])],
  [2, actions(() => [checkpoint()])],
]);
