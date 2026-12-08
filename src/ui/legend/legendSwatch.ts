import { inferEgenskapSymbol, resolveFillColor } from '../../engine';
import type { PlanLegendItem } from './planLegend';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

export type BoundarySwatchKind =
  | 'planomradesgrans'
  | 'anvandningsgrans'
  | 'egenskapsgrans'
  | 'sekundar_egenskapsgrans'
  | 'administrativ_grans'
  | 'snittlinje'
  | 'illustration_linje'
  | 'illustration_text';

export function renderBoundarySwatchSvg(kind: BoundarySwatchKind): SVGSVGElement {
  const svg = svgEl('svg', {
    class: 'pv-legend-swatch',
    viewBox: '0 0 38 22',
    width: 38,
    height: 22,
    'aria-hidden': 'true',
  });

  if (kind === 'planomradesgrans') {
    svg.appendChild(
      svgEl('line', {
        x1: 2,
        y1: 11,
        x2: 36,
        y2: 11,
        stroke: '#888888',
        'stroke-width': 4,
        'stroke-opacity': 0.5,
      }),
    );
    svg.appendChild(
      svgEl('line', {
        x1: 2,
        y1: 11,
        x2: 36,
        y2: 11,
        stroke: '#000000',
        'stroke-width': 2.2,
      }),
    );
  } else if (kind === 'anvandningsgrans') {
    svg.appendChild(
      svgEl('line', {
        x1: 2,
        y1: 11,
        x2: 36,
        y2: 11,
        stroke: '#000000',
        'stroke-width': 1.4,
        'stroke-dasharray': '9 3 1.5 3',
      }),
    );
  } else if (kind === 'egenskapsgrans') {
    svg.appendChild(
      svgEl('line', {
        x1: 2,
        y1: 11,
        x2: 36,
        y2: 11,
        stroke: '#000000',
        'stroke-width': 1.2,
        'stroke-dasharray': '5 3',
      }),
    );
  } else if (kind === 'administrativ_grans') {
    // Grov streck-dubbelpunkt (— ·· —)
    svg.appendChild(
      svgEl('line', {
        x1: 2,
        y1: 11,
        x2: 36,
        y2: 11,
        stroke: '#000000',
        'stroke-width': 1.6,
        'stroke-dasharray': '10 2.5 1.5 2 1.5 2.5',
      }),
    );
  } else if (kind === 'snittlinje') {
    // Tunn röd snittlinje (— · —) med ändmarkeringar
    svg.append(
      svgEl('line', {
        x1: 3,
        y1: 12,
        x2: 35,
        y2: 12,
        stroke: '#B91C1C',
        'stroke-width': 1.2,
        'stroke-dasharray': '10 2.5 2 2.5',
      }),
      svgEl('polygon', {
        points: '3,12 6,7 9,12',
        fill: '#B91C1C',
      }),
      svgEl('polygon', {
        points: '29,12 32,7 35,12',
        fill: '#B91C1C',
      }),
    );
  } else if (kind === 'illustration_linje') {
    svg.appendChild(
      svgEl('line', {
        x1: 2,
        y1: 11,
        x2: 36,
        y2: 11,
        stroke: '#6B6257',
        'stroke-width': 1.2,
        'stroke-dasharray': '4 2.5',
      }),
    );
  } else if (kind === 'illustration_text') {
    const txt = svgEl('text', {
      x: 19,
      y: 11.5,
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
      'font-family': 'Arimo, Public Sans, sans-serif',
      'font-size': '10',
      'font-style': 'italic',
      'font-weight': '600',
      fill: '#5a3a28',
    });
    txt.textContent = 'Abc';
    svg.appendChild(txt);
  } else {
    svg.append(
      svgEl('line', { x1: 2, y1: 11, x2: 14, y2: 11, stroke: '#000000', 'stroke-width': 1.2 }),
      svgEl('line', { x1: 24, y1: 11, x2: 36, y2: 11, stroke: '#000000', 'stroke-width': 1.2 }),
      svgEl('line', { x1: 16.5, y1: 11, x2: 21.5, y2: 11, stroke: '#000000', 'stroke-width': 1.2 }),
      svgEl('line', { x1: 19, y1: 8.5, x2: 19, y2: 13.5, stroke: '#000000', 'stroke-width': 1.2 }),
    );
  }

  return svg;
}

export function renderLegendSwatchSvg(
  item: Pick<PlanLegendItem, 'targetLayer' | 'beteckning' | 'fargNamn' | 'symbolTyp'>,
  profileId: string,
): SVGSVGElement {
  const svg = svgEl('svg', {
    class: 'pv-legend-swatch',
    viewBox: '0 0 38 22',
    width: 38,
    height: 22,
    'aria-hidden': 'true',
  });

  if (item.targetLayer === 'anvandningsomrade') {
    const spec = resolveFillColor(item.fargNamn, item.beteckning, profileId);
    svg.appendChild(
      svgEl('rect', {
        x: 1,
        y: 1,
        width: 36,
        height: 20,
        fill: spec.hexFill,
        'fill-opacity': Math.min(0.85, Math.max(0.45, spec.opacity)),
        stroke: '#000000',
        'stroke-width': 1.1,
      }),
    );
    const code = item.beteckning.replace(/#/g, '').slice(0, 6);
    if (code) {
      const txt = svgEl('text', {
        x: 19,
        y: 11.5,
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
        'font-family': 'Arimo, Public Sans, sans-serif',
        'font-size': code.length >= 4 ? '7.5' : '9.5',
        'font-weight': '700',
        fill: '#000000',
      });
      txt.textContent = code;
      svg.appendChild(txt);
    }
    return svg;
  }

  if (item.targetLayer === 'egenskapsomrade') {
    const sym = inferEgenskapSymbol({ symbol_typ: item.symbolTyp, beteckning: item.beteckning });
    svg.appendChild(
      svgEl('rect', {
        x: 1,
        y: 1,
        width: 36,
        height: 20,
        fill: '#ffffff',
        stroke: '#000000',
        'stroke-width': 1,
        'stroke-dasharray': '4 2.5',
      }),
    );

    if (sym === 'prickmark') {
      for (const py of [6.5, 15.5]) {
        const xOff = py > 10 ? 3.5 : 0;
        for (let px = 5 + xOff; px <= 33; px += 7) {
          svg.appendChild(svgEl('circle', { cx: px, cy: py, r: 1.15, fill: '#000000' }));
        }
      }
    } else if (sym === 'korsmark') {
      for (const py of [6.5, 15.5]) {
        const xOff = py > 10 ? 4 : 0;
        for (let px = 7 + xOff; px <= 32; px += 8) {
          svg.appendChild(
            svgEl('line', { x1: px - 2.3, y1: py, x2: px + 2.3, y2: py, stroke: '#000000', 'stroke-width': 1.05 }),
          );
          svg.appendChild(
            svgEl('line', { x1: px, y1: py - 2.3, x2: px, y2: py + 2.3, stroke: '#000000', 'stroke-width': 1.05 }),
          );
        }
      }
    } else if (sym === 'ringmark') {
      for (const py of [6.5, 15.5]) {
        const xOff = py > 10 ? 4 : 0;
        for (let px = 7 + xOff; px <= 32; px += 8) {
          svg.appendChild(
            svgEl('circle', {
              cx: px,
              cy: py,
              r: 2.1,
              fill: 'none',
              stroke: '#000000',
              'stroke-width': 1.0,
            }),
          );
        }
      }
    } else if (sym === 'under_mark' || sym === 'undermark' || sym === 'byggnadsverk_under_mark') {
      for (let d = -14; d <= 34; d += 7) {
        svg.appendChild(
          svgEl('line', {
            x1: Math.max(2, d),
            y1: Math.min(20, 20 - Math.max(0, 2 - d)),
            x2: Math.min(36, d + 18),
            y2: Math.max(2, 20 - (Math.min(36, d + 18) - d)),
            stroke: '#000000',
            'stroke-width': 0.9,
            'stroke-dasharray': '4 2',
          }),
        );
      }
    } else {
      const code = item.beteckning.replace(/#/g, '').slice(0, 6);
      const txt = svgEl('text', {
        x: 19,
        y: 11.5,
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
        'font-family': 'Arimo, Public Sans, sans-serif',
        'font-size': code.length >= 4 ? '7.5' : '9.5',
        'font-weight': '600',
        fill: '#000000',
      });
      txt.textContent = code || 'e';
      svg.appendChild(txt);
    }
    return svg;
  }

  if (item.targetLayer === 'egenskapslinje') {
    const sym = inferEgenskapSymbol({ symbol_typ: item.symbolTyp, beteckning: item.beteckning });
    if (sym === 'utfartsforbud') {
      svg.appendChild(svgEl('line', { x1: 2, y1: 11, x2: 36, y2: 11, stroke: '#000000', 'stroke-width': 1.2 }));
      for (const cx of [10, 19, 28]) {
        svg.appendChild(
          svgEl('circle', { cx, cy: 11, r: 2.3, fill: '#ffffff', stroke: '#000000', 'stroke-width': 1.1 }),
        );
      }
    } else if (sym === 'stangsel') {
      svg.appendChild(svgEl('line', { x1: 2, y1: 11, x2: 36, y2: 11, stroke: '#000000', 'stroke-width': 1.1 }));
      for (const cx of [10, 19, 28]) {
        svg.appendChild(svgEl('circle', { cx, cy: 11, r: 2.2, fill: '#000000' }));
      }
    } else if (sym === 'fasadliv') {
      svg.appendChild(svgEl('line', { x1: 2, y1: 9, x2: 36, y2: 9, stroke: '#000000', 'stroke-width': 1.8 }));
      for (const px of [6, 13, 20, 27, 34]) {
        svg.appendChild(svgEl('line', { x1: px, y1: 9, x2: px, y2: 15, stroke: '#000000', 'stroke-width': 1.1 }));
      }
    } else {
      svg.appendChild(
        svgEl('line', {
          x1: 2,
          y1: 11,
          x2: 36,
          y2: 11,
          stroke: '#000000',
          'stroke-width': 1.2,
          'stroke-dasharray': '5 2.5',
        }),
      );
    }
    return svg;
  }

  if (item.targetLayer === 'egenskapspunkt') {
    const sym = inferEgenskapSymbol({ symbol_typ: item.symbolTyp, beteckning: item.beteckning });
    if (sym === 'hojd_rh2000') {
      svg.append(
        svgEl('circle', { cx: 12, cy: 11, r: 3.5, fill: '#ffffff', stroke: '#000000', 'stroke-width': 1.1 }),
        svgEl('line', { x1: 6.5, y1: 11, x2: 17.5, y2: 11, stroke: '#000000', 'stroke-width': 1.1 }),
        svgEl('line', { x1: 12, y1: 5.5, x2: 12, y2: 16.5, stroke: '#000000', 'stroke-width': 1.1 }),
      );
      const txt = svgEl('text', {
        x: 20,
        y: 11.5,
        'dominant-baseline': 'central',
        'font-family': 'Arimo, Public Sans, sans-serif',
        'font-size': '8',
        fill: '#000000',
      });
      txt.textContent = '+0,0';
      svg.appendChild(txt);
    } else {
      svg.appendChild(
        svgEl('circle', { cx: 19, cy: 11, r: 4, fill: '#9FD18B', stroke: '#000000', 'stroke-width': 1.1 }),
      );
    }
    return svg;
  }

  // administrativ_bestammelse
  svg.appendChild(
    svgEl('rect', {
      x: 1,
      y: 1,
      width: 36,
      height: 20,
      fill: '#ffffff',
      stroke: '#000000',
      'stroke-width': 1,
      'stroke-dasharray': '7 2 1.5 2 1.5 2',
    }),
  );
  const code = item.beteckning.replace(/#/g, '').slice(0, 6) || 'a';
  const txt = svgEl('text', {
    x: 19,
    y: 11.5,
    'text-anchor': 'middle',
    'dominant-baseline': 'central',
    'font-family': 'Arimo, Public Sans, sans-serif',
    'font-size': code.length >= 4 ? '7.5' : '9.5',
    'font-weight': '600',
    fill: '#000000',
  });
  txt.textContent = code;
  svg.appendChild(txt);
  return svg;
}
