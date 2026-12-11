import { polygonArea2D, representativePoint2D } from '../../engine/envelope3d';
import type { Coord2D, EngineFeature, EngineGeometry, FeatureProperties } from '../../engine/types';
import { DXF_LAYER_BYGGRATT_3D, hexToAci, type Pt3 } from './constants';
import { DxfWriter, emit3dFace, emit3dPolyline, emitLwPolyline } from './writer';

function openRingCoords(ring: readonly (readonly number[])[]): Coord2D[] {
  const pts: Coord2D[] = [];
  for (const c of ring) {
    if (c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const prev = pts[pts.length - 1];
    if (!prev || Math.abs(prev[0] - c[0]) > 1e-9 || Math.abs(prev[1] - c[1]) > 1e-9) {
      pts.push([c[0], c[1]]);
    }
  }
  if (pts.length > 1) {
    const f = pts[0];
    const l = pts[pts.length - 1];
    if (Math.abs(f[0] - l[0]) <= 1e-9 && Math.abs(f[1] - l[1]) <= 1e-9) {
      pts.pop();
    }
  }
  return pts;
}

function openRingCoords3D(ring: readonly (readonly number[])[], overrideZ?: number): Pt3[] {
  const pts: Pt3[] = [];
  for (const c of ring) {
    if (c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const z =
      overrideZ !== undefined
        ? overrideZ
        : c.length >= 3 && Number.isFinite(c[2])
          ? c[2]
          : 0;
    const prev = pts[pts.length - 1];
    if (
      !prev ||
      Math.abs(prev[0] - c[0]) > 1e-9 ||
      Math.abs(prev[1] - c[1]) > 1e-9 ||
      Math.abs(prev[2] - z) > 1e-9
    ) {
      pts.push([c[0], c[1], z]);
    }
  }
  if (pts.length > 1) {
    const f = pts[0];
    const l = pts[pts.length - 1];
    if (
      Math.abs(f[0] - l[0]) <= 1e-9 &&
      Math.abs(f[1] - l[1]) <= 1e-9 &&
      Math.abs(f[2] - l[2]) <= 1e-9
    ) {
      pts.pop();
    }
  }
  return pts;
}

export function extractPolygonRingsList(
  geom: EngineGeometry | null,
): Array<readonly (readonly (readonly number[])[])[]> {
  if (!geom) return [];
  if (geom.type === 'Polygon') return [geom.coordinates];
  if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    return [...geom.coordinates];
  }
  if (geom.type === 'GeometryCollection') {
    const out: Array<readonly (readonly (readonly number[])[])[]> = [];
    for (const sub of geom.geometries) {
      out.push(...extractPolygonRingsList(sub));
    }
    return out;
  }
  return [];
}

export function extractLineCoordsList(
  geom: EngineGeometry | null,
): Array<readonly (readonly number[])[]> {
  if (!geom) return [];
  if (geom.type === 'LineString') return [geom.coordinates];
  if (geom.type === 'MultiLineString') return [...geom.coordinates];
  if (geom.type === 'GeometryCollection') {
    const out: Array<readonly (readonly number[])[]> = [];
    for (const sub of geom.geometries) {
      out.push(...extractLineCoordsList(sub));
    }
    return out;
  }
  return [];
}

export function extractPointCoordsList(geom: EngineGeometry | null): Array<readonly number[]> {
  if (!geom) return [];
  if (geom.type === 'Point') return [geom.coordinates];
  if (geom.type === 'MultiPoint') return [...geom.coordinates];
  if (geom.type === 'GeometryCollection') {
    const out: Array<readonly number[]> = [];
    for (const sub of geom.geometries) {
      out.push(...extractPointCoordsList(sub));
    }
    return out;
  }
  return [];
}

export function polygonLabelCoord(geom: EngineGeometry | null): Coord2D | null {
  const polys = extractPolygonRingsList(geom);
  if (polys.length === 0) return null;
  let bestPoly: Array<Array<[number, number]>> | null = null;
  let bestArea = -1;
  for (const poly of polys) {
    const normRings: Array<Array<[number, number]>> = [];
    for (const ring of poly) {
      const open = openRingCoords(ring);
      if (open.length >= 3) {
        const closed: Array<[number, number]> = open.map(([x, y]) => [x, y]);
        closed.push([open[0][0], open[0][1]]);
        normRings.push(closed);
      }
    }
    if (normRings.length === 0) continue;
    const area = polygonArea2D(normRings);
    if (area > bestArea) {
      bestArea = area;
      bestPoly = normRings;
    }
  }
  if (!bestPoly) return null;
  return representativePoint2D(bestPoly);
}

export function lineMidpointCoord(geom: EngineGeometry | null): Coord2D | null {
  const lines = extractLineCoordsList(geom);
  if (lines.length === 0) return null;
  const line = lines[0];
  if (line.length === 0) return null;
  if (line.length === 1) return [line[0][0], line[0][1]];
  let totalLen = 0;
  for (let i = 0; i < line.length - 1; i += 1) {
    totalLen += Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
  }
  if (totalLen <= 0) return [line[0][0], line[0][1]];
  const half = totalLen * 0.5;
  let acc = 0;
  for (let i = 0; i < line.length - 1; i += 1) {
    const ax = line[i][0];
    const ay = line[i][1];
    const bx = line[i + 1][0];
    const by = line[i + 1][1];
    const seg = Math.hypot(bx - ax, by - ay);
    if (acc + seg >= half && seg > 0) {
      const t = (half - acc) / seg;
      return [ax + (bx - ax) * t, ay + (by - ay) * t];
    }
    acc += seg;
  }
  const mid = line[Math.floor(line.length / 2)];
  return [mid[0], mid[1]];
}

function signedArea2D(pts: readonly Pt3[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum * 0.5;
}

function pointInTri2D(px: number, py: number, a: Pt3, b: Pt3, c: Pt3): boolean {
  const cross = (u: Pt3, v: Pt3, x: number, y: number): number =>
    (v[0] - u[0]) * (y - u[1]) - (v[1] - u[1]) * (x - u[0]);
  const c1 = cross(a, b, px, py);
  const c2 = cross(b, c, px, py);
  const c3 = cross(c, a, px, py);
  return c1 >= -1e-9 && c2 >= -1e-9 && c3 >= -1e-9;
}

function triangulateRing3D(ringOpen: readonly Pt3[]): Array<readonly [Pt3, Pt3, Pt3]> {
  const n = ringOpen.length;
  if (n < 3) return [];
  if (n === 3) return [[ringOpen[0], ringOpen[1], ringOpen[2]]];

  const ccw = signedArea2D(ringOpen) >= 0;
  const ordered = ccw ? [...ringOpen] : [...ringOpen].reverse();
  const indices = ordered.map((_, idx) => idx);
  const tris: Array<readonly [Pt3, Pt3, Pt3]> = [];

  let guard = 0;
  while (indices.length > 3 && guard < n * n + 8) {
    guard += 1;
    let earFound = false;
    for (let i = 0; i < indices.length; i += 1) {
      const iPrev = indices[(i - 1 + indices.length) % indices.length];
      const iCurr = indices[i];
      const iNext = indices[(i + 1) % indices.length];
      const a = ordered[iPrev];
      const b = ordered[iCurr];
      const c = ordered[iNext];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (cross <= 1e-10) continue;

      let containsAny = false;
      for (let j = 0; j < indices.length; j += 1) {
        const idx = indices[j];
        if (idx === iPrev || idx === iCurr || idx === iNext) continue;
        const p = ordered[idx];
        if (pointInTri2D(p[0], p[1], a, b, c)) {
          containsAny = true;
          break;
        }
      }
      if (containsAny) continue;

      tris.push([a, b, c]);
      indices.splice(i, 1);
      earFound = true;
      break;
    }
    if (!earFound) break;
  }

  if (indices.length === 3) {
    tris.push([ordered[indices[0]], ordered[indices[1]], ordered[indices[2]]]);
  }
  return tris;
}

export function emitPolygonFeature(
  w: DxfWriter,
  layerName: string,
  geom: EngineGeometry | null,
  aciColor?: number,
): void {
  const polys = extractPolygonRingsList(geom);
  for (const poly of polys) {
    for (const ring of poly) {
      const open = openRingCoords(ring);
      if (open.length >= 3) {
        emitLwPolyline(w, layerName, open, true, aciColor);
      }
    }
  }
}

export function emitLineFeature(
  w: DxfWriter,
  layerName: string,
  geom: EngineGeometry | null,
  aciColor?: number,
): void {
  const lines = extractLineCoordsList(geom);
  for (const line of lines) {
    const pts: Coord2D[] = [];
    for (const c of line) {
      if (c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1])) {
        pts.push([c[0], c[1]]);
      }
    }
    if (pts.length < 2) continue;
    const first = pts[0];
    const last = pts[pts.length - 1];
    const isClosed =
      pts.length >= 4 && Math.abs(first[0] - last[0]) <= 1e-9 && Math.abs(first[1] - last[1]) <= 1e-9;
    const outPts = isClosed ? pts.slice(0, -1) : pts;
    emitLwPolyline(w, layerName, outPts, isClosed, aciColor);
  }
}

export function emitEnvelopeFeature3D(w: DxfWriter, feat: EngineFeature): void {
  const props: FeatureProperties = feat.properties ?? {};
  const partType = String(props.part_type ?? '').trim().toLowerCase();
  const baseZ = Number(props.base_z_m ?? 0);
  const topZ = Number(props.top_z_m ?? baseZ);
  const renderColor = typeof props.render_color_hex === 'string' ? props.render_color_hex : null;
  const aciColor = hexToAci(renderColor, 30);

  const polys = extractPolygonRingsList(feat.geometry);
  if (polys.length === 0) return;

  const isExtrudedPrism =
    (partType === 'facade' || partType === 'korsmark_accessory' || partType === 'under_mark') &&
    Number.isFinite(baseZ) &&
    Number.isFinite(topZ) &&
    topZ > baseZ + 1e-4;

  if (isExtrudedPrism) {
    for (const poly of polys) {
      for (const ring of poly) {
        const baseRing = openRingCoords3D(ring, baseZ);
        const topRing = openRingCoords3D(ring, topZ);
        if (baseRing.length < 3) continue;

        emit3dPolyline(w, DXF_LAYER_BYGGRATT_3D, baseRing, true, aciColor);
        emit3dPolyline(w, DXF_LAYER_BYGGRATT_3D, topRing, true, aciColor);

        for (let i = 0; i < baseRing.length; i += 1) {
          const j = (i + 1) % baseRing.length;
          emit3dFace(
            w,
            DXF_LAYER_BYGGRATT_3D,
            baseRing[i],
            baseRing[j],
            topRing[j],
            topRing[i],
            aciColor,
          );
        }
      }

      if (partType === 'korsmark_accessory' || partType === 'under_mark') {
        const outerTop = openRingCoords3D(poly[0] ?? [], topZ);
        if (outerTop.length === 4) {
          emit3dFace(
            w,
            DXF_LAYER_BYGGRATT_3D,
            outerTop[0],
            outerTop[1],
            outerTop[2],
            outerTop[3],
            aciColor,
          );
        } else {
          for (const [a, b, c] of triangulateRing3D(outerTop)) {
            emit3dFace(w, DXF_LAYER_BYGGRATT_3D, a, b, c, c, aciColor);
          }
        }
      }
    }
    return;
  }

  // Roof / gable / explicit 3D surface faces
  for (const poly of polys) {
    for (const ring of poly) {
      const pts3 = openRingCoords3D(ring);
      if (pts3.length < 3) continue;
      emit3dPolyline(w, DXF_LAYER_BYGGRATT_3D, pts3, true, aciColor);

      if (pts3.length === 3) {
        emit3dFace(w, DXF_LAYER_BYGGRATT_3D, pts3[0], pts3[1], pts3[2], pts3[2], aciColor);
      } else if (pts3.length === 4) {
        emit3dFace(w, DXF_LAYER_BYGGRATT_3D, pts3[0], pts3[1], pts3[2], pts3[3], aciColor);
      } else {
        for (const [a, b, c] of triangulateRing3D(pts3)) {
          emit3dFace(w, DXF_LAYER_BYGGRATT_3D, a, b, c, c, aciColor);
        }
      }
    }
  }
}
