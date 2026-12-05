<!--
  The performance HUD, live: the library's own overlay, attached inside a
  stage rather than over the page. The stage is the overlay's containing
  block (`contain`), so the fixed overlay stays in it. A dot moved by
  requestAnimationFrame shows dropped frames as stutter; the slider spends
  that many ms of busy work in each frame and reports it to `hud.record`,
  which is what the CPU row shows. The work runs only while the stage is
  on screen, so the slider cannot slow the rest of the page.
-->
<script lang="ts">
  import '@appulsauce/page-replay/perf-hud.css';
  import {attachPerfHud, type PerfHud} from '@appulsauce/page-replay/perf-hud';

  /** Upper end of the work slider, ms per frame: past two 60 Hz budgets. */
  const MAX_WORK_MS = 40;
  /** One sweep of the dot across its track, ms. */
  const SWEEP_MS = 2000;

  let stage: HTMLElement | undefined = $state();
  let track: HTMLElement | undefined = $state();
  let dot: HTMLElement | undefined = $state();
  let shown: HTMLInputElement | undefined = $state();
  let workMs = $state(0);

  const STORAGE_KEY = 'page-replay-docs-hud';

  /** Whether the reader has shown or hidden the HUD here before. */
  function hasStoredChoice(): boolean {
    try {
      return localStorage.getItem(STORAGE_KEY) !== null;
    } catch {
      // Storage blocked: no choice was kept.
      return false;
    }
  }

  $effect(() => {
    if (!stage || !track || !dot || !shown) return;
    // Read before attaching: attachPerfHud stores the state it starts in.
    const wasChosen = hasStoredChoice();
    const hud: PerfHud = attachPerfHud({
      parent: stage,
      checkbox: shown,
      storageKey: STORAGE_KEY,
      stats: () => [['work', `${String(workMs)} ms/frame`]],
    });
    // A demo shows itself, unless the reader hid it before.
    if (!wasChosen) hud.show(true);

    let raf = 0;
    let isVisible = false;
    const frame = (now: number): void => {
      raf = requestAnimationFrame(frame);
      const t0 = performance.now();
      while (performance.now() - t0 < workMs) {
        // Busy work on purpose: this is the load the HUD is shown measuring.
      }
      if (workMs > 0) hud.record(performance.now() - t0);
      const span = (track?.clientWidth ?? 0) - (dot?.offsetWidth ?? 0);
      const phase = (now % SWEEP_MS) / SWEEP_MS;
      const x = span * (1 - Math.abs(2 * phase - 1));
      dot?.style.setProperty('translate', `${x.toFixed(1)}px 0`);
    };
    const seen = new IntersectionObserver(([entry]) => {
      const isNowVisible = entry?.isIntersecting ?? false;
      if (isNowVisible === isVisible) return;
      isVisible = isNowVisible;
      if (isVisible) raf = requestAnimationFrame(frame);
      else cancelAnimationFrame(raf);
    });
    seen.observe(stage);

    return () => {
      seen.disconnect();
      cancelAnimationFrame(raf);
      hud.detach();
    };
  });
</script>

<figure class="flex flex-col gap-3">
  <div
    bind:this={stage}
    class="hud-stage flex min-h-(--hud-stage-height) flex-col justify-end rounded-md border border-edge bg-raised p-4"
  >
    <div bind:this={track} class="hud-track">
      <span bind:this={dot} class="block size-3 rounded-full bg-accent"></span>
    </div>
  </div>
  <div class="flex flex-wrap items-center gap-x-6 gap-y-2 font-ui text-sm">
    <label class="flex items-center gap-2 whitespace-nowrap">
      <input bind:this={shown} type="checkbox" class="accent-accent" />
      Show the HUD
    </label>
    <label class="flex flex-wrap items-center gap-2">
      <span class="whitespace-nowrap">Work per frame</span>
      <input
        type="range"
        min="0"
        max={MAX_WORK_MS}
        step="1"
        bind:value={workMs}
        class="accent-accent"
      />
      <output class="min-w-(--hud-output-width) text-ink-dim tabular-nums">
        {workMs} ms
      </output>
    </label>
  </div>
  <figcaption class="text-sm text-ink-dim">
    Raise the work past 16 ms and the FPS row falls, the CPU row rises and the
    dot stutters. Shift+F12 toggles the HUD too.
  </figcaption>
</figure>

<style>
  .hud-stage {
    /* The overlay is position: fixed; containment makes this box its
       containing block, so it sits in the stage instead of on the page. */
    contain: layout paint;
    isolation: isolate;
  }

  .hud-stage :global(.perf-hud) {
    --hud-font: var(--font-mono);
    --hud-inset: var(--space-2);
    /* The library caps it at the viewport; in here, at the stage, whose
       padding box is the overlay's containing block. */
    --hud-w: min(var(--hud-demo-width), 100% - 2 * var(--hud-inset));
  }

  .hud-track {
    border-block-start: var(--hairline);
    padding-block-start: var(--space-2);
  }
</style>
