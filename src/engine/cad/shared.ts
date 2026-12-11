/**
 * Shared internal helpers and vertical-range check for CAD operations.
 */

import type { MultiPolygon as PcMultiPolygon, Polygon as PcPolygon, Ring as PcRing } from 'polygon-clipping';
import polygonClipping from 'polygon-clipping';
import {
  ensureClosedRing,
  signedRingArea,
  type BoundaryRole,
  type FaceLayerName,
} from '../topology';
import type { Coord2D, FeatureProperties } from '../types';

export const ROLE_FOR_FACE: Readonly<Record<FaceLayerName, BoundaryRole>> = {
  planomrade: 'planomradesgrans',
  anvandningsomrade: 'anvandningsgrans',
  egenskapsomrade: 'egenskapsgrans',
  illustration_yta: 'illustration',
};

export function createUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

export function normDeg360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

export function propStrClean(props: FeatureProperties, key: string): string {
  const v = props[key];
  return v === null || v === undefined ? '' : String(v).trim();
}

export function toPcPolygon(
  outer: readonly Coord2D[],
  holes: readonly (readonly Coord2D[])[],
): PcPolygon {
  const toPcRing = (r: readonly Coord2D[]): PcRing => {
    const closed = ensureClosedRing(r);
    return closed.map(([x, y]): [number, number] => [x, y]);
  };
  return [toPcRing(outer), ...holes.map(toPcRing)];
}

export function multiAreaM2(mp: PcMultiPolygon): number {
  let sum = 0;
  for (const poly of mp) {
    if (poly.length === 0) continue;
    const outerA = Math.abs(signedRingArea(poly[0].map(([x, y]): Coord2D => [x, y])));
    const holesA = poly
      .slice(1)
      .reduce((a, h) => a + Math.abs(signedRingArea(h.map(([x, y]): Coord2D => [x, y]))), 0);
    sum += Math.max(0, outerA - holesA);
  }
  return sum;
}

export function faceAreaM2(
  outer: readonly Coord2D[],
  holes: readonly (readonly Coord2D[])[],
): number {
  const outerA = Math.abs(signedRingArea(ensureClosedRing(outer)));
  const holesA = holes.reduce((acc, h) => acc + Math.abs(signedRingArea(ensureClosedRing(h))), 0);
  return Math.max(0, outerA - holesA);
}

export function overlapAreaM2(
  outerA: readonly Coord2D[],
  holesA: readonly (readonly Coord2D[])[],
  outerB: readonly Coord2D[],
  holesB: readonly (readonly Coord2D[])[],
): number {
  try {
    const inter = polygonClipping.intersection(
      toPcPolygon(outerA, holesA),
      toPcPolygon(outerB, holesB),
    );
    return multiAreaM2(inter);
  } catch {
    return 0;
  }
}

function parseVerticalBound(val: unknown): number | null {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'string' && val.trim() === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

/**
 * Mirrors `validator:hasNonOverlappingVerticalBounds`:
 * returns `true` if the two features' vertical ranges (`vertikal_avgransning_min`/`max`)
 * overlap (or if either lacks vertical bounds), and `false` when both define
 * disjoint vertical intervals (`hiA <= loB || hiB <= loA`).
 */
export function verticalRangesOverlap(
  propsA: FeatureProperties,
  propsB: FeatureProperties,
): boolean {
  const minA = parseVerticalBound(propsA.vertikal_avgransning_min);
  const maxA = parseVerticalBound(propsA.vertikal_avgransning_max);
  const minB = parseVerticalBound(propsB.vertikal_avgransning_min);
  const maxB = parseVerticalBound(propsB.vertikal_avgransning_max);

  const hasA = minA !== null || maxA !== null;
  const hasB = minB !== null || maxB !== null;
  if (!hasA || !hasB) return true;

  const loA = minA ?? -Infinity;
  const hiA = maxA ?? Infinity;
  const loB = minB ?? -Infinity;
  const hiB = maxB ?? Infinity;

  if (loA > hiA || loB > hiB) return true;
  return !(hiA <= loB || hiB <= loA);
}
