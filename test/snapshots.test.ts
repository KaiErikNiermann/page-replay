import { mkdir, mkdtemp, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";

import { snapshotsAt } from "../src/replay/snapshots.js";

/** A page stand-in that writes a screenshot file and serves fixed HTML. */
const fakePage = (html: string) => ({
  screenshot: async ({ path }: { path: string }) => { const { writeFile } = await import("node:fs/promises"); await writeFile(path, "png"); return Buffer.from("png"); },
  content: () => Promise.resolve(html),
}) as unknown as Page;

describe("snapshotsAt", () => {
  it("takes each asked time once, in order, at the first sample at or after it", async () => {
    const scratch = path.resolve(import.meta.dirname, "..", ".scratch");
    await mkdir(scratch, { recursive: true });
    const dir = await mkdtemp(path.join(scratch, "snap-"));
    const { sample, taken } = snapshotsAt([300, 100], dir);
    const page = fakePage("<p>x</p>");
    for (const elapsed of [0, 50, 125, 250, 310, 400]) await sample.run(page, elapsed);
    expect(taken.map((s) => [s.atMs, s.takenMs])).toEqual([[100, 125], [300, 310]]);
    expect(await readFile(path.join(dir, "at-100.html"), "utf8")).toBe("<p>x</p>");
    expect((await stat(path.join(dir, "at-300.png"))).size).toBeGreaterThan(0);
  });
});
