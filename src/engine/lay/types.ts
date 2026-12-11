import type {
  PageFormat,
  PageOrientation,
  SectionLineDef,
} from '../types';
import type {
  SbkGrundkartaLegendData,
  SbkProvisionBlock,
  SbkTitleblockData,
  SbkUpplysningarData,
} from '../sbk';

export const PAGE_SIZES_MM: Readonly<Record<PageFormat, readonly [number, number]>> = {
  A0: [1189.0, 841.0],
  A1: [841.0, 594.0],
  A2: [594.0, 420.0],
  A3: [420.0, 297.0],
  A4: [297.0, 210.0],
  B1: [1000.0, 707.0],
  B2: [707.0, 500.0],
  B3: [500.0, 353.0],
};

export const STANDARD_SCALES: readonly number[] = [200, 400, 500, 1000, 2000, 5000];

export const DEFAULT_LAYOUT_VARIANTS: Readonly<Record<string, string>> = {
  boverket_standard: 'boverket_classic',
  hogkontrast_tryck: 'boverket_classic',
  stockholm_stil: 'stockholm_l_frame',
  goteborg_stil: 'goteborg_cad',
  malmo_stil: 'malmo_editorial',
  klassisk_kommun: 'solna_klassisk',
  klassisk_kommunal: 'solna_klassisk',
  orebro_stil: 'orebro_bottom',
};

export const PT_TO_MM = 25.4 / 72.0;

export type BoxRect = readonly [number, number, number, number];
export type SheetBoxMap = Record<string, BoxRect>;

export interface LayoutConfig {
  readonly pageFormat: PageFormat;
  readonly orientation: PageOrientation;
  readonly scale: number;
  readonly profileId: string;
  readonly autoScale?: boolean;
  readonly showOverview?: boolean;
  readonly illustrationStyle?: string;
  readonly volumeStyle?: string;
  readonly show_3d_inset?: boolean;
}

export interface TextMeasureOptions {
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly letterSpacingPt?: number;
}

export interface TextMeasurer {
  measureWidthMm(text: string, sizePt: number, opts?: TextMeasureOptions): number;
}

export interface SheetLayoutConfig extends LayoutConfig {
  readonly columns?: 'auto' | 1 | 2 | 3;
  readonly show_section_lines?: boolean;
  readonly show_3d_inset?: boolean;
  readonly section_lines?: readonly SectionLineDef[];
  readonly active_section_id?: string;
}

export interface CoordCrossLabel {
  readonly gx: number;
  readonly gy: number;
  readonly fx: number;
  readonly fy: number;
}

export interface SheetModel {
  readonly config: SheetLayoutConfig;
  readonly pageMm: readonly [number, number];
  readonly fs: number;
  readonly nCols: 1 | 2 | 3;
  readonly boxes: Readonly<Record<string, BoxRect>>;
  readonly effectiveScale: number;
  readonly planBounds: BoxRect;
  readonly mapCenter: readonly [number, number];
  readonly gridStepM: number;
  readonly coordLabel: CoordCrossLabel | null;
  readonly provisionsLeadLines: readonly string[];
  readonly provisionsColumns: readonly (readonly SbkProvisionBlock[])[];
  readonly provisionsColumnHeightsMm: readonly number[];
  readonly provisionsMaxHeightMm: number;
  readonly upplysningar: SbkUpplysningarData;
  readonly upplysningarHeightMm: number;
  readonly grundkartaLegend: SbkGrundkartaLegendData;
  readonly titleblock: SbkTitleblockData;
  readonly scalebarLengthM: number;
  readonly pageFormatLabel: string;
}

export function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round((val + Number.EPSILON) * factor) / factor;
}
