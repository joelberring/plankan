/**
 * Physical model building mesh generation (proposed + surrounding buildings)
 * and surrounding building summary listing.
 */

import type { Polygon as PcPolygon } from 'polygon-clipping';
import {
  build3dEnvelope,
  extractPolygons2D,
  pointInPolygon2D,
  polygonArea2D,
  polygonCentroid2D,
  principalMrrFrame,
  representativePoint2D,
  type Envelope3DFeature,
  type RoofType,
} from '../envelope3d';
import {
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
  extractExistingBuildings,
  sanitizePolygon2D,
  type ExistingBuildingHeightSource,
  type ExistingBuildingSpec,
  type ShadowOverrides,
} from '../shadows';
import type {
  Coord3D,
  EngineFeature,
  FeatureProperties,
  PlanLayersMap,
  Polygon3D,
} from '../types';
import {
  clipPolygonToModelFrame,
  computeModelFrame,
  modelLocalToWorld2D,
  worldToModelLocal2D,
} from './frame';
import {
  buildBottomCap3d,
  buildBuildingSolidFromFootprint,
  buildWallsToRoof3d,
  resolveCourtyardSpan,
  resolveRidgeFrame,
} from './roofBuilder';
import {
  roundTo,
  toPolygon2D,
  type ModelFrame,
  type PhysicalModelBuildingMesh,
  type PhysicalModelConfig,
  type RidgeMode,
  type SurroundingBuildingSummary,
  type SurroundingRoofForm,
  type TerrainHeightSampler,
} from './types';

function sampleFootprintTerrainStats(
  footprint: PcPolygon,
  sampler: TerrainHeightSampler | null | undefined,
  fallbackZ = 0,
): { readonly minZ: number; readonly meanZ: number; readonly maxZ: number } {
  if (!sampler) {
    return { minZ: fallbackZ, meanZ: fallbackZ, maxZ: fallbackZ };
  }
  const outer = footprint[0] ?? [];
  const samples: number[] = [];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of outer) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    const z = sampler.sampleZ(x, y);
    if (Number.isFinite(z)) samples.push(z);
  }

  for (let r = 1; r < footprint.length; r++) {
    for (const [x, y] of footprint[r]) {
      const z = sampler.sampleZ(x, y);
      if (Number.isFinite(z)) samples.push(z);
    }
  }

  const [rx, ry] = representativePoint2D(footprint);
  const rz = sampler.sampleZ(rx, ry);
  if (Number.isFinite(rz)) samples.push(rz);

  if (Number.isFinite(minX) && Number.isFinite(maxX)) {
    const steps = 4;
    for (let ix = 1; ix < steps; ix++) {
      const gx = minX + ((maxX - minX) * ix) / steps;
      for (let iy = 1; iy < steps; iy++) {
        const gy = minY + ((maxY - minY) * iy) / steps;
        if (pointInPolygon2D(gx, gy, footprint)) {
          const z = sampler.sampleZ(gx, gy);
          if (Number.isFinite(z)) samples.push(z);
        }
      }
    }
  }

  if (samples.length === 0) {
    return { minZ: fallbackZ, meanZ: fallbackZ, maxZ: fallbackZ };
  }

  let minZ = Infinity;
  let maxZ = -Infinity;
  let sumZ = 0;
  for (const z of samples) {
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
    sumZ += z;
  }
  return {
    minZ,
    meanZ: sumZ / samples.length,
    maxZ,
  };
}

function mapRoofTypeToSurroundingForm(roofType: RoofType): SurroundingRoofForm {
  if (roofType === 'platt' || roofType === 'sadeltak' || roofType === 'valmat' || roofType === 'pulpettak') {
    return roofType;
  }
  return 'platt';
}

function parseFeatureRoofForm(props: FeatureProperties): SurroundingRoofForm | null {
  const raw = String(props.takform ?? props.roof_type ?? props.roofForm ?? '')
    .trim()
    .toLowerCase();
  if (!raw) return null;
  if (raw.includes('platt')) return 'platt';
  if (raw.includes('pulpet')) return 'pulpettak';
  if (raw.includes('valm')) return 'valmat';
  if (raw.includes('sadel')) return 'sadeltak';
  return null;
}

function parseFeatureRoofPitch(props: FeatureProperties): number | null {
  for (const key of ['takvinkel', 'roof_pitch_deg', 'roofPitchDeg', 'pitch']) {
    const val = props[key];
    if (val !== null && val !== undefined && val !== '') {
      const n = Number(val);
      if (Number.isFinite(n) && n >= 0 && n <= 60) return Math.min(45, n);
    }
  }
  return null;
}

function transformPolygon3DToLocal(
  poly3: Polygon3D,
  frame: ModelFrame,
  zShift = 0,
): Polygon3D {
  return poly3.map((ring) =>
    ring.map(([e, n, z]): Coord3D => {
      const [lx, ly] = worldToModelLocal2D(e, n, frame);
      return [lx, ly, z + zShift];
    }),
  );
}

export function listSurroundingBuildingSummaries(
  gkBuildingFeatures: readonly EngineFeature[],
  frame: ModelFrame,
  cfg: PhysicalModelConfig,
  solOverrides?: ShadowOverrides,
): SurroundingBuildingSummary[] {
  const specs: ExistingBuildingSpec[] = extractExistingBuildings(gkBuildingFeatures, solOverrides ?? {});
  const out: SurroundingBuildingSummary[] = [];

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    const feat = gkBuildingFeatures[i];
    const ov = cfg.buildingOverrides[spec.id];
    const demolished = ov?.demolished !== undefined ? ov.demolished : spec.demolished;
    const roofForm: SurroundingRoofForm =
      ov?.roofForm ?? (feat ? parseFeatureRoofForm(feat.properties) : null) ?? 'sadeltak';
    const rawPitch =
      ov?.roofPitchDeg ??
      (feat ? parseFeatureRoofPitch(feat.properties) : null) ??
      (roofForm === 'platt' ? 0 : roofForm === 'pulpettak' ? 15 : 22);
    const roofPitchDeg = roofForm === 'platt' ? 0 : Math.max(0, Math.min(45, rawPitch));
    const ridgeMode: RidgeMode = ov?.ridgeMode ?? 'auto';
    const ridgeAngleDeg = ov?.ridgeAngleDeg ?? 0;
    const hasModelOverride =
      ov?.heightM !== undefined && Number.isFinite(ov.heightM) && ov.heightM > 0;
    const heightM = Math.max(
      0.5,
      hasModelOverride ? (ov?.heightM ?? spec.heightM) : (spec.heightM ?? DEFAULT_EXISTING_BUILDING_HEIGHT_M),
    );
    const isDefaultHeight = hasModelOverride ? false : spec.isDefaultHeight;
    const heightSource: ExistingBuildingHeightSource = hasModelOverride ? 'override' : spec.heightSource;

    let inFrame = false;
    for (const poly of spec.polygons) {
      if (clipPolygonToModelFrame(poly, frame, 'world').length > 0) {
        inFrame = true;
        break;
      }
    }

    out.push({
      id: spec.id,
      label: `B${i + 1}`,
      defaultHeightM: spec.heightM,
      heightM,
      isDefaultHeight,
      isAssumedHeight: isDefaultHeight,
      heightSource,
      roofForm,
      roofPitchDeg,
      ridgeMode,
      ridgeAngleDeg,
      demolished,
      inFrame,
    });
  }
  return out;
}

export function buildPhysicalModelBuildings(
  planLayers: Pick<
    PlanLayersMap,
    'anvandningsomrade' | 'egenskapsomrade' | 'planomrade' | 'egenskapspunkt'
  >,
  gkBuildingFeatures: readonly EngineFeature[],
  terrainGrid: TerrainHeightSampler | null | undefined,
  cfg: PhysicalModelConfig,
  solOverrides?: ShadowOverrides,
): PhysicalModelBuildingMesh[] {
  const frame = computeModelFrame(planLayers, cfg, gkBuildingFeatures);
  const sockelDepthM = Math.max(0.2, Number.isFinite(cfg.sockelDepthM) ? cfg.sockelDepthM : 2);
  const centerGroundZ = terrainGrid ? terrainGrid.sampleZ(0, 0) : 0;
  const fallbackZ = Number.isFinite(centerGroundZ) ? centerGroundZ : 0;

  // Build synthetic grundkarta_hojd points from terrainGrid if available so build3dEnvelope
  // resolves realistic ground elevations even when egenskapspunkt lacks hojd_rh2000.
  const synthHeightPts: EngineFeature[] = [];
  if (terrainGrid) {
    const steps = 6;
    const [minX, minY, maxX, maxY] = frame.localBoundsM;
    for (let ix = 0; ix <= steps; ix++) {
      const lx = minX + ((maxX - minX) * ix) / steps;
      for (let iy = 0; iy <= steps; iy++) {
        const ly = minY + ((maxY - minY) * iy) / steps;
        const z = terrainGrid.sampleZ(lx, ly);
        if (!Number.isFinite(z)) continue;
        const [e, n] = modelLocalToWorld2D(lx, ly, frame);
        synthHeightPts.push({
          fid: null,
          geometry: { type: 'Point', coordinates: [e, n, z] },
          properties: { hojd_m: z },
        });
      }
    }
  }

  const env = build3dEnvelope(
    {
      planomrade: planLayers.planomrade,
      anvandningsomrade: planLayers.anvandningsomrade,
      egenskapsomrade: planLayers.egenskapsomrade,
      egenskapspunkt: planLayers.egenskapspunkt,
      grundkarta_hojd: synthHeightPts,
    },
    {
      defaultGroundZ: fallbackZ,
      includeGables: true,
      includeUnderMark: false,
    },
  );

  // Group envelope3d features into proposal buildings (facade + matching roof)
  interface PropGroup {
    sourceId: string;
    footprintWorld: PcPolygon;
    facadeProps: FeatureProperties;
    roofFeats: Envelope3DFeature[];
  }
  const propGroups: PropGroup[] = [];
  const roofPool: Envelope3DFeature[] = [];

  for (const feat of env.features) {
    if (feat.properties.part_type === 'roof') {
      roofPool.push(feat);
    }
  }

  for (const feat of env.features) {
    const pType = feat.properties.part_type;
    if (pType !== 'facade' && pType !== 'korsmark_accessory') continue;
    const polys = extractPolygons2D(feat.geometry);
    if (polys.length === 0) continue;
    for (const poly of polys) {
      const [rx, ry] = representativePoint2D(poly);
      const matchedRoofs =
        pType === 'facade'
          ? roofPool.filter((rf) => {
              if (rf.properties.source_anvandning_uuid !== feat.properties.source_anvandning_uuid) {
                return false;
              }
              const rPolys = extractPolygons2D(rf.geometry);
              return rPolys.some((rp) => {
                const [crx, cry] = polygonCentroid2D(rp);
                return pointInPolygon2D(crx, cry, poly) || pointInPolygon2D(rx, ry, rp);
              });
            })
          : [];
      propGroups.push({
        sourceId: feat.properties.objekt_uuid || feat.properties.source_anvandning_uuid,
        footprintWorld: poly,
        facadeProps: feat.properties,
        roofFeats: matchedRoofs,
      });
    }
  }

  const meshes: PhysicalModelBuildingMesh[] = [];
  let proposalCounter = 0;

  for (const grp of propGroups) {
    const clippedPolys = clipPolygonToModelFrame(grp.footprintWorld, frame, 'world');
    if (clippedPolys.length === 0) continue;

    for (const localPoly2d of clippedPolys) {
      const pcLocal = sanitizePolygon2D(localPoly2d);
      if (!pcLocal || polygonArea2D(pcLocal) <= 0.05) continue;

      proposalCounter += 1;
      const label = `P${proposalCounter}`;
      const id = `proposal_${proposalCounter}`;
      const stats = sampleFootprintTerrainStats(pcLocal, terrainGrid, fallbackZ);

      const envGroundZ = Number(grp.facadeProps.ground_z_rh2000 ?? fallbackZ);
      const zShift = terrainGrid ? stats.meanZ - envGroundZ : 0;

      const roofForm = mapRoofTypeToSurroundingForm(grp.facadeProps.roof_type as RoofType);
      const roofPitchDeg = Number(grp.facadeProps.roof_pitch_deg ?? 0);
      const envBaseZ = Number(grp.facadeProps.base_z_m ?? envGroundZ) + zShift;
      const envTopZ = Number(grp.facadeProps.top_z_m ?? envGroundZ + 9) + zShift;
      const ridgeZRaw =
        grp.roofFeats.length > 0
          ? Math.max(...grp.roofFeats.map((r) => Number(r.properties.top_z_m ?? envTopZ) + zShift))
          : envTopZ;

      const baseZ = Math.min(envBaseZ, stats.minZ - sockelDepthM);
      const ridgeZ = Math.max(baseZ + 0.5, ridgeZRaw);
      const eavesZ =
        roofForm === 'platt' || roofPitchDeg <= 0
          ? ridgeZ
          : Math.max(baseZ + 0.5, Math.min(ridgeZ, envTopZ));

      const heightM = Math.max(0.5, ridgeZ - stats.meanZ);
      const wasClipped =
        clippedPolys.length > 1 ||
        Math.abs(polygonArea2D(pcLocal) - polygonArea2D(grp.footprintWorld)) > 0.5;

      let roof3d: Polygon3D[];
      let walls3d: Polygon3D[];
      let bottom3d: Polygon3D[];
      let faces3d: Polygon3D[];

      if (!wasClipped && grp.roofFeats.length > 0 && roofForm !== 'platt') {
        const transformedRoofs: Polygon3D[] = [];
        for (const rf of grp.roofFeats) {
          if (rf.geometry?.type === 'MultiPolygonZ') {
            for (const p3 of rf.geometry.coordinates) {
              transformedRoofs.push(transformPolygon3DToLocal(p3, frame, zShift));
            }
          }
        }
        if (transformedRoofs.length > 0) {
          roof3d = transformedRoofs;
          walls3d = buildWallsToRoof3d(pcLocal, roof3d, baseZ, eavesZ);
          bottom3d = buildBottomCap3d(pcLocal, baseZ);
          faces3d = [...walls3d, ...roof3d, ...bottom3d];
        } else {
          const solid = buildBuildingSolidFromFootprint(
            pcLocal,
            baseZ,
            eavesZ,
            ridgeZ,
            roofForm,
            principalMrrFrame(pcLocal),
          );
          ({ roof3d, walls3d, bottom3d, faces3d } = solid);
        }
      } else {
        const solid = buildBuildingSolidFromFootprint(
          pcLocal,
          baseZ,
          eavesZ,
          ridgeZ,
          roofForm,
          principalMrrFrame(pcLocal),
        );
        ({ roof3d, walls3d, bottom3d, faces3d } = solid);
      }

      meshes.push({
        id,
        sourceId: grp.sourceId || id,
        label,
        kind: 'proposal',
        footprintLocalM: toPolygon2D(pcLocal),
        terrainMinZ: roundTo(stats.minZ, 3),
        terrainMeanZ: roundTo(stats.meanZ, 3),
        terrainMaxZ: roundTo(stats.maxZ, 3),
        baseZ: roundTo(baseZ, 3),
        eavesZ: roundTo(eavesZ, 3),
        ridgeZ: roundTo(ridgeZ, 3),
        heightM: roundTo(heightM, 3),
        isDefaultHeight: false,
        isAssumedHeight: false,
        heightSource: 'attribute',
        roofForm,
        roofPitchDeg: roundTo(roofPitchDeg, 2),
        ridgeMode: 'auto',
        ridgeAngleDeg: 0,
        faces3d,
        walls3d,
        roof3d,
        bottom3d,
      });
    }
  }

  // Build surrounding buildings from grundkarta features
  const existingSpecs = extractExistingBuildings(gkBuildingFeatures, solOverrides ?? {});
  let surroundingCounter = 0;

  for (let i = 0; i < existingSpecs.length; i++) {
    const spec = existingSpecs[i];
    const feat = gkBuildingFeatures[i];
    const ov = cfg.buildingOverrides[spec.id];
    const demolished = ov?.demolished !== undefined ? ov.demolished : spec.demolished;
    if (demolished) continue;

    const roofForm: SurroundingRoofForm =
      ov?.roofForm ?? (feat ? parseFeatureRoofForm(feat.properties) : null) ?? 'sadeltak';
    const rawPitch =
      ov?.roofPitchDeg ??
      (feat ? parseFeatureRoofPitch(feat.properties) : null) ??
      (roofForm === 'platt' ? 0 : roofForm === 'pulpettak' ? 15 : 22);
    const roofPitchDeg = roofForm === 'platt' ? 0 : Math.max(0, Math.min(45, rawPitch));
    const ridgeMode: RidgeMode = ov?.ridgeMode ?? 'auto';
    const ridgeAngleDeg = Number.isFinite(ov?.ridgeAngleDeg) ? (ov?.ridgeAngleDeg ?? 0) : 0;
    const hasModelOverride =
      ov?.heightM !== undefined && Number.isFinite(ov.heightM) && ov.heightM > 0;
    const heightM = Math.max(
      0.5,
      hasModelOverride ? (ov?.heightM ?? spec.heightM) : spec.heightM,
    );
    const isDefaultHeight = hasModelOverride ? false : spec.isDefaultHeight;
    const heightSource: ExistingBuildingHeightSource = hasModelOverride ? 'override' : spec.heightSource;

    const clippedPieces: PcPolygon[] = [];
    for (const polyWorld of spec.polygons) {
      for (const clipped of clipPolygonToModelFrame(polyWorld, frame, 'world')) {
        const clean = sanitizePolygon2D(clipped);
        if (clean && polygonArea2D(clean) > 0.05) {
          clippedPieces.push(clean);
        }
      }
    }
    if (clippedPieces.length === 0) continue;

    for (let pIdx = 0; pIdx < clippedPieces.length; pIdx++) {
      const pcLocal = clippedPieces[pIdx];
      surroundingCounter += 1;
      const label = `B${surroundingCounter}`;
      const meshId = clippedPieces.length === 1 ? spec.id : `${spec.id}#${pIdx + 1}`;
      const stats = sampleFootprintTerrainStats(pcLocal, terrainGrid, fallbackZ);

      // Anchor flat bottom firmly below lowest terrain point under the footprint,
      // and measure building height cleanly from mean ground level without slope inflation.
      const baseZ = stats.minZ - sockelDepthM;
      const eavesZ = stats.meanZ + heightM;
      const ridgeFrame = resolveRidgeFrame(pcLocal, ridgeMode, ridgeAngleDeg);

      let rise = 0;
      if (roofForm !== 'platt' && roofPitchDeg > 0) {
        const spanHalfW =
          pcLocal.length > 1
            ? resolveCourtyardSpan(pcLocal, roofForm)
            : roofForm === 'pulpettak'
              ? 2 * ridgeFrame.halfW
              : ridgeFrame.halfW;
        const rawRise = Math.tan((roofPitchDeg * Math.PI) / 180) * Math.max(spanHalfW, 0.5);
        const capRise = Math.max(12, spanHalfW * 1.1);
        rise = Math.min(rawRise, capRise);
      }
      const ridgeZ = eavesZ + rise;

      const solid = buildBuildingSolidFromFootprint(
        pcLocal,
        baseZ,
        eavesZ,
        ridgeZ,
        roofForm,
        ridgeFrame,
      );

      meshes.push({
        id: meshId,
        sourceId: spec.id,
        label,
        kind: 'surrounding',
        footprintLocalM: toPolygon2D(pcLocal),
        terrainMinZ: roundTo(stats.minZ, 3),
        terrainMeanZ: roundTo(stats.meanZ, 3),
        terrainMaxZ: roundTo(stats.maxZ, 3),
        baseZ: roundTo(baseZ, 3),
        eavesZ: roundTo(eavesZ, 3),
        ridgeZ: roundTo(ridgeZ, 3),
        heightM: roundTo(heightM, 3),
        isDefaultHeight,
        isAssumedHeight: isDefaultHeight,
        heightSource,
        roofForm,
        roofPitchDeg: roundTo(roofPitchDeg, 2),
        ridgeMode,
        ridgeAngleDeg: roundTo(ridgeAngleDeg, 2),
        faces3d: solid.faces3d,
        walls3d: solid.walls3d,
        roof3d: solid.roof3d,
        bottom3d: solid.bottom3d,
      });
    }
  }

  return meshes;
}
