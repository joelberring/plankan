/**
 * Architectural & legal cross-section sheet renderer & exporter:
 * - HTML5 Canvas (`renderSectionCanvas`)
 * - Pure vector SVG (`exportSectionSvg`)
 * - PNG bytes (`exportSectionPngBytes`)
 * - Vector PDF via `pdf-lib` (`exportSectionPdfBytes`)
 *
 * Uses `MapPainter` uniformly across Canvas, SVG, and PDF so all geometry,
 * typography, keymap, scalebar, north arrow, and legal footnotes stay identical.
 */

import { PDFDocument } from 'pdf-lib';
import {
  computePlanRawBounds,
  extractPolygons2D,
  formatera,
  getProfile,
  NEUTRAL_PROFILE_ID,
  pageDimensionsMm,
  resolveFillColor,
  sbkScalebarLengthM,
  type BoxRect,
  type PageFormat,
  type PageOrientation,
  type PlanProject,
  type SectionBuildingCut,
  type SectionLegalEnvelopeSpan,
  type SectionMode,
  type SectionProfile,
} from '../engine';
import { CanvasBackend } from '../render/canvasBackend';
import type { MapPainter, PainterFontOptions, PainterTextOptions } from '../render/mapPainter';
import { embedArimoFontSet, PdfBackend, PT_PER_MM } from '../render/pdfBackend';

const PT_TO_MM = 25.4 / 72.0;
const LEGAL_SOURCE_TEXT = 'Källa: Boverket, Planbestämmelsekatalogen';
const ILLUSTRATIVE_DISCLAIMER = 'Ej juridiskt bindande illustration';

export interface SectionRenderOptions {
  readonly mode?: SectionMode;
  readonly verticalScale?: number;
  readonly project?: PlanProject | null;
  readonly pageFormat?: PageFormat;
  readonly orientation?: PageOrientation;
  readonly profileId?: string;
  readonly pxPerMm?: number;
  readonly showGrid?: boolean;
  readonly showDimensions?: boolean;
  readonly showLegend?: boolean;
  readonly showKeymap?: boolean;
}

function xmlEscape(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function fmtNum(n: number): string {
  return Number.isFinite(n) ? n.toFixed(3).replace(/\.?0+$/, '') : '0';
}

interface SvgState {
  transforms: string[];
  fillHex: string;
  fillOpacity: number;
  strokeHex: string;
  strokeWidthMm: number;
  strokeOpacity: number;
  dashMm: readonly number[];
  dashOffsetMm: number;
  lineCap: 'butt' | 'round' | 'square';
  lineJoin: 'miter' | 'round' | 'bevel';
  multiply: boolean;
  fontSizePt: number;
  bold: boolean;
  italic: boolean;
  family: string;
  clipId: string | null;
}

/**
 * Pure vector SVG implementation of `MapPainter` in paper millimeters.
 */
class SvgBackend implements MapPainter {
  private readonly pageW: number;
  private readonly pageH: number;
  private readonly defs: string[] = [];
  private readonly body: string[] = [];
  private readonly stack: SvgState[] = [];
  private state: SvgState;
  private pathParts: string[] = [];
  private clipSeq = 0;

  constructor(pageW: number, pageH: number) {
    this.pageW = pageW;
    this.pageH = pageH;
    this.state = {
      transforms: [],
      fillHex: '#000000',
      fillOpacity: 1,
      strokeHex: '#000000',
      strokeWidthMm: 0.25,
      strokeOpacity: 1,
      dashMm: [],
      dashOffsetMm: 0,
      lineCap: 'butt',
      lineJoin: 'miter',
      multiply: false,
      fontSizePt: 10,
      bold: false,
      italic: false,
      family: 'Arimo',
      clipId: null,
    };
  }

  public save(): void {
    this.stack.push({
      ...this.state,
      transforms: [...this.state.transforms],
      dashMm: [...this.state.dashMm],
    });
  }

  public restore(): void {
    const prev = this.stack.pop();
    if (prev) this.state = prev;
  }

  public translate(xMm: number, yMm: number): void {
    this.state.transforms.push(`translate(${fmtNum(xMm)} ${fmtNum(yMm)})`);
  }

  public scale(sx: number, sy: number): void {
    this.state.transforms.push(`scale(${fmtNum(sx)} ${fmtNum(sy)})`);
  }

  public rotate(angleRad: number): void {
    this.state.transforms.push(`rotate(${fmtNum((angleRad * 180) / Math.PI)})`);
  }

  public beginPath(): void {
    this.pathParts = [];
  }

  public moveTo(xMm: number, yMm: number): void {
    this.pathParts.push(`M ${fmtNum(xMm)} ${fmtNum(yMm)}`);
  }

  public lineTo(xMm: number, yMm: number): void {
    this.pathParts.push(`L ${fmtNum(xMm)} ${fmtNum(yMm)}`);
  }

  public closePath(): void {
    this.pathParts.push('Z');
  }

  public rect(xMm: number, yMm: number, wMm: number, hMm: number): void {
    this.pathParts.push(
      `M ${fmtNum(xMm)} ${fmtNum(yMm)} h ${fmtNum(wMm)} v ${fmtNum(hMm)} h ${fmtNum(-wMm)} Z`,
    );
  }

  public arc(xMm: number, yMm: number, rMm: number, startRad: number, endRad: number): void {
    if (rMm <= 0) return;
    const sweep = endRad - startRad;
    if (Math.abs(sweep) >= Math.PI * 2 - 1e-4) {
      this.pathParts.push(
        `M ${fmtNum(xMm + rMm)} ${fmtNum(yMm)} ` +
          `A ${fmtNum(rMm)} ${fmtNum(rMm)} 0 1 0 ${fmtNum(xMm - rMm)} ${fmtNum(yMm)} ` +
          `A ${fmtNum(rMm)} ${fmtNum(rMm)} 0 1 0 ${fmtNum(xMm + rMm)} ${fmtNum(yMm)} Z`,
      );
      return;
    }
    const sx = xMm + rMm * Math.cos(startRad);
    const sy = yMm + rMm * Math.sin(startRad);
    const ex = xMm + rMm * Math.cos(endRad);
    const ey = yMm + rMm * Math.sin(endRad);
    const largeArc = Math.abs(sweep) > Math.PI ? 1 : 0;
    const sweepFlag = sweep >= 0 ? 1 : 0;
    this.pathParts.push(
      `M ${fmtNum(sx)} ${fmtNum(sy)} A ${fmtNum(rMm)} ${fmtNum(rMm)} 0 ${largeArc} ${sweepFlag} ${fmtNum(ex)} ${fmtNum(ey)}`,
    );
  }

  private attrWrapper(): string {
    const attrs: string[] = [];
    if (this.state.transforms.length > 0) {
      attrs.push(`transform="${this.state.transforms.join(' ')}"`);
    }
    if (this.state.clipId) {
      attrs.push(`clip-path="url(#${this.state.clipId})"`);
    }
    if (this.state.multiply) {
      attrs.push('style="mix-blend-mode:multiply"');
    }
    return attrs.length > 0 ? ' ' + attrs.join(' ') : '';
  }

  public clip(fillRule: 'nonzero' | 'evenodd' = 'nonzero'): void {
    if (this.pathParts.length === 0) return;
    this.clipSeq += 1;
    const id = `sec_clip_${this.clipSeq}`;
    const d = this.pathParts.join(' ');
    const tr =
      this.state.transforms.length > 0
        ? ` transform="${this.state.transforms.join(' ')}"`
        : '';
    this.defs.push(
      `<clipPath id="${id}"><path d="${d}" clip-rule="${fillRule}"${tr}/></clipPath>`,
    );
    this.state.clipId = id;
  }

  public fill(fillRule: 'nonzero' | 'evenodd' = 'nonzero'): void {
    if (this.pathParts.length === 0) return;
    const d = this.pathParts.join(' ');
    const wrap = this.attrWrapper();
    this.body.push(
      `<path d="${d}" fill="${xmlEscape(this.state.fillHex)}" fill-opacity="${fmtNum(this.state.fillOpacity)}" fill-rule="${fillRule}" stroke="none"${wrap}/>`,
    );
  }

  public stroke(): void {
    if (this.pathParts.length === 0) return;
    const d = this.pathParts.join(' ');
    const wrap = this.attrWrapper();
    const dash =
      this.state.dashMm.length > 0
        ? ` stroke-dasharray="${this.state.dashMm.map(fmtNum).join(',')}" stroke-dashoffset="${fmtNum(this.state.dashOffsetMm)}"`
        : '';
    this.body.push(
      `<path d="${d}" fill="none" stroke="${xmlEscape(this.state.strokeHex)}" stroke-width="${fmtNum(Math.max(0.05, this.state.strokeWidthMm))}" stroke-opacity="${fmtNum(this.state.strokeOpacity)}" stroke-linecap="${this.state.lineCap}" stroke-linejoin="${this.state.lineJoin}"${dash}${wrap}/>`,
    );
  }

  public setFill(colorHex: string, opacity = 1.0): void {
    this.state.fillHex = colorHex;
    this.state.fillOpacity = Math.max(0, Math.min(1, opacity));
  }

  public setStroke(colorHex: string, widthMm: number, opacity = 1.0): void {
    this.state.strokeHex = colorHex;
    this.state.strokeWidthMm = Math.max(0.02, widthMm);
    this.state.strokeOpacity = Math.max(0, Math.min(1, opacity));
  }

  public setDash(dashMm: readonly number[], offsetMm = 0): void {
    this.state.dashMm = [...dashMm];
    this.state.dashOffsetMm = offsetMm;
  }

  public setLineCap(cap: 'butt' | 'round' | 'square'): void {
    this.state.lineCap = cap;
  }

  public setLineJoin(join: 'miter' | 'round' | 'bevel'): void {
    this.state.lineJoin = join;
  }

  public setBlendMultiply(enabled: boolean): void {
    this.state.multiply = enabled;
  }

  public setFont(fontSizePt: number, opts?: PainterFontOptions): void {
    this.state.fontSizePt = fontSizePt;
    this.state.bold = Boolean(opts?.bold);
    this.state.italic = Boolean(opts?.italic);
    this.state.family = opts?.family ?? 'Arimo';
  }

  public drawText(
    text: string,
    xMm: number,
    yMm: number,
    opts?: PainterTextOptions,
  ): void {
    if (!text) return;
    const align = opts?.align ?? 'left';
    const baseline = opts?.baseline ?? 'alphabetic';
    const colorHex = opts?.colorHex ?? '#000000';
    const opacity = opts?.opacity ?? 1.0;
    const fontMm = this.state.fontSizePt * PT_TO_MM;

    const anchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start';
    let yAdj = yMm;
    if (baseline === 'top') yAdj = yMm + fontMm * 0.82;
    else if (baseline === 'middle') yAdj = yMm + fontMm * 0.32;
    else if (baseline === 'bottom') yAdj = yMm - fontMm * 0.16;

    const weight = this.state.bold ? ' font-weight="700"' : '';
    const style = this.state.italic ? ' font-style="italic"' : '';
    const wrap = this.attrWrapper();
    const fam = xmlEscape(`${this.state.family}, Arial, Helvetica, sans-serif`);
    const escaped = xmlEscape(text);

    if (opts?.haloColorHex && (opts.haloWidthMm ?? 0) > 0) {
      const hw = (opts.haloWidthMm ?? 0.5) * 2.0;
      this.body.push(
        `<text x="${fmtNum(xMm)}" y="${fmtNum(yAdj)}" font-family="${fam}" font-size="${fmtNum(fontMm)}"${weight}${style} text-anchor="${anchor}" fill="none" stroke="${xmlEscape(opts.haloColorHex)}" stroke-width="${fmtNum(hw)}" stroke-linejoin="round" stroke-linecap="round"${wrap}>${escaped}</text>`,
      );
    }

    this.body.push(
      `<text x="${fmtNum(xMm)}" y="${fmtNum(yAdj)}" font-family="${fam}" font-size="${fmtNum(fontMm)}"${weight}${style} text-anchor="${anchor}" fill="${xmlEscape(colorHex)}" fill-opacity="${fmtNum(opacity)}"${wrap}>${escaped}</text>`,
    );
  }

  public toSvgString(): string {
    const defsBlock = this.defs.length > 0 ? `<defs>${this.defs.join('')}</defs>` : '';
    return (
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmtNum(this.pageW)} ${fmtNum(this.pageH)}" width="${fmtNum(this.pageW)}mm" height="${fmtNum(this.pageH)}mm">` +
      defsBlock +
      this.body.join('') +
      `</svg>\n`
    );
  }
}

const SECTION_SCALES = [50, 100, 200, 250, 400, 500, 1000, 2000, 5000] as const;

function chooseSectionHorizontalScale(
  lengthM: number,
  zSpanM: number,
  verticalScale: number,
  plotWMm: number,
  plotHMm: number,
): number {
  const safeL = Math.max(10, lengthM);
  const safeZ = Math.max(4, zSpanM);
  for (const s of SECTION_SCALES) {
    const wMm = (safeL * 1000) / s;
    const hMm = (safeZ * verticalScale * 1000) / s;
    if (wMm <= plotWMm * 0.9 && hMm <= plotHMm * 0.84) {
      return s;
    }
  }
  const exactH = (safeL * 1000) / Math.max(20, plotWMm * 0.88);
  const exactV = (safeZ * verticalScale * 1000) / Math.max(20, plotHMm * 0.82);
  return Math.max(50, Math.ceil(Math.max(exactH, exactV) / 50) * 50);
}

function niceStep(span: number, targetTicks: number): number {
  if (span <= 0) return 5;
  const raw = span / Math.max(2, targetTicks);
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const frac = raw / exp;
  if (frac <= 1.2) return 1 * exp;
  if (frac <= 2.2) return 2 * exp;
  if (frac <= 5.5) return 5 * exp;
  return 10 * exp;
}

function drawKeymapBox(
  painter: MapPainter,
  box: BoxRect,
  profile: SectionProfile,
  project: PlanProject | null | undefined,
  profileId: string,
): void {
  const [kx, ky, kw, kh] = box;
  painter.save();
  painter.setFill('#FFFFFF', 1.0);
  painter.setStroke('#1E2429', 0.25, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.rect(kx, ky, kw, kh);
  painter.fill('nonzero');
  painter.stroke();

  painter.setFill('#F7F5EF', 1.0);
  painter.beginPath();
  painter.rect(kx, ky, kw, 5.2);
  painter.fill('nonzero');

  painter.setFont(6.5, { bold: true, family: 'Arimo' });
  painter.drawText('NYCKELKARTA', kx + 2.5, ky + 2.6, {
    align: 'left',
    baseline: 'middle',
    colorHex: '#1E2429',
  });

  // Mini north arrow in keymap header
  painter.setStroke('#1E2429', 0.28, 1.0);
  painter.beginPath();
  painter.moveTo(kx + kw - 4.0, ky + 4.3);
  painter.lineTo(kx + kw - 4.0, ky + 1.0);
  painter.moveTo(kx + kw - 4.8, ky + 2.0);
  painter.lineTo(kx + kw - 4.0, ky + 1.0);
  painter.lineTo(kx + kw - 3.2, ky + 2.0);
  painter.stroke();
  painter.setFont(5.2, { bold: true, family: 'Arimo' });
  painter.drawText('N', kx + kw - 6.8, ky + 2.6, {
    align: 'right',
    baseline: 'middle',
    colorHex: '#1E2429',
  });

  const pad = 3.0;
  const mapX = kx + pad;
  const mapY = ky + 5.2 + pad;
  const mapW = Math.max(10, kw - 2 * pad);
  const mapH = Math.max(10, kh - 5.2 - 2 * pad);

  const bounds = project ? computePlanRawBounds(project.layers) : null;
  const minE = Math.min(bounds?.[0] ?? profile.startCoord[0], profile.startCoord[0], profile.endCoord[0]);
  const minN = Math.min(bounds?.[1] ?? profile.startCoord[1], profile.startCoord[1], profile.endCoord[1]);
  const maxE = Math.max(bounds?.[2] ?? profile.endCoord[0], profile.startCoord[0], profile.endCoord[0]);
  const maxN = Math.max(bounds?.[3] ?? profile.endCoord[1], profile.startCoord[1], profile.endCoord[1]);

  const spanE = Math.max(10, maxE - minE);
  const spanN = Math.max(10, maxN - minN);
  const scale = Math.min((mapW * 0.85) / spanE, (mapH * 0.85) / spanN);
  const cx = 0.5 * (minE + maxE);
  const cy = 0.5 * (minN + maxN);
  const toPaper = (e: number, n: number): readonly [number, number] => [
    mapX + mapW * 0.5 + (e - cx) * scale,
    mapY + mapH * 0.5 - (n - cy) * scale,
  ];

  painter.save();
  painter.beginPath();
  painter.rect(kx + 0.3, ky + 5.3, kw - 0.6, kh - 5.6);
  painter.clip('nonzero');

  if (project) {
    for (const af of project.layers.anvandningsomrade) {
      const prim = String(af.properties.primar_beteckning ?? af.properties.beteckning ?? '').trim();
      const farg = af.properties.farg_namn ? String(af.properties.farg_namn) : null;
      const spec = resolveFillColor(farg, prim, profileId);
      const polys = extractPolygons2D(af.geometry);
      if (polys.length === 0) continue;
      painter.setFill(spec.hexFill, 0.72);
      painter.setStroke('#5C656C', 0.14, 0.8);
      painter.beginPath();
      for (const poly of polys) {
        for (const ring of poly) {
          if (ring.length < 2) continue;
          const [p0x, p0y] = toPaper(ring[0][0], ring[0][1]);
          painter.moveTo(p0x, p0y);
          for (let i = 1; i < ring.length; i++) {
            const [px, py] = toPaper(ring[i][0], ring[i][1]);
            painter.lineTo(px, py);
          }
          painter.closePath();
        }
      }
      painter.fill('evenodd');
      painter.stroke();
    }

    for (const pf of project.layers.planomrade) {
      const polys = extractPolygons2D(pf.geometry);
      if (polys.length === 0) continue;
      painter.setStroke('#1E2429', 0.45, 1.0);
      painter.setDash([2.2, 0.8, 0.4, 0.8]);
      painter.beginPath();
      for (const poly of polys) {
        for (const ring of poly) {
          if (ring.length < 2) continue;
          const [p0x, p0y] = toPaper(ring[0][0], ring[0][1]);
          painter.moveTo(p0x, p0y);
          for (let i = 1; i < ring.length; i++) {
            const [px, py] = toPaper(ring[i][0], ring[i][1]);
            painter.lineTo(px, py);
          }
          painter.closePath();
        }
      }
      painter.stroke();
    }
  }

  // Red section line A–A' in keymap
  const pA = toPaper(profile.startCoord[0], profile.startCoord[1]);
  const pB = toPaper(profile.endCoord[0], profile.endCoord[1]);
  const dx = pB[0] - pA[0];
  const dy = pB[1] - pA[1];
  const len = Math.hypot(dx, dy);
  if (len > 0.5) {
    const ux = dx / len;
    const uy = dy / len;
    const vx = -uy;
    const vy = ux;
    painter.setStroke('#B91C1C', 0.48, 1.0);
    painter.setDash([3.2, 1.0, 0.6, 1.0]);
    painter.beginPath();
    painter.moveTo(pA[0], pA[1]);
    painter.lineTo(pB[0], pB[1]);
    painter.stroke();

    painter.setDash([]);
    painter.setStroke('#B91C1C', 0.45, 1.0);
    painter.beginPath();
    painter.moveTo(pA[0], pA[1]);
    painter.lineTo(pA[0] + vx * 2.5, pA[1] + vy * 2.5);
    painter.moveTo(pB[0], pB[1]);
    painter.lineTo(pB[0] + vx * 2.5, pB[1] + vy * 2.5);
    painter.stroke();

    painter.setFont(6.5, { bold: true, family: 'Arimo' });
    painter.drawText(profile.labelA, pA[0] + vx * 3.8, pA[1] + vy * 3.8, {
      align: 'center',
      baseline: 'middle',
      colorHex: '#B91C1C',
      haloColorHex: '#FFFFFF',
      haloWidthMm: 0.45,
    });
    painter.drawText(profile.labelB, pB[0] + vx * 3.8, pB[1] + vy * 3.8, {
      align: 'center',
      baseline: 'middle',
      colorHex: '#B91C1C',
      haloColorHex: '#FFFFFF',
      haloWidthMm: 0.45,
    });
  }

  painter.restore();
  painter.restore();
}

function drawTreeCut(
  painter: MapPainter,
  cut: SectionBuildingCut,
  sToX: (s: number) => number,
  zToY: (z: number) => number,
): void {
  const sMid = 0.5 * (cut.s0 + cut.s1);
  const cx = sToX(sMid);
  const yBase = zToY(cut.baseZ);
  const yTop = zToY(cut.topZ);
  const trunkTopY = zToY(cut.baseZ + cut.heightM * 0.42);
  const rx = Math.max(1.8, Math.abs(sToX(cut.s1) - sToX(cut.s0)) * 0.5);
  const ry = Math.max(2.2, Math.abs(trunkTopY - yTop) * 0.58);
  const crownCy = yTop + ry * 0.85;

  painter.save();
  // Trunk
  painter.setStroke('#5A4634', 0.45, 0.9);
  painter.setDash([]);
  painter.beginPath();
  painter.moveTo(cx, yBase);
  painter.lineTo(cx, crownCy);
  painter.stroke();

  // Crown silhouette (use average radius for clean circle/organic feel)
  const r = Math.min(rx * 1.1, ry * 1.1);
  painter.setFill(cut.fillHex, 0.65);
  painter.setStroke(cut.strokeHex, 0.25, 0.95);
  painter.beginPath();
  painter.arc(cx, crownCy, r, 0, Math.PI * 2);
  painter.fill('nonzero');
  painter.stroke();
  painter.restore();
}

function drawPedestrianCut(
  painter: MapPainter,
  cut: SectionBuildingCut,
  sToX: (s: number) => number,
  zToY: (z: number) => number,
): void {
  const sMid = 0.5 * (cut.s0 + cut.s1);
  const cx = sToX(sMid);
  const yBase = zToY(cut.baseZ);
  const yHead = zToY(cut.topZ);
  const h = Math.max(2.2, yBase - yHead);
  const headR = Math.max(0.32, h * 0.11);

  painter.save();
  painter.setFill('#2C343A', 0.88);
  painter.setStroke('#2C343A', 0.32, 0.88);
  painter.setDash([]);
  // Head
  painter.beginPath();
  painter.arc(cx, yHead + headR, headR, 0, Math.PI * 2);
  painter.fill('nonzero');
  // Torso & legs
  painter.beginPath();
  painter.moveTo(cx, yHead + headR * 2.2);
  painter.lineTo(cx, yHead + h * 0.62);
  painter.moveTo(cx - h * 0.14, yHead + h * 0.35);
  painter.lineTo(cx + h * 0.14, yHead + h * 0.35);
  painter.moveTo(cx, yHead + h * 0.62);
  painter.lineTo(cx - h * 0.11, yBase);
  painter.moveTo(cx, yHead + h * 0.62);
  painter.lineTo(cx + h * 0.11, yBase);
  painter.stroke();
  painter.restore();
}

function drawLegalSpan(
  painter: MapPainter,
  span: SectionLegalEnvelopeSpan,
  sToX: (s: number) => number,
  zToY: (z: number) => number,
  showDimensions: boolean,
  mode: SectionMode,
): void {
  const x0 = sToX(span.s0);
  const x1 = sToX(span.s1);
  const w = x1 - x0;
  if (w < 0.3) return;
  const yGround = zToY(span.groundZ);

  painter.save();
  if (span.kind === 'allman_plats' || span.kind === 'vatten') {
    const ribbonH = 3.2;
    painter.setFill(span.fillHex, 0.85);
    painter.setStroke('#1E2429', 0.2, 0.9);
    painter.setDash([]);
    painter.beginPath();
    painter.rect(x0, yGround, w, ribbonH);
    painter.fill('nonzero');
    painter.stroke();
    if (w >= 6.0) {
      painter.setFont(5.8, { bold: true, family: 'Arimo' });
      painter.drawText(span.bfsBeteckning, (x0 + x1) * 0.5, yGround + ribbonH * 0.5, {
        align: 'center',
        baseline: 'middle',
        colorHex: '#1E2429',
      });
    }
    painter.restore();
    return;
  }

  if (span.kind === 'prickmark') {
    const ribbonH = 2.6;
    painter.setFill('#FFFFFF', 0.95);
    painter.setStroke('#1E2429', 0.2, 0.9);
    painter.setDash([1.2, 1.0]);
    painter.beginPath();
    painter.rect(x0, yGround - ribbonH, w, ribbonH);
    painter.fill('nonzero');
    painter.stroke();
    painter.setFill('#1E2429', 0.9);
    painter.beginPath();
    for (let px = x0 + 1.2; px < x1 - 0.6; px += 2.0) {
      painter.moveTo(px + 0.22, yGround - ribbonH * 0.5);
      painter.arc(px, yGround - ribbonH * 0.5, 0.22, 0, Math.PI * 2);
    }
    painter.fill('nonzero');
    if (w >= 14.0) {
      painter.setFont(5.2, { bold: false, family: 'Arimo' });
      painter.drawText('Prickmark (0 m)', (x0 + x1) * 0.5, yGround - ribbonH - 1.2, {
        align: 'center',
        baseline: 'bottom',
        colorHex: '#4A5056',
      });
    }
    painter.restore();
    return;
  }

  if (span.kind === 'under_mark') {
    const yBot = zToY(span.baseZ);
    painter.setFill('#7A8C99', 0.22);
    painter.setStroke('#4A555E', 0.3, 0.95);
    painter.setDash([2.0, 1.2]);
    painter.beginPath();
    painter.rect(x0, yGround, w, Math.max(1.5, yBot - yGround));
    painter.fill('nonzero');
    painter.stroke();
    if (w >= 10.0) {
      painter.setFont(5.4, { bold: false, family: 'Arimo' });
      painter.drawText(span.hText, (x0 + x1) * 0.5, (yGround + yBot) * 0.5, {
        align: 'center',
        baseline: 'middle',
        colorHex: '#2D3136',
      });
    }
    painter.restore();
    return;
  }

  if (span.kind === 'korsmark') {
    const yTop = zToY(span.topZ);
    painter.setFill('#D4CFC4', mode === 'combined' ? 0.22 : 0.45);
    painter.setStroke('#4A555E', 0.28, 0.95);
    painter.setDash([2.5, 1.2]);
    painter.beginPath();
    painter.rect(x0, yTop, w, Math.max(1.0, yGround - yTop));
    painter.fill('nonzero');
    painter.stroke();
    if (w >= 9.0) {
      painter.setFont(5.4, { bold: false, family: 'Arimo' });
      painter.drawText('+', (x0 + x1) * 0.5, (yTop + yGround) * 0.5, {
        align: 'center',
        baseline: 'middle',
        colorHex: '#2D3136',
      });
      if (showDimensions) {
        painter.drawText(span.hText, (x0 + x1) * 0.5, yTop - 1.2, {
          align: 'center',
          baseline: 'bottom',
          colorHex: '#2D3136',
        });
      }
    }
    painter.restore();
    return;
  }

  // Main legal byggratt envelope polygon
  const pts =
    span.roofProfile.length >= 2
      ? span.roofProfile
      : [
          { s: span.s0, z: span.topZ },
          { s: span.s1, z: span.topZ },
        ];
  painter.setFill(span.fillHex, mode === 'combined' ? 0.16 : 0.34);
  painter.setStroke('#B91C1C', mode === 'combined' ? 0.42 : 0.48, 0.95);
  painter.setDash(mode === 'combined' ? [3.2, 1.4] : []);
  painter.beginPath();
  painter.moveTo(x0, yGround);
  for (const pt of pts) {
    painter.lineTo(sToX(pt.s), zToY(pt.z));
  }
  painter.lineTo(x1, yGround);
  painter.closePath();
  painter.fill('nonzero');
  painter.stroke();

  // Boverket use-color ribbon under terrain
  const ribbonH = 3.2;
  painter.setFill(span.fillHex, 0.88);
  painter.setStroke('#1E2429', 0.2, 0.9);
  painter.setDash([]);
  painter.beginPath();
  painter.rect(x0, yGround, w, ribbonH);
  painter.fill('nonzero');
  painter.stroke();

  if (w >= 5.5) {
    painter.setFont(5.8, { bold: true, family: 'Arimo' });
    painter.drawText(span.bfsBeteckning, (x0 + x1) * 0.5, yGround + ribbonH * 0.5, {
      align: 'center',
      baseline: 'middle',
      colorHex: '#1E2429',
    });
  }

  // Legal height dimension lines
  if (showDimensions && w >= 6.0) {
    const yPeak = zToY(span.topZ);
    const dimX = Math.min(x1 - 1.5, x0 + w * 0.5);
    painter.setStroke('#B91C1C', 0.22, 0.9);
    painter.setDash([]);
    painter.beginPath();
    painter.moveTo(dimX, yGround);
    painter.lineTo(dimX, yPeak);
    painter.moveTo(dimX - 1.0, yGround);
    painter.lineTo(dimX + 1.0, yGround);
    painter.moveTo(dimX - 1.0, yPeak);
    painter.lineTo(dimX + 1.0, yPeak);
    painter.stroke();

    painter.setFont(5.8, { bold: true, family: 'Arimo' });
    painter.drawText(span.label, (x0 + x1) * 0.5, yPeak - 1.4, {
      align: 'center',
      baseline: 'bottom',
      colorHex: '#B91C1C',
      haloColorHex: '#FFFFFF',
      haloWidthMm: 0.45,
    });
  }
  painter.restore();
}

function drawIllustrativeCut(
  painter: MapPainter,
  cut: SectionBuildingCut,
  sToX: (s: number) => number,
  zToY: (z: number) => number,
): void {
  if (cut.kind === 'tree') {
    drawTreeCut(painter, cut, sToX, zToY);
    return;
  }
  if (cut.kind === 'pedestrian') {
    drawPedestrianCut(painter, cut, sToX, zToY);
    return;
  }

  const x0 = sToX(cut.s0);
  const x1 = sToX(cut.s1);
  const w = x1 - x0;
  if (w < 0.25) return;

  painter.save();
  if (cut.kind === 'road' || cut.kind === 'sidewalk' || cut.kind === 'park' || cut.kind === 'water') {
    const yTop = zToY(cut.topZ);
    const h = Math.max(0.8, zToY(cut.baseZ) - yTop);
    painter.setFill(cut.fillHex, 0.92);
    painter.setStroke(cut.strokeHex, 0.18, 0.9);
    painter.setDash([]);
    painter.beginPath();
    painter.rect(x0, yTop, w, h);
    painter.fill('nonzero');
    painter.stroke();
    painter.restore();
    return;
  }

  // Building cut (existing or proposed)
  const yGround = zToY(cut.baseZ);
  const yEaves = zToY(cut.eavesZ);
  const pts =
    cut.roofProfile.length >= 2
      ? cut.roofProfile
      : [
          { s: cut.s0, z: cut.topZ },
          { s: cut.s1, z: cut.topZ },
        ];

  painter.setFill(cut.fillHex, cut.isExisting ? 0.85 : 0.92);
  painter.setStroke(cut.strokeHex, cut.isExisting ? 0.28 : 0.4, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.moveTo(x0, yGround);
  for (const pt of pts) {
    painter.lineTo(sToX(pt.s), zToY(pt.z));
  }
  painter.lineTo(x1, yGround);
  painter.closePath();
  painter.fill('nonzero');
  painter.stroke();

  // Subtle architectural floor slab lines for proposed buildings
  if (!cut.isExisting && cut.kind === 'illustrative_building' && w >= 4.0) {
    painter.setStroke('#8E8A80', 0.14, 0.65);
    painter.setDash([1.0, 0.8]);
    painter.beginPath();
    for (let zf = cut.baseZ + 3.2; zf < cut.eavesZ - 0.8; zf += 3.2) {
      const yf = zToY(zf);
      painter.moveTo(x0 + 0.4, yf);
      painter.lineTo(x1 - 0.4, yf);
    }
    painter.stroke();
  }

  // Subtle label for existing buildings or when purely illustrative
  if (w >= 8.0) {
    painter.setFont(5.2, { bold: false, italic: cut.isExisting, family: 'Arimo' });
    painter.drawText(cut.label, (x0 + x1) * 0.5, (yGround + yEaves) * 0.5, {
      align: 'center',
      baseline: 'middle',
      colorHex: cut.isExisting ? '#4A5056' : '#1E2429',
    });
  }

  painter.restore();
}

export function renderSectionSheetToPainter(
  painter: MapPainter,
  profile: SectionProfile,
  options: SectionRenderOptions = {},
): void {
  const mode = options.mode ?? profile.mode;
  const vScale =
    options.verticalScale !== undefined && options.verticalScale > 0
      ? options.verticalScale
      : profile.verticalScale;
  const pageFormat = options.pageFormat ?? 'A3';
  const orientation = options.orientation ?? 'landscape';
  const profileId = options.profileId ?? NEUTRAL_PROFILE_ID;
  const showGrid = options.showGrid ?? true;
  const showDimensions = options.showDimensions ?? true;
  const showLegend = options.showLegend ?? true;
  const showKeymap = options.showKeymap ?? true;

  const prof = getProfile(profileId);
  const [pageW, pageH] = pageDimensionsMm({ pageFormat, orientation });
  const m = Math.min(pageW, pageH) <= 320 ? 10.0 : 12.0;
  const gap = 5.0;
  const headerH = 15.0;
  const sideW = Math.max(76.0, Math.min(104.0, pageW * 0.23));

  const plotX = m;
  const plotY = m + headerH + gap;
  const plotW = pageW - 2 * m - sideW - gap;
  const plotH = pageH - plotY - m;

  const sideX = plotX + plotW + gap;
  const sideY = plotY;

  // 1. White sheet background + outer frame (0px sharp corners)
  painter.save();
  painter.setFill('#FFFFFF', 1.0);
  painter.beginPath();
  painter.rect(0, 0, pageW, pageH);
  painter.fill('nonzero');

  painter.setStroke('#1E2429', 0.35, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.rect(m, m, pageW - 2 * m, pageH - 2 * m);
  painter.stroke();

  // 2. Header band
  painter.setFill('#F7F5EF', 1.0);
  painter.setStroke('#1E2429', 0.25, 1.0);
  painter.beginPath();
  painter.rect(m, m, pageW - 2 * m, headerH);
  painter.fill('nonzero');
  painter.stroke();

  const modeTitle =
    mode === 'legal'
      ? 'ANVÄNDNING & EGENSKAP (MAXIMAL BYGGRÄTT)'
      : mode === 'illustrative'
        ? 'ILLUSTRATIV SEKTION — EJ JURIDISKT BINDANDE'
        : 'KOMBINERAD SEKTION (BYGGRÄTT + ILLUSTRATION)';

  painter.setFont(12.5, { bold: true, family: 'Arimo' });
  painter.drawText(`SEKTION ${profile.line.label}`, m + 4.0, m + 3.2, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });
  painter.setFont(8.0, { bold: false, family: 'Arimo' });
  painter.drawText(modeTitle, m + 4.0, m + 9.2, {
    align: 'left',
    baseline: 'top',
    colorHex: mode === 'illustrative' ? '#B91C1C' : '#4A5056',
  });

  // Compute section coordinate mapping
  const padL = 16.0;
  const padR = 10.0;
  const padT = 12.0;
  const padB = 18.0;
  const innerPlotW = Math.max(30, plotW - padL - padR);
  const innerPlotH = Math.max(30, plotH - padT - padB);

  const zMin = Math.floor(profile.minZ - 2.0);
  const zMax = Math.ceil(profile.maxZ + 3.0);
  const zSpan = Math.max(6.0, zMax - zMin);
  const hScale = chooseSectionHorizontalScale(
    profile.lengthM,
    zSpan,
    vScale,
    innerPlotW,
    innerPlotH,
  );
  const mmPerM_H = 1000.0 / hScale;
  const mmPerM_V = mmPerM_H * vScale;

  const drawSpanW = profile.lengthM * mmPerM_H;
  const drawSpanH = zSpan * mmPerM_V;
  const originX = plotX + padL + Math.max(0, (innerPlotW - drawSpanW) * 0.5);
  const originBottomY = plotY + padT + innerPlotH - Math.max(0, (innerPlotH - drawSpanH) * 0.5);

  const sToX = (s: number): number => originX + s * mmPerM_H;
  const zToY = (z: number): number => originBottomY - (z - zMin) * mmPerM_V;

  // Header right: scale & exaggeration
  const vScaleStr = Number.isInteger(vScale) ? formatera(vScale, 0) : formatera(vScale, 1);
  const scaleMeta =
    Math.abs(vScale - 1) < 0.01
      ? `Skala 1:${hScale} (H & V)`
      : `Skala H 1:${hScale} · V 1:${Math.round(hScale / vScale)} (${vScaleStr}×)`;
  painter.setFont(8.5, { bold: true, family: 'Arimo' });
  painter.drawText(scaleMeta, pageW - m - 4.0, m + 4.0, {
    align: 'right',
    baseline: 'top',
    colorHex: '#1E2429',
  });
  painter.setFont(7.0, { bold: false, family: 'Arimo' });
  painter.drawText(
    `${profile.crs} · ${profile.hojdSystem} · Längd ${formatera(profile.lengthM, 1)} m`,
    pageW - m - 4.0,
    m + 9.4,
    { align: 'right', baseline: 'top', colorHex: '#4A5056' },
  );

  // 3. Plot frame & axes
  painter.setFill('#FFFFFF', 1.0);
  painter.setStroke('#1E2429', 0.25, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.rect(plotX, plotY, plotW, plotH);
  painter.fill('nonzero');
  painter.stroke();

  // Horizontal & vertical grid
  const zStep = niceStep(zSpan, 6);
  const sStep = niceStep(profile.lengthM, 8);
  if (showGrid) {
    painter.setStroke('#E4E1D8', 0.16, 1.0);
    painter.setDash([]);
    painter.beginPath();
    for (let z = Math.ceil(zMin / zStep) * zStep; z <= zMax; z += zStep) {
      const y = zToY(z);
      painter.moveTo(plotX + padL, y);
      painter.lineTo(plotX + plotW - padR, y);
    }
    for (let s = 0; s <= profile.lengthM + 0.01; s += sStep) {
      const x = sToX(s);
      painter.moveTo(x, plotY + padT);
      painter.lineTo(x, plotY + plotH - padB);
    }
    painter.stroke();
  }

  // Elevation labels (RH 2000)
  painter.setFont(6.2, { bold: false, family: 'Arimo' });
  for (let z = Math.ceil(zMin / zStep) * zStep; z <= zMax; z += zStep) {
    const y = zToY(z);
    const txt = z >= 0 ? `+${formatera(z, 1)}` : formatera(z, 1);
    painter.drawText(txt, plotX + padL - 2.0, y, {
      align: 'right',
      baseline: 'middle',
      colorHex: '#4A5056',
    });
  }
  painter.setFont(6.0, { bold: true, family: 'Arimo' });
  painter.drawText(`${profile.hojdSystem} (m)`, plotX + 2.5, plotY + 3.0, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });

  // Distance axis labels (s in meters)
  const axisY = plotY + plotH - padB;
  painter.setStroke('#1E2429', 0.22, 1.0);
  painter.beginPath();
  painter.moveTo(plotX + padL, axisY);
  painter.lineTo(plotX + plotW - padR, axisY);
  painter.moveTo(plotX + padL, plotY + padT);
  painter.lineTo(plotX + padL, axisY);
  painter.stroke();

  painter.setFont(6.0, { bold: false, family: 'Arimo' });
  for (let s = 0; s <= profile.lengthM + 0.01; s += sStep) {
    const x = sToX(s);
    painter.drawText(`${Math.round(s)} m`, x, axisY + 2.2, {
      align: 'center',
      baseline: 'top',
      colorHex: '#4A5056',
    });
  }

  // Endpoint markers A and A' + SWEREF coords
  for (const [sVal, lbl, coord] of [
    [0, profile.labelA, profile.startCoord],
    [profile.lengthM, profile.labelB, profile.endCoord],
  ] as const) {
    const x = sToX(sVal);
    painter.setStroke('#B91C1C', 0.25, 0.85);
    painter.setDash([2.5, 1.2]);
    painter.beginPath();
    painter.moveTo(x, plotY + padT);
    painter.lineTo(x, axisY);
    painter.stroke();
    painter.setDash([]);

    painter.setFont(8.5, { bold: true, family: 'Arimo' });
    painter.drawText(lbl, x, plotY + 4.5, {
      align: 'center',
      baseline: 'top',
      colorHex: '#B91C1C',
    });
    painter.setFont(5.2, { bold: false, family: 'Arimo' });
    painter.drawText(
      `E ${Math.round(coord[0])} N ${Math.round(coord[1])}`,
      x,
      axisY + 8.5,
      { align: sVal === 0 ? 'left' : 'right', baseline: 'top', colorHex: '#6E7378' },
    );
  }

  // Clip plot contents cleanly inside plot frame
  painter.save();
  painter.beginPath();
  painter.rect(plotX + 0.5, plotY + 0.5, plotW - 1.0, plotH - padB - 0.5);
  painter.clip('nonzero');

  // Plan boundary vertical indicators
  if (profile.planSpan) {
    painter.setStroke('#1E2429', 0.3, 0.65);
    painter.setDash([4.0, 1.2, 0.6, 1.2]);
    painter.beginPath();
    for (const ps of profile.planSpan) {
      const px = sToX(ps);
      painter.moveTo(px, plotY + padT);
      painter.lineTo(px, axisY);
    }
    painter.stroke();
    painter.setDash([]);
    painter.setFont(5.2, { bold: false, family: 'Arimo' });
    painter.drawText('Plangräns', sToX(profile.planSpan[0]) + 1.0, plotY + padT + 1.0, {
      align: 'left',
      baseline: 'top',
      colorHex: '#4A5056',
    });
  }

  // Ground earth fill + terrain contour line
  if (profile.groundSamples.length >= 2) {
    const earthBotY = zToY(zMin);
    painter.setFill('#EFECE4', 1.0);
    painter.beginPath();
    painter.moveTo(sToX(profile.groundSamples[0].s), earthBotY);
    for (const gs of profile.groundSamples) {
      painter.lineTo(sToX(gs.s), zToY(gs.z));
    }
    painter.lineTo(sToX(profile.groundSamples[profile.groundSamples.length - 1].s), earthBotY);
    painter.closePath();
    painter.fill('nonzero');

    painter.setStroke('#2D3136', 0.45, 1.0);
    painter.setDash([]);
    painter.beginPath();
    painter.moveTo(sToX(profile.groundSamples[0].s), zToY(profile.groundSamples[0].z));
    for (let i = 1; i < profile.groundSamples.length; i++) {
      painter.lineTo(sToX(profile.groundSamples[i].s), zToY(profile.groundSamples[i].z));
    }
    painter.stroke();
  }

  // Draw illustrative cuts first when combined so red legal envelope outlines stay visible on top
  if (mode === 'illustrative' || mode === 'combined') {
    const surfaceCuts = profile.buildingCuts.filter(
      (c) => c.kind === 'road' || c.kind === 'sidewalk' || c.kind === 'park' || c.kind === 'water',
    );
    const volCuts = profile.buildingCuts.filter(
      (c) => c.kind !== 'road' && c.kind !== 'sidewalk' && c.kind !== 'park' && c.kind !== 'water',
    );
    for (const c of surfaceCuts) drawIllustrativeCut(painter, c, sToX, zToY);
    for (const c of volCuts) drawIllustrativeCut(painter, c, sToX, zToY);
  }

  if (mode === 'legal' || mode === 'combined') {
    for (const span of profile.legalSpans) {
      drawLegalSpan(painter, span, sToX, zToY, showDimensions, mode);
    }
  }

  painter.restore(); // end plot clip

  // 4. Sidebar: Keymap + Legend + Titleblock + Legal Footnote
  let curY = sideY;
  if (showKeymap) {
    const keymapH = Math.min(72.0, plotH * 0.34);
    drawKeymapBox(painter, [sideX, curY, sideW, keymapH], profile, options.project, profileId);
    curY += keymapH + gap;
  }

  const titleH = 68.0;
  const legH = Math.max(30.0, plotY + plotH - curY - titleH - gap);

  if (showLegend) {
    painter.setFill('#FFFFFF', 1.0);
    painter.setStroke('#1E2429', 0.25, 1.0);
    painter.setDash([]);
    painter.beginPath();
    painter.rect(sideX, curY, sideW, legH);
    painter.fill('nonzero');
    painter.stroke();

    painter.setFill('#F7F5EF', 1.0);
    painter.beginPath();
    painter.rect(sideX, curY, sideW, 5.2);
    painter.fill('nonzero');
    painter.setFont(6.5, { bold: true, family: 'Arimo' });
    painter.drawText('TECKENFÖRKLARING', sideX + 2.5, curY + 2.6, {
      align: 'left',
      baseline: 'middle',
      colorHex: '#1E2429',
    });

    const items: Array<{ fill: string; stroke: string; dash?: number[]; label: string }> = [
      { fill: '#EFECE4', stroke: '#2D3136', label: 'Befintlig / föreslagen marknivå' },
    ];
    if (mode === 'legal' || mode === 'combined') {
      items.push(
        {
          fill: '#F7E594',
          stroke: '#B91C1C',
          dash: mode === 'combined' ? [2.2, 1.0] : undefined,
          label: 'Maximal byggrätt (juridisk)',
        },
        { fill: '#D4CFC4', stroke: '#4A555E', dash: [1.8, 0.9], label: 'Korsmark (komplementbyggnad)' },
        { fill: '#FFFFFF', stroke: '#1E2429', dash: [1.0, 0.8], label: 'Prickmark (0 m byggrätt)' },
        { fill: '#7A8C99', stroke: '#4A555E', dash: [1.5, 0.9], label: 'Byggnadsverk under mark' },
      );
    }
    if (mode === 'illustrative' || mode === 'combined') {
      items.push(
        { fill: '#DDD9D0', stroke: '#6E7378', label: 'Befintlig byggnad (grundkarta)' },
        { fill: '#F3EDE2', stroke: '#1E2429', label: 'Illustrativ byggnadsvolym' },
        { fill: '#83A86B', stroke: '#455E37', label: 'Vegetations- & trädelement' },
      );
    }

    let ly = curY + 7.5;
    for (const item of items) {
      if (ly + 4.5 > curY + legH - 1.0) break;
      painter.setFill(item.fill, 0.85);
      painter.setStroke(item.stroke, 0.25, 1.0);
      painter.setDash(item.dash ?? []);
      painter.beginPath();
      painter.rect(sideX + 2.5, ly, 6.0, 3.2);
      painter.fill('nonzero');
      painter.stroke();
      painter.setDash([]);
      painter.setFont(6.0, { bold: false, family: 'Arimo' });
      painter.drawText(item.label, sideX + 10.2, ly + 1.6, {
        align: 'left',
        baseline: 'middle',
        colorHex: '#1E2429',
      });
      ly += 5.0;
    }
  }

  // Titleblock + Footnotes
  const tbY = plotY + plotH - titleH;
  painter.setFill('#F7F5EF', 1.0);
  painter.setStroke('#1E2429', 0.25, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.rect(sideX, tbY, sideW, titleH);
  painter.fill('nonzero');
  painter.stroke();

  const meta = options.project?.metadata;
  const planName = meta?.plannamn || 'Detaljplan';
  const kommun = meta?.kommunnamn || prof.authorityName || 'Kommun';
  const dnr = meta?.diarienummer ? `Dnr ${meta.diarienummer}` : 'Detaljplanehandling';
  const sbkLen = sbkScalebarLengthM(hScale);

  let ty = tbY + 3.0;
  painter.setFont(8.5, { bold: true, family: 'Arimo' });
  painter.drawText(planName, sideX + 3.0, ty, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });
  ty += 4.6;
  painter.setFont(6.8, { bold: false, family: 'Arimo' });
  painter.drawText(`${kommun} · ${dnr}`, sideX + 3.0, ty, {
    align: 'left',
    baseline: 'top',
    colorHex: '#4A5056',
  });
  ty += 4.2;
  painter.drawText(`Sektion ${profile.line.label} · ${scaleMeta}`, sideX + 3.0, ty, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });
  ty += 5.5;

  // Compact horizontal scalebar inside titleblock
  const barMm = Math.min(sideW - 14.0, Math.max(18.0, (sbkLen * 1000.0) / hScale));
  const effBarM = Math.round((barMm * hScale) / 1000.0);
  const segMm = barMm / 4.0;
  for (let i = 0; i < 4; i++) {
    painter.setFill(i % 2 === 0 ? '#1E2429' : '#FFFFFF', 1.0);
    painter.setStroke('#1E2429', 0.2, 1.0);
    painter.beginPath();
    painter.rect(sideX + 3.0 + i * segMm, ty, segMm, 1.8);
    painter.fill('nonzero');
    painter.stroke();
  }
  painter.setFont(5.6, { bold: false, family: 'Arimo' });
  painter.drawText('0', sideX + 3.0, ty + 2.5, { align: 'left', baseline: 'top', colorHex: '#4A5056' });
  painter.drawText(`${effBarM} m`, sideX + 3.0 + barMm, ty + 2.5, {
    align: 'right',
    baseline: 'top',
    colorHex: '#4A5056',
  });

  // Legal / Illustrative Footnotes at bottom of titleblock
  const footY = tbY + titleH - 13.0;
  painter.setStroke('#C8C3B8', 0.18, 1.0);
  painter.beginPath();
  painter.moveTo(sideX + 2.5, footY - 1.5);
  painter.lineTo(sideX + sideW - 2.5, footY - 1.5);
  painter.stroke();

  if (mode === 'illustrative') {
    painter.setFont(6.2, { bold: true, family: 'Arimo' });
    painter.drawText(ILLUSTRATIVE_DISCLAIMER, sideX + 3.0, footY, {
      align: 'left',
      baseline: 'top',
      colorHex: '#B91C1C',
    });
    painter.setFont(5.4, { bold: false, family: 'Arimo' });
    painter.drawText(
      'Visar ett möjligt arkitektoniskt utförande.',
      sideX + 3.0,
      footY + 4.0,
      { align: 'left', baseline: 'top', colorHex: '#4A5056' },
    );
  } else if (mode === 'legal') {
    painter.setFont(5.8, { bold: true, family: 'Arimo' });
    painter.drawText(LEGAL_SOURCE_TEXT, sideX + 3.0, footY, {
      align: 'left',
      baseline: 'top',
      colorHex: '#1E2429',
    });
    painter.setFont(5.4, { bold: false, family: 'Arimo' });
    painter.drawText(
      'Juridiskt bindande maximal byggrätt enligt plankartan.',
      sideX + 3.0,
      footY + 4.0,
      { align: 'left', baseline: 'top', colorHex: '#4A5056' },
    );
  } else {
    painter.setFont(5.8, { bold: true, family: 'Arimo' });
    painter.drawText(LEGAL_SOURCE_TEXT, sideX + 3.0, footY, {
      align: 'left',
      baseline: 'top',
      colorHex: '#1E2429',
    });
    painter.setFont(5.4, { bold: false, family: 'Arimo' });
    painter.drawText(
      `${ILLUSTRATIVE_DISCLAIMER} (gäller illustrativa volymer).`,
      sideX + 3.0,
      footY + 4.0,
      { align: 'left', baseline: 'top', colorHex: '#4A5056' },
    );
  }

  painter.restore();
}

export function renderSectionCanvas(
  canvas: HTMLCanvasElement,
  profile: SectionProfile,
  options: SectionRenderOptions = {},
): void {
  const pageFormat = options.pageFormat ?? 'A3';
  const orientation = options.orientation ?? 'landscape';
  const [pageW, pageH] = pageDimensionsMm({ pageFormat, orientation });
  const pxPerMm = options.pxPerMm ?? 3.2;
  canvas.width = Math.max(120, Math.round(pageW * pxPerMm));
  canvas.height = Math.max(90, Math.round(pageH * pxPerMm));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const backend = new CanvasBackend(ctx, pxPerMm);
  renderSectionSheetToPainter(backend, profile, options);
}

export function exportSectionSvg(
  profile: SectionProfile,
  options: SectionRenderOptions = {},
): string {
  const pageFormat = options.pageFormat ?? 'A3';
  const orientation = options.orientation ?? 'landscape';
  const [pageW, pageH] = pageDimensionsMm({ pageFormat, orientation });
  const backend = new SvgBackend(pageW, pageH);
  renderSectionSheetToPainter(backend, profile, options);
  return backend.toSvgString();
}

export function exportSectionPngBytes(
  profile: SectionProfile,
  options: SectionRenderOptions = {},
): Uint8Array {
  const canvas = document.createElement('canvas');
  renderSectionCanvas(canvas, profile, options);
  const dataUrl = canvas.toDataURL('image/png');
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export async function exportSectionPdfBytes(
  profile: SectionProfile,
  project?: PlanProject | null,
  options: SectionRenderOptions = {},
): Promise<Uint8Array> {
  const merged: SectionRenderOptions = project !== undefined ? { ...options, project } : options;
  const mode = merged.mode ?? profile.mode;
  const pageFormat = merged.pageFormat ?? 'A3';
  const orientation = merged.orientation ?? 'landscape';
  const [pageW, pageH] = pageDimensionsMm({ pageFormat, orientation });

  const doc = await PDFDocument.create({ updateMetadata: false });
  const now = new Date();
  const planName = merged.project?.metadata?.plannamn || 'Detaljplan';
  doc.setTitle(`${planName} — Sektion ${profile.line.label}`);
  doc.setProducer('Planverktyget (pdf-lib)');
  doc.setCreator('Planverktyget');
  doc.setSubject(
    mode === 'illustrative'
      ? `Sektion ${profile.line.label}, ${ILLUSTRATIVE_DISCLAIMER}`
      : `Sektion ${profile.line.label}. ${LEGAL_SOURCE_TEXT}`,
  );
  doc.setCreationDate(now);
  doc.setModificationDate(now);

  const page = doc.addPage([pageW * PT_PER_MM, pageH * PT_PER_MM]);
  const fonts = await embedArimoFontSet(doc, page);
  const backend = new PdfBackend(doc, page, fonts, pageH);

  renderSectionSheetToPainter(backend, profile, merged);
  backend.flush();
  return doc.save();
}
