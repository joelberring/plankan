/**
 * Inline legend swatch markup generator for Illustrationsplan styles.
 */

import { getIllustrationStyle } from './styles';

function svgWrap(inner: string, w = 34, h = 16): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" ` +
    `style="vertical-align:middle;display:inline-block;">${inner}</svg>`
  );
}

export function legendSwatches(styleId?: string | null): Record<string, string> {
  const st = getIllustrationStyle(styleId);
  const [oc, ow] = st.building_outline;
  const swO = Math.max(0.0, ow * 3.2);
  let so = '';
  if (st.shadow) {
    so = `<rect x="5" y="4" width="24" height="10" fill="${st.shadow[2]}" fill-opacity="${st.shadow[3].toFixed(2)}"/>`;
  }
  const roofS = st.use_plan_colors ? '#D5816A' : st.roof_sun;
  const roofD = st.use_plan_colors ? '#A6523B' : st.roof_shade;
  let hatch = '';
  if (st.roof_shade_hatch) {
    for (let x = 3; x < 27; x += 3) {
      hatch += `<line x1="${x}" y1="12" x2="${x + 5}" y2="7" stroke="#000" stroke-width="0.5"/>`;
    }
  }
  const stroke = ow > 0 ? `stroke="${oc}" stroke-width="${swO.toFixed(1)}"` : 'stroke="none"';

  const box = (fill: readonly [string, string], extra = ''): string => {
    const [f, o] = fill;
    return svgWrap(`<rect x="2" y="2" width="30" height="12" fill="${f}" stroke="${o}" stroke-width="0.8"/>${extra}`);
  };

  let treeParts = '';
  if (st.tree_shadow) {
    treeParts += `<circle cx="18.6" cy="9.2" r="5.4" fill="${st.tree_shadow[0]}" fill-opacity="${st.tree_shadow[1].toFixed(2)}"/>`;
  }
  if (st.tree_second_ring) {
    treeParts += `<circle cx="18" cy="8.4" r="4.7" fill="${st.tree_second_ring[0]}" fill-opacity="${st.tree_second_ring[1].toFixed(2)}"/>`;
  }
  const [toc, tow] = st.tree_outline;
  treeParts +=
    `<circle cx="17" cy="8" r="5.4" fill="${st.tree_canopy[0]}" fill-opacity="${st.tree_canopy[1].toFixed(2)}" ` +
    (tow > 0 ? `stroke="${toc}" stroke-width="${Math.max(0.6, tow * 4).toFixed(1)}"` : '') +
    '/>';
  if (st.tree_highlight) {
    treeParts += `<circle cx="15.5" cy="6.6" r="3.1" fill="${st.tree_highlight[0]}" fill-opacity="${st.tree_highlight[1].toFixed(2)}"/>`;
  }

  const dots = (
    [
      [8, 6],
      [17, 10],
      [25, 6],
      [13, 11],
      [22, 11],
    ] as const
  )
    .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="0.9" fill="${st.park_dot}"/>`)
    .join('');

  const joints =
    [6, 10]
      .map((y) => `<line x1="2" y1="${y}" x2="32" y2="${y}" stroke="${st.torg_joint}" stroke-width="0.5"/>`)
      .join('') +
    [10, 18, 26]
      .map((x) => `<line x1="${x}" y1="2" x2="${x}" y2="14" stroke="${st.torg_joint}" stroke-width="0.5"/>`)
      .join('');

  return {
    building_pitched: svgWrap(
      `${so}<rect x="3" y="2" width="24" height="5" fill="${roofS}"/>` +
        `<rect x="3" y="7" width="24" height="5" fill="${roofD}"/>${hatch}` +
        `<rect x="3" y="2" width="24" height="10" fill="none" ${stroke}/>` +
        `<line x1="3" y1="7" x2="27" y2="7" stroke="${st.nock[0]}" stroke-width="1.0"/>`,
    ),
    accessory: svgWrap(
      (so ? so.replace('x="5" y="4" width="24" height="10"', 'x="9" y="5" width="16" height="8"') : '') +
        `<rect x="7" y="3.5" width="16" height="8" fill="${st.accessory}" ${stroke}/>`,
    ),
    street_curb: svgWrap(
      `<rect x="2" y="2" width="30" height="12" fill="${st.trottoar[0]}" stroke="${st.trottoar[1]}" stroke-width="0.7"/>` +
        `<rect x="2" y="4.5" width="30" height="7" fill="${st.gata[0]}"/>` +
        `<line x1="2" y1="4.5" x2="32" y2="4.5" stroke="${st.kantsten[0]}" stroke-width="0.9"/>` +
        `<line x1="2" y1="11.5" x2="32" y2="11.5" stroke="${st.kantsten[0]}" stroke-width="0.9"/>`,
    ),
    plaza: box(st.torg, joints),
    footpath: svgWrap(
      st.style_id !== 'linje'
        ? `<line x1="2" y1="8" x2="32" y2="8" stroke="${st.gangvag[0]}" stroke-width="5" stroke-linecap="round"/>` +
            `<line x1="3" y1="8" x2="31" y2="8" stroke="${st.gangvag[1]}" stroke-width="1.2" stroke-dasharray="4,2.5"/>`
        : '<line x1="2" y1="5.5" x2="32" y2="5.5" stroke="#000" stroke-width="0.7"/>' +
            '<line x1="2" y1="10.5" x2="32" y2="10.5" stroke="#000" stroke-width="0.7"/>',
    ),
    courtyard: box(st.gard),
    park: box(st.park, dots),
    tree: svgWrap(`${treeParts}<circle cx="17" cy="8" r="1.0" fill="${st.tree_trunk}"/>`),
    water: box(
      st.vatten,
      `<line x1="6" y1="7" x2="15" y2="7" stroke="${st.vatten[1]}" stroke-width="0.7"/>` +
        `<line x1="19" y1="10" x2="28" y2="10" stroke="${st.vatten[1]}" stroke-width="0.7"/>`,
    ),
    entrance: svgWrap(
      `<polygon points="11,3.5 23,8 11,12.5" fill="${st.entre[0]}" stroke="${st.entre[1]}" stroke-width="1.0"/>`,
    ),
    plan_border: svgWrap(
      `<line x1="2" y1="8" x2="32" y2="8" stroke="${st.plan_border[0]}" stroke-width="1.4" stroke-dasharray="6,2,1.2,2"/>`,
    ),
  };
}
