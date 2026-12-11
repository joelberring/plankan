import polygonClipping, {
  type MultiPolygon as PcMultiPolygon,
  type Pair as PcPair,
  type Polygon as PcPolygon,
  type Ring as PcRing,
} from 'polygon-clipping';
import type {
  Coord2D,
  EngineFeature,
  EngineGeometry,
  FeatureProperties,
  MultiLineString2D,
  MultiPolygon2D,
  PlanLayersMap,
  Polygon2D,
  Ring2D,
} from '../types';

export function createUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

export function closestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { readonly dist: number; readonly x: number; readonly y: number; readonly t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-18) {
    return { dist: Math.hypot(px - ax, py - ay), x: ax, y: ay, t: 0 };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const x = ax + t * dx;
  const y = ay + t * dy;
  return { dist: Math.hypot(px - x, py - y), x, y, t };
}

export function ringSignedArea(ring: readonly PcPair[]): number {
  if (ring.length < 3) return 0;
  const x0 = ring[0][0];
  const y0 = ring[0][1];
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const ax = ring[i][0] - x0;
    const ay = ring[i][1] - y0;
    const bx = ring[i + 1][0] - x0;
    const by = ring[i + 1][1] - y0;
    sum += ax * by - bx * ay;
  }
  const last = ring[ring.length - 1];
  if (last[0] !== ring[0][0] || last[1] !== ring[0][1]) {
    sum += (last[0] - x0) * (ring[0][1] - y0) - (ring[0][0] - x0) * (last[1] - y0);
  }
  return 0.5 * sum;
}

export function pcPolygonArea(poly: PcPolygon): number {
  if (poly.length === 0) return 0;
  let area = Math.abs(ringSignedArea(poly[0]));
  for (let i = 1; i < poly.length; i++) {
    area -= Math.abs(ringSignedArea(poly[i]));
  }
  return Math.max(0, area);
}

export function pcMultiPolygonArea(mp: PcMultiPolygon): number {
  let total = 0;
  for (const poly of mp) total += pcPolygonArea(poly);
  return total;
}

export function cleanRing(coords: readonly (readonly number[])[], forceCCW: boolean): PcRing {
  const out: PcPair[] = [];
  for (const c of coords) {
    if (c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const prev = out[out.length - 1];
    if (!prev || dist(prev[0], prev[1], c[0], c[1]) > 1e-9) {
      out.push([c[0], c[1]]);
    }
  }
  while (out.length >= 2 && dist(out[0][0], out[0][1], out[out.length - 1][0], out[out.length - 1][1]) <= 1e-9) {
    out.pop();
  }
  if (out.length < 3) return [];
  out.push([out[0][0], out[0][1]]);
  const area = ringSignedArea(out);
  if (forceCCW && area < 0) out.reverse();
  else if (!forceCCW && area > 0) out.reverse();
  return out;
}

export function toPcMultiPolygon(geom: EngineGeometry | null): PcMultiPolygon {
  if (!geom) return [];
  const rawPolys: Array<readonly (readonly (readonly number[])[])[]> = [];
  if (geom.type === 'Polygon') {
    rawPolys.push(geom.coordinates);
  } else if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    for (const p of geom.coordinates) rawPolys.push(p);
  } else if (geom.type === 'GeometryCollection') {
    const out: PcMultiPolygon = [];
    for (const sub of geom.geometries) out.push(...toPcMultiPolygon(sub));
    return out;
  }

  const out: PcMultiPolygon = [];
  for (const poly of rawPolys) {
    if (poly.length === 0) continue;
    const outer = cleanRing(poly[0], true);
    if (outer.length < 4 || Math.abs(ringSignedArea(outer)) <= 1e-8) continue;
    const holes: PcRing[] = [];
    for (let i = 1; i < poly.length; i++) {
      const h = cleanRing(poly[i], false);
      if (h.length >= 4 && Math.abs(ringSignedArea(h)) > 1e-8) holes.push(h);
    }
    const candidate: PcPolygon = [outer, ...holes];
    if (pcPolygonArea(candidate) > 1e-8) {
      out.push(candidate);
    }
  }
  return out;
}

export function sanitizePcMultiPolygon(mp: PcMultiPolygon): PcMultiPolygon {
  const out: PcMultiPolygon = [];
  for (const poly of mp) {
    if (poly.length === 0) continue;
    const outer = cleanRing(poly[0], true);
    if (outer.length < 4 || Math.abs(ringSignedArea(outer)) <= 1e-8) continue;
    const holes: PcRing[] = [];
    for (let i = 1; i < poly.length; i++) {
      const h = cleanRing(poly[i], false);
      if (h.length >= 4 && Math.abs(ringSignedArea(h)) > 1e-8) holes.push(h);
    }
    const cleaned: PcPolygon = [outer, ...holes];
    if (pcPolygonArea(cleaned) > 1e-8) {
      out.push(cleaned);
    }
  }
  if (out.length === 0) return [];
  try {
    return polygonClipping.union(out[0], ...out.slice(1)).filter((p) => pcPolygonArea(p) > 1e-8);
  } catch {
    return out;
  }
}

export function pcToEngineMultiPolygon(mp: PcMultiPolygon): EngineGeometry {
  const polys: Polygon2D[] = mp.map((poly) =>
    poly.map((ring) => ring.map(([x, y]): Coord2D => [x, y]) as Ring2D),
  );
  return {
    type: 'MultiPolygon',
    coordinates: polys as MultiPolygon2D,
  };
}

export function extractLines2D(geom: EngineGeometry | null): Coord2D[][] {
  if (!geom) return [];
  if (geom.type === 'LineString') {
    return [geom.coordinates.map(([x, y]): Coord2D => [x, y])];
  }
  if (geom.type === 'MultiLineString') {
    return geom.coordinates.map((l) => l.map(([x, y]): Coord2D => [x, y]));
  }
  if (geom.type === 'GeometryCollection') {
    const out: Coord2D[][] = [];
    for (const sub of geom.geometries) out.push(...extractLines2D(sub));
    return out;
  }
  return [];
}

export function hasNonOverlappingVerticalBounds(
  propsA: FeatureProperties,
  propsB: FeatureProperties,
): boolean {
  const minA = propsA.vertikal_avgransning_min;
  const maxA = propsA.vertikal_avgransning_max;
  const minB = propsB.vertikal_avgransning_min;
  const maxB = propsB.vertikal_avgransning_max;

  const hasA = (minA !== null && minA !== undefined) || (maxA !== null && maxA !== undefined);
  const hasB = (minB !== null && minB !== undefined) || (maxB !== null && maxB !== undefined);
  if (!hasA || !hasB) return false;

  const loA = minA !== null && minA !== undefined ? Number(minA) : -Infinity;
  const hiA = maxA !== null && maxA !== undefined ? Number(maxA) : Infinity;
  const loB = minB !== null && minB !== undefined ? Number(minB) : -Infinity;
  const hiB = maxB !== null && maxB !== undefined ? Number(maxB) : Infinity;

  if (!Number.isFinite(loA) && loA !== -Infinity) return false;
  if (!Number.isFinite(hiA) && hiA !== Infinity) return false;
  if (!Number.isFinite(loB) && loB !== -Infinity) return false;
  if (!Number.isFinite(hiB) && hiB !== Infinity) return false;
  if (loA > hiA || loB > hiB) return false;
  return hiA <= loB || hiB <= loA;
}

export function pcUnionList(mps: readonly PcMultiPolygon[]): PcMultiPolygon {
  const valid = mps.filter((m) => m.length > 0);
  if (valid.length === 0) return [];
  if (valid.length === 1) return valid[0];
  try {
    return polygonClipping.union(valid[0], ...valid.slice(1));
  } catch {
    return valid.flat();
  }
}

export function safePcDifference(a: PcMultiPolygon, b: PcMultiPolygon): PcMultiPolygon {
  if (a.length === 0) return [];
  if (b.length === 0) return a;
  try {
    return polygonClipping.difference(a, b);
  } catch {
    return [];
  }
}

export function safePcIntersection(a: PcMultiPolygon, b: PcMultiPolygon): PcMultiPolygon {
  if (a.length === 0 || b.length === 0) return [];
  try {
    return polygonClipping.intersection(a, b);
  } catch {
    return [];
  }
}

export function safePcUnion(a: PcMultiPolygon, b: PcMultiPolygon): PcMultiPolygon {
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  try {
    return polygonClipping.union(a, b);
  } catch {
    return [...a, ...b];
  }
}

export function pointInRing(px: number, py: number, ring: readonly PcPair[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

export function pointInPolygon(px: number, py: number, poly: PcPolygon): boolean {
  if (poly.length === 0 || !pointInRing(px, py, poly[0])) return false;
  for (let i = 1; i < poly.length; i++) {
    if (pointInRing(px, py, poly[i])) return false;
  }
  return true;
}

export function pointInMultiPolygon(px: number, py: number, mp: PcMultiPolygon): boolean {
  return mp.some((p) => pointInPolygon(px, py, p));
}

export function nearestPointOnMultiPolygonBoundary(
  px: number,
  py: number,
  mp: PcMultiPolygon,
): { readonly dist: number; readonly x: number; readonly y: number } {
  let bestDist = Infinity;
  let bestX = px;
  let bestY = py;
  for (const poly of mp) {
    for (const ring of poly) {
      for (let i = 0; i < ring.length - 1; i++) {
        const res = closestPointOnSegment(
          px,
          py,
          ring[i][0],
          ring[i][1],
          ring[i + 1][0],
          ring[i + 1][1],
        );
        if (res.dist < bestDist) {
          bestDist = res.dist;
          bestX = res.x;
          bestY = res.y;
        }
      }
    }
  }
  return { dist: bestDist, x: bestX, y: bestY };
}

export function pointInOrOnMultiPolygon(px: number, py: number, mp: PcMultiPolygon, tol = 1e-6): boolean {
  if (pointInMultiPolygon(px, py, mp)) return true;
  return nearestPointOnMultiPolygonBoundary(px, py, mp).dist <= tol;
}

export function sharedBoundaryScore(
  gap: PcPolygon,
  neighbor: PcMultiPolygon,
): { sharedLen: number; minDist: number } {
  let sharedLen = 0;
  let minDist = Infinity;

  for (const ringG of gap) {
    for (let i = 0; i < ringG.length - 1; i++) {
      const gx0 = ringG[i][0];
      const gy0 = ringG[i][1];
      const gx1 = ringG[i + 1][0];
      const gy1 = ringG[i + 1][1];
      const segLen = dist(gx0, gy0, gx1, gy1);
      if (segLen <= 1e-9) continue;
      const midX = 0.5 * (gx0 + gx1);
      const midY = 0.5 * (gy0 + gy1);
      const nearMid = nearestPointOnMultiPolygonBoundary(midX, midY, neighbor);
      if (nearMid.dist < minDist) minDist = nearMid.dist;
      const nearA = nearestPointOnMultiPolygonBoundary(gx0, gy0, neighbor);
      const nearB = nearestPointOnMultiPolygonBoundary(gx1, gy1, neighbor);
      if (nearA.dist < minDist) minDist = nearA.dist;
      if (nearB.dist < minDist) minDist = nearB.dist;
      if (nearMid.dist <= 1e-3 && (nearA.dist <= 1e-3 || nearB.dist <= 1e-3)) {
        sharedLen += segLen;
      }
    }
  }
  return { sharedLen, minDist };
}

export function mapCoordsInGeometry(
  geom: EngineGeometry | null,
  mapPt: (x: number, y: number) => Coord2D,
): EngineGeometry | null {
  if (!geom) return null;
  switch (geom.type) {
    case 'Point': {
      const [nx, ny] = mapPt(geom.coordinates[0], geom.coordinates[1]);
      return geom.coordinates.length >= 3
        ? { type: 'Point', coordinates: [nx, ny, geom.coordinates[2] ?? 0] }
        : { type: 'Point', coordinates: [nx, ny] };
    }
    case 'MultiPoint':
      return {
        type: 'MultiPoint',
        coordinates: geom.coordinates.map((c) => {
          const [nx, ny] = mapPt(c[0], c[1]);
          return c.length >= 3 ? ([nx, ny, c[2] ?? 0] as const) : ([nx, ny] as const);
        }),
      };
    case 'LineString':
      return {
        type: 'LineString',
        coordinates: geom.coordinates.map((c) => {
          const [nx, ny] = mapPt(c[0], c[1]);
          return c.length >= 3 ? ([nx, ny, c[2] ?? 0] as const) : ([nx, ny] as const);
        }),
      };
    case 'MultiLineString':
      return {
        type: 'MultiLineString',
        coordinates: geom.coordinates.map((line) =>
          line.map((c) => mapPt(c[0], c[1])),
        ) as MultiLineString2D,
      };
    case 'Polygon':
      return {
        type: 'Polygon',
        coordinates: geom.coordinates.map((ring) =>
          ring.map((c) => mapPt(c[0], c[1])),
        ) as Polygon2D,
      };
    case 'MultiPolygon':
      return {
        type: 'MultiPolygon',
        coordinates: geom.coordinates.map((poly) =>
          poly.map((ring) => ring.map((c) => mapPt(c[0], c[1]))),
        ) as MultiPolygon2D,
      };
    case 'MultiPolygonZ':
      return {
        type: 'MultiPolygonZ',
        coordinates: geom.coordinates.map((poly) =>
          poly.map((ring) =>
            ring.map((c) => {
              const [nx, ny] = mapPt(c[0], c[1]);
              return [nx, ny, c[2]] as const;
            }),
          ),
        ),
      };
    case 'GeometryCollection':
      return {
        type: 'GeometryCollection',
        geometries: geom.geometries
          .map((sub) => mapCoordsInGeometry(sub, mapPt))
          .filter((g): g is EngineGeometry => g !== null),
      };
  }
}

export function collectCoordsFromGeometry(geom: EngineGeometry | null, out: Coord2D[]): void {
  if (!geom) return;
  switch (geom.type) {
    case 'Point':
      out.push([geom.coordinates[0], geom.coordinates[1]]);
      break;
    case 'MultiPoint':
    case 'LineString':
      for (const c of geom.coordinates) out.push([c[0], c[1]]);
      break;
    case 'MultiLineString':
      for (const line of geom.coordinates) {
        for (const c of line) out.push([c[0], c[1]]);
      }
      break;
    case 'Polygon':
      for (const ring of geom.coordinates) {
        for (const c of ring) out.push([c[0], c[1]]);
      }
      break;
    case 'MultiPolygon':
    case 'MultiPolygonZ':
      for (const poly of geom.coordinates) {
        for (const ring of poly) {
          for (const c of ring) out.push([c[0], c[1]]);
        }
      }
      break;
    case 'GeometryCollection':
      for (const sub of geom.geometries) collectCoordsFromGeometry(sub, out);
      break;
  }
}

export function cloneFeature(feat: EngineFeature): EngineFeature {
  return {
    fid: feat.fid,
    geometry: feat.geometry,
    properties: { ...feat.properties },
  };
}

export function cloneLayers(layers: PlanLayersMap): PlanLayersMap {
  return {
    planomrade: layers.planomrade.map(cloneFeature),
    anvandningsomrade: layers.anvandningsomrade.map(cloneFeature),
    egenskapsomrade: layers.egenskapsomrade.map(cloneFeature),
    egenskapslinje: layers.egenskapslinje.map(cloneFeature),
    egenskapspunkt: layers.egenskapspunkt.map(cloneFeature),
    administrativ_bestammelse: layers.administrativ_bestammelse.map(cloneFeature),
    planbestammelser: layers.planbestammelser.map(cloneFeature),
    // Never touch illustration_* or byggratt_3d
    illustration_yta: layers.illustration_yta.map(cloneFeature),
    illustration_linje: layers.illustration_linje.map(cloneFeature),
    illustration_punkt: layers.illustration_punkt.map(cloneFeature),
    byggratt_3d: layers.byggratt_3d.map(cloneFeature),
  };
}
