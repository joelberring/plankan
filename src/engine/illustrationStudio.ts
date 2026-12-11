/**
 * Pure TypeScript domain model, German/Nordic architectural themes, geometry helpers,
 * serialization, auto-greenery population, and hit-testing for Illustrationsplan Studio.
 *
 * Barrel module preserving all public exports across `illStudio/*` submodules.
 * Strictly DOM-free, no console logging, zero `any`. Never touches `illustration.ts`
 * golden parity or legal NGP/Plankarta layers.
 */

export {
  DEFAULT_STUDIO_STYLE_ID,
  STUDIO_AREA_MATERIALS,
  STUDIO_DETAIL_KIND_LABELS,
  STUDIO_DOCUMENT_VERSION,
  STUDIO_HATCH_LABELS,
  STUDIO_LINE_KIND_LABELS,
  STUDIO_TEXT_STYLE_LABELS,
  STUDIO_TREE_KIND_LABELS,
  listStudioAreaMaterials,
  type AutoPopulateInputLayers,
  type IllustrationStudioDocument,
  type NewStudioStyleId,
  type StudioAreaItem,
  type StudioAreaMaterial,
  type StudioAreaMaterialSpec,
  type StudioCaptionConfig,
  type StudioDetailItem,
  type StudioDetailKind,
  type StudioHatchPattern,
  type StudioItemCategory,
  type StudioLayoutMode,
  type StudioLineItem,
  type StudioLineKind,
  type StudioResolvedTheme,
  type StudioSelectionHit,
  type StudioShadowConfig,
  type StudioStyleGroup,
  type StudioStyleId,
  type StudioStylePreset,
  type StudioTextItem,
  type StudioTextStyle,
  type StudioTreeItem,
  type StudioTreeKind,
} from './illStudio/types';

export {
  STUDIO_STYLE_PRESETS,
  isStudioStyleId,
  listStudioStylePresets,
  normalizeStudioStyleId,
  resolveStudioTheme,
} from './illStudio/themes';

export {
  createDefaultStudioDocument,
  defaultStudioCaptionTitle,
  parseStudioDocument,
  serializeStudioDocument,
} from './illStudio/studioDoc';

export {
  autoPopulateStudioGreenery,
  computeDirectionalShadowVector,
  generateAlleyTrees,
} from './illStudio/greenery';

export {
  extractStudioAreaRingAsEngineFeature,
  hitTestStudioItem,
  listAllStudioFeatureIds,
} from './illStudio/hitTest';
