/**
 * 3D Building Volume study styles, color resolution, legend, key figures & 3-view sheet layout.
 *
 * Pure TypeScript port of `plankarta_core/volume_styles.py` and the pure geometry/camera math
 * from `plankarta_core/volume_layouts.py` (no DOM, no `any`).
 */

import { resolveFillColor } from './colors';
import { extractPolygons2D, polygonArea2D } from './envelope3d';
import { PAGE_SIZES_MM } from './layout';
import type {
  EngineFeature,
  FeatureProperties,
  PageFormat,
  PageOrientation,
} from './types';

export const DEFAULT_VOLUME_STYLE = 'material';

export type VolumeStyleId = 'material' | 'vit_modell' | 'hojd' | 'anvandning' | 'byggratt';
export type VolumeColorMode = 'material' | 'uniform' | 'height' | 'use';
export type VolumeGroundMode = 'illustration' | 'grundkarta' | 'plan';

export type HeightClassTuple = readonly [number, number, string, string];

export const HEIGHT_CLASSES: readonly HeightClassTuple[] = [
  [0.0, 6.0, '#F7E9B7', 'upp till 6 m'],
  [6.0, 12.0, '#F2C27B', '6\u201312 m'],
  [12.0, 20.0, '#E58B5B', '12\u201320 m'],
  [20.0, 32.0, '#C2554E', '20\u201332 m'],
  [32.0, 1e9, '#7E3350', '\u00f6ver 32 m'],
];

export interface VolumeStyle {
  readonly style_id: VolumeStyleId;
  readonly label: string;
  readonly description: string;
  readonly color_mode: VolumeColorMode;
  readonly background: string;
  readonly facade: string;
  readonly roof: string;
  readonly accessory: string;
  readonly under_mark: string | null;
  readonly facade_opacity: number;
  readonly roof_opacity: number;
  readonly ambient: number;
  readonly edges: readonly [boolean, string, number];
  readonly roof_darken: number;
  readonly ground: VolumeGroundMode;
  readonly ground_style: string;
  readonly accent: string;
}

export const VOLUME_STYLES: Readonly<Record<VolumeStyleId, VolumeStyle>> = {
  material: {
    style_id: 'material',
    label: 'Material',
    description: 'Fasad- och takmaterial enligt f-best\u00e4mmelserna mot en illustrerad mark.',
    color_mode: 'material',
    background: '#F4F2EE',
    facade: '#F3F1EC',
    roof: '#E2DED6',
    accessory: '#ECE9E3',
    under_mark: null,
    facade_opacity: 1.0,
    roof_opacity: 1.0,
    ambient: 0.64,
    edges: [true, '#2E2B28', 0.8],
    roof_darken: 0.95,
    ground: 'illustration',
    ground_style: 'arkitekt',
    accent: '#A64428',
  },
  vit_modell: {
    style_id: 'vit_modell',
    label: 'Vit modell',
    description: 'Arkitektmodell i vitt \u2013 form och skala utan materialval.',
    color_mode: 'uniform',
    background: '#FFFFFF',
    facade: '#F7F5F0',
    roof: '#EFEBE4',
    accessory: '#EFECE6',
    under_mark: null,
    facade_opacity: 1.0,
    roof_opacity: 1.0,
    ambient: 0.86,
    edges: [true, '#5A5852', 0.9],
    roof_darken: 0.95,
    ground: 'illustration',
    ground_style: 'minimal',
    accent: '#38352F',
  },
  hojd: {
    style_id: 'hojd',
    label: 'H\u00f6jdskala',
    description: 'Volymerna f\u00e4rgade efter h\u00f6gsta till\u00e5tna h\u00f6jd \u00f6ver mark.',
    color_mode: 'height',
    background: '#FAFAF8',
    facade: '#F3F1EC',
    roof: '#E2DED6',
    accessory: '#ECE9E3',
    under_mark: null,
    facade_opacity: 1.0,
    roof_opacity: 1.0,
    ambient: 0.68,
    edges: [true, '#3B2A2A', 0.8],
    roof_darken: 0.95,
    ground: 'grundkarta',
    ground_style: 'minimal',
    accent: '#C2554E',
  },
  anvandning: {
    style_id: 'anvandning',
    label: 'Anv\u00e4ndning',
    description: 'F\u00e4rg efter anv\u00e4ndning i plankartans f\u00e4rger (B, C, K \u2026).',
    color_mode: 'use',
    background: '#FBFAF7',
    facade: '#F3F1EC',
    roof: '#E2DED6',
    accessory: '#ECE9E3',
    under_mark: null,
    facade_opacity: 1.0,
    roof_opacity: 1.0,
    ambient: 0.68,
    edges: [true, '#3A3A3A', 0.8],
    roof_darken: 0.95,
    ground: 'plan',
    ground_style: 'minimal',
    accent: '#7A6A2E',
  },
  byggratt: {
    style_id: 'byggratt',
    label: 'Byggr\u00e4tt (glas)',
    description: 'Genomskinliga byggr\u00e4ttsvolymer ovanp\u00e5 plankartan.',
    color_mode: 'uniform',
    background: '#FFFFFF',
    facade: '#3AA6B9',
    roof: '#2C8A9C',
    accessory: '#7CC4D1',
    under_mark: '#8D99AE',
    facade_opacity: 0.38,
    roof_opacity: 0.5,
    ambient: 0.6,
    edges: [true, '#11606E', 1.2],
    roof_darken: 0.95,
    ground: 'plan',
    ground_style: 'minimal',
    accent: '#11606E',
  },
};

export function listVolumeStyles(): VolumeStyleId[] {
  return Object.keys(VOLUME_STYLES) as VolumeStyleId[];
}

export function getVolumeStyle(styleId?: string | null): VolumeStyle {
  const raw = (styleId ?? DEFAULT_VOLUME_STYLE).trim().toLowerCase();
  const aliases: Readonly<Record<string, VolumeStyleId>> = {
    vit: 'vit_modell',
    modell: 'vit_modell',
    'h\u00f6jd': 'hojd',
    'anv\u00e4ndning': 'anvandning',
    glas: 'byggratt',
    'byggr\u00e4tt': 'byggratt',
    standard: 'material',
  };
  const resolved = aliases[raw] ?? raw;
  if (resolved in VOLUME_STYLES) {
    return VOLUME_STYLES[resolved as VolumeStyleId];
  }
  throw new Error(
    `Ok\u00e4nd volymstil ${JSON.stringify(styleId)}. V\u00e4lj bland: ${listVolumeStyles().join(', ')}`,
  );
}

function shadeHex(hexColor: string, factor: number): string {
  const c = String(hexColor || '#FFFFFF').trim().replace(/^#/, '');
  if (c.length !== 6) return hexColor;
  const r = Number.parseInt(c.slice(0, 2), 16);
  const g = Number.parseInt(c.slice(2, 4), 16);
  const b = Number.parseInt(c.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return hexColor;
  const nr = Math.max(0, Math.min(255, Math.round(r * factor)));
  const ng = Math.max(0, Math.min(255, Math.round(g * factor)));
  const nb = Math.max(0, Math.min(255, Math.round(b * factor)));
  return `#${nr.toString(16).padStart(2, '0').toUpperCase()}${ng.toString(16).padStart(2, '0').toUpperCase()}${nb.toString(16).padStart(2, '0').toUpperCase()}`;
}

export function heightClass(heightM: number): HeightClassTuple {
  for (const hc of HEIGHT_CLASSES) {
    if (hc[0] <= heightM && heightM < hc[1]) return hc;
  }
  return HEIGHT_CLASSES[HEIGHT_CLASSES.length - 1];
}

function heightOfProps(props: FeatureProperties): number {
  const raw = props.max_height_m ?? props.extrusion_m ?? 0.0;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0.0;
}

function resolveUseColorHex(beteckning: string, profileId = 'boverket_standard'): string {
  const resolved = resolveFillColor(null, beteckning, profileId).hexFill;
  return resolved.toUpperCase() === '#FFFFFF' ? '#E6E6E6' : resolved;
}

export function volumeColor(
  props: FeatureProperties,
  styleOrId: VolumeStyle | string,
  profileId = 'boverket_standard',
): readonly [string | null, number] {
  const style = typeof styleOrId === 'string' ? getVolumeStyle(styleOrId) : styleOrId;
  const pt = String(props.part_type ?? 'facade');

  if (pt === 'under_mark') {
    if (style.under_mark) return [style.under_mark, 0.35];
    return [null, 0.0];
  }

  if (style.color_mode === 'uniform') {
    if (pt === 'roof') return [style.roof, style.roof_opacity];
    if (pt === 'korsmark_accessory') return [style.accessory, style.facade_opacity];
    return [style.facade, style.facade_opacity];
  }

  if (style.color_mode === 'material') {
    const col = String(props.render_color_hex ?? style.facade);
    const op = props.opacity !== null && props.opacity !== undefined ? Number(props.opacity) : 1.0;
    return [col, Number.isFinite(op) ? op : 1.0];
  }

  const isRoof = pt === 'roof';
  let base = style.facade;
  if (style.color_mode === 'height') {
    base = heightClass(heightOfProps(props))[2];
  } else {
    base = resolveUseColorHex(String(props.primar_beteckning ?? ''), profileId);
  }
  if (pt === 'korsmark_accessory') {
    base = shadeHex(base, 1.06);
  }
  return [isRoof ? shadeHex(base, style.roof_darken) : base, 1.0];
}

export function restyleVolumeFeatures<P extends FeatureProperties>(
  features: readonly EngineFeature<P>[],
  styleId: string,
  profileId = 'boverket_standard',
): EngineFeature<P>[] {
  const st = getVolumeStyle(styleId);
  const out: EngineFeature<P>[] = [];
  for (const feat of features) {
    const [col, op] = volumeColor(feat.properties, st, profileId);
    if (col === null) continue;
    out.push({
      ...feat,
      properties: {
        ...feat.properties,
        render_color_hex: col,
        opacity: op,
      },
    });
  }
  return out;
}

export type VolumeLegendRow = readonly [string, string, number];

export function volumeLegend(
  features: readonly EngineFeature[],
  styleId: string,
  profileId = 'boverket_standard',
): VolumeLegendRow[] {
  const st = getVolumeStyle(styleId);

  if (st.color_mode === 'height') {
    const present = new Set<string>();
    for (const f of features) {
      const pt = String(f.properties.part_type ?? '');
      if (pt === 'facade' || pt === 'korsmark_accessory') {
        present.add(heightClass(heightOfProps(f.properties))[3]);
      }
    }
    const filtered = HEIGHT_CLASSES.filter((hc) => present.has(hc[3])).map(
      (hc): VolumeLegendRow => [hc[3], hc[2], 1.0],
    );
    return filtered.length > 0
      ? filtered
      : HEIGHT_CLASSES.map((hc): VolumeLegendRow => [hc[3], hc[2], 1.0]);
  }

  if (st.color_mode === 'use') {
    const seen = new Map<string, string>();
    for (const f of features) {
      const bet = String(f.properties.primar_beteckning ?? '').trim();
      if (bet && !seen.has(bet) && String(f.properties.part_type ?? '') === 'facade') {
        seen.set(bet, resolveUseColorHex(bet, profileId));
      }
    }
    return [...seen.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([bet, col]): VolumeLegendRow => [bet, col, 1.0]);
  }

  if (st.color_mode === 'material') {
    const seenM = new Map<string, readonly [string, number]>();
    for (const f of features) {
      const p = f.properties;
      const pt = String(p.part_type ?? '');
      if (pt === 'facade' && p.facade_material) {
        const key = `Fasad: ${String(p.facade_material)}`;
        if (!seenM.has(key)) {
          seenM.set(key, [String(p.facade_color_hex ?? p.render_color_hex ?? st.facade), 1.0]);
        }
      }
      if (pt === 'roof' && p.roof_material) {
        const key = `Tak: ${String(p.roof_material)}`;
        if (!seenM.has(key)) {
          seenM.set(key, [String(p.roof_color_hex ?? p.render_color_hex ?? st.roof), 1.0]);
        }
      }
      if (pt === 'korsmark_accessory' && !seenM.has('Komplementbyggnad')) {
        seenM.set('Komplementbyggnad', [String(p.render_color_hex ?? '#D4CFC4'), 1.0]);
      }
    }
    return [...seenM.entries()].map(([lbl, [col, op]]): VolumeLegendRow => [lbl, col, op]);
  }

  const rows: VolumeLegendRow[] = [
    ['Fasad (byggr\u00e4tt)', st.facade, st.facade_opacity],
    ['Tak', st.roof, st.roof_opacity],
  ];
  if (features.some((f) => String(f.properties.part_type ?? '') === 'korsmark_accessory')) {
    rows.push(['Komplementbyggnad', st.accessory, st.facade_opacity]);
  }
  return rows;
}

export interface VolumeKeyFigure {
  readonly beteckning: string;
  readonly del: 'Huvudbyggnad' | 'Komplementbyggnad';
  readonly byggnadsarea_m2: number;
  readonly hojd_m: number;
  readonly volym_m3: number;
  readonly takform: string;
}

export function computeVolumeKeyFigures(features: readonly EngineFeature[]): VolumeKeyFigure[] {
  const roofs = new Map<string, number>();
  for (const f of features) {
    const p = f.properties;
    if (String(p.part_type ?? '') === 'roof') {
      const key = String(p.source_anvandning_uuid ?? p.primar_beteckning ?? '');
      const topZ = Number(p.top_z_m ?? 0.0);
      if (Number.isFinite(topZ)) {
        roofs.set(key, Math.max(roofs.get(key) ?? 0.0, topZ));
      }
    }
  }

  const rows: VolumeKeyFigure[] = [];
  for (const f of features) {
    const p = f.properties;
    const pt = String(p.part_type ?? '');
    if (pt !== 'facade' && pt !== 'korsmark_accessory') continue;

    let area = Number(p.footprint_area_m2 ?? 0.0);
    if ((!Number.isFinite(area) || area <= 0) && f.geometry) {
      area = extractPolygons2D(f.geometry).reduce((s, poly) => s + polygonArea2D(poly), 0);
    }
    const ext = Number(p.extrusion_m ?? 0.0);
    const ground = Number(p.ground_z_rh2000 ?? 0.0);
    const base = p.base_z_m !== null && p.base_z_m !== undefined ? Number(p.base_z_m) : ground;
    if (!Number.isFinite(area) || !Number.isFinite(ext) || !Number.isFinite(ground) || !Number.isFinite(base)) {
      continue;
    }

    const key = String(p.source_anvandning_uuid ?? p.primar_beteckning ?? '');
    const roofTop = pt === 'facade' ? (roofs.get(key) ?? base + ext) : base + ext;
    const roofH = Math.max(0.0, roofTop - (base + ext));
    const vol = area * ext + (roofH > 0 ? area * roofH * 0.5 : 0.0);

    rows.push({
      beteckning: String(p.primar_beteckning ?? ''),
      del: pt === 'korsmark_accessory' ? 'Komplementbyggnad' : 'Huvudbyggnad',
      byggnadsarea_m2: Math.round(area),
      hojd_m: Math.round(Math.max(ext, roofTop - ground) * 10) / 10,
      volym_m3: Math.round(vol / 10) * 10,
      takform: String(p.roof_type ?? ''),
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// 3-view sheet layout & camera poses (pure math from volume_layouts.py)
// ---------------------------------------------------------------------------

export interface CameraPose {
  readonly name: string;
  readonly label: string;
  readonly lookAt: readonly [number, number, number];
  readonly pitchDeg: number;
  readonly headingDeg: number;
  readonly distanceM: number;
  readonly fovDeg: number;
}

export interface SheetRectMm {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface VolumeSheetLayout {
  readonly pageWidthMm: number;
  readonly pageHeightMm: number;
  readonly headerBox: SheetRectMm;
  readonly mainViewBox: SheetRectMm;
  readonly neViewBox: SheetRectMm;
  readonly topViewBox: SheetRectMm;
  readonly infoBox: SheetRectMm;
  readonly footerBox: SheetRectMm;
  readonly cameras: {
    readonly sw: CameraPose;
    readonly ne: CameraPose;
    readonly top: CameraPose;
  };
}

export function computeVolumeSceneCameras(features: readonly EngineFeature[]): {
  readonly sw: CameraPose;
  readonly ne: CameraPose;
  readonly top: CameraPose;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxTop = 0.0;

  for (const f of features) {
    const topZ = Number(f.properties.top_z_m ?? 0.0);
    if (Number.isFinite(topZ) && topZ > maxTop) maxTop = topZ;
    for (const poly of extractPolygons2D(f.geometry)) {
      for (const ring of poly) {
        for (const [x, y] of ring) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
  }

  const hasGeom = Number.isFinite(minX) && Number.isFinite(maxX);
  const cx = hasGeom ? 0.5 * (minX + maxX) : 0.0;
  const cy = hasGeom ? 0.5 * (minY + maxY) : 0.0;
  const span = hasGeom ? Math.max(maxX - minX, maxY - minY, 35.0) : 100.0;
  const zc = Math.max(4.0, maxTop * 0.35);

  return {
    sw: {
      name: 'perspektiv_sv',
      label: 'Perspektiv fr\u00e5n sydv\u00e4st',
      lookAt: [cx, cy, zc],
      pitchDeg: 58.0,
      headingDeg: 32.0,
      distanceM: span * 1.5,
      fovDeg: 35.0,
    },
    ne: {
      name: 'perspektiv_no',
      label: 'Perspektiv fr\u00e5n nordost',
      lookAt: [cx, cy, zc],
      pitchDeg: 45.0,
      headingDeg: 212.0,
      distanceM: span * 1.05,
      fovDeg: 35.0,
    },
    top: {
      name: 'toppvy',
      label: 'Vy ovanifr\u00e5n',
      lookAt: [cx, cy, 0.0],
      pitchDeg: 8.0,
      headingDeg: 0.0,
      distanceM: span * 1.15,
      fovDeg: 35.0,
    },
  };
}

export function computeVolumeSheetLayout(
  features: readonly EngineFeature[],
  pageFormat: PageFormat = 'A3',
  orientation: PageOrientation = 'landscape',
): VolumeSheetLayout {
  const [rawW, rawH] = PAGE_SIZES_MM[pageFormat] ?? [420.0, 297.0];
  const pageWidthMm = orientation === 'landscape' ? Math.max(rawW, rawH) : Math.min(rawW, rawH);
  const pageHeightMm = orientation === 'landscape' ? Math.min(rawW, rawH) : Math.max(rawW, rawH);

  const m = 10.0;
  const headH = 20.0;
  const mainW = Math.round((pageWidthMm - 2 * m) * 0.665 * 10) / 10;
  const colX = m + mainW + 6.0;
  const colW = Math.round((pageWidthMm - m - colX) * 10) / 10;
  const bodyY = m + headH + 2.0;
  const bodyH = pageHeightMm - m - bodyY;
  const infoH = Math.round(Math.min(92.0, Math.max(70.0, bodyH * 0.34)) * 10) / 10;
  const sideH = Math.round(((bodyH - infoH - 10.0) / 2.0) * 10) / 10;

  return {
    pageWidthMm,
    pageHeightMm,
    headerBox: { x: m, y: m, w: pageWidthMm - 2 * m, h: headH },
    mainViewBox: { x: m, y: bodyY, w: mainW, h: bodyH - 8.0 },
    neViewBox: { x: colX, y: bodyY, w: colW, h: sideH },
    topViewBox: { x: colX, y: bodyY + sideH + 4.0, w: colW, h: sideH },
    infoBox: { x: colX, y: pageHeightMm - m - infoH, w: colW, h: infoH },
    footerBox: { x: m, y: pageHeightMm - m - 6.0, w: mainW, h: 6.0 },
    cameras: computeVolumeSceneCameras(features),
  };
}
