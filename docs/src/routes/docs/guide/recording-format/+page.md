---
title: Recording format
description: The JSON a recording is saved as, every event type, and how a file is validated.
---

# Recording format

A recording is one JSON object: a header with the starting state and a list of timed events. The types live in `@appulsauce/page-replay/format`, which has no DOM and no Node imports, so either side can use them.

```json
{
  "version": 1,
  "url": "/board?view=week",
  "startedAt": "2026-12-05T12:00:00.000Z",
  "userAgent": "Mozilla/5.0 ...",
  "viewport": {"w": 1280, "h": 800, "dpr": 2},
  "hasTouch": false,
  "scroll": {"x": 0, "y": 120},
  "storage": {"local": {"app:theme": "dark"}, "session": {}},
  "durationMs": 5230.4,
  "events": [
    {"t": 812.3, "type": "move", "x": 410, "y": 233, "button": -1, "buttons": 0, "pointerId": 1, "pointerType": "mouse", "isPrimary": true, "pressure": 0, "width": 1, "height": 1},
    {"t": 1040.1, "type": "keydown", "key": "a", "code": "KeyA", "keyCode": 65, "repeat": false, "isComposing": false}
  ]
}
```

## Header

| Field        | Holds                                                                       |
| ------------ | --------------------------------------------------------------------------- |
| `version`    | the format version, `RECORDING_VERSION`                                     |
| `url`        | path and query the page was loaded with; the replay resolves it against its base URL |
| `startedAt`  | ISO time the recording started                                              |
| `userAgent`  | the recording browser's user agent                                          |
| `viewport`   | window size `w` × `h` in CSS px and device pixel ratio `dpr`                |
| `hasTouch`   | whether the device has a touch screen, or touch input arrived               |
| `scroll`     | the window's scroll at the start                                            |
| `scrollbar`  | optional: the width of a classic scrollbar in CSS px, 0 where scrollbars overlay the content |
| `storage`    | the `local` and `session` storage entries the recorder was asked to keep    |
| `durationMs` | time from start to stop                                                     |
| `events`     | the events, in time order                                                   |

## Events

Every event has `t`, milliseconds since the start, and `type`.

| `type`                                  | Fields                                                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `move`, `down`, `up`, `cancel`          | `x`, `y`, `button`, `buttons`, `pointerId`, `pointerType`, `isPrimary`, `pressure`, `width`, `height`; optional `note`, `target` and `clicks` |
| `wheel`                                 | `x`, `y`, `dx`, `dy` (pixels)                                                                          |
| `scroll`                                | `target` (`window` or a selector path), `x`, `y`                                                       |
| `resize`                                | `w`, `h`                                                                                               |
| `viewport`                              | `w`, `h`, `scale`, `left`, `top` of the visual viewport                                                |
| `keydown`, `keyup`                      | `key`, `code`, `keyCode`, `repeat`, `isComposing`                                                      |
| `beforeinput`, `input`                  | `inputType`, `data` (string or null), `isComposing`, `viaKey`, `target` (selector path)               |
| `compositionstart`, `compositionupdate`, `compositionend` | `data`                                                               |
| `error`                                 | `source` (`window`, `unhandledrejection`, `console` or `element`), `message`                           |

A press's `target` is `{anchor, dx, dy, w, h}`: the name the recorder's `anchor` option gave the element, the press's offset from the element's top left corner, and the element's size, all in CSS px. A mouse or pen `down` has `clicks`, its place in a click series as the browser counted it (`mousedown`'s `detail`: 2 for the second press of a double click), unless the page cancelled the press's mouse events. `keyCode` 229 marks a key an IME consumed. `viaKey` is true when a real key press is behind the input, so replaying that key produces it again.

Selector paths are an element's `#id` when it has one, otherwise a chain of `tag:nth-child(n)` up to the nearest ancestor with an id.

## Validating a file

`parseRecording(json)` takes parsed JSON and returns it as a `Recording`, or throws an error naming the first field that is wrong:

```ts
import {parseRecording} from '@appulsauce/page-replay/format';

try {
  parseRecording(JSON.parse('{"version": 2}'));
} catch (error) {
  console.error(error); // recording: version 2 is not 1
}
```

It checks the version, every header field's type, and each event's type, fields and time, which must never go backwards. Unknown event types are rejected, so a file from another tool or a later version fails loudly instead of replaying half.

`isPointerEvent(e)` and `isErrorEvent(e)` narrow a `RecEvent` to those kinds.

## Versions

`RECORDING_VERSION` is 1. It changes only when the shape changes incompatibly. Optional additions, such as a press's `target` and `clicks` and `error` events, keep the version: recordings without them are still version 1 and parse as before. A parser from before those additions rejects a recording that uses them, since it does not know the event type.

The command line also accepts a recording wrapped in a replay ticket, `{"kind": "page-replay", "recording": {...}}`, and replays the recording inside it.
