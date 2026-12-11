/**
 * Architectural & legal cross-section sheet renderer & exporter:
 * - HTML5 Canvas (`renderSectionCanvas`)
 * - Pure vector SVG (`exportSectionSvg`)
 * - PNG bytes (`exportSectionPngBytes`)
 * - Vector PDF via `pdf-lib` (`exportSectionPdfBytes`)
 *
 * Barrel module preserving all public exports across `sec/*` submodules.
 */

export type { SectionRenderOptions } from './sec/types';
export {
  SECTION_AUTO_SCALES,
  computeSectionSheetScale,
  renderSectionSheetToPainter,
  resolveSectionHorizontalScale,
} from './sec/renderSheet';
export {
  exportSectionPdfBytes,
  exportSectionPngBytes,
  exportSectionSvg,
  renderSectionCanvas,
} from './sec/exporters';
