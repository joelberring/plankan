/**
 * 3D roof face generators (flat, gable, hip, shed, and courtyard straight-skeleton roofs)
 * and watertight vertical wall / bottom-cap builders.
 */

import type { Pair as PcPair, Polygon as PcPolygon } from 'polygon-clipping';
import {
  intersectPolygons,
  polygonArea2D,
  principalMrrFrame,
  type MrrFrame,
} from '../envelope3d';
import type { Coord2D, Coord3D, Polygon3D } from '../types';
import {
  computeStraightSkeleton,
  ensureCCWPairRing,
  type SkelFace,
} from './straightSkeleton';
import type { RidgeMode, SurroundingRoofForm } from './types';

function stripZPolygon(poly: PcPolygon, zValue: number): Polygon3D {
  return poly.map((ring) => ring.map(([x, y]): Coord3D => [x, y, zValue]));
}

function applyZFnToPolygon(poly: PcPolygon, zFn: (x: number, y: number) => number): Polygon3D {
  return poly.map((ring) => ring.map(([x, y]): Coord3D => [x, y, zFn(x, y)]));
}

function uvToXy(u: number, v: number, frame: MrrFrame): Coord2D {
  return [
    frame.cx + u * frame.uDir[0] + v * frame.vDir[0],
    frame.cy + u * frame.uDir[1] + v * frame.vDir[1],
  ];
}

function xyToUv(x: number, y: number, frame: MrrFrame): Coord2D {
  const dx = x - frame.cx;
  const dy = y - frame.cy;
  return [dx * frame.uDir[0] + dy * frame.uDir[1], dx * frame.vDir[0] + dy * frame.vDir[1]];
}

function rectPolyFromUv(
  u0: number,
  u1: number,
  v0: number,
  v1: number,
  frame: MrrFrame,
): PcPolygon {
  const p0 = uvToXy(u0, v0, frame);
  const p1 = uvToXy(u1, v0, frame);
  const p2 = uvToXy(u1, v1, frame);
  const p3 = uvToXy(u0, v1, frame);
  return [
    ensureCCWPairRing([
      [p0[0], p0[1]],
      [p1[0], p1[1]],
      [p2[0], p2[1]],
      [p3[0], p3[1]],
      [p0[0], p0[1]],
    ]),
  ];
}

export function resolveRidgeFrame(
  poly: PcPolygon,
  ridgeMode: RidgeMode,
  ridgeAngleDeg: number,
): MrrFrame {
  if (ridgeMode === 'angle') {
    const rad = (ridgeAngleDeg * Math.PI) / 180;
    const uDir: Coord2D = [Math.cos(rad), Math.sin(rad)];
    const vDir: Coord2D = [-uDir[1], uDir[0]];
    const outer = poly[0] ?? [];
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const [x, y] of outer) {
      const u = x * uDir[0] + y * uDir[1];
      const v = x * vDir[0] + y * vDir[1];
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    if (Number.isFinite(minU) && Number.isFinite(minV)) {
      const midU = 0.5 * (minU + maxU);
      const midV = 0.5 * (minV + maxV);
      return {
        cx: midU * uDir[0] + midV * vDir[0],
        cy: midU * uDir[1] + midV * vDir[1],
        uDir,
        vDir,
        halfL: 0.5 * Math.max(maxU - minU, 0.2),
        halfW: 0.5 * Math.max(maxV - minV, 0.2),
      };
    }
  }
  const base = principalMrrFrame(poly);
  if (ridgeMode === 'across') {
    const uDir = base.vDir;
    const vDir: Coord2D = [-uDir[1], uDir[0]];
    return {
      cx: base.cx,
      cy: base.cy,
      uDir,
      vDir,
      halfL: base.halfW,
      halfW: base.halfL,
    };
  }
  return base;
}

function splitHolePolygons(poly: PcPolygon): PcPolygon[] {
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
    ensureCCWPairRing([
      [minX - pad, minY - pad],
      [midX, minY - pad],
      [midX, maxY + pad],
      [minX - pad, maxY + pad],
      [minX - pad, minY - pad],
    ]),
  ];
  const rightBox: PcPolygon = [
    ensureCCWPairRing([
      [midX, minY - pad],
      [maxX + pad, minY - pad],
      [maxX + pad, maxY + pad],
      [midX, maxY + pad],
      [midX, minY - pad],
    ]),
  ];
  const out: PcPolygon[] = [];
  for (const sub of [...intersectPolygons([poly], [leftBox]), ...intersectPolygons([poly], [rightBox])]) {
    if (sub.length > 1) out.push(...splitHolePolygons(sub));
    else if (polygonArea2D(sub) > 1e-6) out.push(sub);
  }
  return out;
}

function computeCourtyardPulpettak(
  footprint: PcPolygon,
): { readonly pieces: readonly SkelFace[]; readonly maxOuterD: number } | null {
  if (footprint.length === 0) return null;
  const outerSkel = computeStraightSkeleton([footprint[0]]);
  if (!outerSkel) return null;

  const pieces: SkelFace[] = [];
  let maxOuterD = 0;
  for (const f of outerSkel.faces) {
    for (const inter of intersectPolygons([f.poly], [footprint])) {
      for (const simple of splitHolePolygons(inter)) {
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

export function resolveCourtyardSpan(footprint: PcPolygon, roofForm: SurroundingRoofForm): number {
  if (roofForm === 'pulpettak') {
    const pData = computeCourtyardPulpettak(footprint);
    if (pData && pData.maxOuterD > 0.25) return pData.maxOuterD;
  }
  const skel = computeStraightSkeleton(footprint);
  if (skel && skel.maxT > 0.25) return skel.maxT;
  return principalMrrFrame(footprint).halfW;
}

function buildRoofFacesForBuilding(
  footprint: PcPolygon,
  roofForm: SurroundingRoofForm,
  eavesZ: number,
  ridgeZ: number,
  frame: MrrFrame,
): Polygon3D[] {
  if (roofForm === 'platt' || ridgeZ <= eavesZ + 1e-4) {
    return [stripZPolygon(footprint, ridgeZ)];
  }
  const rise = ridgeZ - eavesZ;

  if (footprint.length > 1) {
    if (roofForm === 'pulpettak') {
      const pData = computeCourtyardPulpettak(footprint);
      if (pData) {
        const slope = rise / Math.max(pData.maxOuterD, 1e-6);
        return pData.pieces.map((piece) =>
          applyZFnToPolygon(piece.poly, (x, y) => {
            const d = Math.max(0, (x - piece.p0[0]) * piece.n[0] + (y - piece.p0[1]) * piece.n[1]);
            return Math.min(ridgeZ, eavesZ + slope * d);
          }),
        );
      }
    }
    const skel = computeStraightSkeleton(footprint);
    if (skel) {
      const slope = rise / Math.max(skel.maxT, 1e-6);
      return skel.faces.map((face) =>
        applyZFnToPolygon(face.poly, (x, y) => {
          const d = Math.max(0, (x - face.p0[0]) * face.n[0] + (y - face.p0[1]) * face.n[1]);
          return Math.min(ridgeZ, eavesZ + slope * d);
        }),
      );
    }
    return [stripZPolygon(footprint, ridgeZ)];
  }

  const extent = 2 * (frame.halfL + frame.halfW) + 20;

  if (roofForm === 'pulpettak') {
    const shedZ = (x: number, y: number): number => {
      const [, v] = xyToUv(x, y, frame);
      const frac = Math.max(0, Math.min(1, (v + frame.halfW) / Math.max(2 * frame.halfW, 1e-6)));
      return eavesZ + rise * frac;
    };
    return [applyZFnToPolygon(footprint, shedZ)];
  }

  if (roofForm === 'valmat') {
    const r = Math.max(0, frame.halfL - frame.halfW);
    const slope = rise / Math.max(frame.halfW, 1e-6);
    const makePoly = (pts: readonly Coord2D[]): PcPolygon => [
      ensureCCWPairRing([...pts, pts[0]].map(([x, y]): PcPair => [x, y])),
    ];
    const sectors: PcPolygon[] = [
      makePoly([
        uvToXy(-r, 0, frame),
        uvToXy(r, 0, frame),
        uvToXy(r + extent, extent, frame),
        uvToXy(-r - extent, extent, frame),
      ]),
      makePoly([
        uvToXy(r, 0, frame),
        uvToXy(-r, 0, frame),
        uvToXy(-r - extent, -extent, frame),
        uvToXy(r + extent, -extent, frame),
      ]),
      makePoly([
        uvToXy(r, 0, frame),
        uvToXy(r + extent, -extent, frame),
        uvToXy(r + extent, extent, frame),
      ]),
      makePoly([
        uvToXy(-r, 0, frame),
        uvToXy(-r - extent, extent, frame),
        uvToXy(-r - extent, -extent, frame),
      ]),
    ];
    const valmatZ = (x: number, y: number, idx: number): number => {
      const [u, v] = xyToUv(x, y, frame);
      let d = 0;
      if (idx === 0) d = Math.max(0, v);
      else if (idx === 1) d = Math.max(0, -v);
      else if (idx === 2) d = Math.max(0, u - r);
      else d = Math.max(0, -r - u);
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

  // Default: sadeltak
  const slope = rise / Math.max(frame.halfW, 1e-6);
  const gableZ = (x: number, y: number): number => {
    const [, v] = xyToUv(x, y, frame);
    return Math.max(eavesZ, ridgeZ - slope * Math.abs(v));
  };
  const posHalf = rectPolyFromUv(-extent, extent, 0, extent, frame);
  const negHalf = rectPolyFromUv(-extent, extent, -extent, 0, frame);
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

/**
 * Build watertight vertical walls from `baseZ` up to the exact roof perimeter edges
 * so walls, gable triangles, and roof faces meet 1-to-1 with zero gaps or floating corners.
 */
export function buildWallsToRoof3d(
  footprint: PcPolygon,
  roofFaces: readonly Polygon3D[],
  baseZ: number,
  fallbackTopZ: number,
): Polygon3D[] {
  interface RoofEdgePt {
    readonly a: Coord3D;
    readonly b: Coord3D;
  }
  const roofBoundaryPts: Coord3D[] = [];
  const roofEdges: RoofEdgePt[] = [];
  for (const face of roofFaces) {
    for (const ring of face) {
      for (let i = 0; i < ring.length - 1; i++) {
        const a = ring[i];
        const b = ring[i + 1];
        roofBoundaryPts.push(a);
        roofEdges.push({ a, b });
      }
    }
  }

  const evalPointTopZ = (x: number, y: number): number => {
    let bestD = Infinity;
    let bestZ = fallbackTopZ;
    for (const edge of roofEdges) {
      const dx = edge.b[0] - edge.a[0];
      const dy = edge.b[1] - edge.a[1];
      const lenSq = dx * dx + dy * dy;
      const t =
        lenSq > 1e-12
          ? Math.max(0, Math.min(1, ((x - edge.a[0]) * dx + (y - edge.a[1]) * dy) / lenSq))
          : 0;
      const qx = edge.a[0] + t * dx;
      const qy = edge.a[1] + t * dy;
      const d = Math.hypot(x - qx, y - qy);
      if (d < bestD) {
        bestD = d;
        bestZ = edge.a[2] + t * (edge.b[2] - edge.a[2]);
        if (d <= 1e-5) break;
      }
    }
    return Math.max(baseZ + 0.05, bestZ);
  };

  const walls: Polygon3D[] = [];
  for (const ring of footprint) {
    for (let i = 0; i < ring.length - 1; i++) {
      const a2 = ring[i];
      const b2 = ring[i + 1];
      const ex = b2[0] - a2[0];
      const ey = b2[1] - a2[1];
      const len = Math.hypot(ex, ey);
      if (len < 1e-5) continue;

      const za = evalPointTopZ(a2[0], a2[1]);
      const zb = evalPointTopZ(b2[0], b2[1]);

      // Collect any intermediate roof vertices lying on segment a2 -> b2
      const mids: Array<{ t: number; pt: Coord3D }> = [];
      for (const rp of roofBoundaryPts) {
        const px = rp[0] - a2[0];
        const py = rp[1] - a2[1];
        const t = (px * ex + py * ey) / (len * len);
        if (t <= 1e-4 || t >= 1 - 1e-4) continue;
        const projX = a2[0] + t * ex;
        const projY = a2[1] + t * ey;
        if (Math.hypot(rp[0] - projX, rp[1] - projY) <= 1e-3) {
          if (!mids.some((m) => Math.abs(m.t - t) <= 1e-4)) {
            mids.push({ t, pt: [projX, projY, Math.max(baseZ + 0.05, rp[2])] });
          }
        }
      }
      mids.sort((m1, m2) => m1.t - m2.t);

      const wallRing: Coord3D[] = [
        [a2[0], a2[1], baseZ],
        [b2[0], b2[1], baseZ],
        [b2[0], b2[1], zb],
      ];
      for (let m = mids.length - 1; m >= 0; m--) {
        wallRing.push(mids[m].pt);
      }
      wallRing.push([a2[0], a2[1], za], [a2[0], a2[1], baseZ]);
      walls.push([wallRing]);
    }
  }
  return walls;
}

export function buildBottomCap3d(footprint: PcPolygon, baseZ: number): Polygon3D[] {
  // Reverse rings relative to top so normal faces downward (0, 0, -1)
  return [
    footprint.map((ring) => [...ring].reverse().map(([x, y]): Coord3D => [x, y, baseZ])),
  ];
}

export function buildBuildingSolidFromFootprint(
  footprint: PcPolygon,
  baseZ: number,
  eavesZ: number,
  ridgeZ: number,
  roofForm: SurroundingRoofForm,
  ridgeFrame: MrrFrame,
): {
  readonly roof3d: Polygon3D[];
  readonly walls3d: Polygon3D[];
  readonly bottom3d: Polygon3D[];
  readonly faces3d: Polygon3D[];
} {
  const roof3d = buildRoofFacesForBuilding(footprint, roofForm, eavesZ, ridgeZ, ridgeFrame);
  const walls3d = buildWallsToRoof3d(footprint, roof3d, baseZ, eavesZ);
  const bottom3d = buildBottomCap3d(footprint, baseZ);
  return {
    roof3d,
    walls3d,
    bottom3d,
    faces3d: [...walls3d, ...roof3d, ...bottom3d],
  };
}
