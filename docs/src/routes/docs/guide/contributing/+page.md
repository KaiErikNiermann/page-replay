---
title: Contributing
description: Set up the repository, run the checks, and the rules replay code follows.
---

# Contributing

The repository holds the library at its root and this site in `docs/`, as one pnpm workspace. Every task has a recipe in the `Justfile`; `just` lists them.

## Setup

```bash
just install   # pnpm install --frozen-lockfile
just browsers  # Chromium and Firefox for Playwright, once per Playwright version
```

## Checks

`just check` runs everything the pre-push hook runs, in this order:

- `just lint`: ESLint with typescript-eslint strict, sonarjs, unicorn and security.
- `just typecheck`: `tsc` over the sources and the tests.
- `just semgrep`: the project's own rules in `.semgrep/replay.yml`, and their planted test cases.
- `just dup`: copy-paste detection with jscpd, at a threshold of 0.
- `just test`: the unit tests and the end-to-end tests, headless, in Chromium and Firefox.
- `just build`: compiles `src/` to `dist/`.
- `just check-docs`: type-checks, lints and builds this site.

`just test FILE` runs one test file, and `just test-watch` reruns on change.

## Tests

Unit tests cover the pure parts with no browser: the format validator, the planner that decides what is played, the timing with a fake clock, aiming at elements, the click counter and the recordings handler. The browser parts run in real browsers.

The end-to-end test records a session on a fixture page (`test/fixture/index.html`) by driving it with Playwright's real input, then replays the recording into a fresh page in both engines and compares the state the page ends in: typed text, click counts, scroll positions, restored storage, and that every event it saw was trusted. Its recordings are kept in `.scratch/e2e/` for a look afterwards.

## Rules for replay code

- Replay goes through the browser's input path only. `dispatchEvent` makes untrusted events that browsers and pages treat differently, so a semgrep rule fails the check on any use of it in `src/replay/` or the CLI.
- In the recorder, an event's element is `e.composedPath()[0] ?? e.target`, never `e.target` alone: for an event inside a shadow root, `e.target` is the host, and reading it let typing in a shadow-DOM password field into recordings once. A semgrep rule checks this too.
- `watchPageErrors` is sent into the replayed page as source text, so it must not use anything defined outside its own body.
- A change to the recording's shape that an older parser cannot read bumps `RECORDING_VERSION`; optional additions do not.

## This site

```bash
just docs              # live-reloading dev server, builds the library first
just docs-preview      # serve the last build
just docs-build-pages  # build as GitHub Pages serves it, under /page-replay
```

Pages are Markdown in `docs/src/routes/`, listed in `docs/src/lib/nav.ts`. TypeScript code blocks are type-checked against the built library, so a snippet that does not compile fails the build; a block that is deliberately not code takes `notwoslash` after its language. The API reference is generated from the library's doc comments.
