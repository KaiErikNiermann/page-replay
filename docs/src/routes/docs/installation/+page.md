---
title: Installation
description: Install the package and the browsers Playwright drives, and pick the entry point for each side.
---

<script lang="ts">
  import Note from '#lib/components/Note.svelte';
</script>

# Installation

page-replay is a development dependency: it records and replays during debugging and testing, and nothing of it needs to ship to production.

```bash
pnpm add -D @appulsauce/page-replay
```

npm and yarn work the same way. The package depends on `playwright`, which the replayer drives. Playwright needs its own browser builds, downloaded once per Playwright version:

```bash
pnpm exec playwright install chromium firefox
```

Chromium and Firefox are the two engines the replayer supports; WebKit is not driven.

## Entry points

The package has two sides that never import each other: browser code that runs in the page being debugged, and Node code that opens a browser and plays recordings into it. Each has its own entry point, so a page bundles only what it uses.

| Import                                  | Runs in | Holds                                                                           |
| --------------------------------------- | ------- | ------------------------------------------------------------------------------- |
| `@appulsauce/page-replay/recorder`      | browser | `createRecorder`, `saveRecording`                                               |
| `@appulsauce/page-replay/perf-hud`      | browser | `attachPerfHud`                                                                 |
| `@appulsauce/page-replay/perf-hud.css`  | browser | the overlay's stylesheet, one `@layer components`                               |
| `@appulsauce/page-replay/format`        | either  | the recording types, `RECORDING_VERSION` and `parseRecording`; no DOM, no Node |
| `@appulsauce/page-replay`               | Node    | `openRecording`, `replay`, `recordingsHandler`, snapshots, and the format again |

The package also installs a command, `replay` (also named `page-replay`), which is described in [Command line](/docs/guide/cli).

## Bundling the browser parts

The browser entry points have no side effects on import: nothing touches the page until `createRecorder(...).start()` or `attachPerfHud()` is called. Any bundler takes them as they are. To add them to a page that has no build step, bundle them into one script with esbuild:

```bash
pnpm exec esbuild debug.ts --bundle --format=iife --target=es2020 --outfile=debug.js
```

where `debug.ts` imports the recorder and the HUD and wires them to the page. The package's own tests check that both browser entry points bundle this way and define only their exports when evaluated with no DOM.

<Note>

The Node entry point imports `playwright` and `node:` modules, so it cannot be bundled for a browser. A page that needs the recording types imports them from `@appulsauce/page-replay/format` instead.

</Note>
