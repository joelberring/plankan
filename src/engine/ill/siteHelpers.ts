/**
 * Roof splitting, entrance placement, and tree boundary-fitting helpers for Illustrationsplan.
 */

import type { Polygon as PcPolygon } from 'polygon-clipping';
import {
  intersectPolygons,
  pointInPolygon2D,
  principalMrrFrame,
  representativePoint2D,
} from '../envelope3d';
import type { Coord2D, EngineFeature } from '../types';
import {
  SUN_DIR_NW,
  adjustHexLuminance,
  bufferMultiPolygonRound,
  bufferPolygonRound,
  clipPolylineToPolygon,
  distancePointToLines,
  distancePointToMultiPolygon,
  distanceSegmentToLines,
  nearestPointInMultiPolygon,
  pointToSegmentDistSq,
  toMultiLineGeom,
  toMultiPolygonGeom,
  uvXy,
  type IllustrationLinjeProperties,
  type IllustrationYtaProperties,
} from './geom';

export function splitPitchedRoofPlanes(
  bPoly: PcPolygon,
  roofColor: string,
  roofType: string,
  bet: string,
  makeUuid: () => string,
): {
  roofYtor: EngineFeature<IllustrationYtaProperties>[];
  roofLinjer: EngineFeature<IllustrationLinjeProperties>[];
} {
  const roofYtor: EngineFeature<IllustrationYtaProperties>[] = [];
  const roofLinjer: EngineFeature<IllustrationLinjeProperties>[] = [];
  const frame = principalMrrFrame(bPoly);
  const padL = Math.max(frame.halfL * 1.5, frame.halfL + 2.0);
  const padW = Math.max(frame.halfW * 1.5, frame.halfW + 2.0);

  const makeRect = (u0: number, u1: number, v0: number, v1: number): PcPolygon => {
    const p0 = uvXy(u0, v0, frame);
    const p1 = uvXy(u1, v0, frame);
    const p2 = uvXy(u1, v1, frame);
    const p3 = uvXy(u0, v1, frame);
    return [
      [
        [p0[0], p0[1]],
        [p1[0], p1[1]],
        [p2[0], p2[1]],
        [p3[0], p3[1]],
        [p0[0], p0[1]],
      ],
    ];
  };

  const posHalf = intersectPolygons([bPoly], [makeRect(-padL, padL, 0.0, padW)]);
  const negHalf = intersectPolygons([bPoly], [makeRect(-padL, padL, -padW, 0.0)]);

  const dotSun = frame.vDir[0] * SUN_DIR_NW[0] + frame.vDir[1] * SUN_DIR_NW[1];
  const solPolys = dotSun >= 0.0 ? posHalf : negHalf;
  const skuggaPolys = dotSun >= 0.0 ? negHalf : posHalf;

  const solHex = adjustHexLuminance(roofColor, +0.11);
  const skuggaHex = adjustHexLuminance(roofColor, -0.13);

  const solMp = toMultiPolygonGeom(solPolys);
  if (solMp) {
    roofYtor.push({
      fid: null,
      geometry: solMp,
      properties: {
        objekt_uuid: makeUuid(),
        typ: 'takfall_sol',
        label: `Takfall solsida ${bet}`.trim(),
        beskrivning: `Solbelyst takfall (${roofType})`,
        farg_hex: solHex,
      },
    });
  }

  const skuggaMp = toMultiPolygonGeom(skuggaPolys);
  if (skuggaMp) {
    roofYtor.push({
      fid: null,
      geometry: skuggaMp,
      properties: {
        objekt_uuid: makeUuid(),
        typ: 'takfall_skugga',
        label: `Takfall skuggsida ${bet}`.trim(),
        beskrivning: `Skuggat takfall (${roofType})`,
        farg_hex: skuggaHex,
      },
    });
  }

  const rt = roofType.trim().toLowerCase();
  const clippedLines: Coord2D[][] = [];
  if (rt === 'valmat' && frame.halfL > frame.halfW * 1.15) {
    const hipInset = Math.min(frame.halfW * 0.72, frame.halfL * 0.28);
    const rStart = uvXy(-(frame.halfL - hipInset), 0.0, frame);
    const rEnd = uvXy(frame.halfL - hipInset, 0.0, frame);
    const candidates: Coord2D[][] = [
      [rStart, rEnd],
      [rStart, uvXy(-frame.halfL * 1.05, frame.halfW * 1.05, frame)],
      [rStart, uvXy(-frame.halfL * 1.05, -frame.halfW * 1.05, frame)],
      [rEnd, uvXy(frame.halfL * 1.05, frame.halfW * 1.05, frame)],
      [rEnd, uvXy(frame.halfL * 1.05, -frame.halfW * 1.05, frame)],
    ];
    for (const ln of candidates) {
      clippedLines.push(...clipPolylineToPolygon(ln, bPoly));
    }
  } else {
    const ridgeRaw: Coord2D[] = [
      uvXy(-frame.halfL * 1.1, 0.0, frame),
      uvXy(frame.halfL * 1.1, 0.0, frame),
    ];
    clippedLines.push(...clipPolylineToPolygon(ridgeRaw, bPoly));
  }

  const mls = toMultiLineGeom(clippedLines);
  if (mls) {
    roofLinjer.push({
      fid: null,
      geometry: mls,
      properties: {
        objekt_uuid: makeUuid(),
        typ: 'nocklinje',
        label: 'Taknock (illustration)',
        beskrivning: `Illustrativ taknock (${roofType})`,
      },
    });
  }

  return { roofYtor, roofLinjer };
}

function mergedFacadeSegments(bPoly: PcPolygon): Array<readonly [Coord2D, Coord2D]> {
  const outer = bPoly[0] ?? [];
  if (outer.length < 4) return [];
  const raw: Coord2D[] = outer.slice(0, outer.length - 1).map(([x, y]): Coord2D => [x, y]);
  if (raw.length < 3) return [];

  let verts: Coord2D[] = [];
  const n = raw.length;
  for (let i = 0; i < n; i++) {
    const prevPt = raw[(i - 1 + n) % n];
    const currPt = raw[i];
    const nextPt = raw[(i + 1) % n];
    const v1x = currPt[0] - prevPt[0];
    const v1y = currPt[1] - prevPt[1];
    const v2x = nextPt[0] - currPt[0];
    const v2y = nextPt[1] - currPt[1];
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 1e-6 || l2 < 1e-6) continue;
    const cosA = (v1x * v2x + v1y * v2y) / (l1 * l2);
    if (cosA > 0.9994) continue;
    verts.push(currPt);
  }
  if (verts.length < 3) verts = raw;

  const segs: Array<readonly [Coord2D, Coord2D]> = [];
  for (let i = 0; i < verts.length; i++) {
    const p0 = verts[i];
    const p1 = verts[(i + 1) % verts.length];
    if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) > 1e-3) {
      segs.push([p0, p1]);
    }
  }
  return segs;
}

export function chooseFacadeEntrancePoint(
  bPoly: PcPolygon,
  gataPolys: readonly PcPolygon[],
  utfartLines: readonly (readonly Coord2D[])[],
): Coord2D {
  const segs = mergedFacadeSegments(bPoly);
  if (segs.length === 0) {
    return representativePoint2D(bPoly);
  }
  const substantial = segs.filter(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]) >= 3.0);
  const candidates = substantial.length > 0 ? substantial : segs;

  const scored: Array<readonly [number, number, Coord2D]> = [];
  const fallback: Array<readonly [number, number, Coord2D]> = [];

  for (const [p0, p1] of candidates) {
    const segLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const mid: Coord2D = [0.5 * (p0[0] + p1[0]), 0.5 * (p0[1] + p1[1])];
    const distGata = distancePointToMultiPolygon(mid[0], mid[1], gataPolys);
    fallback.push([distGata, -segLen, mid]);
    if (utfartLines.length > 0) {
      const dMid = distancePointToLines(mid[0], mid[1], utfartLines);
      const dSeg = distanceSegmentToLines(p0, p1, utfartLines);
      if (dMid < 2.0 || dSeg < 1.2) continue;
    }
    scored.push([distGata, -segLen, mid]);
  }

  const pool = scored.length > 0 ? scored : fallback;
  pool.sort((a, b) => {
    const da = Math.round(a[0] * 1000) / 1000;
    const db = Math.round(b[0] * 1000) / 1000;
    if (da !== db) return da - db;
    return a[1] - b[1];
  });
  return pool[0][2];
}

export function fitTreeInsideBounds(
  pt: Coord2D,
  desiredR: number,
  hostPoly: PcPolygon,
  planUnion: readonly PcPolygon[],
  minR = 1.6,
  maxNudgeM = 4.0,
): readonly [Coord2D, number] | null {
  const rawRadii = [
    desiredR,
    Math.max(minR, Math.round(desiredR * 0.82 * 100) / 100),
    Math.max(minR, Math.round(desiredR * 0.68 * 100) / 100),
    minR,
  ];
  const seenR: number[] = [];
  for (const r of rawRadii) {
    const rc = Math.round(Math.max(minR, r) * 100) / 100;
    if (!seenR.includes(rc)) seenR.push(rc);
  }

  for (const r of seenR) {
    const margin = r + 0.55;
    const safeHost = bufferPolygonRound(hostPoly, -margin);
    if (safeHost.length === 0) continue;
    let safe = safeHost;
    if (planUnion.length > 0) {
      const safePlan = bufferMultiPolygonRound(planUnion, -margin);
      if (safePlan.length === 0) continue;
      safe = intersectPolygons(safeHost, safePlan);
      if (safe.length === 0) continue;
    }
    if (safe.some((sp) => pointInPolygon2D(pt[0], pt[1], sp))) {
      return [pt, r];
    }
    const snapped = nearestPointInMultiPolygon(pt[0], pt[1], safe);
    if (snapped && Math.hypot(pt[0] - snapped[0], pt[1] - snapped[1]) <= maxNudgeM) {
      const inner = bufferMultiPolygonRound(safe, -0.15);
      if (inner.length > 0) {
        const snappedIn = nearestPointInMultiPolygon(pt[0], pt[1], inner);
        if (snappedIn && Math.hypot(pt[0] - snappedIn[0], pt[1] - snappedIn[1]) <= maxNudgeM) {
          return [snappedIn, r];
        }
      }
      return [snapped, r];
    }
  }
  return null;
}

export function computeInwardEntranceAzimuth(bPoly: PcPolygon, entrancePt: Coord2D): number {
  const outer = bPoly[0] ?? [];
  let bestDist = Infinity;
  let bestSeg: readonly [Coord2D, Coord2D] | null = null;
  for (let i = 0; i < outer.length - 1; i++) {
    const p0: Coord2D = [outer[i][0], outer[i][1]];
    const p1: Coord2D = [outer[i + 1][0], outer[i + 1][1]];
    if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 1e-6) continue;
    const [dSq] = pointToSegmentDistSq(entrancePt[0], entrancePt[1], p0[0], p0[1], p1[0], p1[1]);
    const d = Math.sqrt(dSq);
    if (d < bestDist) {
      bestDist = d;
      bestSeg = [p0, p1];
    }
  }
  if (bestSeg) {
    const [a, b] = bestSeg;
    const sx = b[0] - a[0];
    const sy = b[1] - a[1];
    const sl = Math.hypot(sx, sy);
    const n1: Coord2D = [-sy / sl, sx / sl];
    const n2: Coord2D = [sy / sl, -sx / sl];
    const probe = 0.25;
    const in1 = pointInPolygon2D(entrancePt[0] + n1[0] * probe, entrancePt[1] + n1[1] * probe, bPoly);
    const in2 = pointInPolygon2D(entrancePt[0] + n2[0] * probe, entrancePt[1] + n2[1] * probe, bPoly);
    if (in1 && !in2) {
      return Math.round((((Math.atan2(n1[0], n1[1]) * 180.0) / Math.PI) + 360.0) % 360.0 * 10) / 10;
    }
    if (in2 && !in1) {
      return Math.round((((Math.atan2(n2[0], n2[1]) * 180.0) / Math.PI) + 360.0) % 360.0 * 10) / 10;
    }
  }
  const inner = representativePoint2D(bPoly);
  const dx = inner[0] - entrancePt[0];
  const dy = inner[1] - entrancePt[1];
  if (Math.hypot(dx, dy) < 1e-6) return 0.0;
  return Math.round((((Math.atan2(dx, dy) * 180.0) / Math.PI) + 360.0) % 360.0 * 10) / 10;
}
