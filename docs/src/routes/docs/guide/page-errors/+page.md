---
title: Page errors
description: Record the errors a session ran into, and check whether a replay runs into the same ones.
---

<script lang="ts">
  import Note from '#lib/components/Note.svelte';
</script>

# Page errors

A recording of a bug is most useful when the replay can say whether the bug happened again. The recorder can keep the page's errors as timed events, and the replay watches for the same errors and compares.

## Recording errors

```ts
import {createRecorder} from '@appulsauce/page-replay/recorder';
// ---cut---
const recorder = createRecorder({errors: true, errorSelector: '.toast-error'});
```

With `errors: true` the recorder keeps, as `error` events:

| `source`             | Error                                                              |
| -------------------- | ------------------------------------------------------------------ |
| `window`             | an uncaught error                                                  |
| `unhandledrejection` | an unhandled promise rejection                                     |
| `console`            | a `console.error` call, its arguments joined                       |
| `element`            | the text of an element matching `errorSelector` when it is added  |

`errorSelector` is for errors the app shows rather than throws, such as an error toast. It turns the watch on by itself, so `errors: true` is not needed with it. `console.error` is wrapped only between `start()` and `stop()`, and the original keeps being called. Messages are cut at 1000 characters.

With neither option, no errors are recorded, since error text can hold whatever the page logs.

## Comparing on replay

`replay` runs the same watch in the replayed page, and returns `result.errors`:

| Field      | Holds                                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------- |
| `recorded` | the recording's `error` events                                                                 |
| `replayed` | the errors seen while replaying, in the same shape, `t` in recording time                      |
| `same`     | whether the two lists have the same sources and messages in the same order                     |
| `lost`     | true when the page was left or reloaded during the replay, so `replayed` is incomplete         |

```ts
import {replay, type Recording} from '@appulsauce/page-replay';
import type {Page} from 'playwright';

declare const page: Page;
declare const rec: Recording;
// ---cut---
const {errors} = await replay(page, rec, {errorSelector: '.toast-error'});
if (!errors.same) console.info('errors differ', errors.recorded, errors.replayed);
```

Pass the recorder's `errorSelector` to `replay` too (`--error-selector` on the command line) to compare `element` errors. Without it, `element` errors are left out of `same`. `error` events themselves are not played; they show in `skipped` as `error-observation`.

<Note>

The recorder and the replayer run the very same watch function, the replayer by sending its source into the page, so a recorded message and a replayed one are worded alike and compare equal when the error is the same.

</Note>
