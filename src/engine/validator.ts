/**
 * Pure TypeScript PBL / NGP v4.1 topology and provision validator.
 *
 * Barrel module preserving all public exports across `val/*` submodules.
 */

export type {
  ValidationInputLayers,
  ValidationIssue,
  ValidationReport,
  ValidationSeverity,
  ValidationSummary,
} from './val/types';

export { validateDetaljplan } from './val/validateDetaljplan';

export {
  gpkgLayersToEngineLayers,
  type GenericGeometryLike,
} from './val/normalizeLayers';
