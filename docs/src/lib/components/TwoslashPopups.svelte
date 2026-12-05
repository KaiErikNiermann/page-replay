<!--
  Hover types for twoslash code blocks. Twoslash draws each popup inside
  its <pre>, which scrolls sideways and so clips anything that leaves it;
  twoslash-hub's client shows a copy of the hovered token's popup in a
  fixed layer instead, and keeps it on its token while the page or the
  block scrolls. The layer lives outside this component, so its styles
  are global.
-->
<script lang="ts">
  import {attachTwoslashPopups} from '@appulsauce/twoslash-hub/client';

  $effect(() => attachTwoslashPopups());
</script>

<style>
  :global(.twoslash-floating) {
    position: fixed;
    z-index: 15;
    max-inline-size: min(40rem, 100vi - 1rem);
  }

  :global(.twoslash-floating[hidden]) {
    display: none;
  }

  :global(.twoslash-floating .twoslash-popup-container) {
    position: static;
    opacity: 1;
    max-inline-size: 100%;
    transform: none;
    pointer-events: auto;
  }

  /* Sizes are set, never relative: twoslash's own sheet draws the docs at
     0.8em of the code, which came to 11px. The type reads like the code
     blocks (mono, --text-sm); the docs like body text at the same size.
     A signature wider than the viewport wraps, keeping its indentation,
     rather than running off the screen on a phone. */
  :global(.twoslash-floating .twoslash-popup-code) {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-family: var(--font-mono);
    font-size: var(--text-sm);
    line-height: var(--text-sm--line-height);
  }

  :global(.twoslash-floating .twoslash-popup-docs) {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    font-family: var(--font-body);
    font-size: var(--text-sm);
    line-height: var(--text-sm--line-height);
  }

  :global(.twoslash-floating .twoslash-popup-docs code) {
    font-family: var(--font-mono);
    font-size: var(--code-size);
  }

  /* The JSDoc tags: where the library tags its comments, these are
     long lists the API page already shows. */
  :global(.twoslash-floating .twoslash-popup-docs-tags) {
    display: none;
  }

  :global(pre .twoslash-popup-container) {
    display: none;
  }
</style>
