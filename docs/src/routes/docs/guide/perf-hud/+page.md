---
title: Performance HUD
description: A frame-time overlay for any page, with the app's own work per frame, long animation frames, heap and DOM size.
---

<script lang="ts">
  import Note from '#lib/components/Note.svelte';
  import PerfHudDemo from '#lib/components/PerfHudDemo.svelte';
</script>

# Performance HUD

`attachPerfHud` adds an overlay in the manner of MangoHud to the page: frame rate, frame times and a frametime graph against the 60 Hz budget, the app's own work per frame, long animation frames, heap, DOM size and the GPU's name. It is meant to stay in a development build and be switched on when something feels slow.

```ts
import {attachPerfHud} from '@appulsauce/page-replay/perf-hud';

const hud = attachPerfHud();
```

and the stylesheet, from CSS or through the bundler:

```css
@import '@appulsauce/page-replay/perf-hud.css';
```

## Try it

This is the library's own overlay, running in this page. It is kept inside the box below rather than over the page; [Styling](#styling) says how.

<PerfHudDemo />

## Showing and hiding it

The overlay starts hidden, and shows when any of these asks for it:

- Shift+F12 (MangoHud's key) toggles it. Pass `key: {key: 'F10'}` for another key, or `key: null` for none.
- A `?hud` query parameter in the page's URL shows it on load.
- `hud.show(true)`, `hud.show(false)` and `hud.toggle()` from code.
- A checkbox passed as `checkbox` is kept in step with it, and toggles it when clicked.

The choice is remembered per viewer in `localStorage` under `storageKey` (default `perf-hud`), so a reload keeps the overlay shown. `hud.shown` says whether it is shown now, and `hud.detach()` removes the overlay and its listeners.

While hidden, the overlay runs nothing: its `requestAnimationFrame` loop and its long-frame observer start when it is shown and stop when it is hidden.

## The rows

| Row  | Shows                                                                                                      |
| ---- | ---------------------------------------------------------------------------------------------------------- |
| GPU  | the renderer's name as WebGL reports it, then a note that no web API gives GPU utilisation                 |
| CPU  | the app's own work per frame and its share of wall time, from `hud.record` (see below)                     |
| LoAF | long animation frames in the last 10 s and their total blocking time                                       |
| RAM  | the JS heap used and its limit                                                                             |
| DOM  | the number of elements in the document, and the device memory where the browser reports it                |
| FPS  | frames in the last second and their mean frame time                                                        |
| FT   | the 1% low frame rate (from the 99th-percentile frame time of about the last 5 s) and the worst frame time of the last second |

The graph between FPS and FT plots about the last 300 frame times, up to 50 ms, with a line at 16.7 ms.

The text and the graph are redrawn four times a second rather than every frame: a canvas redrawn every frame cost Firefox's software compositor most of its frames, which made the overlay measure its own cost.

<Note tone="warn">

The LoAF and heap rows rely on Chromium-only APIs (`long-animation-frame` entries and `performance.memory`). In Firefox and Safari they say "n/a in this browser". The GPU name is coarse or masked outside Chromium.

</Note>

## The app's own work

No web API reports how busy the CPU is, so the CPU row shows what the app tells it. Measure the work of a frame and pass its duration to `record`:

```ts
import {attachPerfHud} from '@appulsauce/page-replay/perf-hud';

declare function step(): void;
// ---cut---
const hud = attachPerfHud();

function frame(): void {
  const t0 = performance.now();
  step();
  hud.record(performance.now() - t0);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
```

`record` does nothing while the overlay is hidden, so it can stay in the frame loop.

## App counters

`stats` adds rows of the app's own: a function returning `[label, value]` pairs, read four times a second.

```ts
import {attachPerfHud} from '@appulsauce/page-replay/perf-hud';

declare const scene: {readonly nodes: readonly unknown[]; readonly dirty: number};
// ---cut---
attachPerfHud({
  stats: () => [
    ['nodes', String(scene.nodes.length)],
    ['dirty', String(scene.dirty)],
  ],
});
```

## Styling

`perf-hud.css` puts every rule in one `@layer components`, and every value is a `--hud-*` custom property on `.perf-hud`: colours per row kind (`--hud-fps`, `--hud-cpu`, `--hud-gpu`, `--hud-ram`, `--hud-app`), the graph's `--hud-line` and `--hud-budget`, `--hud-font`, `--hud-size`, `--hud-w`, `--hud-inset`, `--hud-graph-h` and the rest. Rebind them to the project's tokens in one place:

```css
.perf-hud {
  --hud-font: var(--font-mono);
  --hud-size: 0.8125rem;
  --hud-inset: 12px;
}
```

The overlay is fixed over the viewport's top-start corner and takes no pointer input. Inside an element with `contain: layout` (or `paint`), it is fixed to that element instead, which is how the demo above keeps it in its box. It has `z-index: 1`; to keep it above the page's own stacking contexts, give the page's root `isolation: isolate` or append the overlay outside it (`parent`), rather than raising `--hud-z`.
