/**
 * Offline binary DWG parser & Stockholm Grundkarta classifier for Planverktyget (F8).
 *
 * Powered by GNU LibreDWG WASM (`@mlightcad/libredwg-web`, GPL-3.0) instantiated 100 %
 * offline via `createModule({ wasmBinary, print: () => {}, printErr: () => {} })` +
 * `LibreDwg.createByWasmInstance(wasmInstance)` with zero network calls (`fetch` / `locateFile`).
 *
 * Reuses Stockholm Grundkarta classification (`classifyDxfLayerToGrundkarta`), adaptive curve
 * tessellation (`arcSteps`, `bulgedPoints`, `evaluateBSpline` with `DEFAULT_ARC_MAX_SAGITTA_M = 0.005 m`
 * and preserved arc metadata) from `src/io/dxf.ts` and SWEREF 99 / RT 90 reprojection from
 * `src/engine/sweref.ts`.
 */

export { DwgParseError, isDwgBytes } from './dwg/types';
export { convertDwgDatabaseToGrundkarta, parseDwgToGrundkarta } from './dwg/parser';
