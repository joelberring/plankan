/**
 * Pure TypeScript Key Figures & Affected Properties engine for Swedish detaljplaner (R2.1).
 *
 * Barrel module preserving all public exports across `keyFig/*` submodules.
 */

export type {
  AffectedPropertyRow,
  KeyFiguresInputLayers,
  KeyFiguresOptions,
  PlanKeyFiguresReport,
  UsageAreaBreakdown,
} from './keyFig/types';

export { computePlanKeyFigures } from './keyFig/compute';

export {
  formatKeyFiguresClipboardTable,
  formatKeyFiguresCsv,
} from './keyFig/formatters';
