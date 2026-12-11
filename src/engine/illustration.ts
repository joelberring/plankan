/**
 * Non-binding Illustrationsplan site synthesis and 5 architectural style variants.
 *
 * Pure TypeScript port of `plankarta_core/illustrationsplan.py` and
 * `plankarta_core/illustration_styles.py` (no DOM, no `any`).
 */

import type { Polygon as PcPolygon } from 'polygon-clipping';
import {
  build3dEnvelope,
  bufferPolygon2D,
  differencePolygons,
  extractPolygons2D,
  intersectPolygons,
  multiPolygonArea2D,
  pointInPolygon2D,
  pointToPolygonDistance2D,
  polygonArea2D,
  principalMrrFrame,
  representativePoint2D,
  unionPolygons,
  type MrrFrame,
} from './envelope3d';
import type {
  Coord2D,
  EngineFeature,
  EngineGeometry,
  EngineMultiLineString,
  EngineMultiPolygon,
  EnginePoint,
  FeatureProperties,
  MultiLineString2D,
  MultiPolygon2D,
  PlanLayersMap,
} from './types';

export const NON_BINDING_BANNER = 'ILLUSTRATIONSPLAN \u2014 EJ JURIDISKT BINDANDE';
export const NON_BINDING_SUBTITLE =
  'Illustration (ej juridiskt bindande) \u2014 visar ett m\u00f6jligt utf\u00f6rande inom planens byggr\u00e4tt.';
export const DEFAULT_ILLUSTRATION_STYLE = 'arkitekt';

export type IllustrationStyleId = 'arkitekt' | 'akvarell' | 'linje' | 'minimal' | 'kvall';

export interface IllustrationStyle {
  readonly style_id: IllustrationStyleId;
  readonly label: string;
  readonly description: string;
  readonly paper: string;
  readonly gata: readonly [string, string];
  readonly trottoar: readonly [string, string];
  readonly gard: readonly [string, string];
  readonly park: readonly [string, string];
  readonly park_dot: string;
  readonly torg: readonly [string, string];
  readonly torg_joint: string;
  readonly vatten: readonly [string, string];
  readonly other: readonly [string, string];
  readonly use_plan_colors: boolean;
  readonly building: string;
  readonly roof_sun: string;
  readonly roof_shade: string;
  readonly roof_flat: string;
  readonly accessory: string;
  readonly building_outline: readonly [string, number];
  readonly shadow: readonly [number, number, string, number] | null;
  readonly roof_shade_hatch: string | null;
  readonly roof_lighten: number;
  readonly nock: readonly [string, number];
  readonly kantsten: readonly [string, number];
  readonly gangvag: readonly [string, string];
  readonly parapet: string;
  readonly tree_canopy: readonly [string, number];
  readonly tree_outline: readonly [string, number, number];
  readonly tree_highlight: readonly [string, number] | null;
  readonly tree_shadow: readonly [string, number] | null;
  readonly tree_trunk: string;
  readonly tree_second_ring: readonly [string, number] | null;
  readonly entre: readonly [string, string];
  readonly gk_line: string;
  readonly gk_building_fill: string | null;
  readonly gk_building_outline: string;
  readonly gk_contour: string;
  readonly gk_label: string;
  readonly plan_border: readonly [string, number];
  readonly accent: string;
  readonly stamp_bg: string;
  readonly stamp_border: string;
  readonly stamp_text: string;
  readonly text: string;
  readonly muted: string;
  readonly grid_rgba: string;
}

export const ILLUSTRATION_STYLES: Readonly<Record<IllustrationStyleId, IllustrationStyle>> = {
  arkitekt: {
    style_id: 'arkitekt',
    label: 'Arkitektplan',
    description:
      'Varm papperston, tak i best\u00e4mmelsernas f\u00e4rger med sol- och skuggsida, mjuka skuggor.',
    paper: '#F6F4EE',
    gata: ['#E7E3DA', '#B5B0A6'],
    trottoar: ['#F1EEE7', '#C4BFB4'],
    gard: ['#DFE8D6', '#B3C4A0'],
    park: ['#CDE0BC', '#9BB78B'],
    park_dot: '#8FAD7E',
    torg: ['#DED9CE', '#B2A998'],
    torg_joint: '#C2BAB0',
    vatten: ['#C4DCEB', '#84ACC2'],
    other: ['#F6F4EE', '#C9C4B9'],
    use_plan_colors: true,
    building: '#C96E55',
    roof_sun: '#D5816A',
    roof_shade: '#A6523B',
    roof_flat: '#D5D1C8',
    accessory: '#C4BEB4',
    building_outline: ['#3B3834', 0.24],
    shadow: [1.6, 1.2, '#242A30', 0.26],
    roof_shade_hatch: null,
    roof_lighten: 100,
    nock: ['#3A332E', 0.22],
    kantsten: ['#8F8A80', 0.25],
    gangvag: ['#EFECE2', '#8E8678'],
    parapet: '#FFFFFF',
    tree_canopy: ['#83A86B', 0.72],
    tree_outline: ['#455E37', 0.18, 0.92],
    tree_highlight: ['#B9D59E', 0.34],
    tree_shadow: ['#263024', 0.18],
    tree_trunk: '#3B502F',
    tree_second_ring: null,
    entre: ['#2C3E50', '#F6F4EE'],
    gk_line: '#B5B0A6',
    gk_building_fill: '#ECE9E2',
    gk_building_outline: '#B9B4AA',
    gk_contour: '#C9C0AE',
    gk_label: '#8A857B',
    plan_border: ['#4B555E', 0.45],
    accent: '#A64428',
    stamp_bg: '#F6EFE6',
    stamp_border: '#D9C4B4',
    stamp_text: '#7D2F18',
    text: '#1E2429',
    muted: '#5C656C',
    grid_rgba: '140,138,132,165',
  },
  akvarell: {
    style_id: 'akvarell',
    label: 'Akvarell',
    description:
      'L\u00e4tta laveringar i pastell, tak i ljusare best\u00e4mmelsef\u00e4rger, dubbla tr\u00e4dkronor och mjuka skuggor.',
    paper: '#FBF8F1',
    gata: ['#EEE9E0', '#EEE9E0'],
    trottoar: ['#F6F2EA', '#F6F2EA'],
    gard: ['#E5EED6', '#D5E2C2'],
    park: ['#D6E8C2', '#C6DCAE'],
    park_dot: '#A9C98E',
    torg: ['#F0E6D6', '#E2D5C1'],
    torg_joint: '#E6DACA',
    vatten: ['#CFE4EF', '#B5D3E3'],
    other: ['#FBF8F1', '#EDE7DC'],
    use_plan_colors: true,
    building: '#DE9A84',
    roof_sun: '#E7AE98',
    roof_shade: '#C98670',
    roof_flat: '#E9E3D8',
    accessory: '#E2DCD2',
    building_outline: ['#B9876F', 0.1],
    shadow: [2.2, 2.4, '#6E5A4A', 0.2],
    roof_shade_hatch: null,
    roof_lighten: 122,
    nock: ['#9C6B58', 0.18],
    kantsten: ['#D6CFC3', 0.2],
    gangvag: ['#F7F3EB', '#CDBFA9'],
    parapet: '#FFFFFF',
    tree_canopy: ['#9DC07E', 0.5],
    tree_outline: ['#9DC07E', 0.0, 0.0],
    tree_highlight: ['#D3E7B9', 0.45],
    tree_shadow: ['#6C7F5A', 0.14],
    tree_trunk: '#7E9466',
    tree_second_ring: ['#7FA862', 0.3],
    entre: ['#8C5A46', '#FBF8F1'],
    gk_line: '#D3CCBF',
    gk_building_fill: '#F1ECE2',
    gk_building_outline: '#E0D8CA',
    gk_contour: '#D9CFBE',
    gk_label: '#A99F90',
    plan_border: ['#8C6E5A', 0.4],
    accent: '#7A8F5A',
    stamp_bg: '#F3F5EC',
    stamp_border: '#D8DEC6',
    stamp_text: '#4F5E36',
    text: '#2E3328',
    muted: '#7A7F70',
    grid_rgba: '190,182,168,140',
  },
  linje: {
    style_id: 'linje',
    label: 'Linjeritning',
    description:
      'Svartvit, tryckv\u00e4nlig ritning: vita volymer med svarta konturer, kl\u00e4ckt skuggsida och slagskugga.',
    paper: '#FFFFFF',
    gata: ['#FFFFFF', '#FFFFFF'],
    trottoar: ['#FFFFFF', '#FFFFFF'],
    gard: ['#FFFFFF', '#FFFFFF'],
    park: ['#FFFFFF', '#FFFFFF'],
    park_dot: '#9A9A9A',
    torg: ['#FFFFFF', '#BDBDBD'],
    torg_joint: '#D2D2D2',
    vatten: ['#F2F2F2', '#7A7A7A'],
    other: ['#FFFFFF', '#FFFFFF'],
    use_plan_colors: false,
    building: '#FFFFFF',
    roof_sun: '#FFFFFF',
    roof_shade: '#FFFFFF',
    roof_flat: '#FFFFFF',
    accessory: '#F4F4F4',
    building_outline: ['#000000', 0.35],
    shadow: [1.4, 0.0, '#000000', 0.16],
    roof_shade_hatch: '#000000',
    roof_lighten: 100,
    nock: ['#000000', 0.25],
    kantsten: ['#000000', 0.25],
    gangvag: ['#FFFFFF', '#000000'],
    parapet: '#000000',
    tree_canopy: ['#FFFFFF', 0.85],
    tree_outline: ['#000000', 0.2, 1.0],
    tree_highlight: null,
    tree_shadow: ['#000000', 0.1],
    tree_trunk: '#000000',
    tree_second_ring: null,
    entre: ['#000000', '#FFFFFF'],
    gk_line: '#8A8A8A',
    gk_building_fill: null,
    gk_building_outline: '#8A8A8A',
    gk_contour: '#B0B0B0',
    gk_label: '#6E6E6E',
    plan_border: ['#000000', 0.5],
    accent: '#000000',
    stamp_bg: '#FFFFFF',
    stamp_border: '#000000',
    stamp_text: '#000000',
    text: '#000000',
    muted: '#4A4A4A',
    grid_rgba: '120,120,120,180',
  },
  minimal: {
    style_id: 'minimal',
    label: 'Vita volymer',
    description:
      'Ljust diagram: vita byggnader med kraftig mjuk skugga mot stilla gr\u00e5toner och d\u00e4mpad gr\u00f6nska.',
    paper: '#F1F0EC',
    gata: ['#E3E2DD', '#E3E2DD'],
    trottoar: ['#EBEAE6', '#EBEAE6'],
    gard: ['#E1E6DA', '#E1E6DA'],
    park: ['#D3DDC8', '#D3DDC8'],
    park_dot: '#BFCCB2',
    torg: ['#E8E5DE', '#E8E5DE'],
    torg_joint: '#DDD9D0',
    vatten: ['#D2DDE5', '#C3D1DB'],
    other: ['#F1F0EC', '#F1F0EC'],
    use_plan_colors: false,
    building: '#FFFFFF',
    roof_sun: '#FFFFFF',
    roof_shade: '#ECEAE5',
    roof_flat: '#FAF9F6',
    accessory: '#F7F6F3',
    building_outline: ['#D2CFC8', 0.1],
    shadow: [2.6, 2.6, '#38352F', 0.34],
    roof_shade_hatch: null,
    roof_lighten: 100,
    nock: ['#D2CEC6', 0.18],
    kantsten: ['#D3D1CB', 0.18],
    gangvag: ['#F6F5F2', '#CFCBC2'],
    parapet: '#E3E0D9',
    tree_canopy: ['#B5C5A1', 0.88],
    tree_outline: ['#B5C5A1', 0.0, 0.0],
    tree_highlight: ['#CBD7BC', 0.55],
    tree_shadow: ['#38352F', 0.16],
    tree_trunk: '#93A47F',
    tree_second_ring: null,
    entre: ['#38352F', '#FFFFFF'],
    gk_line: '#D2CFC8',
    gk_building_fill: '#E6E4DF',
    gk_building_outline: '#E6E4DF',
    gk_contour: '#DAD6CD',
    gk_label: '#A9A59C',
    plan_border: ['#38352F', 0.4],
    accent: '#38352F',
    stamp_bg: '#F1F0EC',
    stamp_border: '#D2CFC8',
    stamp_text: '#38352F',
    text: '#2A2825',
    muted: '#7A766E',
    grid_rgba: '170,166,158,150',
  },
  kvall: {
    style_id: 'kvall',
    label: 'Kv\u00e4llsbild',
    description:
      'M\u00f6rk presentationsbild: ljusa varma volymer mot skifferbl\u00e5 mark, djup gr\u00f6nska och guldgula entr\u00e9er.',
    paper: '#1E2528',
    gata: ['#2B3437', '#3A4549'],
    trottoar: ['#323C40', '#3D484C'],
    gard: ['#28362E', '#33453A'],
    park: ['#2C4232', '#38533F'],
    park_dot: '#4E7155',
    torg: ['#384145', '#444E52'],
    torg_joint: '#475156',
    vatten: ['#1C3442', '#2D5266'],
    other: ['#1E2528', '#2A3236'],
    use_plan_colors: false,
    building: '#E9DEC9',
    roof_sun: '#F2E8D5',
    roof_shade: '#C9BBA2',
    roof_flat: '#E2D6C0',
    accessory: '#9E9688',
    building_outline: ['#0E1214', 0.2],
    shadow: [2.0, 1.8, '#000000', 0.55],
    roof_shade_hatch: null,
    roof_lighten: 100,
    nock: ['#8E7F68', 0.2],
    kantsten: ['#55646A', 0.25],
    gangvag: ['#3A4549', '#7F8E93'],
    parapet: '#FFF6E2',
    tree_canopy: ['#5F8456', 0.85],
    tree_outline: ['#3A5534', 0.18, 0.9],
    tree_highlight: ['#86AC78', 0.4],
    tree_shadow: ['#000000', 0.35],
    tree_trunk: '#2A3A26',
    tree_second_ring: null,
    entre: ['#F2C14E', '#1E2528'],
    gk_line: '#48545A',
    gk_building_fill: '#283034',
    gk_building_outline: '#3A4448',
    gk_contour: '#3F5047',
    gk_label: '#7D898E',
    plan_border: ['#F2C14E', 0.45],
    accent: '#C8962E',
    stamp_bg: '#1E2528',
    stamp_border: '#C8962E',
    stamp_text: '#F2C14E',
    text: '#1E2429',
    muted: '#5C656C',
    grid_rgba: '110,124,130,170',
  },
};

export function listIllustrationStyles(): IllustrationStyleId[] {
  return Object.keys(ILLUSTRATION_STYLES) as IllustrationStyleId[];
}

export function getIllustrationStyle(styleId?: string | null): IllustrationStyle {
  const raw = (styleId ?? DEFAULT_ILLUSTRATION_STYLE).trim().toLowerCase();
  const aliases: Readonly<Record<string, IllustrationStyleId>> = {
    standard: 'arkitekt',
    svartvit: 'linje',
    vit: 'minimal',
    mork: 'kvall',
    'm\u00f6rk': 'kvall',
    'kv\u00e4ll': 'kvall',
    pastell: 'akvarell',
  };
  const resolved = (aliases[raw] ?? raw) as string;
  if (resolved in ILLUSTRATION_STYLES) {
    return ILLUSTRATION_STYLES[resolved as IllustrationStyleId];
  }
  throw new Error(
    `Ok\u00e4nd illustrationsstil ${JSON.stringify(styleId)}. V\u00e4lj bland: ${listIllustrationStyles().join(', ')}`,
  );
}

function svgWrap(inner: string, w = 34, h = 16): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" ` +
    `style="vertical-align:middle;display:inline-block;">${inner}</svg>`
  );
}

export function legendSwatches(styleId?: string | null): Record<string, string> {
  const st = getIllustrationStyle(styleId);
  const [oc, ow] = st.building_outline;
  const swO = Math.max(0.0, ow * 3.2);
  let so = '';
  if (st.shadow) {
    so = `<rect x="5" y="4" width="24" height="10" fill="${st.shadow[2]}" fill-opacity="${st.shadow[3].toFixed(2)}"/>`;
  }
  const roofS = st.use_plan_colors ? '#D5816A' : st.roof_sun;
  const roofD = st.use_plan_colors ? '#A6523B' : st.roof_shade;
  let hatch = '';
  if (st.roof_shade_hatch) {
    for (let x = 3; x < 27; x += 3) {
      hatch += `<line x1="${x}" y1="12" x2="${x + 5}" y2="7" stroke="#000" stroke-width="0.5"/>`;
    }
  }
  const stroke = ow > 0 ? `stroke="${oc}" stroke-width="${swO.toFixed(1)}"` : 'stroke="none"';

  const box = (fill: readonly [string, string], extra = ''): string => {
    const [f, o] = fill;
    return svgWrap(`<rect x="2" y="2" width="30" height="12" fill="${f}" stroke="${o}" stroke-width="0.8"/>${extra}`);
  };

  let treeParts = '';
  if (st.tree_shadow) {
    treeParts += `<circle cx="18.6" cy="9.2" r="5.4" fill="${st.tree_shadow[0]}" fill-opacity="${st.tree_shadow[1].toFixed(2)}"/>`;
  }
  if (st.tree_second_ring) {
    treeParts += `<circle cx="18" cy="8.4" r="4.7" fill="${st.tree_second_ring[0]}" fill-opacity="${st.tree_second_ring[1].toFixed(2)}"/>`;
  }
  const [toc, tow] = st.tree_outline;
  treeParts +=
    `<circle cx="17" cy="8" r="5.4" fill="${st.tree_canopy[0]}" fill-opacity="${st.tree_canopy[1].toFixed(2)}" ` +
    (tow > 0 ? `stroke="${toc}" stroke-width="${Math.max(0.6, tow * 4).toFixed(1)}"` : '') +
    '/>';
  if (st.tree_highlight) {
    treeParts += `<circle cx="15.5" cy="6.6" r="3.1" fill="${st.tree_highlight[0]}" fill-opacity="${st.tree_highlight[1].toFixed(2)}"/>`;
  }

  const dots = (
    [
      [8, 6],
      [17, 10],
      [25, 6],
      [13, 11],
      [22, 11],
    ] as const
  )
    .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="0.9" fill="${st.park_dot}"/>`)
    .join('');

  const joints =
    [6, 10]
      .map((y) => `<line x1="2" y1="${y}" x2="32" y2="${y}" stroke="${st.torg_joint}" stroke-width="0.5"/>`)
      .join('') +
    [10, 18, 26]
      .map((x) => `<line x1="${x}" y1="2" x2="${x}" y2="14" stroke="${st.torg_joint}" stroke-width="0.5"/>`)
      .join('');

  return {
    building_pitched: svgWrap(
      `${so}<rect x="3" y="2" width="24" height="5" fill="${roofS}"/>` +
        `<rect x="3" y="7" width="24" height="5" fill="${roofD}"/>${hatch}` +
        `<rect x="3" y="2" width="24" height="10" fill="none" ${stroke}/>` +
        `<line x1="3" y1="7" x2="27" y2="7" stroke="${st.nock[0]}" stroke-width="1.0"/>`,
    ),
    accessory: svgWrap(
      (so ? so.replace('x="5" y="4" width="24" height="10"', 'x="9" y="5" width="16" height="8"') : '') +
        `<rect x="7" y="3.5" width="16" height="8" fill="${st.accessory}" ${stroke}/>`,
    ),
    street_curb: svgWrap(
      `<rect x="2" y="2" width="30" height="12" fill="${st.trottoar[0]}" stroke="${st.trottoar[1]}" stroke-width="0.7"/>` +
        `<rect x="2" y="4.5" width="30" height="7" fill="${st.gata[0]}"/>` +
        `<line x1="2" y1="4.5" x2="32" y2="4.5" stroke="${st.kantsten[0]}" stroke-width="0.9"/>` +
        `<line x1="2" y1="11.5" x2="32" y2="11.5" stroke="${st.kantsten[0]}" stroke-width="0.9"/>`,
    ),
    plaza: box(st.torg, joints),
    footpath: svgWrap(
      st.style_id !== 'linje'
        ? `<line x1="2" y1="8" x2="32" y2="8" stroke="${st.gangvag[0]}" stroke-width="5" stroke-linecap="round"/>` +
            `<line x1="3" y1="8" x2="31" y2="8" stroke="${st.gangvag[1]}" stroke-width="1.2" stroke-dasharray="4,2.5"/>`
        : '<line x1="2" y1="5.5" x2="32" y2="5.5" stroke="#000" stroke-width="0.7"/>' +
            '<line x1="2" y1="10.5" x2="32" y2="10.5" stroke="#000" stroke-width="0.7"/>',
    ),
    courtyard: box(st.gard),
    park: box(st.park, dots),
    tree: svgWrap(`${treeParts}<circle cx="17" cy="8" r="1.0" fill="${st.tree_trunk}"/>`),
    water: box(
      st.vatten,
      `<line x1="6" y1="7" x2="15" y2="7" stroke="${st.vatten[1]}" stroke-width="0.7"/>` +
        `<line x1="19" y1="10" x2="28" y2="10" stroke="${st.vatten[1]}" stroke-width="0.7"/>`,
    ),
    entrance: svgWrap(
      `<polygon points="11,3.5 23,8 11,12.5" fill="${st.entre[0]}" stroke="${st.entre[1]}" stroke-width="1.0"/>`,
    ),
    plan_border: svgWrap(
      `<line x1="2" y1="8" x2="32" y2="8" stroke="${st.plan_border[0]}" stroke-width="1.4" stroke-dasharray="6,2,1.2,2"/>`,
    ),
  };
}

// ---------------------------------------------------------------------------
// Site synthesis helpers
// ---------------------------------------------------------------------------

const SUN_DIR_NW: Coord2D = [-0.70710678, 0.70710678];
const PARK_TREE_RADII: readonly number[] = [3.4, 2.8, 3.9, 3.1, 4.1, 2.7, 3.6];
const STREET_TREE_RADII: readonly number[] = [2.4, 2.7, 2.3, 2.8, 2.5];
const COURTYARD_TREE_RADII: readonly number[] = [2.2, 2.6, 2.4, 2.8];
const BUILDABLE_CODES_SET: ReadonlySet<string> = new Set([
  'B',
  'C',
  'H',
  'K',
  'D',
  'S',
  'U',
  'E',
  'J',
  'F',
  'G',
  'P',
  'T',
  'V',
  'L',
  'N',
  'O',
  'R',
  'Z',
]);

export interface IllustrationYtaProperties extends FeatureProperties {
  objekt_uuid: string;
  typ: string;
  label: string;
  beskrivning: string;
  farg_hex: string;
}

export interface IllustrationLinjeProperties extends FeatureProperties {
  objekt_uuid: string;
  typ: string;
  label: string;
  beskrivning: string;
}

export interface IllustrationPunktProperties extends FeatureProperties {
  objekt_uuid: string;
  typ: string;
  label: string;
  radius_m: number;
}

export type IllustrationInputLayers = Pick<
  PlanLayersMap,
  'anvandningsomrade' | 'egenskapsomrade' | 'egenskapslinje' | 'planomrade'
> & {
  readonly egenskapspunkt?: readonly EngineFeature[];
  readonly byggratt_3d?: readonly EngineFeature[];
  readonly illustration_yta?: readonly EngineFeature[];
  readonly grundkarta_linje?: readonly EngineFeature[];
  readonly grundkarta_punkt?: readonly EngineFeature[];
  readonly grundkarta_hojd?: readonly EngineFeature[];
};

export interface GenerateIllustrationsplanOptions {
  readonly force?: boolean;
  readonly idFactory?: () => string;
}

export interface IllustrationsplanResult {
  readonly illustration_yta: EngineFeature<IllustrationYtaProperties>[];
  readonly illustration_linje: EngineFeature<IllustrationLinjeProperties>[];
  readonly illustration_punkt: EngineFeature<IllustrationPunktProperties>[];
  readonly rotationByUuid: Record<string, number>;
  readonly ytaCount: number;
  readonly linjeCount: number;
  readonly punktCount: number;
  readonly synthesized: boolean;
}

function createUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

export function adjustHexLuminance(hexColor: string, factor: number): string {
  let cleaned = String(hexColor || '#C96E55').trim().replace(/^#/, '');
  if (cleaned.length !== 6) cleaned = 'C96E55';
  let r = Number.parseInt(cleaned.slice(0, 2), 16);
  let g = Number.parseInt(cleaned.slice(2, 4), 16);
  let b = Number.parseInt(cleaned.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    r = 201;
    g = 110;
    b = 85;
  }

  if (factor >= 0.0) {
    const f = Math.min(1.0, factor);
    r = Math.round(r + (255 - r) * f);
    g = Math.round(g + (255 - g) * f);
    b = Math.round(b + (255 - b) * f);
  } else {
    const f = Math.max(0.0, 1.0 + factor);
    r = Math.round(r * f);
    g = Math.round(g * f);
    b = Math.round(b * f);
  }

  r = Math.max(0, Math.min(255, r));
  g = Math.max(0, Math.min(255, g));
  b = Math.max(0, Math.min(255, b));
  return `#${r.toString(16).padStart(2, '0').toUpperCase()}${g.toString(16).padStart(2, '0').toUpperCase()}${b.toString(16).padStart(2, '0').toUpperCase()}`;
}

function bufferPolygonRound(poly: PcPolygon, deltaM: number): PcPolygon[] {
  return bufferPolygon2D(poly, deltaM, 16);
}

function bufferMultiPolygonRound(polys: readonly PcPolygon[], deltaM: number): PcPolygon[] {
  if (polys.length === 0) return [];
  const pieces = polys.flatMap((p) => bufferPolygonRound(p, deltaM));
  return unionPolygons(pieces);
}

function uvXy(u: number, v: number, frame: MrrFrame): Coord2D {
  return [
    frame.cx + u * frame.uDir[0] + v * frame.vDir[0],
    frame.cy + u * frame.uDir[1] + v * frame.vDir[1],
  ];
}

function toMultiPolygonGeom(polys: readonly PcPolygon[]): EngineMultiPolygon | null {
  const clean = polys.filter((p) => polygonArea2D(p) > 1e-6);
  if (clean.length === 0) return null;
  return {
    type: 'MultiPolygon',
    coordinates: clean as unknown as MultiPolygon2D,
  };
}

function toMultiLineGeom(lines: readonly (readonly Coord2D[])[]): EngineMultiLineString | null {
  const clean: Coord2D[][] = [];
  for (const ln of lines) {
    if (lineLength2D(ln) > 1e-3 && ln.length >= 2) {
      clean.push([...ln]);
    }
  }
  if (clean.length === 0) return null;
  return {
    type: 'MultiLineString',
    coordinates: clean as unknown as MultiLineString2D,
  };
}

function lineLength2D(line: readonly Coord2D[]): number {
  let total = 0;
  for (let i = 0; i < line.length - 1; i++) {
    total += Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
  }
  return total;
}

function interpolateLineAt(line: readonly Coord2D[], dist: number): Coord2D {
  if (line.length === 0) return [0, 0];
  if (line.length === 1 || dist <= 0) return line[0];
  let acc = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (segLen <= 1e-12) continue;
    if (acc + segLen >= dist) {
      const t = (dist - acc) / segLen;
      return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    }
    acc += segLen;
  }
  return line[line.length - 1];
}

function samplePointsAlongLine(line: readonly Coord2D[], spacing: number, margin = 6.0): Coord2D[] {
  const len = lineLength2D(line);
  if (len < 2.0 * margin) {
    return len > 2.0 ? [interpolateLineAt(line, len * 0.5)] : [];
  }
  const pts: Coord2D[] = [];
  let d = margin;
  while (d <= len - margin) {
    pts.push(interpolateLineAt(line, d));
    d += spacing;
  }
  return pts;
}

function segmentIntersectionT(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): number | null {
  const rdx = bx - ax;
  const rdy = by - ay;
  const sdx = dx - cx;
  const sdy = dy - cy;
  const denom = rdx * sdy - rdy * sdx;
  if (Math.abs(denom) <= 1e-12) return null;
  const qpx = cx - ax;
  const qpy = cy - ay;
  const t = (qpx * sdy - qpy * sdx) / denom;
  const u = (qpx * rdy - qpy * rdx) / denom;
  if (t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) {
    return t;
  }
  return null;
}

function clipPolylineToPolygon(polyline: readonly Coord2D[], poly: PcPolygon): Coord2D[][] {
  const outLines: Coord2D[][] = [];
  let current: Coord2D[] = [];

  for (let s = 0; s < polyline.length - 1; s++) {
    const a = polyline[s];
    const b = polyline[s + 1];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= 1e-9) continue;
    const ts: number[] = [0.0, 1.0];

    for (const ring of poly) {
      for (let i = 0; i < ring.length - 1; i++) {
        const t = segmentIntersectionT(
          a[0],
          a[1],
          b[0],
          b[1],
          ring[i][0],
          ring[i][1],
          ring[i + 1][0],
          ring[i + 1][1],
        );
        if (t !== null) ts.push(t);
      }
    }
    ts.sort((x, y) => x - y);
    const dedupTs: number[] = [];
    for (const t of ts) {
      if (dedupTs.length === 0 || t - dedupTs[dedupTs.length - 1] > 1e-7) {
        dedupTs.push(t);
      }
    }

    for (let k = 0; k < dedupTs.length - 1; k++) {
      const t0 = dedupTs[k];
      const t1 = dedupTs[k + 1];
      const tm = 0.5 * (t0 + t1);
      const mx = a[0] + tm * (b[0] - a[0]);
      const my = a[1] + tm * (b[1] - a[1]);
      if (pointInPolygon2D(mx, my, poly) || pointToPolygonDistance2D(mx, my, poly) <= 1e-5) {
        const p0: Coord2D = [a[0] + t0 * (b[0] - a[0]), a[1] + t0 * (b[1] - a[1])];
        const p1: Coord2D = [a[0] + t1 * (b[0] - a[0]), a[1] + t1 * (b[1] - a[1])];
        if (current.length === 0) {
          current.push(p0, p1);
        } else {
          const last = current[current.length - 1];
          if (Math.hypot(last[0] - p0[0], last[1] - p0[1]) <= 1e-5) {
            current.push(p1);
          } else {
            if (current.length >= 2) outLines.push(current);
            current = [p0, p1];
          }
        }
      } else if (current.length >= 2) {
        outLines.push(current);
        current = [];
      } else {
        current = [];
      }
    }
  }
  if (current.length >= 2) outLines.push(current);
  return outLines;
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): readonly [number, number, number] {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-18) {
    const ex = px - ax;
    const ey = py - ay;
    return [ex * ex + ey * ey, ax, ay];
  }
  const t = Math.max(0.0, Math.min(1.0, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  const ex = px - qx;
  const ey = py - qy;
  return [ex * ex + ey * ey, qx, qy];
}

function nearestPointInMultiPolygon(px: number, py: number, polys: readonly PcPolygon[]): Coord2D | null {
  if (polys.length === 0) return null;
  for (const p of polys) {
    if (pointInPolygon2D(px, py, p)) return [px, py];
  }
  let bestSq = Infinity;
  let bestPt: Coord2D | null = null;
  for (const p of polys) {
    for (const ring of p) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [dSq, qx, qy] = pointToSegmentDistSq(
          px,
          py,
          ring[i][0],
          ring[i][1],
          ring[i + 1][0],
          ring[i + 1][1],
        );
        if (dSq < bestSq) {
          bestSq = dSq;
          bestPt = [qx, qy];
        }
      }
    }
  }
  return bestPt;
}

function distancePointToMultiPolygon(px: number, py: number, polys: readonly PcPolygon[]): number {
  let best = Infinity;
  for (const p of polys) {
    const d = pointToPolygonDistance2D(px, py, p);
    if (d < best) best = d;
  }
  return best;
}

function extractLines2D(geom: EngineGeometry | null | undefined): Coord2D[][] {
  if (!geom) return [];
  const toLine = (coords: readonly (readonly number[])[]): Coord2D[] =>
    coords.map((c): Coord2D => [c[0], c[1]]);
  if (geom.type === 'LineString') return [toLine(geom.coordinates)];
  if (geom.type === 'MultiLineString') return geom.coordinates.map(toLine);
  if (geom.type === 'GeometryCollection') {
    const out: Coord2D[][] = [];
    for (const sub of geom.geometries) out.push(...extractLines2D(sub));
    return out;
  }
  return [];
}

function distancePointToLines(px: number, py: number, lines: readonly (readonly Coord2D[])[]): number {
  let bestSq = Infinity;
  for (const line of lines) {
    for (let i = 0; i < line.length - 1; i++) {
      const [dSq] = pointToSegmentDistSq(
        px,
        py,
        line[i][0],
        line[i][1],
        line[i + 1][0],
        line[i + 1][1],
      );
      if (dSq < bestSq) bestSq = dSq;
    }
  }
  return Math.sqrt(bestSq);
}

function distanceSegmentToLines(
  a: Coord2D,
  b: Coord2D,
  lines: readonly (readonly Coord2D[])[],
): number {
  const mid: Coord2D = [0.5 * (a[0] + b[0]), 0.5 * (a[1] + b[1])];
  return Math.min(
    distancePointToLines(a[0], a[1], lines),
    distancePointToLines(mid[0], mid[1], lines),
    distancePointToLines(b[0], b[1], lines),
  );
}

function splitPitchedRoofPlanes(
  bPoly: PcPolygon,
  roofColor: string,
  roofType: string,
  bet: string,
  makeUuid: () => string,
): {
  roofYtor: EngineFeature<IllustrationYtaProperties>[];
  roofLinjer: EngineFeature<IllustrationLinjeProperties>[];
} {
  const roofYtor: EngineFeature<IllustrationYtaProperties>[] = [];
  const roofLinjer: EngineFeature<IllustrationLinjeProperties>[] = [];
  const frame = principalMrrFrame(bPoly);
  const padL = Math.max(frame.halfL * 1.5, frame.halfL + 2.0);
  const padW = Math.max(frame.halfW * 1.5, frame.halfW + 2.0);

  const makeRect = (u0: number, u1: number, v0: number, v1: number): PcPolygon => {
    const p0 = uvXy(u0, v0, frame);
    const p1 = uvXy(u1, v0, frame);
    const p2 = uvXy(u1, v1, frame);
    const p3 = uvXy(u0, v1, frame);
    return [
      [
        [p0[0], p0[1]],
        [p1[0], p1[1]],
        [p2[0], p2[1]],
        [p3[0], p3[1]],
        [p0[0], p0[1]],
      ],
    ];
  };

  const posHalf = intersectPolygons([bPoly], [makeRect(-padL, padL, 0.0, padW)]);
  const negHalf = intersectPolygons([bPoly], [makeRect(-padL, padL, -padW, 0.0)]);

  const dotSun = frame.vDir[0] * SUN_DIR_NW[0] + frame.vDir[1] * SUN_DIR_NW[1];
  const solPolys = dotSun >= 0.0 ? posHalf : negHalf;
  const skuggaPolys = dotSun >= 0.0 ? negHalf : posHalf;

  const solHex = adjustHexLuminance(roofColor, +0.11);
  const skuggaHex = adjustHexLuminance(roofColor, -0.13);

  const solMp = toMultiPolygonGeom(solPolys);
  if (solMp) {
    roofYtor.push({
      fid: null,
      geometry: solMp,
      properties: {
        objekt_uuid: makeUuid(),
        typ: 'takfall_sol',
        label: `Takfall solsida ${bet}`.trim(),
        beskrivning: `Solbelyst takfall (${roofType})`,
        farg_hex: solHex,
      },
    });
  }

  const skuggaMp = toMultiPolygonGeom(skuggaPolys);
  if (skuggaMp) {
    roofYtor.push({
      fid: null,
      geometry: skuggaMp,
      properties: {
        objekt_uuid: makeUuid(),
        typ: 'takfall_skugga',
        label: `Takfall skuggsida ${bet}`.trim(),
        beskrivning: `Skuggat takfall (${roofType})`,
        farg_hex: skuggaHex,
      },
    });
  }

  const rt = roofType.trim().toLowerCase();
  const clippedLines: Coord2D[][] = [];
  if (rt === 'valmat' && frame.halfL > frame.halfW * 1.15) {
    const hipInset = Math.min(frame.halfW * 0.72, frame.halfL * 0.28);
    const rStart = uvXy(-(frame.halfL - hipInset), 0.0, frame);
    const rEnd = uvXy(frame.halfL - hipInset, 0.0, frame);
    const candidates: Coord2D[][] = [
      [rStart, rEnd],
      [rStart, uvXy(-frame.halfL * 1.05, frame.halfW * 1.05, frame)],
      [rStart, uvXy(-frame.halfL * 1.05, -frame.halfW * 1.05, frame)],
      [rEnd, uvXy(frame.halfL * 1.05, frame.halfW * 1.05, frame)],
      [rEnd, uvXy(frame.halfL * 1.05, -frame.halfW * 1.05, frame)],
    ];
    for (const ln of candidates) {
      clippedLines.push(...clipPolylineToPolygon(ln, bPoly));
    }
  } else {
    const ridgeRaw: Coord2D[] = [
      uvXy(-frame.halfL * 1.1, 0.0, frame),
      uvXy(frame.halfL * 1.1, 0.0, frame),
    ];
    clippedLines.push(...clipPolylineToPolygon(ridgeRaw, bPoly));
  }

  const mls = toMultiLineGeom(clippedLines);
  if (mls) {
    roofLinjer.push({
      fid: null,
      geometry: mls,
      properties: {
        objekt_uuid: makeUuid(),
        typ: 'nocklinje',
        label: 'Taknock (illustration)',
        beskrivning: `Illustrativ taknock (${roofType})`,
      },
    });
  }

  return { roofYtor, roofLinjer };
}

function mergedFacadeSegments(bPoly: PcPolygon): Array<readonly [Coord2D, Coord2D]> {
  const outer = bPoly[0] ?? [];
  if (outer.length < 4) return [];
  const raw: Coord2D[] = outer.slice(0, outer.length - 1).map(([x, y]): Coord2D => [x, y]);
  if (raw.length < 3) return [];

  let verts: Coord2D[] = [];
  const n = raw.length;
  for (let i = 0; i < n; i++) {
    const prevPt = raw[(i - 1 + n) % n];
    const currPt = raw[i];
    const nextPt = raw[(i + 1) % n];
    const v1x = currPt[0] - prevPt[0];
    const v1y = currPt[1] - prevPt[1];
    const v2x = nextPt[0] - currPt[0];
    const v2y = nextPt[1] - currPt[1];
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 1e-6 || l2 < 1e-6) continue;
    const cosA = (v1x * v2x + v1y * v2y) / (l1 * l2);
    if (cosA > 0.9994) continue;
    verts.push(currPt);
  }
  if (verts.length < 3) verts = raw;

  const segs: Array<readonly [Coord2D, Coord2D]> = [];
  for (let i = 0; i < verts.length; i++) {
    const p0 = verts[i];
    const p1 = verts[(i + 1) % verts.length];
    if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) > 1e-3) {
      segs.push([p0, p1]);
    }
  }
  return segs;
}

function chooseFacadeEntrancePoint(
  bPoly: PcPolygon,
  gataPolys: readonly PcPolygon[],
  utfartLines: readonly (readonly Coord2D[])[],
): Coord2D {
  const segs = mergedFacadeSegments(bPoly);
  if (segs.length === 0) {
    return representativePoint2D(bPoly);
  }
  const substantial = segs.filter(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]) >= 3.0);
  const candidates = substantial.length > 0 ? substantial : segs;

  const scored: Array<readonly [number, number, Coord2D]> = [];
  const fallback: Array<readonly [number, number, Coord2D]> = [];

  for (const [p0, p1] of candidates) {
    const segLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const mid: Coord2D = [0.5 * (p0[0] + p1[0]), 0.5 * (p0[1] + p1[1])];
    const distGata = distancePointToMultiPolygon(mid[0], mid[1], gataPolys);
    fallback.push([distGata, -segLen, mid]);
    if (utfartLines.length > 0) {
      const dMid = distancePointToLines(mid[0], mid[1], utfartLines);
      const dSeg = distanceSegmentToLines(p0, p1, utfartLines);
      if (dMid < 2.0 || dSeg < 1.2) continue;
    }
    scored.push([distGata, -segLen, mid]);
  }

  const pool = scored.length > 0 ? scored : fallback;
  pool.sort((a, b) => {
    const da = Math.round(a[0] * 1000) / 1000;
    const db = Math.round(b[0] * 1000) / 1000;
    if (da !== db) return da - db;
    return a[1] - b[1];
  });
  return pool[0][2];
}

function fitTreeInsideBounds(
  pt: Coord2D,
  desiredR: number,
  hostPoly: PcPolygon,
  planUnion: readonly PcPolygon[],
  minR = 1.6,
  maxNudgeM = 4.0,
): readonly [Coord2D, number] | null {
  const rawRadii = [
    desiredR,
    Math.max(minR, Math.round(desiredR * 0.82 * 100) / 100),
    Math.max(minR, Math.round(desiredR * 0.68 * 100) / 100),
    minR,
  ];
  const seenR: number[] = [];
  for (const r of rawRadii) {
    const rc = Math.round(Math.max(minR, r) * 100) / 100;
    if (!seenR.includes(rc)) seenR.push(rc);
  }

  for (const r of seenR) {
    const margin = r + 0.55;
    const safeHost = bufferPolygonRound(hostPoly, -margin);
    if (safeHost.length === 0) continue;
    let safe = safeHost;
    if (planUnion.length > 0) {
      const safePlan = bufferMultiPolygonRound(planUnion, -margin);
      if (safePlan.length === 0) continue;
      safe = intersectPolygons(safeHost, safePlan);
      if (safe.length === 0) continue;
    }
    if (safe.some((sp) => pointInPolygon2D(pt[0], pt[1], sp))) {
      return [pt, r];
    }
    const snapped = nearestPointInMultiPolygon(pt[0], pt[1], safe);
    if (snapped && Math.hypot(pt[0] - snapped[0], pt[1] - snapped[1]) <= maxNudgeM) {
      const inner = bufferMultiPolygonRound(safe, -0.15);
      if (inner.length > 0) {
        const snappedIn = nearestPointInMultiPolygon(pt[0], pt[1], inner);
        if (snappedIn && Math.hypot(pt[0] - snappedIn[0], pt[1] - snappedIn[1]) <= maxNudgeM) {
          return [snappedIn, r];
        }
      }
      return [snapped, r];
    }
  }
  return null;
}

function computeInwardEntranceAzimuth(bPoly: PcPolygon, entrancePt: Coord2D): number {
  const outer = bPoly[0] ?? [];
  let bestDist = Infinity;
  let bestSeg: readonly [Coord2D, Coord2D] | null = null;
  for (let i = 0; i < outer.length - 1; i++) {
    const p0: Coord2D = [outer[i][0], outer[i][1]];
    const p1: Coord2D = [outer[i + 1][0], outer[i + 1][1]];
    if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 1e-6) continue;
    const [dSq] = pointToSegmentDistSq(entrancePt[0], entrancePt[1], p0[0], p0[1], p1[0], p1[1]);
    const d = Math.sqrt(dSq);
    if (d < bestDist) {
      bestDist = d;
      bestSeg = [p0, p1];
    }
  }
  if (bestSeg) {
    const [a, b] = bestSeg;
    const sx = b[0] - a[0];
    const sy = b[1] - a[1];
    const sl = Math.hypot(sx, sy);
    const n1: Coord2D = [-sy / sl, sx / sl];
    const n2: Coord2D = [sy / sl, -sx / sl];
    const probe = 0.25;
    const in1 = pointInPolygon2D(entrancePt[0] + n1[0] * probe, entrancePt[1] + n1[1] * probe, bPoly);
    const in2 = pointInPolygon2D(entrancePt[0] + n2[0] * probe, entrancePt[1] + n2[1] * probe, bPoly);
    if (in1 && !in2) {
      return Math.round((((Math.atan2(n1[0], n1[1]) * 180.0) / Math.PI) + 360.0) % 360.0 * 10) / 10;
    }
    if (in2 && !in1) {
      return Math.round((((Math.atan2(n2[0], n2[1]) * 180.0) / Math.PI) + 360.0) % 360.0 * 10) / 10;
    }
  }
  const inner = representativePoint2D(bPoly);
  const dx = inner[0] - entrancePt[0];
  const dy = inner[1] - entrancePt[1];
  if (Math.hypot(dx, dy) < 1e-6) return 0.0;
  return Math.round((((Math.atan2(dx, dy) * 180.0) / Math.PI) + 360.0) % 360.0 * 10) / 10;
}

export function generateIllustrationsplan(
  layers: IllustrationInputLayers,
  options: GenerateIllustrationsplanOptions = {},
): IllustrationsplanResult {
  const makeUuid = options.idFactory ?? createUuid;
  const force = options.force ?? true;

  const existingYta = layers.illustration_yta ?? [];
  const manualYta: EngineFeature<IllustrationYtaProperties>[] = [];
  for (const feat of existingYta) {
    if (Number(feat.properties.manuell ?? 0) === 1 && feat.geometry) {
      const polys = extractPolygons2D(feat.geometry);
      const mp = toMultiPolygonGeom(polys);
      if (mp) {
        manualYta.push({
          fid: null,
          geometry: mp,
          properties: {
            objekt_uuid: String(feat.properties.objekt_uuid ?? makeUuid()),
            typ: String(feat.properties.typ ?? 'illustration'),
            label: String(feat.properties.label ?? ''),
            beskrivning: String(feat.properties.beskrivning ?? ''),
            farg_hex: String(feat.properties.farg_hex ?? '#DFE8D6'),
          },
        });
      }
    }
  }

  if (!force && existingYta.length > 0 && manualYta.length === existingYta.length) {
    return {
      illustration_yta: manualYta,
      illustration_linje: [],
      illustration_punkt: [],
      rotationByUuid: {},
      ytaCount: existingYta.length,
      linjeCount: 0,
      punktCount: 0,
      synthesized: false,
    };
  }

  const anvFeats = layers.anvandningsomrade ?? [];
  const egFeats = layers.egenskapsomrade ?? [];
  const linFeats = layers.egenskapslinje ?? [];
  const planFeats = layers.planomrade ?? [];

  const envFeats =
    layers.byggratt_3d && layers.byggratt_3d.length > 0
      ? layers.byggratt_3d
      : build3dEnvelope(layers, { idFactory: makeUuid }).features;

  const planPolys = planFeats.flatMap((f) => extractPolygons2D(f.geometry));
  const planUnion = unionPolygons(planPolys);

  const prickPolys: PcPolygon[] = [];
  for (const ef of egFeats) {
    const sym = String(ef.properties.symbol_typ ?? '').toLowerCase();
    const form = String(ef.properties.formulering ?? '').toLowerCase();
    if (
      sym === 'prickmark' ||
      form.includes('får inte uppföras') ||
      form.includes('inte förses med byggnad')
    ) {
      prickPolys.push(...extractPolygons2D(ef.geometry));
    }
  }
  const prickUnion = unionPolygons(prickPolys);

  const utfartLines: Coord2D[][] = [];
  for (const lf of linFeats) {
    if (String(lf.properties.symbol_typ ?? '').toLowerCase() === 'utfartsforbud') {
      utfartLines.push(...extractLines2D(lf.geometry));
    }
  }

  const groundYta: EngineFeature<IllustrationYtaProperties>[] = [];
  const accessoryYta: EngineFeature<IllustrationYtaProperties>[] = [];
  const buildingYta: EngineFeature<IllustrationYtaProperties>[] = [];
  const roofYta: EngineFeature<IllustrationYtaProperties>[] = [];
  const linjeRecords: EngineFeature<IllustrationLinjeProperties>[] = [];
  const punktRecords: EngineFeature<IllustrationPunktProperties>[] = [];
  const rotationByUuid: Record<string, number> = {};
  const buildingPolys: PcPolygon[] = [];

  const facadeEnv = envFeats.filter((f) => {
    const pt = String(f.properties.part_type ?? '');
    return f.geometry !== null && (pt === 'facade' || pt === 'korsmark_accessory');
  });

  if (facadeEnv.length > 0) {
    for (const feat of facadeEnv) {
      const props = feat.properties;
      const partType = String(props.part_type ?? 'facade');
      const roofType = String(props.roof_type ?? 'sadeltak').trim();
      const roofColor = String(props.roof_color_hex ?? '#C96E55').trim();
      const bet = String(props.primar_beteckning ?? '').trim();

      for (const poly2d of extractPolygons2D(feat.geometry)) {
        let targetPolys: PcPolygon[];
        if (partType === 'facade' && polygonArea2D(poly2d) > 60.0) {
          const candList = bufferPolygonRound(poly2d, -0.6);
          if (candList.length > 0 && multiPolygonArea2D(candList) > 0.65 * polygonArea2D(poly2d)) {
            targetPolys = candList;
          } else {
            targetPolys = [poly2d];
          }
        } else {
          targetPolys = [poly2d];
        }

        for (const bPoly of targetPolys) {
          buildingPolys.push(bPoly);
          const mp = toMultiPolygonGeom([bPoly]);
          if (!mp) continue;

          if (partType === 'korsmark_accessory') {
            accessoryYta.push({
              fid: null,
              geometry: mp,
              properties: {
                objekt_uuid: makeUuid(),
                typ: 'komplementbyggnad',
                label: 'Komplementbyggnad (illustration)',
                beskrivning: 'M\u00f6jlig komplementbyggnad inom korsmark',
                farg_hex: '#C4BEB4',
              },
            });
            continue;
          }

          const rtLower = roofType.toLowerCase();
          const isFlat = rtLower === 'platt';
          let effColor = roofColor;
          if (
            isFlat &&
            (effColor.toUpperCase() === '#B54A35' ||
              effColor.toUpperCase() === '#C96E55' ||
              effColor === '')
          ) {
            effColor = '#CFCBC2';
          }

          buildingYta.push({
            fid: null,
            geometry: mp,
            properties: {
              objekt_uuid: makeUuid(),
              typ: 'byggnad_illustration',
              label: `Byggnad ${bet} (illustration)`.trim(),
              beskrivning: `M\u00f6jlig byggnadsvolym (${roofType})`,
              farg_hex: effColor,
            },
          });

          if (isFlat) {
            const parapetPolys = bufferPolygonRound(bPoly, -0.65);
            if (
              parapetPolys.length > 0 &&
              multiPolygonArea2D(parapetPolys) > 0.4 * polygonArea2D(bPoly)
            ) {
              const pMp = toMultiPolygonGeom(parapetPolys);
              if (pMp) {
                roofYta.push({
                  fid: null,
                  geometry: pMp,
                  properties: {
                    objekt_uuid: makeUuid(),
                    typ: 'tak_parapet',
                    label: `Platt tak ${bet}`.trim(),
                    beskrivning: 'Illustrativ takyta innanf\u00f6r takkr\u00f6n/sarg',
                    farg_hex: adjustHexLuminance(effColor, +0.06),
                  },
                });
              }
              for (const pSub of parapetPolys) {
                const ring = pSub[0]?.map(([x, y]): Coord2D => [x, y]) ?? [];
                const pMls = toMultiLineGeom([ring]);
                if (pMls) {
                  linjeRecords.push({
                    fid: null,
                    geometry: pMls,
                    properties: {
                      objekt_uuid: makeUuid(),
                      typ: 'tak_parapet_linje',
                      label: 'Takkr\u00f6n (illustration)',
                      beskrivning: 'Illustrativ taksarg p\u00e5 platt tak',
                    },
                  });
                }
              }
            }
          } else {
            const { roofYtor, roofLinjer } = splitPitchedRoofPlanes(
              bPoly,
              effColor,
              roofType,
              bet,
              makeUuid,
            );
            roofYta.push(...roofYtor);
            linjeRecords.push(...roofLinjer);
          }
        }
      }
    }
  } else {
    for (const anv of anvFeats) {
      const polys = extractPolygons2D(anv.geometry);
      if (polys.length === 0) continue;
      const props = anv.properties;
      const bet = String(props.primar_beteckning ?? '').trim();
      const baseCode = bet.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();
      if (
        props.anvandningsform !== 'Kvartersmark' &&
        !BUILDABLE_CODES_SET.has(baseCode)
      ) {
        continue;
      }
      const buildable = prickUnion.length > 0 ? differencePolygons(polys, prickUnion) : polys;
      for (const bPoly of buildable) {
        const inset = bufferPolygonRound(bPoly, -1.0);
        const chosen = inset.length > 0 ? inset : [bPoly];
        for (const cPoly of chosen) {
          buildingPolys.push(cPoly);
          const mp = toMultiPolygonGeom([cPoly]);
          if (mp) {
            buildingYta.push({
              fid: null,
              geometry: mp,
              properties: {
                objekt_uuid: makeUuid(),
                typ: 'byggnad_illustration',
                label: `Byggnad ${bet} (illustration)`.trim(),
                beskrivning: 'M\u00f6jlig byggnadsvolym',
                farg_hex: '#C96E55',
              },
            });
          }
          const { roofYtor, roofLinjer } = splitPitchedRoofPlanes(
            cPoly,
            '#C96E55',
            'sadeltak',
            bet,
            makeUuid,
          );
          roofYta.push(...roofYtor);
          linjeRecords.push(...roofLinjer);
        }
      }
    }
  }

  const bldgUnion = unionPolygons(buildingPolys);
  const gataPolys: PcPolygon[] = [];
  let parkTreeIdx = 0;
  let streetTreeIdx = 0;
  let courtyardTreeIdx = 0;

  for (const anv of anvFeats) {
    const polys = extractPolygons2D(anv.geometry);
    if (polys.length === 0) continue;
    const props = anv.properties;
    const anvForm = String(props.anvandningsform ?? '');
    const bet = String(props.primar_beteckning ?? '');
    const baseCode = bet.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();

    if (anvForm === 'Kvartersmark' || BUILDABLE_CODES_SET.has(baseCode)) {
      const yard = bldgUnion.length > 0 ? differencePolygons(polys, bldgUnion) : polys;
      for (const yPoly of yard) {
        if (polygonArea2D(yPoly) < 4.0) continue;
        const mp = toMultiPolygonGeom([yPoly]);
        if (mp) {
          groundYta.push({
            fid: null,
            geometry: mp,
            properties: {
              objekt_uuid: makeUuid(),
              typ: 'gard',
              label: 'G\u00e5rd / gr\u00f6nyta',
              beskrivning: 'Illustrativ g\u00e5rds- och vistelseyta',
              farg_hex: '#DFE8D6',
            },
          });
        }
        const innerYard = bufferPolygonRound(yPoly, -4.0);
        for (const iy of innerYard) {
          if (polygonArea2D(iy) >= 35.0) {
            const tPt = representativePoint2D(iy);
            const desiredR = COURTYARD_TREE_RADII[courtyardTreeIdx % COURTYARD_TREE_RADII.length];
            const fitted = fitTreeInsideBounds(tPt, desiredR, yPoly, planUnion, 1.6);
            if (fitted) {
              const [safePt, rM] = fitted;
              const tUid = makeUuid();
              courtyardTreeIdx++;
              punktRecords.push({
                fid: null,
                geometry: { type: 'Point', coordinates: safePt } satisfies EnginePoint,
                properties: {
                  objekt_uuid: tUid,
                  typ: 'trad',
                  label: 'G\u00e5rdstr\u00e4d',
                  radius_m: rM,
                },
              });
              rotationByUuid[tUid] = 0.0;
            }
          }
        }
      }
    } else if (baseCode === 'PARK' || baseCode === 'NATUR' || baseCode === 'SKYDD') {
      for (const pPoly of polys) {
        const mp = toMultiPolygonGeom([pPoly]);
        if (mp) {
          groundYta.push({
            fid: null,
            geometry: mp,
            properties: {
              objekt_uuid: makeUuid(),
              typ: 'park_yta',
              label: `Gr\u00f6nyta (${bet || 'PARK'})`,
              beskrivning: 'Illustrativ park- och vegetationsyta',
              farg_hex: '#CDE0BC',
            },
          });
        }
        const frame = principalMrrFrame(pPoly);
        const pathRaw: Coord2D[] = [
          uvXy(-frame.halfL * 0.9, -frame.halfW * 0.14, frame),
          uvXy(-frame.halfL * 0.3, frame.halfW * 0.1, frame),
          uvXy(frame.halfL * 0.3, -frame.halfW * 0.08, frame),
          uvXy(frame.halfL * 0.9, frame.halfW * 0.12, frame),
        ];
        const clippedPath = clipPolylineToPolygon(pathRaw, pPoly);
        const mls = toMultiLineGeom(clippedPath);
        if (mls) {
          linjeRecords.push({
            fid: null,
            geometry: mls,
            properties: {
              objekt_uuid: makeUuid(),
              typ: 'gangvag',
              label: 'G\u00e5ngstr\u00e5k',
              beskrivning: 'Illustrativ g\u00e5ng- och cykelv\u00e4g',
            },
          });
          for (const ls of mls.coordinates) {
            const line2d = ls.map(([x, y]): Coord2D => [x, y]);
            for (const tPt of samplePointsAlongLine(line2d, 16.0, 5.0)) {
              const side = parkTreeIdx % 2 === 0 ? 1.0 : -1.0;
              const offsetDist = Math.min(
                3.6 + (parkTreeIdx % 3) * 1.1,
                Math.max(0.0, frame.halfW * 0.42),
              );
              const desiredR = PARK_TREE_RADII[parkTreeIdx % PARK_TREE_RADII.length];
              const candPts: Coord2D[] = [
                [tPt[0] + frame.vDir[0] * offsetDist * side, tPt[1] + frame.vDir[1] * offsetDist * side],
                [tPt[0] - frame.vDir[0] * offsetDist * side, tPt[1] - frame.vDir[1] * offsetDist * side],
                tPt,
              ];
              let fitted: readonly [Coord2D, number] | null = null;
              for (const cand of candPts) {
                fitted = fitTreeInsideBounds(cand, desiredR, pPoly, planUnion, 1.7);
                if (fitted) break;
              }
              if (fitted) {
                const [safePt, rM] = fitted;
                const tUid = makeUuid();
                parkTreeIdx++;
                punktRecords.push({
                  fid: null,
                  geometry: { type: 'Point', coordinates: safePt } satisfies EnginePoint,
                  properties: {
                    objekt_uuid: tUid,
                    typ: 'trad',
                    label: 'Tr\u00e4d',
                    radius_m: rM,
                  },
                });
                rotationByUuid[tUid] = 0.0;
              }
            }
          }
        }
      }
    } else if (baseCode === 'TORG') {
      const mp = toMultiPolygonGeom(polys);
      if (mp) {
        groundYta.push({
          fid: null,
          geometry: mp,
          properties: {
            objekt_uuid: makeUuid(),
            typ: 'torg_yta',
            label: 'Torgyta',
            beskrivning: 'Illustrativ h\u00e5rdgjord torgyta',
            farg_hex: '#DED9CE',
          },
        });
      }
    } else if (baseCode === 'GATA' || baseCode === 'V\u00c4G' || baseCode === 'GCV\u00c4G') {
      for (const gPoly of polys) {
        gataPolys.push(gPoly);
        const curbSubpolys = bufferPolygonRound(gPoly, -1.5);
        if (curbSubpolys.length > 0) {
          const fullMp = toMultiPolygonGeom([gPoly]);
          if (fullMp) {
            groundYta.push({
              fid: null,
              geometry: fullMp,
              properties: {
                objekt_uuid: makeUuid(),
                typ: 'trottoar_yta',
                label: 'Trottoar / gatukant',
                beskrivning: 'Illustrativ g\u00e5ngbana l\u00e4ngs gata',
                farg_hex: '#F1EEE7',
              },
            });
          }
          const roadUnion = unionPolygons(curbSubpolys);
          const roadMp = toMultiPolygonGeom(roadUnion);
          if (roadMp) {
            groundYta.push({
              fid: null,
              geometry: roadMp,
              properties: {
                objekt_uuid: makeUuid(),
                typ: 'gata_yta',
                label: 'K\u00f6rbana / gata',
                beskrivning: 'Illustrativ gatusektion',
                farg_hex: '#E7E3DA',
              },
            });
          }
          for (const cPoly of curbSubpolys) {
            const ring = cPoly[0]?.map(([x, y]): Coord2D => [x, y]) ?? [];
            const mls = toMultiLineGeom([ring]);
            if (mls) {
              linjeRecords.push({
                fid: null,
                geometry: mls,
                properties: {
                  objekt_uuid: makeUuid(),
                  typ: 'kantsten',
                  label: 'Kantsten / k\u00f6rbana',
                  beskrivning: 'Illustrativ gatusektion',
                },
              });
            }
          }
        } else {
          const fullMp = toMultiPolygonGeom([gPoly]);
          if (fullMp) {
            groundYta.push({
              fid: null,
              geometry: fullMp,
              properties: {
                objekt_uuid: makeUuid(),
                typ: 'gata_yta',
                label: 'Gata / g\u00e5ng- och cykelv\u00e4g',
                beskrivning: 'Illustrativ gatuyta',
                farg_hex: '#E7E3DA',
              },
            });
          }
        }

        const frame = principalMrrFrame(gPoly);
        if (frame.halfW >= 3.0) {
          const treeRaw: Coord2D[] = [
            uvXy(-frame.halfL * 0.85, frame.halfW * 0.68, frame),
            uvXy(frame.halfL * 0.85, frame.halfW * 0.68, frame),
          ];
          const clippedTrees = clipPolylineToPolygon(treeRaw, gPoly);
          const mlsT = toMultiLineGeom(clippedTrees);
          if (mlsT) {
            for (const ls of mlsT.coordinates) {
              const line2d = ls.map(([x, y]): Coord2D => [x, y]);
              for (const tPt of samplePointsAlongLine(line2d, 18.0, 6.0)) {
                const desiredR = STREET_TREE_RADII[streetTreeIdx % STREET_TREE_RADII.length];
                const fitted = fitTreeInsideBounds(tPt, desiredR, gPoly, planUnion, 1.6);
                if (fitted) {
                  const [safePt, rM] = fitted;
                  const tUid = makeUuid();
                  streetTreeIdx++;
                  punktRecords.push({
                    fid: null,
                    geometry: { type: 'Point', coordinates: safePt } satisfies EnginePoint,
                    properties: {
                      objekt_uuid: tUid,
                      typ: 'trad',
                      label: 'Gatutr\u00e4d',
                      radius_m: rM,
                    },
                  });
                  rotationByUuid[tUid] = 0.0;
                }
              }
            }
          }
        }
      }
    } else if (anvForm === 'Vattenomr\u00e5de' || baseCode === 'W') {
      const mp = toMultiPolygonGeom(polys);
      if (mp) {
        groundYta.push({
          fid: null,
          geometry: mp,
          properties: {
            objekt_uuid: makeUuid(),
            typ: 'vatten_illustration',
            label: 'Vattenyta',
            beskrivning: 'Illustrativt vattenomr\u00e5de',
            farg_hex: '#C4DCEB',
          },
        });
      }
    }
  }

  if (gataPolys.length > 0) {
    for (const bPoly of buildingPolys) {
      if (polygonArea2D(bPoly) < 40.0) continue;
      const pBldg = chooseFacadeEntrancePoint(bPoly, gataPolys, utfartLines);
      const azDeg = computeInwardEntranceAzimuth(bPoly, pBldg);
      const eUid = makeUuid();
      punktRecords.push({
        fid: null,
        geometry: { type: 'Point', coordinates: pBldg } satisfies EnginePoint,
        properties: {
          objekt_uuid: eUid,
          typ: 'entre',
          label: 'Entr\u00e9',
          radius_m: 1.5,
        },
      });
      rotationByUuid[eUid] = azDeg;
    }
  }

  const synthesizedYta = [...groundYta, ...accessoryYta, ...buildingYta, ...roofYta];
  const allYta = [...synthesizedYta, ...manualYta];

  return {
    illustration_yta: allYta,
    illustration_linje: linjeRecords,
    illustration_punkt: punktRecords,
    rotationByUuid,
    ytaCount: allYta.length,
    linjeCount: linjeRecords.length,
    punktCount: punktRecords.length,
    synthesized: true,
  };
}
