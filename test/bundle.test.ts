// The browser entry points bundle for a host page (esbuild, iife, es2020) and do nothing until
// called: evaluating a bundle in a context with no DOM at all must not throw.

import path from "node:path";
import vm from "node:vm";

import { build } from "esbuild";
import { describe, expect, it } from "vitest";

const byName = (a: string, b: string): number => a.localeCompare(b);
const ROOT = path.resolve(import.meta.dirname, "..");

describe.each([
  ["recorder", "PageReplayRecorder", ["createRecorder", "saveRecording", "elementPath", "RECORDING_VERSION"]],
  ["perf-hud", "PageReplayPerfHud", ["attachPerfHud"]],
] as const)("%s bundle", (entry, globalName, exports) => {
  it("bundles as an es2020 iife and defines its exports without touching the page", async () => {
    const result = await build({
      entryPoints: [path.join(ROOT, "src", entry, "index.ts")],
      bundle: true,
      format: "iife",
      target: "es2020",
      globalName,
      write: false,
      logLevel: "silent",
    });
    expect(result.errors).toEqual([]);
    const code = result.outputFiles[0]?.text ?? "";
    // An empty context: no window, document, localStorage or navigator.
    const sandbox: Record<string, unknown> = {};
    vm.runInNewContext(code, sandbox);
    expect(Object.keys(sandbox[globalName] as object).toSorted(byName)).toEqual([...exports].toSorted(byName));
  });
});
