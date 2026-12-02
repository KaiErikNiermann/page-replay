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
