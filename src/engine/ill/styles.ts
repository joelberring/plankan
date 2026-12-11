/**
 * Non-binding Illustrationsplan constants and 5 architectural style presets.
 *
 * Pure TypeScript port of `plankarta_core/illustration_styles` (no DOM, no `any`).
 */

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
