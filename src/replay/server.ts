// A request handler for hosts that want recordings saved by the recorder's `saveRecording`
// (`endpoint` option): plug it into any Node HTTP server or a Connect-style dev-server
// middleware (Vite's `server.middlewares.use`).

/* eslint-disable security/detect-non-literal-fs-filename -- the directory is the host's own option, the file name is generated */
import { mkdir, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";

import { parseRecording } from "../format.js";

export interface RecordingsHandlerOptions {
  /** Directory the recordings are written to (created when missing). */
  readonly dir: string;
  /** Larger bodies are refused; default 64 MiB. */
  readonly maxBytes?: number;
  /** The answer's `path` is relative to this; default `dir`. */
  readonly relativeTo?: string;
}

const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;

async function readBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer | string>) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    size += buf.length;
    if (size > maxBytes) throw new Error("recording too large");
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** `POST` a recording: it is validated and saved as `rec-<time>.json`; answers `{ path }`. */
export function recordingsHandler(
  options: RecordingsHandlerOptions,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  return async (req, res) => {
    if (req.method !== "POST") {
      res.statusCode = 405;
      res.end();
      return;
    }
    try {
      const body = await readBody(req, maxBytes);
      parseRecording(JSON.parse(body) as unknown);
      await mkdir(options.dir, { recursive: true });
      const name = `rec-${new Date().toISOString().replaceAll(/[:.]/g, "-")}.json`;
      const file = path.join(options.dir, name);
      await writeFile(file, body);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ path: path.relative(options.relativeTo ?? options.dir, file) }));
    } catch (error) {
      res.statusCode = 400;
      res.end(String(error));
    }
  };
}
