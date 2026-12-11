/**
 * Geometry slicing, plane-fitting, and property extraction helpers for cross-sections.
 */

import type { Polygon as PcPolygon } from 'polygon-clipping';
import type { Envelope3DFeature } from '../envelope3d';
import type {
  EngineFeature,
  EngineGeometry,
  FeatureProperties,
  Polygon3D,
} from '../types';
import type { SectionHeightPoint } from './types';

export function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round((val + Number.EPSILON) * factor) / factor;
}

export function normalizeEndpointLabels(rawLabel: string, flip: boolean): readonly [string, string] {
  const cleaned = (rawLabel || "A–A'").trim();
  const dashSplit = cleaned.split(/[–—-]/).map((s) => s.trim()).filter(Boolean);
  const a = dashSplit[0] ?? 'A';
  let b = dashSplit[1] ?? `${a}'`;
  if (a === b) b = `${a}'`;
  return flip ? [b, a] : [a, b];
}

export function sliceIntervalsForPolygon(
  poly: PcPolygon,
  ax: number,
  ay: number,
  dx: number,
  dy: number,
  minS: number,
  maxS: number,
): Array<readonly [number, number]> {
  const nx = -dy;
  const ny = dx;
  const crossings: number[] = [];

  for (const ring of poly) {
    if (ring.length < 4) continue;
    for (let i = 0; i < ring.length - 1; i++) {
      const p0 = ring[i];
      const p1 = ring[i + 1];
      const v0 = (p0[0] - ax) * nx + (p0[1] - ay) * ny;
      const v1 = (p1[0] - ax) * nx + (p1[1] - ay) * ny;
      if ((v0 <= 0 && v1 > 0) || (v1 <= 0 && v0 > 0)) {
        const u0 = (p0[0] - ax) * dx + (p0[1] - ay) * dy;
        const u1 = (p1[0] - ax) * dx + (p1[1] - ay) * dy;
        const t = (0 - v0) / (v1 - v0);
        crossings.push(u0 + t * (u1 - u0));
      }
    }
  }

  if (crossings.length < 2) return [];
  crossings.sort((a, b) => a - b);

  const out: Array<readonly [number, number]> = [];
  for (let i = 0; i + 1 < crossings.length; i += 2) {
    const s0 = Math.max(minS, crossings[i]);
    const s1 = Math.min(maxS, crossings[i + 1]);
    if (s1 - s0 > 1e-3) {
      out.push([s0, s1]);
    }
  }
  return out;
}

export function mergeIntervals(
  intervals: ReadonlyArray<readonly [number, number]>,
  tol = 0.02,
): Array<readonly [number, number]> {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = out[out.length - 1];
    const cur = sorted[i];
    if (cur[0] <= prev[1] + tol) {
      prev[1] = Math.max(prev[1], cur[1]);
    } else {
      out.push([cur[0], cur[1]]);
    }
  }
  return out;
}

export function extractPoints2D(
  geom: EngineGeometry | null | undefined,
): Array<readonly [number, number, number | null]> {
  if (!geom) return [];
  const out: Array<readonly [number, number, number | null]> = [];
  if (geom.type === 'Point') {
    const c = geom.coordinates;
    const zVal = c[2];
    const z = typeof zVal === 'number' && Number.isFinite(zVal) ? zVal : null;
    out.push([c[0], c[1], z]);
  } else if (geom.type === 'MultiPoint') {
    for (const c of geom.coordinates) {
      const zVal = c[2];
      const z = typeof zVal === 'number' && Number.isFinite(zVal) ? zVal : null;
      out.push([c[0], c[1], z]);
    }
  } else if (geom.type === 'GeometryCollection') {
    for (const sub of geom.geometries) out.push(...extractPoints2D(sub));
  }
  return out;
}

function fitPlaneZ(ring3: readonly (readonly [number, number, number])[]): (x: number, y: number) => number {
  const nPts = ring3.length;
  if (nPts === 0) return () => 0;
  let sumZ = 0;
  for (const p of ring3) sumZ += p[2];
  const avgZ = sumZ / nPts;
  if (nPts < 3) return () => avgZ;

  const p0 = ring3[0];
  let bestP1 = ring3[1];
  let bestP2 = ring3[2];
  let bestCrossZ = 0;
  let bestNx = 0;
  let bestNy = 0;

  for (let i = 1; i < nPts - 1; i++) {
    const a = ring3[i];
    const ax = a[0] - p0[0];
    const ay = a[1] - p0[1];
    const az = a[2] - p0[2];
    for (let j = i + 1; j < nPts; j++) {
      const b = ring3[j];
      const bx = b[0] - p0[0];
      const by = b[1] - p0[1];
      const bz = b[2] - p0[2];
      const nx = ay * bz - az * by;
      const ny = az * bx - ax * bz;
      const nz = ax * by - ay * bx;
      if (Math.abs(nz) > Math.abs(bestCrossZ)) {
        bestCrossZ = nz;
        bestNx = nx;
        bestNy = ny;
        bestP1 = a;
        bestP2 = b;
      }
    }
  }

  if (Math.abs(bestCrossZ) < 1e-6) {
    void bestP1;
    void bestP2;
    return () => avgZ;
  }
  return (x: number, y: number): number =>
    p0[2] - (bestNx * (x - p0[0]) + bestNy * (y - p0[1])) / bestCrossZ;
}

function extractRoofFaces3D(geom: EngineGeometry | null | undefined): Polygon3D[] {
  if (!geom) return [];
  if (geom.type === 'MultiPolygonZ') {
    return [...geom.coordinates];
  }
  if (geom.type === 'Polygon') {
    const poly3: Polygon3D = geom.coordinates.map((ring) =>
      ring.map((c): readonly [number, number, number] => {
        const zVal = c[2];
        return [c[0], c[1], typeof zVal === 'number' && Number.isFinite(zVal) ? zVal : 0];
      }),
    );
    return [poly3];
  }
  if (geom.type === 'GeometryCollection') {
    const out: Polygon3D[] = [];
    for (const sub of geom.geometries) out.push(...extractRoofFaces3D(sub));
    return out;
  }
  return [];
}

export function sliceRoofProfile(
  roofFeatures: readonly Envelope3DFeature[],
  ax: number,
  ay: number,
  dx: number,
  dy: number,
  s0: number,
  s1: number,
  fallbackTopZ: number,
): SectionHeightPoint[] {
  const segs: Array<{ sa: number; sb: number; za: number; zb: number }> = [];

  for (const rf of roofFeatures) {
    const faces = extractRoofFaces3D(rf.geometry);
    for (const face of faces) {
      if (face.length === 0 || face[0].length < 4) continue;
      const poly2d: PcPolygon = face.map((ring) => ring.map((c) => [c[0], c[1]]));
      const ivs = sliceIntervalsForPolygon(poly2d, ax, ay, dx, dy, s0, s1);
      if (ivs.length === 0) continue;

      const zFn = fitPlaneZ(face[0]);
      for (const [sa, sb] of ivs) {
        const xa = ax + sa * dx;
        const ya = ay + sa * dy;
        const xb = ax + sb * dx;
        const yb = ay + sb * dy;
        const za = zFn(xa, ya);
        const zb = zFn(xb, yb);
        if (Number.isFinite(za) && Number.isFinite(zb)) {
          segs.push({ sa, sb, za, zb });
        }
      }
    }
  }

  if (segs.length === 0) {
    return [
      { s: roundTo(s0, 3), z: roundTo(fallbackTopZ, 3) },
      { s: roundTo(s1, 3), z: roundTo(fallbackTopZ, 3) },
    ];
  }

  segs.sort((a, b) => a.sa - b.sa);
  const pts: SectionHeightPoint[] = [];
  for (const seg of segs) {
    const last = pts[pts.length - 1];
    if (!last || Math.abs(last.s - seg.sa) > 0.02 || Math.abs(last.z - seg.za) > 0.02) {
      pts.push({ s: roundTo(seg.sa, 3), z: roundTo(seg.za, 3) });
    }
    pts.push({ s: roundTo(seg.sb, 3), z: roundTo(seg.zb, 3) });
  }

  if (pts.length > 0 && pts[0].s > s0 + 0.05) {
    pts.unshift({ s: roundTo(s0, 3), z: pts[0].z });
  }
  if (pts.length > 0 && pts[pts.length - 1].s < s1 - 0.05) {
    pts.push({ s: roundTo(s1, 3), z: pts[pts.length - 1].z });
  }
  return pts;
}

export function asEngineFeature(raw: unknown, fallbackHeightM?: number): EngineFeature | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const geom = (obj.geometry as EngineGeometry | null | undefined) ?? null;
  if (!geom || typeof geom !== 'object') return null;
  const rawProps =
    obj.properties && typeof obj.properties === 'object'
      ? (obj.properties as Record<string, unknown>)
      : {};
  const props: FeatureProperties = {};
  for (const [k, v] of Object.entries(rawProps)) {
    if (
      v === null ||
      typeof v === 'string' ||
      typeof v === 'number' ||
      typeof v === 'boolean'
    ) {
      props[k] = v;
    }
  }
  if (
    fallbackHeightM !== undefined &&
    Number.isFinite(fallbackHeightM) &&
    fallbackHeightM > 0 &&
    props.hojd_m === undefined &&
    props.height_m === undefined
  ) {
    props.hojd_m = fallbackHeightM;
  }
  return {
    fid: typeof obj.fid === 'number' ? obj.fid : null,
    geometry: geom,
    properties: props,
  };
}

export function parseElevationProp(props: FeatureProperties): number | null {
  for (const key of ['varde_numeriskt', 'hojd', 'hojd_m', 'elevation', 'level', 'z']) {
    const v = props[key];
    if (v !== null && v !== undefined && v !== '') {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
  }
  const bet = String(props.beteckning ?? '').trim();
  const m = /^([+-]?\d+(?:[.,]\d+)?)$/.exec(bet);
  if (m) {
    const n = Number(m[1].replace(',', '.'));
    if (Number.isFinite(n)) return n;
  }
  return null;
}
