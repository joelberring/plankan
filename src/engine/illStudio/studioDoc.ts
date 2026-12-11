/**
 * Document creation, serialization, and defensive parsing for Illustrationsplan Studio.
 */

import type { Coord2D } from '../types';
import { normalizeStudioStyleId } from './themes';
import {
  DEFAULT_STUDIO_STYLE_ID,
  STUDIO_AREA_MATERIALS,
  STUDIO_DOCUMENT_VERSION,
  type IllustrationStudioDocument,
  type StudioAreaItem,
  type StudioAreaMaterial,
  type StudioCaptionConfig,
  type StudioDetailItem,
  type StudioDetailKind,
  type StudioHatchPattern,
  type StudioLayoutMode,
  type StudioLineItem,
  type StudioLineKind,
  type StudioShadowConfig,
  type StudioTextItem,
  type StudioTextStyle,
  type StudioTreeItem,
  type StudioTreeKind,
} from './types';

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
