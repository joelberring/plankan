import type { Coord2D } from '../../engine/types';
import type { LayerDef, Pt3 } from './constants';

export function sanitizeDxfText(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').trim();
}

export function formatNum(val: number, decimals: number): string {
  if (!Number.isFinite(val)) return '0';
  const factor = Math.pow(10, decimals);
  const rounded = Math.round(val * factor) / factor;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  if (Number.isInteger(normalized)) {
    return String(normalized);
  }
  return normalized.toFixed(decimals).replace(/\.?0+$/, '');
}

export class DxfWriter {
  private readonly lines: string[] = [];
  private nextHandle = 1;
  private minX = Infinity;
  private minY = Infinity;
  private minZ = Infinity;
  private maxX = -Infinity;
  private maxY = -Infinity;
  private maxZ = -Infinity;

  constructor(private readonly decimals: number) {}

  public allocHandle(): string {
    const hex = this.nextHandle.toString(16).toUpperCase();
    this.nextHandle += 1;
    return hex;
  }

  public peekNextHandle(): string {
    return this.nextHandle.toString(16).toUpperCase();
  }

  public pair(code: number, value: string | number): void {
    this.lines.push(String(code));
    if (typeof value === 'number') {
      this.lines.push(Number.isInteger(value) ? String(value) : formatNum(value, this.decimals));
    } else {
      this.lines.push(sanitizeDxfText(value));
    }
  }

  public num(code: number, value: number): void {
    this.lines.push(String(code));
    this.lines.push(formatNum(value, this.decimals));
  }

  public trackPoint(x: number, y: number, z = 0): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < this.minX) this.minX = x;
    if (x > this.maxX) this.maxX = x;
    if (y < this.minY) this.minY = y;
    if (y > this.maxY) this.maxY = y;
    if (Number.isFinite(z)) {
      if (z < this.minZ) this.minZ = z;
      if (z > this.maxZ) this.maxZ = z;
    }
  }

  public getBounds(): {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
  } {
    if (!Number.isFinite(this.minX)) {
      return { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
    }
    return {
      minX: this.minX,
      minY: this.minY,
      minZ: Number.isFinite(this.minZ) ? this.minZ : 0,
      maxX: this.maxX,
      maxY: this.maxY,
      maxZ: Number.isFinite(this.maxZ) ? this.maxZ : 0,
    };
  }

  public toLines(): string[] {
    return this.lines;
  }
}

export function emitLwPolyline(
  w: DxfWriter,
  layerName: string,
  points: readonly Coord2D[],
  closed: boolean,
  aciColor?: number,
): void {
  if (points.length < 2) return;
  w.pair(0, 'LWPOLYLINE');
  w.pair(5, w.allocHandle());
  w.pair(100, 'AcDbEntity');
  w.pair(8, layerName);
  if (aciColor !== undefined) {
    w.pair(62, aciColor);
  }
  w.pair(100, 'AcDbPolyline');
  w.pair(90, points.length);
  w.pair(70, closed ? 1 : 0);
  for (const [x, y] of points) {
    w.trackPoint(x, y, 0);
    w.num(10, x);
    w.num(20, y);
  }
}

export function emitPoint(
  w: DxfWriter,
  layerName: string,
  x: number,
  y: number,
  z = 0,
  aciColor?: number,
): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  w.trackPoint(x, y, z);
  w.pair(0, 'POINT');
  w.pair(5, w.allocHandle());
  w.pair(100, 'AcDbEntity');
  w.pair(8, layerName);
  if (aciColor !== undefined) {
    w.pair(62, aciColor);
  }
  w.pair(100, 'AcDbPoint');
  w.num(10, x);
  w.num(20, y);
  w.num(30, z);
}

export function emitText(
  w: DxfWriter,
  layerName: string,
  text: string,
  x: number,
  y: number,
  heightM: number,
  rotationDeg = 0,
  aciColor?: number,
): void {
  const clean = sanitizeDxfText(text);
  if (!clean || !Number.isFinite(x) || !Number.isFinite(y)) return;
  w.trackPoint(x, y, 0);
  w.pair(0, 'TEXT');
  w.pair(5, w.allocHandle());
  w.pair(100, 'AcDbEntity');
  w.pair(8, layerName);
  if (aciColor !== undefined) {
    w.pair(62, aciColor);
  }
  w.pair(100, 'AcDbText');
  w.num(10, x);
  w.num(20, y);
  w.num(30, 0);
  w.num(40, heightM);
  w.pair(1, clean);
  w.num(50, rotationDeg);
  w.pair(72, 1);
  w.num(11, x);
  w.num(21, y);
  w.num(31, 0);
  w.pair(100, 'AcDbText');
  w.pair(73, 2);
}

export function emit3dFace(
  w: DxfWriter,
  layerName: string,
  p0: Pt3,
  p1: Pt3,
  p2: Pt3,
  p3: Pt3,
  aciColor?: number,
): void {
  w.trackPoint(p0[0], p0[1], p0[2]);
  w.trackPoint(p1[0], p1[1], p1[2]);
  w.trackPoint(p2[0], p2[1], p2[2]);
  w.trackPoint(p3[0], p3[1], p3[2]);

  w.pair(0, '3DFACE');
  w.pair(5, w.allocHandle());
  w.pair(100, 'AcDbEntity');
  w.pair(8, layerName);
  if (aciColor !== undefined) {
    w.pair(62, aciColor);
  }
  w.pair(100, 'AcDbFace');
  w.num(10, p0[0]);
  w.num(20, p0[1]);
  w.num(30, p0[2]);
  w.num(11, p1[0]);
  w.num(21, p1[1]);
  w.num(31, p1[2]);
  w.num(12, p2[0]);
  w.num(22, p2[1]);
  w.num(32, p2[2]);
  w.num(13, p3[0]);
  w.num(23, p3[1]);
  w.num(33, p3[2]);
  w.pair(70, 0);
}

export function emit3dPolyline(
  w: DxfWriter,
  layerName: string,
  points: readonly Pt3[],
  closed = true,
  aciColor?: number,
): void {
  if (points.length < 2) return;
  const polyZ = points[0][2];
  w.pair(0, 'POLYLINE');
  w.pair(5, w.allocHandle());
  w.pair(100, 'AcDbEntity');
  w.pair(8, layerName);
  if (aciColor !== undefined) {
    w.pair(62, aciColor);
  }
  w.pair(100, 'AcDb3dPolyline');
  w.pair(66, 1);
  w.num(10, 0);
  w.num(20, 0);
  w.num(30, polyZ);
  w.pair(70, closed ? 9 : 8);

  for (const [x, y, z] of points) {
    w.trackPoint(x, y, z);
    w.pair(0, 'VERTEX');
    w.pair(5, w.allocHandle());
    w.pair(100, 'AcDbEntity');
    w.pair(8, layerName);
    w.pair(100, 'AcDbVertex');
    w.pair(100, 'AcDb3dPolylineVertex');
    w.num(10, x);
    w.num(20, y);
    w.num(30, z);
    w.pair(70, 32);
  }

  w.pair(0, 'SEQEND');
  w.pair(5, w.allocHandle());
  w.pair(100, 'AcDbEntity');
  w.pair(8, layerName);
}

export function buildTablesSection(
  w: DxfWriter,
  layerDefs: readonly LayerDef[],
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
): string[] {
  const t = new DxfWriter(6);
  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cy = (bounds.minY + bounds.maxY) * 0.5;
  const viewH = Math.max(10, bounds.maxY - bounds.minY);
  const viewW = Math.max(10, bounds.maxX - bounds.minX);

  t.pair(0, 'SECTION');
  t.pair(2, 'TABLES');

  // VPORT
  t.pair(0, 'TABLE');
  t.pair(2, 'VPORT');
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, 1);
  t.pair(0, 'VPORT');
  t.pair(5, w.allocHandle());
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
    ['DASHED', 'Dashed __ __ __ __', [2.0, -1.0]],
    ['DASHDOT', 'Dash dot __ . __ . __', [3.0, -1.0, 0.2, -1.0]],
  ];
  t.pair(0, 'TABLE');
  t.pair(2, 'LTYPE');
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, ltypes.length);
  for (const [ltName, desc, pattern] of ltypes) {
    t.pair(0, 'LTYPE');
    t.pair(5, w.allocHandle());
    t.pair(100, 'AcDbSymbolTableRecord');
    t.pair(100, 'AcDbLinetypeTableRecord');
    t.pair(2, ltName);
    t.pair(70, 0);
    t.pair(3, desc);
    t.pair(72, 65);
    t.pair(73, pattern.length);
    const totalLen = pattern.reduce((s, v) => s + Math.abs(v), 0);
    t.num(40, totalLen);
    for (const seg of pattern) {
      t.pair(49, seg);
      t.pair(74, 0);
    }
  }
  t.pair(0, 'ENDTAB');

  // LAYER
  t.pair(0, 'TABLE');
  t.pair(2, 'LAYER');
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, layerDefs.length);
  for (const lyr of layerDefs) {
    t.pair(0, 'LAYER');
    t.pair(5, w.allocHandle());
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
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, 1);
  t.pair(0, 'STYLE');
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTableRecord');
  t.pair(100, 'AcDbTextStyleTableRecord');
  t.pair(2, 'STANDARD');
  t.pair(70, 0);
  t.num(40, 0);
  t.num(41, 1);
  t.num(50, 0);
  t.pair(71, 0);
  t.num(42, 2.5);
  t.pair(3, 'txt');
  t.pair(4, '');
  t.pair(0, 'ENDTAB');

  // APPID
  t.pair(0, 'TABLE');
  t.pair(2, 'APPID');
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, 1);
  t.pair(0, 'APPID');
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTableRecord');
  t.pair(100, 'AcDbRegAppTableRecord');
  t.pair(2, 'ACAD');
  t.pair(70, 0);
  t.pair(0, 'ENDTAB');

  // BLOCK_RECORD
  t.pair(0, 'TABLE');
  t.pair(2, 'BLOCK_RECORD');
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, 2);
  for (const brName of ['*Model_Space', '*Paper_Space']) {
    t.pair(0, 'BLOCK_RECORD');
    t.pair(5, w.allocHandle());
    t.pair(100, 'AcDbSymbolTableRecord');
    t.pair(100, 'AcDbBlockTableRecord');
    t.pair(2, brName);
  }
  t.pair(0, 'ENDTAB');

  t.pair(0, 'ENDSEC');
  return t.toLines();
}

export function buildBlocksSection(w: DxfWriter): string[] {
  const b = new DxfWriter(6);
  b.pair(0, 'SECTION');
  b.pair(2, 'BLOCKS');
  for (const blkName of ['*Model_Space', '*Paper_Space']) {
    b.pair(0, 'BLOCK');
    b.pair(5, w.allocHandle());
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
    b.pair(5, w.allocHandle());
    b.pair(100, 'AcDbEntity');
    b.pair(8, '0');
    b.pair(100, 'AcDbBlockEnd');
  }
  b.pair(0, 'ENDSEC');
  return b.toLines();
}

export function buildHeaderSection(
  bounds: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number },
  handSeed: string,
  decimals: number,
  commentLines: readonly string[],
): string[] {
  const h = new DxfWriter(decimals);
  for (const c of commentLines) {
    h.pair(999, c);
  }
  h.pair(0, 'SECTION');
  h.pair(2, 'HEADER');

  h.pair(9, '$ACADVER');
  h.pair(1, 'AC1015');

  h.pair(9, '$DWGCODEPAGE');
  h.pair(3, 'ANSI_1252');

  h.pair(9, '$INSUNITS');
  h.pair(70, 6);

  h.pair(9, '$MEASUREMENT');
  h.pair(70, 1);

  h.pair(9, '$HANDSEED');
  h.pair(5, handSeed);

  h.pair(9, '$EXTMIN');
  h.num(10, bounds.minX);
  h.num(20, bounds.minY);
  h.num(30, bounds.minZ);

  h.pair(9, '$EXTMAX');
  h.num(10, bounds.maxX);
  h.num(20, bounds.maxY);
  h.num(30, bounds.maxZ);

  h.pair(9, '$LIMMIN');
  h.num(10, bounds.minX);
  h.num(20, bounds.minY);

  h.pair(9, '$LIMMAX');
  h.num(10, bounds.maxX);
  h.num(20, bounds.maxY);

  h.pair(0, 'ENDSEC');
  return h.toLines();
}
