import {realpath} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import adapter from '@sveltejs/adapter-static';
import {sveltekit} from '@sveltejs/kit/vite';
import {vitePreprocess} from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import {escapeSvelte, mdsvex, type MdsvexOptions} from 'mdsvex';
import rehypeSlug from 'rehype-slug';
import type {PreprocessorGroup} from 'svelte/compiler';
import type {Root} from 'hast';
import {visit} from 'unist-util-visit';
import {defineConfig} from 'vite';

import {highlight} from './highlight.ts';
import site from './src/lib/site.json' with {type: 'json'};

const root = path.dirname(fileURLToPath(import.meta.url));

// SvelteKit wants `paths.base` empty or root-relative. BASE_PATH comes from
// the Pages workflow; a malformed value fails here instead of shipping a site
// whose links all break.
function basePath(): '' | `/${string}` {
  if (process.argv.includes('dev')) return '';
  const base = process.env['BASE_PATH'] ?? '';
  if (base === '' || base.startsWith('/')) return base as '' | `/${string}`;
  throw new Error(
    `BASE_PATH must be empty or start with "/", got ${JSON.stringify(base)}`
  );
}

const BASE = basePath();

/**
 * Markdown links are written from the site root (`/docs/quickstart`);
 * this puts the base path in front, so they work when the site is served
 * from a subfolder. The prerender crawl fails the build on any that break.
 */
function prefixLinks(tree: Root): void {
  visit(tree, 'element', (node) => {
    const href = node.properties['href'];
    if (typeof href === 'string' && /^\/(?!\/)/.test(href)) {
      node.properties['href'] = `${BASE}${href}`;
    }
  });
}

const rehypeBaseLinks = () => prefixLinks;

/**
 * Puts each table in a box that scrolls sideways on its own, so a table
 * wider than a phone does not make the whole page scroll. The table keeps
 * `display: table` (and its semantics); only the wrapper scrolls.
 */
function wrapTables(tree: Root): void {
  visit(tree, 'element', (node, index, parent) => {
    if (!parent || index === undefined || node.tagName !== 'table') return;
    parent.children[index] = {
      type: 'element',
      tagName: 'div',
      properties: {className: ['table-scroll']},
      children: [node],
    };
    return 'skip';
  });
}

const rehypeScrollTables = () => wrapTables;

const mdsvexOptions: MdsvexOptions = {
  extensions: ['.md'],
  highlight: {
    highlighter: async (code, lang, meta) =>
      `{@html \`${escapeSvelte(await highlight(code, lang, meta ? {meta} : {}))}\`}`,
  },
  rehypePlugins: [rehypeSlug, rehypeBaseLinks, rehypeScrollTables],
};

/**
 * mdsvex 0.12 puts a document's frontmatter in `<script context="module">`,
 * which Svelte 5 deprecates and warns about for every page; mdsvex 1.x writes
 * `<script module>` but changes its API (pngwn/MDsveX#857). This rewrites the
 * one tag mdsvex adds, after it runs; drop it with the move to mdsvex 1.
 */
const moduleScript = (): PreprocessorGroup => ({
  name: 'mdsvex-module-script',
  markup: ({content, filename}) =>
    filename?.endsWith('.md')
      ? {code: content.replace('<script context="module">', '<script module>')}
      : undefined,
});

// The library can be a workspace link that resolves outside this directory;
// the dev server only serves files under the roots it is told about.
const linked = [await realpath(path.join(root, 'node_modules', site.package))];

export default defineConfig({
  plugins: [
    tailwindcss(),
    sveltekit({
      extensions: ['.svelte', '.md'],
      preprocess: [vitePreprocess(), mdsvex(mdsvexOptions), moduleScript()],
      // Runes for the site's own components; packages compile as they ship.
      dynamicCompileOptions: ({filename}) =>
        filename.startsWith(path.join(root, 'src') + path.sep)
          ? {runes: true}
          : undefined,
      adapter: adapter({
        pages: 'build',
        assets: 'build',
        fallback: '404.html',
        strict: true,
      }),
      paths: {base: BASE},
      prerender: {handleHttpError: 'fail', handleMissingId: 'fail'},
    }),
  ],
  server: {
    port: site.devPort,
    fs: {allow: [root, ...linked]},
  },
});
