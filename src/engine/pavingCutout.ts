/**
 * Pure TypeScript 2D paving/road cardboard cutout (`CUT`) and curb/detail milling
 * (`MILL_KANTSTEN`, `MILL_DETALJ`) engine in exact millimeters (zero DOM imports, zero `any`).
 */

import type { Pair as PcPair, Polygon as PcPolygon, Ring as PcRing } from 'polygon-clipping';
import {
  differencePolygons,
  extractPolygons2D,
  pointInPolygon2D,
  polygonArea2D,
  representativePoint2D,
  unionPolygons,
} from './envelope3d';
import {
  clipPolygonToModelFrame,
  clipPolylineToModelFrame,
  localMToSheetMm,
  type ModelFrame,
  type PhysicalModelBuildingMesh,
  type PhysicalModelConfig,
} from './physicalModel';
import { sanitizePolygon2D } from './shadows';
import { nodeSegments, polygonizeGraph, type PlanarSegment } from './topology';
import type {
  Coord2D,
  EngineFeature,
  EngineGeometry,
  LineString2D,
  PlanLayersMap,
  Polygon2D,
} from './types';

export type CardboardLayerCategory = 'cut_road' | 'mill_curb' | 'mill_detail' | 'ignore';

export interface CardboardSourceLayerInfo {
  readonly layerName: string;
  readonly defaultCategory: CardboardLayerCategory;
  readonly featureCount: number;
  readonly hasPolygons: boolean;
  readonly hasLines: boolean;
}

export interface PavingCardboardCutout {
  readonly frameWidthMm: number;
  readonly frameHeightMm: number;
  readonly cutPolygonsMm: readonly Polygon2D[];
  readonly curbLinesMm: readonly LineString2D[];
  readonly detailLinesMm: readonly LineString2D[];
  readonly framePolygonMm: Polygon2D;
  readonly sourceLayers: readonly CardboardSourceLayerInfo[];
}

export type GkFeatureCollectionInput =
  | readonly EngineFeature[]
  | Readonly<Record<string, readonly EngineFeature[]>>;

function flattenGkFeatures(input: GkFeatureCollectionInput): EngineFeature[] {
  if (Array.isArray(input)) {
    return [...input];
  }
  const out: EngineFeature[] = [];
  for (const list of Object.values(input)) {
    if (Array.isArray(list)) {
      for (const f of list) out.push(f);
    }
  }
  return out;
}

function normalizeLayerName(name: string): string {
  return name.trim().toLowerCase().replace(/[åä]/g, 'a').replace(/ö/g, 'o');
}

function getFeatureLayerName(feat: EngineFeature): string {
  const raw = feat.properties.dxf_layer ?? feat.properties.layer ?? '';
  return String(raw).trim();
}

export function classifyCardboardSourceLayer(layerName: string): CardboardLayerCategory {
  const norm = normalizeLayerName(layerName);
  if (!norm || norm === '0') return 'ignore';

  if (
    /kantsten|kantstod|curb|kerb|stodmur|kantlinje/.test(norm)
  ) {
    return 'mill_curb';
  }

  if (
    /hojdkurva|indexkurva|stodkurva|hjalpkurva|contour|\bkurva\b|byggnad|bostadsbyggnad|utbyggnad|hus|fasad|tak|etikett|rubrik|koordinat|ritram|\bram\b/.test(
      norm,
    ) ||
    /\s-\s*(glh|th)[a-z0-9]*$/.test(norm)
  ) {
    return 'ignore';
  }

  if (
    /vagutbredning|vagavgransning|vagkant|korbana|\bgata\b|\btorg\b|gangbana|cykelbana|gangvag|cykelvag|trottoar|refug|parkering|infart|hardgjord|asfalt|belaggning|plattor|paving|road|street|sidewalk/.test(
      norm,
    ) &&
    !/gatunamn|vagmitt|vaghinder|vagtrumma/.test(norm)
  ) {
    return 'cut_road';
  }

  if (
    /vagmitt|gangstrak|cykelstrak|overgangsstalle|markering|trappa|\bmur\b|staket|plank|trad|park|gronyta|lekplats|fastighet|granslinje|kvarter|detalj|sten/.test(
      norm,
    )
  ) {
    return 'mill_detail';
  }

  return 'ignore';
}

function geomHasPolygons(geom: EngineGeometry | null | undefined): boolean {
  if (!geom) return false;
  if (geom.type === 'Polygon' || geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    return true;
  }
  if (geom.type === 'GeometryCollection') {
    return geom.geometries.some((g) => geomHasPolygons(g));
  }
  return false;
}

function geomHasLines(geom: EngineGeometry | null | undefined): boolean {
  if (!geom) return false;
  if (geom.type === 'LineString' || geom.type === 'MultiLineString') return true;
  if (geom.type === 'GeometryCollection') {
    return geom.geometries.some((g) => geomHasLines(g));
  }
  return false;
}

export function collectCardboardSourceLayers(
  gkFeatures: GkFeatureCollectionInput,
): CardboardSourceLayerInfo[] {
  const flat = flattenGkFeatures(gkFeatures);
  const byLayer = new Map<
    string,
    { count: number; hasPolygons: boolean; hasLines: boolean }
  >();

  for (const feat of flat) {
    const name = getFeatureLayerName(feat);
    if (!name) continue;
    const entry = byLayer.get(name) ?? { count: 0, hasPolygons: false, hasLines: false };
    entry.count += 1;
    if (geomHasPolygons(feat.geometry)) entry.hasPolygons = true;
    if (geomHasLines(feat.geometry)) entry.hasLines = true;
    byLayer.set(name, entry);
  }

  const order: Record<CardboardLayerCategory, number> = {
    cut_road: 0,
    mill_curb: 1,
    mill_detail: 2,
    ignore: 3,
  };

  const result: CardboardSourceLayerInfo[] = [];
  for (const [layerName, info] of byLayer.entries()) {
    result.push({
      layerName,
      defaultCategory: classifyCardboardSourceLayer(layerName),
      featureCount: info.count,
      hasPolygons: info.hasPolygons,
      hasLines: info.hasLines,
    });
  }

  result.sort((a, b) => {
    const d = order[a.defaultCategory] - order[b.defaultCategory];
    return d !== 0 ? d : a.layerName.localeCompare(b.layerName, 'sv');
  });
  return result;
}

function extractLinesFromGeometry(geom: EngineGeometry | null | undefined): Coord2D[][] {
  if (!geom) return [];
  if (geom.type === 'LineString') {
    return [geom.coordinates.map(([x, y]): Coord2D => [x, y])];
  }
  if (geom.type === 'MultiLineString') {
    return geom.coordinates.map((l) => l.map(([x, y]): Coord2D => [x, y]));
  }
  if (geom.type === 'Polygon') {
    return geom.coordinates.map((r) => r.map(([x, y]): Coord2D => [x, y]));
  }
  if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    return geom.coordinates.flatMap((p) => p.map((r) => r.map(([x, y]): Coord2D => [x, y])));
  }
  if (geom.type === 'GeometryCollection') {
    return geom.geometries.flatMap((sub) => extractLinesFromGeometry(sub));
  }
  return [];
}

function isPlanPavingUse(feat: EngineFeature): boolean {
  const primar = String(
    feat.properties.primar_beteckning ?? feat.properties.beteckning ?? '',
  ).trim();
  const base = primar.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#_-]+/g, '').toUpperCase();
  if (base === 'GATA' || base === 'TORG' || base === 'GC') return true;
  const form = String(feat.properties.formulering ?? '').toLowerCase();
  const anv = String(feat.properties.anvandningsform ?? '').toLowerCase();
  if (anv === 'allmän plats' && /\b(gata|torg|gång|cykel)\b/.test(form)) return true;
  return false;
}

function isIllustrationPaving(feat: EngineFeature): boolean {
  const sym = normalizeLayerName(
    String(
      feat.properties.symbol_typ ??
        feat.properties.typ ??
        feat.properties.kategori ??
        feat.properties.beteckning ??
        '',
    ),
  );
  return /gata|torg|trottoar|gangvag|cykelvag|hardgjord|parkering|entre/.test(sym);
}

function isPropertyBoundaryFeature(feat: EngineFeature): boolean {
  const norm = normalizeLayerName(getFeatureLayerName(feat));
  if (/fastighetsgrans|fastighet|tomtgrans|registerenhet|enhetsomrade|granslinje/.test(norm)) {
    return true;
  }
  const fast = feat.properties.fastighet;
  return fast !== undefined && fast !== null && String(fast).trim() !== '';
}

function isCenterlineLayer(layerName: string): boolean {
  const norm = normalizeLayerName(layerName);
  return /vagmitt|gangstrak|cykelstrak/.test(norm);
}

function roadHalfWidthForLayer(layerName: string): number {
  const norm = normalizeLayerName(layerName);
  if (/gang|cykel|\bgc\b|trottoar|stig/.test(norm)) return 1.5;
  if (/huvudgata|led/.test(norm)) return 4.5;
  return 3.25;
}

function bufferOpenLineLocal(line: readonly Coord2D[], halfWidthM: number): PcPolygon[] {
  if (line.length < 2 || halfWidthM <= 0.05) return [];
  const pieces: PcPolygon[] = [];
  const capSteps = 8;

  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len <= 1e-6) continue;
    const nx = (-dy / len) * halfWidthM;
    const ny = (dx / len) * halfWidthM;
    const rect: PcRing = [
      [a[0] - nx, a[1] - ny],
      [b[0] - nx, b[1] - ny],
      [b[0] + nx, b[1] + ny],
      [a[0] + nx, a[1] + ny],
      [a[0] - nx, a[1] - ny],
    ];
    const cleanRect = sanitizePolygon2D([rect]);
    if (cleanRect) pieces.push(cleanRect);

    // Round joint cap at vertex a (and b on last segment)
    const capVerts = i === line.length - 2 ? [a, b] : [a];
    for (const v of capVerts) {
      const disk: PcPair[] = [];
      for (let s = 0; s < capSteps; s++) {
        const ang = (2 * Math.PI * s) / capSteps;
        disk.push([v[0] + halfWidthM * Math.cos(ang), v[1] + halfWidthM * Math.sin(ang)]);
      }
      disk.push([disk[0][0], disk[0][1]]);
      const cleanDisk = sanitizePolygon2D([disk]);
      if (cleanDisk) pieces.push(cleanDisk);
    }
  }
  if (pieces.length === 0) return [];
  try {
    return unionPolygons(pieces);
  } catch {
    return pieces;
  }
}

function ringPerimeter(ring: readonly Coord2D[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += Math.hypot(ring[i + 1][0] - ring[i][0], ring[i + 1][1] - ring[i][1]);
  }
  return sum;
}

function pointToLineDistSq(px: number, py: number, line: readonly Coord2D[]): number {
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const ax = line[i][0];
    const ay = line[i][1];
    const bx = line[i + 1][0];
    const by = line[i + 1][1];
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
    const qx = ax + t * dx;
    const qy = ay + t * dy;
    const dSq = (px - qx) * (px - qx) + (py - qy) * (py - qy);
    if (dSq < best) best = dSq;
  }
  return best;
}

function polygonizeOpenRoadEdgesLocal(
  roadEdgeLinesLocal: readonly Coord2D[][],
  centerlinesLocal: readonly Coord2D[][],
  buildingPointsLocal: readonly Coord2D[],
  frame: ModelFrame,
): { readonly polygons: PcPolygon[]; readonly usedLineIndices: Set<number> } {
  if (roadEdgeLinesLocal.length === 0) {
    return { polygons: [], usedLineIndices: new Set() };
  }

  const [minX, minY, maxX, maxY] = frame.localBoundsM;
  const frameArea = frame.widthM * frame.heightM;
  const segs: PlanarSegment[] = [];

  for (let li = 0; li < roadEdgeLinesLocal.length; li++) {
    const line = roadEdgeLinesLocal[li];
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i];
      const b = line[i + 1];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= 1e-4) continue;
      segs.push({
        ax: a[0],
        ay: a[1],
        bx: b[0],
        by: b[1],
        sources: [li],
        closure: false,
      });
    }
  }
  if (segs.length === 0) return { polygons: [], usedLineIndices: new Set() };

  // Add frame boundary closure segments so road corridors crossing the frame close cleanly
  const frameCorners: Coord2D[] = [
    [minX, minY],
    [maxX, minY],
    [maxX, maxY],
    [minX, maxY],
  ];
  for (let i = 0; i < 4; i++) {
    const a = frameCorners[i];
    const b = frameCorners[(i + 1) % 4];
    segs.push({
      ax: a[0],
      ay: a[1],
      bx: b[0],
      by: b[1],
      sources: [],
      closure: true,
    });
  }

  const graph = nodeSegments(segs, 0.2);
  const faces = polygonizeGraph(graph);
  const polygons: PcPolygon[] = [];
  const usedLineIndices = new Set<number>();

  for (const face of faces) {
    if (face.outer.nodes.length < 3) continue;
    const outerRing: Coord2D[] = face.outer.nodes.map((n) => [graph.xs[n], graph.ys[n]]);
    outerRing.push([outerRing[0][0], outerRing[0][1]]);

    const holeRings: Coord2D[][] = face.holes.map((h) => {
      const hr: Coord2D[] = h.nodes.map((n) => [graph.xs[n], graph.ys[n]]);
      hr.push([hr[0][0], hr[0][1]]);
      return hr;
    });

    const pc = sanitizePolygon2D([outerRing, ...holeRings]);
    if (!pc) continue;
    const area = polygonArea2D(pc);
    if (area < 4.0 || area > frameArea * 0.6) continue;

    // Check if face touches frame boundary (closure edges) vs pure interior road loop
    let touchesFrameEdge = false;
    const faceSources = new Set<number>();
    for (const edgeIdx of face.outer.edges) {
      const e = graph.edges[edgeIdx];
      if (!e) continue;
      if (e.closure) touchesFrameEdge = true;
      for (const s of e.sources) faceSources.add(s);
    }
    if (faceSources.size === 0) continue;

    // Exclude faces containing building centroids
    const containsBuilding = buildingPointsLocal.some((bp) => pointInPolygon2D(bp[0], bp[1], pc));
    if (containsBuilding) continue;

    // If face uses frame boundary edges, require either a road centerline inside OR corridor aspect ratio
    if (touchesFrameEdge) {
      const hasCenterlineInside = centerlinesLocal.some((cl) =>
        cl.some((pt) => pointInPolygon2D(pt[0], pt[1], pc)),
      );
      const perim = ringPerimeter(outerRing);
      const approxHalfWidth = perim > 1e-3 ? (2 * area) / perim : Infinity;
      const isCorridorShape = approxHalfWidth <= 14.0 && area < frameArea * 0.4;
      if (!hasCenterlineInside && !isCorridorShape) continue;
    }

    polygons.push(pc);
    for (const s of faceSources) usedLineIndices.add(s);
  }

  return { polygons, usedLineIndices };
}

function pcToPolygon2DMm(poly: PcPolygon, frame: ModelFrame): Polygon2D {
  return poly.map((ring) => ring.map(([x, y]): Coord2D => localMToSheetMm(x, y, frame)));
}

export function buildPavingCardboardCutout(
  planLayers: Pick<PlanLayersMap, 'planomrade' | 'anvandningsomrade' | 'illustration_yta'> &
    Partial<PlanLayersMap>,
  gkFeatures: GkFeatureCollectionInput,
  buildings: readonly PhysicalModelBuildingMesh[],
  frame: ModelFrame,
  cfg: PhysicalModelConfig,
): PavingCardboardCutout {
  const flatGk = flattenGkFeatures(gkFeatures);
  const sourceLayers = collectCardboardSourceLayers(flatGk);
  const roadPolysLocal: PcPolygon[] = [];

  // 1. Plan paving surfaces (GATA / TORG / GC + illustration paving)
  for (const af of planLayers.anvandningsomrade ?? []) {
    if (!isPlanPavingUse(af)) continue;
    for (const worldPoly of extractPolygons2D(af.geometry)) {
      for (const clipped of clipPolygonToModelFrame(worldPoly, frame, 'world')) {
        const clean = sanitizePolygon2D(clipped);
        if (clean) roadPolysLocal.push(clean);
      }
    }
  }
  for (const iy of planLayers.illustration_yta ?? []) {
    if (!isIllustrationPaving(iy)) continue;
    for (const worldPoly of extractPolygons2D(iy.geometry)) {
      for (const clipped of clipPolygonToModelFrame(worldPoly, frame, 'world')) {
        const clean = sanitizePolygon2D(clipped);
        if (clean) roadPolysLocal.push(clean);
      }
    }
  }

  // 2. Collect Grundkarta polygons, road-edge lines, centerlines, curb lines, detail lines
  const roadEdgeLinesLocal: Array<{ pts: Coord2D[]; layer: string }> = [];
  const centerlinesLocal: Array<{ pts: Coord2D[]; layer: string }> = [];
  const curbLinesMm: LineString2D[] = [];
  const detailLinesMm: LineString2D[] = [];
  const addedDetailKeys = new Set<string>();

  const pushClippedLinesTo = (
    worldLines: readonly (readonly Coord2D[])[],
    targetMm: LineString2D[],
    dedupSet?: Set<string>,
  ): void => {
    for (const wl of worldLines) {
      for (const clippedLocal of clipPolylineToModelFrame(wl, frame, 'world')) {
        const mmLine = clippedLocal.map(([x, y]): Coord2D => localMToSheetMm(x, y, frame));
        if (mmLine.length < 2) continue;
        if (dedupSet) {
          const a = mmLine[0];
          const b = mmLine[mmLine.length - 1];
          const key = `${a[0].toFixed(2)},${a[1].toFixed(2)}-${b[0].toFixed(2)},${b[1].toFixed(2)}:${mmLine.length}`;
          if (dedupSet.has(key)) continue;
          dedupSet.add(key);
        }
        targetMm.push(mmLine);
      }
    }
  };

  for (const feat of flatGk) {
    const layer = getFeatureLayerName(feat);
    const cat = classifyCardboardSourceLayer(layer);
    const override = layer ? cfg.engraveLayers[layer] : undefined;

    if (cat === 'cut_road' && override !== false) {
      for (const worldPoly of extractPolygons2D(feat.geometry)) {
        for (const clipped of clipPolygonToModelFrame(worldPoly, frame, 'world')) {
          const clean = sanitizePolygon2D(clipped);
          if (clean) roadPolysLocal.push(clean);
        }
      }
      if (!geomHasPolygons(feat.geometry)) {
        for (const wl of extractLinesFromGeometry(feat.geometry)) {
          for (const clipped of clipPolylineToModelFrame(wl, frame, 'world')) {
            if (clipped.length >= 2) {
              roadEdgeLinesLocal.push({ pts: clipped, layer });
            }
          }
        }
      }
    }

    if (isCenterlineLayer(layer) || normalizeLayerName(layer).includes('vagmitt')) {
      for (const wl of extractLinesFromGeometry(feat.geometry)) {
        for (const clipped of clipPolylineToModelFrame(wl, frame, 'world')) {
          if (clipped.length >= 2) {
            centerlinesLocal.push({ pts: clipped, layer });
          }
        }
      }
    }

    if (cat === 'mill_curb' && override !== false) {
      pushClippedLinesTo(extractLinesFromGeometry(feat.geometry), curbLinesMm);
    }

    const wantDetail =
      override === true ||
      (override === undefined && cat === 'mill_detail');
    if (wantDetail) {
      pushClippedLinesTo(extractLinesFromGeometry(feat.geometry), detailLinesMm, addedDetailKeys);
    }

    if (cfg.engravePropertyBounds && isPropertyBoundaryFeature(feat)) {
      pushClippedLinesTo(extractLinesFromGeometry(feat.geometry), detailLinesMm, addedDetailKeys);
    }
  }

  // 3. Smart polygonization / buffering for open road lines
  if (roadEdgeLinesLocal.length > 0) {
    const buildingPts: Coord2D[] = [];
    for (const b of buildings) {
      const pc = sanitizePolygon2D(b.footprintLocalM);
      if (pc) {
        const rep = representativePoint2D(pc);
        buildingPts.push([rep[0], rep[1]]);
      }
    }
    const { polygons: cyclePolys, usedLineIndices } = polygonizeOpenRoadEdgesLocal(
      roadEdgeLinesLocal.map((l) => l.pts),
      centerlinesLocal.map((c) => c.pts),
      buildingPts,
      frame,
    );
    roadPolysLocal.push(...cyclePolys);

    // Any remaining unmatched road lines are buffered into corridors
    for (let i = 0; i < roadEdgeLinesLocal.length; i++) {
      if (usedLineIndices.has(i)) continue;
      const item = roadEdgeLinesLocal[i];
      const hw = roadHalfWidthForLayer(item.layer);
      roadPolysLocal.push(...bufferOpenLineLocal(item.pts, hw));
    }
  }

  // If centerlines exist outside already-resolved road polygons (e.g. only vagmittlinjer in DXF), buffer them
  for (const cl of centerlinesLocal) {
    const mid = cl.pts[Math.floor(cl.pts.length / 2)];
    const coveredByRoad = roadPolysLocal.some(
      (rp) => pointInPolygon2D(mid[0], mid[1], rp) || pointToLineDistSq(mid[0], mid[1], rp[0] ?? []) < 4,
    );
    if (!coveredByRoad) {
      roadPolysLocal.push(...bufferOpenLineLocal(cl.pts, roadHalfWidthForLayer(cl.layer)));
    }
  }

  // 4. Optional plan boundary engraving
  if (cfg.engravePlanBoundary) {
    for (const pf of planLayers.planomrade ?? []) {
      pushClippedLinesTo(extractLinesFromGeometry(pf.geometry), detailLinesMm, addedDetailKeys);
    }
  }

  // 5. Union road polygons, clip to frame, optionally subtract building footprints
  let mergedRoads: PcPolygon[] = [];
  if (roadPolysLocal.length > 0) {
    try {
      mergedRoads = unionPolygons(roadPolysLocal);
    } catch {
      mergedRoads = [...roadPolysLocal];
    }
  }

  const clippedRoads: PcPolygon[] = [];
  for (const rp of mergedRoads) {
    for (const cp of clipPolygonToModelFrame(rp, frame, 'local')) {
      const clean = sanitizePolygon2D(cp);
      if (clean) clippedRoads.push(clean);
    }
  }

  let finalRoads = clippedRoads;
  if (cfg.cutBuildingsFromCardboard && finalRoads.length > 0 && buildings.length > 0) {
    const bPolys: PcPolygon[] = [];
    for (const b of buildings) {
      const clean = sanitizePolygon2D(b.footprintLocalM);
      if (clean) bPolys.push(clean);
    }
    if (bPolys.length > 0) {
      try {
        finalRoads = differencePolygons(finalRoads, bPolys);
      } catch {
        // Keep unsubtracted if polygon-clipping fails on degenerate building ring
      }
    }
  }

  const minCutAreaM2 = 4.0 / (frame.mmPerM * frame.mmPerM);
  const cutPolygonsMm = finalRoads
    .filter((p) => polygonArea2D(p) >= minCutAreaM2)
    .map((p) => pcToPolygon2DMm(p, frame));

  // Frame outline polygon in mm
  const [minX, minY, maxX, maxY] = frame.localBoundsM;
  const framePolygonMm: Polygon2D = [
    [
      localMToSheetMm(minX, minY, frame),
      localMToSheetMm(maxX, minY, frame),
      localMToSheetMm(maxX, maxY, frame),
      localMToSheetMm(minX, maxY, frame),
      localMToSheetMm(minX, minY, frame),
    ],
  ];

  return {
    frameWidthMm: frame.widthMm,
    frameHeightMm: frame.heightMm,
    cutPolygonsMm,
    curbLinesMm,
    detailLinesMm,
    framePolygonMm,
    sourceLayers,
  };
}
