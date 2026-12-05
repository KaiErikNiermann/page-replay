/**
 * The Markdown sources of the site's pages, read at build time by the search
 * index (for their headings) and the llms.txt files (for their text).
 */

/** Every Markdown page's source, keyed by its file path under /src/routes. */
const SOURCES = import.meta.glob<string>('/src/routes/**/+page.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

/** The file a route's Markdown lives in, as a key of the glob above. */
export const sourceFile = (path: string): string =>
  `/src/routes${path === '/' ? '' : path}/+page.md`;

/** A route's Markdown source, or undefined when the page is a Svelte file. */
export const sourceFor = (path: string): string | undefined =>
  SOURCES[sourceFile(path)];
