---
title: Command line
description: The replay command, its options and its output.
---

# Command line

The package installs one command, `replay`, also named `page-replay`. It plays a recording file into a fresh browser page and prints what it played as JSON.

```bash
pnpm exec replay RECORDING.json --url BASE [options]
```

`RECORDING.json` is a recording as the recorder saves it, or a replay ticket that wraps one (`{"kind": "page-replay", "recording": {...}}`). `--url` is the origin and base path the recording's own path is resolved against, for example `http://127.0.0.1:5173`; the app must be served there.

## Options

| Option                      | Default    | Does                                                                                     |
| --------------------------- | ---------- | ---------------------------------------------------------------------------------------- |
| `--url BASE`                | required   | where the app is served                                                                  |
| `--browser chromium\|firefox` | `chromium` | the engine to replay in                                                                |
| `--speed X`                 | `1`        | plays `X` times as fast as recorded                                                      |
| `--headed`                  | off        | shows the browser window instead of running headless                                     |
| `--anchor-attribute ATTR`   | none       | aims presses at `[ATTR="<anchor>"]`; see [Aiming at elements](/docs/guide/replay#aiming-at-elements) |
| `--error-selector CSS`      | none       | counts the text of matching elements added to the page as errors, as the recorder did    |
| `--screenshot FILE`         | none       | writes a screenshot of the page after the replay                                         |
| `--snapshot-at MS,MS,...`   | none       | takes a screenshot and the HTML at these recording times; needs `--snapshots`            |
| `--snapshots DIR`           | none       | where the snapshots go, as `at-<ms>.png` and `at-<ms>.html`                              |
| `-h`, `--help`              |            | prints the usage line                                                                    |
| `-v`, `--version`           |            | prints the package version                                                               |

## Output

The command prints the [replay result](/docs/guide/replay#the-result) as JSON on stdout, with a `snapshots` list added when snapshots were asked for. Errors the page throws during the replay are also printed to stderr as `page error: <message>` as they happen. Chromium is launched with scrollbars when the recording had them; when the replay page's scrollbars are not as wide as the recording's (headless Firefox has none), a warning on stderr says so.

The exit status is 0 when the replay ran, and 1 with a message on stderr when it could not: a missing argument, an unknown browser, a file that is not a recording, a bad `--snapshot-at` time.

## Examples

Watch a recording in Firefox at half speed:

```bash
pnpm exec replay bug.json --url http://127.0.0.1:5173 --browser firefox --speed 0.5 --headed
```

Snapshots at 2 s and 5 s into the recording, and whether the same errors happened again:

```bash
pnpm exec replay bug.json --url http://127.0.0.1:5173 \
  --error-selector .toast-error --snapshot-at 2000,5000 --snapshots out/ > out/result.json
jq .errors.same out/result.json
```
