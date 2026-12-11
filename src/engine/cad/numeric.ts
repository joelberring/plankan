/**
 * CAD numeric input parser, 3-click rectangle construction, and pure path measurement.
 */

import { dist2D, ensureClosedRing, signedRingArea } from '../topology';
import type { Coord2D } from '../types';
import { normDeg360 } from './shared';

/**
 * Adapted from O-Tid rectangleCorners:
 * Edge a->b defines orientation and length; c sets perpendicular width.
 */
export function buildThreeClickRectangle(
  a: Coord2D,
  b: Coord2D,
  c: Coord2D,
): Coord2D[] | null {
  const length = dist2D(a[0], a[1], b[0], b[1]);
  if (length <= 1e-6) return null;
  const nx = -(b[1] - a[1]) / length;
  const ny = (b[0] - a[0]) / length;
  const width = (c[0] - a[0]) * nx + (c[1] - a[1]) * ny;
  if (Math.abs(width) < 0.01) return null;
  const p3: Coord2D = [b[0] + nx * width, b[1] + ny * width];
  const p4: Coord2D = [a[0] + nx * width, a[1] + ny * width];
  return [a, b, p3, p4, a];
}

export type CadNumericParseResult =
  | { readonly ok: true; readonly point: Coord2D; readonly description: string }
  | { readonly ok: false; readonly error: string };

function parseSvNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(/\u00a0/g, '').replace(/\s+/g, '').replace(',', '.');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/**
 * Parses AutoCAD-style numeric CAD input with Swedish decimal comma support:
 * - Absolute coordinates: `N 6580123,45 E 152345,67` or `E 152345,67 N 6580123,45` or `6580123,45; 152345,67`
 * - Relative delta: `@dx;dy` (e.g. `@23,47;-15,03`)
 * - Length + angle: `23,47 < 90`, `23,47 100g`, `23,47 45°`, or `23,47` (along `lastAngleRad`)
 *   Angles in `'deg'` (`0°` east CCW, or `'gon'` 400 gon = 360°).
 */
export function parseCadNumericInput(
  rawInput: string,
  anchorPt: Coord2D | null,
  lastAngleRad = 0,
  angleUnit: 'deg' | 'gon' = 'deg',
): CadNumericParseResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Tom inmatning.' };
  }

  // 1. Named SWEREF coordinate pair: N <n> E <e> or E <e> N <n>
  const neMatch =
    /^\s*N\s*=?\s*([-+]?[\d\s,.]+)\s+E\s*=?\s*([-+]?[\d\s,.]+)\s*$/i.exec(trimmed);
  if (neMatch) {
    const nVal = parseSvNumber(neMatch[1]);
    const eVal = parseSvNumber(neMatch[2]);
    if (nVal !== null && eVal !== null) {
      return { ok: true, point: [eVal, nVal], description: `Absolut koordinat N=${nVal} E=${eVal}` };
    }
  }
  const enMatch =
    /^\s*E\s*=?\s*([-+]?[\d\s,.]+)\s+N\s*=?\s*([-+]?[\d\s,.]+)\s*$/i.exec(trimmed);
  if (enMatch) {
    const eVal = parseSvNumber(enMatch[1]);
    const nVal = parseSvNumber(enMatch[2]);
    if (nVal !== null && eVal !== null) {
      return { ok: true, point: [eVal, nVal], description: `Absolut koordinat N=${nVal} E=${eVal}` };
    }
  }

  // 2. Relative delta: @dx;dy
  if (trimmed.startsWith('@')) {
    if (!anchorPt) {
      return { ok: false, error: 'Sätt en startpunkt först för relativ inmatning (@dx;dy).' };
    }
    const body = trimmed.slice(1).trim();
    const parts = body.includes(';') ? body.split(';') : body.split(/\s+/);
    if (parts.length === 2) {
      const dx = parseSvNumber(parts[0]);
      const dy = parseSvNumber(parts[1]);
      if (dx !== null && dy !== null) {
        return {
          ok: true,
          point: [anchorPt[0] + dx, anchorPt[1] + dy],
          description: `Relativ förflyttning (${dx}, ${dy}) m`,
        };
      }
    }
    return { ok: false, error: 'Ogiltig relativ inmatning. Använd @dx;dy (t.ex. @23,47;0).' };
  }

  // 3. Semicolon coordinate pair without N/E prefix: E;N or N;E (treat > 1e6 as N)
  if (trimmed.includes(';')) {
    const parts = trimmed.split(';');
    if (parts.length === 2) {
      const v0 = parseSvNumber(parts[0]);
      const v1 = parseSvNumber(parts[1]);
      if (v0 !== null && v1 !== null) {
        const isNE = v0 > 4_000_000 && v1 < 2_000_000;
        const pt: Coord2D = isNE ? [v1, v0] : [v0, v1];
        return { ok: true, point: pt, description: `Koordinat E=${pt[0]} N=${pt[1]}` };
      }
    }
  }

  // 4. Length + angle (`L < A`, `L @ A`, `L A°`, `L Ag`) or plain Length (`L`)
  const lenAngMatch =
    /^\s*([\d\s,.]+)\s*(?:[<@]\s*|\s+)(-?[\d\s,.]+)\s*(°|deg|g|gon)?\s*$/i.exec(trimmed);
  if (lenAngMatch) {
    if (!anchorPt) {
      return { ok: false, error: 'Sätt en startpunkt först för längd och vinkel.' };
    }
    const lenM = parseSvNumber(lenAngMatch[1]);
    const angVal = parseSvNumber(lenAngMatch[2]);
    if (lenM !== null && lenM > 0 && angVal !== null) {
      const unitHint = (lenAngMatch[3] ?? '').toLowerCase();
      const useGon = unitHint === 'g' || unitHint === 'gon' || (!unitHint && angleUnit === 'gon');
      const rad = useGon ? (angVal * Math.PI) / 200.0 : (angVal * Math.PI) / 180.0;
      return {
        ok: true,
        point: [anchorPt[0] + lenM * Math.cos(rad), anchorPt[1] + lenM * Math.sin(rad)],
        description: `${lenM} m vid ${angVal}${useGon ? ' gon' : '°'}`,
      };
    }
  }

  // 5. Plain length along active direction
  const plainLen = parseSvNumber(trimmed);
  if (plainLen !== null && plainLen > 0) {
    if (!anchorPt) {
      return { ok: false, error: 'Sätt en startpunkt först för längdinmatning.' };
    }
    return {
      ok: true,
      point: [
        anchorPt[0] + plainLen * Math.cos(lastAngleRad),
        anchorPt[1] + plainLen * Math.sin(lastAngleRad),
      ],
      description: `Längd ${plainLen} m`,
    };
  }

  return {
    ok: false,
    error: 'Kunde inte tolka talet. Ange t.ex. 23,47, 23,47 < 90, @10;5 eller N 6582400 E 142400.',
  };
}

export interface MeasureSegment {
  readonly from: Coord2D;
  readonly to: Coord2D;
  readonly lengthM: number;
  readonly angleDeg: number;
  readonly bearingDeg: number;
}

export interface MeasureResult {
  readonly points: readonly Coord2D[];
  readonly segments: readonly MeasureSegment[];
  readonly lastSegmentLengthM: number;
  readonly lastAngleDeg: number;
  readonly lastBearingDeg: number;
  readonly totalLengthM: number;
  readonly perimeterM: number;
  readonly closedAreaM2: number;
}

/**
 * Pure non-mutating measurement tool (lengths, angles, bearings, and closed area in m²).
 */
export function measurePath(points: readonly Coord2D[]): MeasureResult {
  const segments: MeasureSegment[] = [];
  let totalLengthM = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    const angleDeg = len > 1e-12 ? normDeg360((Math.atan2(dy, dx) * 180) / Math.PI) : 0;
    // Surveying bearing: 0° = North (+Y), clockwise
    const bearingDeg = len > 1e-12 ? normDeg360((Math.atan2(dx, dy) * 180) / Math.PI) : 0;
    segments.push({ from: a, to: b, lengthM: len, angleDeg, bearingDeg });
    totalLengthM += len;
  }

  let closedAreaM2 = 0;
  let perimeterM = totalLengthM;
  if (points.length >= 3) {
    const closed = ensureClosedRing(points);
    closedAreaM2 = Math.abs(signedRingArea(closed));
    const closeLen = dist2D(
      points[points.length - 1][0],
      points[points.length - 1][1],
      points[0][0],
      points[0][1],
    );
    perimeterM = totalLengthM + (closeLen > 1e-9 ? closeLen : 0);
  }

  const last = segments[segments.length - 1];
  return {
    points: [...points],
    segments,
    lastSegmentLengthM: last ? last.lengthM : 0,
    lastAngleDeg: last ? last.angleDeg : 0,
    lastBearingDeg: last ? last.bearingDeg : 0,
    totalLengthM,
    perimeterM,
    closedAreaM2,
  };
}
