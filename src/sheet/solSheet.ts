/**
 * Vector Solstudie (Solar & Vector Shadow Study) Canvas 2D & PDF exporter.
 *
 * Barrel module preserving all public exports across `sol/*` submodules.
 */

export type { SolstudieSheetOptions, SunHoursSheetOptions } from './sol/types';
export {
  exportSolstudiePdfBytes,
  renderSolstudieSheetToCanvas,
  renderSolstudieSheetToPainter,
} from './sol/solstudieRender';
export {
  exportSunHoursPdfBytes,
  renderSunHoursSheetToCanvas,
  renderSunHoursSheetToPainter,
} from './sol/sunHoursRender';
