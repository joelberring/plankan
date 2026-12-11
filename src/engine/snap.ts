/**
 * CAD snapping engine (all 9 snap modes) + Smart Guides + Edge Following.
 *
 * Barrel module preserving all public exports across `snap/*` submodules.
 */

export {
  ALL_SNAP_MODES,
  GRID_STEP_OPTIONS_M,
  OSNAP_TOGGLE_MODES,
  POLAR_STEP_OPTIONS,
  SNAP_MODE_LABELS_SV,
  type IndexedCenter,
  type IndexedQuadrant,
  type IndexedSegment,
  type IndexedVertex,
  type OtrackHit,
  type OtrackPoint,
  type OtrackQueryOptions,
  type PolarOrthoOptions,
  type PolarOrthoResult,
  type PolarStepDeg,
  type SmartGuideOptions,
  type SmartGuideSnap,
  type SnapHit,
  type SnapIndex,
  type SnapMode,
  type SnapQueryOptions,
  type SnapTargetRef,
} from './snap/types';

export { buildSnapIndex } from './snap/indexBuilder';
export { findBestSnap } from './snap/findBestSnap';
export {
  computeMidBetweenTwoPoints,
  computeOtrackSnap,
  computePolarOrOrthoSnap,
  followEdgePath,
} from './snap/tracking';
export { computeSmartGuideSnap } from './snap/smartGuide';
