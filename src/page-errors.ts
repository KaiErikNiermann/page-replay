// Watches a page for errors, in the page: uncaught errors, unhandled promise rejections,
// `console.error` calls and the text of elements a host-chosen selector matches when they are
// added. The recorder runs it while recording; the replayer runs the very same function in the
// replayed page (`page.evaluate(watchPageErrors, ...)`), so what is recorded and what is
// replayed are worded alike.
//
// `watchPageErrors` is serialised by Playwright with `Function.prototype.toString` for that, so
// it must stay self-contained: no module-level constant, helper or import may be referenced
// from inside it.

import type { ErrorSource } from "./format.js";

export interface ErrorWatchOptions {
  /** CSS selector of elements whose text is an error message, recorded when they are added. */
  readonly selector?: string;
  /**
   * Receives each error. Without it (the replayer, whose page cannot take a callback) the errors
   * are kept on `globalThis.__page_replay_watch__` as `{ events: { source, message, at }[],
   * stop }`, `at` being `performance.now()`.
   */
  readonly report?: (source: ErrorSource, message: string) => void;
}

/** Starts watching; the returned function stops it and puts `console.error` back. */
export function watchPageErrors(options: ErrorWatchOptions = {}): () => void {
  const maxLength = 1000;
  const kept: { source: ErrorSource; message: string; at: number }[] = [];
  const report =
    options.report ??
    ((source: ErrorSource, message: string): void => {
      kept.push({ source, message, at: performance.now() });
    });
  let active = true;
  // Inside the function on purpose: the replayer sends this function's source to the page.
  const describe = (value: unknown): string => {
    if (typeof value === "string") return value;
    if (value instanceof Error) return `${value.name}: ${value.message}`;
    try {
      // JSON.stringify answers undefined for undefined, a function or a symbol.
      const json = JSON.stringify(value) as string | undefined;
      return json === undefined ? String(value) : json;
    } catch {
      return String(value);
    }
  };
  const emit = (source: ErrorSource, message: string): void => {
    if (active && message !== "") report(source, message.slice(0, maxLength));
  };
  const onError = (e: Event): void => {
    // Capture also sees a resource that failed to load: an Event, not an ErrorEvent.
    if (e instanceof ErrorEvent) emit("window", e.message === "" ? describe(e.error) : e.message);
  };
  const onRejection = (e: PromiseRejectionEvent): void => {
    emit("unhandledrejection", describe(e.reason));
  };
  const original = console.error;
  const wrapper = (...args: unknown[]): void => {
    emit("console", args.map((a) => describe(a)).join(" "));
    original.apply(console, args);
  };
  const { selector } = options;
  const observer =
    selector === undefined
      ? undefined
      : new MutationObserver((records) => {
          const added = records.flatMap((r) => [...r.addedNodes]);
          for (const node of added) {
            if (!(node instanceof Element)) continue;
            const matched = node.matches(selector) ? [node] : [...node.querySelectorAll(selector)];
            for (const el of matched) emit("element", el.textContent.trim());
          }
        });
  addEventListener("error", onError, true);
  addEventListener("unhandledrejection", onRejection);
  console.error = wrapper;
  observer?.observe(document, { childList: true, subtree: true });
  const stop = (): void => {
    if (!active) return;
    active = false;
    removeEventListener("error", onError, true);
    removeEventListener("unhandledrejection", onRejection);
    observer?.disconnect();
    // Someone who wrapped console.error after us keeps the chain; ours then only passes through.
    if (console.error === wrapper) console.error = original;
  };
  if (options.report === undefined) Reflect.set(globalThis, "__page_replay_watch__", { events: kept, stop });
  return stop;
}
