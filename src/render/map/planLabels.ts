import { NEUTRAL_PROFILE_ID, getProfile, toSubscript } from '../../engine';
import type { PaperBBox } from '../symbols';
import {
  bboxesOverlap,
  computeGeometryWorldBBox,
  multiPolygonLabelPointMm,
  paperMmToWorld,
  propStr,
  toPaperPoints,
  toPaperPolygons,
  visibleWorldExtent,
  worldToPaperMm,
} from './geometry';
import type { MapRenderInput, MapViewport, PlacedPlanLabel } from './types';

const PT_TO_MM_LBL = 25.4 / 72.0;

function estimatePlanLabelBox(
  x: number,
  y: number,
  text: string,
  fontPt: number,
  align: 'center' | 'left' | 'right' = 'center',
  baseline: 'middle' | 'bottom' = 'middle',
): PaperBBox {
  const h = fontPt * PT_TO_MM_LBL * 1.05;
  const w = Math.max(h * 0.8, text.length * fontPt * PT_TO_MM_LBL * 0.62);
  const minX = align === 'center' ? x - w * 0.5 : align === 'right' ? x - w : x;
  const maxX = align === 'center' ? x + w * 0.5 : align === 'right' ? x : x + w;
  const minY = baseline === 'middle' ? y - h * 0.5 : y - h;
  const maxY = baseline === 'middle' ? y + h * 0.5 : y;
  return { minX, minY, maxX, maxY };
}

export function computePlacedPlanLabels(
  data: Pick<MapRenderInput, 'planLayers' | 'profileId' | 'labelPositions'>,
  vp: MapViewport,
): PlacedPlanLabel[] {
  const profileId = data.profileId ?? NEUTRAL_PROFILE_ID;
  const profile = getProfile(profileId);
  const isSbk = String(profile.layoutStyle['cartography'] ?? '').toLowerCase() === 'sbk';
  const visExtent = visibleWorldExtent(vp);
  const overrides = data.labelPositions;

  const anvLabelQueue: Array<{
    key: string;
    x: number;
    y: number;
    text: string;
    polyBox: PaperBBox;
  }> = [];

  data.planLayers.anvandningsomrade.forEach((feat, idx) => {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) return;
    const p = feat.properties;
    const primar = propStr(p.primar_beteckning).trim();
    const komb = propStr(p.kombinerad_beteckning).trim();
    const polys = toPaperPolygons(feat.geometry, vp);
    const labelTxt = (komb || primar).toUpperCase();
    if (labelTxt && polys.length > 0) {
      const uid = propStr(p.objekt_uuid).trim();
      const key = uid
        ? `anv:${uid}`
        : `anv:${idx}:${Math.round(wb[0] * 10)}:${Math.round(wb[1] * 10)}`;
      const best = multiPolygonLabelPointMm(polys);
      anvLabelQueue.push({
        key,
        x: best.point[0],
        y: best.point[1],
        text: labelTxt,
        polyBox: best.polyBox,
      });
    }
  });

  const egLabelBuckets = new Map<
    string,
    { x: number; y: number; tokens: Set<string>; polyBox: PaperBBox }
  >();
  for (const feat of data.planLayers.egenskapsomrade) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    const p = feat.properties;
    const sym = propStr(p.symbol_typ).trim().toLowerCase();
    const polys = toPaperPolygons(feat.geometry, vp);
    const rawBet = propStr(p.beteckning).trim();
    if (
      rawBet &&
      !((sym === 'prickmark' || sym === 'korsmark' || sym === 'ringmark') && rawBet === '') &&
      polys.length > 0
    ) {
      const subBet = toSubscript(rawBet);
      const bucketKey = `${Math.round(wb[0] * 10)}:${Math.round(wb[1] * 10)}:${Math.round(wb[2] * 10)}:${Math.round(wb[3] * 10)}`;
      const existing = egLabelBuckets.get(bucketKey);
      if (existing) {
        existing.tokens.add(subBet);
      } else {
        const best = multiPolygonLabelPointMm(polys);
        egLabelBuckets.set(bucketKey, {
          x: best.point[0],
          y: best.point[1],
          tokens: new Set([subBet]),
          polyBox: best.polyBox,
        });
      }
    }
  }

  const egLabels = Array.from(egLabelBuckets.entries()).map(([bKey, b]) => ({
    key: `eg:${bKey}`,
    x: b.x,
    y: b.y,
    text: Array.from(b.tokens)
      .sort((a, c) => (a < c ? -1 : a > c ? 1 : 0))
      .join('  '),
    polyBox: b.polyBox,
  }));

  for (const al of anvLabelQueue) {
    if (overrides?.[al.key]) continue;
    for (const el of egLabels) {
      if (overrides?.[el.key]) continue;
      if (Math.abs(al.x - el.x) < 9.0 && Math.abs(al.y - el.y) < 7.0) {
        al.y -= 3.2;
        el.y += 3.2;
      }
    }
  }

  const placedLabelBoxes: PaperBBox[] = [];
  const boxesOverlapMm = (a: PaperBBox, b: PaperBBox): boolean =>
    a.minX < b.maxX + 0.6 &&
    a.maxX + 0.6 > b.minX &&
    a.minY < b.maxY + 0.4 &&
    a.maxY + 0.4 > b.minY;
  const collidesAny = (cand: PaperBBox): boolean =>
    placedLabelBoxes.some((pb) => boxesOverlapMm(cand, pb));

  const placeCollisionFree = (
    x: number,
    y: number,
    text: string,
    baseFontPt: number,
    minFontPt: number,
    polyBox: PaperBBox,
  ): { readonly x: number; readonly y: number; readonly fontPt: number; readonly box: PaperBBox } => {
    const baseBox = estimatePlanLabelBox(x, y, text, baseFontPt);
    const polyW = polyBox.maxX - polyBox.minX;
    const polyH = polyBox.maxY - polyBox.minY;
    const fitsPoly =
      baseBox.maxX - baseBox.minX <= polyW * 1.15 &&
      baseBox.maxY - baseBox.minY <= polyH * 1.35;
    if (!collidesAny(baseBox) && fitsPoly) {
      placedLabelBoxes.push(baseBox);
      return { x, y, fontPt: baseFontPt, box: baseBox };
    }

    const fontSteps: number[] = [];
    for (let pt = baseFontPt; pt >= minFontPt; pt -= 2.5) {
      fontSteps.push(pt);
    }
    if (fontSteps[fontSteps.length - 1] !== minFontPt) fontSteps.push(minFontPt);

    const offsets: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [0, -3.2],
      [0, 3.2],
      [-4.0, 0],
      [4.0, 0],
      [0, -6.0],
      [0, 6.0],
      [-5.5, -3.5],
      [5.5, 3.5],
    ];

    for (const fPt of fontSteps) {
      const est = estimatePlanLabelBox(x, y, text, fPt);
      const w = est.maxX - est.minX;
      const h = est.maxY - est.minY;
      if (fPt > minFontPt && (w > polyW * 1.15 || h > polyH * 1.35)) {
        continue;
      }
      for (const [dx, dy] of offsets) {
        const cx = x + dx;
        const cy = y + dy;
        const cand = estimatePlanLabelBox(cx, cy, text, fPt);
        if (!collidesAny(cand)) {
          placedLabelBoxes.push(cand);
          return { x: cx, y: cy, fontPt: fPt, box: cand };
        }
      }
    }

    const fallback = estimatePlanLabelBox(x, y, text, minFontPt);
    placedLabelBoxes.push(fallback);
    return { x, y, fontPt: minFontPt, box: fallback };
  };

  const out: PlacedPlanLabel[] = [];
  const baseAnvPt = isSbk ? 20.0 : 12.0;
  const baseEgPt = isSbk ? 15.0 : 10.0;

  if (overrides) {
    for (const al of anvLabelQueue) {
      const ov = overrides[al.key];
      if (!ov) continue;
      const [px, py] = worldToPaperMm(ov[0], ov[1], vp);
      placedLabelBoxes.push(estimatePlanLabelBox(px, py, al.text, baseAnvPt));
    }
    for (const el of egLabels) {
      const ov = overrides[el.key];
      if (!ov) continue;
      const [px, py] = worldToPaperMm(ov[0], ov[1], vp);
      placedLabelBoxes.push(estimatePlanLabelBox(px, py, el.text, baseEgPt));
    }
  }

  for (const al of anvLabelQueue) {
    const ov = overrides?.[al.key];
    if (ov) {
      const [px, py] = worldToPaperMm(ov[0], ov[1], vp);
      out.push({
        key: al.key,
        kind: 'anvandning',
        text: al.text,
        worldE: ov[0],
        worldN: ov[1],
        paperX: px,
        paperY: py,
        fontPt: baseAnvPt,
        bold: !isSbk,
        align: 'center',
        baseline: 'middle',
        haloWidthMm: isSbk ? 0.7 : 1.1,
        box: estimatePlanLabelBox(px, py, al.text, baseAnvPt),
        isCustom: true,
      });
    } else {
      const placed = placeCollisionFree(al.x, al.y, al.text, baseAnvPt, 8.0, al.polyBox);
      const [we, wn] = paperMmToWorld(placed.x, placed.y, vp);
      out.push({
        key: al.key,
        kind: 'anvandning',
        text: al.text,
        worldE: we,
        worldN: wn,
        paperX: placed.x,
        paperY: placed.y,
        fontPt: placed.fontPt,
        bold: !isSbk,
        align: 'center',
        baseline: 'middle',
        haloWidthMm: isSbk ? 0.7 : 1.1,
        box: placed.box,
        isCustom: false,
      });
    }
  }

  for (const el of egLabels) {
    const ov = overrides?.[el.key];
    if (ov) {
      const [px, py] = worldToPaperMm(ov[0], ov[1], vp);
      out.push({
        key: el.key,
        kind: 'egenskap',
        text: el.text,
        worldE: ov[0],
        worldN: ov[1],
        paperX: px,
        paperY: py,
        fontPt: baseEgPt,
        bold: false,
        align: 'center',
        baseline: 'middle',
        haloWidthMm: isSbk ? 0.8 : 1.2,
        box: estimatePlanLabelBox(px, py, el.text, baseEgPt),
        isCustom: true,
      });
    } else {
      const placed = placeCollisionFree(el.x, el.y, el.text, baseEgPt, 7.5, el.polyBox);
      const [we, wn] = paperMmToWorld(placed.x, placed.y, vp);
      out.push({
        key: el.key,
        kind: 'egenskap',
        text: el.text,
        worldE: we,
        worldN: wn,
        paperX: placed.x,
        paperY: placed.y,
        fontPt: placed.fontPt,
        bold: false,
        align: 'center',
        baseline: 'middle',
        haloWidthMm: isSbk ? 0.8 : 1.2,
        box: placed.box,
        isCustom: false,
      });
    }
  }

  data.planLayers.egenskapspunkt.forEach((feat, idx) => {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) return;
    const p = feat.properties;
    const sym = propStr(p.symbol_typ).trim().toLowerCase();
    const pts = toPaperPoints(feat.geometry, vp);
    let lbl = propStr(p.beteckning).trim();
    if (sym === 'hojd_rh2000' && p.varde_numeriskt !== null && p.varde_numeriskt !== undefined) {
      const val = Number(p.varde_numeriskt);
      if (Number.isFinite(val)) {
        const s = val.toFixed(1).replace('.', ',');
        lbl = val >= 0 ? `+${s}` : s;
      }
    }
    if (!lbl) return;
    const uid = propStr(p.objekt_uuid).trim();
    pts.forEach(([px, py], ptIdx) => {
      const key = uid
        ? pts.length > 1
          ? `pt:${uid}:${ptIdx}`
          : `pt:${uid}`
        : `pt:${idx}:${ptIdx}:${Math.round(wb[0] * 10)}:${Math.round(wb[1] * 10)}`;
      const ov = overrides?.[key];
      if (ov) {
        const [ox, oy] = worldToPaperMm(ov[0], ov[1], vp);
        const ovBox = estimatePlanLabelBox(ox, oy, lbl, 8.5, 'center', 'middle');
        placedLabelBoxes.push(ovBox);
        out.push({
          key,
          kind: 'punkt',
          text: lbl,
          worldE: ov[0],
          worldN: ov[1],
          paperX: ox,
          paperY: oy,
          fontPt: 8.5,
          bold: false,
          align: 'center',
          baseline: 'middle',
          haloWidthMm: 0.7,
          box: ovBox,
          isCustom: true,
        });
      } else {
        const pointOffsets: ReadonlyArray<
          readonly [number, number, 'left' | 'right' | 'center', 'bottom' | 'middle']
        > = [
          [1.5, -1.2, 'left', 'bottom'],
          [1.5, 2.8, 'left', 'bottom'],
          [-1.5, -1.2, 'right', 'bottom'],
          [-1.5, 2.8, 'right', 'bottom'],
          [0, -2.8, 'center', 'bottom'],
          [0, 3.2, 'center', 'bottom'],
          // Wider escape offsets when a point marker falls directly on top of a large 20pt use label (e.g. PARK)
          [0, -4.6, 'center', 'bottom'],
          [0, 7.2, 'center', 'bottom'],
          [1.5, -5.2, 'left', 'bottom'],
          [1.5, 7.8, 'left', 'bottom'],
        ];
        let chosenTx = px + 1.5;
        let chosenTy = py - 1.2;
        let chosenAlign: 'left' | 'right' | 'center' = 'left';
        let chosenBaseline: 'bottom' | 'middle' = 'bottom';
        let chosenBox = estimatePlanLabelBox(chosenTx, chosenTy, lbl, 8.5, chosenAlign, chosenBaseline);
        for (const [dx, dy, alignCand, baseCand] of pointOffsets) {
          const cx = px + dx;
          const cy = py + dy;
          const candBox = estimatePlanLabelBox(cx, cy, lbl, 8.5, alignCand, baseCand);
          if (!collidesAny(candBox)) {
            chosenTx = cx;
            chosenTy = cy;
            chosenAlign = alignCand;
            chosenBaseline = baseCand;
            chosenBox = candBox;
            break;
          }
        }
        placedLabelBoxes.push(chosenBox);
        const [we, wn] = paperMmToWorld(chosenTx, chosenTy, vp);
        out.push({
          key,
          kind: 'punkt',
          text: lbl,
          worldE: we,
          worldN: wn,
          paperX: chosenTx,
          paperY: chosenTy,
          fontPt: 8.5,
          bold: false,
          align: chosenAlign,
          baseline: chosenBaseline,
          haloWidthMm: 0.7,
          box: chosenBox,
          isCustom: false,
        });
      }
    });
  });

  return out;
}
