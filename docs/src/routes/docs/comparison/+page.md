---
title: How it compares
description: page-replay next to Chrome's Recorder panel, Playwright's test generator, Selenium IDE, rrweb and Replay, from what their own docs say.
---

<script lang="ts">
  import Note from '#lib/components/Note.svelte';
</script>

# How it compares

Several tools record what someone does in a page and play it back. page-replay 0.1.0 records raw input (pointer moves, presses, wheel, keys, text input and IME composition, each with its time) from a script inside the page, and plays it back through Playwright's input in Chromium or Firefox at the recorded pace. It is built to reproduce a session as it happened, for example to see whether a slow interaction is still slow or a session still hits the same errors; it does not write readable, editable tests.

<Note>

Everything this page says about another tool is quoted or closely paraphrased from that tool's own documentation, at the version, commit or date given in [Sources](#sources), and was not checked by running the tool. Tools change: a feature these docs do not mention may exist in another version, or be documented elsewhere. Where a sentence is our own reading rather than what the docs say, it is marked as such.

</Note>

| Tool | What its docs say it records | How its docs say it plays back |
| --- | --- | --- |
| page-replay 0.1.0 | raw input events with their times, from a script in the page | through Playwright's input in Chromium or Firefox, at the recorded times divided by `speed` |
| Chrome DevTools Recorder | steps such as `click`, `change`, `keyDown` and `scroll`, each finding its element through selectors | in the Recorder panel, "as fast as it can" by default; exported recordings with `@puppeteer/replay` |
| Playwright test generator | "your actions", written out as test code with locators | not described on the page we read |
| Selenium IDE | the elements it interacts with, with "multiple locators for each element" | "playback" that tries the other locators when one fails |
| rrweb | a DOM snapshot, then "all HTML state changes (mutations) and user interactions" | a rebuilt DOM in a sandboxed iframe, with no JavaScript run; a `speed` ratio, default 1 |
| Replay | "a deterministic runtime recording" of a test run in Replay Browser | inspected for debugging, not played back as input |

## Chrome DevTools Recorder

The Recorder is a DevTools panel in Chrome. Its overview says: "Use the Recorder panel to record, measure, and edit user flows", and that a flow can be exported "as a JSON file or in multiple Puppeteer formats".

What its reference says about a recording:

- A step's type is one of "click, doubleClick, hover, (input) change, keyUp, keyDown, scroll, close, navigate (to a page), waitForElement, waitForExpression, or setViewport". A `change` step's `value` is the field's "Final value"; a `click` step's `offsetX` and `offsetY` are relative to the element's content box.
- Steps find their element through selectors (CSS, ARIA, text, XPath, or ones that pierce shadow DOM), and `data-*` test attributes such as `data-testid` are tried first.
- It says "the Recorder doesn't automatically capture hover events because this pollutes the recording and not all such events are useful"; hover steps can be added by hand.
- "By default, the Recorder replays the user flow as fast as it can", with Slow, Very slow and Extremely slow as the other speeds. A step can fail after "the default timeout of 5000 milliseconds", which is adjustable.
- Exported recordings run outside DevTools with `@puppeteer/replay` 4.0.2, whose README lists converters to Cypress, Nightwatch and WebdriverIO tests.

How page-replay 0.1.0 differs, against those docs:

- page-replay's recorder is a library the page loads, so whoever uses the page records in their own browser; the Recorder, per its overview, is opened from DevTools.
- page-replay records every pointer move (and so every hover and drag path), wheel deltas, each key, touch points and IME composition. The reference lists no step type for pointer moves or IME composition. Whether a typed field also yields `keyDown`/`keyUp` steps next to its `change` step is not stated in the docs we read.
- page-replay plays each event at its recorded time. The docs we read describe no option to replay at the recorded pace, only "as fast as it can" and slower settings.
- page-replay aims presses at the recorded coordinates, or at an element you name with `anchor` ([Surviving a layout change](/docs/guide/recorder#surviving-a-layout-change)). The Recorder aims through selectors and its reference calls `data-*` selectors "more resilient". Our reading, not measured: selectors are likely to find an element after a layout change more often than coordinates, while coordinates keep a gesture's exact path.

## Firefox

The index of the [Firefox DevTools user docs](https://firefox-source-docs.mozilla.org/devtools-user/index.html), read on 2026-12-05, lists no tool that records or replays input. Selenium IDE's site, for one, offers a Firefox download of its extension. page-replay's recorder is a script in the page, so it runs in Firefox as in other browsers, and its replayer drives Firefox through Playwright; its own tests record and replay in Chromium and Firefox.

## Playwright test generator

Playwright's [test generator](https://playwright.dev/docs/codegen) page (the stable docs, read 2026-12-05, when Playwright's latest release on npm was 1.65.2) says it will "record your actions and generate the test code", choosing "the best locator, prioritizing role, text and test id locators". It can add assertions on visibility, text and values, and record under an emulated viewport, device, colour scheme, geolocation, language or time zone. The page does not say whether pointer moves or the time between actions are recorded. page-replay uses Playwright's input to play its recordings back, but records with its own script in the page.

## Selenium IDE

The [Selenium IDE](https://www.selenium.dev/selenium-ide/) site (read 2026-12-05; the latest GitHub release then was v4.1.0-beta.3) calls it "Open source record and playback test automation for the web", offers it for Chrome and Firefox, and says it "records multiple locators for each element it interacts with. If one locator fails during playback, the others will be tried until one is successful." That page does not say what kinds of input are recorded or whether timing is kept.

## rrweb

[rrweb](https://github.com/rrweb-io/rrweb/blob/15f2a02c452ad121570e6624d70e983bc21a6155/README.md) (commit `15f2a02`, `@rrweb/record` 2.3.1) is "record and replay the web". Like page-replay it records from a script in the page, but its README says it records a snapshot of the DOM and then "all HTML state changes (mutations) and user interactions", and its replay rebuilds that DOM to show a "session replay". Its [sandbox notes](https://github.com/rrweb-io/rrweb/blob/15f2a02c452ad121570e6624d70e983bc21a6155/docs/sandbox.md) say: "we will not execute any JavaScript in the recorded page during replay", rebuilding the DOM in a sandboxed iframe instead.

page-replay keeps no DOM: it plays input into the running app, which does its own work again. Our reading of the two designs: an rrweb recording can be watched later without the app, while a page-replay recording needs the app served and started from the same state, but can show what the current build does with the same input.

## Replay

[Replay](https://docs.replay.io/)'s docs (read 2026-12-05) describe Replay QA: an agent explores an app, and test runs in Replay Browser "capture a deterministic runtime recording of what happened", which can be handed to a coding agent to "inspect the console, code, and network traffic". From those docs, it records one run for debugging rather than input to play into another build. page-replay records no network traffic, so a replay gets whatever the server returns at the time.

## Sources

Read on 2026-12-05. Copies of each page were kept with their SHA-256 sums.

- Chrome DevTools: [Recorder panel overview](https://developer.chrome.com/docs/devtools/recorder/overview), last updated 2024-07-15, and [Recorder features reference](https://developer.chrome.com/docs/devtools/recorder/reference), last updated 2024-09-30.
- `@puppeteer/replay` 4.0.2: [README at commit `705d781`](https://github.com/puppeteer/replay/blob/705d78164c8967cd7e8ef89a66c87853de309242/README.md).
- Firefox: [Firefox DevTools user docs](https://firefox-source-docs.mozilla.org/devtools-user/index.html), built from the Firefox source tree.
- Playwright: [Test generator](https://playwright.dev/docs/codegen), stable docs; latest npm release 1.65.2.
- Selenium IDE: [selenium.dev/selenium-ide](https://www.selenium.dev/selenium-ide/); latest GitHub release v4.1.0-beta.3.
- rrweb: [README](https://github.com/rrweb-io/rrweb/blob/15f2a02c452ad121570e6624d70e983bc21a6155/README.md) and [sandbox notes](https://github.com/rrweb-io/rrweb/blob/15f2a02c452ad121570e6624d70e983bc21a6155/docs/sandbox.md) at commit `15f2a02`; `@rrweb/record` 2.3.1.
- Replay: [docs.replay.io](https://docs.replay.io/).
