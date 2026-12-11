import type {
  PageFormat,
  PageOrientation,
  PlanProject,
  SectionMode,
} from '../../engine';

export const PT_TO_MM = 25.4 / 72.0;
export const LEGAL_SOURCE_TEXT = 'Källa: Boverket, Planbestämmelsekatalogen';
export const ILLUSTRATIVE_DISCLAIMER = 'Ej juridiskt bindande illustration';

export interface SectionRenderOptions {
  readonly mode?: SectionMode;
  readonly horizontalScale?: number | 'auto';
  readonly verticalScale?: number;
  readonly project?: PlanProject | null;
  readonly pageFormat?: PageFormat;
  readonly orientation?: PageOrientation;
  readonly profileId?: string;
  readonly pxPerMm?: number;
  readonly showGrid?: boolean;
  readonly showDimensions?: boolean;
  readonly showLegend?: boolean;
  readonly showKeymap?: boolean;
}
