/**
 * Directional shadow vector and deterministic greenery auto-population for Studio.
 */

import type { Polygon as PcPolygon } from 'polygon-clipping';
import {
  BUILDABLE_KVARTERSMARK_CODES,
  build3dEnvelope,
  differencePolygons,
  extractPolygons2D,
  pointInPolygon2D,
  pointToPolygonDistance2D,
  polygonArea2D,
  principalMrrFrame,
  representativePoint2D,
  unionPolygons,
} from '../envelope3d';
import type { Coord2D } from '../types';
import type {
  AutoPopulateInputLayers,
  StudioLineItem,
  StudioTreeItem,
  StudioTreeKind,
} from './types';

/**
 * Computes the 2D ground shadow vector `(dx, dy)` in meters for a sun coming from `azimuthDeg`
 * (compass degrees: 0 = North/+Y, 90 = East/+X, 180 = South/-Y, 225 = SW, 270 = West/-X).
 * Map Y increases northward, so shadow is cast opposite to the sun vector.
 */
export function computeDirectionalShadowVector(
  azimuthDeg: number,
  lengthFactor: number,
  heightM: number,
): [number, number] {
  const az = Number.isFinite(azimuthDeg) ? azimuthDeg : 225;
  const lf = Number.isFinite(lengthFactor) ? Math.max(0, lengthFactor) : 0;
  const h = Number.isFinite(heightM) ? Math.max(0, heightM) : 0;
  const dist = lf * h;
  if (dist === 0) return [0, 0];
  const azRad = (az * Math.PI) / 180.0;
  const dx = -Math.sin(azRad) * dist;
  const dy = -Math.cos(azRad) * dist;
  return [Object.is(dx, -0) ? 0 : dx, Object.is(dy, -0) ? 0 : dy];
}

function mulberry32(seed: number): () => number {
  let state = (Math.floor(seed) >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates an organic, deterministic alley / tree row along segment `a -> b`.
 */
export function generateAlleyTrees(
  a: Coord2D,
  b: Coord2D,
  spacingM: number,
  kind: StudioTreeKind,
  radiusM: number,
  baseSeed: number,
): StudioTreeItem[] {
  if (
    !Number.isFinite(a[0]) ||
    !Number.isFinite(a[1]) ||
    !Number.isFinite(b[0]) ||
    !Number.isFinite(b[1])
  ) {
    return [];
  }
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthM = Math.hypot(dx, dy);
  const safeRadius = Number.isFinite(radiusM) ? Math.max(0.5, Math.min(20, radiusM)) : 3.0;
  const safeSpacing = Number.isFinite(spacingM) ? Math.max(1.0, spacingM) : 12.0;
  const cleanSeed = Number.isFinite(baseSeed) ? Math.abs(Math.floor(baseSeed)) : 1;

  if (lengthM < 0.05) {
    return [
      {
        id: `alley_${cleanSeed}_0`,
        kind,
        x: a[0],
        y: a[1],
        radiusM: safeRadius,
        seed: cleanSeed,
      },
    ];
  }

  const ux = dx / lengthM;
  const uy = dy / lengthM;
  const nx = -uy;
  const ny = ux;
  const count = Math.max(2, Math.round(lengthM / safeSpacing) + 1);
  const items: StudioTreeItem[] = [];

  for (let i = 0; i < count; i++) {
    const rng = mulberry32(cleanSeed + i * 7919 + 17);
    const tBase = count === 1 ? 0.5 : i / (count - 1);
    const tJitter =
      i === 0 || i === count - 1
        ? 0
        : (rng() - 0.5) * Math.min(0.05, 0.35 / Math.max(1, lengthM));
    const t = Math.max(0, Math.min(1, tBase + tJitter));
    const lateralOffset = (rng() - 0.5) * Math.min(0.45, safeRadius * 0.14);
    const radiusScale = 0.88 + rng() * 0.24;
    const r = Math.round(safeRadius * radiusScale * 100) / 100;

    items.push({
      id: `alley_${cleanSeed}_${i}`,
      kind,
      x: a[0] + dx * t + nx * lateralOffset,
      y: a[1] + dy * t + ny * lateralOffset,
      radiusM: r,
      seed: cleanSeed + i * 101 + 1,
    });
  }

  return items;
}

function pointInsideAnyPolygon(px: number, py: number, polys: readonly PcPolygon[]): boolean {
  for (const poly of polys) {
    if (pointInPolygon2D(px, py, poly)) return true;
  }
  return false;
}

function minDistanceToPolygons(px: number, py: number, polys: readonly PcPolygon[]): number {
  let best = Infinity;
  for (const poly of polys) {
    const d = pointToPolygonDistance2D(px, py, poly);
    if (d < best) best = d;
  }
  return best;
}

function clipSegmentInsidePolygon(
  a: Coord2D,
  b: Coord2D,
  poly: PcPolygon,
  steps = 24,
): Coord2D[] {
  const insidePts: Coord2D[] = [];
  let bestRun: Coord2D[] = [];
  let current: Coord2D[] = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = a[0] + (b[0] - a[0]) * t;
    const y = a[1] + (b[1] - a[1]) * t;
    if (pointInPolygon2D(x, y, poly)) {
      current.push([x, y]);
    } else if (current.length > 0) {
      if (current.length > bestRun.length) bestRun = current;
      current = [];
    }
  }
  if (current.length > bestRun.length) bestRun = current;
  if (bestRun.length >= 2) {
    insidePts.push(bestRun[0], bestRun[bestRun.length - 1]);
  }
  return insidePts;
}

interface PlacedCircle {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

function canPlaceTree(
  x: number,
  y: number,
  r: number,
  buildingPolys: readonly PcPolygon[],
  planPolys: readonly PcPolygon[],
  occupied: readonly PlacedCircle[],
  hostPoly?: PcPolygon,
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r)) return false;
  if (planPolys.length > 0 && !pointInsideAnyPolygon(x, y, planPolys)) return false;
  if (hostPoly && !pointInPolygon2D(x, y, hostPoly)) return false;
  if (buildingPolys.length > 0) {
    if (pointInsideAnyPolygon(x, y, buildingPolys)) return false;
    const minBuildingClearance = Math.max(1.2, r * 0.55);
    if (minDistanceToPolygons(x, y, buildingPolys) < minBuildingClearance) return false;
  }
  for (const occ of occupied) {
    if (Math.hypot(x - occ.x, y - occ.y) < r + occ.r + 0.65) {
      return false;
    }
  }
  return true;
}

/**
 * Automatically populates studio greenery (`trees` and landscape `lines`) along streets,
 * parks, and courtyards while avoiding building envelopes and existing trees.
 */
export function autoPopulateStudioGreenery(
  layers: AutoPopulateInputLayers,
  existingTrees: readonly StudioTreeItem[] = [],
): { trees: StudioTreeItem[]; lines: StudioLineItem[] } {
  const planPolys = (layers.planomrade ?? []).flatMap((f) => extractPolygons2D(f.geometry));
  const buildingPolys: PcPolygon[] = [];

  if ((layers.anvandningsomrade ?? []).length > 0) {
    const env = build3dEnvelope(layers);
    for (const feat of env.features) {
      const pt = String(feat.properties.part_type ?? '');
      if (pt === 'facade' || pt === 'korsmark_accessory') {
        buildingPolys.push(...extractPolygons2D(feat.geometry));
      }
    }
  }

  for (const feat of layers.illustration_yta ?? []) {
    const typ = String(feat.properties.typ ?? '').toLowerCase();
    if (
      typ === 'byggnad_illustration' ||
      typ === 'komplementbyggnad' ||
      typ === 'takfall_sol' ||
      typ === 'takfall_skugga'
    ) {
      buildingPolys.push(...extractPolygons2D(feat.geometry));
    }
  }

  const buildingUnion = buildingPolys.length > 0 ? unionPolygons(buildingPolys) : [];
  const occupied: PlacedCircle[] = existingTrees.map((t) => ({
    x: t.x,
    y: t.y,
    r: Math.max(0.5, t.radiusM),
  }));

  const trees: StudioTreeItem[] = [];
  const lines: StudioLineItem[] = [];
  let seq = 1;
  let lineSeq = 1;

  const tryAddTree = (
    x: number,
    y: number,
    r: number,
    kind: StudioTreeKind,
    label: string,
    hostPoly?: PcPolygon,
  ): boolean => {
    if (!canPlaceTree(x, y, r, buildingUnion, planPolys, occupied, hostPoly)) {
      return false;
    }
    const id = `auto_tree_${seq}`;
    const seed = 4200 + seq * 137;
    seq += 1;
    trees.push({
      id,
      kind,
      x,
      y,
      radiusM: Math.round(r * 100) / 100,
      seed,
      label,
    });
    occupied.push({ x, y, r });
    return true;
  };

  for (const anv of layers.anvandningsomrade ?? []) {
    const polys = extractPolygons2D(anv.geometry);
    if (polys.length === 0) continue;
    const form = String(anv.properties.anvandningsform ?? '');
    const bet = String(anv.properties.primar_beteckning ?? '');
    const baseCode = bet.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();

    if (baseCode === 'GATA' || baseCode === 'V\u00c4G' || baseCode === 'GCV\u00c4G') {
      for (const gPoly of polys) {
        const frame = principalMrrFrame(gPoly);
        if (frame.halfL < 4 || frame.halfW < 2.2) continue;
        const sideOffsets = frame.halfW >= 4.5 ? [frame.halfW * 0.68, -frame.halfW * 0.68] : [frame.halfW * 0.62];
        for (const vOff of sideOffsets) {
          const rawA: Coord2D = [
            frame.cx - frame.halfL * 0.82 * frame.uDir[0] + vOff * frame.vDir[0],
            frame.cy - frame.halfL * 0.82 * frame.uDir[1] + vOff * frame.vDir[1],
          ];
          const rawB: Coord2D = [
            frame.cx + frame.halfL * 0.82 * frame.uDir[0] + vOff * frame.vDir[0],
            frame.cy + frame.halfL * 0.82 * frame.uDir[1] + vOff * frame.vDir[1],
          ];
          const clipped = clipSegmentInsidePolygon(rawA, rawB, gPoly, 28);
          if (clipped.length < 2) continue;
          const alley = generateAlleyTrees(
            clipped[0],
            clipped[1],
            15.0,
            'lovtrad_tysk',
            3.0,
            400 + seq * 31,
          );
          for (const cand of alley) {
            tryAddTree(cand.x, cand.y, cand.radiusM, cand.kind, 'Gatutr\u00e4d (all\u00e9)', gPoly);
          }
        }
      }
    } else if (baseCode === 'PARK' || baseCode === 'NATUR' || baseCode === 'SKYDD') {
      const parkKinds: readonly StudioTreeKind[] = [
        'lovtrad_tysk',
        'solitar',
        'barrtrad',
        'prydnadstrad',
        'buske',
      ];
      for (const pPoly of polys) {
        const area = polygonArea2D(pPoly);
        const frame = principalMrrFrame(pPoly);
        const rawPathPts: Coord2D[] = [
          [
            frame.cx - frame.halfL * 0.78 * frame.uDir[0] - frame.halfW * 0.1 * frame.vDir[0],
            frame.cy - frame.halfL * 0.78 * frame.uDir[1] - frame.halfW * 0.1 * frame.vDir[1],
          ],
          [
            frame.cx + frame.halfW * 0.12 * frame.vDir[0],
            frame.cy + frame.halfW * 0.12 * frame.vDir[1],
          ],
          [
            frame.cx + frame.halfL * 0.78 * frame.uDir[0] - frame.halfW * 0.08 * frame.vDir[0],
            frame.cy + frame.halfL * 0.78 * frame.uDir[1] - frame.halfW * 0.08 * frame.vDir[1],
          ],
        ];
        const pathPts: Coord2D[] = rawPathPts.filter((pt) => pointInPolygon2D(pt[0], pt[1], pPoly));

        if (area >= 120 && pathPts.length >= 2) {
          lines.push({
            id: `auto_line_${lineSeq++}`,
            kind: 'gangstrak',
            points: pathPts,
            widthM: 2.0,
            label: 'Parkstr\u00e5k',
          });
        }

        const stepU = Math.max(9.5, Math.min(16, frame.halfL * 0.45));
        const stepV = Math.max(8.5, Math.min(14, frame.halfW * 0.55));
        let idx = 0;
        for (let u = -frame.halfL * 0.78; u <= frame.halfL * 0.78; u += stepU) {
          for (let v = -frame.halfW * 0.72; v <= frame.halfW * 0.72; v += stepV) {
            const rng = mulberry32(9100 + seq * 53 + idx * 97);
            const jU = u + (rng() - 0.5) * stepU * 0.42;
            const jV = v + (rng() - 0.5) * stepV * 0.42;
            const x = frame.cx + jU * frame.uDir[0] + jV * frame.vDir[0];
            const y = frame.cy + jU * frame.uDir[1] + jV * frame.vDir[1];
            const kind = parkKinds[idx % parkKinds.length];
            const r =
              kind === 'buske'
                ? 1.7 + rng() * 0.6
                : kind === 'solitar'
                  ? 4.0 + rng() * 0.8
                  : 2.8 + rng() * 1.1;
            tryAddTree(x, y, r, kind, 'Parkvegetation', pPoly);
            idx += 1;
          }
        }
      }
    } else if (form === 'Kvartersmark' || BUILDABLE_KVARTERSMARK_CODES.has(baseCode)) {
      const yardPolys = buildingUnion.length > 0 ? differencePolygons(polys, buildingUnion) : polys;
      const yardKinds: readonly StudioTreeKind[] = ['prydnadstrad', 'lovtrad_tysk', 'buske', 'solitar'];
      for (const yPoly of yardPolys) {
        const yArea = polygonArea2D(yPoly);
        if (yArea < 24) continue;
        const rep = representativePoint2D(yPoly);
        const frame = principalMrrFrame(yPoly);
        const candidates: Coord2D[] = [
          rep,
          [
            rep[0] + frame.uDir[0] * Math.min(7, frame.halfL * 0.4),
            rep[1] + frame.uDir[1] * Math.min(7, frame.halfL * 0.4),
          ],
          [
            rep[0] - frame.uDir[0] * Math.min(7, frame.halfL * 0.4),
            rep[1] - frame.uDir[1] * Math.min(7, frame.halfL * 0.4),
          ],
          [
            rep[0] + frame.vDir[0] * Math.min(5, frame.halfW * 0.35),
            rep[1] + frame.vDir[1] * Math.min(5, frame.halfW * 0.35),
          ],
        ];

        for (let c = 0; c < candidates.length; c++) {
          const [cx, cy] = candidates[c];
          const kind = yardKinds[c % yardKinds.length];
          const r = kind === 'buske' ? 1.6 : kind === 'solitar' ? 3.5 : 2.5;
          if (!tryAddTree(cx, cy, r, kind, 'G\u00e5rdstr\u00e4d', yPoly)) {
            tryAddTree(cx, cy, 1.6, 'buske', 'G\u00e5rdsbuske', yPoly);
          }
        }

        if (yArea >= 140 && frame.halfL >= 8) {
          const hedgeA: Coord2D = [
            frame.cx - frame.halfL * 0.55 * frame.uDir[0] + frame.halfW * 0.65 * frame.vDir[0],
            frame.cy - frame.halfL * 0.55 * frame.uDir[1] + frame.halfW * 0.65 * frame.vDir[1],
          ];
          const hedgeB: Coord2D = [
            frame.cx + frame.halfL * 0.55 * frame.uDir[0] + frame.halfW * 0.65 * frame.vDir[0],
            frame.cy + frame.halfL * 0.55 * frame.uDir[1] + frame.halfW * 0.65 * frame.vDir[1],
          ];
          const clipped = clipSegmentInsidePolygon(hedgeA, hedgeB, yPoly, 20);
          if (
            clipped.length >= 2 &&
            !pointInsideAnyPolygon(clipped[0][0], clipped[0][1], buildingUnion) &&
            !pointInsideAnyPolygon(clipped[1][0], clipped[1][1], buildingUnion)
          ) {
            lines.push({
              id: `auto_line_${lineSeq++}`,
              kind: 'hack',
              points: clipped,
              widthM: 1.0,
              label: 'G\u00e5rdsh\u00e4ck',
            });
          }
        }
      }
    }
  }

  return { trees, lines };
}
