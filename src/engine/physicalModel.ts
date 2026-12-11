/**
 * Pure TypeScript 3D physical architectural model engine (zero DOM imports, zero `any`).
 *
 * Barrel module preserving all public exports across specialized `pm/*` submodules.
 */

export {
  createDefaultPhysicalModelConfig,
  type ModelFrame,
  type PhysicalModelBuildingMesh,
  type PhysicalModelConfig,
  type PhysicalModelScale,
  type RidgeMode,
  type StlLayoutMode,
  type SurroundingBuildingOverride,
  type SurroundingBuildingSummary,
  type SurroundingRoofForm,
  type TerrainHeightSampler,
  type TerrainSurfaceMode,
} from './pm/types';

export {
  clipPolygonToModelFrame,
  clipPolylineToModelFrame,
  computeModelFrame,
  localMToSheetMm,
  modelLocalToWorld2D,
  worldToModelLocal2D,
} from './pm/frame';

export {
  buildPhysicalModelBuildings,
  listSurroundingBuildingSummaries,
} from './pm/buildings';
