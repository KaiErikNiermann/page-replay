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
        summary:
          'A performance HUD, a recorder of real user input, and a replayer that plays it back through Playwright.',
      },
      {
        title: 'Installation',
        path: '/docs/installation',
        summary:
          'Install the package and its browsers, and pick the entry point for each side.',
      },
      {
        title: 'Quickstart',
        path: '/docs/quickstart',
        summary:
          'Record a session, save it to disk, and replay it into a fresh browser.',
      },
      {
        title: 'How it compares',
        path: '/docs/comparison',
        summary:
          "Next to Chrome's Recorder, Playwright codegen, Selenium IDE, rrweb and Replay.",
      },
    ],
  },
  {
    title: 'Guide',
    pages: [
      {
        title: 'Performance HUD',
        path: '/docs/guide/perf-hud',
        summary:
          'A frame-time overlay with app work per frame, long frames, heap and DOM size.',
      },
      {
        title: 'Recorder',
        path: '/docs/guide/recorder',
        summary:
          'What is recorded, what is kept out, and how recordings are saved.',
      },
      {
        title: 'Replay',
        path: '/docs/guide/replay',
        summary:
          'Playing a recording through real input: timing, skipped events, aiming and the result.',
      },
      {
        title: 'Recording format',
        path: '/docs/guide/recording-format',
        summary:
          "The recording's JSON, every event type, and validation with parseRecording.",
      },
      {
        title: 'Command line',
        path: '/docs/guide/cli',
        summary: 'The replay command, its options and its JSON output.',
      },
      {
        title: 'Page errors',
        path: '/docs/guide/page-errors',
        summary:
          "Record a session's errors and check whether a replay hits the same ones.",
      },
      {
        title: 'Contributing',
        path: '/docs/guide/contributing',
        summary:
          'Repository setup, the checks, and the rules replay code follows.',
      },
    ],
  },
  {
    title: 'Reference',
    pages: [
      {
        title: 'API reference',
        path: '/api',
        summary:
          'Every export of the four entry points, generated from the source.',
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
