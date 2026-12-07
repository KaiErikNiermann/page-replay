---
title: Recorder
description: What the recorder captures, what it keeps out, and how a recording is saved.
---

<script lang="ts">
  import Note from '#lib/components/Note.svelte';
</script>

# Recorder

`createRecorder` returns a recorder for the current page. Nothing is attached to the page until `start()`; `stop()` removes every listener and returns the `Recording`.

```ts
import {createRecorder} from '@appulsauce/page-replay/recorder';

const recorder = createRecorder();
recorder.start();
// ... the person uses the page
const recording = recorder.stop();
```

`isRecording()` says whether it is running. Calling `start()` again starts a new recording and drops the one in progress; `stop()` without a `start()` throws.

## What is recorded

Every event carries `t`, the milliseconds since `start()`, to 0.1 ms.

- Pointer events (`move`, `down`, `up`, `cancel`) of mouse, pen and touch, with position, button and buttons, `pointerId`, `pointerType`, `isPrimary`, `pressure` and contact size. A mouse or pen press also keeps the browser's click count (`mousedown`'s `detail`), since whether two presses make a double click depends on the operating system's settings.
- A mouse or pen press that turns into a native drag (of selected text, a link or an image) ends its pointer events with `cancel`; the browser then reports the pointer only through drag events. The recorder writes each new `dragover` position as a `move` of that pointer with its button held, and `dragend` as its `up` at the last of those positions (Firefox reports `dragend` itself at a wrong position), so a replay's mouse drives the same drag.
- Wheel events, with the deltas converted to pixels (a line is 16 px, a page the window's height).
- Scrolling of the window and of any scrolled element, which is named by a CSS selector path.
- Window resizes and changes of the visual viewport (pinch zoom, the on-screen keyboard).
- `keydown` and `keyup` with `key`, `code`, the legacy key code, `repeat` and `isComposing`.
- `beforeinput` and `input` with `inputType`, `data`, the editing host's selector path, and whether a real key press drove them.
- `compositionstart`, `compositionupdate` and `compositionend` of an IME.

With options, also the element a press landed on (`anchor`, see [Surviving a layout change](#surviving-a-layout-change)) and page errors (`errors`, see [Page errors](/docs/guide/page-errors)).

The recording's header holds the starting state: the path and query, the viewport size and device pixel ratio, whether the device has a touch screen, the window's scroll, the user agent, the start time, and the chosen storage entries. [Recording format](/docs/guide/recording-format) has every field.

## Options

| Option              | Default | Does                                                                                                 |
| ------------------- | ------- | ---------------------------------------------------------------------------------------------------- |
| `ignore`            | none    | an element whose own input is not recorded, such as the recorder's controls                          |
| `ignoreSelector`    | none    | input on elements matching this selector is not recorded                                             |
| `storagePrefixes`   | `[]`    | `localStorage` and `sessionStorage` keys starting with one of these are kept, to be restored on replay |
| `annotate`          | none    | a label for a pointer event's target, kept as its `note` (a card id, a widget name)                  |
| `anchor`            | none    | names the element a press landed on, so a replay can find it again                                   |
| `errors`            | `false` | records uncaught errors, unhandled rejections and `console.error` calls                              |
| `errorSelector`     | none    | records the text of matching elements when they are added; also turns on `errors`                    |
| `redactOpaqueFocus` | `true`  | records key and text events without their values while the focus is inside a closed shadow root      |

## What is kept out

Nothing typed into a password field is recorded. A field counts as one when its `type` is `password`, or its `autocomplete`, `name` or `id` says `password` or `passwd`. This holds inside open shadow roots too, and a field stays a password field after a show-password toggle changes its type to `text`. While such a field has the focus, key, text and composition events are dropped altogether.

While the focus is in a custom element whose shadow root is closed, the recorder cannot tell what has the focus inside it, so it may be a password field. Key events are then recorded with the key `Unidentified`, and text and composition events without their text: the recording shows that something was typed, not what. Set `redactOpaqueFocus: false` for components known to be safe.

Storage is kept only for the prefixes asked for, and page errors only when asked for, since both can hold whatever the page put there.

<Note tone="warn">

A recording holds what the person typed outside password fields, the page's URL and the chosen storage entries. Treat recordings of real sessions as you would treat the data typed into the page.

</Note>

## Surviving a layout change

A recording plays pointer events at their recorded coordinates. When the layout moves between recording and replay (a banner, a taller header, another font), a press at the same coordinates hits something else. To guard against that, give the recorder a way to name what a press landed on:

```ts
import {createRecorder} from '@appulsauce/page-replay/recorder';
// ---cut---
const recorder = createRecorder({
  anchor: (el) => el.closest('[data-id]')?.getAttribute('data-id'),
});
```

`anchor` is called with the pressed element and then its ancestors until one returns a non-empty string. The anchored element is the outermost ancestor that returns the same string, so both styles work: `el.getAttribute('data-id')` (the element's own) and `el.closest('[data-id]')?.getAttribute('data-id')` (which answers the same for every descendant).

Each `down` and `up` on an anchored element then records a `target`: the anchor, the press's offset from the element's top left corner in CSS px, and the element's size. The replay uses it when it is given `anchorBy`; see [Replay](/docs/guide/replay#aiming-at-elements).

## Saving a recording

`saveRecording(recording, options)` sends a recording somewhere and resolves to where it went.

- With `endpoint`, it posts the recording as JSON to that URL. When the server answers `{"path": "..."}`, it resolves to that path.
- When there is no endpoint, the server fails, or 10 s pass without an answer, it downloads the recording as `recording-<start time>.json` instead (`filenamePrefix` changes the first part) and resolves to `downloaded <name>`.

The Node entry point has a handler for that endpoint, `recordingsHandler({dir})`, which plugs into a Node HTTP server or a Connect-style middleware stack (Vite's `server.middlewares`). Because it writes files on request, it takes only what a script of the same site sends:

- `POST` only (405 otherwise), with `Content-Type: application/json` (415), which makes a cross-site request preflight first.
- An `Origin` that is the request's own host or one listed in `allowedOrigins` (403).
- A body up to `maxBytes` (default 64 MiB, 413) that passes `parseRecording` (400, naming the first wrong field).

Each recording is written as a new `rec-<time>-<random>.json` in `dir`, created when missing, and never overwrites a file. The answer's `path` is relative to `relativeTo`, which defaults to `dir`.
