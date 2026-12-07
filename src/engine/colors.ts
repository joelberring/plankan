import rawProfilesJson from '../assets/profiles.json';

export const BOVERKET_COLORS = [
  'Gul',
  'Ljusgrå',
  'Ljusgrön',
  'Brun',
  'Röd',
  'Blågrå',
  'Grå',
  'Grön',
  'Lila',
  'Orange',
  'Beige',
  'Blå',
  'Rosa',
] as const;

const HISTORICAL_COLOR_ALIASES: Readonly<Record<string, string>> = {
  blågrön: 'Grön',
  cerise: 'Rosa',
  ljusblå: 'Blå',
  mörkgrön: 'Grön',
  ofärgad: 'Ljusgrå',
  omålad: 'Ljusgrå',
};

const BETECKNING_TO_COLOR: Readonly<Record<string, string>> = {
  B: 'Gul',
  C: 'Brun',
  H: 'Brun',
  K: 'Brun',
  GATA: 'Ljusgrå',
  TORG: 'Ljusgrå',
  VÄG: 'Ljusgrå',
  GCVÄG: 'Ljusgrå',
  PARK: 'Ljusgrön',
  NATUR: 'Ljusgrön',
  SKYDD: 'Ljusgrön',
  W: 'Blå',
  J: 'Blågrå',
  E: 'Blågrå',
  T: 'Grå',
  G: 'Grå',
  P: 'Grå',
  L: 'Grön',
  N: 'Grön',
  M: 'Lila',
  O: 'Orange',
  R: 'Orange',
  F: 'Orange',
  Z: 'Beige',
  U: 'Röd',
  D: 'Röd',
  S: 'Röd',
  Y: 'Rosa',
};

const SUBSCRIPT_AND_DIGITS_RE = /[0-9₀₁₂₃₄₅₆₇₈₉#]+/g;

export type LayoutStyleValue = string | number | boolean | readonly string[];

export interface ColorSpec {
  readonly boverketName: string;
  readonly hexFill: string;
  readonly rgb: readonly [number, number, number];
  readonly opacity: number;
}

export interface BoundaryStyleSpec {
  readonly color: string;
  readonly width_mm: number;
  readonly pattern: string;
  readonly halo_color?: string;
  readonly halo_width_mm?: number;
  readonly halo_alpha?: number;
}

export interface MunicipalProfile {
  readonly profileId: string;
  readonly displayName: string;
  readonly description: string;
  readonly defaultOpacity: number;
  readonly fontFamily: string;
  readonly colors: Readonly<Record<string, ColorSpec>>;
  readonly beteckningOverrides: Readonly<Record<string, string>>;
  readonly boundaryStyles: Readonly<Record<string, BoundaryStyleSpec>>;
  readonly layoutStyle: Readonly<Record<string, LayoutStyleValue>>;
  readonly layoutVariant: string;
  readonly fillOpacity: number;
  readonly accentColor: string;
  readonly secondaryAccent: string;
  readonly headerBg: string;
  readonly headerFg: string;
  readonly paperTint: string;
  readonly borderColor: string;
  readonly dividerColor: string;
  readonly titleblockBg: string;
  readonly cssFontFamily: string;
  readonly titleFontPt: number;
  readonly subtitleFontPt: number;
  readonly bodyFontPt: number;
  readonly authorityName: string;
  readonly departmentName: string;
  readonly casePrefix: string;
  readonly defaultCrsPlan: string;
  readonly pageMarginMm: number;
  readonly outerFrameMm: number;
  readonly innerFrameMm: number;
  readonly emblemSvg: string;
  readonly plangransBandColor: string;
  readonly plangransBandOpacity: number;
}

interface RawProfileColor {
  hex: string;
  opacity?: number;
}

interface RawProfile {
  display_name: string;
  description: string;
  layout_variant?: string;
  default_opacity: number;
  fill_opacity?: number;
  accent_color?: string;
  secondary_accent?: string;
  header_bg?: string;
  header_fg?: string;
  paper_tint?: string;
  border_color?: string;
  divider_color?: string;
  titleblock_bg?: string;
  font_family: string;
  css_font_family?: string;
  title_font_pt?: number;
  subtitle_font_pt?: number;
  body_font_pt?: number;
  authority_name?: string;
  department_name?: string;
  case_prefix?: string;
  default_crs_plan?: string;
  page_margin_mm?: number;
  outer_frame_mm?: number;
  inner_frame_mm?: number;
  plangrans_band_color?: string;
  plangrans_band_opacity?: number;
  emblem_svg?: string;
  colors: Record<string, RawProfileColor>;
  beteckning_overrides?: Record<string, string>;
  boundary_styles?: Record<string, BoundaryStyleSpec>;
  layout_style?: Record<string, LayoutStyleValue>;
}

const RAW_PROFILES = rawProfilesJson as unknown as Record<string, RawProfile>;
const PROFILE_CACHE = new Map<string, MunicipalProfile>();

export function hexToRgb(hexColor: string): [number, number, number] {
  const cleaned = hexColor.trim().replace(/^#/, '');
  if (cleaned.length !== 6) {
    throw new Error(`Expected 6-digit hex color, got ${hexColor}`);
  }
  return [
    Number.parseInt(cleaned.slice(0, 2), 16),
    Number.parseInt(cleaned.slice(2, 4), 16),
    Number.parseInt(cleaned.slice(4, 6), 16),
  ];
}

export function hexToRgbaTuple(
  hexColor: string,
  opacity = 1.0,
): [number, number, number, number] {
  const [r, g, b] = hexToRgb(hexColor);
  const clamped = Math.max(0.0, Math.min(1.0, opacity));
  return [r, g, b, Math.round(clamped * 255)];
}

export function blendHexOnWhite(hexColor: string, opacity: number): string {
  const [r, g, b] = hexToRgb(hexColor);
  const a = Math.max(0.0, Math.min(1.0, opacity));
  const br = Math.round(r * a + 255.0 * (1.0 - a));
  const bg = Math.round(g * a + 255.0 * (1.0 - a));
  const bb = Math.round(b * a + 255.0 * (1.0 - a));
  const toHex = (v: number): string => v.toString(16).toUpperCase().padStart(2, '0');
  return `#${toHex(br)}${toHex(bg)}${toHex(bb)}`;
}

export function qgisColorString(hexColor: string, alpha = 255): string {
  const [r, g, b] = hexToRgb(hexColor);
  const a = Math.max(0, Math.min(255, Math.trunc(alpha)));
  return `${r},${g},${b},${a}`;
}

export function listProfiles(): string[] {
  return Object.keys(RAW_PROFILES);
}

function lsStr(
  ls: Readonly<Record<string, LayoutStyleValue>>,
  key: string,
  fallback: string,
): string {
  const val = ls[key];
  return typeof val === 'string' ? val : fallback;
}

function lsNum(
  ls: Readonly<Record<string, LayoutStyleValue>>,
  key: string,
  fallback: number,
): number {
  const val = ls[key];
  return typeof val === 'number' ? val : fallback;
}

export function getProfile(profileId = 'boverket_standard'): MunicipalProfile {
  const cached = PROFILE_CACHE.get(profileId);
  if (cached) return cached;

  const raw = RAW_PROFILES[profileId];
  if (!raw) {
    throw new Error(
      `Unknown municipal profile '${profileId}'. Available: ${Object.keys(RAW_PROFILES).join(', ')}`,
    );
  }

  const defaultOp = Number(raw.default_opacity);
  const fillOp = Number(raw.fill_opacity ?? defaultOp);
  const ls: Record<string, LayoutStyleValue> = { ...(raw.layout_style ?? {}) };

  const colors: Record<string, ColorSpec> = {};
  for (const [colorName, spec] of Object.entries(raw.colors)) {
    const hexVal = String(spec.hex).toUpperCase();
    const op = Number(spec.opacity ?? fillOp);
    colors[colorName] = {
      boverketName: colorName,
      hexFill: hexVal,
      rgb: hexToRgb(hexVal),
      opacity: op,
    };
  }

  const beteckningOverrides: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw.beteckning_overrides ?? {})) {
    beteckningOverrides[k] = String(v).toUpperCase();
  }

  const boundaryStyles: Record<string, BoundaryStyleSpec> = {
    ...(raw.boundary_styles ?? {}),
  };
  const planBoundary = boundaryStyles['planomrade'];
  const fontFamily = String(raw.font_family);
  const cssFont =
    raw.css_font_family ??
    (fontFamily.includes(',')
      ? fontFamily
      : fontFamily.includes(' ')
        ? `'${fontFamily}', Arial, Helvetica, sans-serif`
        : `${fontFamily}, Helvetica, sans-serif`);

  const profile: MunicipalProfile = {
    profileId,
    displayName: String(raw.display_name),
    description: String(raw.description),
    defaultOpacity: defaultOp,
    fontFamily,
    colors,
    beteckningOverrides,
    boundaryStyles,
    layoutStyle: ls,
    layoutVariant: String(
      raw.layout_variant ?? lsStr(ls, 'layout_variant', 'boverket_classic'),
    ),
    fillOpacity: fillOp,
    accentColor: String(raw.accent_color ?? lsStr(ls, 'accent_color', '#1F4E79')),
    secondaryAccent: String(
      raw.secondary_accent ?? lsStr(ls, 'secondary_accent', '#4A6B8A'),
    ),
    headerBg: String(raw.header_bg ?? lsStr(ls, 'header_bg', '#FFFFFF')),
    headerFg: String(raw.header_fg ?? lsStr(ls, 'header_fg', '#1A1A1A')),
    paperTint: String(raw.paper_tint ?? lsStr(ls, 'paper_tint', '#F4F6F8')),
    borderColor: String(raw.border_color ?? lsStr(ls, 'border_color', '#1A1A1A')),
    dividerColor: String(raw.divider_color ?? lsStr(ls, 'divider_color', '#C4CCD4')),
    titleblockBg: String(raw.titleblock_bg ?? lsStr(ls, 'titleblock_bg', '#FFFFFF')),
    cssFontFamily: cssFont,
    titleFontPt: Number(raw.title_font_pt ?? lsNum(ls, 'title_font_pt', 13.5)),
    subtitleFontPt: Number(raw.subtitle_font_pt ?? lsNum(ls, 'subtitle_font_pt', 9.0)),
    bodyFontPt: Number(raw.body_font_pt ?? lsNum(ls, 'provisions_font_pt', 8.5)),
    authorityName: String(
      raw.authority_name ?? lsStr(ls, 'authority_name', 'Kommunstyrelsen'),
    ),
    departmentName: String(
      raw.department_name ??
        lsStr(ls, 'department_name', lsStr(ls, 'department_label', 'Stadsbyggnadskontoret')),
    ),
    casePrefix: String(raw.case_prefix ?? lsStr(ls, 'case_prefix', 'Dnr')),
    defaultCrsPlan: String(
      raw.default_crs_plan ?? lsStr(ls, 'default_crs_plan', 'EPSG:3006'),
    ),
    pageMarginMm: Number(raw.page_margin_mm ?? lsNum(ls, 'page_margin_mm', 12.0)),
    outerFrameMm: Number(raw.outer_frame_mm ?? lsNum(ls, 'border_width_mm', 0.35)),
    innerFrameMm: Number(raw.inner_frame_mm ?? lsNum(ls, 'inner_frame_mm', 0.15)),
    emblemSvg: String(raw.emblem_svg ?? ''),
    plangransBandColor: String(
      raw.plangrans_band_color ?? planBoundary?.halo_color ?? '#888888',
    ),
    plangransBandOpacity: Number(
      raw.plangrans_band_opacity ?? planBoundary?.halo_alpha ?? 0.45,
    ),
  };

  PROFILE_CACHE.set(profileId, profile);
  return profile;
}

function normalizeBeteckningKey(primarBeteckning: string): string {
  return primarBeteckning.trim().replace(SUBSCRIPT_AND_DIGITS_RE, '').toUpperCase();
}

export function resolveFillColor(
  fargNamn: string | null | undefined,
  primarBeteckning: string | null = '',
  profileId = 'boverket_standard',
): ColorSpec {
  const profile = getProfile(profileId);
  const colorByLower = new Map<string, ColorSpec>();
  for (const [k, v] of Object.entries(profile.colors)) {
    colorByLower.set(k.toLowerCase(), v);
  }

  const betKey = normalizeBeteckningKey(primarBeteckning ?? '');

  let matchedColorSpec: ColorSpec | undefined;
  if (fargNamn) {
    const fClean = fargNamn.trim();
    if (fClean in profile.colors) {
      matchedColorSpec = profile.colors[fClean];
    } else if (colorByLower.has(fClean.toLowerCase())) {
      matchedColorSpec = colorByLower.get(fClean.toLowerCase());
    } else if (fClean.toLowerCase() in HISTORICAL_COLOR_ALIASES) {
      const alias = HISTORICAL_COLOR_ALIASES[fClean.toLowerCase()];
      matchedColorSpec = profile.colors[alias];
    }
  }

  if (betKey && betKey in profile.beteckningOverrides) {
    const overrideHex = profile.beteckningOverrides[betKey];
    const boverketName =
      matchedColorSpec !== undefined
        ? matchedColorSpec.boverketName
        : fargNamn || BETECKNING_TO_COLOR[betKey] || 'Ljusgrå';
    const opacity =
      matchedColorSpec !== undefined
        ? matchedColorSpec.opacity
        : profile.defaultOpacity;
    return {
      boverketName,
      hexFill: overrideHex,
      rgb: hexToRgb(overrideHex),
      opacity,
    };
  }

  if (matchedColorSpec !== undefined) {
    return matchedColorSpec;
  }

  if (betKey) {
    for (const candidate of [betKey, betKey.slice(0, 1)]) {
      if (candidate in BETECKNING_TO_COLOR) {
        const inferredName = BETECKNING_TO_COLOR[candidate];
        if (inferredName in profile.colors) {
          return profile.colors[inferredName];
        }
      }
    }
  }

  const fallback = profile.colors['Ljusgrå'];
  if (fallback) return fallback;

  return {
    boverketName: 'Ljusgrå',
    hexFill: '#E3E5E8',
    rgb: [227, 229, 232],
    opacity: profile.defaultOpacity,
  };
}
