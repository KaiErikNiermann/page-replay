set shell := ["bash", "-eu", "-o", "pipefail", "-c"]

# The docs site's recipes (docs, docs-check, docs-lint-venv, ...), rendered
# from svelte-docs-template (.copier-answers.docs.yml).
import 'docs/docs.just'

# The repository on GitHub, named so gh never has to guess it.
repo := "KaiErikNiermann/page-replay"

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

# Search for record/replay mismatches with more generated sessions: just roundtrip 40 7 [chromium|firefox]
roundtrip runs="25" seed=`date +%s` engine="":
    ROUNDTRIP_RUNS="{{ runs }}" ROUNDTRIP_SEED="{{ seed }}" pnpm exec vitest run test/roundtrip.test.ts -t "{{ engine }}"

# Let Bombadil explore the witness page for TIME, then replay what it recorded (.scratch/bombadil/)
bombadil time="3m":
    BOMBADIL_TIME="{{ time }}" pnpm exec vitest run -c vitest.bombadil.config.ts

# --- Replay ---

# Play a recording into a page: just replay REC.json --url http://127.0.0.1:5173 [--browser firefox]
[positional-arguments]
replay recording *args: build
    node dist/cli.js "$@"

# The project's own semgrep rules (.semgrep/: replay code never fires synthetic events), with their planted cases; venv from docs-lint-venv
semgrep:
    EIO_BACKEND=posix poetry -P docs/.lint run semgrep --metrics=off --quiet --error --config .semgrep/replay.yml src
    EIO_BACKEND=posix poetry -P docs/.lint run semgrep --metrics=off --quiet --test --config .semgrep/replay.yml .semgrep/replay.ts

# Copy-paste duplication in src/ and test/ (threshold 0)
dup:
    pnpm exec jscpd --config .jscpd.json --silent

# Unused files, exports and dependencies (knip.config.ts)
unused:
    # docs/tsconfig.json extends SvelteKit's generated one, which a fresh checkout lacks.
    pnpm --dir docs exec svelte-kit sync
    pnpm exec knip

# --- Combined ---

# Everything the pre-push hook runs: lint, types, semgrep, duplication, unused code, tests, build, docs
check: lint typecheck semgrep dup unused test build docs-check

# --- Backlog board ---
#
# Tasks live in backlog/ (gitignored: local planning, not shared). The board is a fork of Backlog.md
# that adds a Graph view; it serves this project on port 6433 so it can run beside other projects'
# boards on the default 6420.

# Checkout of the Backlog.md fork that adds a Graph view to the web board (override: BACKLOG_BOARD_DIR)
board_dir := env("BACKLOG_BOARD_DIR", home_directory() / "Projects/ext-projects/Backlog.md")

# Build the board fork (needs bun 1.4.4); run again after pulling or editing the fork
board-build:
    cd {{ board_dir }} && bun install --frozen-lockfile --ignore-scripts && bun scripts/build.ts

# Open this project's Backlog board (LAN host + printed ?token= URL; `just board 6433 127.0.0.1` stays local)
board port="6433" host=env("BACKLOG_BOARD_HOST", ""):
    #!/usr/bin/env bash
    set -euo pipefail
    # On a non-loopback address the server refuses every request without a session token: open the
    # `?token=` URL it prints once per browser (it sets a cookie), or send `Authorization: Bearer
    # <token>`. The token is random per start; BACKLOG_BROWSER_TOKEN (16+ characters) keeps it across
    # restarts. Anyone who holds it can edit tasks, so treat the URL as a password.
    test -x {{ board_dir }}/dist/backlog || { echo "no build in {{ board_dir }}: run just board-build (or set BACKLOG_BOARD_DIR)" >&2; exit 1; }
    test -f backlog/config.yml || { echo "no backlog/ here: run {{ board_dir }}/dist/backlog init" >&2; exit 1; }
    host={{ quote(host) }}
    if [ -z "$host" ]; then
        # The source address of the default route, i.e. this machine's LAN address.
        host=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "src") { print $(i + 1); exit }}' || true)
        host=${host:-127.0.0.1}
    fi
    echo "board on http://$host:{{ port }} (open the ?token= URL printed below unless the host is 127.0.0.1)" >&2
    exec {{ board_dir }}/dist/backlog browser --port {{ port }} --host "$host" --no-open

# --- Versioning ---

# Show the current version
version:
    @just _version

# Internal: print the version from its source of truth
_version:
    @node -p "require('./package.json').version"

# Internal: write the version everywhere it lives (only package.json today)
_sync-versions version:
    #!/usr/bin/env bash
    set -euo pipefail
    npm version "{{ version }}" --no-git-tag-version --allow-same-version >/dev/null
    echo "Synced every version to {{ version }}"

# Internal: strip an optional leading 'v' and validate X.Y.Z[-pre] (prints it)
_normalize-version version:
    #!/usr/bin/env bash
    set -euo pipefail
    v="{{ version }}"
    v="${v#v}"
    if [[ ! "$v" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
      echo "error: invalid version '{{ version }}', expected X.Y.Z (a leading v is allowed)" >&2
      exit 1
    fi
    printf '%s' "$v"

# Internal: the next version for a bump kind (major | minor | patch)
_bumped kind:
    #!/usr/bin/env bash
    set -euo pipefail
    IFS='.' read -r major minor patch <<< "$(just _version | cut -d- -f1)"
    case "{{ kind }}" in
      major) echo "$((major + 1)).0.0" ;;
      minor) echo "$major.$((minor + 1)).0" ;;
      patch) echo "$major.$minor.$((patch + 1))" ;;
      *) echo "error: bump kind must be major, minor or patch, not '{{ kind }}'" >&2; exit 1 ;;
    esac

# --- Release ---
#
# just release minor -> the tag's Release workflow checks it and drafts a GitHub
# release with the package tarball -> just gh-release NOTES.md publishes it.

# Bump (major | minor | patch), check, commit, tag, push; then `just gh-release NOTES.md`
release kind="patch":
    #!/usr/bin/env bash
    set -euo pipefail
    just _clean-tree
    just _release "$(just _bumped {{ kind }})"

# Release an exact version (same steps as `release`)
release-version version:
    #!/usr/bin/env bash
    set -euo pipefail
    just _clean-tree
    just _release "$(just _normalize-version {{ version }})"

# Internal: sync, check, commit, tag and push. On a failed check the bump stays in
# place: fix it and re-run `just _release X.Y.Z`, or `git checkout -- .` to drop it.
_release version:
    #!/usr/bin/env bash
    set -euo pipefail
    version="{{ version }}"
    just _sync-versions "$version"
    just check
    # _clean-tree ran first, so the version sync is the only tracked change.
    git add -u
    git commit -m "chore(release): $version"
    git tag "v$version"
    git push
    git push origin "v$version"
    echo "Tagged and pushed v$version. Next: just watch-release, then just gh-release NOTES.md"

# Internal: refuse to release from a tree with uncommitted changes
_clean-tree:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
      echo "error: commit or stash your changes first; a release commit holds only the version." >&2
      exit 1
    fi

# Watch the Release workflow of a tag (default: the current version) draft its release
watch-release tag="":
    #!/usr/bin/env bash
    set -euo pipefail
    tag="{{ tag }}"
    tag="${tag:-v$(just _version)}"
    # The run is found by its tag, never as "the latest run": other pushes share the list.
    run=""
    for _ in $(seq 1 30); do
      run=$(gh run list -R {{ repo }} --workflow release.yml --branch "$tag" -L 1 --json databaseId --jq '.[0].databaseId // empty')
      [ -n "$run" ] && break
      sleep 10
    done
    if [ -z "$run" ]; then echo "error: no Release run for $tag after 5 minutes" >&2; exit 1; fi
    gh run watch "$run" -R {{ repo }} --exit-status --interval 30
    gh release view "$tag" -R {{ repo }} --json isDraft,assets --jq '"draft: \(.isDraft), assets: \([.assets[].name] | join(", "))"'

# Publish the drafted GitHub release of the current version with notes from a file
gh-release notes:
    #!/usr/bin/env bash
    set -euo pipefail
    tag="v$(just _version)"
    gh release edit "$tag" -R {{ repo }} --title "$tag" --notes-file "{{ notes }}" --draft=false
    echo "Published $tag: https://github.com/{{ repo }}/releases/tag/$tag"

# Re-tag HEAD and re-run the Release workflow for an existing version
rerun version:
    #!/usr/bin/env bash
    set -euo pipefail
    version=$(just _normalize-version "{{ version }}")
    git push
    git tag -d "v$version" 2>/dev/null || true
    git push --delete origin "v$version" 2>/dev/null || true
    git tag "v$version"
    git push origin "v$version"
    echo "Re-triggered the Release workflow for v$version"

# --- Publishing ---

# Show what an npm publish would upload, uploading nothing
publish-dry:
    pnpm publish --dry-run --no-git-checks

# Run the Publish workflow at a tag, which stages it on npm (default: the current version)
publish tag="":
    #!/usr/bin/env bash
    set -euo pipefail
    tag="{{ tag }}"
    tag="${tag:-v$(just _version)}"
    gh workflow run publish.yml -R {{ repo }} --ref "$tag" -f tag="$tag"
    echo "Started the Publish workflow for $tag: gh run list -R {{ repo }} --workflow publish.yml"

# Run the Publish workflow on an existing version, to try validating a new npm trusted publisher
publish-validate tag="":
    #!/usr/bin/env bash
    set -euo pipefail
    tag="{{ tag }}"
    tag="${tag:-v$(just _version)}"
    gh workflow run publish.yml -R {{ repo }} --ref "$tag" -f tag="$tag" -f validate=true
    echo "Started the Publish workflow for $tag in validate mode"

# List the versions staged on npm and waiting for approval
stage-list:
    npm stage list "$(node -p "require('./package.json').name")"

# Approve a staged version, making it public (asks for 2FA)
stage-approve id:
    npm stage approve "{{ id }}"

# Publish from this machine instead of CI, for a package's first version (npm login first)
publish-local:
    #!/usr/bin/env bash
    set -euo pipefail
    version=$(just _version)
    if ! git rev-parse -q --verify "refs/tags/v$version" >/dev/null; then
      echo "error: no tag v$version; run just release first" >&2
      exit 1
    fi
    npm publish
