/**
 * Mermaid diagrams in the site's own colours and fonts. The colours come from
 * the token table at draw time, so a diagram follows the theme like the rest
 * of the page; Mermaid derives its shades from them, which needs plain RGB.
 */

import type {MermaidConfig} from 'mermaid';

const DIAGRAMS = '.mermaid-diagram[data-source]';

/** A computed colour as `rgb()`, read back from a one-pixel canvas. */
function rgbOf(color: string): string {
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return color;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
  return `rgb(${String(r)} ${String(g)} ${String(b)})`;
}

/** The colour a token resolves to on this page, in the current theme. */
function tokenColor(probe: HTMLElement, token: string): string {
  probe.style.color = `var(${token})`;
  return rgbOf(getComputedStyle(probe).color);
}

function themeVariables(): Record<string, unknown> {
  const probe = document.createElement('span');
  document.body.append(probe);
  try {
    const color = (token: string) => tokenColor(probe, token);
    const root = getComputedStyle(document.documentElement);
    const accent = color('--color-accent');
    const raised = color('--color-raised');
    const series = [
      accent,
      color('--color-warn'),
      color('--color-danger'),
      color('--color-ink-dim'),
    ];
    return {
      fontFamily: root.getPropertyValue('--font-ui'),
      fontSize: root.getPropertyValue('--text-sm'),
      background: color('--color-surface'),
      primaryColor: raised,
      primaryTextColor: color('--color-ink'),
      primaryBorderColor: accent,
      secondaryColor: color('--color-accent-soft'),
      tertiaryColor: color('--color-code-bg'),
      lineColor: color('--color-ink-dim'),
      textColor: color('--color-ink'),
      noteBkgColor: color('--color-warn-soft'),
      noteTextColor: color('--color-ink'),
      ...Object.fromEntries(series.map((c, i) => [`pie${String(i + 1)}`, c])),
      xyChart: {backgroundColor: raised, plotColorPalette: series.join(',')},
    };
  } finally {
    probe.remove();
  }
}

/** Draw (or redraw) every diagram on the page in the current theme. */
export async function drawDiagrams(isDark: boolean): Promise<void> {
  const figures = [...document.querySelectorAll<HTMLElement>(DIAGRAMS)];
  if (figures.length === 0) return;
  const {default: mermaid} = await import('mermaid');
  const config: MermaidConfig = {
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    themeVariables: {...themeVariables(), darkMode: isDark},
    // Drawn at their own size: a wide diagram scrolls inside its figure
    // (layout.css) instead of shrinking its labels below a readable size.
    flowchart: {useMaxWidth: false},
    sequence: {useMaxWidth: false},
    er: {useMaxWidth: false},
    state: {useMaxWidth: false},
    class: {useMaxWidth: false},
  };
  mermaid.initialize(config);
  for (const figure of figures) {
    const source = figure.dataset['source'] ?? '';
    try {
      const id = `mermaid-${crypto.randomUUID()}`;
      const {svg} = await mermaid.render(id, source);
      // Mermaid's output, sanitised by it under securityLevel 'strict'.
      figure.innerHTML = svg;
      figure.dataset['state'] = 'drawn';
    } catch (error) {
      // The source stays visible as code; the console says why.
      figure.dataset['state'] = 'failed';
      console.error('mermaid diagram failed to draw', error);
    }
  }
}
