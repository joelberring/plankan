/**
 * Pure TypeScript binary STL (`.stl`) and Wavefront OBJ/MTL exporter for the
 * Physical Architectural Model ("Fysisk modell").
 *
 * Produces watertight, outward-oriented triangle meshes scaled strictly to
 * millimeters (`mmPerM = 1000 / scaleDenominator`) in both `'terrain_coords'`
 * and `'flat_grid'` (Z = 0, 4 mm spacing, preserving plinth height) modes.
 */

import earcut from 'earcut';
import type {
  PhysicalModelBuildingMesh,
  PhysicalModelConfig,
  StlLayoutMode,
} from '../engine/physicalModel';
import type { TerrainMesh3D } from '../engine/terrainSlices';
import type { Coord3D, Polygon3D, Ring3D } from '../engine/types';

export type BuildingKindFilter = 'proposal' | 'surrounding' | 'all';

export interface StlTriangle {
  readonly normal: Coord3D;
  readonly a: Coord3D;
  readonly b: Coord3D;
  readonly c: Coord3D;
}

export interface StlStats {
  readonly triangleCount: number;
  readonly byteLength: number;
  readonly minMm: Coord3D;
  readonly maxMm: Coord3D;
}

export interface PhysicalObjExportResult {
  readonly obj: string;
  readonly mtl: string;
  readonly objFilename: string;
  readonly mtlFilename: string;
  readonly vertexCount: number;
  readonly faceCount: number;
  readonly materialCount: number;
}

export interface MeshWatertightReport {
  readonly triangleCount: number;
  readonly openEdges: number;
  readonly nonManifoldEdges: number;
  readonly windingMismatchEdges: number;
  readonly degenerateTriangles: number;
  readonly isWatertight: boolean;
}

const FLAT_GRID_GAP_MM = 4.0;
const DEGENERATE_EPS = 1e-12;
export const STL_QUANTIZE_MM_SCALE = 1e4;

export function quantizeStlCoordMm(v: number): number {
  if (!Number.isFinite(v)) return 0;
  const q = Math.round(v * STL_QUANTIZE_MM_SCALE) / STL_QUANTIZE_MM_SCALE;
  return Math.fround(Object.is(q, -0) ? 0 : q);
}

function quantizePointMm(p: Coord3D): Coord3D {
  return [quantizeStlCoordMm(p[0]), quantizeStlCoordMm(p[1]), quantizeStlCoordMm(p[2])];
}

function resolveMmPerM(cfg: Pick<PhysicalModelConfig, 'scaleDenominator'>): number {
  const denom =
    Number.isFinite(cfg.scaleDenominator) && cfg.scaleDenominator > 0 ? cfg.scaleDenominator : 500;
  return 1000 / denom;
}

function cross3(a: Coord3D, b: Coord3D): Coord3D {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a: Coord3D, b: Coord3D): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function sub3(a: Coord3D, b: Coord3D): Coord3D {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function norm3(v: Coord3D): Coord3D | null {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len <= DEGENERATE_EPS) return null;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function stripClosingPt3(ring: Ring3D): Coord3D[] {
  const out: Coord3D[] = [];
  for (const pt of ring) {
    if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1]) || !Number.isFinite(pt[2])) continue;
    const prev = out[out.length - 1];
    if (
      !prev ||
      Math.abs(prev[0] - pt[0]) > 1e-9 ||
      Math.abs(prev[1] - pt[1]) > 1e-9 ||
      Math.abs(prev[2] - pt[2]) > 1e-9
    ) {
      out.push([pt[0], pt[1], pt[2]]);
    }
  }
  if (out.length > 1) {
    const f = out[0];
    const l = out[out.length - 1];
    if (
      Math.abs(f[0] - l[0]) <= 1e-9 &&
      Math.abs(f[1] - l[1]) <= 1e-9 &&
      Math.abs(f[2] - l[2]) <= 1e-9
    ) {
      out.pop();
    }
  }
  return out;
}

function computeNewellNormal(ring: readonly Coord3D[]): Coord3D | null {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return norm3([nx, ny, nz]);
}

function makeTriangle(a: Coord3D, b: Coord3D, c: Coord3D): StlTriangle | null {
  if (
    !Number.isFinite(a[0]) ||
    !Number.isFinite(a[1]) ||
    !Number.isFinite(a[2]) ||
    !Number.isFinite(b[0]) ||
    !Number.isFinite(b[1]) ||
    !Number.isFinite(b[2]) ||
    !Number.isFinite(c[0]) ||
    !Number.isFinite(c[1]) ||
    !Number.isFinite(c[2])
  ) {
    return null;
  }
  const normal = norm3(cross3(sub3(b, a), sub3(c, a)));
  if (!normal) return null;
  return { normal, a, b, c };
}

function triangulatePolygon3D(
  poly: Polygon3D,
  expectedZSign?: 1 | -1,
): StlTriangle[] {
  if (poly.length === 0) return [];
  const outer = stripClosingPt3(poly[0]);
  if (outer.length < 3) return [];

  let nHat = computeNewellNormal(outer);
  if (!nHat) return [];
  if (expectedZSign === 1 && nHat[2] < 0) {
    nHat = [-nHat[0], -nHat[1], -nHat[2]];
  } else if (expectedZSign === -1 && nHat[2] > 0) {
    nHat = [-nHat[0], -nHat[1], -nHat[2]];
  }

  const ref: Coord3D = Math.abs(nHat[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = norm3(cross3(ref, nHat));
  if (!u) return [];
  const v = cross3(nHat, u);
  const origin = outer[0];

  const pts: Coord3D[] = [...outer];
  const holeIndices: number[] = [];
  for (let h = 1; h < poly.length; h++) {
    const hole = stripClosingPt3(poly[h]);
    if (hole.length >= 3) {
      holeIndices.push(pts.length);
      pts.push(...hole);
    }
  }

  const flat2d: number[] = [];
  for (const p of pts) {
    const d = sub3(p, origin);
    flat2d.push(dot3(d, u), dot3(d, v));
  }

  const indices = earcut(flat2d, holeIndices.length > 0 ? holeIndices : undefined, 2);
  const tris: StlTriangle[] = [];
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const pa = pts[indices[i]];
    const pb = pts[indices[i + 1]];
    const pc = pts[indices[i + 2]];
    const rawTri = makeTriangle(pa, pb, pc);
    if (!rawTri) continue;
    if (dot3(rawTri.normal, nHat) < 0) {
      tris.push({
        normal: [-rawTri.normal[0], -rawTri.normal[1], -rawTri.normal[2]],
        a: pa,
        b: pc,
        c: pb,
      });
    } else {
      tris.push(rawTri);
    }
  }
  return tris;
}

function buildBuildingTrianglesMeters(building: PhysicalModelBuildingMesh): StlTriangle[] {
  const tris: StlTriangle[] = [];
  const hasParts =
    building.walls3d.length > 0 || building.roof3d.length > 0 || building.bottom3d.length > 0;

  if (hasParts) {
    for (const poly of building.walls3d) {
      tris.push(...triangulatePolygon3D(poly));
    }
    for (const poly of building.roof3d) {
      tris.push(...triangulatePolygon3D(poly, 1));
    }
    for (const poly of building.bottom3d) {
      tris.push(...triangulatePolygon3D(poly, -1));
    }
  } else {
    for (const poly of building.faces3d) {
      tris.push(...triangulatePolygon3D(poly));
    }
  }

  if (tris.length === 0) return tris;

  // Verify outward winding via signed volume of the closed solid
  let signedVol6 = 0;
  for (const tri of tris) {
    signedVol6 += dot3(tri.a, cross3(tri.b, tri.c));
  }
  if (signedVol6 < -1e-6) {
    return tris.map((t) => ({
      normal: [-t.normal[0], -t.normal[1], -t.normal[2]],
      a: t.a,
      b: t.c,
      c: t.b,
    }));
  }
  return tris;
}

function translateAndScaleTriangle(
  tri: StlTriangle,
  scale: number,
  offsetMm: Coord3D,
): StlTriangle | null {
  const a = quantizePointMm([
    tri.a[0] * scale + offsetMm[0],
    tri.a[1] * scale + offsetMm[1],
    tri.a[2] * scale + offsetMm[2],
  ]);
  const b = quantizePointMm([
    tri.b[0] * scale + offsetMm[0],
    tri.b[1] * scale + offsetMm[1],
    tri.b[2] * scale + offsetMm[2],
  ]);
  const c = quantizePointMm([
    tri.c[0] * scale + offsetMm[0],
    tri.c[1] * scale + offsetMm[1],
    tri.c[2] * scale + offsetMm[2],
  ]);
  return makeTriangle(a, b, c);
}

/**
 * Encodes an array of oriented 3D triangles into a standard little-endian binary STL buffer
 * (`80 B header + 4 B uint32 count + 50 B * N`).
 */
export function encodeBinaryStl(
  triangles: readonly StlTriangle[],
  headerText = 'Plankan Binary STL (mm) - Boverket Planbestammelsekatalogen',
): Uint8Array {
  const cleanTris: StlTriangle[] = [];
  for (const raw of triangles) {
    const qa = quantizePointMm(raw.a);
    const qb = quantizePointMm(raw.b);
    const qc = quantizePointMm(raw.c);
    const checked = makeTriangle(qa, qb, qc);
    if (checked) cleanTris.push(checked);
  }

  const triCount = cleanTris.length;
  const totalBytes = 84 + 50 * triCount;
  const buffer = new ArrayBuffer(totalBytes);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  // Never start binary STL header with "solid" to prevent ASCII parser confusion
  const cleanHeader = headerText.replace(/^solid\b/i, 'model');
  const maxHdr = Math.min(80, cleanHeader.length);
  for (let i = 0; i < maxHdr; i++) {
    const code = cleanHeader.charCodeAt(i);
    bytes[i] = code >= 32 && code <= 126 ? code : 32;
  }

  view.setUint32(80, triCount, true);

  let offset = 84;
  for (let i = 0; i < triCount; i++) {
    const t = cleanTris[i];
    view.setFloat32(offset, t.normal[0], true);
    view.setFloat32(offset + 4, t.normal[1], true);
    view.setFloat32(offset + 8, t.normal[2], true);

    view.setFloat32(offset + 12, t.a[0], true);
    view.setFloat32(offset + 16, t.a[1], true);
    view.setFloat32(offset + 20, t.a[2], true);

    view.setFloat32(offset + 24, t.b[0], true);
    view.setFloat32(offset + 28, t.b[1], true);
    view.setFloat32(offset + 32, t.b[2], true);

    view.setFloat32(offset + 36, t.c[0], true);
    view.setFloat32(offset + 40, t.c[1], true);
    view.setFloat32(offset + 44, t.c[2], true);

    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }

  return bytes;
}

function analyzeTriangleSetWatertight(
  triangles: Iterable<readonly [Coord3D, Coord3D, Coord3D]>,
): MeshWatertightReport {
  const directed = new Map<string, number>();
  const undirected = new Set<string>();
  let triangleCount = 0;
  let degenerateTriangles = 0;

  const fmtKey = (p: Coord3D): string => {
    const x = Object.is(p[0], -0) ? 0 : p[0];
    const y = Object.is(p[1], -0) ? 0 : p[1];
    const z = Object.is(p[2], -0) ? 0 : p[2];
    return `${x}|${y}|${z}`;
  };

  for (const [a, b, c] of triangles) {
    triangleCount += 1;
    const ka = fmtKey(a);
    const kb = fmtKey(b);
    const kc = fmtKey(c);
    if (ka === kb || kb === kc || kc === ka || !norm3(cross3(sub3(b, a), sub3(c, a)))) {
      degenerateTriangles += 1;
    }
    const edges: ReadonlyArray<readonly [string, string]> = [
      [ka, kb],
      [kb, kc],
      [kc, ka],
    ];
    for (const [u, v] of edges) {
      const dk = `${u}->${v}`;
      directed.set(dk, (directed.get(dk) ?? 0) + 1);
      undirected.add(u < v ? `${u}||${v}` : `${v}||${u}`);
    }
  }

  let openEdges = 0;
  let nonManifoldEdges = 0;
  let windingMismatchEdges = 0;

  for (const uk of undirected) {
    const sep = uk.indexOf('||');
    const u = uk.slice(0, sep);
    const v = uk.slice(sep + 2);
    const fwd = directed.get(`${u}->${v}`) ?? 0;
    const rev = directed.get(`${v}->${u}`) ?? 0;
    const total = fwd + rev;
    if (total === 1) {
      openEdges += 1;
    } else if (total > 2) {
      nonManifoldEdges += 1;
    } else if (fwd !== 1 || rev !== 1) {
      windingMismatchEdges += 1;
      openEdges += 1;
    }
  }

  return {
    triangleCount,
    openEdges,
    nonManifoldEdges,
    windingMismatchEdges,
    degenerateTriangles,
    isWatertight:
      triangleCount > 0 &&
      openEdges === 0 &&
      nonManifoldEdges === 0 &&
      degenerateTriangles === 0,
  };
}

export function validateMeshWatertight(
  mesh:
    | TerrainMesh3D
    | readonly StlTriangle[]
    | { readonly positionsM: ArrayLike<number>; readonly triangleCount?: number },
): MeshWatertightReport {
  if (Array.isArray(mesh)) {
    const tris: Array<readonly [Coord3D, Coord3D, Coord3D]> = (mesh as readonly StlTriangle[]).map(
      (t) => [t.a, t.b, t.c],
    );
    return analyzeTriangleSetWatertight(tris);
  }
  const posMesh = mesh as { readonly positionsM: ArrayLike<number>; readonly triangleCount?: number };
  const pos = posMesh.positionsM;
  const maxTris =
    posMesh.triangleCount !== undefined
      ? Math.min(posMesh.triangleCount, Math.floor(pos.length / 9))
      : Math.floor(pos.length / 9);
  const tris: Array<readonly [Coord3D, Coord3D, Coord3D]> = [];
  for (let i = 0; i < maxTris; i++) {
    const b = i * 9;
    tris.push([
      [pos[b], pos[b + 1], pos[b + 2]],
      [pos[b + 3], pos[b + 4], pos[b + 5]],
      [pos[b + 6], pos[b + 7], pos[b + 8]],
    ]);
  }
  return analyzeTriangleSetWatertight(tris);
}

export function validateBinaryStlWatertight(stlBytes: Uint8Array): MeshWatertightReport {
  if (stlBytes.byteLength < 84) {
    return {
      triangleCount: 0,
      openEdges: 0,
      nonManifoldEdges: 0,
      windingMismatchEdges: 0,
      degenerateTriangles: 0,
      isWatertight: false,
    };
  }
  const view = new DataView(stlBytes.buffer, stlBytes.byteOffset, stlBytes.byteLength);
  const triangleCount = view.getUint32(80, true);
  const maxReadable = Math.min(triangleCount, Math.floor((stlBytes.byteLength - 84) / 50));
  const tris: Array<readonly [Coord3D, Coord3D, Coord3D]> = [];
  for (let i = 0; i < maxReadable; i++) {
    const base = 84 + i * 50;
    const a: Coord3D = [
      view.getFloat32(base + 12, true),
      view.getFloat32(base + 16, true),
      view.getFloat32(base + 20, true),
    ];
    const b: Coord3D = [
      view.getFloat32(base + 24, true),
      view.getFloat32(base + 28, true),
      view.getFloat32(base + 32, true),
    ];
    const c: Coord3D = [
      view.getFloat32(base + 36, true),
      view.getFloat32(base + 40, true),
      view.getFloat32(base + 44, true),
    ];
    tris.push([a, b, c]);
  }
  return analyzeTriangleSetWatertight(tris);
}

export function inspectBinaryStl(stlBytes: Uint8Array): StlStats {
  if (stlBytes.byteLength < 84) {
    return {
      triangleCount: 0,
      byteLength: stlBytes.byteLength,
      minMm: [0, 0, 0],
      maxMm: [0, 0, 0],
    };
  }
  const view = new DataView(stlBytes.buffer, stlBytes.byteOffset, stlBytes.byteLength);
  const triangleCount = view.getUint32(80, true);
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const maxReadable = Math.min(triangleCount, Math.floor((stlBytes.byteLength - 84) / 50));
  for (let i = 0; i < maxReadable; i++) {
    const base = 84 + i * 50;
    for (let v = 1; v <= 3; v++) {
      const vx = view.getFloat32(base + v * 12, true);
      const vy = view.getFloat32(base + v * 12 + 4, true);
      const vz = view.getFloat32(base + v * 12 + 8, true);
      if (vx < minX) minX = vx;
      if (vx > maxX) maxX = vx;
      if (vy < minY) minY = vy;
      if (vy > maxY) maxY = vy;
      if (vz < minZ) minZ = vz;
      if (vz > maxZ) maxZ = vz;
    }
  }

  return {
    triangleCount,
    byteLength: stlBytes.byteLength,
    minMm: Number.isFinite(minX) ? [minX, minY, minZ] : [0, 0, 0],
    maxMm: Number.isFinite(maxX) ? [maxX, maxY, maxZ] : [0, 0, 0],
  };
}

interface BuildingStlItem {
  readonly building: PhysicalModelBuildingMesh;
  readonly trisMm: StlTriangle[];
  readonly minMm: Coord3D;
  readonly maxMm: Coord3D;
}

function prepareBuildingTriangles(
  buildings: readonly PhysicalModelBuildingMesh[],
  cfg: PhysicalModelConfig,
  kindFilter: BuildingKindFilter,
  layoutMode: StlLayoutMode,
): Array<{ building: PhysicalModelBuildingMesh; trisMm: StlTriangle[] }> {
  const mmPerM = resolveMmPerM(cfg);
  const filtered = buildings.filter((b) => kindFilter === 'all' || b.kind === kindFilter);

  if (layoutMode === 'terrain_coords') {
    const out: Array<{ building: PhysicalModelBuildingMesh; trisMm: StlTriangle[] }> = [];
    for (const b of filtered) {
      const rawTris = buildBuildingTrianglesMeters(b);
      const trisMm: StlTriangle[] = [];
      for (const t of rawTris) {
        const scaled = translateAndScaleTriangle(t, mmPerM, [0, 0, 0]);
        if (scaled) trisMm.push(scaled);
      }
      if (trisMm.length > 0) {
        out.push({ building: b, trisMm });
      }
    }
    return out;
  }

  // 'flat_grid': place every building flat on Z = 0 in a neat grid with 4 mm gaps,
  // preserving each building's exact terrain-related plinth/base height (`ridgeZ - baseZ`).
  const items: BuildingStlItem[] = [];
  for (const b of filtered) {
    const rawTris = buildBuildingTrianglesMeters(b);
    const trisMm: StlTriangle[] = [];
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (const t of rawTris) {
      const scaled = translateAndScaleTriangle(t, mmPerM, [0, 0, 0]);
      if (!scaled) continue;
      trisMm.push(scaled);
      for (const p of [scaled.a, scaled.b, scaled.c]) {
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
        if (p[2] < minZ) minZ = p[2];
        if (p[2] > maxZ) maxZ = p[2];
      }
    }
    if (trisMm.length > 0 && Number.isFinite(minX)) {
      items.push({
        building: b,
        trisMm,
        minMm: [minX, minY, minZ],
        maxMm: [maxX, maxY, maxZ],
      });
    }
  }

  if (items.length === 0) return [];

  const cols = Math.max(1, Math.ceil(Math.sqrt(items.length)));
  let cursorX = 0;
  let cursorY = 0;
  let rowMaxH = 0;
  const placed: Array<{ building: PhysicalModelBuildingMesh; trisMm: StlTriangle[] }> = [];

  for (let idx = 0; idx < items.length; idx++) {
    if (idx > 0 && idx % cols === 0) {
      cursorX = 0;
      cursorY += rowMaxH + FLAT_GRID_GAP_MM;
      rowMaxH = 0;
    }

    const item = items[idx];
    const w = item.maxMm[0] - item.minMm[0];
    const h = item.maxMm[1] - item.minMm[1];
    const dx = cursorX - item.minMm[0];
    const dy = cursorY - item.minMm[1];
    const dz = -item.minMm[2];

    const shiftedTris: StlTriangle[] = [];
    for (const t of item.trisMm) {
      const qa = quantizePointMm([t.a[0] + dx, t.a[1] + dy, t.a[2] + dz]);
      const qb = quantizePointMm([t.b[0] + dx, t.b[1] + dy, t.b[2] + dz]);
      const qc = quantizePointMm([t.c[0] + dx, t.c[1] + dy, t.c[2] + dz]);
      const st = makeTriangle(qa, qb, qc);
      if (st) shiftedTris.push(st);
    }

    placed.push({ building: item.building, trisMm: shiftedTris });
    cursorX += w + FLAT_GRID_GAP_MM;
    if (h > rowMaxH) rowMaxH = h;
  }

  return placed;
}

/**
 * Exports physical model buildings (`'proposal'`, `'surrounding'`, or `'all'`) to a
 * watertight binary `.stl` buffer scaled in millimeters (`1000 / cfg.scaleDenominator`).
 */
export function exportPhysicalBuildingsToBinaryStl(
  buildings: readonly PhysicalModelBuildingMesh[],
  cfg: PhysicalModelConfig,
  kindFilter: BuildingKindFilter = 'all',
): Uint8Array {
  const placed = prepareBuildingTriangles(buildings, cfg, kindFilter, cfg.stlLayoutMode);
  const allTris: StlTriangle[] = [];
  for (const item of placed) {
    allTris.push(...item.trisMm);
  }
  const hdr = `Plankan Buildings (${kindFilter}, ${cfg.stlLayoutMode}, 1:${cfg.scaleDenominator}, mm)`;
  return encodeBinaryStl(allTris, hdr);
}

/**
 * Exports the watertight 3D terrain mesh (`'stepped'` or `'smooth'`) to a binary `.stl`
 * buffer scaled in millimeters (`1000 / cfg.scaleDenominator`) and translated so its
 * bounding box corner sits at the origin `(0, 0, 0)` (bottom at `Z = 0`).
 */
export function exportTerrainMeshToBinaryStl(
  terrainMesh: TerrainMesh3D,
  cfg: PhysicalModelConfig,
): Uint8Array {
  const mmPerM = resolveMmPerM(cfg);
  const pos = terrainMesh.positionsM;
  const maxTris = Math.min(terrainMesh.triangleCount, Math.floor(pos.length / 9));

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;

  for (let i = 0; i < maxTris; i++) {
    const base = i * 9;
    const x0 = pos[base] * mmPerM;
    const y0 = pos[base + 1] * mmPerM;
    const z0 = pos[base + 2] * mmPerM;
    const x1 = pos[base + 3] * mmPerM;
    const y1 = pos[base + 4] * mmPerM;
    const z1 = pos[base + 5] * mmPerM;
    const x2 = pos[base + 6] * mmPerM;
    const y2 = pos[base + 7] * mmPerM;
    const z2 = pos[base + 8] * mmPerM;
    if (
      !Number.isFinite(x0) ||
      !Number.isFinite(y0) ||
      !Number.isFinite(z0) ||
      !Number.isFinite(x1) ||
      !Number.isFinite(y1) ||
      !Number.isFinite(z1) ||
      !Number.isFinite(x2) ||
      !Number.isFinite(y2) ||
      !Number.isFinite(z2)
    ) {
      continue;
    }
    if (x0 < minX) minX = x0;
    if (x1 < minX) minX = x1;
    if (x2 < minX) minX = x2;
    if (y0 < minY) minY = y0;
    if (y1 < minY) minY = y1;
    if (y2 < minY) minY = y2;
    if (z0 < minZ) minZ = z0;
    if (z1 < minZ) minZ = z1;
    if (z2 < minZ) minZ = z2;
  }

  const shiftX = Number.isFinite(minX) ? minX : 0;
  const shiftY = Number.isFinite(minY) ? minY : 0;
  const shiftZ = Number.isFinite(minZ) ? minZ : 0;

  const tris: StlTriangle[] = [];
  for (let i = 0; i < maxTris; i++) {
    const base = i * 9;
    const a = quantizePointMm([
      pos[base] * mmPerM - shiftX,
      pos[base + 1] * mmPerM - shiftY,
      pos[base + 2] * mmPerM - shiftZ,
    ]);
    const b = quantizePointMm([
      pos[base + 3] * mmPerM - shiftX,
      pos[base + 4] * mmPerM - shiftY,
      pos[base + 5] * mmPerM - shiftZ,
    ]);
    const c = quantizePointMm([
      pos[base + 6] * mmPerM - shiftX,
      pos[base + 7] * mmPerM - shiftY,
      pos[base + 8] * mmPerM - shiftZ,
    ]);
    const tri = makeTriangle(a, b, c);
    if (tri) tris.push(tri);
  }

  const hdr = `Plankan Terrain (${terrainMesh.mode}, 1:${cfg.scaleDenominator}, mm)`;
  return encodeBinaryStl(tris, hdr);
}

/**
 * Exports physical model buildings to Wavefront OBJ + MTL in millimeters (`1000 / cfg.scaleDenominator`).
 */
export function exportPhysicalBuildingsToObj(
  buildings: readonly PhysicalModelBuildingMesh[],
  cfg: PhysicalModelConfig,
  options: {
    readonly kindFilter?: BuildingKindFilter;
    readonly layoutMode?: StlLayoutMode;
    readonly objFilename?: string;
    readonly mtlFilename?: string;
  } = {},
): PhysicalObjExportResult {
  const kindFilter = options.kindFilter ?? 'all';
  const layoutMode = options.layoutMode ?? cfg.stlLayoutMode;
  const objFilename = options.objFilename ?? 'hus_alla.obj';
  const mtlFilename = options.mtlFilename ?? 'hus_alla.mtl';

  const placed = prepareBuildingTriangles(buildings, cfg, kindFilter, layoutMode);
  const objLines: string[] = [
    '# Plankan Physical Architectural Model (mm)',
    `# Scale 1:${cfg.scaleDenominator}, layout=${layoutMode}`,
    `mtllib ${mtlFilename}`,
  ];

  let nextVertex = 1;
  let faceCount = 0;
  const usedMaterials = new Set<'proposal' | 'surrounding'>();

  for (const { building, trisMm } of placed) {
    if (trisMm.length === 0) continue;
    const matName = building.kind === 'proposal' ? 'mat_forslag' : 'mat_omgivning';
    usedMaterials.add(building.kind);
    const safeLabel = building.label.replace(/[^A-Za-z0-9_-]/g, '_') || building.id;
    objLines.push(`o ${safeLabel}_${building.id.replace(/[^A-Za-z0-9_-]/g, '_')}`);
    objLines.push(`usemtl ${matName}`);

    for (const tri of trisMm) {
      objLines.push(
        `v ${tri.a[0].toFixed(4)} ${tri.a[1].toFixed(4)} ${tri.a[2].toFixed(4)}`,
        `v ${tri.b[0].toFixed(4)} ${tri.b[1].toFixed(4)} ${tri.b[2].toFixed(4)}`,
        `v ${tri.c[0].toFixed(4)} ${tri.c[1].toFixed(4)} ${tri.c[2].toFixed(4)}`,
      );
      objLines.push(`f ${nextVertex} ${nextVertex + 1} ${nextVertex + 2}`);
      nextVertex += 3;
      faceCount += 1;
    }
  }

  const mtlLines: string[] = ['# Material library for Physical Architectural Model'];
  if (usedMaterials.has('proposal') || usedMaterials.size === 0) {
    mtlLines.push(
      'newmtl mat_forslag',
      'Ka 0.2200 0.1700 0.1200',
      'Kd 0.8800 0.6800 0.4500',
      'Ks 0.1000 0.1000 0.1000',
      'Ns 16.0',
      'd 1.0000',
      'illum 2',
      '',
    );
  }
  if (usedMaterials.has('surrounding') || usedMaterials.size === 0) {
    mtlLines.push(
      'newmtl mat_omgivning',
      'Ka 0.1900 0.2000 0.2100',
      'Kd 0.7800 0.8000 0.8200',
      'Ks 0.0800 0.0800 0.0800',
      'Ns 12.0',
      'd 1.0000',
      'illum 2',
      '',
    );
  }

  return {
    obj: `${objLines.join('\n')}\n`,
    mtl: `${mtlLines.join('\n')}\n`,
    objFilename,
    mtlFilename,
    vertexCount: nextVertex - 1,
    faceCount,
    materialCount: Math.max(1, usedMaterials.size),
  };
}
