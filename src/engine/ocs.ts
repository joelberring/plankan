/**
 * AutoCAD Object Coordinate System (OCS) → WCS, "Arbitrary Axis Algorithm".
 *
 * Planar CAD entities (LWPOLYLINE, 2D POLYLINE, CIRCLE, ARC, SOLID, TEXT, INSERT, HATCH)
 * store their points in an OCS given by the extrusion direction N and an elevation along N.
 * Surveyed 3D base maps contain many such entities in tilted planes; treating their OCS
 * coordinates as map coordinates puts them thousands of kilometres off.
 *
 *   N  = normalize(extrusion)
 *   Ax = normalize(|Nx| < 1/64 && |Ny| < 1/64 ? Wy × N : Wz × N)
 *   Ay = normalize(N × Ax)
 *   WCS = x·Ax + y·Ay + z·N        (z = elevation in OCS)
 *
 * For N = (0, 0, -1) this reduces to x → -x, y → y.
 */
import type { Coord2D } from './types';

export interface OcsTransform {
  /** Map OCS (x, y, z) to WCS plan coordinates (X, Y). */
  readonly toWcs: (x: number, y: number, z: number) => Coord2D;
  /** Height (WCS Z) of an OCS point. */
  readonly wcsZ: (x: number, y: number, z: number) => number;
  /** Extrusion is not parallel to the Z axis. */
  readonly tilted: boolean;
  /** Extrusion is (0, 0, -1): mirrored in X. */
  readonly flipped: boolean;
}

export interface ExtrusionLike {
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
}

const ARBITRARY_AXIS_LIMIT = 1 / 64;
const PARALLEL_EPS = 1e-12;

type Vec3 = readonly [number, number, number];

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / len, v[1] / len, v[2] / len];
}

/**
 * Returns null for the default extrusion (0, 0, 1), a missing one, or an all-zero one
 * (some CAD readers report the default as 0,0,0). Otherwise the OCS → WCS transform.
 */
export function ocsTransform(extrusion: ExtrusionLike | undefined | null): OcsTransform | null {
  if (!extrusion) return null;
  const ex = Number(extrusion.x ?? 0);
  const ey = Number(extrusion.y ?? 0);
  const ez = Number(extrusion.z ?? 1);
  if (![ex, ey, ez].every(Number.isFinite)) return null;
  const len = Math.hypot(ex, ey, ez);
  if (!(len > 0)) return null;
  const n: Vec3 = [ex / len, ey / len, ez / len];
  const parallelToZ = Math.abs(n[0]) < PARALLEL_EPS && Math.abs(n[1]) < PARALLEL_EPS;
  if (parallelToZ && n[2] > 0) return null;

  const ax = normalize(
    Math.abs(n[0]) < ARBITRARY_AXIS_LIMIT && Math.abs(n[1]) < ARBITRARY_AXIS_LIMIT
      ? cross([0, 1, 0], n)
      : cross([0, 0, 1], n),
  );
  const ay = normalize(cross(n, ax));
  return {
    toWcs: (x, y, z) => [
      x * ax[0] + y * ay[0] + z * n[0],
      x * ax[1] + y * ay[1] + z * n[1],
    ],
    wcsZ: (x, y, z) => x * ax[2] + y * ay[2] + z * n[2],
    tilted: !parallelToZ,
    flipped: parallelToZ && n[2] < 0,
  };
}

/** Entity types whose coordinates are stored in OCS (names used by both CAD readers). */
export const OCS_ENTITY_TYPES: ReadonlySet<string> = new Set([
  'LWPOLYLINE',
  'POLYLINE',
  'POLYLINE2D',
  'CIRCLE',
  'ARC',
  'SOLID',
  'TRACE',
  'TEXT',
  'INSERT',
  'HATCH',
  'ATTRIB',
  'ATTDEF',
]);
