export type {
  CadOverlayBoundaryEdge,
  CadOverlayDeleteTarget,
  CadOverlayGap,
  CadOverlayGuide,
  CadOverlayIllustrationLine,
  CadOverlayIllustrationText,
  CadOverlayInput,
  CadOverlaySelectionBox,
  CadOverlaySnapMarker,
  CadOverlayVertexHandle,
  CanonicalBoundaryTier,
  GrundkartaLayerRenderItem,
  LabelPositionOverrides,
  MapRenderInput,
  MapViewport,
  PlacedPlanLabel,
  RenderIllustrationOptions,
  ResolvedBoundaryPolyline,
  ResolvedPlanBoundaries,
  WorldBBox,
} from './map/types';

export {
  MAP_SCALE_CHOICES,
  chooseMapFitScale,
  computeGeometryWorldBBox,
  computePlanBounds,
  computeRobustGrundkartaBounds,
  paperMmToWorld,
  visibleWorldExtent,
  worldToPaperMm,
} from './map/geometry';

export { getFilteredGkSublayerFeatures, renderGrundkarta } from './map/grundkarta';
export { computePlacedPlanLabels } from './map/planLabels';
export { BOUNDARY_PRIORITY_ORDER, resolveCanonicalBoundaryPolylines } from './map/boundaries';
export { renderCadOverlayToPainter } from './map/cadOverlay';
export { renderIllustrationsplanToPainter } from './map/illustrationsplan';
export { renderMapToPainter } from './map/renderMap';
