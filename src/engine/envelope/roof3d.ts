import type { Pair as PcPair, Polygon as PcPolygon } from 'polygon-clipping';
import type { Coord2D, Polygon3D, Ring3D } from '../types';
import {
  applyZFnToPolygon,
  ensureCCW,
  intersectPolygons,
  polygonArea2D,
  stripZPolygon,
} from './geom2d';
import { principalMrrFrame, rectPolyFromUv, uvToXy, xyToUv } from './mrr';
import { computeStraightSkeleton2D, type StraightSkeletonFace } from './straightSkeleton';
import type { RoofType } from './types';

export function buildFlatRoofCap3d(
  footprint: PcPolygon,
  facadeTopZ: number,
  roofTopZ: number,
): Polygon3D[] {
  const faces: Polygon3D[] = [stripZPolygon(footprint, roofTopZ)];
  for (const ring of footprint) {
    for (let i = 0; i < ring.length - 1; i++) {
      const a = ring[i];
      const b = ring[i + 1];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-4) continue;
      faces.push([
        [
          [a[0], a[1], facadeTopZ],
          [b[0], b[1], facadeTopZ],
          [b[0], b[1], roofTopZ],
          [a[0], a[1], roofTopZ],
          [a[0], a[1], facadeTopZ],
        ],
      ]);
    }
  }
  return faces;
}

function splitHolePolygons2D(poly: PcPolygon): PcPolygon[] {
  if (poly.length <= 1) return [poly];
  const hole = poly[1];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of poly[0]) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  let hx0 = Infinity;
  let hx1 = -Infinity;
  for (const [x] of hole) {
    if (x < hx0) hx0 = x;
    if (x > hx1) hx1 = x;
  }
  const midX = 0.5 * (hx0 + hx1);
  const pad = Math.max(maxX - minX, maxY - minY, 10) + 10;
  const leftBox: PcPolygon = [
    ensureCCW([
      [minX - pad, minY - pad],
      [midX, minY - pad],
      [midX, maxY + pad],
      [minX - pad, maxY + pad],
      [minX - pad, minY - pad],
    ]),
  ];
  const rightBox: PcPolygon = [
    ensureCCW([
      [midX, minY - pad],
      [maxX + pad, minY - pad],
      [maxX + pad, maxY + pad],
      [midX, maxY + pad],
      [midX, minY - pad],
    ]),
  ];
  const out: PcPolygon[] = [];
  for (const sub of [...intersectPolygons([poly], [leftBox]), ...intersectPolygons([poly], [rightBox])]) {
    if (sub.length > 1) out.push(...splitHolePolygons2D(sub));
    else if (polygonArea2D(sub) > 1e-6) out.push(sub);
  }
  return out;
}

interface CourtyardPulpettakData {
  readonly pieces: readonly StraightSkeletonFace[];
  readonly maxOuterD: number;
}

function computeCourtyardPulpettakData(footprint: PcPolygon): CourtyardPulpettakData | null {
  if (footprint.length === 0) return null;
  const outerSkel = computeStraightSkeleton2D([footprint[0]]);
  if (!outerSkel) return null;

  const pieces: StraightSkeletonFace[] = [];
  let maxOuterD = 0;
  for (const f of outerSkel.faces) {
    for (const inter of intersectPolygons([f.poly], [footprint])) {
      for (const simple of splitHolePolygons2D(inter)) {
        if (polygonArea2D(simple) <= 1e-6) continue;
        pieces.push({ poly: simple, p0: f.p0, n: f.n });
        for (const [x, y] of simple[0]) {
          const d = (x - f.p0[0]) * f.n[0] + (y - f.p0[1]) * f.n[1];
          if (d > maxOuterD) maxOuterD = d;
        }
      }
    }
  }
  if (pieces.length === 0 || maxOuterD <= 1e-6) return null;
  return { pieces, maxOuterD };
}

export function resolveCourtyardRoofSpan(footprint: PcPolygon, roofType: RoofType): number {
  if (roofType === 'pulpettak') {
    const pData = computeCourtyardPulpettakData(footprint);
    if (pData && pData.maxOuterD > 0.25) return pData.maxOuterD;
  }
  const skel = computeStraightSkeleton2D(footprint);
  if (skel && skel.maxT > 0.25) return skel.maxT;
  return principalMrrFrame(footprint).halfW;
}

function buildCourtyardRoofFaces3d(
  footprint: PcPolygon,
  roofType: RoofType,
  eavesZ: number,
  ridgeZ: number,
): Polygon3D[] {
  const rise = ridgeZ - eavesZ;
  if (rise <= 1e-4) return [stripZPolygon(footprint, ridgeZ)];

  if (roofType === 'pulpettak') {
    const pData = computeCourtyardPulpettakData(footprint);
    if (pData) {
      const slope = rise / Math.max(pData.maxOuterD, 1e-6);
      return pData.pieces.map((piece) =>
        applyZFnToPolygon(piece.poly, (x, y) => {
          const d = Math.max(0.0, (x - piece.p0[0]) * piece.n[0] + (y - piece.p0[1]) * piece.n[1]);
          return Math.min(ridgeZ, eavesZ + slope * d);
        }),
      );
    }
  }

  const skel = computeStraightSkeleton2D(footprint);
  if (skel) {
    const slope = rise / Math.max(skel.maxT, 1e-6);
    return skel.faces.map((face) =>
      applyZFnToPolygon(face.poly, (x, y) => {
        const d = Math.max(0.0, (x - face.p0[0]) * face.n[0] + (y - face.p0[1]) * face.n[1]);
        return Math.min(ridgeZ, eavesZ + slope * d);
      }),
    );
  }

  return [stripZPolygon(footprint, ridgeZ)];
}

export function buildCourtyardPulpettakWalls3d(
  footprint: PcPolygon,
  eavesZ: number,
  ridgeZ: number,
): Polygon3D[] {
  if (footprint.length <= 1 || ridgeZ <= eavesZ + 1e-4) return [];
  const pData = computeCourtyardPulpettakData(footprint);
  if (!pData) return [];

  const rise = ridgeZ - eavesZ;
  const slope = rise / Math.max(pData.maxOuterD, 1e-6);

  const evalOuterZ = (x: number, y: number): number => {
    let bestD = Infinity;
    for (const piece of pData.pieces) {
      const d = (x - piece.p0[0]) * piece.n[0] + (y - piece.p0[1]) * piece.n[1];
      if (d >= -1e-4 && d < bestD) bestD = Math.max(0.0, d);
    }
    if (!Number.isFinite(bestD)) bestD = pData.maxOuterD;
    return Math.min(ridgeZ, eavesZ + slope * bestD);
  };

  const walls: Polygon3D[] = [];
  for (let rIdx = 1; rIdx < footprint.length; rIdx++) {
    const ring = footprint[rIdx];
    for (let i = 0; i < ring.length - 1; i++) {
      const a: Coord2D = [ring[i][0], ring[i][1]];
      const b: Coord2D = [ring[i + 1][0], ring[i + 1][1]];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-4) continue;
      const za = evalOuterZ(a[0], a[1]);
      const zb = evalOuterZ(b[0], b[1]);
      if (Math.max(za, zb) <= eavesZ + 1e-3) continue;
      if (za > eavesZ + 1e-3 && zb > eavesZ + 1e-3) {
        walls.push([
          [
            [a[0], a[1], eavesZ],
            [b[0], b[1], eavesZ],
            [b[0], b[1], zb],
            [a[0], a[1], za],
            [a[0], a[1], eavesZ],
          ],
        ]);
      } else if (zb > eavesZ + 1e-3) {
        walls.push([
          [
            [a[0], a[1], eavesZ],
            [b[0], b[1], eavesZ],
            [b[0], b[1], zb],
            [a[0], a[1], eavesZ],
          ],
        ]);
      } else {
        walls.push([
          [
            [a[0], a[1], eavesZ],
            [b[0], b[1], eavesZ],
            [a[0], a[1], za],
            [a[0], a[1], eavesZ],
          ],
        ]);
      }
    }
  }
  return walls;
}

export function buildRoofFaces3d(
  footprint: PcPolygon,
  roofType: RoofType,
  eavesZ: number,
  ridgeZ: number,
): Polygon3D[] {
  if (roofType === 'platt' || ridgeZ <= eavesZ + 1e-4) {
    return [stripZPolygon(footprint, ridgeZ)];
  }
  if (footprint.length > 1) {
    return buildCourtyardRoofFaces3d(footprint, roofType, eavesZ, ridgeZ);
  }

  const frame = principalMrrFrame(footprint);
  const rise = ridgeZ - eavesZ;
  const extent = 2.0 * (frame.halfL + frame.halfW) + 20.0;

  if (roofType === 'pulpettak') {
    const shedZ = (x: number, y: number): number => {
      const [, v] = xyToUv(x, y, frame);
      const frac = Math.max(0.0, Math.min(1.0, (v + frame.halfW) / Math.max(2.0 * frame.halfW, 1e-6)));
      return eavesZ + rise * frac;
    };
    return [applyZFnToPolygon(footprint, shedZ)];
  }

  if (roofType === 'valmat') {
    const r = Math.max(0.0, frame.halfL - frame.halfW);
    const slope = rise / Math.max(frame.halfW, 1e-6);

    const makePoly = (pts: readonly Coord2D[]): PcPolygon => [
      ensureCCW([...pts, pts[0]].map(([x, y]): PcPair => [x, y])),
    ];

    const sectors: PcPolygon[] = [
      makePoly([
        uvToXy(-r, 0.0, frame),
        uvToXy(r, 0.0, frame),
        uvToXy(r + extent, extent, frame),
        uvToXy(-r - extent, extent, frame),
      ]),
      makePoly([
        uvToXy(r, 0.0, frame),
        uvToXy(-r, 0.0, frame),
        uvToXy(-r - extent, -extent, frame),
        uvToXy(r + extent, -extent, frame),
      ]),
      makePoly([
        uvToXy(r, 0.0, frame),
        uvToXy(r + extent, -extent, frame),
        uvToXy(r + extent, extent, frame),
      ]),
      makePoly([
        uvToXy(-r, 0.0, frame),
        uvToXy(-r - extent, extent, frame),
        uvToXy(-r - extent, -extent, frame),
      ]),
    ];

    const valmatZ = (x: number, y: number, idx: number): number => {
      const [u, v] = xyToUv(x, y, frame);
      let d = 0;
      if (idx === 0) d = Math.max(0.0, v);
      else if (idx === 1) d = Math.max(0.0, -v);
      else if (idx === 2) d = Math.max(0.0, u - r);
      else d = Math.max(0.0, -r - u);
      return Math.max(eavesZ, ridgeZ - slope * d);
    };

    const faces: Polygon3D[] = [];
    for (let idx = 0; idx < sectors.length; idx++) {
      const pieces = intersectPolygons([footprint], [sectors[idx]]);
      for (const sub of pieces) {
        faces.push(applyZFnToPolygon(sub, (x, y) => valmatZ(x, y, idx)));
      }
    }
    if (faces.length > 0) return faces;
  }

  // Default: sadeltak (gable roof) — split along ridge line (v = 0)
  const slope = rise / Math.max(frame.halfW, 1e-6);
  const gableZ = (x: number, y: number): number => {
    const [, v] = xyToUv(x, y, frame);
    return Math.max(eavesZ, ridgeZ - slope * Math.abs(v));
  };

  const posHalf = rectPolyFromUv(-extent, extent, 0.0, extent, frame);
  const negHalf = rectPolyFromUv(-extent, extent, -extent, 0.0, frame);
  const facesGable: Polygon3D[] = [];
  for (const half of [posHalf, negHalf]) {
    for (const sub of intersectPolygons([footprint], [half])) {
      facesGable.push(applyZFnToPolygon(sub, gableZ));
    }
  }
  if (facesGable.length === 0) {
    facesGable.push(applyZFnToPolygon(footprint, gableZ));
  }
  return facesGable;
}

export function buildGableEndWalls3d(
  footprint: PcPolygon,
  eavesZ: number,
  ridgeZ: number,
): Polygon3D[] {
  if (ridgeZ <= eavesZ + 1e-4) return [];
  if (footprint.length > 1) return [];
  const frame = principalMrrFrame(footprint);
  const rise = ridgeZ - eavesZ;
  const slope = rise / Math.max(frame.halfW, 1e-6);

  const gableZ = (x: number, y: number): number => {
    const [, v] = xyToUv(x, y, frame);
    return Math.max(eavesZ, ridgeZ - slope * Math.abs(v));
  };

  const walls: Polygon3D[] = [];
  for (const ring of footprint) {
    for (let i = 0; i < ring.length - 1; i++) {
      const p0: Coord2D = [ring[i][0], ring[i][1]];
      const p1: Coord2D = [ring[i + 1][0], ring[i + 1][1]];
      if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 1e-4) continue;
      const [, v0] = xyToUv(p0[0], p0[1], frame);
      const [, v1] = xyToUv(p1[0], p1[1], frame);
      const z0 = gableZ(p0[0], p0[1]);
      const z1 = gableZ(p1[0], p1[1]);

      const segments: Array<readonly [Coord2D, Coord2D, number, number]> = [];
      if (v0 * v1 < -1e-10) {
        const t = Math.abs(v0) / (Math.abs(v0) + Math.abs(v1));
        const pm: Coord2D = [p0[0] + t * (p1[0] - p0[0]), p0[1] + t * (p1[1] - p0[1])];
        const zm = ridgeZ;
        if (z0 <= eavesZ + 1e-3 && z1 <= eavesZ + 1e-3) {
          const tri: Ring3D = [
            [p0[0], p0[1], eavesZ],
            [p1[0], p1[1], eavesZ],
            [pm[0], pm[1], zm],
            [p0[0], p0[1], eavesZ],
          ];
          walls.push([tri]);
          continue;
        }
        segments.push([p0, pm, z0, zm], [pm, p1, zm, z1]);
      } else {
        segments.push([p0, p1, z0, z1]);
      }

      for (const [a, b, za, zb] of segments) {
        if (Math.max(za, zb) <= eavesZ + 1e-3) continue;
        if (za > eavesZ + 1e-3 && zb > eavesZ + 1e-3) {
          walls.push([
            [
              [a[0], a[1], eavesZ],
              [b[0], b[1], eavesZ],
              [b[0], b[1], zb],
              [a[0], a[1], za],
              [a[0], a[1], eavesZ],
            ],
          ]);
        } else if (zb > eavesZ + 1e-3) {
          walls.push([
            [
              [a[0], a[1], eavesZ],
              [b[0], b[1], eavesZ],
              [b[0], b[1], zb],
              [a[0], a[1], eavesZ],
            ],
          ]);
        } else {
          walls.push([
            [
              [a[0], a[1], eavesZ],
              [b[0], b[1], eavesZ],
              [a[0], a[1], za],
              [a[0], a[1], eavesZ],
            ],
          ]);
        }
      }
    }
  }
  return walls;
}
