/**
 * CAD geometric operations & AutoCAD-style numeric input parser in float64 meters.
 *
 * Barrel module preserving all public exports across specialized `cad/*` submodules.
 */

export {
  offsetEdgeChains,
  parallelOffsetPolyline,
  stitchPolylinesForOffset,
  type OffsetSideOrDirection,
} from './cad/offset';

export {
  buildThreeClickRectangle,
  measurePath,
  parseCadNumericInput,
  type CadNumericParseResult,
  type MeasureResult,
  type MeasureSegment,
} from './cad/numeric';

export {
  buildCircleFromCenterEdge,
  buildThreePointArc,
  DEFAULT_CAD_ARC_SAGITTA_M,
  type ArcBuildFailure,
  type ArcBuildResult,
  type ArcBuildSuccess,
} from './cad/arcs';

export {
  chamferEdges,
  filletEdges,
  type ChamferResult,
  type FilletResult,
} from './cad/cornerJoin';

export {
  buildPlanBoundaryFromUseAreas,
  fillOverArea,
  mergeAdjacentFaces,
  splitAreaWithLine,
  splitEdgeAtPoint,
  trimOrExtendEdge,
  type MergeFacesResult,
  type PlanBoundaryFromUsesResult,
} from './cad/graphOps';

export {
  previewTransformedCoords,
  transformCoord2D,
  transformGraphTarget,
  type TransformResult,
  type TransformSpec,
  type TransformTarget,
} from './cad/transform';

export { verticalRangesOverlap } from './cad/shared';

export {
  applyProvisionToCell,
  findInteriorPointInFace,
  getOverlappingFacesAtPoint,
  getOverlappingFacesForFace,
  inspectCellProvisions,
  provisionPropertiesSignature,
  type ApplyProvisionCellResult,
  type CellInspectionResult,
  type CellStampAction,
  type OverlappingFaceSummary,
} from './cad/provisionStamp';

export {
  extractPolylinesFromCadFeatures,
  extractPolylinesFromCadLayer,
  findNearestCadFeature,
  type CadLayerExtractionResult,
  type CadPickHit,
} from './cad/cadPick';
