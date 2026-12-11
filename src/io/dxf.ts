/**
 * Pure TypeScript ASCII DXF parser & Stockholm Grundkarta classifier for Planverktyget (F5).
 *
 * Adapted from O-Tid (`github.com/joelberring/otid @ c6f5ef58f8c4adc9ffede75917c770ccf2454b8a`, MIT):
 * - `packages/map-revision/src/vector-parse.ts`
 * - `packages/map-revision/src/dxf-curves.ts`
 * - `packages/map-revision/src/vector-import.ts`
 * - `packages/map-revision/src/stockholm-layers.ts`
 *
 * Extended with BLOCK/INSERT expansion, TEXT/MTEXT extraction, Windows-1252 decoding fallback,
 * <= 0.005 m default arc sagitta with original arc metadata preserved, Stockholm Grundkarta
 * classification (`gk_*`), and optional SWEREF 99 / RT 90 CRS reprojection via `sweref.ts`.
 */

export {
  DEFAULT_ARC_MAX_SAGITTA_M,
  DxfParseError,
  GRUNDKARTA_GROUP_TABLES,
  type DxfParseOptions,
  type GrundkartaGroupTable,
  type GrundkartaImportResult,
  type GrundkartaLayerImportSummary,
  type ParsedArcInfo,
} from './dxf/types';
export { classifyDxfLayerToGrundkarta, isStockholmDxfLayer } from './dxf/classify';
export { arcSteps, bulgedPoints, evaluateBSpline } from './dxf/curves';
export { parseDxfToGrundkarta } from './dxf/parser';
