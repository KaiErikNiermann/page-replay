// The width of a classic scrollbar in the page, in CSS px: 0 where scrollbars overlay the content
// (macOS, mobile, headless Playwright browsers). The recorder stores it with a recording; the
// replayer runs the very same function in the replayed page (`page.evaluate(scrollbarWidth)`) to
// see whether its layout has the same room. It must stay self-contained for that: Playwright
// sends its source, so nothing outside it may be referenced.

/** Measures an `overflow: scroll` box, out of view, and removes it again. */
export function scrollbarWidth(): number {
  const box = document.createElement("div");
  box.style.cssText = "position:absolute;top:-9999px;inline-size:100px;block-size:100px;overflow:scroll";
  document.documentElement.append(box);
  const width = box.offsetWidth - box.clientWidth;
  box.remove();
  return width;
}
