// Shared by the browser tests: a loopback server for the fixture pages and the recorder bundle,
// starting and stopping the recorder in a page, and waiting for a page's state to settle.

import { readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

import { build } from "esbuild";
import type { Page } from "playwright";

import { parseRecording, type Recording } from "../src/format.js";

const ROOT = path.resolve(import.meta.dirname, "..");

/** The fixture pages the server hands out, by path. */
const PAGES = ["index.html", "witness.html"] as const;

export interface FixtureServer {
  readonly baseUrl: string;
  close(): void;
}

export interface ServeOptions {
  /**
   * Also serve /explore.html (the witness page with test/fixture/explore.js, which records
   * segments for the Bombadil explorer) and save each segment POSTed to /segment here, as
   * 0001.json, 0002.json, ...
   */
  readonly segmentsDir?: string;
}

/** The recorder as an IIFE bundle that defines `PageReplayRecorder`, as a host page loads it. */
export async function recorderBundle(): Promise<string> {
  const bundle = await build({
    entryPoints: [path.join(ROOT, "src", "recorder", "index.ts")],
    bundle: true,
    format: "iife",
    target: "es2020",
    globalName: "PageReplayRecorder",
    write: false,
  });
  return bundle.outputFiles[0]?.text ?? "";
}

/** Serves `/recorder.js` (`recorderBundle`) and the pages in test/fixture. */
export async function serveFixtures(options: ServeOptions = {}): Promise<FixtureServer> {
  const fixture = (name: string): Promise<Buffer> => readFile(path.join(ROOT, "test", "fixture", name));
  const files = new Map<string, { type: string; body: string | Buffer }>([
    ["/recorder.js", { type: "text/javascript", body: await recorderBundle() }],
  ]);
  for (const name of PAGES) files.set(`/${name}`, { type: "text/html", body: await fixture(name) });
  const { segmentsDir } = options;
  if (segmentsDir !== undefined) {
    const witness = (await fixture("witness.html")).toString("utf8");
    files.set("/explore.html", {
      type: "text/html",
      body: witness.replace("</body>", '<script src="/explore.js"></script>\n  </body>'),
    });
    files.set("/explore.js", { type: "text/javascript", body: await fixture("explore.js") });
  }
  let segments = 0;
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://x").pathname;
    if (segmentsDir !== undefined && pathname === "/segment" && req.method === "POST") {
      segments += 1;
      const file = path.join(segmentsDir, `${String(segments).padStart(4, "0")}.json`);
      void saveBody(req, file)
        .then(() => res.end())
        .catch(() => {
          res.statusCode = 500;
          res.end();
        });
      return;
    }
    const file = files.get(pathname);
    if (file) {
      res.setHeader("content-type", file.type);
      res.end(file.body);
    } else {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    close: () => server.close(),
  };
}

async function saveBody(req: http.IncomingMessage, file: string): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  await writeFile(file, Buffer.concat(chunks));
}

/** The recorder options a test can pass into a page. */
export interface PageRecorderOptions {
  readonly storagePrefixes?: readonly string[];
  /** Anchor presses on the closest element with this attribute, named by its value. */
  readonly anchorAttribute?: string;
  readonly errors?: boolean;
  readonly errorSelector?: string;
}

/** Creates a recorder in the page (from the bundle the page loaded) and starts it. */
export async function startRecorder(page: Page, options: PageRecorderOptions = {}): Promise<void> {
  await page.evaluate((o) => {
    const { anchorAttribute, ...rest } = o;
    const recorder = (
      globalThis as unknown as {
        PageReplayRecorder: { createRecorder(o: object): { start(): void } };
      }
    ).PageReplayRecorder.createRecorder({
      ...rest,
      ...(anchorAttribute !== undefined && {
        anchor: (el: Element) => el.closest(`[${CSS.escape(anchorAttribute)}]`)?.getAttribute(anchorAttribute) ?? null,
      }),
    });
    Reflect.set(globalThis, "recorder", recorder);
    recorder.start();
  }, options);
}

/** Stops the recorder `startRecorder` started and returns its validated recording. */
export async function stopRecorder(page: Page): Promise<Recording> {
  return parseRecording(
    await page.evaluate(() => (Reflect.get(globalThis, "recorder") as { stop(): unknown }).stop()),
  );
}

/** `read`'s value once it stops changing (smooth scrolling settles on its own). */
export async function settled<T>(page: Page, read: () => Promise<T>): Promise<T> {
  let previous = JSON.stringify(await read());
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(150);
    const now = JSON.stringify(await read());
    if (now === previous) return JSON.parse(now) as T;
    previous = now;
  }
  throw new Error("the page never settled");
}
