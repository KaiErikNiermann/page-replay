import { mkdtemp, readdir, readFile, mkdir, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { recordingsHandler } from "../src/replay/server.js";
import { pointer, recordingOf } from "./helpers.js";

const SCRATCH = path.resolve(import.meta.dirname, "..", ".scratch");
let dir = "";
let server: http.Server;
let origin = "";
const body = JSON.stringify(recordingOf([pointer("move", 1)]));

const post = (headers: Record<string, string>, payload = body): Promise<Response> =>
  fetch(`${origin}/rec`, { method: "POST", headers, body: payload });
const json = { "content-type": "application/json" };

beforeAll(async () => {
  await mkdir(SCRATCH, { recursive: true });
  dir = await mkdtemp(path.join(SCRATCH, "server-"));
  const handler = recordingsHandler({ dir, maxBytes: 4096 });
  server = http.createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});
afterAll(() => {
  server.close();
});

describe("recordingsHandler", () => {
  it("saves a same-origin JSON recording and answers its path", async () => {
    const res = await post({ ...json, origin });
    expect(res.status).toBe(200);
    const { path: saved } = (await res.json()) as { path: string };
    expect(saved).toMatch(/^rec-.*-[0-9a-f]{12}\.json$/);
    expect(JSON.parse(await readFile(path.join(dir, saved), "utf8"))).toEqual(JSON.parse(body));
  });

  it("accepts a client with no Origin header (a script, curl)", async () => {
    expect((await post(json)).status).toBe(200);
  });

  it("gives every recording its own file, never overwriting one", async () => {
    const before = (await readdir(dir)).length;
    const paths = await Promise.all(
      Array.from({ length: 5 }, async () => ((await (await post(json)).json()) as { path: string }).path),
    );
    expect(new Set(paths).size).toBe(5);
    expect(await readdir(dir)).toHaveLength(before + 5);
  });

  it("refuses a cross-site Origin and writes nothing", async () => {
    const before = await readdir(dir);
    const res = await post({ ...json, origin: "http://evil.example" });
    expect(res.status).toBe(403);
    expect(await readdir(dir)).toEqual(before);
  });

  it("refuses an Origin that only looks like its own", async () => {
    expect((await post({ ...json, origin: `${origin}.evil.example` })).status).toBe(403);
    expect((await post({ ...json, origin: "null" })).status).toBe(403);
  });

  it("requires a JSON content type, which a cross-site form cannot send", async () => {
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data"]) {
      expect((await post({ "content-type": type, origin })).status).toBe(415);
    }
    expect((await post({ "content-type": "application/json; charset=utf-8", origin })).status).toBe(200);
  });

  it("only takes POST", async () => {
    expect((await fetch(`${origin}/rec`)).status).toBe(405);
  });

  it("refuses a body over the limit", async () => {
    const big = JSON.stringify({ ...recordingOf([]), pad: "x".repeat(8192) });
    expect((await post(json, big)).status).toBe(413);
  });

  it("refuses what is not a recording, saying what is wrong with it", async () => {
    const res = await post(json, '{"events":[]}');
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/^not a recording: /);
    expect((await post(json, "not json")).status).toBe(400);
  });

  it("answers a failure of its own with a 500 that names no local path", async () => {
    // A file where the directory should be: mkdir fails with a message holding the path.
    const blocked = path.join(dir, "a-file");
    await writeFile(blocked, "");
    const handler = recordingsHandler({ dir: path.join(blocked, "recordings") });
    const other = http.createServer((req, res) => void handler(req, res));
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    try {
      const at = `http://127.0.0.1:${String((other.address() as AddressInfo).port)}`;
      const res = await fetch(`${at}/rec`, { method: "POST", headers: json, body });
      expect(res.status).toBe(500);
      const text = await res.text();
      expect(text).not.toContain(SCRATCH);
      expect(text).not.toContain("ENOTDIR");
    } finally {
      other.close();
    }
  });
});
