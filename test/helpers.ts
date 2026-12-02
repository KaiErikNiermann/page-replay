import type { PointerRecEvent, RecEvent, Recording } from "../src/format.js";
import { RECORDING_VERSION } from "../src/format.js";

export const pointer = (
  type: PointerRecEvent["type"],
  t: number,
  extra: Partial<PointerRecEvent> = {},
): PointerRecEvent => ({
  t,
  type,
  x: 10,
  y: 20,
  button: 0,
  buttons: type === "down" || type === "move" ? 1 : 0,
  pointerId: 1,
  pointerType: "mouse",
  isPrimary: true,
  pressure: 0.5,
  width: 1,
  height: 1,
  ...extra,
});

export const recordingOf = (events: readonly RecEvent[], durationMs = 1000): Recording => ({
  version: RECORDING_VERSION,
  url: "/index.html",
  startedAt: "2026-12-02T00:00:00.000Z",
  userAgent: "test",
  viewport: { w: 800, h: 600, dpr: 1 },
  hasTouch: false,
  scroll: { x: 0, y: 0 },
  storage: { local: {}, session: {} },
  durationMs,
  events,
});
