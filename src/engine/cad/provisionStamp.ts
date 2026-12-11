/**
 * Provision stamping ("Välj bestämmelse -> Klicka på ytor") & overlapping face inspection.
 */

import polygonClipping, { type MultiPolygon as PcMultiPolygon } from 'polygon-clipping';
import { ensureClosedRing, PlanarGraph, pointInFace2D, type FaceLayerName } from '../topology';
import type { Coord2D, FeatureProperties } from '../types';
import { fillOverArea } from './graphOps';
import {
  createUuid,
  faceAreaM2,
  multiAreaM2,
  overlapAreaM2,
  propStrClean,
  ROLE_FOR_FACE,
  toPcPolygon,
  verticalRangesOverlap,
} from './shared';

export function provisionPropertiesSignature(
  layer: FaceLayerName,
  props: FeatureProperties,
): string {
  const kat = propStrClean(props, 'katalog_uuid');
  const bet =
    layer === 'anvandningsomrade'
      ? propStrClean(props, 'primar_beteckning') || propStrClean(props, 'kombinerad_beteckning')
      : propStrClean(props, 'beteckning');
  const form = propStrClean(props, 'formulering');
  return `${layer}|${kat}|${bet}|${form}`;
}

export type CellStampAction = 'add' | 'replace' | 'combine' | 'uncombine' | 'remove' | 'punch_out';

export interface CellInspectionResult {
  readonly cellAreaM2: number;
  readonly underlyingUse: {
    readonly faceId: string;
    readonly beteckning: string;
    readonly anvandningsform: string | null;
  } | null;
  readonly existingEgenskaper: ReadonlyArray<{
    readonly faceId: string;
    readonly beteckning: string;
    readonly formulering: string;
    readonly symbolTyp: string;
    readonly signature: string;
    readonly isExactMatch: boolean;
    readonly coversCell: boolean;
  }>;
  readonly predictedAction: CellStampAction;
  readonly matchingFaceId: string | null;
  readonly formMismatchWarning: string | null;
}

export function inspectCellProvisions(
  graph: PlanarGraph,
  cellOuter: readonly Coord2D[],
  cellHoles: readonly (readonly Coord2D[])[],
  targetLayer: FaceLayerName,
  activeProps?: FeatureProperties,
  opts?: { readonly combineUse?: boolean },
): CellInspectionResult {
  const cellArea = faceAreaM2(cellOuter, cellHoles);
  let underlyingUse: CellInspectionResult['underlyingUse'] = null;
  let bestUseOverlap = 0;
  let coveringUseFaceId: string | null = null;
  const existingEgenskaper: Array<{
    readonly faceId: string;
    readonly beteckning: string;
    readonly formulering: string;
    readonly symbolTyp: string;
    readonly signature: string;
    readonly isExactMatch: boolean;
    readonly coversCell: boolean;
  }> = [];

  let exactUseFaceId: string | null = null;
  const activeSig = activeProps ? provisionPropertiesSignature(targetLayer, activeProps) : '';
  const reqFormLower = activeProps ? propStrClean(activeProps, 'anvandningsform').toLowerCase() : '';

  for (const face of graph.faces.values()) {
    if (face.layer !== 'anvandningsomrade' && face.layer !== 'egenskapsomrade') continue;
    if (activeProps && !verticalRangesOverlap(face.properties, activeProps)) continue;
    const interArea = overlapAreaM2(cellOuter, cellHoles, face.outer, face.holes);
    if (interArea <= 0.01) continue;
    const fArea = faceAreaM2(face.outer, face.holes);
    const ratioCell = cellArea > 1e-6 ? interArea / cellArea : 0;
    const ratioFace = fArea > 1e-6 ? interArea / fArea : 0;
    const isExact = ratioCell >= 0.985 && ratioFace >= 0.985;
    const coversCell = ratioCell >= 0.985;

    if (face.layer === 'anvandningsomrade') {
      const faceForm = propStrClean(face.properties, 'anvandningsform') || null;
      const curBestMatchesForm = Boolean(
        reqFormLower && underlyingUse?.anvandningsform?.toLowerCase() === reqFormLower,
      );
      const candMatchesForm = Boolean(
        reqFormLower && faceForm?.toLowerCase() === reqFormLower,
      );
      if (
        interArea > bestUseOverlap + 1e-3 ||
        (Math.abs(interArea - bestUseOverlap) <= 1e-3 && candMatchesForm && !curBestMatchesForm)
      ) {
        bestUseOverlap = interArea;
        underlyingUse = {
          faceId: face.id,
          beteckning:
            propStrClean(face.properties, 'kombinerad_beteckning') ||
            propStrClean(face.properties, 'primar_beteckning'),
          anvandningsform: faceForm,
        };
      }
      if (coversCell && coveringUseFaceId === null) {
        coveringUseFaceId = face.id;
      }
      if (isExact && exactUseFaceId === null) {
        exactUseFaceId = face.id;
      }
    } else if (face.layer === 'egenskapsomrade' && coversCell) {
      existingEgenskaper.push({
        faceId: face.id,
        beteckning: propStrClean(face.properties, 'beteckning'),
        formulering: propStrClean(face.properties, 'formulering'),
        symbolTyp: propStrClean(face.properties, 'symbol_typ'),
        signature: provisionPropertiesSignature('egenskapsomrade', face.properties),
        isExactMatch: isExact,
        coversCell,
      });
    }
  }

  let predictedAction: CellStampAction = 'add';
  let matchingFaceId: string | null = null;
  let formMismatchWarning: string | null = null;

  if (targetLayer === 'anvandningsomrade') {
    const baseUseId = exactUseFaceId ?? coveringUseFaceId;
    if (opts?.combineUse && baseUseId && activeProps) {
      const baseFace = graph.faces.get(baseUseId);
      if (baseFace) {
        const newForm = propStrClean(activeProps, 'anvandningsform');
        const existForm = propStrClean(baseFace.properties, 'anvandningsform');
        if (newForm && existForm && newForm.toLowerCase() !== existForm.toLowerCase()) {
          formMismatchWarning = `Kan inte kombinera ${newForm} med ${existForm} på samma yta.`;
        }
        const primBet = propStrClean(baseFace.properties, 'primar_beteckning');
        const primUuid = propStrClean(baseFace.properties, 'katalog_uuid');
        const secBet = propStrClean(baseFace.properties, 'sekundar_anvandning');
        const secUuid = propStrClean(baseFace.properties, 'sekundar_katalog_uuid');
        const newBet =
          propStrClean(activeProps, 'primar_beteckning') ||
          propStrClean(activeProps, 'kombinerad_beteckning');
        const newUuid = propStrClean(activeProps, 'katalog_uuid');

        if (secBet && newBet === secBet && (!newUuid || !secUuid || newUuid === secUuid)) {
          predictedAction = 'uncombine';
          matchingFaceId = baseFace.id;
        } else if (newBet === primBet && (!newUuid || !primUuid || newUuid === primUuid)) {
          predictedAction = 'replace';
          matchingFaceId = baseFace.id;
        } else {
          predictedAction = 'combine';
          matchingFaceId = baseFace.id;
        }
      }
    } else if (exactUseFaceId) {
      predictedAction = 'replace';
      matchingFaceId = exactUseFaceId;
    } else {
      predictedAction = 'add';
    }
  } else if (targetLayer === 'egenskapsomrade' && activeSig) {
    const exactMatch = existingEgenskaper.find((e) => e.signature === activeSig && e.isExactMatch);
    if (exactMatch) {
      predictedAction = 'remove';
      matchingFaceId = exactMatch.faceId;
    } else {
      const supersetMatch = existingEgenskaper.find(
        (e) => e.signature === activeSig && e.coversCell && !e.isExactMatch,
      );
      if (supersetMatch) {
        predictedAction = 'punch_out';
        matchingFaceId = supersetMatch.faceId;
      }
    }

    const reqForm = activeProps ? propStrClean(activeProps, 'anvandningsform') : '';
    if (
      reqForm &&
      underlyingUse?.anvandningsform &&
      reqForm.toLowerCase() !== underlyingUse.anvandningsform.toLowerCase()
    ) {
      formMismatchWarning = `Obs: gäller ${reqForm}, men ytan är ${underlyingUse.anvandningsform} (${underlyingUse.beteckning || 'användning'}).`;
    }
  }

  return {
    cellAreaM2: cellArea,
    underlyingUse,
    existingEgenskaper,
    predictedAction,
    matchingFaceId,
    formMismatchWarning,
  };
}

export interface ApplyProvisionCellResult {
  readonly ok: boolean;
  readonly action: CellStampAction;
  readonly faceId: string | null;
  readonly warning: string | null;
}

/**
 * Stamps or toggles a plan provision onto an enclosed cell:
 * - `anvandningsomrade`: updates an identical face in-place or splits/clips overlaps cleanly (zero overlap!).
 * - `egenskapsomrade`: stacks alongside other provisions; toggles off if identical provision already covers
 *   the exact cell; punches out a hole if identical provision covers a larger superset face.
 */
export function applyProvisionToCell(
  graph: PlanarGraph,
  targetLayer: FaceLayerName,
  cellOuter: readonly Coord2D[],
  cellHoles: readonly (readonly Coord2D[])[],
  properties: FeatureProperties,
  opts?: { readonly toggleIfSame?: boolean; readonly minPieceAreaM2?: number; readonly combineUse?: boolean },
): ApplyProvisionCellResult {
  const toggleIfSame = opts?.toggleIfSame ?? true;
  const minPiece = opts?.minPieceAreaM2 ?? 0.01;
  const combineUse = Boolean(opts?.combineUse);
  const inspection = inspectCellProvisions(graph, cellOuter, cellHoles, targetLayer, properties, {
    combineUse,
  });

  if (targetLayer === 'planomrade') {
    const existingPlans = Array.from(graph.faces.values()).filter((f) => f.layer === 'planomrade');
    const preserved = existingPlans.length > 0 ? { ...existingPlans[0].properties, ...properties } : { ...properties };
    for (const old of existingPlans) {
      graph.deleteFace(old.id);
    }
    const fid = graph.addFace('planomrade', cellOuter, cellHoles, preserved, 'planomradesgrans');
    return { ok: true, action: existingPlans.length > 0 ? 'replace' : 'add', faceId: fid, warning: null };
  }

  if (targetLayer === 'anvandningsomrade') {
    if (combineUse && inspection.formMismatchWarning) {
      return {
        ok: false,
        action: 'combine',
        faceId: null,
        warning: inspection.formMismatchWarning,
      };
    }

    if (
      combineUse &&
      (inspection.predictedAction === 'combine' || inspection.predictedAction === 'uncombine') &&
      inspection.matchingFaceId
    ) {
      const baseFace = graph.faces.get(inspection.matchingFaceId);
      if (baseFace) {
        const primBet = propStrClean(baseFace.properties, 'primar_beteckning');
        const newBet =
          propStrClean(properties, 'primar_beteckning') ||
          propStrClean(properties, 'kombinerad_beteckning');
        const newUuid = propStrClean(properties, 'katalog_uuid');

        const patchProps: FeatureProperties =
          inspection.predictedAction === 'combine'
            ? {
                sekundar_anvandning: newBet || null,
                sekundar_katalog_uuid: newUuid || null,
                kombinerad_beteckning: primBet ? `${primBet}${newBet}` : newBet,
              }
            : {
                sekundar_anvandning: null,
                sekundar_katalog_uuid: null,
                kombinerad_beteckning: primBet || null,
              };

        const baseArea = faceAreaM2(baseFace.outer, baseFace.holes);
        const interArea = overlapAreaM2(cellOuter, cellHoles, baseFace.outer, baseFace.holes);
        const isExact = baseArea > 1e-6 && interArea / baseArea >= 0.985;

        if (isExact) {
          graph.updateFaceProperties(baseFace.id, patchProps);
          return {
            ok: true,
            action: inspection.predictedAction,
            faceId: baseFace.id,
            warning: null,
          };
        }

        const subProps: FeatureProperties = {
          ...baseFace.properties,
          ...patchProps,
          objekt_uuid: createUuid(),
        };
        const fo = fillOverArea(graph, 'anvandningsomrade', cellOuter, cellHoles, subProps, minPiece);
        return {
          ok: true,
          action: inspection.predictedAction,
          faceId: fo.createdFaceId,
          warning: null,
        };
      }
    }

    if (inspection.predictedAction === 'replace' && inspection.matchingFaceId) {
      const existingFace = graph.faces.get(inspection.matchingFaceId);
      if (existingFace) {
        const nextProps: FeatureProperties = {
          ...properties,
          sekundar_anvandning: properties['sekundar_anvandning'] ?? null,
          sekundar_katalog_uuid: properties['sekundar_katalog_uuid'] ?? null,
          objekt_uuid:
            propStrClean(existingFace.properties, 'objekt_uuid') ||
            propStrClean(properties, 'objekt_uuid') ||
            createUuid(),
        };
        graph.updateFaceProperties(existingFace.id, nextProps);
        return { ok: true, action: 'replace', faceId: existingFace.id, warning: null };
      }
    }
    const fo = fillOverArea(graph, 'anvandningsomrade', cellOuter, cellHoles, properties, minPiece);
    return { ok: true, action: 'add', faceId: fo.createdFaceId, warning: null };
  }

  if (targetLayer === 'egenskapsomrade') {
    if (toggleIfSame && inspection.predictedAction === 'remove' && inspection.matchingFaceId) {
      graph.deleteFace(inspection.matchingFaceId);
      return { ok: true, action: 'remove', faceId: null, warning: null };
    }

    if (toggleIfSame && inspection.predictedAction === 'punch_out' && inspection.matchingFaceId) {
      const sup = graph.faces.get(inspection.matchingFaceId);
      if (sup) {
        let diff: PcMultiPolygon;
        try {
          diff = polygonClipping.difference(
            toPcPolygon(sup.outer, sup.holes),
            toPcPolygon(cellOuter, cellHoles),
          );
        } catch {
          return {
            ok: false,
            action: 'punch_out',
            faceId: sup.id,
            warning: 'Kunde inte stansa ut delområdet ur befintlig egenskapsyta.',
          };
        }
        const oldProps = { ...sup.properties };
        graph.deleteFace(sup.id);
        let firstNewId: string | null = null;
        const kept = diff.filter((p) => p.length > 0 && multiAreaM2([p]) >= minPiece);
        kept.forEach((piece, idx) => {
          const pOuter = piece[0].map(([x, y]): Coord2D => [x, y]);
          const pHoles = piece.slice(1).map((h) => h.map(([x, y]): Coord2D => [x, y]));
          const pieceProps = idx === 0 ? oldProps : { ...oldProps, objekt_uuid: createUuid() };
          const nid = graph.addFace('egenskapsomrade', pOuter, pHoles, pieceProps, 'egenskapsgrans');
          if (idx === 0) firstNewId = nid;
        });
        return { ok: true, action: 'punch_out', faceId: firstNewId, warning: null };
      }
    }

    // Prevent double-stacking of the EXACT SAME egenskapsbestämmelse on partially overlapping faces
    const activeSig = provisionPropertiesSignature('egenskapsomrade', properties);
    if (activeSig) {
      const cellPoly = toPcPolygon(cellOuter, cellHoles);
      for (const face of Array.from(graph.faces.values())) {
        if (face.layer !== 'egenskapsomrade') continue;
        if (!verticalRangesOverlap(face.properties, properties)) continue;
        if (provisionPropertiesSignature('egenskapsomrade', face.properties) !== activeSig) continue;
        const existingPoly = toPcPolygon(face.outer, face.holes);
        let overlap: PcMultiPolygon;
        try {
          overlap = polygonClipping.intersection(existingPoly, cellPoly);
        } catch {
          continue;
        }
        if (multiAreaM2(overlap) <= minPiece) continue;
        let diff: PcMultiPolygon;
        try {
          diff = polygonClipping.difference(existingPoly, cellPoly);
        } catch {
          continue;
        }
        const oldProps = { ...face.properties };
        graph.deleteFace(face.id);
        const kept = diff.filter((p) => p.length > 0 && multiAreaM2([p]) >= minPiece);
        kept.forEach((piece, idx) => {
          const pOuter = piece[0].map(([x, y]): Coord2D => [x, y]);
          const pHoles = piece.slice(1).map((h) => h.map(([x, y]): Coord2D => [x, y]));
          const pieceProps = idx === 0 ? oldProps : { ...oldProps, objekt_uuid: createUuid() };
          graph.addFace('egenskapsomrade', pOuter, pHoles, pieceProps, 'egenskapsgrans');
        });
      }
    }

    const fid = graph.addFace(
      'egenskapsomrade',
      cellOuter,
      cellHoles,
      properties,
      'egenskapsgrans',
    );
    return {
      ok: true,
      action: 'add',
      faceId: fid,
      warning: inspection.formMismatchWarning,
    };
  }

  const fid = graph.addFace(
    targetLayer,
    cellOuter,
    cellHoles,
    properties,
    ROLE_FOR_FACE[targetLayer],
  );
  return { ok: true, action: 'add', faceId: fid, warning: null };
}

export interface OverlappingFaceSummary {
  readonly id: string;
  readonly layer: FaceLayerName;
  readonly beteckning: string;
  readonly formulering: string;
  readonly symbolTyp: string;
}

function summarizeFaceForStack(face: {
  readonly id: string;
  readonly layer: FaceLayerName;
  readonly properties: FeatureProperties;
}): OverlappingFaceSummary {
  const bet =
    face.layer === 'anvandningsomrade'
      ? propStrClean(face.properties, 'kombinerad_beteckning') ||
        propStrClean(face.properties, 'primar_beteckning')
      : propStrClean(face.properties, 'beteckning');
  return {
    id: face.id,
    layer: face.layer,
    beteckning: bet,
    formulering: propStrClean(face.properties, 'formulering'),
    symbolTyp: propStrClean(face.properties, 'symbol_typ'),
  };
}

/**
 * Finds a guaranteed interior point of a face (safe for concave polygons and rings with holes).
 */
export function findInteriorPointInFace(
  outer: readonly Coord2D[],
  holes: readonly (readonly Coord2D[])[],
): Coord2D | null {
  const ring = ensureClosedRing(outer);
  if (ring.length < 4) return null;

  // 1. Fast check: vertex centroid
  const n = ring.length - 1;
  let sx = 0;
  let sy = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    sx += ring[i][0];
    sy += ring[i][1];
    if (ring[i][1] < minY) minY = ring[i][1];
    if (ring[i][1] > maxY) maxY = ring[i][1];
  }
  const c: Coord2D = [sx / n, sy / n];
  if (pointInFace2D(c[0], c[1], ring, holes)) return c;

  // 2. Horizontal scanlines across outer + hole rings -> pick widest interior span midpoint
  const allRings: ReadonlyArray<readonly Coord2D[]> = [ring, ...holes.map(ensureClosedRing)];
  const ySamples: number[] = [];
  for (const frac of [0.5, 0.25, 0.75, 0.125, 0.375, 0.625, 0.875, 0.05, 0.95]) {
    ySamples.push(minY + (maxY - minY) * frac);
  }
  let bestPt: Coord2D | null = null;
  let bestSpan = -1;

  for (const y of ySamples) {
    const xs: number[] = [];
    for (const r of allRings) {
      for (let i = 0; i < r.length - 1; i++) {
        const [x1, y1] = r[i];
        const [x2, y2] = r[i + 1];
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
          const t = (y - y1) / (y2 - y1);
          xs.push(x1 + t * (x2 - x1));
        }
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const span = xs[i + 1] - xs[i];
      if (span <= bestSpan || span <= 1e-6) continue;
      const mx = 0.5 * (xs[i] + xs[i + 1]);
      if (pointInFace2D(mx, y, ring, holes)) {
        bestSpan = span;
        bestPt = [mx, y];
      }
    }
  }
  return bestPt;
}

export function getOverlappingFacesAtPoint(
  graph: PlanarGraph,
  pt: Coord2D,
): readonly OverlappingFaceSummary[] {
  const rank: Readonly<Record<FaceLayerName, number>> = {
    egenskapsomrade: 0,
    anvandningsomrade: 1,
    planomrade: 2,
    illustration_yta: 3,
  };
  const out: OverlappingFaceSummary[] = [];
  for (const face of graph.faces.values()) {
    if (!pointInFace2D(pt[0], pt[1], face.outer, face.holes)) continue;
    out.push(summarizeFaceForStack(face));
  }
  return out.sort((a, b) => rank[a.layer] - rank[b.layer]);
}

/**
 * Returns all `anvandningsomrade` and `egenskapsomrade` faces genuinely overlapping `faceId`
 * (safe for rings with holes and concave polygons — never leaks adjacent neighbors via corner vertices).
 */
export function getOverlappingFacesForFace(
  graph: PlanarGraph,
  faceId: string,
  minOverlapAreaM2 = 0.01,
): readonly OverlappingFaceSummary[] {
  const target = graph.faces.get(faceId);
  if (!target) return [];
  const rank: Readonly<Record<FaceLayerName, number>> = {
    egenskapsomrade: 0,
    anvandningsomrade: 1,
    planomrade: 2,
    illustration_yta: 3,
  };
  const out: OverlappingFaceSummary[] = [];
  for (const face of graph.faces.values()) {
    if (face.layer !== 'anvandningsomrade' && face.layer !== 'egenskapsomrade') continue;
    if (face.id === target.id) {
      out.push(summarizeFaceForStack(face));
      continue;
    }
    const interArea = overlapAreaM2(target.outer, target.holes, face.outer, face.holes);
    if (interArea > minOverlapAreaM2) {
      out.push(summarizeFaceForStack(face));
    }
  }
  return out.sort((a, b) => rank[a.layer] - rank[b.layer]);
}
