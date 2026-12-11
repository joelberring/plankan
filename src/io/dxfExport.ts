/**
 * Pure TypeScript ASCII DXF (R2000 / AC1015) exporter for Swedish Detaljplan (`Plankarta`).
 *
 * Exports legal plan layers (`DP_PLANOMRADE`, `DP_ANVANDNING`, `DP_EGENSKAP_OMRADE`,
 * `DP_EGENSKAP_LINJE`, `DP_EGENSKAP_PUNKT`, `DP_ADMINISTRATIV`, `DP_TEXT`) plus optional
 * 3D maximum building envelope (`DP_BYGGRATT_3D`) and optional illustrations (`DP_ILLUSTRATION_*`)
 * in SWEREF 99 meters (`$INSUNITS = 6`), compatible with AutoCAD, Focus, Topocad, QGIS, and `src/io/dxf.ts`.
 */

export {
  DXF_LAYER_ADMINISTRATIV,
  DXF_LAYER_ANVANDNING,
  DXF_LAYER_BYGGRATT_3D,
  DXF_LAYER_EGENSKAP_LINJE,
  DXF_LAYER_EGENSKAP_OMRADE,
  DXF_LAYER_EGENSKAP_PUNKT,
  DXF_LAYER_ILLUSTRATION_LINJE,
  DXF_LAYER_ILLUSTRATION_PUNKT,
  DXF_LAYER_ILLUSTRATION_YTA,
  DXF_LAYER_PLANOMRADE,
  DXF_LAYER_TEXT,
  type DxfExportOptions,
} from './dxfExp/constants';
export { exportPlanToDxfString } from './dxfExp/exporter';
