set shell := ["bash", "-eu", "-o", "pipefail", "-c"]

# List recipes
default:
    @just --list

# --- Development setup ---

# Install dependencies (frozen lockfile)
install:
    pnpm install --frozen-lockfile

# Download the Chromium and Firefox builds Playwright drives (needed once per Playwright version)
browsers:
    pnpm exec playwright install chromium firefox

# --- Library ---

# Compile src/ to dist/ with tsc
build:
    pnpm build

# Type-check the sources and the tests
typecheck:
    pnpm typecheck

# Lint with ESLint (typescript-eslint strict, sonarjs, unicorn, security)
lint:
    pnpm lint

# Fix what ESLint can fix
fmt:
    pnpm lint:fix

# Run the unit and end-to-end tests (headless Chromium and Firefox)
[positional-arguments]
test *args:
    pnpm exec vitest run "$@"

# Re-run the tests on change
test-watch:
    pnpm test:watch

# --- Replay ---

# Play a recording into a page: just replay REC.json --url http://127.0.0.1:5173 [--browser firefox]
[positional-arguments]
replay recording *args: build
    node dist/cli.js "$@"

# The project's own semgrep rules (.semgrep/: replay code never fires synthetic events), with their planted cases
semgrep:
    semgrep --metrics=off --quiet --error --config .semgrep/replay.yml src
    semgrep --metrics=off --quiet --test --config .semgrep/replay.yml .semgrep/replay.ts

# Copy-paste duplication in src/ and test/ (threshold 0)
dup:
    pnpm exec jscpd --config .jscpd.json --silent

# --- Docs ---

# Serve the docs site with live reload (builds the library first)
docs: install
    pnpm --dir docs run dev

# Type-check, lint and build the docs site
check-docs:
    pnpm --dir docs run check
    pnpm --dir docs run lint
    pnpm --dir docs run build

# Build the docs site as GitHub Pages serves it (under /page-replay)
docs-build-pages:
    BASE_PATH=/page-replay pnpm --dir docs run build

# Preview the built docs site
docs-preview:
    pnpm --dir docs run preview

# --- Combined ---

# Everything the pre-push hook runs: lint, types, semgrep, duplication, tests, build, docs
check: lint typecheck semgrep dup test build check-docs
