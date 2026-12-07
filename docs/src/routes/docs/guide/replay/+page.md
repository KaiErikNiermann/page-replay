---
title: Replay
description: How a recording is played back through the browser's real input, what is skipped, and what the result reports.
---

<script lang="ts">
  import Note from '#lib/components/Note.svelte';
</script>

# Replay

Replay happens in Node, in two steps: `openRecording` opens a page in the recording's starting state, and `replay` plays the recording's events into it.

```ts
import {launchOptionsFor, openRecording, replay, type Recording} from '@appulsauce/page-replay';
import {firefox} from 'playwright';

declare const rec: Recording;
// ---cut---
const browser = await firefox.launch(launchOptionsFor(rec));
const {context, page} = await openRecording(browser, rec, {
  baseUrl: 'http://127.0.0.1:5173',
});
const result = await replay(page, rec, {speed: 2});
await context.close();
await browser.close();
```

## The starting state

`openRecording(browser, rec, {baseUrl, settleMs})` creates a browser context with the recording's viewport, device pixel ratio and touch support. Before any page script runs, it writes the recorded `localStorage` and `sessionStorage` entries, once per session, so a reload during the replay does not reset them. It then loads the recording's path and query under `baseUrl`, restores the window's scroll and waits `settleMs` (default 300) for the page's load-time work. It returns the context and the page.

Scrollbars take room from the content, and a press on one lands on the scroller, not on what is under it. The recording keeps the recording browser's scrollbar width (`scrollbar`, 0 where they overlay the content, as on macOS and phones). Playwright's headless browsers have none: Chromium because Playwright passes `--hide-scrollbars`, which `launchOptionsFor(rec)` leaves out when the recording had scrollbars; Firefox through a stylesheet no option undoes, so a recording with scrollbars needs a headed Firefox. `scrollbarMismatch(page, rec)` gives both widths when the replay page's differ from the recording's.

## Real input only

Every event goes through Playwright's input: `page.mouse`, `page.keyboard` and `page.touchscreen`, which use the DevTools Protocol's Input domain in Chromium and Juggler in Firefox. The page therefore sees trusted events with their default actions, focus changes, hit testing and text input, as from a person. The replayer never calls `dispatchEvent`; the project's own lint rules fail the build if replay code does.

How each kind of event is played:

- Mouse and pen: moves, presses and releases with the recorded button. A cancel with a button still held (Firefox's, when a press becomes a native drag) is played as a move to where it happened. Each press is sent as the click of a series the recording says it was (`clicks`), so double clicks and triple clicks fire, and two quick single clicks stay single. A recording without `clicks` (the page cancelled the mouse events, or an older recorder) counts the series by time and distance: same button, within 500 ms and 4 px of the last press.
- Touch: in Chromium, whole gestures, multi-touch included, through `Input.dispatchTouchEvent`. In Firefox only taps: a touch that stays within 12 px of where it began is replayed as a tap, and a drag is skipped.
- Wheel: at the recorded position with the recorded pixel deltas. Chromium reports a wheel delta divided by the device pixel ratio, so the replayer multiplies the deltas by it there, which was measured at a ratio of 2.
- Scroll: set directly, for the window or the element its selector names, unless it is the browser's own smooth scroll after a wheel or a scrolling key (Space, Page Up and Down, the arrows, Home, End), which replaying that input already produces. A scroll counts as one when it came less than `scrollAfterInputMs` (default 600) after that input and went the way the input scrolls; a scroll the other way, or along the other axis, has another cause and is set.
- Before each press and each key, and once more after the last event, every scroll target that is at rest and not at its last recorded offset, even by a fraction of a pixel, is set back to it. A press then lands where it did when it was recorded, and a replay in another engine, which scrolls by other steps for the same key or wheel, ends where the recording ended. The recorder notes each offset that moved just before a press or key, or before it stops, even when the browser has not fired its scroll event yet. A target still moving is left alone: in Chromium 159 and Firefox 159, setting an offset does not stop a smooth scroll the browser is playing, and the two would add up.
- Resize: the viewport is set to the recorded size.
- Keys: `keydown` and `keyup` as key presses. A key press produces its own text input, so the `beforeinput` it caused is not played again.
- Text without a key press (an on-screen keyboard, autocorrect, `insertText`): inserted with `keyboard.insertText`. Chromium receives it as plain `insertText`; Firefox, whose Playwright build inserts text by committing a composition, receives `compositionstart`, `compositionend` and `insertCompositionText` instead, with the same resulting text. Edits without text become their key: `deleteContentBackward` is Backspace, `insertParagraph` is Enter, `historyUndo` is Ctrl+Z, and so on.
- IME composition: only the committed text is inserted, at `compositionend`.

## Timing

Each event is played at its recorded time divided by `speed` (default 1). A browser call takes a few milliseconds, so a recording with thousands of pointer moves can outrun the replay. When the replay is behind, a pointer move, scroll, resize or viewport change that the very next event of the same kind has already overtaken is dropped: nothing could have been seen of it. The replay therefore keeps the recording's timing instead of drifting seconds behind.

After the last event the replay waits `tailMs` (default 1000) more of recording time, so effects of the last input can finish.

## Not replayable

Some recorded events have no replayable form. They are counted under `skipped` in the result, by reason:

| Reason                     | Event                                                                    |
| -------------------------- | ------------------------------------------------------------------------ |
| `viewport-not-replayable`  | visual viewport changes: pinch zoom, the on-screen keyboard              |
| `touch-gesture-in-firefox` | a touch drag in Firefox                                                  |
| `derived-scroll`           | a scroll that followed a wheel or scrolling key (played by that input)  |
| `key-driven-input`         | text input a replayed key press produces again                           |
| `composing-input`          | input during an IME composition (its committed text is inserted)         |
| `unreplayable-key`         | keys the browser reports for input it handled itself (`Process`, `Dead`) |
| `unsupported-input-type`   | edits with no key equivalent, such as pasted content                     |
| `empty-text`               | text input with no text                                                  |
| `pointercancel`            | a cancelled touch, or a cancel with no button held                       |
| `input-observation`, `composition-observation`, `error-observation` | events recorded as observations only    |

## Aiming at elements

A recording made with the recorder's `anchor` option names the element each press landed on. Pass `anchorBy` to aim presses at that element instead of the recorded coordinates:

```ts
import {replay, type Recording} from '@appulsauce/page-replay';
import type {Page} from 'playwright';

declare const page: Page;
declare const rec: Recording;
// ---cut---
await replay(page, rec, {anchorBy: 'data-id'});
// or, for anchors that are not an attribute's value:
await replay(page, rec, {anchorBy: (anchor) => `#card-${CSS.escape(anchor)}`});
```

A string is an attribute name and finds `[data-id="<anchor>"]`; a function maps an anchor to any CSS selector. When exactly one element matches, the press goes to that element's box at the recorded offset, scaled by how much the box grew or shrank. The same shift applies to the pointer's moves up to its release, so a drag or a double click keeps its shape.

When no element or several match, the press goes to its recorded coordinates and is counted in `fallbacks` as `target-missing` or `target-ambiguous`. `retargeted` counts the presses that were aimed at an element. Both count presses, not their releases.

## The result

`replay` resolves to a `ReplayResult`:

| Field        | Holds                                                                                |
| ------------ | ------------------------------------------------------------------------------------ |
| `events`     | the number of events in the recording                                                |
| `applied`    | events played into the page                                                          |
| `dropped`    | moves, scrolls and resizes that the next one had overtaken                           |
| `skipped`    | events not played, by reason (table above)                                           |
| `maxLagMs`   | the most any event was played after its recorded time, in recording ms               |
| `elapsedMs`  | recording ms elapsed when the replay finished                                        |
| `retargeted` | presses aimed at their anchored element                                              |
| `fallbacks`  | presses with a target that went to their recorded coordinates, by reason             |
| `resynced`   | scroll targets set back to their recorded offset before a press, a key or the end    |
| `errors`     | the page errors of the recording next to those of the replay; see [Page errors](/docs/guide/page-errors) |

A high `maxLagMs` means the replay could not keep up, and timing-sensitive behaviour may differ from the recording.

## Sampling during a replay

`sample: {everyMs, run}` calls `run(page, elapsedMs)` about every `everyMs` of recording time while the replay waits between events: for measurements, assertions or screenshots in the middle of a session. The replay is held while `run` works, which shows in `maxLagMs`.

`snapshotsAt(times, dir)` builds such a sampler that writes a screenshot and the page's HTML at each of the given recording times, as `at-<ms>.png` and `at-<ms>.html`:

```ts
import {replay, snapshotsAt, type Recording} from '@appulsauce/page-replay';
import type {Page} from 'playwright';

declare const page: Page;
declare const rec: Recording;
// ---cut---
const snaps = snapshotsAt([1500, 4000], 'snapshots');
await replay(page, rec, {sample: snaps.sample});
for (const s of snaps.taken) console.info(s.atMs, s.takenMs, s.screenshot);
```

It samples every 25 ms (`SNAPSHOT_STEP_MS`), so a snapshot is taken at most that long after the time asked for; `takenMs` says when. A time past the recording's end is never reached.

<Note>

A clock other than the system's can be passed as `clock` (`now()` and `sleep(ms)`), which the project's own tests use to check the timing logic without a browser.

</Note>
