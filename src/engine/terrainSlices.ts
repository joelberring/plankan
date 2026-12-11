/**
 * Pure TypeScript terrain DEM grid, 1 m foam-board contour slices (`CUT` + `SCORE_NEXT`),
 * and watertight 3D terrain mesh (`stepped` / `smooth`) engine (zero DOM imports, zero `any`).
 *
 * Barrel module preserving all public exports across specialized `terrain/*` submodules.
 */

export {
  MAX_RECOMMENDED_SLICES,
  MIN_SLICE_PIECE_AREA_MM2,
  MODEL_WORKSPACE_PRESETS,
  type CutoutWorkspaceCheckResult,
  type ExtractTerrainSlicesOptions,
  type ModelWorkspacePresetId,
  type ModelWorkspaceSpec,
  type PaginatedSliceSheet,
  type SheetSlicePlacement,
  type SliceLimitExceededInfo,
  type TerrainDemDiagnostics,
  type TerrainDemGrid,
  type TerrainMesh3D,
  type TerrainMeshWatertightSummary,
  type TerrainSliceExtractionResult,
  type TerrainSliceLevel,
  type WorkspacePaginationResult,
} from './terrain/types';

export {
  buildTerrainDemGrid,
  sampleTerrainZ,
} from './terrain/demGrid';

export {
  computeEstimatedSliceCount,
  computeSuggestedContourStepM,
  extractTerrainSlices,
  extractTerrainSlicesWithStatus,
} from './terrain/slices';

export {
  checkCutoutFitsWorkspace,
  paginateTerrainSlicesToSheets,
  resolveModelWorkspace,
} from './terrain/workspace';

export {
  buildTerrainMesh3d,
  validateTerrainMeshWatertight,
} from './terrain/mesh3d';
