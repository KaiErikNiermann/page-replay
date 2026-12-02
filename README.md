# page-replay

A debugging toolkit for web pages that does not know which page it is debugging: a performance HUD overlay, a recorder that captures a person's real input, and a Node replayer that plays a recording back into a fresh browser through Playwright's real input path.

## Pieces

- `page-replay/perf-hud` (browser): `attachPerfHud(options)` adds a MangoHud-style overlay with FPS, frame times, a frametime graph, the app's own work per frame, long animation frames, heap, DOM size and the GPU's name. It runs its rAF loop only while shown. Toggle it with `hud.show(true)`, `hud.show(false)`, `hud.toggle()`, Shift+F12, a `?hud` query parameter or a checkbox. Its stylesheet is `page-replay/perf-hud.css` (one `@layer components`); the `--hud-*` custom properties are the inputs a host rebinds.
- `page-replay/recorder` (browser): `createRecorder(options)` returns `{ start, stop, isRecording }`; `stop()` returns a `Recording`. `saveRecording(rec, { endpoint })` posts it to a server or downloads it. Nothing touches the page until `start()`.
- `page-replay` (Node): `openRecording(browser, rec, { baseUrl })` opens a page in the recording's starting state, `replay(page, rec, options)` plays the events, `parseRecording(json)` validates a file, `recordingsHandler({ dir })` is an HTTP handler that saves recordings the recorder posts, and `RECORDING_VERSION` names the format version.
- `replay RECORDING.json --url BASE [--browser chromium|firefox] [--speed X] [--headed] [--screenshot FILE]` (also `page-replay`) is the command-line form.

A host page imports the browser parts by relative path or package name and bundles them, for example `esbuild --bundle --format=iife --target=es2020`. `test/bundle.test.ts` checks that both entry points bundle that way and define only their exports when evaluated with no DOM.

## What is recorded

- Pointer events (move, down, up, cancel) of mouse, pen and touch, with `pointerType`, `pointerId`, `pressure`, `width`, `height`, buttons and an optional host annotation (`annotate`).
- Wheel (as pixels), scroll of the window and of any scrolled element (by selector path), window resize and the visual viewport.
- `keydown` and `keyup` with key, code, legacy key code and repeat; `beforeinput` and `input` with `inputType`, `data` and whether a real key press drove them; `compositionstart`, `compositionupdate` and `compositionend`.
- The starting state: path and query, viewport, device pixel ratio, touch support, window scroll and the `localStorage` and `sessionStorage` entries whose keys start with one of `storagePrefixes`.

Nothing typed into a password field is recorded (type, autocomplete, name or id; open shadow roots; kept after a show-password toggle). While the focus is in a custom element whose shadow root is closed, key, text and composition events are recorded without their values; set `redactOpaqueFocus: false` to record them.

## How replay works

Replay goes through `page.mouse`, `page.keyboard` and `page.touchscreen` (the DevTools Protocol's Input domain in Chromium, Juggler in Firefox), so every event is trusted. It never calls `dispatchEvent`. Events keep their recorded timing; a pointer move or scroll that the next one has already overtaken is dropped when the replay runs behind.

Key presses are replayed as key presses, and the text input they produced is left to them. Text that arrived without a key press (an on-screen keyboard, an IME commit, `insertText`) is inserted with `keyboard.insertText`, and edit input types without text (backspace, enter) are replayed as the key.

Not replayable, and counted under `skipped` in the result: the visual viewport (pinch zoom, on-screen keyboard), IME composition as composition events (only the committed text is inserted), pasted content, touch drags in Firefox (a touch that stays within 12 px is replayed as a tap), and keys an IME consumed. Chromium takes whole touch gestures through `Input.dispatchTouchEvent`.

## Development

`just install`, `just browsers` (Chromium and Firefox for Playwright), `just check` (lint, types, tests, build; the pre-push hook runs it). The end-to-end test records a session on a fixture page with Playwright's real input and replays it into a fresh page in both engines; its recordings are kept in `.scratch/e2e/`.
