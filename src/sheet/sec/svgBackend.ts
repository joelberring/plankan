import type { MapPainter, PainterFontOptions, PainterTextOptions } from '../../render/mapPainter';
import { PT_TO_MM } from './types';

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
export class SvgBackend implements MapPainter {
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
