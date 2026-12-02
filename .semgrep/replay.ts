// Planted cases for .semgrep/replay.yml (`semgrep --test .semgrep`).
declare const page: { dispatchEvent: (s: string, t: string) => Promise<void>; mouse: { click: (x: number, y: number) => Promise<void> } };
declare const el: { dispatchEvent: (e: unknown) => boolean };

export async function synthetic(): Promise<void> {
  // ruleid: page-replay-no-synthetic-events
  await page.dispatchEvent("#a", "click");
  // ruleid: page-replay-no-synthetic-events
  el.dispatchEvent(new Event("input"));
  // ruleid: page-replay-no-synthetic-events
  const send = el.dispatchEvent;
  void send;
}

export async function real(): Promise<void> {
  // ok: page-replay-no-synthetic-events
  await page.mouse.click(10, 20);
}

declare const mouse: { down: (o?: object) => Promise<void>; up: (o?: object) => Promise<void> };
declare const pg: { mouse: typeof mouse };

export async function presses(count: number): Promise<void> {
  // ruleid: page-replay-press-without-click-count
  await pg.mouse.down({ button: "left" });
  // ruleid: page-replay-press-without-click-count
  await pg.mouse.up();
  // ok: page-replay-press-without-click-count
  await pg.mouse.down({ button: "left", clickCount: count });
}

declare const isSecret: (el: EventTarget | null) => boolean;

export const onKey = (e: KeyboardEvent): boolean =>
  // ruleid: page-replay-composed-event-target
  isSecret(e.target);

export const onKeyComposed = (e: KeyboardEvent): boolean =>
  // ok: page-replay-composed-event-target
  isSecret(e.composedPath()[0] ?? e.target);

export const onScroll = (e: Event): boolean =>
  // ok: page-replay-composed-event-target
  isSecret(e.target);
