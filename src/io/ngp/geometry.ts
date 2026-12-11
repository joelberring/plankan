import { resolveCrsInfo } from '../../engine/schema';
import { isSweref99Epsg, parseEpsgCode, transformCoord } from '../../engine/sweref';
import type { Coord2D, Coord3D, EngineGeometry } from '../../engine/types';
import { isRecord, optStr, type LegalSpatialLayerName } from './types';

export function normalizeCrsIdentifier(raw: string): string {
  const s = raw.trim();
  const upper = s.toUpperCase();
  if (upper === 'CRS84' || upper === 'OGC:CRS84' || upper.endsWith(':CRS84')) {
    return 'EPSG:4326';
  }
  const epsgMatch = /EPSG[:/]+(?:\d+[:/]+)?(\d{4,6})$/i.exec(s);
  if (epsgMatch) {
    return `EPSG:${epsgMatch[1]}`;
  }
  if (upper.startsWith('EPSG:')) {
    return upper;
  }
  return upper;
}

function firstCoordinateOfGeometry(rawGeom: unknown): [number, number] | null {
  if (!isRecord(rawGeom)) return null;
  const coords = rawGeom.coordinates;
  const visit = (node: unknown): [number, number] | null => {
    if (!Array.isArray(node) || node.length === 0) return null;
    if (typeof node[0] === 'number' && typeof node[1] === 'number') {
      return [node[0], node[1]];
    }
    for (const child of node) {
      const hit = visit(child);
      if (hit) return hit;
    }
    return null;
  };
  if (Array.isArray(coords)) {
    return visit(coords);
  }
  if (Array.isArray(rawGeom.geometries)) {
    for (const sub of rawGeom.geometries) {
      const hit = firstCoordinateOfGeometry(sub);
      if (hit) return hit;
    }
  }
  return null;
}

function looksLikeWgs84(features: readonly unknown[]): boolean {
  for (const feat of features) {
    if (!isRecord(feat)) continue;
    const pt = firstCoordinateOfGeometry(feat.geometry);
    if (!pt) continue;
    return Math.abs(pt[0]) <= 180 && Math.abs(pt[1]) <= 90;
  }
  return false;
}

export function detectSourceCrs(
  collection: Record<string, unknown>,
  rawFeatures: readonly unknown[],
  planMeta: Record<string, unknown> | null,
): string {
  if (isRecord(collection.crs) && isRecord(collection.crs.properties)) {
    const crsName = optStr(collection.crs.properties.name);
    if (crsName) {
      return normalizeCrsIdentifier(crsName);
    }
  }
  if (looksLikeWgs84(rawFeatures)) {
    return 'EPSG:4326';
  }
  const metaCrs = planMeta ? optStr(planMeta.crs_plan) : null;
  if (metaCrs) {
    return normalizeCrsIdentifier(metaCrs);
  }
  return 'EPSG:4326';
}

export function resolveTargetCrs(requestedTargetCrs: string | undefined, sourceCrs: string): string {
  const candidate = requestedTargetCrs ? normalizeCrsIdentifier(requestedTargetCrs) : '';
  if (candidate) {
    resolveCrsInfo(candidate);
    return candidate;
  }
  try {
    const srcEpsg = parseEpsgCode(sourceCrs);
    if (isSweref99Epsg(srcEpsg)) {
      return sourceCrs;
    }
  } catch {
    // Fall through to default SWEREF 99 18 00
  }
  return 'EPSG:3011';
}

function toCoord2D(raw: unknown): Coord2D | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [x, y];
}

function toCoord2Or3(raw: unknown): Coord2D | Coord3D | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (raw.length >= 3) {
    const z = Number(raw[2]);
    if (Number.isFinite(z)) return [x, y, z];
  }
  return [x, y];
}

function parseRing2D(raw: unknown): Coord2D[] | null {
  if (!Array.isArray(raw)) return null;
  const pts: Coord2D[] = [];
  for (const item of raw) {
    const c = toCoord2D(item);
    if (c) pts.push(c);
  }
  if (pts.length < 3) return null;
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    pts.push([first[0], first[1]]);
  }
  return pts.length >= 4 ? pts : null;
}

export function parseRawGeometry(raw: unknown): EngineGeometry | null {
  if (!isRecord(raw)) return null;
  const gType = optStr(raw.type);
  if (!gType) return null;

  switch (gType) {
    case 'Point': {
      const c = toCoord2Or3(raw.coordinates);
      return c ? { type: 'Point', coordinates: c } : null;
    }
    case 'MultiPoint': {
      if (!Array.isArray(raw.coordinates)) return null;
      const pts = raw.coordinates
        .map(toCoord2Or3)
        .filter((c): c is Coord2D | Coord3D => c !== null);
      return pts.length > 0 ? { type: 'MultiPoint', coordinates: pts } : null;
    }
    case 'LineString': {
      if (!Array.isArray(raw.coordinates)) return null;
      const pts = raw.coordinates
        .map(toCoord2Or3)
        .filter((c): c is Coord2D | Coord3D => c !== null);
      return pts.length >= 2 ? { type: 'LineString', coordinates: pts } : null;
    }
    case 'MultiLineString': {
      if (!Array.isArray(raw.coordinates)) return null;
      const lines: Coord2D[][] = [];
      for (const rawLine of raw.coordinates) {
        if (!Array.isArray(rawLine)) continue;
        const pts = rawLine.map(toCoord2D).filter((c): c is Coord2D => c !== null);
        if (pts.length >= 2) lines.push(pts);
      }
      return lines.length > 0 ? { type: 'MultiLineString', coordinates: lines } : null;
    }
    case 'Polygon': {
      if (!Array.isArray(raw.coordinates)) return null;
      const rings = raw.coordinates
        .map(parseRing2D)
        .filter((r): r is Coord2D[] => r !== null);
      return rings.length > 0 ? { type: 'Polygon', coordinates: rings } : null;
    }
    case 'MultiPolygon': {
      if (!Array.isArray(raw.coordinates)) return null;
      const polys: Coord2D[][][] = [];
      for (const rawPoly of raw.coordinates) {
        if (!Array.isArray(rawPoly)) continue;
        const rings = rawPoly
          .map(parseRing2D)
          .filter((r): r is Coord2D[] => r !== null);
        if (rings.length > 0) polys.push(rings);
      }
      return polys.length > 0 ? { type: 'MultiPolygon', coordinates: polys } : null;
    }
    case 'GeometryCollection': {
      if (!Array.isArray(raw.geometries)) return null;
      const geoms = raw.geometries
        .map(parseRawGeometry)
        .filter((g): g is EngineGeometry => g !== null);
      return { type: 'GeometryCollection', geometries: geoms };
    }
    default:
      return null;
  }
}

export function reprojectGeometry(
  geom: EngineGeometry | null,
  srcCrs: string,
  dstCrs: string,
): EngineGeometry | null {
  if (!geom) return null;
  if (srcCrs.toUpperCase() === dstCrs.toUpperCase()) return geom;

  const map2 = (pt: readonly [number, number]): Coord2D => {
    const [nx, ny] = transformCoord(pt[0], pt[1], srcCrs, dstCrs);
    return [nx, ny];
  };
  const map2Or3 = (pt: Coord2D | Coord3D): Coord2D | Coord3D => {
    const [nx, ny] = transformCoord(pt[0], pt[1], srcCrs, dstCrs);
    return pt.length === 3 ? [nx, ny, pt[2]] : [nx, ny];
  };

  switch (geom.type) {
    case 'Point':
      return { type: 'Point', coordinates: map2Or3(geom.coordinates) };
    case 'MultiPoint':
      return { type: 'MultiPoint', coordinates: geom.coordinates.map(map2Or3) };
    case 'LineString':
      return { type: 'LineString', coordinates: geom.coordinates.map(map2Or3) };
    case 'MultiLineString':
      return {
        type: 'MultiLineString',
        coordinates: geom.coordinates.map((line) => line.map(map2)),
      };
    case 'Polygon':
      return {
        type: 'Polygon',
        coordinates: geom.coordinates.map((ring) => ring.map((c) => map2([c[0], c[1]]))),
      };
    case 'MultiPolygon':
      return {
        type: 'MultiPolygon',
        coordinates: geom.coordinates.map((poly) => poly.map((ring) => ring.map(map2))),
      };
    case 'MultiPolygonZ':
      return {
        type: 'MultiPolygonZ',
        coordinates: geom.coordinates.map((poly) =>
          poly.map((ring) =>
            ring.map((c): Coord3D => {
              const [nx, ny] = transformCoord(c[0], c[1], srcCrs, dstCrs);
              return [nx, ny, c[2]];
            }),
          ),
        ),
      };
    case 'GeometryCollection':
      return {
        type: 'GeometryCollection',
        geometries: geom.geometries
          .map((g) => reprojectGeometry(g, srcCrs, dstCrs))
          .filter((g): g is EngineGeometry => g !== null),
      };
  }
}

export function coerceEngineGeometry(
  geom: EngineGeometry | null,
  targetLayer: LegalSpatialLayerName,
): EngineGeometry | null {
  if (!geom) return null;
  if (
    targetLayer === 'planomrade' ||
    targetLayer === 'anvandningsomrade' ||
    targetLayer === 'egenskapsomrade' ||
    targetLayer === 'administrativ_bestammelse'
  ) {
    if (geom.type === 'MultiPolygon') return geom;
    if (geom.type === 'Polygon') {
      return {
        type: 'MultiPolygon',
        coordinates: [geom.coordinates.map((r) => r.map((c): Coord2D => [c[0], c[1]]))],
      };
    }
    if (geom.type === 'GeometryCollection') {
      const polys: Coord2D[][][] = [];
      for (const sub of geom.geometries) {
        const coerced = coerceEngineGeometry(sub, targetLayer);
        if (coerced?.type === 'MultiPolygon') {
          polys.push(...coerced.coordinates.map((p) => p.map((r) => [...r])));
        }
      }
      return polys.length > 0 ? { type: 'MultiPolygon', coordinates: polys } : null;
    }
    return null;
  }

  if (targetLayer === 'egenskapslinje') {
    if (geom.type === 'MultiLineString') return geom;
    if (geom.type === 'LineString') {
      return {
        type: 'MultiLineString',
        coordinates: [geom.coordinates.map((c): Coord2D => [c[0], c[1]])],
      };
    }
    if (geom.type === 'GeometryCollection') {
      const lines: Coord2D[][] = [];
      for (const sub of geom.geometries) {
        const coerced = coerceEngineGeometry(sub, targetLayer);
        if (coerced?.type === 'MultiLineString') {
          lines.push(...coerced.coordinates.map((l) => [...l]));
        }
      }
      return lines.length > 0 ? { type: 'MultiLineString', coordinates: lines } : null;
    }
    return null;
  }

  if (targetLayer === 'egenskapspunkt') {
    if (geom.type === 'Point') return geom;
    if (geom.type === 'MultiPoint' && geom.coordinates.length > 0) {
      return { type: 'Point', coordinates: geom.coordinates[0] };
    }
    if (geom.type === 'GeometryCollection') {
      for (const sub of geom.geometries) {
        const coerced = coerceEngineGeometry(sub, targetLayer);
        if (coerced?.type === 'Point') return coerced;
      }
    }
    return null;
  }

  return geom;
}
