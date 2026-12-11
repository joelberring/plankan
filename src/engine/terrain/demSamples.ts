/**
 * Terrain elevation parsing, polyline clipping, outlier rejection, densification,
 * and 8-octant inverse-distance interpolation helpers.
 */

import type { Coord2D, EngineFeature, FeatureProperties } from '../types';

export interface LocalSamplePt {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export function parseNumericElev(raw: unknown): number | null {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = String(raw)
    .trim()
    .replace(/^\+/, '')
    .replace(/\s*m\.?$/i, '')
    .replace(',', '.');
  if (!s) return null;
  if (!/^-?\d+(?:\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n > -200 && n < 3000 ? n : null;
}

export function extractPropElevation(props: FeatureProperties, allowText = false): number | null {
  for (const key of ['hojd_m', 'elevation', 'varde_numeriskt', 'hojd', 'HOJD', 'level', 'z']) {
    const n = parseNumericElev(props[key]);
    if (n !== null) return n;
  }
  if (allowText) {
    for (const key of ['text', 'beteckning', 'label']) {
      const n = parseNumericElev(props[key]);
      if (n !== null) return n;
    }
  }
  return null;
}

export function isExplicitElevationLayer(feat: EngineFeature): boolean {
  const table = String(
    feat.properties.table_name ?? feat.properties.source_table ?? feat.properties.gk_table ?? '',
  )
    .trim()
    .toLowerCase();
  const layer = String(feat.properties.dxf_layer ?? feat.properties.layer ?? '')
    .trim()
    .toLowerCase();
  const sym = String(feat.properties.symbol_typ ?? '').trim().toLowerCase();

  if (
    table === 'gk_hojdkurvor' ||
    table === 'gk_hojd' ||
    table === 'gk_hojd_punkt' ||
    table === 'gk_markhojd'
  ) {
    return true;
  }
  if (sym === 'hojd_rh2000' || sym === 'hojdpunkt' || sym === 'plus_hojd') {
    return true;
  }
  if (
    /hojdkurv|höjdkurv|indexkurv|stodkurv|hjalpkurv|contour|\bkurva\b|markhojd|markhöjd|hojdpunkt|höjdpunkt|hojdangivelse|höjdangivelse|rh2000|\bhojd\b|\bhöjd\b|\bth[a-z0-9]*$/i.test(
      layer,
    )
  ) {
    return true;
  }
  return false;
}

export function isExplicitlyNonElevationTable(feat: EngineFeature): boolean {
  const table = String(
    feat.properties.table_name ?? feat.properties.source_table ?? feat.properties.gk_table ?? '',
  )
    .trim()
    .toLowerCase();
  return (
    table === 'gk_ovrigt' ||
    table === 'gk_befintliga_byggnader' ||
    table === 'gk_fastighetsgranser' ||
    table === 'gk_vagmittlinjer'
  );
}

export function isContourLabelFeature(feat: EngineFeature): boolean {
  const ent = String(feat.properties.entity_type ?? '').toUpperCase();
  const layer = String(feat.properties.dxf_layer ?? feat.properties.layer ?? '').toLowerCase();
  return (
    ent === 'TEXT' ||
    ent === 'MTEXT' ||
    /\bth[a-z0-9]*$/i.test(layer) ||
    layer.includes('etikett') ||
    layer.includes('text')
  );
}

function computeMedian(sorted: readonly number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

export function clipPolylineToLocalBounds(
  pts: readonly Coord2D[],
  zs: readonly (number | null)[],
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): Array<{ readonly pts: Coord2D[]; readonly zs: (number | null)[] }> {
  if (pts.length < 2) return [];
  const chains: Array<{ readonly pts: Coord2D[]; readonly zs: (number | null)[] }> = [];
  let curPts: Coord2D[] = [];
  let curZs: (number | null)[] = [];

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const za = zs[i];
    const zb = zs[i + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];

    let t0 = 0;
    let t1 = 1;
    let ok = true;
    const checks: readonly (readonly [number, number])[] = [
      [-dx, a[0] - minX],
      [dx, maxX - a[0]],
      [-dy, a[1] - minY],
      [dy, maxY - a[1]],
    ];
    for (const [p, q] of checks) {
      if (Math.abs(p) <= 1e-12) {
        if (q < -1e-9) {
          ok = false;
          break;
        }
      } else {
        const r = q / p;
        if (p < 0) {
          if (r > t1) {
            ok = false;
            break;
          }
          if (r > t0) t0 = r;
        } else {
          if (r < t0) {
            ok = false;
            break;
          }
          if (r < t1) t1 = r;
        }
      }
    }
    if (!ok || t1 < t0) {
      if (curPts.length >= 2) chains.push({ pts: curPts, zs: curZs });
      curPts = [];
      curZs = [];
      continue;
    }

    const p0: Coord2D = [a[0] + t0 * dx, a[1] + t0 * dy];
    const p1: Coord2D = [a[0] + t1 * dx, a[1] + t1 * dy];
    if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) <= 1e-7) {
      if (curPts.length >= 2) chains.push({ pts: curPts, zs: curZs });
      curPts = [];
      curZs = [];
      continue;
    }

    const interpZ = (t: number): number | null => {
      if (za !== null && zb !== null) return za + t * (zb - za);
      if (t <= 1e-6) return za;
      if (t >= 1 - 1e-6) return zb;
      return za ?? zb;
    };
    const z0 = interpZ(t0);
    const z1 = interpZ(t1);

    if (curPts.length === 0) {
      curPts.push(p0, p1);
      curZs.push(z0, z1);
    } else {
      const last = curPts[curPts.length - 1];
      if (Math.hypot(last[0] - p0[0], last[1] - p0[1]) <= 1e-5) {
        curPts.push(p1);
        curZs.push(z1);
      } else {
        if (curPts.length >= 2) chains.push({ pts: curPts, zs: curZs });
        curPts = [p0, p1];
        curZs = [z0, z1];
      }
    }
  }
  if (curPts.length >= 2) chains.push({ pts: curPts, zs: curZs });
  return chains;
}

export function filterTerrainOutliers(samples: readonly LocalSamplePt[]): {
  readonly kept: LocalSamplePt[];
  readonly rejectedCount: number;
} {
  if (samples.length < 4) {
    return { kept: [...samples], rejectedCount: 0 };
  }

  const sortedZ = samples.map((s) => s.z).sort((a, b) => a - b);
  const med = computeMedian(sortedZ);
  const absDevs = sortedZ.map((z) => Math.abs(z - med)).sort((a, b) => a - b);
  const mad = computeMedian(absDevs);
  const globalThresh = Math.max(20, 4.5 * Math.max(mad * 1.4826, 2));

  const radiusSq = 35 * 35;
  const kept: LocalSamplePt[] = [];
  let rejectedCount = 0;

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (Math.abs(s.z - med) > globalThresh) {
      rejectedCount += 1;
      continue;
    }

    // Nearest spatial neighbors within 35 m (up to 8 nearest)
    const neighbors: Array<{ readonly dSq: number; readonly z: number }> = [];
    for (let j = 0; j < samples.length; j++) {
      if (i === j) continue;
      const dx = samples[j].x - s.x;
      const dy = samples[j].y - s.y;
      const dSq = dx * dx + dy * dy;
      if (dSq <= radiusSq) {
        neighbors.push({ dSq, z: samples[j].z });
      }
    }
    if (neighbors.length >= 2) {
      neighbors.sort((a, b) => a.dSq - b.dSq);
      const nearestZs = neighbors
        .slice(0, 8)
        .map((n) => n.z)
        .sort((a, b) => a - b);
      const localMed = computeMedian(nearestZs);
      if (Math.abs(s.z - localMed) > 12) {
        rejectedCount += 1;
        continue;
      }
    }

    kept.push(s);
  }

  if (kept.length === 0) {
    return { kept: [...samples], rejectedCount: 0 };
  }
  return { kept, rejectedCount };
}

export function pointToPolylineDist(px: number, py: number, pts: readonly Coord2D[]): number {
  let bestSq = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0];
    const ay = pts[i][1];
    const bx = pts[i + 1][0];
    const by = pts[i + 1][1];
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
    const qx = ax + t * dx;
    const qy = ay + t * dy;
    const dSq = (px - qx) * (px - qx) + (py - qy) * (py - qy);
    if (dSq < bestSq) bestSq = dSq;
  }
  if (pts.length === 1) {
    bestSq = (px - pts[0][0]) * (px - pts[0][0]) + (py - pts[0][1]) * (py - pts[0][1]);
  }
  return Math.sqrt(bestSq);
}

export function densifyPolylineToSamples(
  pts: readonly Coord2D[],
  zPerPt: readonly (number | null)[],
  fallbackZ: number,
  stepM: number,
  maxRadiusX: number,
  maxRadiusY: number,
  out: LocalSamplePt[],
): void {
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[i];
    const z0 = zPerPt[i] ?? fallbackZ;
    if (Math.abs(p0[0]) <= maxRadiusX && Math.abs(p0[1]) <= maxRadiusY) {
      out.push({ x: p0[0], y: p0[1], z: z0 });
    }
    if (i + 1 < pts.length) {
      const p1 = pts[i + 1];
      const z1 = zPerPt[i + 1] ?? fallbackZ;
      const dist = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      if (dist > stepM) {
        const segs = Math.min(64, Math.ceil(dist / stepM));
        for (let k = 1; k < segs; k++) {
          const t = k / segs;
          const x = p0[0] + t * (p1[0] - p0[0]);
          const y = p0[1] + t * (p1[1] - p0[1]);
          if (Math.abs(x) <= maxRadiusX && Math.abs(y) <= maxRadiusY) {
            out.push({ x, y, z: z0 + t * (z1 - z0) });
          }
        }
      }
    }
  }
}

/**
 * 8-octant inverse-distance interpolation (`1 / (d + eps)`), exact on contours and linear
 * across parallel contour bands without creating plateaus or bullseyes.
 */
export function interpolateOctantIdw(x: number, y: number, samples: readonly LocalSamplePt[]): number {
  const bestDistSq = [Infinity, Infinity, Infinity, Infinity, Infinity, Infinity, Infinity, Infinity];
  const bestZ = [0, 0, 0, 0, 0, 0, 0, 0];

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const dx = s.x - x;
    const dy = s.y - y;
    const dSq = dx * dx + dy * dy;
    if (dSq <= 1e-4) return s.z;
    const oct = ((Math.floor((Math.atan2(dy, dx) + Math.PI) / (Math.PI / 4)) % 8) + 8) % 8;
    if (dSq < bestDistSq[oct]) {
      bestDistSq[oct] = dSq;
      bestZ[oct] = s.z;
    }
  }

  let num = 0;
  let den = 0;
  for (let oct = 0; oct < 8; oct++) {
    if (!Number.isFinite(bestDistSq[oct])) continue;
    const d = Math.sqrt(bestDistSq[oct]);
    const w = 1 / (d + 0.05);
    num += w * bestZ[oct];
    den += w;
  }
  return den > 0 ? num / den : 0;
}
