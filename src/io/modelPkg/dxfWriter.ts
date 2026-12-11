/**
 * Minimal R2000 (AC1015) DXF writer in millimeters ($INSUNITS = 4)
 * and shared SVG/geometry formatting helpers for Physical Model exports.
 */

import type { Coord2D, LineString2D, Polygon2D, Ring2D } from '../../engine/types';

export interface DxfLayerSpec {
  readonly name: string;
  readonly aciColor: number;
  readonly linetype: 'CONTINUOUS' | 'DASHED';
}

function sanitizeDxfText(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').trim();
}

export function fmtNum(val: number, decimals = 4): string {
  if (!Number.isFinite(val)) return '0';
  const factor = Math.pow(10, decimals);
  const rounded = Math.round(val * factor) / factor;
  const norm = Object.is(rounded, -0) ? 0 : rounded;
  if (Number.isInteger(norm)) return String(norm);
  return norm.toFixed(decimals).replace(/\.?0+$/, '');
}

export function xmlEscape(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function formatSheetNumber(n: number): string {
  return String(n).padStart(2, '0');
}

export class MmDxfWriter {
  private readonly lines: string[] = [];
  private nextHandle = 1;
  private minX = Infinity;
  private minY = Infinity;
  private maxX = -Infinity;
  private maxY = -Infinity;

  public allocHandle(): string {
    const h = this.nextHandle.toString(16).toUpperCase();
    this.nextHandle += 1;
    return h;
  }

  public peekNextHandle(): string {
    return this.nextHandle.toString(16).toUpperCase();
  }

  public pair(code: number, value: string | number): void {
    this.lines.push(String(code));
    if (typeof value === 'number') {
      this.lines.push(Number.isInteger(value) ? String(value) : fmtNum(value));
    } else {
      this.lines.push(sanitizeDxfText(value));
    }
  }

  public num(code: number, value: number): void {
    this.lines.push(String(code));
    this.lines.push(fmtNum(value));
  }

  public track(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < this.minX) this.minX = x;
    if (x > this.maxX) this.maxX = x;
    if (y < this.minY) this.minY = y;
    if (y > this.maxY) this.maxY = y;
  }

  public bounds(): { minX: number; minY: number; maxX: number; maxY: number } {
    if (!Number.isFinite(this.minX)) {
      return { minX: 0, minY: 0, maxX: 100, maxY: 100 };
    }
    return { minX: this.minX, minY: this.minY, maxX: this.maxX, maxY: this.maxY };
  }

  public toLines(): string[] {
    return this.lines;
  }
}

export function stripClosingRing2D(ring: Ring2D): Coord2D[] {
  const out: Coord2D[] = [];
  for (const pt of ring) {
    if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
    const prev = out[out.length - 1];
    if (!prev || Math.abs(prev[0] - pt[0]) > 1e-6 || Math.abs(prev[1] - pt[1]) > 1e-6) {
      out.push([pt[0], pt[1]]);
    }
  }
  if (out.length > 1) {
    const f = out[0];
    const l = out[out.length - 1];
    if (Math.abs(f[0] - l[0]) <= 1e-6 && Math.abs(f[1] - l[1]) <= 1e-6) {
      out.pop();
    }
  }
  return out;
}

export function emitLwPolyline(
  w: MmDxfWriter,
  layer: string,
  pts: readonly Coord2D[],
  closed: boolean,
  aciColor: number,
  offsetX = 0,
  offsetY = 0,
): void {
  if (pts.length < 2) return;
  w.pair(0, 'LWPOLYLINE');
  w.pair(5, w.allocHandle());
  w.pair(100, 'AcDbEntity');
  w.pair(8, layer);
  w.pair(62, aciColor);
  w.pair(100, 'AcDbPolyline');
  w.pair(90, pts.length);
  w.pair(70, closed ? 1 : 0);
  for (const [x, y] of pts) {
    const px = x + offsetX;
    const py = y + offsetY;
    w.track(px, py);
    w.num(10, px);
    w.num(20, py);
  }
}

export function emitPolygonMm(
  w: MmDxfWriter,
  layer: string,
  poly: Polygon2D,
  aciColor: number,
  offsetX = 0,
  offsetY = 0,
): void {
  for (const ring of poly) {
    const open = stripClosingRing2D(ring);
    if (open.length >= 3) {
      emitLwPolyline(w, layer, open, true, aciColor, offsetX, offsetY);
    }
  }
}

export function emitTextMm(
  w: MmDxfWriter,
  layer: string,
  text: string,
  x: number,
  y: number,
  heightMm: number,
  aciColor: number,
): void {
  const clean = sanitizeDxfText(text);
  if (!clean || !Number.isFinite(x) || !Number.isFinite(y)) return;
  w.track(x, y);
  w.pair(0, 'TEXT');
  w.pair(5, w.allocHandle());
  w.pair(100, 'AcDbEntity');
  w.pair(8, layer);
  w.pair(62, aciColor);
  w.pair(100, 'AcDbText');
  w.num(10, x);
  w.num(20, y);
  w.num(30, 0);
  w.num(40, heightMm);
  w.pair(1, clean);
  w.num(50, 0);
  w.pair(72, 0);
  w.pair(100, 'AcDbText');
}

export function assembleMmDxf(
  entityWriter: MmDxfWriter,
  layers: readonly DxfLayerSpec[],
  comments: readonly string[],
): string {
  const bounds = entityWriter.bounds();
  const t = new MmDxfWriter();
  const cx = 0.5 * (bounds.minX + bounds.maxX);
  const cy = 0.5 * (bounds.minY + bounds.maxY);
  const viewH = Math.max(20, bounds.maxY - bounds.minY);
  const viewW = Math.max(20, bounds.maxX - bounds.minX);

  t.pair(0, 'SECTION');
  t.pair(2, 'TABLES');

  // VPORT
  t.pair(0, 'TABLE');
  t.pair(2, 'VPORT');
  t.pair(5, entityWriter.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, 1);
  t.pair(0, 'VPORT');
  t.pair(5, entityWriter.allocHandle());
  t.pair(100, 'AcDbSymbolTableRecord');
  t.pair(100, 'AcDbViewportTableRecord');
  t.pair(2, '*ACTIVE');
  t.pair(70, 0);
  t.num(10, 0);
  t.num(20, 0);
  t.num(11, 1);
  t.num(21, 1);
  t.num(12, cx);
  t.num(22, cy);
  t.num(40, viewH);
  t.num(41, viewW / viewH);
  t.pair(0, 'ENDTAB');

  // LTYPE
  const ltypes: ReadonlyArray<readonly [string, string, readonly number[]]> = [
    ['CONTINUOUS', 'Solid line', []],
    ['DASHED', 'Dashed __ __ __ __', [4.0, -2.0]],
  ];
  t.pair(0, 'TABLE');
  t.pair(2, 'LTYPE');
  t.pair(5, entityWriter.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, ltypes.length);
  for (const [ltName, desc, pat] of ltypes) {
    t.pair(0, 'LTYPE');
    t.pair(5, entityWriter.allocHandle());
    t.pair(100, 'AcDbSymbolTableRecord');
    t.pair(100, 'AcDbLinetypeTableRecord');
    t.pair(2, ltName);
    t.pair(70, 0);
    t.pair(3, desc);
    t.pair(72, 65);
    t.pair(73, pat.length);
    const totalLen = pat.reduce((s, v) => s + Math.abs(v), 0);
    t.num(40, totalLen);
    for (const seg of pat) {
      t.pair(49, seg);
      t.pair(74, 0);
    }
  }
  t.pair(0, 'ENDTAB');

  // LAYER
  const allLayers: DxfLayerSpec[] = [
    { name: '0', aciColor: 7, linetype: 'CONTINUOUS' },
    ...layers,
  ];
  t.pair(0, 'TABLE');
  t.pair(2, 'LAYER');
  t.pair(5, entityWriter.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, allLayers.length);
  for (const lyr of allLayers) {
    t.pair(0, 'LAYER');
    t.pair(5, entityWriter.allocHandle());
    t.pair(100, 'AcDbSymbolTableRecord');
    t.pair(100, 'AcDbLayerTableRecord');
    t.pair(2, lyr.name);
    t.pair(70, 0);
    t.pair(62, lyr.aciColor);
    t.pair(6, lyr.linetype);
  }
  t.pair(0, 'ENDTAB');

  // STYLE
  t.pair(0, 'TABLE');
  t.pair(2, 'STYLE');
  t.pair(5, entityWriter.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, 1);
  t.pair(0, 'STYLE');
  t.pair(5, entityWriter.allocHandle());
  t.pair(100, 'AcDbSymbolTableRecord');
  t.pair(100, 'AcDbTextStyleTableRecord');
  t.pair(2, 'STANDARD');
  t.pair(70, 0);
  t.num(40, 0);
  t.num(41, 1);
  t.num(50, 0);
  t.pair(71, 0);
  t.num(42, 3.0);
  t.pair(3, 'txt');
  t.pair(4, '');
  t.pair(0, 'ENDTAB');

  // APPID
  t.pair(0, 'TABLE');
  t.pair(2, 'APPID');
  t.pair(5, entityWriter.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, 1);
  t.pair(0, 'APPID');
  t.pair(5, entityWriter.allocHandle());
  t.pair(100, 'AcDbSymbolTableRecord');
  t.pair(100, 'AcDbRegAppTableRecord');
  t.pair(2, 'ACAD');
  t.pair(70, 0);
  t.pair(0, 'ENDTAB');

  // BLOCK_RECORD
  t.pair(0, 'TABLE');
  t.pair(2, 'BLOCK_RECORD');
  t.pair(5, entityWriter.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, 2);
  for (const brName of ['*Model_Space', '*Paper_Space']) {
    t.pair(0, 'BLOCK_RECORD');
    t.pair(5, entityWriter.allocHandle());
    t.pair(100, 'AcDbSymbolTableRecord');
    t.pair(100, 'AcDbBlockTableRecord');
    t.pair(2, brName);
  }
  t.pair(0, 'ENDTAB');
  t.pair(0, 'ENDSEC');

  // BLOCKS
  const b = new MmDxfWriter();
  b.pair(0, 'SECTION');
  b.pair(2, 'BLOCKS');
  for (const blkName of ['*Model_Space', '*Paper_Space']) {
    b.pair(0, 'BLOCK');
    b.pair(5, entityWriter.allocHandle());
    b.pair(100, 'AcDbEntity');
    b.pair(8, '0');
    b.pair(100, 'AcDbBlockBegin');
    b.pair(2, blkName);
    b.pair(70, 0);
    b.num(10, 0);
    b.num(20, 0);
    b.num(30, 0);
    b.pair(3, blkName);
    b.pair(1, '');
    b.pair(0, 'ENDBLK');
    b.pair(5, entityWriter.allocHandle());
    b.pair(100, 'AcDbEntity');
    b.pair(8, '0');
    b.pair(100, 'AcDbBlockEnd');
  }
  b.pair(0, 'ENDSEC');

  // HEADER
  const handSeed = entityWriter.peekNextHandle();
  const h = new MmDxfWriter();
  for (const c of comments) {
    h.pair(999, c);
  }
  h.pair(0, 'SECTION');
  h.pair(2, 'HEADER');
  h.pair(9, '$ACADVER');
  h.pair(1, 'AC1015');
  h.pair(9, '$DWGCODEPAGE');
  h.pair(3, 'ANSI_1252');
  h.pair(9, '$INSUNITS');
  h.pair(70, 4);
  h.pair(9, '$MEASUREMENT');
  h.pair(70, 1);
  h.pair(9, '$HANDSEED');
  h.pair(5, handSeed);
  h.pair(9, '$EXTMIN');
  h.num(10, bounds.minX);
  h.num(20, bounds.minY);
  h.num(30, 0);
  h.pair(9, '$EXTMAX');
  h.num(10, bounds.maxX);
  h.num(20, bounds.maxY);
  h.num(30, 0);
  h.pair(9, '$LIMMIN');
  h.num(10, bounds.minX);
  h.num(20, bounds.minY);
  h.pair(9, '$LIMMAX');
  h.num(10, bounds.maxX);
  h.num(20, bounds.maxY);
  h.pair(0, 'ENDSEC');

  const lines = [
    ...h.toLines(),
    ...t.toLines(),
    ...b.toLines(),
    ...entityWriter.toLines(),
    '0',
    'EOF',
  ];
  return `${lines.join('\n')}\n`;
}

export function polygonToSvgPathD(
  poly: Polygon2D,
  offsetX: number,
  topY: number,
  frameHeightMm: number,
): string {
  const parts: string[] = [];
  for (const ring of poly) {
    const open = stripClosingRing2D(ring);
    if (open.length < 3) continue;
    for (let i = 0; i < open.length; i++) {
      const x = offsetX + open[i][0];
      const y = topY + (frameHeightMm - open[i][1]);
      parts.push(`${i === 0 ? 'M' : 'L'} ${fmtNum(x)} ${fmtNum(y)}`);
    }
    parts.push('Z');
  }
  return parts.join(' ');
}

export function polylineToSvgPathD(
  line: LineString2D,
  offsetX: number,
  topY: number,
  frameHeightMm: number,
): string {
  if (line.length < 2) return '';
  const parts: string[] = [];
  for (let i = 0; i < line.length; i++) {
    const x = offsetX + line[i][0];
    const y = topY + (frameHeightMm - line[i][1]);
    parts.push(`${i === 0 ? 'M' : 'L'} ${fmtNum(x)} ${fmtNum(y)}`);
  }
  return parts.join(' ');
}
