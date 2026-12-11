/**
 * Domain types, labels, and material specifications for Illustrationsplan Studio.
 */

import type { IllustrationStyle, IllustrationStyleId } from '../illustration';
import type { Coord2D, PlanLayersMap } from '../types';

export const STUDIO_DOCUMENT_VERSION = 1 as const;
export const DEFAULT_STUDIO_STYLE_ID: NewStudioStyleId = 'tysk_wettbewerb';

export type StudioLayoutMode = 'frameless' | 'classic';

export type NewStudioStyleId =
  | 'tysk_wettbewerb'
  | 'freiflachenplan'
  | 'schwarzplan_accent'
  | 'nordisk_tusch';

export type StudioStyleId = NewStudioStyleId | IllustrationStyleId;

export type StudioStyleGroup = 'tysk_nordisk' | 'klassisk';

export interface StudioStylePreset {
  readonly id: StudioStyleId;
  readonly group: StudioStyleGroup;
  readonly label: string;
  readonly description: string;
  readonly defaultLayoutMode: StudioLayoutMode;
  readonly swatchColors: readonly [string, string, string, string];
}

export interface StudioCaptionConfig {
  title: string;
  subtitle: string;
  showScalebar: boolean;
  showNorthArrow: boolean;
  showMiniLegend: boolean;
  showNonBindingNote: boolean;
}

export interface StudioShadowConfig {
  enabled: boolean;
  azimuthDeg: number;
  lengthFactor: number;
  opacity: number;
  colorHex: string;
  heightAware: boolean;
}

export type StudioTreeKind =
  | 'lovtrad_tysk'
  | 'solitar'
  | 'barrtrad'
  | 'prydnadstrad'
  | 'buske';

export interface StudioTreeItem {
  id: string;
  kind: StudioTreeKind;
  x: number;
  y: number;
  radiusM: number;
  seed: number;
  colorOverride?: string;
  label?: string;
}

export type StudioHatchPattern =
  | 'none'
  | 'diagonal_45'
  | 'cross_hatch'
  | 'paving_grid'
  | 'wood_deck'
  | 'meadow_dots'
  | 'water_ripples'
  | 'gravel'
  | 'stipple';

export type StudioAreaMaterial =
  | 'torgsten'
  | 'tratrall'
  | 'gras_ang'
  | 'grusgang'
  | 'vatten'
  | 'plantering'
  | 'lekyta'
  | 'tak_sol';

export interface StudioAreaMaterialSpec {
  readonly id: StudioAreaMaterial;
  readonly label: string;
  readonly fillHex: string;
  readonly strokeHex: string;
  readonly hatch: StudioHatchPattern;
  readonly opacity: number;
  readonly hatchSpacingMm: number;
}

export interface StudioAreaItem {
  id: string;
  material: StudioAreaMaterial;
  ring: readonly Coord2D[];
  hatch: StudioHatchPattern;
  fillHex?: string;
  strokeHex?: string;
  opacity: number;
  hatchSpacingMm?: number;
  label?: string;
}

export type StudioLineKind =
  | 'gangstrak'
  | 'cykelstrak'
  | 'hack'
  | 'mur_kantsten'
  | 'siktlinje'
  | 'pil';

export interface StudioLineItem {
  id: string;
  kind: StudioLineKind;
  points: readonly Coord2D[];
  widthM?: number;
  colorHex?: string;
  label?: string;
}

export type StudioTextStyle = 'rubrik' | 'platsnamn' | 'anteckning' | 'etikett';

export interface StudioTextItem {
  id: string;
  x: number;
  y: number;
  text: string;
  style: StudioTextStyle;
  fontSizePt: number;
  rotationDeg: number;
  colorHex?: string;
}

export type StudioDetailKind = 'entre' | 'bank' | 'cykel' | 'aktivitet';

export interface StudioDetailItem {
  id: string;
  kind: StudioDetailKind;
  x: number;
  y: number;
  rotationDeg: number;
  scale?: number;
}

export interface IllustrationStudioDocument {
  version: 1;
  layoutMode: StudioLayoutMode;
  studioStyleId: string;
  caption: StudioCaptionConfig;
  shadow: StudioShadowConfig;
  autoSurfaceHatching: boolean;
  showPlanBorder: boolean;
  showAutoIllustration: boolean;
  showAutoTrees: boolean;
  trees: StudioTreeItem[];
  areas: StudioAreaItem[];
  lines: StudioLineItem[];
  texts: StudioTextItem[];
  details: StudioDetailItem[];
}

export interface StudioResolvedTheme {
  readonly styleId: StudioStyleId;
  readonly group: StudioStyleGroup;
  readonly label: string;
  readonly description: string;
  readonly paper: string;
  readonly ink: string;
  readonly text: string;
  readonly muted: string;
  readonly accent: string;
  readonly gata: readonly [string, string];
  readonly trottoar: readonly [string, string];
  readonly gard: readonly [string, string];
  readonly park: readonly [string, string];
  readonly parkDot: string;
  readonly torg: readonly [string, string];
  readonly torgJoint: string;
  readonly vatten: readonly [string, string];
  readonly other: readonly [string, string];
  readonly usePlanColors: boolean;
  readonly building: string;
  readonly roofSun: string;
  readonly roofShade: string;
  readonly roofFlat: string;
  readonly accessory: string;
  readonly buildingOutlineHex: string;
  readonly buildingOutlineWidthMm: number;
  readonly roofLighten: number;
  readonly roofShadeHatch: string | null;
  readonly nock: readonly [string, number];
  readonly kantsten: readonly [string, number];
  readonly gangvag: readonly [string, string];
  readonly parapet: string;
  readonly hatchIntensity: number;
  readonly hatchColorHex: string;
  readonly shadowColorHex: string;
  readonly shadowOpacity: number;
  readonly shadowOffsetMm: readonly [number, number] | null;
  readonly treeCanopyHex: string;
  readonly treeCanopyAltHex: string;
  readonly treeCanopyOpacity: number;
  readonly treeOutlineHex: string;
  readonly treeOutlineWidthMm: number;
  readonly treeHighlightHex: string | null;
  readonly treeHighlightOpacity: number;
  readonly treeShadowHex: string | null;
  readonly treeShadowOpacity: number;
  readonly treeTrunkHex: string;
  readonly treeSecondRingHex: string | null;
  readonly treeSecondRingOpacity: number;
  readonly hedgeFillHex: string;
  readonly hedgeStrokeHex: string;
  readonly entre: readonly [string, string];
  readonly gkLine: string;
  readonly gkBuildingFill: string | null;
  readonly gkBuildingOutline: string;
  readonly gkContour: string;
  readonly gkLabel: string;
  readonly planBorder: readonly [string, number];
  readonly captionBg: string;
  readonly captionBorder: string;
  readonly captionText: string;
  readonly gridRgba: string;
  readonly baseIllustrationStyle: IllustrationStyle;
}

export type StudioItemCategory = 'text' | 'detail' | 'tree' | 'line' | 'area';

export interface StudioSelectionHit {
  readonly kind: StudioItemCategory;
  readonly id: string;
  readonly distanceM: number;
}

export type AutoPopulateInputLayers = Pick<
  PlanLayersMap,
  | 'anvandningsomrade'
  | 'egenskapsomrade'
  | 'egenskapslinje'
  | 'planomrade'
  | 'egenskapspunkt'
  | 'illustration_yta'
  | 'illustration_punkt'
>;

export const STUDIO_TREE_KIND_LABELS: Readonly<Record<StudioTreeKind, string>> = {
  lovtrad_tysk: 'Lövträd (tysk tävlingsstil)',
  solitar: 'Solitärträd',
  barrtrad: 'Barrträd',
  prydnadstrad: 'Prydnadsträd',
  buske: 'Buskage',
};

export const STUDIO_HATCH_LABELS: Readonly<Record<StudioHatchPattern, string>> = {
  none: 'Ingen skraffering',
  diagonal_45: 'Diagonal 45°',
  cross_hatch: 'Korsskraffering',
  paving_grid: 'Stenplattor / rutnät',
  wood_deck: 'Trätrall (parallella brädor)',
  meadow_dots: 'Ängs- & gräsprickar',
  water_ripples: 'Vattenvågor',
  gravel: 'Grus / kornmönster',
  stipple: 'Fint stipple-raster',
};

export const STUDIO_LINE_KIND_LABELS: Readonly<Record<StudioLineKind, string>> = {
  gangstrak: 'Gångstråk',
  cykelstrak: 'Cykelstråk',
  hack: 'Häck / vegetationsband',
  mur_kantsten: 'Mur / kantsten',
  siktlinje: 'Siktlinje',
  pil: 'Hänvisningspil',
};

export const STUDIO_TEXT_STYLE_LABELS: Readonly<Record<StudioTextStyle, string>> = {
  rubrik: 'Kvartersrubrik',
  platsnamn: 'Platsnamn',
  anteckning: 'Anteckning',
  etikett: 'Detaljetikett',
};

export const STUDIO_DETAIL_KIND_LABELS: Readonly<Record<StudioDetailKind, string>> = {
  entre: 'Entrépil',
  bank: 'Parkbänk',
  cykel: 'Cykelparkering',
  aktivitet: 'Mötesplats / torgpunkt',
};

export const STUDIO_AREA_MATERIALS: Readonly<Record<StudioAreaMaterial, StudioAreaMaterialSpec>> = {
  torgsten: {
    id: 'torgsten',
    label: 'Torgsten / gatsten',
    fillHex: '#DFD9CE',
    strokeHex: '#9E9586',
    hatch: 'paving_grid',
    opacity: 0.9,
    hatchSpacingMm: 2.2,
  },
  tratrall: {
    id: 'tratrall',
    label: 'Trätrall / brygga',
    fillHex: '#D9C3A3',
    strokeHex: '#8C704F',
    hatch: 'wood_deck',
    opacity: 0.92,
    hatchSpacingMm: 1.5,
  },
  gras_ang: {
    id: 'gras_ang',
    label: 'Gräs / ängsmark',
    fillHex: '#CFE0BC',
    strokeHex: '#7A9966',
    hatch: 'meadow_dots',
    opacity: 0.86,
    hatchSpacingMm: 2.8,
  },
  grusgang: {
    id: 'grusgang',
    label: 'Grusgång / makadam',
    fillHex: '#EAE3D6',
    strokeHex: '#A69D8D',
    hatch: 'gravel',
    opacity: 0.9,
    hatchSpacingMm: 2.0,
  },
  vatten: {
    id: 'vatten',
    label: 'Vatten / spegeldamm',
    fillHex: '#BEDAE9',
    strokeHex: '#5E8CA8',
    hatch: 'water_ripples',
    opacity: 0.88,
    hatchSpacingMm: 2.3,
  },
  plantering: {
    id: 'plantering',
    label: 'Plantering / rabatt',
    fillHex: '#B7D29F',
    strokeHex: '#5B7D46',
    hatch: 'stipple',
    opacity: 0.9,
    hatchSpacingMm: 1.8,
  },
  lekyta: {
    id: 'lekyta',
    label: 'Lekyta / aktivitetsyta',
    fillHex: '#EBD8B9',
    strokeHex: '#A98A5B',
    hatch: 'diagonal_45',
    opacity: 0.88,
    hatchSpacingMm: 2.4,
  },
  tak_sol: {
    id: 'tak_sol',
    label: 'Takterrass / solyta',
    fillHex: '#E5DDD0',
    strokeHex: '#7D7569',
    hatch: 'cross_hatch',
    opacity: 0.9,
    hatchSpacingMm: 2.2,
  },
};

export function listStudioAreaMaterials(): StudioAreaMaterialSpec[] {
  return Object.values(STUDIO_AREA_MATERIALS);
}
