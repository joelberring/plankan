/**
 * Pure TypeScript domain model, German/Nordic architectural themes, geometry helpers,
 * serialization, auto-greenery population, and hit-testing for Illustrationsplan Studio.
 *
 * Strictly DOM-free, no console logging, zero `any`. Never touches `illustration.ts`
 * golden parity or legal NGP/Plankarta layers.
 */

import type { Polygon as PcPolygon } from 'polygon-clipping';
import {
  BUILDABLE_KVARTERSMARK_CODES,
  build3dEnvelope,
  differencePolygons,
  extractPolygons2D,
  pointInPolygon2D,
  pointToPolygonDistance2D,
  polygonArea2D,
  principalMrrFrame,
  representativePoint2D,
  unionPolygons,
} from './envelope3d';
import {
  ILLUSTRATION_STYLES,
  type IllustrationStyle,
  type IllustrationStyleId,
} from './illustration';
import type { Coord2D, EngineFeature, PlanLayersMap } from './types';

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

export const STUDIO_STYLE_PRESETS: Readonly<Record<StudioStyleId, StudioStylePreset>> = {
  tysk_wettbewerb: {
    id: 'tysk_wettbewerb',
    group: 'tysk_nordisk',
    label: 'Tysk tävlingsplan (Wettbewerb)',
    description:
      'Ljust varmt papper, stark arkitektonisk figur-grund-kontrast, mörkgrå/terrakotta tak, 0,22 mm tuschkontur och raffinerad skraffering.',
    defaultLayoutMode: 'frameless',
    swatchColors: ['#F9F7F2', '#C76A52', '#7FA367', '#232B34'],
  },
  freiflachenplan: {
    id: 'freiflachenplan',
    group: 'tysk_nordisk',
    label: 'Freiflächenplan (Landskap)',
    description:
      'Tysk landskapsarkitektur med flerskiktade botaniska gröna toner, vatten, ängsprickar och ljusa byggnadsvolymer.',
    defaultLayoutMode: 'frameless',
    swatchColors: ['#F8F9F4', '#EBE8E0', '#6E9E5D', '#BFDCEE'],
  },
  schwarzplan_accent: {
    id: 'schwarzplan_accent',
    group: 'tysk_nordisk',
    label: 'Schwarzplan + Grönska',
    description:
      'Djup antracit/blåsvart bebyggelsefigur mot elfenbenspapper med skarpa kastskuggor och dämpat olivgrönt samt terrakotta-accent.',
    defaultLayoutMode: 'frameless',
    swatchColors: ['#FAF8F3', '#1B2129', '#7D9566', '#A94B32'],
  },
  nordisk_tusch: {
    id: 'nordisk_tusch',
    group: 'tysk_nordisk',
    label: 'Nordisk tusch & skraffering',
    description:
      'Stram arkitektskiss med hög skrafferingsrikedom, skarpa tuschlinjer och minimal färgpalett.',
    defaultLayoutMode: 'frameless',
    swatchColors: ['#FCFCFA', '#F4F3EF', '#DDE4D6', '#181C20'],
  },
  arkitekt: {
    id: 'arkitekt',
    group: 'klassisk',
    label: ILLUSTRATION_STYLES.arkitekt.label,
    description: ILLUSTRATION_STYLES.arkitekt.description,
    defaultLayoutMode: 'classic',
    swatchColors: ['#F6F4EE', '#C96E55', '#83A86B', '#3B3834'],
  },
  akvarell: {
    id: 'akvarell',
    group: 'klassisk',
    label: ILLUSTRATION_STYLES.akvarell.label,
    description: ILLUSTRATION_STYLES.akvarell.description,
    defaultLayoutMode: 'classic',
    swatchColors: ['#FBF8F1', '#DE9A84', '#9DC07E', '#8C6E5A'],
  },
  linje: {
    id: 'linje',
    group: 'klassisk',
    label: ILLUSTRATION_STYLES.linje.label,
    description: ILLUSTRATION_STYLES.linje.description,
    defaultLayoutMode: 'classic',
    swatchColors: ['#FFFFFF', '#F4F4F4', '#BDBDBD', '#000000'],
  },
  minimal: {
    id: 'minimal',
    group: 'klassisk',
    label: ILLUSTRATION_STYLES.minimal.label,
    description: ILLUSTRATION_STYLES.minimal.description,
    defaultLayoutMode: 'classic',
    swatchColors: ['#F1F0EC', '#FFFFFF', '#B5C5A1', '#38352F'],
  },
  kvall: {
    id: 'kvall',
    group: 'klassisk',
    label: ILLUSTRATION_STYLES.kvall.label,
    description: ILLUSTRATION_STYLES.kvall.description,
    defaultLayoutMode: 'classic',
    swatchColors: ['#1E2528', '#E9DEC9', '#5F8456', '#F2C14E'],
  },
};

export function listStudioStylePresets(group?: StudioStyleGroup): StudioStylePreset[] {
  const all = Object.values(STUDIO_STYLE_PRESETS);
  return group ? all.filter((p) => p.group === group) : all;
}

const STUDIO_STYLE_ALIASES: Readonly<Record<string, StudioStyleId>> = {
  standard: 'arkitekt',
  svartvit: 'linje',
  vit: 'minimal',
  mork: 'kvall',
  'm\u00f6rk': 'kvall',
  'kv\u00e4ll': 'kvall',
  pastell: 'akvarell',
  wettbewerb: 'tysk_wettbewerb',
  freiflaechenplan: 'freiflachenplan',
  'freifl\u00e4chenplan': 'freiflachenplan',
  schwarzplan: 'schwarzplan_accent',
  nordisk: 'nordisk_tusch',
};

export function isStudioStyleId(value: string): value is StudioStyleId {
  return value in STUDIO_STYLE_PRESETS;
}

export function normalizeStudioStyleId(styleId?: string | null): StudioStyleId {
  const raw = String(styleId ?? DEFAULT_STUDIO_STYLE_ID).trim().toLowerCase();
  const mapped = STUDIO_STYLE_ALIASES[raw] ?? raw;
  return isStudioStyleId(mapped) ? mapped : DEFAULT_STUDIO_STYLE_ID;
}

function buildThemeFromLegacy(st: IllustrationStyle): StudioResolvedTheme {
  const isLine = st.style_id === 'linje';
  const isNight = st.style_id === 'kvall';
  return {
    styleId: st.style_id,
    group: 'klassisk',
    label: st.label,
    description: st.description,
    paper: st.paper,
    ink: st.building_outline[0],
    text: isNight ? '#ECEAE2' : st.text,
    muted: isNight ? '#A4B2B7' : st.muted,
    accent: st.accent,
    gata: st.gata,
    trottoar: st.trottoar,
    gard: st.gard,
    park: st.park,
    parkDot: st.park_dot,
    torg: st.torg,
    torgJoint: st.torg_joint,
    vatten: st.vatten,
    other: st.other,
    usePlanColors: st.use_plan_colors,
    building: st.building,
    roofSun: st.roof_sun,
    roofShade: st.roof_shade,
    roofFlat: st.roof_flat,
    accessory: st.accessory,
    buildingOutlineHex: st.building_outline[0],
    buildingOutlineWidthMm: st.building_outline[1],
    roofLighten: st.roof_lighten,
    roofShadeHatch: st.roof_shade_hatch,
    nock: st.nock,
    kantsten: st.kantsten,
    gangvag: st.gangvag,
    parapet: st.parapet,
    hatchIntensity: isLine ? 0.9 : 0.48,
    hatchColorHex: isLine ? '#000000' : isNight ? '#82959B' : '#585650',
    shadowColorHex: st.shadow ? st.shadow[2] : '#232B34',
    shadowOpacity: st.shadow ? st.shadow[3] : 0.22,
    shadowOffsetMm: st.shadow ? [st.shadow[0], st.shadow[1]] : null,
    treeCanopyHex: st.tree_canopy[0],
    treeCanopyAltHex: st.tree_highlight ? st.tree_highlight[0] : st.tree_canopy[0],
    treeCanopyOpacity: st.tree_canopy[1],
    treeOutlineHex: st.tree_outline[0],
    treeOutlineWidthMm: st.tree_outline[1],
    treeHighlightHex: st.tree_highlight ? st.tree_highlight[0] : null,
    treeHighlightOpacity: st.tree_highlight ? st.tree_highlight[1] : 0,
    treeShadowHex: st.tree_shadow ? st.tree_shadow[0] : null,
    treeShadowOpacity: st.tree_shadow ? st.tree_shadow[1] : 0,
    treeTrunkHex: st.tree_trunk,
    treeSecondRingHex: st.tree_second_ring ? st.tree_second_ring[0] : null,
    treeSecondRingOpacity: st.tree_second_ring ? st.tree_second_ring[1] : 0,
    hedgeFillHex: st.park[0],
    hedgeStrokeHex: st.tree_trunk,
    entre: st.entre,
    gkLine: st.gk_line,
    gkBuildingFill: st.gk_building_fill,
    gkBuildingOutline: st.gk_building_outline,
    gkContour: st.gk_contour,
    gkLabel: st.gk_label,
    planBorder: st.plan_border,
    captionBg: st.stamp_bg,
    captionBorder: st.stamp_border,
    captionText: isNight ? '#F2C14E' : st.text,
    gridRgba: st.grid_rgba,
    baseIllustrationStyle: st,
  };
}

function makeBaseAdapter(
  styleId: NewStudioStyleId,
  theme: Omit<StudioResolvedTheme, 'styleId' | 'group' | 'label' | 'description' | 'baseIllustrationStyle'>,
): StudioResolvedTheme {
  const preset = STUDIO_STYLE_PRESETS[styleId];
  const baseIllustrationStyle: IllustrationStyle = {
    style_id: 'arkitekt',
    label: preset.label,
    description: preset.description,
    paper: theme.paper,
    gata: theme.gata,
    trottoar: theme.trottoar,
    gard: theme.gard,
    park: theme.park,
    park_dot: theme.parkDot,
    torg: theme.torg,
    torg_joint: theme.torgJoint,
    vatten: theme.vatten,
    other: theme.other,
    use_plan_colors: theme.usePlanColors,
    building: theme.building,
    roof_sun: theme.roofSun,
    roof_shade: theme.roofShade,
    roof_flat: theme.roofFlat,
    accessory: theme.accessory,
    building_outline: [theme.buildingOutlineHex, theme.buildingOutlineWidthMm],
    shadow: [
      theme.shadowOffsetMm?.[0] ?? 1.6,
      theme.shadowOffsetMm?.[1] ?? 1.6,
      theme.shadowColorHex,
      theme.shadowOpacity,
    ],
    roof_shade_hatch: theme.roofShadeHatch,
    roof_lighten: theme.roofLighten,
    nock: theme.nock,
    kantsten: theme.kantsten,
    gangvag: theme.gangvag,
    parapet: theme.parapet,
    tree_canopy: [theme.treeCanopyHex, theme.treeCanopyOpacity],
    tree_outline: [theme.treeOutlineHex, theme.treeOutlineWidthMm, 0.92],
    tree_highlight: theme.treeHighlightHex
      ? [theme.treeHighlightHex, theme.treeHighlightOpacity]
      : null,
    tree_shadow: theme.treeShadowHex
      ? [theme.treeShadowHex, theme.treeShadowOpacity]
      : null,
    tree_trunk: theme.treeTrunkHex,
    tree_second_ring: theme.treeSecondRingHex
      ? [theme.treeSecondRingHex, theme.treeSecondRingOpacity]
      : null,
    entre: theme.entre,
    gk_line: theme.gkLine,
    gk_building_fill: theme.gkBuildingFill,
    gk_building_outline: theme.gkBuildingOutline,
    gk_contour: theme.gkContour,
    gk_label: theme.gkLabel,
    plan_border: theme.planBorder,
    accent: theme.accent,
    stamp_bg: theme.captionBg,
    stamp_border: theme.captionBorder,
    stamp_text: theme.captionText,
    text: theme.text,
    muted: theme.muted,
    grid_rgba: theme.gridRgba,
  };

  return {
    styleId,
    group: preset.group,
    label: preset.label,
    description: preset.description,
    ...theme,
    baseIllustrationStyle,
  };
}

const NEW_STUDIO_THEMES: Readonly<Record<NewStudioStyleId, StudioResolvedTheme>> = {
  tysk_wettbewerb: makeBaseAdapter('tysk_wettbewerb', {
    paper: '#F9F7F2',
    ink: '#1E2328',
    text: '#1C2024',
    muted: '#5D6369',
    accent: '#A84832',
    gata: ['#EAE6DD', '#A6A095'],
    trottoar: ['#F3F0E9', '#B9B3A7'],
    gard: ['#E3EAD8', '#AEB99E'],
    park: ['#CFE0BC', '#8FA97B'],
    parkDot: '#7D9A69',
    torg: ['#E7E2D8', '#A8A092'],
    torgJoint: '#BFB7A8',
    vatten: ['#C3DCEB', '#729BB5'],
    other: ['#F9F7F2', '#C4BEB2'],
    usePlanColors: true,
    building: '#C76A52',
    roofSun: '#D88068',
    roofShade: '#9B4C39',
    roofFlat: '#62686E',
    accessory: '#A8AEB4',
    buildingOutlineHex: '#1E2328',
    buildingOutlineWidthMm: 0.22,
    roofLighten: 102,
    roofShadeHatch: '#2A3036',
    nock: ['#262B30', 0.2],
    kantsten: ['#7D786E', 0.22],
    gangvag: ['#F2EFE7', '#7F786B'],
    parapet: '#E8E4DA',
    hatchIntensity: 0.78,
    hatchColorHex: '#353C42',
    shadowColorHex: '#232B34',
    shadowOpacity: 0.24,
    shadowOffsetMm: [1.8, 1.8],
    treeCanopyHex: '#7FA367',
    treeCanopyAltHex: '#94B37A',
    treeCanopyOpacity: 0.82,
    treeOutlineHex: '#283622',
    treeOutlineWidthMm: 0.18,
    treeHighlightHex: '#BED6A2',
    treeHighlightOpacity: 0.4,
    treeShadowHex: '#232B34',
    treeShadowOpacity: 0.18,
    treeTrunkHex: '#2F3D27',
    treeSecondRingHex: '#5F824B',
    treeSecondRingOpacity: 0.24,
    hedgeFillHex: '#698A54',
    hedgeStrokeHex: '#2C3B24',
    entre: ['#1E2328', '#F9F7F2'],
    gkLine: '#B5B0A4',
    gkBuildingFill: '#EAE6DD',
    gkBuildingOutline: '#A9A398',
    gkContour: '#CBC4B6',
    gkLabel: '#7A756C',
    planBorder: ['#232B34', 0.45],
    captionBg: '#F9F7F2',
    captionBorder: '#C8C2B6',
    captionText: '#1C2024',
    gridRgba: '132,128,120,150',
  }),
  freiflachenplan: makeBaseAdapter('freiflachenplan', {
    paper: '#F8F9F4',
    ink: '#293329',
    text: '#222A22',
    muted: '#5F6A5E',
    accent: '#4E7A45',
    gata: ['#ECEAE2', '#B5B2A8'],
    trottoar: ['#F4F3EC', '#C8C5BA'],
    gard: ['#DCEBD0', '#9EB88C'],
    park: ['#C5DFB3', '#7DA26E'],
    parkDot: '#6A915C',
    torg: ['#ECE6DA', '#B8AF9E'],
    torgJoint: '#CFC7B7',
    vatten: ['#BFDCEE', '#6E9DB8'],
    other: ['#F8F9F4', '#C9CEC2'],
    usePlanColors: false,
    building: '#EBE8E0',
    roofSun: '#F4F1EA',
    roofShade: '#D6D2C8',
    roofFlat: '#E5E2DA',
    accessory: '#DDD9D0',
    buildingOutlineHex: '#525752',
    buildingOutlineWidthMm: 0.18,
    roofLighten: 100,
    roofShadeHatch: null,
    nock: ['#727670', 0.16],
    kantsten: ['#969288', 0.2],
    gangvag: ['#F6F3EB', '#8A8475'],
    parapet: '#FAF9F5',
    hatchIntensity: 0.72,
    hatchColorHex: '#4E6B47',
    shadowColorHex: '#2D382E',
    shadowOpacity: 0.2,
    shadowOffsetMm: [1.6, 1.6],
    treeCanopyHex: '#6E9E5D',
    treeCanopyAltHex: '#8FB975',
    treeCanopyOpacity: 0.84,
    treeOutlineHex: '#314D29',
    treeOutlineWidthMm: 0.16,
    treeHighlightHex: '#C5E0A5',
    treeHighlightOpacity: 0.45,
    treeShadowHex: '#2B3A2B',
    treeShadowOpacity: 0.18,
    treeTrunkHex: '#3E5734',
    treeSecondRingHex: '#4F7D42',
    treeSecondRingOpacity: 0.3,
    hedgeFillHex: '#58874A',
    hedgeStrokeHex: '#2E4A26',
    entre: ['#4E7A45', '#F8F9F4'],
    gkLine: '#C0C4B8',
    gkBuildingFill: '#EFECE4',
    gkBuildingOutline: '#C4C1B6',
    gkContour: '#C8D0BE',
    gkLabel: '#7A8377',
    planBorder: ['#3D5937', 0.42],
    captionBg: '#F4F7EE',
    captionBorder: '#BDC9B4',
    captionText: '#222A22',
    gridRgba: '136,144,132,145',
  }),
  schwarzplan_accent: makeBaseAdapter('schwarzplan_accent', {
    paper: '#FAF8F3',
    ink: '#141920',
    text: '#141920',
    muted: '#5B6068',
    accent: '#A94B32',
    gata: ['#F1EEE6', '#B9B4AA'],
    trottoar: ['#F7F5EF', '#CCC7BC'],
    gard: ['#E8ECE0', '#C0C7B4'],
    park: ['#D5DFC8', '#9BAE89'],
    parkDot: '#7F966D',
    torg: ['#EDEAE2', '#C5BFB4'],
    torgJoint: '#D3CEC3',
    vatten: ['#CEDEE8', '#7C9DB0'],
    other: ['#FAF8F3', '#CFCAC0'],
    usePlanColors: false,
    building: '#1B2129',
    roofSun: '#242B35',
    roofShade: '#141920',
    roofFlat: '#1B2129',
    accessory: '#3A434E',
    buildingOutlineHex: '#0F141A',
    buildingOutlineWidthMm: 0.24,
    roofLighten: 100,
    roofShadeHatch: null,
    nock: ['#3B4450', 0.16],
    kantsten: ['#9A958B', 0.2],
    gangvag: ['#F7F5EE', '#858076'],
    parapet: '#2E3640',
    hatchIntensity: 0.65,
    hatchColorHex: '#3A4047',
    shadowColorHex: '#141A22',
    shadowOpacity: 0.3,
    shadowOffsetMm: [2.0, 2.0],
    treeCanopyHex: '#7D9566',
    treeCanopyAltHex: '#A8825E',
    treeCanopyOpacity: 0.85,
    treeOutlineHex: '#283320',
    treeOutlineWidthMm: 0.16,
    treeHighlightHex: '#B6C79E',
    treeHighlightOpacity: 0.35,
    treeShadowHex: '#141A22',
    treeShadowOpacity: 0.22,
    treeTrunkHex: '#38452C',
    treeSecondRingHex: '#5D7449',
    treeSecondRingOpacity: 0.24,
    hedgeFillHex: '#688052',
    hedgeStrokeHex: '#2B3721',
    entre: ['#A94B32', '#FAF8F3'],
    gkLine: '#C6C1B8',
    gkBuildingFill: '#DFDCD5',
    gkBuildingOutline: '#B7B2A8',
    gkContour: '#D4CFC5',
    gkLabel: '#7A766F',
    planBorder: ['#A94B32', 0.45],
    captionBg: '#FAF8F3',
    captionBorder: '#C7C1B6',
    captionText: '#141920',
    gridRgba: '140,136,128,145',
  }),
  nordisk_tusch: makeBaseAdapter('nordisk_tusch', {
    paper: '#FCFCFA',
    ink: '#181C20',
    text: '#181C20',
    muted: '#5A5F65',
    accent: '#2B3137',
    gata: ['#F3F2EE', '#4E5358'],
    trottoar: ['#F8F7F4', '#70757A'],
    gard: ['#F2F4EE', '#6A7268'],
    park: ['#E9EDE4', '#586256'],
    parkDot: '#495248',
    torg: ['#F4F2ED', '#68645D'],
    torgJoint: '#8B8780',
    vatten: ['#E5ECF0', '#4A5E6B'],
    other: ['#FCFCFA', '#8A8C88'],
    usePlanColors: false,
    building: '#F4F3EF',
    roofSun: '#FAF9F6',
    roofShade: '#E6E4DE',
    roofFlat: '#EFECE6',
    accessory: '#EAE8E2',
    buildingOutlineHex: '#181C20',
    buildingOutlineWidthMm: 0.26,
    roofLighten: 100,
    roofShadeHatch: '#181C20',
    nock: ['#181C20', 0.22],
    kantsten: ['#4E5358', 0.22],
    gangvag: ['#FCFCFA', '#353A40'],
    parapet: '#181C20',
    hatchIntensity: 1.0,
    hatchColorHex: '#202428',
    shadowColorHex: '#181C20',
    shadowOpacity: 0.18,
    shadowOffsetMm: [1.6, 1.6],
    treeCanopyHex: '#DDE4D6',
    treeCanopyAltHex: '#CED8C4',
    treeCanopyOpacity: 0.88,
    treeOutlineHex: '#1E2328',
    treeOutlineWidthMm: 0.22,
    treeHighlightHex: '#F3F6EE',
    treeHighlightOpacity: 0.45,
    treeShadowHex: '#181C20',
    treeShadowOpacity: 0.14,
    treeTrunkHex: '#181C20',
    treeSecondRingHex: null,
    treeSecondRingOpacity: 0,
    hedgeFillHex: '#CFD8C5',
    hedgeStrokeHex: '#1E2328',
    entre: ['#181C20', '#FCFCFA'],
    gkLine: '#A6A8A4',
    gkBuildingFill: null,
    gkBuildingOutline: '#8F928E',
    gkContour: '#C0C2BD',
    gkLabel: '#666965',
    planBorder: ['#181C20', 0.5],
    captionBg: '#FCFCFA',
    captionBorder: '#181C20',
    captionText: '#181C20',
    gridRgba: '125,128,125,160',
  }),
};

export function resolveStudioTheme(styleId?: string | null): StudioResolvedTheme {
  const id = normalizeStudioStyleId(styleId);
  if (id in NEW_STUDIO_THEMES) {
    return NEW_STUDIO_THEMES[id as NewStudioStyleId];
  }
  return buildThemeFromLegacy(ILLUSTRATION_STYLES[id as IllustrationStyleId]);
}

export function defaultStudioCaptionTitle(planName?: string | null): string {
  const clean = typeof planName === 'string' ? planName.trim() : '';
  return clean.length > 0 ? `Illustrationsplan \u2014 ${clean}` : 'Illustrationsplan';
}

export function createDefaultStudioDocument(planName?: string): IllustrationStudioDocument {
  return {
    version: STUDIO_DOCUMENT_VERSION,
    layoutMode: 'frameless',
    studioStyleId: DEFAULT_STUDIO_STYLE_ID,
    caption: {
      title: defaultStudioCaptionTitle(planName),
      subtitle:
        'Illustration (ej juridiskt bindande) \u2014 visar ett m\u00f6jligt utf\u00f6rande inom planens byggr\u00e4tt.',
      showScalebar: true,
      showNorthArrow: true,
      showMiniLegend: true,
      showNonBindingNote: true,
    },
    shadow: {
      enabled: true,
      azimuthDeg: 225,
      lengthFactor: 0.72,
      opacity: 0.24,
      colorHex: '#232B34',
      heightAware: true,
    },
    autoSurfaceHatching: true,
    showPlanBorder: true,
    showAutoIllustration: true,
    showAutoTrees: true,
    trees: [],
    areas: [],
    lines: [],
    texts: [],
    details: [],
  };
}

export function serializeStudioDocument(doc: IllustrationStudioDocument): string {
  return JSON.stringify(doc, null, 2);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asFiniteNumber(
  value: unknown,
  fallback: number,
  min = -Infinity,
  max = Infinity,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function parseCoord2D(value: unknown): Coord2D | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const x = value[0];
  const y = value[1];
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }
  return [x, y];
}

function parseCoordList(value: unknown): Coord2D[] {
  if (!Array.isArray(value)) return [];
  const out: Coord2D[] = [];
  for (const item of value) {
    const pt = parseCoord2D(item);
    if (pt) out.push(pt);
  }
  return out;
}

const VALID_TREE_KINDS: ReadonlySet<string> = new Set<StudioTreeKind>([
  'lovtrad_tysk',
  'solitar',
  'barrtrad',
  'prydnadstrad',
  'buske',
]);

const VALID_HATCH_PATTERNS: ReadonlySet<string> = new Set<StudioHatchPattern>([
  'none',
  'diagonal_45',
  'cross_hatch',
  'paving_grid',
  'wood_deck',
  'meadow_dots',
  'water_ripples',
  'gravel',
  'stipple',
]);

const VALID_AREA_MATERIALS: ReadonlySet<string> = new Set<StudioAreaMaterial>([
  'torgsten',
  'tratrall',
  'gras_ang',
  'grusgang',
  'vatten',
  'plantering',
  'lekyta',
  'tak_sol',
]);

const VALID_LINE_KINDS: ReadonlySet<string> = new Set<StudioLineKind>([
  'gangstrak',
  'cykelstrak',
  'hack',
  'mur_kantsten',
  'siktlinje',
  'pil',
]);

const VALID_TEXT_STYLES: ReadonlySet<string> = new Set<StudioTextStyle>([
  'rubrik',
  'platsnamn',
  'anteckning',
  'etikett',
]);

const VALID_DETAIL_KINDS: ReadonlySet<string> = new Set<StudioDetailKind>([
  'entre',
  'bank',
  'cykel',
  'aktivitet',
]);

export function parseStudioDocument(raw: string): IllustrationStudioDocument {
  const defaults = createDefaultStudioDocument();
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return defaults;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return defaults;
  }
  if (!isRecord(parsed)) {
    return defaults;
  }

  const layoutMode: StudioLayoutMode =
    parsed.layoutMode === 'classic' || parsed.layoutMode === 'frameless'
      ? parsed.layoutMode
      : defaults.layoutMode;

  const studioStyleId = normalizeStudioStyleId(asString(parsed.studioStyleId, defaults.studioStyleId));

  const rawCap = isRecord(parsed.caption) ? parsed.caption : {};
  const caption: StudioCaptionConfig = {
    title: asString(rawCap.title, defaults.caption.title),
    subtitle: asString(rawCap.subtitle, defaults.caption.subtitle),
    showScalebar: asBoolean(rawCap.showScalebar, defaults.caption.showScalebar),
    showNorthArrow: asBoolean(rawCap.showNorthArrow, defaults.caption.showNorthArrow),
    showMiniLegend: asBoolean(rawCap.showMiniLegend, defaults.caption.showMiniLegend),
    showNonBindingNote: asBoolean(rawCap.showNonBindingNote, defaults.caption.showNonBindingNote),
  };

  const rawShadow = isRecord(parsed.shadow) ? parsed.shadow : {};
  const shadow: StudioShadowConfig = {
    enabled: asBoolean(rawShadow.enabled, defaults.shadow.enabled),
    azimuthDeg: ((asFiniteNumber(rawShadow.azimuthDeg, defaults.shadow.azimuthDeg) % 360) + 360) % 360,
    lengthFactor: asFiniteNumber(rawShadow.lengthFactor, defaults.shadow.lengthFactor, 0, 5),
    opacity: asFiniteNumber(rawShadow.opacity, defaults.shadow.opacity, 0, 1),
    colorHex: asString(rawShadow.colorHex, defaults.shadow.colorHex),
    heightAware: asBoolean(rawShadow.heightAware, defaults.shadow.heightAware),
  };

  const trees: StudioTreeItem[] = [];
  if (Array.isArray(parsed.trees)) {
    for (let i = 0; i < parsed.trees.length; i++) {
      const item = parsed.trees[i];
      if (!isRecord(item)) continue;
      const x = item.x;
      const y = item.y;
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
        continue;
      }
      const rawKind = asString(item.kind, 'lovtrad_tysk');
      const kind: StudioTreeKind = VALID_TREE_KINDS.has(rawKind)
        ? (rawKind as StudioTreeKind)
        : 'lovtrad_tysk';
      trees.push({
        id: asString(item.id, `tree_${i + 1}`),
        kind,
        x,
        y,
        radiusM: asFiniteNumber(item.radiusM, 3.2, 0.4, 25),
        seed: asFiniteNumber(item.seed, i + 1, 0, 1_000_000_000),
        colorOverride: asOptionalString(item.colorOverride),
        label: asOptionalString(item.label),
      });
    }
  }

  const areas: StudioAreaItem[] = [];
  if (Array.isArray(parsed.areas)) {
    for (let i = 0; i < parsed.areas.length; i++) {
      const item = parsed.areas[i];
      if (!isRecord(item)) continue;
      const ring = parseCoordList(item.ring);
      if (ring.length < 3) continue;
      const rawMat = asString(item.material, 'torgsten');
      const material: StudioAreaMaterial = VALID_AREA_MATERIALS.has(rawMat)
        ? (rawMat as StudioAreaMaterial)
        : 'torgsten';
      const matDefault = STUDIO_AREA_MATERIALS[material];
      const rawHatch = asString(item.hatch, matDefault.hatch);
      const hatch: StudioHatchPattern = VALID_HATCH_PATTERNS.has(rawHatch)
        ? (rawHatch as StudioHatchPattern)
        : matDefault.hatch;
      areas.push({
        id: asString(item.id, `area_${i + 1}`),
        material,
        ring,
        hatch,
        fillHex: asOptionalString(item.fillHex),
        strokeHex: asOptionalString(item.strokeHex),
        opacity: asFiniteNumber(item.opacity, matDefault.opacity, 0, 1),
        hatchSpacingMm:
          typeof item.hatchSpacingMm === 'number' && Number.isFinite(item.hatchSpacingMm)
            ? asFiniteNumber(item.hatchSpacingMm, matDefault.hatchSpacingMm, 0.4, 20)
            : undefined,
        label: asOptionalString(item.label),
      });
    }
  }

  const lines: StudioLineItem[] = [];
  if (Array.isArray(parsed.lines)) {
    for (let i = 0; i < parsed.lines.length; i++) {
      const item = parsed.lines[i];
      if (!isRecord(item)) continue;
      const points = parseCoordList(item.points);
      if (points.length < 2) continue;
      const rawKind = asString(item.kind, 'gangstrak');
      const kind: StudioLineKind = VALID_LINE_KINDS.has(rawKind)
        ? (rawKind as StudioLineKind)
        : 'gangstrak';
      lines.push({
        id: asString(item.id, `line_${i + 1}`),
        kind,
        points,
        widthM:
          typeof item.widthM === 'number' && Number.isFinite(item.widthM)
            ? asFiniteNumber(item.widthM, 1.5, 0.1, 30)
            : undefined,
        colorHex: asOptionalString(item.colorHex),
        label: asOptionalString(item.label),
      });
    }
  }

  const texts: StudioTextItem[] = [];
  if (Array.isArray(parsed.texts)) {
    for (let i = 0; i < parsed.texts.length; i++) {
      const item = parsed.texts[i];
      if (!isRecord(item)) continue;
      const x = item.x;
      const y = item.y;
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
        continue;
      }
      const text = asString(item.text, '').trim();
      if (text.length === 0) continue;
      const rawStyle = asString(item.style, 'platsnamn');
      const style: StudioTextStyle = VALID_TEXT_STYLES.has(rawStyle)
        ? (rawStyle as StudioTextStyle)
        : 'platsnamn';
      texts.push({
        id: asString(item.id, `text_${i + 1}`),
        x,
        y,
        text,
        style,
        fontSizePt: asFiniteNumber(item.fontSizePt, 8.5, 3, 72),
        rotationDeg: asFiniteNumber(item.rotationDeg, 0, -360, 360),
        colorHex: asOptionalString(item.colorHex),
      });
    }
  }

  const details: StudioDetailItem[] = [];
  if (Array.isArray(parsed.details)) {
    for (let i = 0; i < parsed.details.length; i++) {
      const item = parsed.details[i];
      if (!isRecord(item)) continue;
      const x = item.x;
      const y = item.y;
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
        continue;
      }
      const rawKind = asString(item.kind, 'entre');
      const kind: StudioDetailKind = VALID_DETAIL_KINDS.has(rawKind)
        ? (rawKind as StudioDetailKind)
        : 'entre';
      details.push({
        id: asString(item.id, `detail_${i + 1}`),
        kind,
        x,
        y,
        rotationDeg: asFiniteNumber(item.rotationDeg, 0, -360, 360),
        scale:
          typeof item.scale === 'number' && Number.isFinite(item.scale)
            ? asFiniteNumber(item.scale, 1.0, 0.25, 5.0)
            : undefined,
      });
    }
  }

  return {
    version: STUDIO_DOCUMENT_VERSION,
    layoutMode,
    studioStyleId,
    caption,
    shadow,
    autoSurfaceHatching: asBoolean(parsed.autoSurfaceHatching, defaults.autoSurfaceHatching),
    showPlanBorder: asBoolean(parsed.showPlanBorder, defaults.showPlanBorder),
    showAutoIllustration: asBoolean(parsed.showAutoIllustration, defaults.showAutoIllustration),
    showAutoTrees: asBoolean(parsed.showAutoTrees, defaults.showAutoTrees),
    trees,
    areas,
    lines,
    texts,
    details,
  };
}

/**
 * Computes the 2D ground shadow vector `(dx, dy)` in meters for a sun coming from `azimuthDeg`
 * (compass degrees: 0 = North/+Y, 90 = East/+X, 180 = South/-Y, 225 = SW, 270 = West/-X).
 * Map Y increases northward, so shadow is cast opposite to the sun vector.
 */
export function computeDirectionalShadowVector(
  azimuthDeg: number,
  lengthFactor: number,
  heightM: number,
): [number, number] {
  const az = Number.isFinite(azimuthDeg) ? azimuthDeg : 225;
  const lf = Number.isFinite(lengthFactor) ? Math.max(0, lengthFactor) : 0;
  const h = Number.isFinite(heightM) ? Math.max(0, heightM) : 0;
  const dist = lf * h;
  if (dist === 0) return [0, 0];
  const azRad = (az * Math.PI) / 180.0;
  const dx = -Math.sin(azRad) * dist;
  const dy = -Math.cos(azRad) * dist;
  return [Object.is(dx, -0) ? 0 : dx, Object.is(dy, -0) ? 0 : dy];
}

function mulberry32(seed: number): () => number {
  let state = (Math.floor(seed) >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates an organic, deterministic alley / tree row along segment `a -> b`.
 */
export function generateAlleyTrees(
  a: Coord2D,
  b: Coord2D,
  spacingM: number,
  kind: StudioTreeKind,
  radiusM: number,
  baseSeed: number,
): StudioTreeItem[] {
  if (
    !Number.isFinite(a[0]) ||
    !Number.isFinite(a[1]) ||
    !Number.isFinite(b[0]) ||
    !Number.isFinite(b[1])
  ) {
    return [];
  }
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthM = Math.hypot(dx, dy);
  const safeRadius = Number.isFinite(radiusM) ? Math.max(0.5, Math.min(20, radiusM)) : 3.0;
  const safeSpacing = Number.isFinite(spacingM) ? Math.max(1.0, spacingM) : 12.0;
  const cleanSeed = Number.isFinite(baseSeed) ? Math.abs(Math.floor(baseSeed)) : 1;

  if (lengthM < 0.05) {
    return [
      {
        id: `alley_${cleanSeed}_0`,
        kind,
        x: a[0],
        y: a[1],
        radiusM: safeRadius,
        seed: cleanSeed,
      },
    ];
  }

  const ux = dx / lengthM;
  const uy = dy / lengthM;
  const nx = -uy;
  const ny = ux;
  const count = Math.max(2, Math.round(lengthM / safeSpacing) + 1);
  const items: StudioTreeItem[] = [];

  for (let i = 0; i < count; i++) {
    const rng = mulberry32(cleanSeed + i * 7919 + 17);
    const tBase = count === 1 ? 0.5 : i / (count - 1);
    const tJitter =
      i === 0 || i === count - 1
        ? 0
        : (rng() - 0.5) * Math.min(0.05, 0.35 / Math.max(1, lengthM));
    const t = Math.max(0, Math.min(1, tBase + tJitter));
    const lateralOffset = (rng() - 0.5) * Math.min(0.45, safeRadius * 0.14);
    const radiusScale = 0.88 + rng() * 0.24;
    const r = Math.round(safeRadius * radiusScale * 100) / 100;

    items.push({
      id: `alley_${cleanSeed}_${i}`,
      kind,
      x: a[0] + dx * t + nx * lateralOffset,
      y: a[1] + dy * t + ny * lateralOffset,
      radiusM: r,
      seed: cleanSeed + i * 101 + 1,
    });
  }

  return items;
}

function pointToSegmentDistanceSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-18) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  const ex = px - qx;
  const ey = py - qy;
  return ex * ex + ey * ey;
}

function pointToPolylineDistance(
  px: number,
  py: number,
  pts: readonly Coord2D[],
): number {
  if (pts.length === 0) return Infinity;
  if (pts.length === 1) return Math.hypot(px - pts[0][0], py - pts[0][1]);
  let bestSq = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const dSq = pointToSegmentDistanceSq(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    if (dSq < bestSq) bestSq = dSq;
  }
  return Math.sqrt(bestSq);
}

function closeRing(ring: readonly Coord2D[]): Coord2D[] {
  if (ring.length < 3) return [];
  const out: Coord2D[] = ring.map(([x, y]): Coord2D => [x, y]);
  const first = out[0];
  const last = out[out.length - 1];
  if (Math.hypot(last[0] - first[0], last[1] - first[1]) > 1e-9) {
    out.push([first[0], first[1]]);
  }
  return out.length >= 4 ? out : [];
}

function pointInsideAnyPolygon(px: number, py: number, polys: readonly PcPolygon[]): boolean {
  for (const poly of polys) {
    if (pointInPolygon2D(px, py, poly)) return true;
  }
  return false;
}

function minDistanceToPolygons(px: number, py: number, polys: readonly PcPolygon[]): number {
  let best = Infinity;
  for (const poly of polys) {
    const d = pointToPolygonDistance2D(px, py, poly);
    if (d < best) best = d;
  }
  return best;
}

function clipSegmentInsidePolygon(
  a: Coord2D,
  b: Coord2D,
  poly: PcPolygon,
  steps = 24,
): Coord2D[] {
  const insidePts: Coord2D[] = [];
  let bestRun: Coord2D[] = [];
  let current: Coord2D[] = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = a[0] + (b[0] - a[0]) * t;
    const y = a[1] + (b[1] - a[1]) * t;
    if (pointInPolygon2D(x, y, poly)) {
      current.push([x, y]);
    } else if (current.length > 0) {
      if (current.length > bestRun.length) bestRun = current;
      current = [];
    }
  }
  if (current.length > bestRun.length) bestRun = current;
  if (bestRun.length >= 2) {
    insidePts.push(bestRun[0], bestRun[bestRun.length - 1]);
  }
  return insidePts;
}

interface PlacedCircle {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

function canPlaceTree(
  x: number,
  y: number,
  r: number,
  buildingPolys: readonly PcPolygon[],
  planPolys: readonly PcPolygon[],
  occupied: readonly PlacedCircle[],
  hostPoly?: PcPolygon,
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r)) return false;
  if (planPolys.length > 0 && !pointInsideAnyPolygon(x, y, planPolys)) return false;
  if (hostPoly && !pointInPolygon2D(x, y, hostPoly)) return false;
  if (buildingPolys.length > 0) {
    if (pointInsideAnyPolygon(x, y, buildingPolys)) return false;
    const minBuildingClearance = Math.max(1.2, r * 0.55);
    if (minDistanceToPolygons(x, y, buildingPolys) < minBuildingClearance) return false;
  }
  for (const occ of occupied) {
    if (Math.hypot(x - occ.x, y - occ.y) < r + occ.r + 0.65) {
      return false;
    }
  }
  return true;
}

/**
 * Automatically populates studio greenery (`trees` and landscape `lines`) along streets,
 * parks, and courtyards while avoiding building envelopes and existing trees.
 */
export function autoPopulateStudioGreenery(
  layers: AutoPopulateInputLayers,
  existingTrees: readonly StudioTreeItem[] = [],
): { trees: StudioTreeItem[]; lines: StudioLineItem[] } {
  const planPolys = (layers.planomrade ?? []).flatMap((f) => extractPolygons2D(f.geometry));
  const buildingPolys: PcPolygon[] = [];

  if ((layers.anvandningsomrade ?? []).length > 0) {
    const env = build3dEnvelope(layers);
    for (const feat of env.features) {
      const pt = String(feat.properties.part_type ?? '');
      if (pt === 'facade' || pt === 'korsmark_accessory') {
        buildingPolys.push(...extractPolygons2D(feat.geometry));
      }
    }
  }

  for (const feat of layers.illustration_yta ?? []) {
    const typ = String(feat.properties.typ ?? '').toLowerCase();
    if (
      typ === 'byggnad_illustration' ||
      typ === 'komplementbyggnad' ||
      typ === 'takfall_sol' ||
      typ === 'takfall_skugga'
    ) {
      buildingPolys.push(...extractPolygons2D(feat.geometry));
    }
  }

  const buildingUnion = buildingPolys.length > 0 ? unionPolygons(buildingPolys) : [];
  const occupied: PlacedCircle[] = existingTrees.map((t) => ({
    x: t.x,
    y: t.y,
    r: Math.max(0.5, t.radiusM),
  }));

  const trees: StudioTreeItem[] = [];
  const lines: StudioLineItem[] = [];
  let seq = 1;
  let lineSeq = 1;

  const tryAddTree = (
    x: number,
    y: number,
    r: number,
    kind: StudioTreeKind,
    label: string,
    hostPoly?: PcPolygon,
  ): boolean => {
    if (!canPlaceTree(x, y, r, buildingUnion, planPolys, occupied, hostPoly)) {
      return false;
    }
    const id = `auto_tree_${seq}`;
    const seed = 4200 + seq * 137;
    seq += 1;
    trees.push({
      id,
      kind,
      x,
      y,
      radiusM: Math.round(r * 100) / 100,
      seed,
      label,
    });
    occupied.push({ x, y, r });
    return true;
  };

  for (const anv of layers.anvandningsomrade ?? []) {
    const polys = extractPolygons2D(anv.geometry);
    if (polys.length === 0) continue;
    const form = String(anv.properties.anvandningsform ?? '');
    const bet = String(anv.properties.primar_beteckning ?? '');
    const baseCode = bet.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();

    if (baseCode === 'GATA' || baseCode === 'V\u00c4G' || baseCode === 'GCV\u00c4G') {
      for (const gPoly of polys) {
        const frame = principalMrrFrame(gPoly);
        if (frame.halfL < 4 || frame.halfW < 2.2) continue;
        const sideOffsets = frame.halfW >= 4.5 ? [frame.halfW * 0.68, -frame.halfW * 0.68] : [frame.halfW * 0.62];
        for (const vOff of sideOffsets) {
          const rawA: Coord2D = [
            frame.cx - frame.halfL * 0.82 * frame.uDir[0] + vOff * frame.vDir[0],
            frame.cy - frame.halfL * 0.82 * frame.uDir[1] + vOff * frame.vDir[1],
          ];
          const rawB: Coord2D = [
            frame.cx + frame.halfL * 0.82 * frame.uDir[0] + vOff * frame.vDir[0],
            frame.cy + frame.halfL * 0.82 * frame.uDir[1] + vOff * frame.vDir[1],
          ];
          const clipped = clipSegmentInsidePolygon(rawA, rawB, gPoly, 28);
          if (clipped.length < 2) continue;
          const alley = generateAlleyTrees(
            clipped[0],
            clipped[1],
            15.0,
            'lovtrad_tysk',
            3.0,
            400 + seq * 31,
          );
          for (const cand of alley) {
            tryAddTree(cand.x, cand.y, cand.radiusM, cand.kind, 'Gatutr\u00e4d (all\u00e9)', gPoly);
          }
        }
      }
    } else if (baseCode === 'PARK' || baseCode === 'NATUR' || baseCode === 'SKYDD') {
      const parkKinds: readonly StudioTreeKind[] = [
        'lovtrad_tysk',
        'solitar',
        'barrtrad',
        'prydnadstrad',
        'buske',
      ];
      for (const pPoly of polys) {
        const area = polygonArea2D(pPoly);
        const frame = principalMrrFrame(pPoly);
        const rawPathPts: Coord2D[] = [
          [
            frame.cx - frame.halfL * 0.78 * frame.uDir[0] - frame.halfW * 0.1 * frame.vDir[0],
            frame.cy - frame.halfL * 0.78 * frame.uDir[1] - frame.halfW * 0.1 * frame.vDir[1],
          ],
          [
            frame.cx + frame.halfW * 0.12 * frame.vDir[0],
            frame.cy + frame.halfW * 0.12 * frame.vDir[1],
          ],
          [
            frame.cx + frame.halfL * 0.78 * frame.uDir[0] - frame.halfW * 0.08 * frame.vDir[0],
            frame.cy + frame.halfL * 0.78 * frame.uDir[1] - frame.halfW * 0.08 * frame.vDir[1],
          ],
        ];
        const pathPts: Coord2D[] = rawPathPts.filter((pt) => pointInPolygon2D(pt[0], pt[1], pPoly));

        if (area >= 120 && pathPts.length >= 2) {
          lines.push({
            id: `auto_line_${lineSeq++}`,
            kind: 'gangstrak',
            points: pathPts,
            widthM: 2.0,
            label: 'Parkstr\u00e5k',
          });
        }

        const stepU = Math.max(9.5, Math.min(16, frame.halfL * 0.45));
        const stepV = Math.max(8.5, Math.min(14, frame.halfW * 0.55));
        let idx = 0;
        for (let u = -frame.halfL * 0.78; u <= frame.halfL * 0.78; u += stepU) {
          for (let v = -frame.halfW * 0.72; v <= frame.halfW * 0.72; v += stepV) {
            const rng = mulberry32(9100 + seq * 53 + idx * 97);
            const jU = u + (rng() - 0.5) * stepU * 0.42;
            const jV = v + (rng() - 0.5) * stepV * 0.42;
            const x = frame.cx + jU * frame.uDir[0] + jV * frame.vDir[0];
            const y = frame.cy + jU * frame.uDir[1] + jV * frame.vDir[1];
            const kind = parkKinds[idx % parkKinds.length];
            const r =
              kind === 'buske'
                ? 1.7 + rng() * 0.6
                : kind === 'solitar'
                  ? 4.0 + rng() * 0.8
                  : 2.8 + rng() * 1.1;
            tryAddTree(x, y, r, kind, 'Parkvegetation', pPoly);
            idx += 1;
          }
        }
      }
    } else if (form === 'Kvartersmark' || BUILDABLE_KVARTERSMARK_CODES.has(baseCode)) {
      const yardPolys = buildingUnion.length > 0 ? differencePolygons(polys, buildingUnion) : polys;
      const yardKinds: readonly StudioTreeKind[] = ['prydnadstrad', 'lovtrad_tysk', 'buske', 'solitar'];
      for (const yPoly of yardPolys) {
        const yArea = polygonArea2D(yPoly);
        if (yArea < 24) continue;
        const rep = representativePoint2D(yPoly);
        const frame = principalMrrFrame(yPoly);
        const candidates: Coord2D[] = [
          rep,
          [
            rep[0] + frame.uDir[0] * Math.min(7, frame.halfL * 0.4),
            rep[1] + frame.uDir[1] * Math.min(7, frame.halfL * 0.4),
          ],
          [
            rep[0] - frame.uDir[0] * Math.min(7, frame.halfL * 0.4),
            rep[1] - frame.uDir[1] * Math.min(7, frame.halfL * 0.4),
          ],
          [
            rep[0] + frame.vDir[0] * Math.min(5, frame.halfW * 0.35),
            rep[1] + frame.vDir[1] * Math.min(5, frame.halfW * 0.35),
          ],
        ];

        for (let c = 0; c < candidates.length; c++) {
          const [cx, cy] = candidates[c];
          const kind = yardKinds[c % yardKinds.length];
          const r = kind === 'buske' ? 1.6 : kind === 'solitar' ? 3.5 : 2.5;
          if (!tryAddTree(cx, cy, r, kind, 'G\u00e5rdstr\u00e4d', yPoly)) {
            tryAddTree(cx, cy, 1.6, 'buske', 'G\u00e5rdsbuske', yPoly);
          }
        }

        if (yArea >= 140 && frame.halfL >= 8) {
          const hedgeA: Coord2D = [
            frame.cx - frame.halfL * 0.55 * frame.uDir[0] + frame.halfW * 0.65 * frame.vDir[0],
            frame.cy - frame.halfL * 0.55 * frame.uDir[1] + frame.halfW * 0.65 * frame.vDir[1],
          ];
          const hedgeB: Coord2D = [
            frame.cx + frame.halfL * 0.55 * frame.uDir[0] + frame.halfW * 0.65 * frame.vDir[0],
            frame.cy + frame.halfL * 0.55 * frame.uDir[1] + frame.halfW * 0.65 * frame.vDir[1],
          ];
          const clipped = clipSegmentInsidePolygon(hedgeA, hedgeB, yPoly, 20);
          if (
            clipped.length >= 2 &&
            !pointInsideAnyPolygon(clipped[0][0], clipped[0][1], buildingUnion) &&
            !pointInsideAnyPolygon(clipped[1][0], clipped[1][1], buildingUnion)
          ) {
            lines.push({
              id: `auto_line_${lineSeq++}`,
              kind: 'hack',
              points: clipped,
              widthM: 1.0,
              label: 'G\u00e5rdsh\u00e4ck',
            });
          }
        }
      }
    }
  }

  return { trees, lines };
}

function hitTestTextItem(
  item: StudioTextItem,
  worldX: number,
  worldY: number,
  tolM: number,
): number | null {
  const halfHeight = Math.max(tolM, item.fontSizePt * 0.22);
  const halfWidth = Math.max(halfHeight, Math.min(24, item.text.length * item.fontSizePt * 0.11) + tolM * 0.5);
  const rad = -(item.rotationDeg * Math.PI) / 180.0;
  const dx = worldX - item.x;
  const dy = worldY - item.y;
  const localX = dx * Math.cos(rad) - dy * Math.sin(rad);
  const localY = dx * Math.sin(rad) + dy * Math.cos(rad);
  if (Math.abs(localX) <= halfWidth && Math.abs(localY) <= halfHeight) {
    return Math.hypot(dx, dy);
  }
  return null;
}

/**
 * Performs exact geometric hit-testing across all 5 studio categories in visual stack order:
 * `text` -> `detail` -> `tree` -> `line` -> `area`.
 */
export function hitTestStudioItem(
  doc: IllustrationStudioDocument,
  worldX: number,
  worldY: number,
  tolM: number,
): StudioSelectionHit | null {
  const tol = Number.isFinite(tolM) ? Math.max(0.05, tolM) : 1.0;

  let bestText: StudioSelectionHit | null = null;
  for (let i = doc.texts.length - 1; i >= 0; i--) {
    const t = doc.texts[i];
    const dist = hitTestTextItem(t, worldX, worldY, tol);
    if (dist !== null && (!bestText || dist < bestText.distanceM)) {
      bestText = { kind: 'text', id: t.id, distanceM: dist };
    }
  }
  if (bestText) return bestText;

  let bestDetail: StudioSelectionHit | null = null;
  for (let i = doc.details.length - 1; i >= 0; i--) {
    const d = doc.details[i];
    const dist = Math.hypot(worldX - d.x, worldY - d.y);
    const radius = Math.max(tol, (d.scale ?? 1.0) * 1.4);
    if (dist <= radius && (!bestDetail || dist < bestDetail.distanceM)) {
      bestDetail = { kind: 'detail', id: d.id, distanceM: dist };
    }
  }
  if (bestDetail) return bestDetail;

  let bestTree: StudioSelectionHit | null = null;
  for (let i = doc.trees.length - 1; i >= 0; i--) {
    const tr = doc.trees[i];
    const dist = Math.hypot(worldX - tr.x, worldY - tr.y);
    if (dist <= tr.radiusM + tol) {
      const edgeDist = Math.max(0, dist - tr.radiusM);
      if (!bestTree || edgeDist < bestTree.distanceM) {
        bestTree = { kind: 'tree', id: tr.id, distanceM: edgeDist };
      }
    }
  }
  if (bestTree) return bestTree;

  let bestLine: StudioSelectionHit | null = null;
  for (let i = doc.lines.length - 1; i >= 0; i--) {
    const ln = doc.lines[i];
    const dist = pointToPolylineDistance(worldX, worldY, ln.points);
    const threshold = Math.max(tol, (ln.widthM ?? 0) * 0.5 + tol * 0.5);
    if (dist <= threshold && (!bestLine || dist < bestLine.distanceM)) {
      bestLine = { kind: 'line', id: ln.id, distanceM: dist };
    }
  }
  if (bestLine) return bestLine;

  let bestArea: StudioSelectionHit | null = null;
  for (let i = doc.areas.length - 1; i >= 0; i--) {
    const ar = doc.areas[i];
    const closed = closeRing(ar.ring);
    if (closed.length < 4) continue;
    const poly: PcPolygon = [closed.map(([x, y]) => [x, y])];
    if (pointInPolygon2D(worldX, worldY, poly)) {
      return { kind: 'area', id: ar.id, distanceM: 0 };
    }
    const dist = pointToPolygonDistance2D(worldX, worldY, poly);
    if (dist <= tol && (!bestArea || dist < bestArea.distanceM)) {
      bestArea = { kind: 'area', id: ar.id, distanceM: dist };
    }
  }
  return bestArea;
}

export function listAllStudioFeatureIds(doc: IllustrationStudioDocument): string[] {
  return [
    ...doc.trees.map((t) => t.id),
    ...doc.areas.map((a) => a.id),
    ...doc.lines.map((l) => l.id),
    ...doc.texts.map((x) => x.id),
    ...doc.details.map((d) => d.id),
  ];
}

export function extractStudioAreaRingAsEngineFeature(
  area: StudioAreaItem,
): EngineFeature {
  const closed = closeRing(area.ring);
  return {
    fid: null,
    geometry:
      closed.length >= 4
        ? {
            type: 'Polygon',
            coordinates: [closed],
          }
        : null,
    properties: {
      id: area.id,
      material: area.material,
      hatch: area.hatch,
      label: area.label ?? STUDIO_AREA_MATERIALS[area.material].label,
    },
  };
}
