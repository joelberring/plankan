import type { Polygon as PcPolygon } from 'polygon-clipping';
import type { FeatureProperties } from '../types';
import { pointInPolygon2D, representativePoint2D } from './geom2d';
import {
  type EnvelopeInputLayers,
  type FProvisionStyle,
  type RoofType,
  safeParseNum,
} from './types';

const NUMBER_RE = /(\d+(?:[.,]\d+)?)/;
const ANGLE_RE = /(?:takvinkel|lutning)[^\d]{0,20}(\d+(?:[.,]\d+)?)\s*(?:grader|°)?/i;
const SETBACK_RE = /minst\s+(\d+(?:[.,]\d+)?)\s*(?:m|meter)\s+från\s+(?:fastighets)?gräns/i;
const ROOF_CLAUSE_RE =
  /\b(?:[a-zåäö]*tak\b|takvinkel|taklutning|sadeltak|pulpettak|valmat|valmtak|sedum|takpapp|taktegel|skiffer|zink|koppar|bandtäckt|plåt)\b/i;
const FACADE_CLAUSE_RE =
  /\b(?:fasad[a-zåäö]*|puts[a-zåäö]*|träpanel|naturträ|träfasad|slamfärg|faluröd[a-zåäö]*|betong|glasfasad|glas|sockel|tegel|rödtegel|gultegel|tegelsten)\b/i;

function splitFClauses(texts: readonly string[]): {
  roofClauses: string[];
  facadeClauses: string[];
  ambiguousClauses: string[];
} {
  const rawClauses: string[] = [];
  for (const t of texts) {
    for (const part of t.toLowerCase().split(/[,.;]+|\s+och\s+|\s+samt\s+/)) {
      const p = part.trim();
      if (p) rawClauses.push(p);
    }
  }

  const expanded: string[] = [];
  for (const cl of rawClauses) {
    const clNoTegeltak = cl.replace(/\btegel(?:tak|röd[a-zåäö]*|rött)\b/g, 'tak');
    const hasR = ROOF_CLAUSE_RE.test(cl);
    const hasF = FACADE_CLAUSE_RE.test(clNoTegeltak);
    if (hasR && hasF && cl.includes(' med ')) {
      for (const sub of cl.split(/\s+med\s+/)) {
        const s = sub.trim();
        if (s) expanded.push(s);
      }
    } else {
      expanded.push(cl);
    }
  }

  const roofClauses: string[] = [];
  const facadeClauses: string[] = [];
  const ambiguousClauses: string[] = [];

  for (const cl of expanded) {
    const clNoTegeltak = cl.replace(/\btegel(?:tak|röd[a-zåäö]*|rött)\b/g, 'tak');
    const hasR = ROOF_CLAUSE_RE.test(cl);
    const hasF = FACADE_CLAUSE_RE.test(clNoTegeltak);
    if (hasR && !hasF) roofClauses.push(cl);
    else if (hasF && !hasR) facadeClauses.push(cl);
    else ambiguousClauses.push(cl);
  }

  return { roofClauses, facadeClauses, ambiguousClauses };
}

function matchRoofStyle(text: string): readonly [string, string] | null {
  if (!text) return null;
  if (
    text.includes('sedum') ||
    text.includes('grönt tak') ||
    text.includes('gröna tak') ||
    text.includes('vegetations')
  ) {
    return ['#5E8048', 'sedumtak'];
  }
  if (text.includes('koppar') || text.includes('ärggrön')) {
    return ['#588B76', 'ärggrön kopparplåt'];
  }
  if (
    ['svart', 'skiffer', 'antracit', 'mörk plåt', 'mörkt tak'].some((k) => text.includes(k))
  ) {
    return ['#2F3337', 'svart plåt/skiffer'];
  }
  if (['zink', 'grå', 'grått', 'galvaniserad', 'bandtäckt'].some((k) => text.includes(k))) {
    return ['#6E747A', 'grå plåt/zink'];
  }
  if (text.includes('brun') || text.includes('brunt')) {
    return ['#7A5238', 'brunt tak'];
  }
  if (
    ['tegelröd', 'tegelrött', 'tegeltak', 'taktegel', 'rött', 'röd', 'röda'].some((k) =>
      text.includes(k),
    )
  ) {
    return ['#B54A35', 'tegelrött tak'];
  }
  if (text.includes('plåt')) {
    return ['#6E747A', 'plåttak'];
  }
  return null;
}

function matchFacadeStyle(text: string): readonly [string, string] | null {
  if (!text) return null;
  const clean = text.replace(/\b[a-zåäö]*tak\b|\btegelröd[a-zåäö]*|\btegelrött\b/g, ' ');
  if (clean.includes('faluröd') || clean.includes('falurött') || clean.includes('slamfärg')) {
    return ['#8C2D25', 'faluröd träpanel'];
  }
  if (
    clean.includes('gult tegel') ||
    clean.includes('gultegel') ||
    (clean.includes('tegel') && (clean.includes('gul') || clean.includes('gult')))
  ) {
    return ['#D2B26E', 'gult tegel'];
  }
  if (
    clean.includes('rött tegel') ||
    clean.includes('rödtegel') ||
    (clean.includes('tegel') && (clean.includes('röd') || clean.includes('rött')))
  ) {
    return ['#A84B38', 'rött tegel'];
  }
  if (clean.includes('tegel')) {
    return ['#A84B38', 'tegel'];
  }
  if (
    clean.includes('träpanel') ||
    clean.includes('naturträ') ||
    clean.includes('träfasad') ||
    /\bträ\b/.test(clean)
  ) {
    if (clean.includes('röd') || clean.includes('rött')) {
      return ['#8C2D25', 'faluröd träpanel'];
    }
    return ['#B98F62', 'träpanel'];
  }
  if (clean.includes('puts')) {
    if (['gul', 'gult', 'ockra'].some((k) => clean.includes(k))) return ['#DFC27D', 'gul puts'];
    if (['grå', 'grått', 'ljusgrå'].some((k) => clean.includes(k))) return ['#B8BCC0', 'grå puts'];
    if (clean.includes('mörk') || clean.includes('svart')) return ['#3C4044', 'mörk puts'];
    if (['röd', 'rött', 'terrakotta'].some((k) => clean.includes(k))) {
      return ['#C46D53', 'röd puts'];
    }
    return ['#ECE8DF', 'ljus puts'];
  }
  if (clean.includes('betong')) return ['#B8BCC0', 'grå betong/puts'];
  if (clean.includes('glas')) return ['#8DB6CD', 'glasfasad'];
  if (['svart', 'mörk', 'mörkgrå', 'antracit'].some((k) => clean.includes(k))) {
    return ['#3C4044', 'mörk fasad'];
  }
  if (['gul', 'gult', 'ockra'].some((k) => clean.includes(k))) return ['#DFC27D', 'gul puts'];
  if (['vit', 'vitt', 'ljus', 'ljusa'].some((k) => clean.includes(k))) {
    return ['#ECE8DF', 'ljus puts'];
  }
  if (clean.includes('grå') || clean.includes('grått')) return ['#B8BCC0', 'grå fasad'];
  if (clean.includes('röd') || clean.includes('rött')) return ['#A84B38', 'röd fasad'];
  return null;
}

export function parseFProvisions(texts: readonly string[], defaultUse = 'B'): FProvisionStyle {
  const cleanedTexts = texts.map((t) => String(t ?? '').trim()).filter(Boolean);
  const combined = cleanedTexts.join(' ').toLowerCase();

  const useCode = (defaultUse || 'B').trim().replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();
  let roofType: RoofType = useCode === 'J' || useCode === 'E' || useCode === 'N' ? 'platt' : 'sadeltak';
  let roofPitch = roofType === 'platt' ? 0.0 : 22.0;

  if (
    combined.includes('platt tak') ||
    combined.includes('flackt tak') ||
    combined.includes('flacka tak') ||
    combined.includes('taklutning 0')
  ) {
    roofType = 'platt';
    roofPitch = 0.0;
  } else if (combined.includes('pulpettak')) {
    roofType = 'pulpettak';
    roofPitch = 15.0;
  } else if (combined.includes('valmat') || combined.includes('valmtak')) {
    roofType = 'valmat';
    roofPitch = 25.0;
  } else if (combined.includes('sadeltak')) {
    roofType = 'sadeltak';
    roofPitch = 28.0;
  }

  const angleMatch = ANGLE_RE.exec(combined);
  if (angleMatch) {
    const parsedAngle = safeParseNum(angleMatch[1]);
    if (parsedAngle !== null) {
      roofPitch = Math.max(0.0, Math.min(60.0, parsedAngle));
      if (roofPitch === 0.0) roofType = 'platt';
    }
  } else if (combined.includes('grad')) {
    const m2 = /(\d+(?:[.,]\d+)?)\s*grad/.exec(combined);
    if (m2) {
      const parsedAngle = safeParseNum(m2[1]);
      if (parsedAngle !== null) {
        roofPitch = Math.max(0.0, Math.min(60.0, parsedAngle));
        if (roofPitch === 0.0) roofType = 'platt';
      }
    }
  }

  const { roofClauses, facadeClauses, ambiguousClauses } = splitFClauses(cleanedTexts);

  let roofMatch = matchRoofStyle(roofClauses.join(' '));
  if (roofMatch === null && ambiguousClauses.length > 0) {
    roofMatch = matchRoofStyle(ambiguousClauses.join(' '));
  }
  const [roofColorHex, roofMaterial] = roofMatch ?? ['#B54A35', 'tegelrött tak'];

  let facadeMatch = matchFacadeStyle(facadeClauses.join(' '));
  if (facadeMatch === null && ambiguousClauses.length > 0) {
    facadeMatch = matchFacadeStyle(ambiguousClauses.join(' '));
  }
  const [facadeColorHex, facadeMaterial] = facadeMatch ?? ['#E6DFD1', 'ljus puts'];

  return {
    roofType,
    roofPitchDeg: roofPitch,
    roofColorHex,
    roofMaterial,
    facadeColorHex,
    facadeMaterial,
    rawTexts: cleanedTexts,
  };
}

export function parseHProvisionHeight(text: string): readonly [number | null, string, boolean] {
  if (!text) return [null, 'default', false];
  const low = text.toLowerCase();
  const isAbs =
    low.includes('angivet nollplan') ||
    low.includes('över nollplan') ||
    low.includes('nollplanet') ||
    low.includes('rh 2000') ||
    low.includes('rh2000');

  if (low.includes('våning')) {
    const m = NUMBER_RE.exec(low);
    if (m) {
      const val = safeParseNum(m[1]);
      if (val !== null) return [val, 'vaningar', false];
    }
  }

  let basis = 'default';
  if (low.includes('nockhöjd')) basis = 'nockhojd';
  else if (low.includes('byggnadshöjd')) basis = 'byggnadshojd';
  else if (low.includes('totalhöjd')) basis = 'totalhojd';
  else if (low.includes('höjd')) basis = 'totalhojd';

  const m = NUMBER_RE.exec(low);
  if (m && basis !== 'default') {
    const val = safeParseNum(m[1]);
    if (val !== null) return [val, basis, isAbs];
  }
  return [null, basis, isAbs];
}

export function parseEProvisionLimit(text: string): readonly [number | null, string] {
  if (!text) return [null, ''];
  const low = text.toLowerCase();
  const isPct = low.includes('%') || low.includes('procent');
  const isBta = low.includes('bruttoarea') || low.includes('bta');
  const isBya =
    low.includes('byggnadsarea') ||
    low.includes('bya') ||
    low.includes('utnyttjandegrad') ||
    low.includes('markyta');

  const m = NUMBER_RE.exec(low);
  if (!m) return [null, ''];
  const val = safeParseNum(m[1]);
  if (val === null || val <= 0) return [null, ''];

  if (isBta) return [val, isPct ? 'bta_pct' : 'bta_m2'];
  if (isBya || isPct) return [val, isPct ? 'bya_pct' : 'bya_m2'];
  return [val, 'bya_m2'];
}

export function parseSetbackM(text: string): number | null {
  if (!text) return null;
  const m = SETBACK_RE.exec(text);
  if (!m) return null;
  return safeParseNum(m[1]);
}

export interface GroundHeightPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export function collectGroundHeightPoints(layers: EnvelopeInputLayers): GroundHeightPoint[] {
  const pts: GroundHeightPoint[] = [];

  for (const feat of layers.egenskapspunkt ?? []) {
    const props = feat.properties;
    if (String(props.symbol_typ ?? '').trim().toLowerCase() !== 'hojd_rh2000') continue;
    const rawVal = props.varde_numeriskt;
    const numVal = rawVal !== null && rawVal !== undefined ? Number(rawVal) : NaN;
    if (!Number.isFinite(numVal)) continue;
    const geom = feat.geometry;
    if (geom?.type === 'Point') {
      pts.push({ x: geom.coordinates[0], y: geom.coordinates[1], z: numVal });
    }
  }
  if (pts.length > 0) return pts;

  const seenLayers = [
    ...(layers.grundkarta_hojd ?? []),
    ...(layers.grundkarta_punkt ?? []),
    ...(layers.grundkarta_linje ?? []),
  ];

  for (const feat of seenLayers) {
    const props = feat.properties;
    const rawZ = props.hojd_m ?? props.z ?? props.elevation ?? props.HOJD ?? props.hojd;
    const numZ = rawZ !== null && rawZ !== undefined ? Number(rawZ) : NaN;
    const geom = feat.geometry;
    if (!geom) continue;

    if (geom.type === 'Point') {
      const c = geom.coordinates;
      const cz = c.length >= 3 ? c[2] : undefined;
      const z = typeof cz === 'number' && Number.isFinite(cz) ? cz : numZ;
      if (Number.isFinite(z)) pts.push({ x: c[0], y: c[1], z });
    } else if (geom.type === 'MultiPoint') {
      for (const c of geom.coordinates) {
        const cz = c.length >= 3 ? c[2] : undefined;
        const z = typeof cz === 'number' && Number.isFinite(cz) ? cz : numZ;
        if (Number.isFinite(z)) pts.push({ x: c[0], y: c[1], z });
      }
    } else if (geom.type === 'LineString' && geom.coordinates.length > 0) {
      const mid = geom.coordinates[Math.floor(geom.coordinates.length / 2)];
      const cz = mid.length >= 3 ? mid[2] : undefined;
      const z = typeof cz === 'number' && Number.isFinite(cz) ? cz : numZ;
      if (Number.isFinite(z)) pts.push({ x: mid[0], y: mid[1], z });
    } else if (geom.type === 'MultiLineString') {
      for (const line of geom.coordinates) {
        if (line.length === 0) continue;
        const mid: readonly number[] = line[Math.floor(line.length / 2)];
        const cz = mid.length >= 3 ? mid[2] : undefined;
        const z = typeof cz === 'number' && Number.isFinite(cz) ? cz : numZ;
        if (Number.isFinite(z)) pts.push({ x: mid[0], y: mid[1], z });
      }
    }
  }
  return pts;
}

export function resolveGroundZ(
  poly: PcPolygon,
  heightPoints: readonly GroundHeightPoint[],
  defaultGroundZ: number,
): number {
  if (heightPoints.length === 0) return defaultGroundZ;
  const insideVals: number[] = [];
  for (const hp of heightPoints) {
    if (pointInPolygon2D(hp.x, hp.y, poly)) insideVals.push(hp.z);
  }
  if (insideVals.length > 0) {
    return insideVals.reduce((s, v) => s + v, 0) / insideVals.length;
  }

  const [cx, cy] = representativePoint2D(poly);
  let nearestVal = heightPoints[0].z;
  let nearestDist = Infinity;
  for (const hp of heightPoints) {
    const d = Math.hypot(hp.x - cx, hp.y - cy);
    if (d < nearestDist) {
      nearestDist = d;
      nearestVal = hp.z;
    }
  }
  return nearestVal;
}

export interface VerticalRange {
  readonly min: number | null;
  readonly max: number | null;
}

function parseOptionalVerticalNum(val: unknown): number | null {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'string' && val.trim() === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function getVerticalRange(props: FeatureProperties): VerticalRange {
  return {
    min: parseOptionalVerticalNum(props.vertikal_avgransning_min),
    max: parseOptionalVerticalNum(props.vertikal_avgransning_max),
  };
}

function hasExplicitVerticalBounds(r: VerticalRange): boolean {
  return r.min !== null || r.max !== null;
}

export function verticalBoundsOverlap(propsA: FeatureProperties, propsB: FeatureProperties): boolean {
  const a = getVerticalRange(propsA);
  const b = getVerticalRange(propsB);
  if (!hasExplicitVerticalBounds(a) || !hasExplicitVerticalBounds(b)) return true;
  const loA = a.min ?? -Infinity;
  const hiA = a.max ?? Infinity;
  const loB = b.min ?? -Infinity;
  const hiB = b.max ?? Infinity;
  if (loA > hiA || loB > hiB) return true;
  return !(hiA <= loB || hiB <= loA);
}
