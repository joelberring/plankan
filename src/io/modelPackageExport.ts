/**
 * Physical Architectural Model ("Fysisk modell") CAD, SVG, 1:1 PDF, Assembly Key PDF,
 * and complete `.zip` package exporter.
 *
 * - DXF exports (`R2000 / AC1015`) strictly use `$INSUNITS = 4` (millimeters) and
 *   `$MEASUREMENT = 1` (metric).
 * - SVG exports use explicit millimeter `width`/`height` and `viewBox` with North pointing UP.
 * - PDF exports use `pdf-lib` + Arimo TTF subsetting (`PdfBackend`).
 * - ZIP packaging uses `fflate.zipSync`.
 */

export {
  MODEL_DXF_LAYER_CUT,
  MODEL_DXF_LAYER_LABEL,
  MODEL_DXF_LAYER_MILL_DETALJ,
  MODEL_DXF_LAYER_MILL_KANTSTEN,
  MODEL_DXF_LAYER_REF,
  MODEL_DXF_LAYER_SCORE_HUS,
  MODEL_DXF_LAYER_SCORE_NEXT,
  type PaginatedExportResult,
  type PaginatedSheetFile,
  type PhysicalModelZipInput,
  type TerrainSlicesExportOptions,
} from './modelPkg/types';
export {
  exportTerrainSlicesDxf,
  exportTerrainSlicesPaginatedDxf,
  exportTerrainSlicesPaginatedSvg,
  exportTerrainSlicesSvg,
} from './modelPkg/terrainSlicesExport';
export {
  exportPavingCardboardDxf,
  exportPavingCardboardPaginatedDxf,
  exportPavingCardboardPaginatedSvg,
  exportPavingCardboardPdf,
  exportPavingCardboardSvg,
} from './modelPkg/pavingExport';
export { exportAssemblyKeyPdf } from './modelPkg/assemblyKeyPdf';
export { exportPhysicalModelZip } from './modelPkg/zipPackage';
