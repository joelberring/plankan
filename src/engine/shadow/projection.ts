/**
 * Shadow scene preparation and exact 2D vector ground shadow projection.
 */

import type {
  MultiPolygon as PcMultiPolygon,
  Pair as PcPair,
  Polygon as PcPolygon,
} from 'polygon-clipping';
import { multiPolygonArea2D } from '../envelope3d';
import type { SolarPositionResult } from '../sol';
import { extractExistingBuildings, inferGroundZ } from './buildings';
import {
  bboxesOverlap,
  extractPoly3List,
  makeCleanPolygon,
  poly3Bbox2D,
  polygonBbox2D,
  polysBbox2D,
  safeDifferencePolygons,
  safeUnionPolygons,
  sanitizeGeometryPolygons2D,
} from './polygonOps';
import type {
  BBox2D,
  Poly3,
  PreparedExtrusion,
  PreparedFaces3d,
  PreparedShadowScene,
  ShadowComputeInput,
  ShadowComputeResult,
} from './types';

/**
 * Project an extruded 2D footprint `[baseZ, topZ]` onto ground plane `z0` along `(rx, ry)`.
 */
function projectExtrudedShadows(
  polys: readonly PcPolygon[],
  baseZ: number,
  topZ: number,
  z0: number,
  rx: number,
  ry: number,
): PcPolygon[] {
  const dzBot = Math.max(0.0, baseZ - z0);
  const dzTop = Math.max(0.0, topZ - z0);
  if (dzTop <= 1e-6) return [];

  const pieces: PcPolygon[] = [];
  for (const poly of polys) {
    const baseShiftedOuter = (poly[0] ?? []).map(([x, y]): PcPair => [x + rx * dzBot, y + ry * dzBot]);
    const baseShiftedHoles = poly
      .slice(1)
      .map((h) => h.map(([x, y]): PcPair => [x + rx * dzBot, y + ry * dzBot]));
    const basePoly = makeCleanPolygon(baseShiftedOuter, baseShiftedHoles);
    if (basePoly) pieces.push(basePoly);

    const topShiftedOuter = (poly[0] ?? []).map(([x, y]): PcPair => [x + rx * dzTop, y + ry * dzTop]);
    const topShiftedHoles = poly
      .slice(1)
      .map((h) => h.map(([x, y]): PcPair => [x + rx * dzTop, y + ry * dzTop]));
    const topPoly = makeCleanPolygon(topShiftedOuter, topShiftedHoles);
    if (topPoly) pieces.push(topPoly);

    for (const ring of poly) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [x0, y0] = ring[i];
        const [x1, y1] = ring[i + 1];
        const b0: PcPair = [x0 + rx * dzBot, y0 + ry * dzBot];
        const b1: PcPair = [x1 + rx * dzBot, y1 + ry * dzBot];
        const t1: PcPair = [x1 + rx * dzTop, y1 + ry * dzTop];
        const t0: PcPair = [x0 + rx * dzTop, y0 + ry * dzTop];
        const quad = makeCleanPolygon([b0, b1, t1, t0]);
        if (quad) pieces.push(quad);
      }
    }
  }
  return pieces;
}

/**
 * Project a 3D face (e.g. pitched roof plane or gable wall) onto ground plane `z0`.
 */
function projectFace3dShadows(
  polys3: readonly Poly3[],
  z0: number,
  rx: number,
  ry: number,
): PcPolygon[] {
  const pieces: PcPolygon[] = [];
  for (const poly3 of polys3) {
    const outer3 = poly3[0] ?? [];
    if (outer3.length < 4) continue;
    const projOuter: PcPair[] = outer3.map(([x, y, z]): PcPair => {
      const dz = Math.max(0.0, z - z0);
      return [x + rx * dz, y + ry * dz];
    });
    const projHoles = poly3.slice(1).map((ring) =>
      ring.map(([x, y, z]): PcPair => {
        const dz = Math.max(0.0, z - z0);
        return [x + rx * dz, y + ry * dz];
      }),
    );
    const facePoly = makeCleanPolygon(projOuter, projHoles);
    if (facePoly) pieces.push(facePoly);

    for (const ring of poly3) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [x0, y0, zA] = ring[i];
        const [x1, y1, zB] = ring[i + 1];
        const dzA = Math.max(0.0, zA - z0);
        const dzB = Math.max(0.0, zB - z0);
        if (dzA <= 1e-6 && dzB <= 1e-6) continue;
        const p0: PcPair = [x0 + rx * dzA, y0 + ry * dzA];
        const p1: PcPair = [x1 + rx * dzB, y1 + ry * dzB];
        const g1: PcPair = [x1, y1];
        const g0: PcPair = [x0, y0];
        const quad = makeCleanPolygon([g0, g1, p1, p0]);
        if (quad) pieces.push(quad);
      }
    }
  }
  return pieces;
}

/**
 * Pre-sanitize and cache building footprints & 3D volumes once for reuse across a Solstudie matrix.
 */
export function prepareShadowScene(input: ShadowComputeInput): PreparedShadowScene {
  const groundZ = inferGroundZ(input.byggrattFeatures, input.overrides?.groundZ);
  const existingBuildings = extractExistingBuildings(
    input.existingBuildingFeatures ?? [],
    input.overrides,
  );
  const existingBboxes = existingBuildings.map((b) => polysBbox2D(b.polygons));

  const proposedFootprintsRaw: PcPolygon[] = [];
  const proposedExtrusions: PreparedExtrusion[] = [];
  const proposedFaces3d: PreparedFaces3d[] = [];

  let pMinX = Infinity;
  let pMinY = Infinity;
  let pMaxX = -Infinity;
  let pMaxY = -Infinity;
  const expandProposedBbox = (bb: BBox2D | null): void => {
    if (!bb) return;
    if (bb[0] < pMinX) pMinX = bb[0];
    if (bb[1] < pMinY) pMinY = bb[1];
    if (bb[2] > pMaxX) pMaxX = bb[2];
    if (bb[3] > pMaxY) pMaxY = bb[3];
  };

  for (const f of input.byggrattFeatures) {
    const pt = String(f.properties.part_type ?? 'facade');
    if (pt === 'facade' || pt === 'korsmark_accessory') {
      const fpPolys = sanitizeGeometryPolygons2D(f.geometry);
      proposedFootprintsRaw.push(...fpPolys);
      expandProposedBbox(polysBbox2D(fpPolys));
    }
    if (pt === 'under_mark') continue;

    const rawBaseZ = Number(f.properties.base_z_m ?? groundZ);
    const baseZ = Number.isFinite(rawBaseZ) ? rawBaseZ : groundZ;
    const rawExt = Number(f.properties.extrusion_m ?? 0.0);
    const ext = Number.isFinite(rawExt) ? rawExt : 0.0;

    if (ext > 0.0) {
      const polys2 = sanitizeGeometryPolygons2D(f.geometry);
      const bb = polysBbox2D(polys2);
      if (polys2.length > 0 && bb) {
        proposedExtrusions.push({ polys: polys2, baseZ, topZ: baseZ + ext, bbox: bb });
        expandProposedBbox(bb);
      }
    } else {
      const polys3 = extractPoly3List(f.geometry);
      const bb = poly3Bbox2D(polys3);
      if (polys3.length > 0 && bb) {
        proposedFaces3d.push({ polys3, bbox: bb });
        expandProposedBbox(bb);
      }
    }
  }

  const proposedFootprints = safeUnionPolygons(proposedFootprintsRaw);
  const proposedBbox: BBox2D | null = Number.isFinite(pMinX) ? [pMinX, pMinY, pMaxX, pMaxY] : null;

  return {
    groundZ,
    existingBuildings,
    existingBboxes,
    proposedFootprints,
    proposedExtrusions,
    proposedFaces3d,
    proposedBbox,
  };
}

function resolveCullRect(
  input: ShadowComputeInput,
  scene: PreparedShadowScene,
): BBox2D | null {
  const cb = input.cullBounds;
  if (
    cb &&
    Number.isFinite(cb[0]) &&
    Number.isFinite(cb[1]) &&
    Number.isFinite(cb[2]) &&
    Number.isFinite(cb[3])
  ) {
    const minX = Math.min(cb[0], cb[2]) - 5.0;
    const minY = Math.min(cb[1], cb[3]) - 5.0;
    const maxX = Math.max(cb[0], cb[2]) + 5.0;
    const maxY = Math.max(cb[1], cb[3]) + 5.0;
    return [minX, minY, maxX, maxY];
  }
  if (scene.existingBuildings.length > 16 && scene.proposedBbox) {
    const pb = scene.proposedBbox;
    const span = Math.max(pb[2] - pb[0], pb[3] - pb[1]);
    const pad = Math.max(200.0, span * 1.5);
    return [pb[0] - pad, pb[1] - pad, pb[2] + pad, pb[3] + pad];
  }
  return null;
}

export function computeVectorShadows(
  input: ShadowComputeInput,
  solarPos: Pick<SolarPositionResult, 'solhojdGrader' | 'azimutGrader' | 'solOverHorisont'>,
): ShadowComputeResult {
  const scene = input.prepared ?? prepareShadowScene(input);

  if (!solarPos.solOverHorisont || solarPos.solhojdGrader <= 0.0) {
    return {
      aboveHorizon: false,
      groundZ: scene.groundZ,
      shadowFactorMPerM: null,
      existingShadow: [],
      proposedOwnShadow: [],
      proposedTotalShadow: [],
      additionalShadow: [],
      existingBuildings: scene.existingBuildings,
      proposedFootprints: scene.proposedFootprints,
      existingShadowAreaM2: 0,
      proposedTotalShadowAreaM2: 0,
      additionalShadowAreaM2: 0,
    };
  }

  const altRad = (solarPos.solhojdGrader * Math.PI) / 180.0;
  const azRad = (solarPos.azimutGrader * Math.PI) / 180.0;
  const tanAlt = Math.tan(altRad);
  const factor = tanAlt > 1e-6 ? 1.0 / tanAlt : 1e6;
  const rx = -Math.sin(azRad) * factor;
  const ry = -Math.cos(azRad) * factor;

  const cullRect = resolveCullRect(input, scene);
  const existingBuildingShadows: PcPolygon[] = [];

  for (let i = 0; i < scene.existingBuildings.length; i++) {
    const b = scene.existingBuildings[i];
    if (b.demolished) continue;
    const bb = scene.existingBboxes[i];
    if (!bb) continue;

    if (cullRect) {
      const dx = rx * b.heightM;
      const dy = ry * b.heightM;
      const sBox: BBox2D = [
        bb[0] + Math.min(0, dx),
        bb[1] + Math.min(0, dy),
        bb[2] + Math.max(0, dx),
        bb[3] + Math.max(0, dy),
      ];
      if (!bboxesOverlap(sBox, cullRect)) continue;
    }

    try {
      const pieces = projectExtrudedShadows(
        b.polygons,
        scene.groundZ,
        scene.groundZ + b.heightM,
        scene.groundZ,
        rx,
        ry,
      );
      if (pieces.length > 0) {
        existingBuildingShadows.push(...safeUnionPolygons(pieces));
      }
    } catch {
      // Skip malformed individual building geometry without aborting the sheet
    }
  }

  const existingShadow = safeUnionPolygons(existingBuildingShadows);

  const proposedPieces: PcPolygon[] = [];
  for (const ext of scene.proposedExtrusions) {
    try {
      const pieces = projectExtrudedShadows(ext.polys, ext.baseZ, ext.topZ, scene.groundZ, rx, ry);
      if (pieces.length > 0) proposedPieces.push(...safeUnionPolygons(pieces));
    } catch {
      // Isolate malformed feature
    }
  }
  for (const face3d of scene.proposedFaces3d) {
    try {
      const pieces = projectFace3dShadows(face3d.polys3, scene.groundZ, rx, ry);
      if (pieces.length > 0) proposedPieces.push(...pieces);
    } catch {
      // Isolate malformed feature
    }
  }

  const proposedOwnShadow = safeUnionPolygons(proposedPieces);

  // Only existing shadows whose bbox overlaps proposedOwnShadow need union/difference against proposed
  const proposedBoxes = proposedOwnShadow
    .map(polygonBbox2D)
    .filter((b): b is BBox2D => b !== null);
  const nearExisting: PcPolygon[] = [];
  const farExisting: PcPolygon[] = [];
  for (const ep of existingShadow) {
    const eb = polygonBbox2D(ep);
    if (eb && proposedBoxes.some((pb) => bboxesOverlap(eb, pb, 1e-2))) {
      nearExisting.push(ep);
    } else {
      farExisting.push(ep);
    }
  }

  const combinedNear =
    nearExisting.length === 0
      ? proposedOwnShadow
      : safeUnionPolygons([...nearExisting, ...proposedOwnShadow]);
  const proposedTotalShadow = [...farExisting, ...combinedNear];
  const additionalShadow =
    nearExisting.length === 0
      ? [...proposedOwnShadow]
      : safeDifferencePolygons(proposedOwnShadow, nearExisting);

  return {
    aboveHorizon: true,
    groundZ: scene.groundZ,
    shadowFactorMPerM: factor,
    existingShadow,
    proposedOwnShadow,
    proposedTotalShadow,
    additionalShadow,
    existingBuildings: scene.existingBuildings,
    proposedFootprints: scene.proposedFootprints,
    existingShadowAreaM2: multiPolygonArea2D(existingShadow as unknown as PcMultiPolygon),
    proposedTotalShadowAreaM2: multiPolygonArea2D(proposedTotalShadow as unknown as PcMultiPolygon),
    additionalShadowAreaM2: multiPolygonArea2D(additionalShadow as unknown as PcMultiPolygon),
  };
}
