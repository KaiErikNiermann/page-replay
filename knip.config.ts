/**
 * knip: unused files, exports and dependencies. The docs import components
 * from Markdown pages and fonts from CSS, which knip does not read by itself.
 */
import type { KnipConfig } from "knip";

/** The script blocks of a Markdown (mdsvex) page: where its imports are. */
const mdScripts = (text: string): string =>
  [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\b[^>]*>/gi)].map((m) => m[1] ?? "").join("\n");

/** CSS `@import`s and `@plugin`s as JS imports, so their packages count as used. */
const cssImports = (text: string): string =>
  [...text.matchAll(/@(?:import|plugin)\s+['"]([^'"]+)['"]/g)].map((m) => `import "${m[1] ?? ""}";`).join("\n");

const config: KnipConfig = {
  workspaces: {
    ".": {
      entry: [
        "src/index.ts",
        "src/format.ts",
        "src/recorder/index.ts",
        "src/perf-hud/index.ts",
        "src/cli.ts",
        // The Bombadil explorer: run by vitest.bombadil.config.ts, and its spec loaded by the bombadil binary.
        "test/bombadil/explore.check.ts",
        "test/bombadil/spec.ts",
      ],
      project: ["src/**/*.ts", "test/**/*.ts"],
      // Run as a binary through pnpm exec, never imported.
      ignoreDependencies: ["jscpd"],
    },
    docs: {
      // markdown.ts is named as a string in vite.config.ts (mdsvex `components`), not imported.
      entry: ["src/routes/**/*.{svelte,ts,md}", "highlight.ts", "src/lib/markdown.ts"],
      project: ["src/**/*.{ts,svelte,css,md}", "*.ts"],
      // The docs' semgrep runs from a Poetry venv (docs/.lint).
      ignoreBinaries: ["poetry"],
      // Used by twoslash in the pages' code blocks and by vite.config.ts, never imported by the site.
      ignoreDependencies: ["@appulsauce/page-replay"],
    },
  },
  compilers: { md: mdScripts, css: cssImports },
  // docs/tsconfig.json extends SvelteKit's generated base ($app/tsconfig), not a package.
  ignoreIssues: { "docs/tsconfig.json": ["unlisted"] },
};

export default config;
