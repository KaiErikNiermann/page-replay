<!--
  Draws every `mermaid` fence on the page. highlight.ts leaves each one as a
  figure holding its source; this draws them after every navigation, and again
  in the other colours when the theme changes. Mermaid loads only on a page
  that has a diagram.
-->
<script lang="ts">
  import {afterNavigate} from '$app/navigation';

  import {drawDiagrams} from '#lib/mermaid.ts';
  import {theme} from '#lib/theme.svelte.ts';

  let visits = $state(0);
  afterNavigate(() => {
    visits += 1;
  });

  $effect(() => {
    if (visits === 0) return;
    void drawDiagrams(theme.dark);
  });
</script>
