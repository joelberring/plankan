/**
 * Shared constants and types for Physical Architectural Model ("Fysisk modell") exports.
 */

import type { PavingCardboardCutout } from '../../engine/pavingCutout';
import type {
  ModelFrame,
  PhysicalModelBuildingMesh,
  PhysicalModelConfig,
} from '../../engine/physicalModel';
import type {
  ModelWorkspacePresetId,
  ModelWorkspaceSpec,
  TerrainMesh3D,
  TerrainSliceLevel,
} from '../../engine/terrainSlices';
import type { PlanMetadata } from '../../engine/types';

export const MODEL_DXF_LAYER_CUT = 'CUT';
export const MODEL_DXF_LAYER_SCORE_NEXT = 'SCORE_NEXT';
export const MODEL_DXF_LAYER_SCORE_HUS = 'SCORE_HUS';
export const MODEL_DXF_LAYER_LABEL = 'LABEL';
export const MODEL_DXF_LAYER_MILL_KANTSTEN = 'MILL_KANTSTEN';
export const MODEL_DXF_LAYER_MILL_DETALJ = 'MILL_DETALJ';
export const MODEL_DXF_LAYER_REF = 'REF';

export interface TerrainSlicesExportOptions {
  readonly layout?: 'sheets' | 'levels';
  readonly levelIndex?: number;
  readonly gapMm?: number;
  readonly columns?: number;
  readonly workspace?: Partial<ModelWorkspaceSpec> | ModelWorkspacePresetId;
}

export interface PaginatedSheetFile {
  readonly sheetNumber: number;
  readonly filename: string;
  readonly content: string;
}

export interface PaginatedExportResult {
  readonly sheets: readonly PaginatedSheetFile[];
  readonly workspaceWidthMm: number;
  readonly workspaceHeightMm: number;
  readonly oversizedParts: readonly string[];
  readonly warning: string | null;
}

export interface PhysicalModelZipInput {
  readonly buildings: readonly PhysicalModelBuildingMesh[];
  readonly terrainSlices: readonly TerrainSliceLevel[];
  readonly terrainMesh: TerrainMesh3D;
  readonly pavingCutout: PavingCardboardCutout;
  readonly frame: ModelFrame;
  readonly cfg: PhysicalModelConfig;
  readonly meta?: PlanMetadata | null;
  readonly workspace?: Partial<ModelWorkspaceSpec> | ModelWorkspacePresetId;
  readonly warnings?: readonly string[];
}
