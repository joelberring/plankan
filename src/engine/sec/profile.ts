/**
 * Main section profile orchestrator combining terrain, legal spans, and building cuts.
 */

import {
  build3dEnvelope,
  extractPolygons2D,
  type Envelope3DFeature,
} from '../envelope3d';
import { NEUTRAL_PROFILE_ID } from '../kommuner';
import type { PlanProject } from '../types';
import { collectBuildingCuts } from './buildingCuts';
import {
  mergeIntervals,
  normalizeEndpointLabels,
  roundTo,
  sliceIntervalsForPolygon,
} from './geom';
import { collectLegalSpans } from './legalSpans';
import { sampleTerrainAlongLine } from './terrain';
import type {
  ComputeSectionProfileOptions,
  SectionBuildingCut,
  SectionGrundkartaInput,
  SectionLegalEnvelopeSpan,
  SectionLineDef,
  SectionMode,
  SectionProfile,
} from './types';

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

  const legalSpans: SectionLegalEnvelopeSpan[] =
    mode === 'legal' || mode === 'combined'
      ? collectLegalSpans(
          project,
          envFeats,
          groundSamples,
          ax,
          ay,
          dx,
          dy,
          lengthM,
          profileId,
          defaultGroundZ,
        )
      : [];

  const buildingCuts: SectionBuildingCut[] =
    mode === 'illustrative' || mode === 'combined'
      ? collectBuildingCuts(
          project,
          grundkarta,
          envFeats,
          groundSamples,
          ax,
          ay,
          dx,
          dy,
          lengthM,
          defaultGroundZ,
          options.shadowOverrides,
        )
      : [];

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
