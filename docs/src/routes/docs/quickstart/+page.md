---
title: Quickstart
description: Record a session in a page, save it to disk, and play it back into a fresh browser.
---

# Quickstart

This page goes through the whole loop once: a person uses a page while the recorder runs, the recording is saved as a JSON file, and the replayer plays it into a new browser, where the bug can be watched, screenshotted or tested.

## 1. Record in the page

Create a recorder and start it. Here a pair of keys starts and stops it; a button works as well.

```ts
import {createRecorder, saveRecording} from '@appulsauce/page-replay/recorder';

const recorder = createRecorder({storagePrefixes: ['app:']});

addEventListener('keydown', (e) => {
  if (e.key !== 'F9') return;
  if (!recorder.isRecording()) {
    recorder.start();
    return;
  }
  void saveRecording(recorder.stop(), {endpoint: '/__recordings'}).then(
    (where) => {
      console.info(`recording saved: ${where}`);
    }
  );
});
```

`storagePrefixes` keeps the `localStorage` and `sessionStorage` entries whose keys start with `app:` in the recording, so the replay starts with the same stored state. Without it no storage is kept.

## 2. Save the recording

`saveRecording` posts the recording to `endpoint`. When nothing answers there, it downloads the recording as a file instead, so step 1 works without a server. To have recordings land in a folder of the project, serve `recordingsHandler` at that path from the dev server:

```ts
import {createServer} from 'node:http';

import {recordingsHandler} from '@appulsauce/page-replay';

const save = recordingsHandler({dir: 'recordings'});

createServer((req, res) => {
  if (req.url === '/__recordings') {
    void save(req, res);
    return;
  }
  // ... serve the app
}).listen(5173);
```

In Vite, the same handler goes into `server.middlewares.use('/__recordings', ...)` from a small plugin. The handler checks the request and the recording before it writes anything; [Recorder](/docs/guide/recorder#saving-a-recording) says what it accepts.

## 3. Replay it

With the app served at `http://127.0.0.1:5173`, play the recording into a visible Chromium:

```bash
pnpm exec replay recordings/rec-2026-12-05T12-00-00-000Z-a1b2c3.json \
  --url http://127.0.0.1:5173 --headed
```

The replayer opens a page at the recording's starting state (viewport, device pixel ratio, touch support, storage, URL and scroll), plays every event at its recorded time through Playwright's real input, and prints a JSON summary of what it played and what it skipped.

The same from a script or a test:

```ts
import {readFile} from 'node:fs/promises';

import {openRecording, parseRecording, replay} from '@appulsauce/page-replay';
import {chromium} from 'playwright';

const json: unknown = JSON.parse(await readFile('recordings/bug.json', 'utf8'));
const rec = parseRecording(json);

const browser = await chromium.launch();
const {page} = await openRecording(browser, rec, {
  baseUrl: 'http://127.0.0.1:5173',
});
const result = await replay(page, rec);
await page.screenshot({path: 'after-replay.png'});
await browser.close();

console.info(result.applied, result.skipped, result.errors.same);
```

## Next

- [Recorder](/docs/guide/recorder) lists what is recorded and what is kept out of a recording.
- [Replay](/docs/guide/replay) explains how events are played and what the result counts.
- [Performance HUD](/docs/guide/perf-hud) adds a frame-time overlay to the same page.
