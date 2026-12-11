/**
 * Shared types and constants for terrain DEM grids, foam-board contour slices,
 * workspace pagination, and watertight 3D terrain meshes.
 */

import type { ModelFrame, TerrainHeightSampler } from '../pm/types';
import type { Coord2D, Polygon2D } from '../types';

export const MIN_SLICE_PIECE_AREA_MM2 = 12.0;
export const MAX_RECOMMENDED_SLICES = 40;

export type ModelWorkspacePresetId = '600x300' | '900x600' | '1200x900' | 'custom';

export interface ModelWorkspaceSpec {
  readonly presetId?: ModelWorkspacePresetId;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly marginMm?: number;
  readonly gapMm?: number;
}

export const MODEL_WORKSPACE_PRESETS: Readonly<
  Record<
    Exclude<ModelWorkspacePresetId, 'custom'>,
    {
      readonly id: Exclude<ModelWorkspacePresetId, 'custom'>;
      readonly label: string;
      readonly widthMm: number;
      readonly heightMm: number;
    }
  >
> = {
  '600x300': { id: '600x300', label: '600 × 300 mm', widthMm: 600, heightMm: 300 },
  '900x600': { id: '900x600', label: '900 × 600 mm', widthMm: 900, heightMm: 600 },
  '1200x900': { id: '1200x900', label: '1 200 × 900 mm', widthMm: 1200, heightMm: 900 },
};

export interface TerrainDemDiagnostics {
  readonly minZ: number;
  readonly maxZ: number;
  readonly spanM: number;
  readonly maxFrameDimM: number;
  readonly gradientPer300M: number;
  readonly unreasonableSpanWarning: string | null;
  readonly rejectedOutliersCount: number;
  readonly clippedMarginM: number;
}

export interface TerrainDemGrid extends TerrainHeightSampler {
  readonly frame: ModelFrame;
  readonly cols: number;
  readonly rows: number;
  readonly cellSizeXM: number;
  readonly cellSizeYM: number;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly heights: Float64Array;
  readonly minZ: number;
  readonly maxZ: number;
  readonly spanM: number;
  readonly hasTerrainData: boolean;
  readonly sampleCount: number;
  readonly rejectedOutliersCount: number;
  readonly unreasonableSpanWarning: string | null;
  readonly diagnostics: TerrainDemDiagnostics;
}

export interface SliceLimitExceededInfo {
  readonly count: number;
  readonly max: number;
  readonly suggestedStepM: number;
  readonly message: string;
}

export interface TerrainSliceExtractionResult {
  readonly slices: TerrainSliceLevel[];
  readonly estimatedCount: number;
  readonly sliceLimitExceeded: SliceLimitExceededInfo | null;
}

export interface ExtractTerrainSlicesOptions {
  readonly force?: boolean;
  readonly maxSlices?: number;
}

export interface SheetSlicePlacement {
  readonly slice: TerrainSliceLevel;
  readonly oxMm: number;
  readonly oyMm: number;
  readonly topYMm: number;
}

export interface PaginatedSliceSheet {
  readonly sheetIndex: number;
  readonly sheetNumber: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly placements: readonly SheetSlicePlacement[];
}

export interface WorkspacePaginationResult {
  readonly workspaceWidthMm: number;
  readonly workspaceHeightMm: number;
  readonly marginMm: number;
  readonly sheets: readonly PaginatedSliceSheet[];
  readonly oversizedParts: readonly string[];
  readonly warning: string | null;
}

export interface CutoutWorkspaceCheckResult {
  readonly fits: boolean;
  readonly workspaceWidthMm: number;
  readonly workspaceHeightMm: number;
  readonly marginMm: number;
  readonly oversizedParts: readonly string[];
  readonly warning: string | null;
}

export interface TerrainSliceLevel {
  readonly zLevelM: number;
  readonly sliceIndex: number;
  readonly thicknessMm: number;
  readonly cutPolygonsMm: readonly Polygon2D[];
  readonly scoreNextPolygonsMm: readonly Polygon2D[];
  readonly scoreBuildingFootprintsMm: readonly Polygon2D[];
  readonly labelPosMm: Coord2D | null;
  readonly registrationMarksMm: readonly Coord2D[];
}

export interface TerrainMesh3D {
  readonly mode: 'stepped' | 'smooth';
  readonly minZ: number;
  readonly maxZ: number;
  readonly baseZ: number;
  readonly boundsLocalM: readonly [number, number, number, number];
  /** Non-indexed triangle vertices `[x0,y0,z0, ...]` in model-local meters. */
  readonly positionsM: Float32Array;
  /** Outward unit normals matching `positionsM`. */
  readonly normalsM: Float32Array;
  readonly triangleCount: number;
}

export interface TerrainMeshWatertightSummary {
  readonly triangleCount: number;
  readonly openEdges: number;
  readonly nonManifoldEdges: number;
  readonly isWatertight: boolean;
}
