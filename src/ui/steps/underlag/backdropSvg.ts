export function createArchitecturalGroundBackdropSvg(className: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('viewBox', '0 0 1440 900');
  svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
  svg.setAttribute('aria-hidden', 'true');

  const el = <K extends keyof SVGElementTagNameMap>(
    tag: K,
    attrs: Record<string, string | number>,
  ): SVGElementTagNameMap[K] => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };

  // Light drawing paper ground
  svg.appendChild(el('rect', { x: 0, y: 0, width: 1440, height: 900, fill: '#F8F9FA' }));

  const mapGroup = el('g', { transform: 'rotate(-16 720 450)' });

  // Soft muted amber/sage/slate lot fills behind the centered card
  mapGroup.append(
    el('polygon', {
      points: '520,255 685,255 685,485 520,485',
      fill: '#F7EAC4',
      'fill-opacity': '0.58',
    }),
    el('polygon', {
      points: '685,255 880,255 880,435 685,435',
      fill: '#DCE6DF',
      'fill-opacity': '0.68',
    }),
    el('polygon', {
      points: '685,435 880,435 880,585 685,585',
      fill: '#F2D6CB',
      'fill-opacity': '0.50',
    }),
    el('polygon', {
      points: '520,485 685,485 685,585 520,585',
      fill: '#E5E9ED',
      'fill-opacity': '0.62',
    }),
  );

  // Subtle topographic contour arcs
  for (const d of [
    'M -120 180 Q 180 120 420 220 T 940 160 T 1520 210',
    'M -120 220 Q 190 165 430 260 T 950 195 T 1520 245',
    'M -120 680 Q 240 620 510 700 T 1060 640 T 1560 700',
    'M -120 725 Q 260 665 530 740 T 1080 680 T 1560 745',
    'M 940 110 C 1030 160, 1080 260, 1010 340 C 950 400, 1080 490, 1210 470',
    'M 975 135 C 1045 180, 1085 260, 1030 325 C 980 378, 1080 455, 1190 440',
  ]) {
    mapGroup.appendChild(
      el('path', {
        d,
        fill: 'none',
        stroke: '#D3D9DF',
        'stroke-width': '1',
      }),
    );
  }

  // Street grid corridors (primary + dashed centerlines)
  const streetLines = [
    [470, -120, 470, 1020],
    [520, -120, 520, 1020],
    [880, -120, 880, 1020],
    [930, -120, 930, 1020],
    [-120, 205, 1560, 205],
    [-120, 255, 1560, 255],
    [-120, 585, 1560, 585],
    [-120, 635, 1560, 635],
  ];
  for (const [x1, y1, x2, y2] of streetLines) {
    mapGroup.appendChild(
      el('line', { x1, y1, x2, y2, stroke: '#CBD2D9', 'stroke-width': '1.2' }),
    );
  }

  // Dashed street centerlines
  for (const [x1, y1, x2, y2] of [
    [495, -120, 495, 1020],
    [905, -120, 905, 1020],
    [-120, 230, 1560, 230],
    [-120, 610, 1560, 610],
  ]) {
    mapGroup.appendChild(
      el('line', {
        x1,
        y1,
        x2,
        y2,
        stroke: '#D5DCE2',
        'stroke-width': '1',
        'stroke-dasharray': '8 6',
      }),
    );
  }

  // Property parcel boundaries
  for (const [x1, y1, x2, y2] of [
    [160, -80, 160, 205],
    [320, 255, 320, 585],
    [220, 415, 470, 415],
    [685, 255, 685, 585],
    [520, 435, 880, 435],
    [1110, 255, 1110, 585],
    [930, 410, 1460, 410],
    [660, 635, 660, 960],
    [1080, 635, 1080, 960],
  ]) {
    mapGroup.appendChild(
      el('line', { x1, y1, x2, y2, stroke: '#C6CED6', 'stroke-width': '1' }),
    );
  }

  // Outer plan boundary emphasis around central quarter
  mapGroup.appendChild(
    el('rect', {
      x: 520,
      y: 255,
      width: 360,
      height: 330,
      fill: 'none',
      stroke: '#9AA5B1',
      'stroke-width': '1.6',
      'stroke-dasharray': '10 4 2 4',
    }),
  );

  // Architectural building footprints with subtle ridge diagonals
  const buildings: ReadonlyArray<readonly [number, number, number, number]> = [
    [190, 65, 110, 64],
    [335, 95, 95, 72],
    [555, 75, 145, 78],
    [735, 95, 105, 58],
    [1010, 75, 130, 68],
    [235, 295, 175, 80],
    [260, 445, 140, 92],
    [555, 295, 100, 110],
    [715, 290, 125, 78],
    [710, 465, 130, 82],
    [975, 295, 95, 80],
    [1145, 285, 145, 76],
    [985, 445, 110, 95],
    [1165, 455, 105, 80],
    [535, 675, 95, 125],
    [715, 680, 135, 86],
    [965, 680, 88, 115],
  ];
  for (const [bx, by, bw, bh] of buildings) {
    mapGroup.appendChild(
      el('rect', {
        x: bx,
        y: by,
        width: bw,
        height: bh,
        fill: '#EDF1F5',
        stroke: '#BDC6D0',
        'stroke-width': '1',
      }),
    );
    mapGroup.appendChild(
      el('line', {
        x1: bx + 8,
        y1: by + bh * 0.5,
        x2: bx + bw - 8,
        y2: by + bh * 0.5,
        stroke: '#D2DAE2',
        'stroke-width': '0.8',
      }),
    );
  }

  // Subtle SWEREF coordinate crosses
  for (const [cx, cy] of [
    [240, 170],
    [600, 170],
    [1020, 170],
    [240, 520],
    [1020, 520],
    [600, 760],
  ]) {
    mapGroup.append(
      el('line', { x1: cx - 7, y1: cy, x2: cx + 7, y2: cy, stroke: '#B8C2CC', 'stroke-width': '1' }),
      el('line', { x1: cx, y1: cy - 7, x2: cx, y2: cy + 7, stroke: '#B8C2CC', 'stroke-width': '1' }),
    );
  }

  svg.appendChild(mapGroup);
  return svg;
}
