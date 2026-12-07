# page-replay

[![npm](https://img.shields.io/npm/v/@appulsauce/page-replay)](https://www.npmjs.com/package/@appulsauce/page-replay) [![CI](https://github.com/KaiErikNiermann/page-replay/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/KaiErikNiermann/page-replay/actions/workflows/ci.yml) [![docs](https://img.shields.io/badge/docs-online-blue)](https://kaierikniermann.github.io/page-replay/)

A debugging toolkit for web pages that does not know which page it is debugging: a performance HUD overlay, a recorder that captures a person's real input, and a Node replayer that plays a recording back into a fresh browser through Playwright's real input path.

Documentation: https://kaierikniermann.github.io/page-replay/ (also as [llms.txt](https://kaierikniermann.github.io/page-replay/llms.txt)).

Install with `pnpm add -D @appulsauce/page-replay`, then `pnpm exec playwright install chromium firefox`.

## Pieces

- `@appulsauce/page-replay/perf-hud` (browser): `attachPerfHud(options)` adds a MangoHud-style overlay with FPS, frame times, a frametime graph, the app's own work per frame, long animation frames, heap, DOM size and the GPU's name. It runs its rAF loop only while shown. Toggle it with `hud.show(true)`, `hud.show(false)`, `hud.toggle()`, Shift+F12, a `?hud` query parameter or a checkbox. Its stylesheet is `@appulsauce/page-replay/perf-hud.css` (one `@layer components`); the `--hud-*` custom properties are the inputs a host rebinds.
- `@appulsauce/page-replay/recorder` (browser): `createRecorder(options)` returns `{ start, stop, isRecording }`; `stop()` returns a `Recording`. `saveRecording(rec, { endpoint })` posts it to a server or downloads it. Nothing touches the page until `start()`.
- `@appulsauce/page-replay` (Node): `openRecording(browser, rec, { baseUrl })` opens a page in the recording's starting state, `replay(page, rec, options)` plays the events, `launchOptionsFor(rec)` launches Chromium with scrollbars when the recording had them, `parseRecording(json)` validates a file, `recordingsHandler({ dir })` is an HTTP handler that saves recordings the recorder posts, and `RECORDING_VERSION` names the format version.
- `replay RECORDING.json --url BASE [--browser chromium|firefox] [--speed X] [--headed] [--anchor-attribute ATTR] [--error-selector CSS] [--screenshot FILE]` (also `page-replay`) is the command-line form.

A host page imports the browser parts by relative path or package name and bundles them, for example `esbuild --bundle --format=iife --target=es2020`. `test/bundle.test.ts` checks that both entry points bundle that way and define only their exports when evaluated with no DOM.

## What is recorded

- Pointer events (move, down, up, cancel) of mouse, pen and touch, with `pointerType`, `pointerId`, `pressure`, `width`, `height`, buttons and an optional host annotation (`annotate`).
- A press that turns into a native drag (selected text, a link, an image): its moves and its release, from `dragover` and `dragend`, as the pointer's own `move` and `up`.
- With the `anchor` option, the anchored element each press (`down`, `up`) landed on, as a `target` (see below).
- With the `errors` or `errorSelector` option, page errors as `error` events (see below).
- Wheel (as pixels), scroll of the window and of any scrolled element (by selector path), window resize and the visual viewport.
- `keydown` and `keyup` with key, code, legacy key code and repeat; `beforeinput` and `input` with `inputType`, `data` and whether a real key press drove them; `compositionstart`, `compositionupdate` and `compositionend`.
- The starting state: path and query, viewport, device pixel ratio, touch support, window scroll and the `localStorage` and `sessionStorage` entries whose keys start with one of `storagePrefixes`.

Nothing typed into a password field is recorded (type, autocomplete, name or id; open shadow roots; kept after a show-password toggle). While the focus is in a custom element whose shadow root is closed, key, text and composition events are recorded without their values; set `redactOpaqueFocus: false` to record them.

## How replay works

Replay goes through `page.mouse`, `page.keyboard` and `page.touchscreen` (the DevTools Protocol's Input domain in Chromium, Juggler in Firefox), so every event is trusted. It never calls `dispatchEvent`. Events keep their recorded timing; a pointer move or scroll that the next one has already overtaken is dropped when the replay runs behind.

Key presses are replayed as key presses, and the text input they produced is left to them. Text that arrived without a key press (an on-screen keyboard, an IME commit, `insertText`) is inserted with `keyboard.insertText`, and edit input types without text (backspace, enter) are replayed as the key.

Not replayable, and counted under `skipped` in the result: the visual viewport (pinch zoom, on-screen keyboard), IME composition as composition events (only the committed text is inserted), pasted content, touch drags in Firefox (a touch that stays within 12 px is replayed as a tap), and keys an IME consumed. Chromium takes whole touch gestures through `Input.dispatchTouchEvent`.

## Surviving a layout change

Coordinates alone break when the layout moves between recording and replay (a banner, a taller header, another font). Give the recorder a way to name what a press landed on, and the replay a way to find it again:

```ts
// recording, in the page
createRecorder({ anchor: (el) => el.closest("[data-src]")?.getAttribute("data-src") ?? null });
// replay, in Node
await replay(page, rec, { anchorBy: "data-src" }); // or anchorBy: (anchor) => `[data-src="${anchor}"]`
```

- `anchor(element)` is called with the pressed element and then its ancestors until one returns a non-empty string. The anchored element is the outermost ancestor that returns that same string, so both `el.getAttribute("data-src")` and `el.closest(...)` styles work. A `down` or `up` on an anchored element records `target: { anchor, dx, dy, w, h }`: the press's offset from the element's box in CSS px and the box's size.
- `anchorBy` is an attribute name (finds `[attr="anchor"]`) or a function from an anchor to a CSS selector. When exactly one element matches, a press is aimed at that element's box plus the offset, with the offset scaled by how much the box grew or shrank. The shift is kept for the pointer's moves and its release, so a drag or a double click keeps its shape.
- Otherwise the press goes to its recorded x/y and is counted in the result's `fallbacks` as `target-missing` (no match) or `target-ambiguous` (several). `retargeted` counts the presses that were aimed at an element. Both count presses (`down`), not releases. Without `anchorBy`, targets are ignored and neither is counted.

## Page errors

`createRecorder({ errors: true, errorSelector: ".toast" })` records, as timed `error` events, uncaught errors (`window`), unhandled promise rejections (`unhandledrejection`), `console.error` calls (`console`, wrapped only between `start()` and `stop()`) and the text of elements matching `errorSelector` when they are added to the page (`element`). `errorSelector` alone turns the watch on too; with neither option no errors are recorded, since error text can hold whatever the page logs. Messages are cut at 1000 characters.

`replay` runs the same watch in the replayed page and returns `result.errors`: `recorded` (the recording's `error` events), `replayed` (the same shape, `t` in recording time), `same` (whether the two lists have the same sources and messages in the same order) and `lost` (the page was left or reloaded during the replay, so `replayed` is incomplete). Pass `errorSelector` to `replay` as well to compare `element` errors; without it they are left out of `same`. Error events are not played, and show up under `skipped` as `error-observation`.

## Format version

`RECORDING_VERSION` stays 1: `target` and `error` events are optional additions, and `parseRecording` still accepts recordings written without them. A recording that has `error` events is rejected by a parser from before this change (unknown event type).

## Development

`just install`, `just browsers` (Chromium and Firefox for Playwright), `just check` (lint, types, tests, build; the pre-push hook runs it). The end-to-end test records a session on a fixture page with Playwright's real input and replays it into a fresh page in both engines; its recordings are kept in `.scratch/e2e/`.
