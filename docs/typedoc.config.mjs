// TypeDoc reads the library's TypeScript API (functions, interfaces, types)
// into JSON for the API reference page: one module per entry point in the
// package's `exports` map.
/** @type {Partial<import('typedoc').TypeDocOptions>} */
export default {
  entryPoints: [
    '../src/index.ts',
    '../src/format.ts',
    '../src/recorder/index.ts',
    '../src/perf-hud/index.ts',
  ],
  tsconfig: '../tsconfig.json',
  outputs: [{name: 'json', path: 'src/lib/api/typedoc.json'}],
  readme: 'none',
  excludePrivate: true,
  excludeProtected: true,
  excludeInternal: true,
  excludeExternals: true,
  // Links to the source on GitHub, at the default branch: set explicitly so
  // the build does not depend on which remote the checkout has.
  disableGit: true,
  basePath: '..',
  gitRevision: 'main',
  sourceLinkTemplate:
    'https://github.com/KaiErikNiermann/page-replay/blob/{gitRevision}/src/{path}#L{line}',
  // `aimPoint`'s result names a `Box` type the package does not export; the
  // signature text spells it out anyway.
  validation: {notExported: false},
  treatWarningsAsErrors: true,
};
