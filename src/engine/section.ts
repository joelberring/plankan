/**
 * Pure TypeScript architectural & legal cross-section engine (zero DOM/browser APIs).
 *
 * Slices Boverket legal 3D building envelopes (`build3dEnvelope`), prickmark/korsmark/under_mark
 * provisions, existing grundkarta buildings (`extractExistingBuildings`), terrain elevation, and
 * illustrative context (roads, sidewalks, parks, trees, scale figures) along any SWEREF 99 line A–A'.
 */

import type { Polygon as PcPolygon } from 'polygon-clipping';
import { resolveFillColor } from './colors';
import {
  BUILDABLE_KVARTERSMARK_CODES,
  build3dEnvelope,
  DEFAULT_FLOOR_HEIGHT_M,
  DEFAULT_KORSMARK_HEIGHT_M,
  DEFAULT_UNDER_MARK_DEPTH_M,
  extractPolygons2D,
  parseHProvisionHeight,
  polygonArea2D,
  polygonCentroid2D,
  principalMrrFrame,
  type Envelope3DFeature,
  type RoofType,
} from './envelope3d';
import { generateIllustrationsplan } from './illustration';
import { computePlanRawBounds } from './layout';
import {
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
  extractExistingBuildings,
  inferGroundZ,
  type ExistingBuildingSpec,
  type ShadowOverrides,
} from './shadows';
import { NEUTRAL_PROFILE_ID } from './kommuner';
import { formatera } from './tal';
import type {
  Coord2D,
  EngineFeature,
  EngineGeometry,
  FeatureProperties,
  PlanProject,
  Polygon3D,
  SectionLineDef,
  SectionMode,
} from './types';

export type { SectionLineDef, SectionMode };

export interface SectionGroundSample {
  readonly s: number;
  readonly e: number;
  readonly n: number;
  readonly z: number;
}

export type SectionSpanKind =
  | 'byggratt'
  | 'korsmark'
  | 'prickmark'
  | 'under_mark'
  | 'allman_plats'
  | 'vatten';

export interface SectionHeightPoint {
  readonly s: number;
  readonly z: number;
}

export interface SectionLegalEnvelopeSpan {
  readonly id: string;
  readonly kind: SectionSpanKind;
  readonly s0: number;
  readonly s1: number;
  readonly baseZ: number;
  readonly eavesZ: number;
  readonly topZ: number;
  readonly groundZ: number;
  readonly maxHeightM: number;
  readonly floorsEst: number | null;
  readonly roofType: RoofType | 'none';
  readonly roofPitchDeg: number;
  readonly roofProfile: readonly SectionHeightPoint[];
  readonly primarBeteckning: string;
  readonly bfsBeteckning: string;
  readonly label: string;
  readonly hText: string;
  readonly fillHex: string;
  readonly facadeColorHex: string;
  readonly roofColorHex: string;
  readonly heightBasis: string;
}

export type SectionCutKind =
  | 'existing_building'
  | 'illustrative_building'
  | 'illustrative_accessory'
  | 'road'
  | 'sidewalk'
  | 'park'
  | 'water'
  | 'tree'
  | 'pedestrian';

export interface SectionBuildingCut {
  readonly id: string;
  readonly kind: SectionCutKind;
  readonly s0: number;
  readonly s1: number;
  readonly baseZ: number;
  readonly eavesZ: number;
  readonly topZ: number;
  readonly heightM: number;
  readonly roofType: RoofType | 'none';
  readonly roofProfile: readonly SectionHeightPoint[];
  readonly label: string;
  readonly fillHex: string;
  readonly strokeHex: string;
  readonly isExisting: boolean;
}

export interface SectionGrundkartaLayerInput {
  readonly kind?: string;
  readonly role?: string;
  readonly tableName?: string;
  readonly geometry?: unknown;
  readonly features?: readonly unknown[];
  readonly heightM?: number;
  readonly properties?: Readonly<Record<string, unknown>>;
}

export interface SectionGrundkartaInput {
  readonly layers?: readonly SectionGrundkartaLayerInput[];
  readonly existingBuildings?: readonly EngineFeature[];
  readonly groundFeatures?: readonly EngineFeature[];
}

export interface ComputeSectionProfileOptions {
  readonly sampleStepM?: number;
  readonly shadowOverrides?: ShadowOverrides;
  readonly profileId?: string;
  readonly defaultGroundZ?: number;
}

export interface SectionProfile {
  readonly line: SectionLineDef;
  readonly mode: SectionMode;
  readonly lengthM: number;
  readonly verticalScale: number;
  readonly crs: string;
  readonly hojdSystem: string;
  readonly labelA: string;
  readonly labelB: string;
  readonly startCoord: readonly [number, number];
  readonly endCoord: readonly [number, number];
  readonly groundSamples: readonly SectionGroundSample[];
  readonly minGroundZ: number;
  readonly maxGroundZ: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly legalSpans: readonly SectionLegalEnvelopeSpan[];
  readonly buildingCuts: readonly SectionBuildingCut[];
  readonly planSpan: readonly [number, number] | null;
}

function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round((val + Number.EPSILON) * factor) / factor;
}

function normalizeEndpointLabels(rawLabel: string, flip: boolean): readonly [string, string] {
  const cleaned = (rawLabel || "A–A'").trim();
  const dashSplit = cleaned.split(/[–—-]/).map((s) => s.trim()).filter(Boolean);
  const a = dashSplit[0] ?? 'A';
  let b = dashSplit[1] ?? `${a}'`;
  if (a === b) b = `${a}'`;
  return flip ? [b, a] : [a, b];
}

function sliceIntervalsForPolygon(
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

function mergeIntervals(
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

function extractPoints2D(geom: EngineGeometry | null | undefined): Array<readonly [number, number, number | null]> {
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

function sliceRoofProfile(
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

function asEngineFeature(raw: unknown, fallbackHeightM?: number): EngineFeature | null {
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

function parseElevationProp(props: FeatureProperties): number | null {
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

function sampleTerrainAlongLine(
  project: PlanProject,
  grundkarta: SectionGrundkartaInput | undefined,
  envFeats: readonly Envelope3DFeature[],
  ax: number,
  ay: number,
  dx: number,
  dy: number,
  lengthM: number,
  stepM: number,
  fallbackGroundZ: number,
): SectionGroundSample[] {
  const heightSamples: Array<{ s: number; z: number; weight: number }> = [];
  const lineElevSources: EngineFeature[] = [];
  const pointElevSources: EngineFeature[] = [];

  for (const ep of project.layers.egenskapspunkt) {
    const sym = String(ep.properties.symbol_typ ?? '').toLowerCase();
    if (
      sym === 'hojd_rh2000' ||
      sym === 'hojdpunkt' ||
      sym === 'plus_hojd' ||
      parseElevationProp(ep.properties) !== null
    ) {
      pointElevSources.push(ep);
    }
  }

  for (const gf of grundkarta?.groundFeatures ?? []) {
    if (gf.geometry?.type === 'Point' || gf.geometry?.type === 'MultiPoint') {
      pointElevSources.push(gf);
    } else {
      lineElevSources.push(gf);
    }
  }

  for (const layer of grundkarta?.layers ?? []) {
    const kind = `${layer.kind ?? ''} ${layer.role ?? ''} ${layer.tableName ?? ''}`.toLowerCase();
    const isHeightLayer =
      kind.includes('hojd') ||
      kind.includes('contour') ||
      kind.includes('kurv') ||
      kind.includes('elev') ||
      kind.includes('terrain') ||
      kind.includes('mark');
    if (!isHeightLayer) continue;

    if (Array.isArray(layer.features)) {
      for (const raw of layer.features) {
        const f = asEngineFeature(raw, layer.heightM);
        if (!f || !f.geometry) continue;
        if (f.geometry.type === 'Point' || f.geometry.type === 'MultiPoint') {
          pointElevSources.push(f);
        } else {
          lineElevSources.push(f);
        }
      }
    } else if (layer.geometry) {
      const f = asEngineFeature(
        { geometry: layer.geometry, properties: layer.properties ?? {} },
        layer.heightM,
      );
      if (f && f.geometry) {
        if (f.geometry.type === 'Point' || f.geometry.type === 'MultiPoint') {
          pointElevSources.push(f);
        } else {
          lineElevSources.push(f);
        }
      }
    }
  }

  // Intersect contour lines with the section line
  const nx = -dy;
  const ny = dx;
  for (const lf of lineElevSources) {
    const propZ = parseElevationProp(lf.properties);
    if (!lf.geometry) continue;
    const lines =
      lf.geometry.type === 'LineString'
        ? [lf.geometry.coordinates]
        : lf.geometry.type === 'MultiLineString'
          ? lf.geometry.coordinates
          : [];
    for (const line of lines) {
      for (let i = 0; i < line.length - 1; i++) {
        const p0 = line[i];
        const p1 = line[i + 1];
        const v0 = (p0[0] - ax) * nx + (p0[1] - ay) * ny;
        const v1 = (p1[0] - ax) * nx + (p1[1] - ay) * ny;
        if ((v0 <= 0 && v1 > 0) || (v1 <= 0 && v0 > 0) || Math.abs(v0) < 1e-6) {
          const denom = v1 - v0;
          const t = Math.abs(denom) > 1e-9 ? (0 - v0) / denom : 0;
          if (t >= -1e-6 && t <= 1 + 1e-6) {
            const u0 = (p0[0] - ax) * dx + (p0[1] - ay) * dy;
            const u1 = (p1[0] - ax) * dx + (p1[1] - ay) * dy;
            const s = u0 + t * (u1 - u0);
            if (s >= -5 && s <= lengthM + 5) {
              const p0z = p0[2];
              const p1z = p1[2];
              const z0 = typeof p0z === 'number' && Number.isFinite(p0z) ? p0z : propZ;
              const z1 = typeof p1z === 'number' && Number.isFinite(p1z) ? p1z : propZ;
              if (z0 !== null && z1 !== null) {
                heightSamples.push({ s, z: z0 + t * (z1 - z0), weight: 4.0 });
              }
            }
          }
        }
      }
    }
  }

  // Nearby point elevations (within 25 m corridor)
  for (const pf of pointElevSources) {
    const propZ = parseElevationProp(pf.properties);
    for (const [px, py, pz] of extractPoints2D(pf.geometry)) {
      const z = pz ?? propZ;
      if (z === null || !Number.isFinite(z)) continue;
      const u = (px - ax) * dx + (py - ay) * dy;
      const perp = Math.abs((px - ax) * nx + (py - ay) * ny);
      if (u >= -15 && u <= lengthM + 15 && perp <= 25) {
        heightSamples.push({ s: u, z, weight: 1.0 / (1.0 + perp * 0.25) });
      }
    }
  }

  // If no terrain elevation samples from contours/points, use envelope ground_z_rh2000
  const envBaseZ = inferGroundZ(envFeats, fallbackGroundZ);
  const evalZAt = (s: number): number => {
    if (heightSamples.length === 0) return envBaseZ;
    let num = 0;
    let den = 0;
    for (const hs of heightSamples) {
      const dist = Math.abs(s - hs.s);
      if (dist < 0.05) return hs.z;
      const w = hs.weight / (dist * dist + 0.5);
      num += w * hs.z;
      den += w;
    }
    return den > 0 ? num / den : envBaseZ;
  };

  const samples: SectionGroundSample[] = [];
  const nSteps = Math.max(2, Math.ceil(lengthM / Math.max(0.5, stepM)));
  for (let i = 0; i <= nSteps; i++) {
    const s = i === nSteps ? lengthM : (lengthM * i) / nSteps;
    samples.push({
      s: roundTo(s, 3),
      e: roundTo(ax + s * dx, 3),
      n: roundTo(ay + s * dy, 3),
      z: roundTo(evalZAt(s), 3),
    });
  }
  return samples;
}

function interpolateGroundZ(samples: readonly SectionGroundSample[], s: number): number {
  if (samples.length === 0) return 0;
  if (s <= samples[0].s) return samples[0].z;
  if (s >= samples[samples.length - 1].s) return samples[samples.length - 1].z;
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    if (s >= a.s && s <= b.s) {
      const span = b.s - a.s;
      if (span <= 1e-9) return a.z;
      const t = (s - a.s) / span;
      return a.z + t * (b.z - a.z);
    }
  }
  return samples[0].z;
}

function formatHBadge(
  hProps: readonly FeatureProperties[],
  maxHeightM: number,
  heightBasis: string,
  floorsEst: number | null,
): string {
  for (const hp of hProps) {
    const bet = String(hp.beteckning ?? '').trim();
    const [val, basis] = parseHProvisionHeight(String(hp.formulering ?? ''));
    if (val !== null) {
      const numStr = formatera(val, Number.isInteger(val) ? 0 : 1);
      if (basis === 'vaningar') {
        return `${bet || 'v'} ${numStr} vån`;
      }
      return `${bet || 'h'} ${numStr} m`;
    }
  }
  if (heightBasis === 'vaningar' && floorsEst !== null) {
    return `${floorsEst} vån (${formatera(maxHeightM, 1)} m)`;
  }
  return `h ${formatera(maxHeightM, 1)} m`;
}

/**
 * Automatically selects a clean section line A–A' across the plan area centroid,
 * preferring cuts that intersect multiple use zones (e.g. buildable block + street/park).
 */
export function computeDefaultSectionLine(project: PlanProject): SectionLineDef {
  const planPolys = project.layers.planomrade.flatMap((f) => extractPolygons2D(f.geometry));
  const fallbackPolys =
    planPolys.length > 0
      ? planPolys
      : project.layers.anvandningsomrade.flatMap((f) => extractPolygons2D(f.geometry));
  const targetPolys =
    fallbackPolys.length > 0
      ? fallbackPolys
      : project.layers.egenskapsomrade.flatMap((f) => extractPolygons2D(f.geometry));

  if (targetPolys.length === 0) {
    const bounds = computePlanRawBounds(project.layers) ?? [142350, 6582350, 142450, 6582450];
    const cy = 0.5 * (bounds[1] + bounds[3]);
    return {
      id: 'sec_a',
      label: "A–A'",
      a: [roundTo(bounds[0] - 10, 2), roundTo(cy, 2)],
      b: [roundTo(bounds[2] + 10, 2), roundTo(cy, 2)],
      flip: false,
      mode: 'combined',
      verticalScale: 1,
      enabled: true,
    };
  }

  let totalArea = 0;
  let sumCx = 0;
  let sumCy = 0;
  let largestPoly = targetPolys[0];
  let largestArea = -1;
  for (const p of targetPolys) {
    const a = polygonArea2D(p);
    const [pcx, pcy] = polygonCentroid2D(p);
    totalArea += a;
    sumCx += pcx * a;
    sumCy += pcy * a;
    if (a > largestArea) {
      largestArea = a;
      largestPoly = p;
    }
  }
  const cx = totalArea > 1e-6 ? sumCx / totalArea : polygonCentroid2D(largestPoly)[0];
  const cy = totalArea > 1e-6 ? sumCy / totalArea : polygonCentroid2D(largestPoly)[1];

  const mrr = principalMrrFrame(largestPoly);
  const diagA: Coord2D = [
    (mrr.uDir[0] + mrr.vDir[0]) / Math.SQRT2,
    (mrr.uDir[1] + mrr.vDir[1]) / Math.SQRT2,
  ];
  const diagB: Coord2D = [
    (mrr.uDir[0] - mrr.vDir[0]) / Math.SQRT2,
    (mrr.uDir[1] - mrr.vDir[1]) / Math.SQRT2,
  ];

  const candidateDirs: Coord2D[] = [
    mrr.vDir,
    diagA,
    diagB,
    mrr.uDir,
    [1, 0],
    [0, 1],
  ];

  const anvPrepared = project.layers.anvandningsomrade.map((af) => {
    const prim = String(af.properties.primar_beteckning ?? af.properties.beteckning ?? '').trim();
    const form = String(af.properties.anvandningsform ?? '').trim();
    const baseCode = prim.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();
    const isBuildable =
      form === 'Kvartersmark' || BUILDABLE_KVARTERSMARK_CODES.has(baseCode);
    return {
      polys: extractPolygons2D(af.geometry),
      isBuildable,
      isPublic: form === 'Allmän plats' || !isBuildable,
    };
  });

  const envFacadePolys: PcPolygon[] = [];
  const envFeatsForLine =
    project.layers.byggratt_3d.length > 0
      ? project.layers.byggratt_3d
      : build3dEnvelope(project.layers).features;
  for (const ef of envFeatsForLine) {
    if (ef.properties.part_type === 'facade') {
      envFacadePolys.push(...extractPolygons2D(ef.geometry));
    }
  }

  const candidateCenters: Coord2D[] = [[cx, cy]];
  if (envFacadePolys.length > 0) {
    let bestEnvPoly = envFacadePolys[0];
    let bestEnvArea = -1;
    for (const ep of envFacadePolys) {
      const a = polygonArea2D(ep);
      if (a > bestEnvArea) {
        bestEnvArea = a;
        bestEnvPoly = ep;
      }
    }
    candidateCenters.push(polygonCentroid2D(bestEnvPoly));
  }

  let bestScore = -Infinity;
  let bestA: [number, number] = [cx - 50, cy];
  let bestB: [number, number] = [cx + 50, cy];

  for (const [candCx, candCy] of candidateCenters) {
    const isPlanCentroid = Math.hypot(candCx - cx, candCy - cy) < 1.0;
    for (const rawDir of candidateDirs) {
      const norm = Math.hypot(rawDir[0], rawDir[1]);
      if (norm < 1e-9) continue;
      let dx = rawDir[0] / norm;
      let dy = rawDir[1] / norm;
      if (dx < -0.05 || (Math.abs(dx) <= 0.05 && dy > 0)) {
        dx = -dx;
        dy = -dy;
      }

      let minT = Infinity;
      let maxT = -Infinity;
      for (const p of targetPolys) {
        for (const [t0, t1] of sliceIntervalsForPolygon(p, candCx, candCy, dx, dy, -1e5, 1e5)) {
          if (t0 < minT) minT = t0;
          if (t1 > maxT) maxT = t1;
        }
      }
      if (!Number.isFinite(minT) || !Number.isFinite(maxT) || maxT - minT < 2.0) continue;

      let zonesHit = 0;
      let buildableLen = 0;
      let publicHit = 0;
      for (const az of anvPrepared) {
        let hit = false;
        for (const p of az.polys) {
          for (const [s0, s1] of sliceIntervalsForPolygon(p, candCx, candCy, dx, dy, minT, maxT)) {
            hit = true;
            if (az.isBuildable) buildableLen += s1 - s0;
            if (az.isPublic) publicHit = 1;
          }
        }
        if (hit) zonesHit += 1;
      }

      let envHitLen = 0;
      for (const ep of envFacadePolys) {
        for (const [s0, s1] of sliceIntervalsForPolygon(ep, candCx, candCy, dx, dy, minT, maxT)) {
          envHitLen += s1 - s0;
        }
      }

      const span = maxT - minT;
      const score =
        (envHitLen > 2.0 ? 500 : 0) +
        Math.min(envHitLen, 80) * 3.0 +
        zonesHit * 100 +
        (buildableLen > 1 && publicHit ? 120 : 0) +
        (isPlanCentroid ? 40 : 0) +
        Math.min(buildableLen, span * 0.8) +
        Math.min(span, 400) * 0.15;

      if (score > bestScore) {
        bestScore = score;
        const margin = Math.max(10.0, Math.min(24.0, span * 0.15));
        bestA = [
          roundTo(candCx + (minT - margin) * dx, 2),
          roundTo(candCy + (minT - margin) * dy, 2),
        ];
        bestB = [
          roundTo(candCx + (maxT + margin) * dx, 2),
          roundTo(candCy + (maxT + margin) * dy, 2),
        ];
      }
    }
  }

  return {
    id: 'sec_a',
    label: "A–A'",
    a: bestA,
    b: bestB,
    flip: false,
    mode: 'combined',
    verticalScale: 1,
    enabled: true,
  };
}

function collectGrundkartaBuildings(
  grundkarta: SectionGrundkartaInput | undefined,
  overrides: ShadowOverrides,
): ExistingBuildingSpec[] {
  if (!grundkarta) return [];
  const rawFeatures: EngineFeature[] = [...(grundkarta.existingBuildings ?? [])];

  for (const layer of grundkarta.layers ?? []) {
    const kind = `${layer.kind ?? ''} ${layer.role ?? ''} ${layer.tableName ?? ''}`.toLowerCase();
    const looksLikeBuilding =
      kind.includes('byggnad') ||
      kind.includes('building') ||
      kind.includes('existing') ||
      (layer.heightM !== undefined && !kind.includes('hojd') && !kind.includes('kurv'));
    if (!looksLikeBuilding) continue;

    if (Array.isArray(layer.features)) {
      for (const item of layer.features) {
        const f = asEngineFeature(item, layer.heightM);
        if (f) rawFeatures.push(f);
      }
    } else if (layer.geometry) {
      const f = asEngineFeature(
        { geometry: layer.geometry, properties: layer.properties ?? {} },
        layer.heightM,
      );
      if (f) rawFeatures.push(f);
    }
  }

  return extractExistingBuildings(rawFeatures, overrides);
}

/**
 * Computes a complete architectural & legal section profile along `line` across `project`.
 */
export function computeSectionProfile(
  project: PlanProject,
  line: SectionLineDef,
  grundkarta?: SectionGrundkartaInput,
  options: ComputeSectionProfileOptions = {},
): SectionProfile {
  const mode: SectionMode = line.mode ?? 'combined';
  const verticalScale =
    line.verticalScale !== undefined && Number.isFinite(line.verticalScale) && line.verticalScale > 0
      ? line.verticalScale
      : 1;
  const flip = Boolean(line.flip);
  const startCoord: readonly [number, number] = flip ? line.b : line.a;
  const endCoord: readonly [number, number] = flip ? line.a : line.b;
  const [labelA, labelB] = normalizeEndpointLabels(line.label, flip);

  const ax = startCoord[0];
  const ay = startCoord[1];
  const rawDx = endCoord[0] - ax;
  const rawDy = endCoord[1] - ay;
  const rawLen = Math.hypot(rawDx, rawDy);
  const lengthM = rawLen > 1e-3 ? rawLen : 1.0;
  const dx = rawLen > 1e-3 ? rawDx / rawLen : 1.0;
  const dy = rawLen > 1e-3 ? rawDy / rawLen : 0.0;

  const profileId = options.profileId ?? NEUTRAL_PROFILE_ID;
  const defaultGroundZ = options.shadowOverrides?.groundZ ?? options.defaultGroundZ ?? 0.0;
  const stepM = options.sampleStepM ?? Math.max(1.0, Math.min(4.0, lengthM / 60.0));

  // Build 3D legal envelopes (use precomputed byggratt_3d if available, else derive via build3dEnvelope)
  const envFeats: Envelope3DFeature[] =
    project.layers.byggratt_3d.length > 0
      ? (project.layers.byggratt_3d as Envelope3DFeature[])
      : build3dEnvelope(project.layers, { defaultGroundZ }).features;

  const groundSamples = sampleTerrainAlongLine(
    project,
    grundkarta,
    envFeats,
    ax,
    ay,
    dx,
    dy,
    lengthM,
    stepM,
    defaultGroundZ,
  );

  let minGroundZ = Infinity;
  let maxGroundZ = -Infinity;
  for (const gs of groundSamples) {
    if (gs.z < minGroundZ) minGroundZ = gs.z;
    if (gs.z > maxGroundZ) maxGroundZ = gs.z;
  }
  if (!Number.isFinite(minGroundZ)) minGroundZ = defaultGroundZ;
  if (!Number.isFinite(maxGroundZ)) maxGroundZ = defaultGroundZ;

  // Planomrade span along section line
  const planIntervals: Array<readonly [number, number]> = [];
  for (const pf of project.layers.planomrade) {
    for (const poly of extractPolygons2D(pf.geometry)) {
      planIntervals.push(...sliceIntervalsForPolygon(poly, ax, ay, dx, dy, 0, lengthM));
    }
  }
  const mergedPlan = mergeIntervals(planIntervals);
  const planSpan: readonly [number, number] | null =
    mergedPlan.length > 0
      ? [roundTo(mergedPlan[0][0], 2), roundTo(mergedPlan[mergedPlan.length - 1][1], 2)]
      : null;

  // Pre-collect h-provisions and use-zone colors for legal labels
  const hZonePolys: Array<{ polys: PcPolygon[]; props: FeatureProperties }> = [];
  const prickPolys: PcPolygon[] = [];
  for (const ef of project.layers.egenskapsomrade) {
    const polys = extractPolygons2D(ef.geometry);
    if (polys.length === 0) continue;
    const p = ef.properties;
    const sym = String(p.symbol_typ ?? '').trim().toLowerCase();
    const bet = String(p.beteckning ?? '').trim().toLowerCase();
    const kat = String(p.kategori ?? '').trim().toLowerCase();
    const formLow = String(p.formulering ?? '').toLowerCase();
    if (
      sym === 'prickmark' ||
      formLow.includes('får inte uppföras') ||
      formLow.includes('inte förses med byggnad')
    ) {
      prickPolys.push(...polys);
    }
    if (
      bet.startsWith('h') ||
      kat.includes('höjd') ||
      formLow.includes('våning') ||
      formLow.includes('nockhöjd') ||
      formLow.includes('totalhöjd') ||
      formLow.includes('byggnadshöjd')
    ) {
      hZonePolys.push({ polys, props: p });
    }
  }

  const anvZones = project.layers.anvandningsomrade.map((af) => {
    const p = af.properties;
    const prim = String(p.primar_beteckning ?? p.beteckning ?? '').trim();
    const komb = String(p.kombinerad_beteckning ?? prim).trim() || prim;
    const farg = p.farg_namn !== null && p.farg_namn !== undefined ? String(p.farg_namn) : null;
    const form = String(p.anvandningsform ?? '').trim();
    const baseCode = prim.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();
    const spec = resolveFillColor(farg, prim || baseCode, profileId);
    return {
      uuid: String(p.objekt_uuid ?? ''),
      prim,
      komb,
      form,
      baseCode,
      fillHex: spec.hexFill,
      polys: extractPolygons2D(af.geometry),
    };
  });

  const legalSpans: SectionLegalEnvelopeSpan[] = [];
  const buildingCuts: SectionBuildingCut[] = [];

  if (mode === 'legal' || mode === 'combined') {
    const roofBySource = new Map<string, Envelope3DFeature[]>();
    for (const ef of envFeats) {
      if (ef.properties.part_type === 'roof' || ef.properties.part_type === 'gable') {
        const key = String(ef.properties.source_anvandning_uuid ?? '');
        const list = roofBySource.get(key) ?? [];
        list.push(ef);
        roofBySource.set(key, list);
      }
    }

    let spanCounter = 0;
    for (const ef of envFeats) {
      const partType = String(ef.properties.part_type ?? '');
      if (
        partType !== 'facade' &&
        partType !== 'korsmark_accessory' &&
        partType !== 'under_mark'
      ) {
        continue;
      }

      const prim = String(ef.properties.primar_beteckning ?? 'B').trim();
      const srcUuid = String(ef.properties.source_anvandning_uuid ?? '');
      const matchingAnv = anvZones.find((az) => az.uuid === srcUuid) ?? anvZones.find((az) => az.prim === prim);
      const bfsBeteckning = matchingAnv?.komb || prim || 'B';
      const fillHex = matchingAnv?.fillHex ?? resolveFillColor(null, prim || 'B', profileId).hexFill;

      const baseZ = Number(ef.properties.base_z_m ?? 0);
      const topZProp = Number(ef.properties.top_z_m ?? baseZ + 9);
      const hBasis = String(ef.properties.height_basis ?? 'default');
      const roofTypeRaw = String(ef.properties.roof_type ?? 'platt') as RoofType;
      const roofPitchDeg = Number(ef.properties.roof_pitch_deg ?? 0);
      const facadeColorHex = String(ef.properties.facade_color_hex ?? '#E5DFD3');
      const roofColorHex = String(ef.properties.roof_color_hex ?? '#C96E55');

      const matchingRoofs = roofBySource.get(srcUuid) ?? [];

      for (const poly of extractPolygons2D(ef.geometry)) {
        for (const [s0, s1] of sliceIntervalsForPolygon(poly, ax, ay, dx, dy, 0, lengthM)) {
          spanCounter += 1;
          const midS = 0.5 * (s0 + s1);
          const localGroundZ = interpolateGroundZ(groundSamples, midS);

          if (partType === 'under_mark') {
            const depthM = Number(ef.properties.extrusion_m ?? DEFAULT_UNDER_MARK_DEPTH_M);
            const uBase = localGroundZ - depthM;
            legalSpans.push({
              id: `legal_um_${spanCounter}`,
              kind: 'under_mark',
              s0: roundTo(s0, 3),
              s1: roundTo(s1, 3),
              baseZ: roundTo(uBase, 3),
              eavesZ: roundTo(localGroundZ, 3),
              topZ: roundTo(localGroundZ, 3),
              groundZ: roundTo(localGroundZ, 3),
              maxHeightM: roundTo(depthM, 2),
              floorsEst: null,
              roofType: 'platt',
              roofPitchDeg: 0,
              roofProfile: [
                { s: roundTo(s0, 3), z: roundTo(localGroundZ, 3) },
                { s: roundTo(s1, 3), z: roundTo(localGroundZ, 3) },
              ],
              primarBeteckning: prim,
              bfsBeteckning,
              label: `${bfsBeteckning} · Under mark`,
              hText: `-${formatera(depthM, 1)} m under mark`,
              fillHex: '#7A8C99',
              facadeColorHex: '#7A8C99',
              roofColorHex: '#6B7C88',
              heightBasis: 'under_mark',
            });
            continue;
          }

          if (partType === 'korsmark_accessory') {
            const accH = Number(ef.properties.extrusion_m ?? DEFAULT_KORSMARK_HEIGHT_M);
            const accTop = localGroundZ + accH;
            legalSpans.push({
              id: `legal_kors_${spanCounter}`,
              kind: 'korsmark',
              s0: roundTo(s0, 3),
              s1: roundTo(s1, 3),
              baseZ: roundTo(localGroundZ, 3),
              eavesZ: roundTo(accTop, 3),
              topZ: roundTo(accTop, 3),
              groundZ: roundTo(localGroundZ, 3),
              maxHeightM: roundTo(accH, 2),
              floorsEst: 1,
              roofType: 'platt',
              roofPitchDeg: 0,
              roofProfile: [
                { s: roundTo(s0, 3), z: roundTo(accTop, 3) },
                { s: roundTo(s1, 3), z: roundTo(accTop, 3) },
              ],
              primarBeteckning: prim,
              bfsBeteckning,
              label: `${bfsBeteckning} · Korsmark`,
              hText: `Komplement ${formatera(accH, 1)} m`,
              fillHex,
              facadeColorHex,
              roofColorHex,
              heightBasis: hBasis,
            });
            continue;
          }

          // Main legal building envelope: align baseZ to local groundZ if envelope baseZ == defaultGroundZ
          const envGroundZ = Number(ef.properties.ground_z_rh2000 ?? defaultGroundZ);
          const zShift = localGroundZ - envGroundZ;
          const shiftedBaseZ = baseZ + zShift;
          const shiftedEavesZ = topZProp + zShift;

          const rawRoofProfile = sliceRoofProfile(
            matchingRoofs,
            ax,
            ay,
            dx,
            dy,
            s0,
            s1,
            topZProp,
          );
          const roofProfile = rawRoofProfile.map((pt) => ({
            s: pt.s,
            z: roundTo(pt.z + zShift, 3),
          }));
          const peakZ = roofProfile.reduce((m, p) => Math.max(m, p.z), shiftedEavesZ);
          const actualMaxH = Math.max(0.5, peakZ - localGroundZ);

          // Collect matching h-provisions at midpoint
          const midX = ax + midS * dx;
          const midY = ay + midS * dy;
          const matchedHProps: FeatureProperties[] = [];
          for (const hz of hZonePolys) {
            for (const hp of hz.polys) {
              if (sliceIntervalsForPolygon(hp, midX - 0.1, midY - 0.1, 1, 0, -0.2, 0.2).length > 0) {
                matchedHProps.push(hz.props);
                break;
              }
            }
          }
          const floorsEst = Math.max(1, Math.round((shiftedEavesZ - shiftedBaseZ) / DEFAULT_FLOOR_HEIGHT_M));
          const hText = formatHBadge(matchedHProps, actualMaxH, hBasis, floorsEst);

          legalSpans.push({
            id: `legal_env_${spanCounter}`,
            kind: 'byggratt',
            s0: roundTo(s0, 3),
            s1: roundTo(s1, 3),
            baseZ: roundTo(shiftedBaseZ, 3),
            eavesZ: roundTo(shiftedEavesZ, 3),
            topZ: roundTo(peakZ, 3),
            groundZ: roundTo(localGroundZ, 3),
            maxHeightM: roundTo(actualMaxH, 2),
            floorsEst,
            roofType: roofTypeRaw,
            roofPitchDeg,
            roofProfile,
            primarBeteckning: prim,
            bfsBeteckning,
            label: `${bfsBeteckning} · ${hText}`,
            hText,
            fillHex,
            facadeColorHex,
            roofColorHex,
            heightBasis: hBasis,
          });
        }
      }
    }

    // Prickmark (0 m buildable) spans
    const prickIvs: Array<readonly [number, number]> = [];
    for (const pp of prickPolys) {
      prickIvs.push(...sliceIntervalsForPolygon(pp, ax, ay, dx, dy, 0, lengthM));
    }
    let prickCounter = 0;
    for (const [s0, s1] of mergeIntervals(prickIvs)) {
      prickCounter += 1;
      const gz = interpolateGroundZ(groundSamples, 0.5 * (s0 + s1));
      legalSpans.push({
        id: `legal_prick_${prickCounter}`,
        kind: 'prickmark',
        s0: roundTo(s0, 3),
        s1: roundTo(s1, 3),
        baseZ: roundTo(gz, 3),
        eavesZ: roundTo(gz, 3),
        topZ: roundTo(gz, 3),
        groundZ: roundTo(gz, 3),
        maxHeightM: 0,
        floorsEst: 0,
        roofType: 'none',
        roofPitchDeg: 0,
        roofProfile: [
          { s: roundTo(s0, 3), z: roundTo(gz, 3) },
          { s: roundTo(s1, 3), z: roundTo(gz, 3) },
        ],
        primarBeteckning: '',
        bfsBeteckning: 'Prickmark',
        label: 'Prickmark (0 m)',
        hText: '0 m (byggnad får ej uppföras)',
        fillHex: '#FFFFFF',
        facadeColorHex: '#FFFFFF',
        roofColorHex: '#FFFFFF',
        heightBasis: 'prickmark',
      });
    }

    // Allman plats & Vattenomrade spans
    let pubCounter = 0;
    for (const az of anvZones) {
      const isWater = az.form === 'Vattenområde' || az.baseCode === 'W';
      const isPublic = az.form === 'Allmän plats' || (!BUILDABLE_KVARTERSMARK_CODES.has(az.baseCode) && !isWater);
      if (!isWater && !isPublic) continue;

      for (const poly of az.polys) {
        for (const [s0, s1] of sliceIntervalsForPolygon(poly, ax, ay, dx, dy, 0, lengthM)) {
          pubCounter += 1;
          const gz = interpolateGroundZ(groundSamples, 0.5 * (s0 + s1));
          legalSpans.push({
            id: `legal_pub_${pubCounter}`,
            kind: isWater ? 'vatten' : 'allman_plats',
            s0: roundTo(s0, 3),
            s1: roundTo(s1, 3),
            baseZ: roundTo(gz, 3),
            eavesZ: roundTo(gz, 3),
            topZ: roundTo(gz, 3),
            groundZ: roundTo(gz, 3),
            maxHeightM: 0,
            floorsEst: null,
            roofType: 'none',
            roofPitchDeg: 0,
            roofProfile: [
              { s: roundTo(s0, 3), z: roundTo(gz, 3) },
              { s: roundTo(s1, 3), z: roundTo(gz, 3) },
            ],
            primarBeteckning: az.prim,
            bfsBeteckning: az.komb || az.prim,
            label: az.komb || az.prim,
            hText: isWater ? 'Vattenområde' : 'Allmän plats',
            fillHex: az.fillHex,
            facadeColorHex: az.fillHex,
            roofColorHex: az.fillHex,
            heightBasis: isWater ? 'vatten' : 'allman_plats',
          });
        }
      }
    }
  }

  if (mode === 'illustrative' || mode === 'combined') {
    // 1. Existing buildings from grundkarta
    const existingSpecs = collectGrundkartaBuildings(grundkarta, options.shadowOverrides ?? {});
    let exCounter = 0;
    for (const bldg of existingSpecs) {
      if (bldg.demolished) continue;
      for (const poly of bldg.polygons) {
        for (const [s0, s1] of sliceIntervalsForPolygon(poly, ax, ay, dx, dy, 0, lengthM)) {
          exCounter += 1;
          const gz = interpolateGroundZ(groundSamples, 0.5 * (s0 + s1));
          const topZ = gz + bldg.heightM;
          buildingCuts.push({
            id: `cut_ex_${exCounter}`,
            kind: 'existing_building',
            s0: roundTo(s0, 3),
            s1: roundTo(s1, 3),
            baseZ: roundTo(gz, 3),
            eavesZ: roundTo(topZ, 3),
            topZ: roundTo(topZ, 3),
            heightM: roundTo(bldg.heightM, 2),
            roofType: 'platt',
            roofProfile: [
              { s: roundTo(s0, 3), z: roundTo(topZ, 3) },
              { s: roundTo(s1, 3), z: roundTo(topZ, 3) },
            ],
            label: bldg.isDefaultHeight
              ? `Bef. byggnad (~${formatera(bldg.heightM, 0)} m)`
              : `Bef. byggnad (${formatera(bldg.heightM, 1)} m)`,
            fillHex: '#DDD9D0',
            strokeHex: '#6E7378',
            isExisting: true,
          });
        }
      }
    }

    // 2. Illustrative volumes & site elements (from project.layers.illustration_* or synthesized)
    const hasManualIll =
      project.layers.illustration_yta.length > 0 ||
      project.layers.illustration_punkt.length > 0;
    const illData = hasManualIll
      ? {
          illustration_yta: project.layers.illustration_yta,
          illustration_punkt: project.layers.illustration_punkt,
        }
      : generateIllustrationsplan(
          {
            planomrade: project.layers.planomrade,
            anvandningsomrade: project.layers.anvandningsomrade,
            egenskapsomrade: project.layers.egenskapsomrade,
            egenskapslinje: project.layers.egenskapslinje,
            egenskapspunkt: project.layers.egenskapspunkt,
            byggratt_3d: envFeats,
          },
          { force: true },
        );

    const facadeEnvs = envFeats.filter((f) => {
      const pt = String(f.properties.part_type ?? '');
      return pt === 'facade' || pt === 'korsmark_accessory';
    });
    const roofBySourceIll = new Map<string, Envelope3DFeature[]>();
    for (const ef of envFeats) {
      if (ef.properties.part_type === 'roof') {
        const key = String(ef.properties.source_anvandning_uuid ?? '');
        const list = roofBySourceIll.get(key) ?? [];
        list.push(ef);
        roofBySourceIll.set(key, list);
      }
    }

    let illCutCounter = 0;
    const roadMidpoints: number[] = [];
    const parkMidpoints: number[] = [];

    for (const iy of illData.illustration_yta) {
      const typ = String(iy.properties.typ ?? '').toLowerCase();
      const label = String(iy.properties.label ?? '').trim();
      const fillHex = String(iy.properties.farg_hex ?? '#D8D3C8');
      for (const poly of extractPolygons2D(iy.geometry)) {
        for (const [s0, s1] of sliceIntervalsForPolygon(poly, ax, ay, dx, dy, 0, lengthM)) {
          illCutCounter += 1;
          const midS = 0.5 * (s0 + s1);
          const gz = interpolateGroundZ(groundSamples, midS);

          if (typ.includes('byggnad') || typ === 'komplement' || typ === 'accessory') {
            const isAcc = typ.includes('komplement') || typ === 'accessory';
            let matchedEnv: Envelope3DFeature | undefined;
            const midX = ax + midS * dx;
            const midY = ay + midS * dy;
            for (const fe of facadeEnvs) {
              for (const fp of extractPolygons2D(fe.geometry)) {
                if (sliceIntervalsForPolygon(fp, midX - 0.1, midY - 0.1, 1, 0, -0.2, 0.2).length > 0) {
                  matchedEnv = fe;
                  break;
                }
              }
              if (matchedEnv) break;
            }
            const hM = matchedEnv
              ? Number(matchedEnv.properties.max_height_m ?? (isAcc ? DEFAULT_KORSMARK_HEIGHT_M : 9.0))
              : isAcc
                ? DEFAULT_KORSMARK_HEIGHT_M
                : DEFAULT_EXISTING_BUILDING_HEIGHT_M;
            const eavesZ = matchedEnv
              ? gz + Number(matchedEnv.properties.extrusion_m ?? hM)
              : gz + hM;
            const roofType = (matchedEnv?.properties.roof_type ?? 'platt') as RoofType;
            const srcUuid = String(matchedEnv?.properties.source_anvandning_uuid ?? '');
            const envGroundZ = Number(matchedEnv?.properties.ground_z_rh2000 ?? defaultGroundZ);
            const zShift = gz - envGroundZ;
            const rawRoof = matchedEnv
              ? sliceRoofProfile(
                  roofBySourceIll.get(srcUuid) ?? [],
                  ax,
                  ay,
                  dx,
                  dy,
                  s0,
                  s1,
                  Number(matchedEnv.properties.top_z_m ?? eavesZ - zShift),
                ).map((pt) => ({ s: pt.s, z: roundTo(pt.z + zShift, 3) }))
              : [
                  { s: roundTo(s0, 3), z: roundTo(gz + hM, 3) },
                  { s: roundTo(s1, 3), z: roundTo(gz + hM, 3) },
                ];
            const topZ = rawRoof.reduce((m, p) => Math.max(m, p.z), eavesZ);

            buildingCuts.push({
              id: `cut_ill_bldg_${illCutCounter}`,
              kind: isAcc ? 'illustrative_accessory' : 'illustrative_building',
              s0: roundTo(s0, 3),
              s1: roundTo(s1, 3),
              baseZ: roundTo(gz, 3),
              eavesZ: roundTo(eavesZ, 3),
              topZ: roundTo(topZ, 3),
              heightM: roundTo(topZ - gz, 2),
              roofType,
              roofProfile: rawRoof,
              label: label || (isAcc ? 'Komplement' : 'Föreslagen volym'),
              fillHex: isAcc ? '#E5E0D6' : '#F3EDE2',
              strokeHex: '#1E2429',
              isExisting: false,
            });
          } else if (typ === 'gata' || typ === 'vagbana' || typ === 'trottoar' || typ === 'torg') {
            const isSidewalk = typ === 'trottoar' || typ === 'torg';
            if (!isSidewalk && s1 - s0 >= 3.0) roadMidpoints.push(midS);
            if (isSidewalk && s1 - s0 >= 1.5) parkMidpoints.push(midS);
            buildingCuts.push({
              id: `cut_ill_road_${illCutCounter}`,
              kind: isSidewalk ? 'sidewalk' : 'road',
              s0: roundTo(s0, 3),
              s1: roundTo(s1, 3),
              baseZ: roundTo(gz - 0.25, 3),
              eavesZ: roundTo(gz, 3),
              topZ: roundTo(gz, 3),
              heightM: 0.25,
              roofType: 'none',
              roofProfile: [
                { s: roundTo(s0, 3), z: roundTo(gz, 3) },
                { s: roundTo(s1, 3), z: roundTo(gz, 3) },
              ],
              label: label || (isSidewalk ? 'Trottoar / torg' : 'Körbana'),
              fillHex: isSidewalk ? '#D8D4CB' : '#737980',
              strokeHex: '#4B5563',
              isExisting: false,
            });
          } else if (typ === 'park' || typ === 'gard' || typ === 'natur') {
            if (s1 - s0 >= 3.0) parkMidpoints.push(midS);
            buildingCuts.push({
              id: `cut_ill_park_${illCutCounter}`,
              kind: 'park',
              s0: roundTo(s0, 3),
              s1: roundTo(s1, 3),
              baseZ: roundTo(gz - 0.2, 3),
              eavesZ: roundTo(gz, 3),
              topZ: roundTo(gz, 3),
              heightM: 0.2,
              roofType: 'none',
              roofProfile: [
                { s: roundTo(s0, 3), z: roundTo(gz, 3) },
                { s: roundTo(s1, 3), z: roundTo(gz, 3) },
              ],
              label: label || 'Grönyta / park',
              fillHex: fillHex || '#B7CFA3',
              strokeHex: '#5A7A49',
              isExisting: false,
            });
          } else if (typ === 'vatten') {
            buildingCuts.push({
              id: `cut_ill_water_${illCutCounter}`,
              kind: 'water',
              s0: roundTo(s0, 3),
              s1: roundTo(s1, 3),
              baseZ: roundTo(gz - 0.8, 3),
              eavesZ: roundTo(gz, 3),
              topZ: roundTo(gz, 3),
              heightM: 0.8,
              roofType: 'none',
              roofProfile: [
                { s: roundTo(s0, 3), z: roundTo(gz, 3) },
                { s: roundTo(s1, 3), z: roundTo(gz, 3) },
              ],
              label: label || 'Vatten',
              fillHex: '#9AC4DC',
              strokeHex: '#5084A3',
              isExisting: false,
            });
          }
        }
      }
    }

    // Fallback: if no illustrative building cuts came from illustration_yta, project facadeEnvs directly
    const hasProposedCut = buildingCuts.some((c) => c.kind === 'illustrative_building');
    if (!hasProposedCut) {
      for (const fe of facadeEnvs) {
        const isAcc = fe.properties.part_type === 'korsmark_accessory';
        const srcUuid = String(fe.properties.source_anvandning_uuid ?? '');
        const roofs = roofBySourceIll.get(srcUuid) ?? [];
        const envGroundZ = Number(fe.properties.ground_z_rh2000 ?? defaultGroundZ);
        for (const poly of extractPolygons2D(fe.geometry)) {
          for (const [s0, s1] of sliceIntervalsForPolygon(poly, ax, ay, dx, dy, 0, lengthM)) {
            illCutCounter += 1;
            const gz = interpolateGroundZ(groundSamples, 0.5 * (s0 + s1));
            const zShift = gz - envGroundZ;
            const eavesZ = Number(fe.properties.top_z_m ?? gz + 9) + zShift;
            const roofProfile = sliceRoofProfile(
              roofs,
              ax,
              ay,
              dx,
              dy,
              s0,
              s1,
              Number(fe.properties.top_z_m ?? 9),
            ).map((pt) => ({ s: pt.s, z: roundTo(pt.z + zShift, 3) }));
            const topZ = roofProfile.reduce((m, p) => Math.max(m, p.z), eavesZ);
            buildingCuts.push({
              id: `cut_env_bldg_${illCutCounter}`,
              kind: isAcc ? 'illustrative_accessory' : 'illustrative_building',
              s0: roundTo(s0, 3),
              s1: roundTo(s1, 3),
              baseZ: roundTo(gz, 3),
              eavesZ: roundTo(eavesZ, 3),
              topZ: roundTo(topZ, 3),
              heightM: roundTo(topZ - gz, 2),
              roofType: (fe.properties.roof_type ?? 'platt') as RoofType,
              roofProfile,
              label: isAcc ? 'Komplement' : String(fe.properties.primar_beteckning ?? 'Byggnad'),
              fillHex: isAcc ? '#E5E0D6' : '#F3EDE2',
              strokeHex: '#1E2429',
              isExisting: false,
            });
          }
        }
      }
    }

    // 3. Trees within corridor of section line
    const nx = -dy;
    const ny = dx;
    let treeCounter = 0;
    for (const ip of illData.illustration_punkt) {
      const typ = String(ip.properties.typ ?? '').toLowerCase();
      if (!typ.includes('trad') && !typ.includes('tree')) continue;
      const radiusM = Math.max(2.0, Math.min(5.0, Number(ip.properties.radius_m ?? 2.8)));
      for (const [px, py] of extractPoints2D(ip.geometry)) {
        const s = (px - ax) * dx + (py - ay) * dy;
        const perp = Math.abs((px - ax) * nx + (py - ay) * ny);
        if (s >= 0 && s <= lengthM && perp <= Math.max(4.0, radiusM * 1.4)) {
          treeCounter += 1;
          const gz = interpolateGroundZ(groundSamples, s);
          const treeH = Math.max(5.5, radiusM * 2.5);
          buildingCuts.push({
            id: `cut_tree_${treeCounter}`,
            kind: 'tree',
            s0: roundTo(Math.max(0, s - radiusM), 3),
            s1: roundTo(Math.min(lengthM, s + radiusM), 3),
            baseZ: roundTo(gz, 3),
            eavesZ: roundTo(gz + treeH * 0.35, 3),
            topZ: roundTo(gz + treeH, 3),
            heightM: roundTo(treeH, 2),
            roofType: 'none',
            roofProfile: [{ s: roundTo(s, 3), z: roundTo(gz + treeH, 3) }],
            label: 'Träd',
            fillHex: '#83A86B',
            strokeHex: '#455E37',
            isExisting: false,
          });
        }
      }
    }

    // 4. Subtle architectural human scale figures (1.75 m) on sidewalks / parks / streets
    const figPositions = [...parkMidpoints.slice(0, 2), ...roadMidpoints.slice(0, 1)];
    if (figPositions.length === 0 && lengthM >= 15) {
      figPositions.push(roundTo(lengthM * 0.12, 2));
    }
    figPositions.forEach((fsPos, idx) => {
      const gz = interpolateGroundZ(groundSamples, fsPos);
      buildingCuts.push({
        id: `cut_ped_${idx + 1}`,
        kind: 'pedestrian',
        s0: roundTo(Math.max(0, fsPos - 0.3), 3),
        s1: roundTo(Math.min(lengthM, fsPos + 0.3), 3),
        baseZ: roundTo(gz, 3),
        eavesZ: roundTo(gz + 1.75, 3),
        topZ: roundTo(gz + 1.75, 3),
        heightM: 1.75,
        roofType: 'none',
        roofProfile: [{ s: roundTo(fsPos, 3), z: roundTo(gz + 1.75, 3) }],
        label: 'Skalfigur',
        fillHex: '#2C343A',
        strokeHex: '#2C343A',
        isExisting: false,
      });
    });
  }

  let minZ = minGroundZ;
  let maxZ = maxGroundZ;
  for (const ls of legalSpans) {
    if (ls.baseZ < minZ) minZ = ls.baseZ;
    if (ls.topZ > maxZ) maxZ = ls.topZ;
  }
  for (const bc of buildingCuts) {
    if (bc.baseZ < minZ) minZ = bc.baseZ;
    if (bc.topZ > maxZ) maxZ = bc.topZ;
  }
  if (maxZ <= minZ + 1.0) {
    maxZ = minZ + 10.0;
  }

  return {
    line: { ...line, mode, verticalScale },
    mode,
    lengthM: roundTo(lengthM, 2),
    verticalScale,
    crs: project.crs || project.metadata?.crs_plan || 'EPSG:3011',
    hojdSystem: project.metadata?.crs_hojd || 'RH 2000',
    labelA,
    labelB,
    startCoord,
    endCoord,
    groundSamples,
    minGroundZ: roundTo(minGroundZ, 3),
    maxGroundZ: roundTo(maxGroundZ, 3),
    minZ: roundTo(minZ, 3),
    maxZ: roundTo(maxZ, 3),
    legalSpans,
    buildingCuts,
    planSpan,
  };
}
