import type { MapPainter, PainterFontOptions, PainterTextOptions } from './mapPainter';
import { renderMapToPainter, type MapRenderInput, type MapViewport } from './mapView';

const PT_TO_MM = 25.4 / 72.0;

function hexToRgbaCss(hexColor: string, opacity: number): string {
  const cleaned = hexColor.trim().replace(/^#/, '');
  if (cleaned.length !== 6) return hexColor;
  const r = Number.parseInt(cleaned.slice(0, 2), 16);
  const g = Number.parseInt(cleaned.slice(2, 4), 16);
  const b = Number.parseInt(cleaned.slice(4, 6), 16);
  const a = Math.max(0, Math.min(1, opacity));
  return a >= 0.999 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a.toFixed(4)})`;
}

export class CanvasBackend implements MapPainter {
  private readonly ctx: CanvasRenderingContext2D;
  private currentFontSizeMm = 10 * PT_TO_MM;
  private currentBold = false;
  private currentItalic = false;
  private currentFamily = 'Arimo';

  constructor(ctx: CanvasRenderingContext2D, pxPerMm = 96.0 / 25.4) {
    this.ctx = ctx;
    this.ctx.setTransform(pxPerMm, 0, 0, pxPerMm, 0, 0);
    this.applyCanvasFont();
  }

  private applyCanvasFont(): void {
    const style = this.currentItalic ? 'italic' : 'normal';
    const weight = this.currentBold ? 'bold' : 'normal';
    const fam = this.currentFamily === 'Arial' ? 'Arimo' : this.currentFamily;
    this.ctx.font = `${style} ${weight} ${this.currentFontSizeMm.toFixed(4)}px '${fam}', sans-serif`;
  }

  public save(): void {
    this.ctx.save();
  }

  public restore(): void {
    this.ctx.restore();
  }

  public translate(xMm: number, yMm: number): void {
    this.ctx.translate(xMm, yMm);
  }

  public scale(sx: number, sy: number): void {
    this.ctx.scale(sx, sy);
  }

  public rotate(angleRad: number): void {
    this.ctx.rotate(angleRad);
  }

  public beginPath(): void {
    this.ctx.beginPath();
  }

  public moveTo(xMm: number, yMm: number): void {
    this.ctx.moveTo(xMm, yMm);
  }

  public lineTo(xMm: number, yMm: number): void {
    this.ctx.lineTo(xMm, yMm);
  }

  public closePath(): void {
    this.ctx.closePath();
  }

  public rect(xMm: number, yMm: number, wMm: number, hMm: number): void {
    this.ctx.rect(xMm, yMm, wMm, hMm);
  }

  public arc(xMm: number, yMm: number, rMm: number, startRad: number, endRad: number): void {
    this.ctx.arc(xMm, yMm, rMm, startRad, endRad);
  }

  public clip(fillRule: 'nonzero' | 'evenodd' = 'nonzero'): void {
    this.ctx.clip(fillRule);
  }

  public fill(fillRule: 'nonzero' | 'evenodd' = 'nonzero'): void {
    this.ctx.fill(fillRule);
  }

  public stroke(): void {
    this.ctx.stroke();
  }

  public setFill(colorHex: string, opacity = 1.0): void {
    this.ctx.fillStyle = hexToRgbaCss(colorHex, opacity);
  }

  public setStroke(colorHex: string, widthMm: number, opacity = 1.0): void {
    this.ctx.strokeStyle = hexToRgbaCss(colorHex, opacity);
    this.ctx.lineWidth = Math.max(0.01, widthMm);
  }

  public setDash(dashMm: readonly number[], offsetMm = 0): void {
    this.ctx.setLineDash([...dashMm]);
    this.ctx.lineDashOffset = offsetMm;
  }

  public setLineCap(cap: 'butt' | 'round' | 'square'): void {
    this.ctx.lineCap = cap;
  }

  public setLineJoin(join: 'miter' | 'round' | 'bevel'): void {
    this.ctx.lineJoin = join;
  }

  public setBlendMultiply(enabled: boolean): void {
    this.ctx.globalCompositeOperation = enabled ? 'multiply' : 'source-over';
  }

  public setFont(fontSizePt: number, opts?: PainterFontOptions): void {
    this.currentFontSizeMm = fontSizePt * PT_TO_MM;
    this.currentBold = Boolean(opts?.bold);
    this.currentItalic = Boolean(opts?.italic);
    this.currentFamily = opts?.family ?? 'Arimo';
    this.applyCanvasFont();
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
    const spacingMm = (opts?.letterSpacingPt ?? 0) * PT_TO_MM;

    this.ctx.save();
    this.ctx.textBaseline = baseline;
    this.ctx.fillStyle = hexToRgbaCss(colorHex, opacity);

    const drawSingle = (str: string, tx: number, ty: number): void => {
      if (opts?.haloColorHex && (opts.haloWidthMm ?? 0) > 0) {
        this.ctx.save();
        this.ctx.lineJoin = 'round';
        this.ctx.lineCap = 'round';
        this.ctx.strokeStyle = hexToRgbaCss(opts.haloColorHex, opacity);
        this.ctx.lineWidth = (opts.haloWidthMm ?? 0.6) * 2.0;
        this.ctx.strokeText(str, tx, ty);
        this.ctx.restore();
      }
      this.ctx.fillText(str, tx, ty);
    };

    if (spacingMm <= 0.001 || text.length <= 1) {
      this.ctx.textAlign = align;
      drawSingle(text, xMm, yMm);
    } else {
      const chars = Array.from(text);
      const widths = chars.map((ch) => this.ctx.measureText(ch).width);
      const totalWidth =
        widths.reduce((acc, w) => acc + w, 0) + spacingMm * (chars.length - 1);
      let cursorX = xMm;
      if (align === 'center') cursorX = xMm - totalWidth * 0.5;
      else if (align === 'right') cursorX = xMm - totalWidth;

      this.ctx.textAlign = 'left';
      for (let i = 0; i < chars.length; i++) {
        drawSingle(chars[i], cursorX, yMm);
        cursorX += widths[i] + spacingMm;
      }
    }

    this.ctx.restore();
  }
}

export function renderMapToCanvas(
  canvas: HTMLCanvasElement,
  data: MapRenderInput,
  vp: MapViewport,
  pxPerMm = 96.0 / 25.4,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const backend = new CanvasBackend(ctx, pxPerMm);
  renderMapToPainter(backend, data, vp);
}
