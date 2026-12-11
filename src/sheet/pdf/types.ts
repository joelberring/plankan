import type { SectionLineDef } from '../../engine';
import type { LabelPositionOverrides } from '../../render/mapView';

export const PT_TO_MM = 25.4 / 72.0;

export interface SheetRenderExtras {
  readonly sectionLines?: readonly SectionLineDef[];
  readonly showSectionLines?: boolean;
  readonly show3dInset?: boolean;
  readonly inset3dPngBytes?: Uint8Array;
  readonly inset3dImage?: HTMLImageElement | HTMLCanvasElement;
}

export interface SheetRenderOptions extends SheetRenderExtras {
  readonly showGrid?: boolean;
  readonly showGridLabels?: boolean;
  readonly showPlanLabels?: boolean;
  readonly showGrundkartaLabels?: boolean;
  readonly labelPositions?: LabelPositionOverrides;
}
