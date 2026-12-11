/**
 * Pure TypeScript architectural & legal cross-section engine (zero DOM/browser APIs).
 *
 * Barrel module preserving all public exports across `sec/*` submodules.
 * Slices Boverket legal 3D building envelopes (`build3dEnvelope`), prickmark/korsmark/under_mark
 * provisions, existing grundkarta buildings (`extractExistingBuildings`), terrain elevation, and
 * illustrative context (roads, sidewalks, parks, trees, scale figures) along any SWEREF 99 line A–A'.
 */

export type {
  ComputeSectionProfileOptions,
  SectionBuildingCut,
  SectionCutKind,
  SectionGroundSample,
  SectionGrundkartaInput,
  SectionGrundkartaLayerInput,
  SectionHeightPoint,
  SectionLegalEnvelopeSpan,
  SectionLineDef,
  SectionMode,
  SectionProfile,
  SectionSpanKind,
} from './sec/types';

export { computeDefaultSectionLine } from './sec/defaultLine';
export { computeSectionProfile } from './sec/profile';
