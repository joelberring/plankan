/**
 * NGP v4.1 Detaljplan GeoJSON importer (`application/vnd.lm.detaljplan.v4+json`).
 *
 * Parses `detaljplan_ngp_v4.geojson` (and compatible NGP v4.1 GeoJSON payloads),
 * reprojects coordinates via `sweref.ts` (`proj4` / Gauss–Krüger, always_xy),
 * restores catalog UUIDs from `BoverketCatalog`, syncs 1-to-1 `planbestammelser`,
 * and builds a complete `GpkgDocument` ready for Step 1 `Underlag` and `validateDetaljplan`.
 */

export type { NgpImportOptions, NgpImportResult } from './ngp/types';
export { importDetaljplanNgpV4 } from './ngp/importer';
