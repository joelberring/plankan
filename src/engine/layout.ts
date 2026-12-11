/**
 * Print sheet layout geometry, scale selection, and sheet model builder.
 *
 * Barrel module preserving all public exports across `lay/*` submodules.
 */

export {
  PAGE_SIZES_MM,
  STANDARD_SCALES,
  type BoxRect,
  type CoordCrossLabel,
  type LayoutConfig,
  type SheetBoxMap,
  type SheetLayoutConfig,
  type SheetModel,
  type TextMeasureOptions,
  type TextMeasurer,
} from './lay/types';

export {
  chooseBestScale,
  computeLayoutGeometry,
  computeOverviewExtent,
  computeSbkGeometry,
  gridIntervalM,
  pageDimensionsMm,
  scalebarParams,
} from './lay/geometry';

export {
  buildSheetModel,
  computePlanRawBounds,
  measureUpplysningarHeightMm,
  resolveEffectiveScale,
  selectCoordCrossLabel,
  wrapParagraphLines,
} from './lay/sheetModel';
