import {
  computeDirectionalShadowVector,
  type IllustrationStudioDocument,
  type StudioResolvedTheme,
  type StudioTreeItem,
} from '../../engine';
import type { MapPainter } from '../mapPainter';
import { worldToPaperMm, type MapViewport } from '../mapView';
import { tracePolygonRings, type PaperPoint } from '../symbols';
import { mulberry32 } from './geometry';

function buildOrganicLobeRing(
  cx: number,
  cy: number,
  r: number,
  lobes: number,
  amplitude: number,
  seed: number,
): PaperPoint[] {
  const rng = mulberry32(seed);
  const phases: number[] = [];
  for (let i = 0; i < lobes; i++) {
    phases.push((rng() - 0.5) * 0.36);
  }
  const steps = lobes * 3;
  const pts: PaperPoint[] = [];
  for (let s = 0; s < steps; s++) {
    const t = (s / steps) * Math.PI * 2;
    const lobeAngle = (s / 3) * Math.PI;
    const idx = Math.floor(s / 3) % lobes;
    const mod = Math.abs(Math.sin(lobeAngle)) * amplitude + phases[idx] * amplitude;
    const rad = r * (1.0 - amplitude * 0.45 + mod);
    pts.push([cx + Math.cos(t) * rad, cy + Math.sin(t) * rad]);
  }
  return pts;
}

function buildStarConiferPoints(
  cx: number,
  cy: number,
  r: number,
  points: number,
  seed: number,
): PaperPoint[] {
  const rng = mulberry32(seed);
  const out: PaperPoint[] = [];
  const total = points * 2;
  for (let i = 0; i < total; i++) {
    const a = (i / total) * Math.PI * 2 + (rng() - 0.5) * 0.08;
    const rad = i % 2 === 0 ? r * (0.9 + rng() * 0.14) : r * (0.52 + rng() * 0.1);
    out.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
  }
  return out;
}

function drawShrubClusterPath(
  painter: MapPainter,
  cx: number,
  cy: number,
  r: number,
  seed: number,
): void {
  const rng = mulberry32(seed);
  painter.beginPath();
  const count = 4;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rng() * 0.6;
    const dist = r * (0.28 + rng() * 0.18);
    const lr = r * (0.48 + rng() * 0.16);
    const lx = cx + Math.cos(a) * dist;
    const ly = cy + Math.sin(a) * dist;
    painter.moveTo(lx + lr, ly);
    painter.arc(lx, ly, lr, 0, Math.PI * 2);
  }
}

export function drawBotanicalTree(
  painter: MapPainter,
  tree: StudioTreeItem,
  vp: MapViewport,
  theme: StudioResolvedTheme,
  shadowConfig: IllustrationStudioDocument['shadow'],
): void {
  const [px, py] = worldToPaperMm(tree.x, tree.y, vp);
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const r = Math.max(1.0, tree.radiusM * mmPerM);
  const baseFill = tree.colorOverride ?? theme.treeCanopyHex;
  const altFill = tree.colorOverride ?? theme.treeCanopyAltHex;

  // Directional shadow vector in paper mm
  let sxMm = r * 0.28;
  let syMm = r * 0.28;
  if (shadowConfig.enabled) {
    const treeHeightM =
      tree.kind === 'buske'
        ? Math.max(1.6, tree.radiusM * 1.1)
        : Math.min(13.0, Math.max(4.5, tree.radiusM * 2.1));
    const [dxM, dyM] = computeDirectionalShadowVector(
      shadowConfig.azimuthDeg,
      shadowConfig.lengthFactor * 0.58,
      treeHeightM,
    );
    sxMm = dxM * mmPerM;
    syMm = -dyM * mmPerM;
  }

  const sLen = Math.hypot(sxMm, syMm);
  const sxUnit = sLen > 1e-4 ? sxMm / sLen : 0.707;
  const syUnit = sLen > 1e-4 ? syMm / sLen : 0.707;

  painter.save();
  painter.setDash([]);

  // 1. Directional cast shadow
  if (shadowConfig.enabled && sLen > 0.05) {
    const shColor = shadowConfig.colorHex || theme.treeShadowHex || '#232B34';
    const shOpacity = Math.min(0.32, Math.max(0.08, shadowConfig.opacity * 0.85));
    painter.setFill(shColor, shOpacity);
    if (tree.kind === 'barrtrad') {
      const shPts = buildStarConiferPoints(px + sxMm, py + syMm, r, 10, tree.seed);
      tracePolygonRings(painter, [shPts]);
      painter.fill('nonzero');
    } else if (tree.kind === 'buske') {
      drawShrubClusterPath(painter, px + sxMm, py + syMm, r, tree.seed);
      painter.fill('nonzero');
    } else {
      const lobes = tree.kind === 'solitar' ? 14 : 11;
      const amp = tree.kind === 'prydnadstrad' ? 0.1 : 0.16;
      const shRing = buildOrganicLobeRing(px + sxMm, py + syMm, r, lobes, amp, tree.seed);
      tracePolygonRings(painter, [shRing]);
      painter.fill('nonzero');
    }
  }

  // 2. Tree crown by botanical kind
  if (tree.kind === 'lovtrad_tysk') {
    const crown = buildOrganicLobeRing(px, py, r, 11, 0.16, tree.seed);
    painter.setFill(baseFill, theme.treeCanopyOpacity);
    tracePolygonRings(painter, [crown]);
    painter.fill('nonzero');

    // Inner crescent shadow clipped to crown on side away from sun
    painter.save();
    tracePolygonRings(painter, [crown]);
    painter.clip('nonzero');
    painter.setFill(altFill, 0.34);
    painter.beginPath();
    painter.arc(px + sxUnit * r * 0.32, py + syUnit * r * 0.32, r * 0.86, 0, Math.PI * 2);
    painter.fill('nonzero');

    if (theme.treeHighlightHex) {
      painter.setFill(theme.treeHighlightHex, theme.treeHighlightOpacity);
      painter.beginPath();
      painter.arc(px - sxUnit * r * 0.28, py - syUnit * r * 0.28, r * 0.56, 0, Math.PI * 2);
      painter.fill('nonzero');
    }
    painter.restore();

    if (theme.treeOutlineWidthMm > 0) {
      painter.setStroke(
        theme.treeOutlineHex,
        theme.treeOutlineWidthMm,
        theme.treeOutlineWidthMm > 0 ? 0.92 : 0,
      );
      tracePolygonRings(painter, [crown]);
      painter.stroke();
    }

    // Branch cross ("grenkors") + trunk center
    const arm = r * 0.36;
    painter.setStroke(theme.treeTrunkHex, Math.max(0.11, r * 0.045), 0.72);
    painter.setLineCap('round');
    painter.beginPath();
    painter.moveTo(px - arm, py - arm * 0.35);
    painter.lineTo(px + arm, py + arm * 0.35);
    painter.moveTo(px - arm * 0.35, py + arm);
    painter.lineTo(px + arm * 0.35, py - arm);
    painter.stroke();

    painter.setFill(theme.treeTrunkHex, 0.94);
    painter.beginPath();
    painter.arc(px, py, Math.max(0.24, r * 0.14), 0, Math.PI * 2);
    painter.fill('nonzero');
  } else if (tree.kind === 'solitar') {
    const crown = buildOrganicLobeRing(px, py, r, 14, 0.18, tree.seed);
    painter.setFill(baseFill, theme.treeCanopyOpacity);
    tracePolygonRings(painter, [crown]);
    painter.fill('nonzero');

    // Second sculpted canopy ring
    const innerRing = buildOrganicLobeRing(px, py, r * 0.72, 10, 0.14, tree.seed + 5);
    painter.setFill(theme.treeSecondRingHex ?? altFill, theme.treeSecondRingOpacity || 0.36);
    tracePolygonRings(painter, [innerRing]);
    painter.fill('nonzero');

    if (theme.treeHighlightHex) {
      painter.setFill(theme.treeHighlightHex, theme.treeHighlightOpacity);
      painter.beginPath();
      painter.arc(px - sxUnit * r * 0.24, py - syUnit * r * 0.24, r * 0.46, 0, Math.PI * 2);
      painter.fill('nonzero');
    }

    painter.setStroke(theme.treeOutlineHex, Math.max(0.22, theme.treeOutlineWidthMm), 0.95);
    tracePolygonRings(painter, [crown]);
    painter.stroke();

    painter.setStroke(theme.treeOutlineHex, 0.12, 0.55);
    tracePolygonRings(painter, [innerRing]);
    painter.stroke();

    // 5-branch radiating canopy structure
    painter.setStroke(theme.treeTrunkHex, Math.max(0.13, r * 0.048), 0.78);
    painter.setLineCap('round');
    painter.beginPath();
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + 0.3;
      painter.moveTo(px, py);
      painter.lineTo(px + Math.cos(a) * r * 0.46, py + Math.sin(a) * r * 0.46);
    }
    painter.stroke();

    painter.setFill(theme.treeTrunkHex, 0.96);
    painter.beginPath();
    painter.arc(px, py, Math.max(0.28, r * 0.16), 0, Math.PI * 2);
    painter.fill('nonzero');
  } else if (tree.kind === 'barrtrad') {
    const star = buildStarConiferPoints(px, py, r, 10, tree.seed);
    painter.setFill(altFill, Math.min(0.95, theme.treeCanopyOpacity + 0.08));
    tracePolygonRings(painter, [star]);
    painter.fill('nonzero');

    const innerStar = buildStarConiferPoints(px, py, r * 0.52, 8, tree.seed + 11);
    painter.setFill(theme.treeTrunkHex, 0.35);
    tracePolygonRings(painter, [innerStar]);
    painter.fill('nonzero');

    painter.setStroke(theme.treeOutlineHex, Math.max(0.16, theme.treeOutlineWidthMm), 0.92);
    tracePolygonRings(painter, [star]);
    painter.stroke();

    painter.setFill(theme.treeTrunkHex, 0.96);
    painter.beginPath();
    painter.arc(px, py, Math.max(0.24, r * 0.14), 0, Math.PI * 2);
    painter.fill('nonzero');
  } else if (tree.kind === 'prydnadstrad') {
    const outer = buildOrganicLobeRing(px, py, r, 9, 0.09, tree.seed);
    painter.setFill(
      tree.colorOverride ?? theme.treeHighlightHex ?? baseFill,
      Math.min(0.88, theme.treeCanopyOpacity),
    );
    tracePolygonRings(painter, [outer]);
    painter.fill('nonzero');

    painter.setStroke(theme.treeOutlineHex, Math.max(0.15, theme.treeOutlineWidthMm * 0.85), 0.85);
    tracePolygonRings(painter, [outer]);
    painter.stroke();

    painter.setStroke(theme.treeOutlineHex, 0.13, 0.65);
    painter.beginPath();
    painter.arc(px, py, r * 0.58, 0, Math.PI * 2);
    painter.stroke();

    painter.setFill(theme.accent, 0.72);
    painter.beginPath();
    painter.arc(px, py, Math.max(0.22, r * 0.13), 0, Math.PI * 2);
    painter.fill('nonzero');
  } else {
    // buske
    drawShrubClusterPath(painter, px, py, r, tree.seed);
    painter.setFill(tree.colorOverride ?? theme.hedgeFillHex, 0.9);
    painter.fill('nonzero');
    painter.setStroke(theme.hedgeStrokeHex, 0.18, 0.9);
    drawShrubClusterPath(painter, px, py, r, tree.seed);
    painter.stroke();
  }

  if (tree.label) {
    painter.setFont(5.8, { bold: false, italic: true, family: 'Arimo' });
    painter.drawText(tree.label, px, py + r + 0.9, {
      align: 'center',
      baseline: 'top',
      colorHex: theme.text,
      haloColorHex: theme.paper,
      haloWidthMm: 0.5,
    });
  }
  painter.restore();
}
