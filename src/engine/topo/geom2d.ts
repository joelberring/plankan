import type { Coord2D, FeatureProperties } from '../types';

export function dist2D(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

export function pointToSegmentDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { readonly dist: number; readonly t: number; readonly x: number; readonly y: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq <= 1e-18 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const x = ax + t * dx;
  const y = ay + t * dy;
  return { dist: Math.hypot(px - x, py - y), t, x, y };
}

export function signedRingArea(ring: readonly Coord2D[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum * 0.5;
}

export function ensureClosedRing(pts: readonly Coord2D[]): Coord2D[] {
  if (pts.length === 0) return [];
  const out: Coord2D[] = [];
  for (const pt of pts) {
    const prev = out[out.length - 1];
    if (!prev || dist2D(prev[0], prev[1], pt[0], pt[1]) > 1e-12) {
      out.push([pt[0], pt[1]]);
    }
  }
  if (out.length >= 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (dist2D(first[0], first[1], last[0], last[1]) > 1e-12) {
      out.push([first[0], first[1]]);
    } else {
      out[out.length - 1] = [first[0], first[1]];
    }
  }
  return out;
}

export function ensureOpenRing(pts: readonly Coord2D[]): Coord2D[] {
  const out = pts.map(([x, y]): Coord2D => [x, y]);
  while (
    out.length >= 2 &&
    dist2D(out[0][0], out[0][1], out[out.length - 1][0], out[out.length - 1][1]) <= 1e-12
  ) {
    out.pop();
  }
  return out;
}

export function ensureCCWRing(pts: readonly Coord2D[]): Coord2D[] {
  const open = ensureOpenRing(pts);
  if (open.length < 3) return ensureClosedRing(open);
  if (signedRingArea(open) < 0) open.reverse();
  return ensureClosedRing(open);
}

export function ensureCWRing(pts: readonly Coord2D[]): Coord2D[] {
  const open = ensureOpenRing(pts);
  if (open.length < 3) return ensureClosedRing(open);
  if (signedRingArea(open) > 0) open.reverse();
  return ensureClosedRing(open);
}

export function pointInRing2D(px: number, py: number, ring: readonly Coord2D[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i++) {
    const ax = ring[i][0];
    const ay = ring[i][1];
    const bx = ring[j][0];
    const by = ring[j][1];
    if ((ay > py) !== (by > py) && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) {
      inside = !inside;
    }
  }
  return inside;
}

export function pointInFace2D(
  px: number,
  py: number,
  outer: readonly Coord2D[],
  holes: readonly (readonly Coord2D[])[],
): boolean {
  if (!pointInRing2D(px, py, outer)) return false;
  for (const h of holes) {
    if (pointInRing2D(px, py, h)) return false;
  }
  return true;
}

export function cloneProps(p: FeatureProperties): FeatureProperties {
  return { ...p };
}

export function hasLineProvisionProps(p: FeatureProperties): boolean {
  return Boolean(
    String(p['katalog_uuid'] ?? '').trim() ||
      String(p['formulering'] ?? '').trim() ||
      String(p['symbol_typ'] ?? '').trim() ||
      String(p['beteckning'] ?? '').trim(),
  );
}

export function lineProvisionMatchKey(props: FeatureProperties): string {
  const uuid = String(props['katalog_uuid'] ?? '').trim();
  const form = String(props['formulering'] ?? '').trim();
  const sym = String(props['symbol_typ'] ?? '').trim().toLowerCase();
  const bet = String(props['beteckning'] ?? '').trim();
  return `${uuid}\0${form}\0${sym}\0${bet}`;
}

export function cloneRing(r: readonly Coord2D[]): Coord2D[] {
  return r.map(([x, y]): Coord2D => [x, y]);
}

export function createUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  // Deterministic fallback pattern if crypto.randomUUID unavailable
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}
