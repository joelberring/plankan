/**
 * Adapted from O-Tid (`github.com/joelberring/otid @ c6f5ef58f8c4adc9ffede75917c770ccf2454b8a`, MIT):
 * `packages/print-pdf/src/pdf-canvas.ts`, `fonts.ts`, `paint.ts`, `write-pdf.ts`.
 *
 * Implements `MapPainter` directly over `pdf-lib` (`PDFDocument`, `PDFPage`) with
 * Arimo TTF subsetting via `@pdf-lib/fontkit` and `ExtGState` `/BM /Multiply` blending.
 */

import fontkit from '@pdf-lib/fontkit';
import {
  beginText,
  clip,
  clipEvenOdd,
  closePath,
  concatTransformationMatrix,
  endPath,
  endText,
  fill,
  LineCapStyle,
  LineJoinStyle,
  moveTo,
  lineTo,
  appendBezierCurve,
  PDFDocument,
  PDFFont,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  PDFPage,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setDashPattern,
  setFillingRgbColor,
  setFontAndSize,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingRgbColor,
  setTextMatrix,
  setTextRenderingMode,
  stroke,
  TextRenderingMode,
} from 'pdf-lib';
import type { MapPainter, PainterFontOptions, PainterTextOptions } from './mapPainter';
import {
  getArimoAscentDescent,
  getArimoFontBytes,
  measureTextMm,
  resolveArimoVariant,
  sanitizePrintableText,
  type ArimoVariant,
} from '../sheet/textLayout';

export const PT_PER_MM = 72.0 / 25.4;
export const PT_TO_MM = 25.4 / 72.0;

type Matrix = readonly [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function multiply(left: Matrix, right: Matrix): Matrix {
  const [a, b, c, d, e, f] = left;
  const [A, B, C, D, E, F] = right;
  return [
    a * A + c * B,
    b * A + d * B,
    a * C + c * D,
    b * C + d * D,
    a * E + c * F + e,
    b * E + d * F + f,
  ];
}

function applyMatrix(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function invertMatrix(m: Matrix): Matrix | undefined {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) return undefined;
  const [a, b, c, d, e, f] = m;
  return [
    d / det,
    -b / det,
    -c / det,
    a / det,
    (c * f - d * e) / det,
    (b * e - a * f) / det,
  ];
}

function similarityScale(m: Matrix): number | undefined {
  const sx = Math.hypot(m[0], m[1]);
  const sy = Math.hypot(m[2], m[3]);
  const dot = m[0] * m[2] + m[1] * m[3];
  if (sx === 0 || Math.abs(sx - sy) > 1e-6 * sx || Math.abs(dot) > 1e-6 * sx * sy) {
    return undefined;
  }
  return sx;
}

function parseHexRgb(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace(/^#/, '');
  if (cleaned.length !== 6) return [0, 0, 0];
  const r = Number.parseInt(cleaned.slice(0, 2), 16) / 255.0;
  const g = Number.parseInt(cleaned.slice(2, 4), 16) / 255.0;
  const b = Number.parseInt(cleaned.slice(4, 6), 16) / 255.0;
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return [0, 0, 0];
  return [r, g, b];
}

type PathSegment =
  | { readonly op: 'm' | 'l'; readonly x: number; readonly y: number }
  | {
      readonly op: 'c';
      readonly p: readonly [number, number, number, number, number, number];
    }
  | { readonly op: 'h' };

interface PainterState {
  ctm: Matrix;
  deviceCtm: Matrix;
  fillHex: string;
  fillOpacity: number;
  strokeHex: string;
  strokeWidthMm: number;
  strokeOpacity: number;
  dashMm: number[];
  dashOffsetMm: number;
  lineCap: 'butt' | 'round' | 'square';
  lineJoin: 'miter' | 'round' | 'bevel';
  multiply: boolean;
  fontSizePt: number;
  bold: boolean;
  italic: boolean;
  family: string;
  activeGsKey: string;
}

const PDF_CAP: Readonly<Record<'butt' | 'round' | 'square', LineCapStyle>> = {
  butt: LineCapStyle.Butt,
  round: LineCapStyle.Round,
  square: LineCapStyle.Projecting,
};

const PDF_JOIN: Readonly<Record<'miter' | 'round' | 'bevel', LineJoinStyle>> = {
  miter: LineJoinStyle.Miter,
  round: LineJoinStyle.Round,
  bevel: LineJoinStyle.Bevel,
};

export interface EmbeddedArimoFont {
  readonly font: PDFFont;
  readonly pageKey: PDFName;
  readonly ascent: number;
  readonly descent: number;
}

export interface EmbeddedArimoFontSet {
  readonly regular: EmbeddedArimoFont;
  readonly bold: EmbeddedArimoFont;
  readonly italic: EmbeddedArimoFont;
  readonly boldItalic: EmbeddedArimoFont;
}

export async function embedArimoFontSet(
  doc: PDFDocument,
  page: PDFPage,
): Promise<EmbeddedArimoFontSet> {
  doc.registerFontkit(fontkit);
  const bytes = getArimoFontBytes();

  const loadVariant = async (
    variant: ArimoVariant,
    tag: string,
  ): Promise<EmbeddedArimoFont> => {
    const font = await doc.embedFont(bytes[variant], {
      subset: true,
      customName: `${tag}+Arimo-${variant}`,
    });
    const pageKey = page.node.newFontDictionary(font.name, font.ref);
    const { ascent, descent } = getArimoAscentDescent(variant);
    return { font, pageKey, ascent, descent };
  };

  return {
    regular: await loadVariant('regular', 'PLNKAA'),
    bold: await loadVariant('bold', 'PLNKAB'),
    italic: await loadVariant('italic', 'PLNKAC'),
    boldItalic: await loadVariant('boldItalic', 'PLNKAD'),
  };
}

export class PdfBackend implements MapPainter {
  private readonly doc: PDFDocument;
  private readonly page: PDFPage;
  private readonly fonts: EmbeddedArimoFontSet;
  private readonly device: Matrix;
  private readonly extGStates = new Map<string, PDFName>();
  private state: PainterState;
  private readonly stack: PainterState[] = [];
  private path: PathSegment[] = [];
  private hasCurrent = false;
  private pendingOps: PDFOperator[] = [];

  constructor(
    doc: PDFDocument,
    page: PDFPage,
    fonts: EmbeddedArimoFontSet,
    pageHeightMm: number,
  ) {
    this.doc = doc;
    this.page = page;
    this.fonts = fonts;
    this.device = [PT_PER_MM, 0, 0, -PT_PER_MM, 0, pageHeightMm * PT_PER_MM];
    this.state = {
      ctm: IDENTITY,
      deviceCtm: multiply(this.device, IDENTITY),
      fillHex: '#000000',
      fillOpacity: 1.0,
      strokeHex: '#000000',
      strokeWidthMm: 0.25,
      strokeOpacity: 1.0,
      dashMm: [],
      dashOffsetMm: 0,
      lineCap: 'butt',
      lineJoin: 'miter',
      multiply: false,
      fontSizePt: 10,
      bold: false,
      italic: false,
      family: 'Arimo',
      activeGsKey: 'N|1.000|1.000',
    };
  }

  public flush(): void {
    if (this.pendingOps.length === 0) return;
    this.page.pushOperators(...this.pendingOps);
    this.pendingOps = [];
  }

  private pushOp(...ops: PDFOperator[]): void {
    for (const op of ops) {
      this.pendingOps.push(op);
    }
    if (this.pendingOps.length >= 2048) {
      this.flush();
    }
  }

  private ensureGraphicsState(ca: number, CA: number, multiplyMode: boolean): void {
    const caClamped = Math.max(0, Math.min(1, ca));
    const caStr = caClamped.toFixed(3);
    const strokeStr = Math.max(0, Math.min(1, CA)).toFixed(3);
    const key = `${multiplyMode ? 'M' : 'N'}|${caStr}|${strokeStr}`;
    if (this.state.activeGsKey === key) return;

    let gsName = this.extGStates.get(key);
    if (!gsName) {
      const gsDict = this.doc.context.obj({
        Type: 'ExtGState',
        ca: Number(caStr),
        CA: Number(strokeStr),
        BM: multiplyMode ? 'Multiply' : 'Normal',
      });
      gsName = this.page.node.newExtGState('GS', gsDict);
      this.extGStates.set(key, gsName);
    }
    this.pushOp(setGraphicsState(gsName));
    this.state.activeGsKey = key;
  }

  public save(): void {
    this.stack.push({
      ...this.state,
      dashMm: [...this.state.dashMm],
    });
    this.pushOp(pushGraphicsState());
  }

  public restore(): void {
    const prev = this.stack.pop();
    if (!prev) return;
    this.state = prev;
    this.pushOp(popGraphicsState());
  }

  public translate(xMm: number, yMm: number): void {
    this.state.ctm = multiply(this.state.ctm, [1, 0, 0, 1, xMm, yMm]);
    this.state.deviceCtm = multiply(this.device, this.state.ctm);
  }

  public scale(sx: number, sy: number): void {
    this.state.ctm = multiply(this.state.ctm, [sx, 0, 0, sy, 0, 0]);
    this.state.deviceCtm = multiply(this.device, this.state.ctm);
  }

  public rotate(angleRad: number): void {
    const c = Math.cos(angleRad);
    const s = Math.sin(angleRad);
    this.state.ctm = multiply(this.state.ctm, [c, s, -s, c, 0, 0]);
    this.state.deviceCtm = multiply(this.device, this.state.ctm);
  }

  public beginPath(): void {
    this.path = [];
    this.hasCurrent = false;
  }

  public moveTo(xMm: number, yMm: number): void {
    const [dx, dy] = applyMatrix(this.state.deviceCtm, xMm, yMm);
    this.path.push({ op: 'm', x: dx, y: dy });
    this.hasCurrent = true;
  }

  public lineTo(xMm: number, yMm: number): void {
    const [dx, dy] = applyMatrix(this.state.deviceCtm, xMm, yMm);
    this.path.push({ op: this.hasCurrent ? 'l' : 'm', x: dx, y: dy });
    this.hasCurrent = true;
  }

  public closePath(): void {
    if (this.path.length > 0) {
      this.path.push({ op: 'h' });
    }
  }

  public rect(xMm: number, yMm: number, wMm: number, hMm: number): void {
    const m = this.state.deviceCtm;
    const p0 = applyMatrix(m, xMm, yMm);
    const p1 = applyMatrix(m, xMm + wMm, yMm);
    const p2 = applyMatrix(m, xMm + wMm, yMm + hMm);
    const p3 = applyMatrix(m, xMm, yMm + hMm);
    this.path.push(
      { op: 'm', x: p0[0], y: p0[1] },
      { op: 'l', x: p1[0], y: p1[1] },
      { op: 'l', x: p2[0], y: p2[1] },
      { op: 'l', x: p3[0], y: p3[1] },
      { op: 'h' },
    );
    this.hasCurrent = true;
  }

  public arc(
    xMm: number,
    yMm: number,
    rMm: number,
    startRad: number,
    endRad: number,
  ): void {
    if (!(rMm >= 0)) return;
    let sweep = endRad - startRad;
    if (sweep < 0 || sweep > Math.PI * 2) {
      sweep =
        sweep >= Math.PI * 2
          ? Math.PI * 2
          : ((sweep % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    }
    const startX = xMm + rMm * Math.cos(startRad);
    const startY = yMm + rMm * Math.sin(startRad);
    if (this.hasCurrent) {
      this.lineTo(startX, startY);
    } else {
      this.moveTo(startX, startY);
    }

    const pieces = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
    const step = sweep / pieces;
    const k = (4.0 / 3.0) * Math.tan(step / 4.0);
    const m = this.state.deviceCtm;
    let angle = startRad;

    for (let i = 0; i < pieces; i++) {
      const next = angle + step;
      const c0 = Math.cos(angle);
      const s0 = Math.sin(angle);
      const c1 = Math.cos(next);
      const s1 = Math.sin(next);

      const cp1 = applyMatrix(m, xMm + rMm * (c0 - k * s0), yMm + rMm * (s0 + k * c0));
      const cp2 = applyMatrix(m, xMm + rMm * (c1 + k * s1), yMm + rMm * (s1 - k * c1));
      const ep = applyMatrix(m, xMm + rMm * c1, yMm + rMm * s1);
      this.path.push({
        op: 'c',
        p: [cp1[0], cp1[1], cp2[0], cp2[1], ep[0], ep[1]],
      });
      angle = next;
    }

    if (Math.abs(sweep) >= Math.PI * 2 - 1e-6) {
      this.path.push({ op: 'h' });
    }
    this.hasCurrent = true;
  }

  private emitCurrentPath(invTransform?: Matrix): boolean {
    if (this.path.length === 0) return false;
    for (const seg of this.path) {
      if (seg.op === 'h') {
        this.pushOp(closePath());
      } else if (seg.op === 'c') {
        if (!invTransform) {
          this.pushOp(
            appendBezierCurve(
              seg.p[0],
              seg.p[1],
              seg.p[2],
              seg.p[3],
              seg.p[4],
              seg.p[5],
            ),
          );
        } else {
          const p1 = applyMatrix(invTransform, seg.p[0], seg.p[1]);
          const p2 = applyMatrix(invTransform, seg.p[2], seg.p[3]);
          const p3 = applyMatrix(invTransform, seg.p[4], seg.p[5]);
          this.pushOp(appendBezierCurve(p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]));
        }
      } else {
        const [px, py] = invTransform
          ? applyMatrix(invTransform, seg.x, seg.y)
          : [seg.x, seg.y];
        this.pushOp(seg.op === 'm' ? moveTo(px, py) : lineTo(px, py));
      }
    }
    return true;
  }

  public clip(fillRule: 'nonzero' | 'evenodd' = 'nonzero'): void {
    if (this.path.length === 0) {
      this.pushOp(moveTo(0, 0), closePath(), clip(), endPath());
      return;
    }
    this.emitCurrentPath();
    this.pushOp(fillRule === 'evenodd' ? clipEvenOdd() : clip(), endPath());
  }

  public fill(fillRule: 'nonzero' | 'evenodd' = 'nonzero'): void {
    if (this.path.length === 0) return;
    this.ensureGraphicsState(this.state.fillOpacity, this.state.strokeOpacity, this.state.multiply);
    const [r, g, b] = parseHexRgb(this.state.fillHex);
    this.pushOp(setFillingRgbColor(r, g, b));
    this.emitCurrentPath();
    this.pushOp(
      fillRule === 'evenodd'
        ? PDFOperator.of(PDFOperatorNames.FillEvenOdd)
        : fill(),
    );
  }

  public stroke(): void {
    if (this.path.length === 0) return;
    this.ensureGraphicsState(this.state.fillOpacity, this.state.strokeOpacity, this.state.multiply);
    const [r, g, b] = parseHexRgb(this.state.strokeHex);
    const factor = similarityScale(this.state.deviceCtm);

    if (factor !== undefined) {
      this.pushOp(
        setStrokingRgbColor(r, g, b),
        setLineWidth(Math.max(0.01, this.state.strokeWidthMm) * factor),
        setLineCap(PDF_CAP[this.state.lineCap]),
        setLineJoin(PDF_JOIN[this.state.lineJoin]),
        setDashPattern(
          this.state.dashMm.map((d) => d * factor),
          this.state.dashOffsetMm * factor,
        ),
      );
      this.emitCurrentPath();
      this.pushOp(stroke());
    } else {
      const inv = invertMatrix(this.state.deviceCtm);
      if (!inv) return;
      this.pushOp(
        pushGraphicsState(),
        concatTransformationMatrix(...this.state.deviceCtm),
        setStrokingRgbColor(r, g, b),
        setLineWidth(Math.max(0.01, this.state.strokeWidthMm)),
        setLineCap(PDF_CAP[this.state.lineCap]),
        setLineJoin(PDF_JOIN[this.state.lineJoin]),
        setDashPattern([...this.state.dashMm], this.state.dashOffsetMm),
      );
      this.emitCurrentPath(inv);
      this.pushOp(stroke(), popGraphicsState());
    }
  }

  public setFill(colorHex: string, opacity = 1.0): void {
    this.state.fillHex = colorHex;
    this.state.fillOpacity = Math.max(0, Math.min(1, opacity));
  }

  public setStroke(colorHex: string, widthMm: number, opacity = 1.0): void {
    this.state.strokeHex = colorHex;
    this.state.strokeWidthMm = Math.max(0.01, widthMm);
    this.state.strokeOpacity = Math.max(0, Math.min(1, opacity));
  }

  public setDash(dashMm: readonly number[], offsetMm = 0): void {
    this.state.dashMm = dashMm.filter((v) => Number.isFinite(v) && v >= 0);
    this.state.dashOffsetMm = Number.isFinite(offsetMm) ? offsetMm : 0;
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

  private emitTextSegment(
    str: string,
    xMm: number,
    yMm: number,
    variant: ArimoVariant,
    opts?: PainterTextOptions,
  ): void {
    const emb = this.fonts[variant];
    const clean = sanitizePrintableText(str, variant);
    if (!clean) return;

    const fontSizeMm = this.state.fontSizePt * PT_TO_MM;
    const widthMm = measureTextMm(clean, { bold: this.state.bold, italic: this.state.italic }, this.state.fontSizePt);
    const align = opts?.align ?? 'left';
    const baseline = opts?.baseline ?? 'alphabetic';

    const dx =
      align === 'center' ? -widthMm * 0.5 : align === 'right' ? -widthMm : 0;
    const dy =
      baseline === 'middle'
        ? (emb.ascent + emb.descent) * 0.5 * fontSizeMm
        : baseline === 'top'
          ? emb.ascent * fontSizeMm
          : baseline === 'bottom'
            ? emb.descent * fontSizeMm
            : 0;

    const matrix = multiply(this.state.deviceCtm, [
      fontSizeMm,
      0,
      0,
      -fontSizeMm,
      xMm + dx,
      yMm + dy,
    ]);

    const colorHex = opts?.colorHex ?? '#000000';
    const opacity = opts?.opacity ?? 1.0;
    const encoded = emb.font.encodeText(clean);

    // Optional halo outline pass
    if (opts?.haloColorHex && (opts.haloWidthMm ?? 0) > 0) {
      const [hr, hg, hb] = parseHexRgb(opts.haloColorHex);
      const factor =
        similarityScale(this.state.deviceCtm) ??
        Math.hypot(this.state.deviceCtm[0], this.state.deviceCtm[1]);
      const haloStrokePt = (opts.haloWidthMm ?? 0.6) * 2.0 * factor;
      this.pushOp(
        pushGraphicsState(),
        setStrokingRgbColor(hr, hg, hb),
        setLineWidth(haloStrokePt),
        setLineCap(LineCapStyle.Round),
        setLineJoin(LineJoinStyle.Round),
        beginText(),
        setTextRenderingMode(TextRenderingMode.Outline),
        setFontAndSize(emb.pageKey, 1),
        setTextMatrix(...matrix),
        PDFOperator.of(PDFOperatorNames.ShowText, [encoded]),
        setTextRenderingMode(TextRenderingMode.Fill),
        endText(),
        popGraphicsState(),
      );
    }

    const [fr, fg, fb] = parseHexRgb(colorHex);
    this.ensureGraphicsState(opacity, opacity, this.state.multiply);
    this.pushOp(
      setFillingRgbColor(fr, fg, fb),
      beginText(),
      setFontAndSize(emb.pageKey, 1),
      setTextMatrix(...matrix),
      PDFOperator.of(PDFOperatorNames.ShowText, [encoded]),
      endText(),
    );
  }

  public drawText(
    text: string,
    xMm: number,
    yMm: number,
    opts?: PainterTextOptions,
  ): void {
    if (!text) return;
    const variant = resolveArimoVariant({
      bold: this.state.bold,
      italic: this.state.italic,
    });
    const spacingMm = (opts?.letterSpacingPt ?? 0) * PT_TO_MM;

    if (spacingMm <= 0.001 || Array.from(text).length <= 1) {
      this.emitTextSegment(text, xMm, yMm, variant, opts);
      return;
    }

    const chars = Array.from(text);
    const widths = chars.map((ch) =>
      measureTextMm(
        ch,
        { bold: this.state.bold, italic: this.state.italic },
        this.state.fontSizePt,
      ),
    );
    const totalWidth =
      widths.reduce((acc, w) => acc + w, 0) + spacingMm * (chars.length - 1);
    const align = opts?.align ?? 'left';
    let cursorX = xMm;
    if (align === 'center') cursorX = xMm - totalWidth * 0.5;
    else if (align === 'right') cursorX = xMm - totalWidth;

    const charOpts: PainterTextOptions = {
      ...opts,
      align: 'left',
      letterSpacingPt: 0,
    };
    for (let i = 0; i < chars.length; i++) {
      this.emitTextSegment(chars[i], cursorX, yMm, variant, charOpts);
      cursorX += widths[i] + spacingMm;
    }
  }
}

export function createPdfColorRgb(hex: string) {
  const [r, g, b] = parseHexRgb(hex);
  return rgb(r, g, b);
}
