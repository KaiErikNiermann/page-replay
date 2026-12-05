/**
 * Every page of the site, in reading order. The sidebar, the page titles,
 * the previous/next links and the search palette all read this list.
 */

export interface NavPage {
  readonly title: string;
  /** Route without the base path, as `resolve()` takes it. */
  readonly path: string;
  /** One line for the palette and the overview cards. */
  readonly summary: string;
}

export interface NavSection {
  readonly title: string;
  readonly pages: readonly NavPage[];
}

export const NAV: readonly NavSection[] = [
  {
    title: 'Getting started',
    pages: [
      {
        title: 'Introduction',
        path: '/',
        summary: 'Placeholder: content to come.',
      },
      {
        title: 'Installation',
        path: '/docs/installation',
        summary: 'Placeholder: content to come.',
      },
      {
        title: 'Quickstart',
        path: '/docs/quickstart',
        summary: 'Placeholder: content to come.',
      },
    ],
  },
  {
    title: 'Guide',
    pages: [
      {
        title: 'Performance HUD',
        path: '/docs/guide/perf-hud',
        summary: 'Placeholder: content to come.',
      },
      {
        title: 'Recorder',
        path: '/docs/guide/recorder',
        summary: 'Placeholder: content to come.',
      },
      {
        title: 'Replay',
        path: '/docs/guide/replay',
        summary: 'Placeholder: content to come.',
      },
      {
        title: 'Recording format',
        path: '/docs/guide/recording-format',
        summary: 'Placeholder: content to come.',
      },
      {
        title: 'Command line',
        path: '/docs/guide/cli',
        summary: 'Placeholder: content to come.',
      },
      {
        title: 'Page errors',
        path: '/docs/guide/page-errors',
        summary: 'Placeholder: content to come.',
      },
      {
        title: 'Contributing',
        path: '/docs/guide/contributing',
        summary: 'Placeholder: content to come.',
      },
    ],
  },
  {
    title: 'Reference',
    pages: [
      {
        title: 'API reference',
        path: '/api',
        summary: 'Placeholder: content to come.',
      },
    ],
  },
];

export const PAGES: readonly (NavPage & {readonly section: string})[] =
  NAV.flatMap((section) =>
    section.pages.map((page) => ({...page, section: section.title}))
  );

/** The page at `path`, ignoring a trailing slash. */
export function pageAt(path: string) {
  const bare = path.length > 1 ? path.replace(/\/$/, '') : path;
  return PAGES.find((page) => page.path === bare);
}
