/**
 * Unified 2D drawing abstraction shared by Canvas 2D screen rendering (F2)
 * and pdf-lib vector PDF rendering (F3). Coordinates are in paper millimeters
 * from top-left (x right, y down).
 */

export interface PainterFontOptions {
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly family?: string;
}

export interface PainterTextOptions {
  readonly align?: 'left' | 'center' | 'right';
  readonly baseline?: 'top' | 'middle' | 'bottom' | 'alphabetic';
  readonly colorHex?: string;
  readonly opacity?: number;
  readonly haloColorHex?: string;
  readonly haloWidthMm?: number;
  readonly letterSpacingPt?: number;
}

export interface MapPainter {
  save(): void;
  restore(): void;
  translate(xMm: number, yMm: number): void;
  scale(sx: number, sy: number): void;
  rotate(angleRad: number): void;
  beginPath(): void;
  moveTo(xMm: number, yMm: number): void;
  lineTo(xMm: number, yMm: number): void;
  closePath(): void;
  rect(xMm: number, yMm: number, wMm: number, hMm: number): void;
  arc(xMm: number, yMm: number, rMm: number, startRad: number, endRad: number): void;
  clip(fillRule?: 'nonzero' | 'evenodd'): void;
  fill(fillRule?: 'nonzero' | 'evenodd'): void;
  stroke(): void;
  setFill(colorHex: string, opacity?: number): void;
  setStroke(colorHex: string, widthMm: number, opacity?: number): void;
  setDash(dashMm: readonly number[], offsetMm?: number): void;
  setLineCap(cap: 'butt' | 'round' | 'square'): void;
  setLineJoin(join: 'miter' | 'round' | 'bevel'): void;
  setBlendMultiply(enabled: boolean): void;
  setFont(fontSizePt: number, opts?: PainterFontOptions): void;
  drawText(text: string, xMm: number, yMm: number, opts?: PainterTextOptions): void;
}
