/**
 * Physical Architectural Model ("Fysisk modell") CAD, SVG, 1:1 PDF, Assembly Key PDF,
 * and complete `.zip` package exporter.
 *
 * - DXF exports (`R2000 / AC1015`) strictly use `$INSUNITS = 4` (millimeters) and
 *   `$MEASUREMENT = 1` (metric).
 * - SVG exports use explicit millimeter `width`/`height` and `viewBox` with North pointing UP.
 * - PDF exports use `pdf-lib` + Arimo TTF subsetting (`PdfBackend`).
 * - ZIP packaging uses `fflate.zipSync`.
 */

import { strToU8, zipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { CATALOG_ATTRIBUTION } from '../engine/catalog';
import { representativePoint2D } from '../engine/envelope3d';
import type { PavingCardboardCutout } from '../engine/pavingCutout';
import type {
  ModelFrame,
  PhysicalModelBuildingMesh,
  PhysicalModelConfig,
  SurroundingRoofForm,
} from '../engine/physicalModel';
import type {
  ModelWorkspacePresetId,
  ModelWorkspaceSpec,
  PaginatedSliceSheet,
  TerrainMesh3D,
  TerrainSliceLevel,
} from '../engine/terrainSlices';
import {
  checkCutoutFitsWorkspace,
  paginateTerrainSlicesToSheets,
  resolveModelWorkspace,
} from '../engine/terrainSlices';
import type { Coord2D, LineString2D, PlanMetadata, Polygon2D, Ring2D } from '../engine/types';
import { embedArimoFontSet, PdfBackend, PT_PER_MM } from '../render/pdfBackend';
import {
  exportPhysicalBuildingsToBinaryStl,
  exportPhysicalBuildingsToObj,
  exportTerrainMeshToBinaryStl,
} from '../three/stlExport';

export const MODEL_DXF_LAYER_CUT = 'CUT';
export const MODEL_DXF_LAYER_SCORE_NEXT = 'SCORE_NEXT';
export const MODEL_DXF_LAYER_SCORE_HUS = 'SCORE_HUS';
export const MODEL_DXF_LAYER_LABEL = 'LABEL';
export const MODEL_DXF_LAYER_MILL_KANTSTEN = 'MILL_KANTSTEN';
export const MODEL_DXF_LAYER_MILL_DETALJ = 'MILL_DETALJ';
export const MODEL_DXF_LAYER_REF = 'REF';

export interface TerrainSlicesExportOptions {
  readonly layout?: 'sheets' | 'levels';
  readonly levelIndex?: number;
  readonly gapMm?: number;
  readonly columns?: number;
  readonly workspace?: Partial<ModelWorkspaceSpec> | ModelWorkspacePresetId;
}

export interface PaginatedSheetFile {
  readonly sheetNumber: number;
  readonly filename: string;
  readonly content: string;
}

export interface PaginatedExportResult {
  readonly sheets: readonly PaginatedSheetFile[];
  readonly workspaceWidthMm: number;
  readonly workspaceHeightMm: number;
  readonly oversizedParts: readonly string[];
  readonly warning: string | null;
}

export interface PhysicalModelZipInput {
  readonly buildings: readonly PhysicalModelBuildingMesh[];
  readonly terrainSlices: readonly TerrainSliceLevel[];
  readonly terrainMesh: TerrainMesh3D;
  readonly pavingCutout: PavingCardboardCutout;
  readonly frame: ModelFrame;
  readonly cfg: PhysicalModelConfig;
  readonly meta?: PlanMetadata | null;
  readonly workspace?: Partial<ModelWorkspaceSpec> | ModelWorkspacePresetId;
  readonly warnings?: readonly string[];
}

// ---------------------------------------------------------------------------
// Minimal R2000 (AC1015) DXF writer in millimeters ($INSUNITS = 4)
// ---------------------------------------------------------------------------

interface DxfLayerSpec {
  readonly name: string;
  readonly aciColor: number;
  readonly linetype: 'CONTINUOUS' | 'DASHED';
}

function sanitizeDxfText(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').trim();
}

function fmtNum(val: number, decimals = 4): string {
  if (!Number.isFinite(val)) return '0';
  const factor = Math.pow(10, decimals);
  const rounded = Math.round(val * factor) / factor;
  const norm = Object.is(rounded, -0) ? 0 : rounded;
  if (Number.isInteger(norm)) return String(norm);
  return norm.toFixed(decimals).replace(/\.?0+$/, '');
}

function xmlEscape(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

class MmDxfWriter {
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

function stripClosingRing2D(ring: Ring2D): Coord2D[] {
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

function emitLwPolyline(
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

function emitPolygonMm(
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

function emitTextMm(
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

function assembleMmDxf(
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

// ---------------------------------------------------------------------------
// 1. Terrain Slices (1 m foam board) DXF & SVG
// ---------------------------------------------------------------------------

interface SlicePlacement {
  readonly slice: TerrainSliceLevel;
  readonly oxMm: number;
  readonly oyMm: number;
  readonly topYMm: number;
}

function computeSliceLayout(
  slices: readonly TerrainSliceLevel[],
  frame: ModelFrame,
  options: TerrainSlicesExportOptions = {},
): {
  readonly placements: readonly SlicePlacement[];
  readonly totalWidthMm: number;
  readonly totalHeightMm: number;
} {
  if (slices.length === 0) {
    return {
      placements: [],
      totalWidthMm: Math.max(10, frame.widthMm),
      totalHeightMm: Math.max(10, frame.heightMm),
    };
  }

  const gapMm = Math.max(0, Number.isFinite(options.gapMm) ? (options.gapMm as number) : 12);
  const layout = options.layout ?? 'sheets';

  if (options.levelIndex !== undefined) {
    const idx = Math.max(0, Math.min(slices.length - 1, Math.trunc(options.levelIndex)));
    return {
      placements: [{ slice: slices[idx], oxMm: 0, oyMm: 0, topYMm: 0 }],
      totalWidthMm: frame.widthMm,
      totalHeightMm: frame.heightMm,
    };
  }

  if (layout === 'levels') {
    return {
      placements: slices.map((slice) => ({ slice, oxMm: 0, oyMm: 0, topYMm: 0 })),
      totalWidthMm: frame.widthMm,
      totalHeightMm: frame.heightMm,
    };
  }

  const cols =
    options.columns !== undefined && options.columns > 0
      ? Math.trunc(options.columns)
      : Math.max(1, Math.ceil(Math.sqrt(slices.length)));
  const rows = Math.ceil(slices.length / cols);
  const totalWidthMm = cols * frame.widthMm + Math.max(0, cols - 1) * gapMm;
  const totalHeightMm = rows * frame.heightMm + Math.max(0, rows - 1) * gapMm;

  const placements: SlicePlacement[] = slices.map((slice, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const oxMm = col * (frame.widthMm + gapMm);
    // In DXF (Y up), row 0 sits at top of grid; in SVG (Y down), row 0 sits at topY = 0
    const oyMm = (rows - 1 - row) * (frame.heightMm + gapMm);
    const topYMm = row * (frame.heightMm + gapMm);
    return { slice, oxMm, oyMm, topYMm };
  });

  return { placements, totalWidthMm, totalHeightMm };
}

function renderSlicesSheetDxf(
  placements: readonly SlicePlacement[],
  frame: ModelFrame,
  extraComments: readonly string[] = [],
): string {
  const w = new MmDxfWriter();
  w.pair(0, 'SECTION');
  w.pair(2, 'ENTITIES');

  const labelHeightMm = Math.max(2.5, Math.min(5.0, frame.widthMm * 0.02));
  const markSizeMm = Math.max(1.5, Math.min(3.5, frame.widthMm * 0.012));

  for (const { slice, oxMm, oyMm } of placements) {
    for (const poly of slice.cutPolygonsMm) {
      emitPolygonMm(w, MODEL_DXF_LAYER_CUT, poly, 1, oxMm, oyMm);
    }
    for (const poly of slice.scoreNextPolygonsMm) {
      emitPolygonMm(w, MODEL_DXF_LAYER_SCORE_NEXT, poly, 5, oxMm, oyMm);
    }
    for (const poly of slice.scoreBuildingFootprintsMm) {
      emitPolygonMm(w, MODEL_DXF_LAYER_SCORE_HUS, poly, 4, oxMm, oyMm);
    }

    // Sheet registration marks and level label on LABEL (ACI 3)
    for (const [mx, my] of slice.registrationMarksMm) {
      emitLwPolyline(
        w,
        MODEL_DXF_LAYER_LABEL,
        [
          [mx - markSizeMm, my],
          [mx + markSizeMm, my],
        ],
        false,
        3,
        oxMm,
        oyMm,
      );
      emitLwPolyline(
        w,
        MODEL_DXF_LAYER_LABEL,
        [
          [mx, my - markSizeMm],
          [mx, my + markSizeMm],
        ],
        false,
        3,
        oxMm,
        oyMm,
      );
    }

    const lblX = (slice.labelPosMm?.[0] ?? 6) + oxMm;
    const lblY = (slice.labelPosMm?.[1] ?? 6) + oyMm;
    const signStr = slice.zLevelM >= 0 ? `+${slice.zLevelM}` : `${slice.zLevelM}`;
    emitTextMm(
      w,
      MODEL_DXF_LAYER_LABEL,
      `Skiva ${slice.sliceIndex + 1} (${signStr} m, ${slice.thicknessMm.toFixed(1)} mm)`,
      lblX,
      lblY,
      labelHeightMm,
      3,
    );
  }

  w.pair(0, 'ENDSEC');

  return assembleMmDxf(
    w,
    [
      { name: MODEL_DXF_LAYER_CUT, aciColor: 1, linetype: 'CONTINUOUS' },
      { name: MODEL_DXF_LAYER_SCORE_NEXT, aciColor: 5, linetype: 'DASHED' },
      { name: MODEL_DXF_LAYER_SCORE_HUS, aciColor: 4, linetype: 'CONTINUOUS' },
      { name: MODEL_DXF_LAYER_LABEL, aciColor: 3, linetype: 'CONTINUOUS' },
    ],
    [
      `Fysisk modell - Frigolitskivor (${frame.contourStepM} m ekvidistans, skala 1:${frame.scaleDenominator}, mm)`,
      ...extraComments,
      CATALOG_ATTRIBUTION,
    ],
  );
}

/**
 * Exports 1 m terrain foam-board contour slices as R2000 DXF (`$INSUNITS = 4`, mm).
 * Layers: `CUT` (ACI 1 red), `SCORE_NEXT` (ACI 5 blue), `SCORE_HUS` (ACI 4 cyan), `LABEL` (ACI 3 green).
 */
export function exportTerrainSlicesDxf(
  slices: readonly TerrainSliceLevel[],
  frame: ModelFrame,
  options: TerrainSlicesExportOptions = {},
): string {
  const { placements } = computeSliceLayout(slices, frame, options);
  return renderSlicesSheetDxf(placements, frame);
}

function formatSheetNumber(n: number): string {
  return String(n).padStart(2, '0');
}

export function exportTerrainSlicesPaginatedDxf(
  slices: readonly TerrainSliceLevel[],
  frame: ModelFrame,
  options: {
    readonly workspace?: Partial<ModelWorkspaceSpec> | ModelWorkspacePresetId;
    readonly baseFilename?: string;
  } = {},
): PaginatedExportResult {
  const base = options.baseFilename ?? 'mark_frigolit_1m';
  const pagination = paginateTerrainSlicesToSheets(slices, frame, options.workspace);
  const sheets: PaginatedSheetFile[] = pagination.sheets.map((sheet: PaginatedSliceSheet) => ({
    sheetNumber: sheet.sheetNumber,
    filename: `${base}_ark_${formatSheetNumber(sheet.sheetNumber)}.dxf`,
    content: renderSlicesSheetDxf(sheet.placements, frame, [
      `Ark ${sheet.sheetNumber}/${pagination.sheets.length} (arbetsyta ${sheet.widthMm.toFixed(0)} x ${sheet.heightMm.toFixed(0)} mm)`,
    ]),
  }));
  return {
    sheets,
    workspaceWidthMm: pagination.workspaceWidthMm,
    workspaceHeightMm: pagination.workspaceHeightMm,
    oversizedParts: pagination.oversizedParts,
    warning: pagination.warning,
  };
}

function polygonToSvgPathD(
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

function polylineToSvgPathD(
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

function renderSlicesSheetSvg(
  placements: readonly SlicePlacement[],
  totalWidthMm: number,
  totalHeightMm: number,
  frame: ModelFrame,
  sheetTitleSuffix = '',
): string {
  const wStr = fmtNum(totalWidthMm);
  const hStr = fmtNum(totalHeightMm);

  const cutPaths: string[] = [];
  const scoreNextPaths: string[] = [];
  const scoreHusPaths: string[] = [];
  const labelEls: string[] = [];

  const markSizeMm = Math.max(1.5, Math.min(3.5, frame.widthMm * 0.012));
  const fontMm = Math.max(2.8, Math.min(5.0, frame.widthMm * 0.02));

  for (const { slice, oxMm, topYMm } of placements) {
    // Subtle frame reference outline
    labelEls.push(
      `<rect x="${fmtNum(oxMm)}" y="${fmtNum(topYMm)}" width="${fmtNum(frame.widthMm)}" height="${fmtNum(frame.heightMm)}" fill="none" stroke="#CBD5E1" stroke-width="0.2" />`,
    );

    for (const poly of slice.cutPolygonsMm) {
      const d = polygonToSvgPathD(poly, oxMm, topYMm, frame.heightMm);
      if (d) {
        cutPaths.push(
          `<path d="${d}" fill="#FEE2E2" fill-opacity="0.25" fill-rule="evenodd" stroke="#DC2626" stroke-width="0.25" />`,
        );
      }
    }
    for (const poly of slice.scoreNextPolygonsMm) {
      const d = polygonToSvgPathD(poly, oxMm, topYMm, frame.heightMm);
      if (d) {
        scoreNextPaths.push(
          `<path d="${d}" fill="none" stroke="#2563EB" stroke-width="0.2" stroke-dasharray="2.5 1.5" />`,
        );
      }
    }
    for (const poly of slice.scoreBuildingFootprintsMm) {
      const d = polygonToSvgPathD(poly, oxMm, topYMm, frame.heightMm);
      if (d) {
        scoreHusPaths.push(
          `<path d="${d}" fill="none" stroke="#0891B2" stroke-width="0.2" />`,
        );
      }
    }

    for (const [mx, my] of slice.registrationMarksMm) {
      const sx = oxMm + mx;
      const sy = topYMm + (frame.heightMm - my);
      labelEls.push(
        `<path d="M ${fmtNum(sx - markSizeMm)} ${fmtNum(sy)} L ${fmtNum(sx + markSizeMm)} ${fmtNum(sy)} M ${fmtNum(sx)} ${fmtNum(sy - markSizeMm)} L ${fmtNum(sx)} ${fmtNum(sy + markSizeMm)}" fill="none" stroke="#16A34A" stroke-width="0.2" />`,
      );
    }

    const lx = oxMm + (slice.labelPosMm?.[0] ?? 5);
    const ly = topYMm + (frame.heightMm - (slice.labelPosMm?.[1] ?? 5));
    const signStr = slice.zLevelM >= 0 ? `+${slice.zLevelM}` : `${slice.zLevelM}`;
    labelEls.push(
      `<text x="${fmtNum(lx)}" y="${fmtNum(ly)}" font-family="Arimo, sans-serif" font-size="${fmtNum(fontMm)}" fill="#16A34A">${xmlEscape(`Skiva ${slice.sliceIndex + 1} (${signStr} m, ${slice.thicknessMm.toFixed(1)} mm)`)}</text>`,
    );
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${wStr}mm" height="${hStr}mm" viewBox="0 0 ${wStr} ${hStr}">`,
    `  <title>Frigolitskivor (${frame.contourStepM} m) 1:${frame.scaleDenominator}${sheetTitleSuffix}</title>`,
    `  <g id="${MODEL_DXF_LAYER_CUT}">${cutPaths.join('')}</g>`,
    `  <g id="${MODEL_DXF_LAYER_SCORE_NEXT}">${scoreNextPaths.join('')}</g>`,
    `  <g id="${MODEL_DXF_LAYER_SCORE_HUS}">${scoreHusPaths.join('')}</g>`,
    `  <g id="${MODEL_DXF_LAYER_LABEL}">${labelEls.join('')}</g>`,
    '</svg>',
    '',
  ].join('\n');
}

/**
 * Exports 1 m terrain foam-board slices as pure vector SVG in exact millimeters (`viewBox` in mm).
 */
export function exportTerrainSlicesSvg(
  slices: readonly TerrainSliceLevel[],
  frame: ModelFrame,
  options: TerrainSlicesExportOptions = {},
): string {
  const { placements, totalWidthMm, totalHeightMm } = computeSliceLayout(slices, frame, options);
  return renderSlicesSheetSvg(placements, totalWidthMm, totalHeightMm, frame);
}

export function exportTerrainSlicesPaginatedSvg(
  slices: readonly TerrainSliceLevel[],
  frame: ModelFrame,
  options: {
    readonly workspace?: Partial<ModelWorkspaceSpec> | ModelWorkspacePresetId;
    readonly baseFilename?: string;
  } = {},
): PaginatedExportResult {
  const base = options.baseFilename ?? 'mark_frigolit_1m';
  const pagination = paginateTerrainSlicesToSheets(slices, frame, options.workspace);
  const sheets: PaginatedSheetFile[] = pagination.sheets.map((sheet: PaginatedSliceSheet) => ({
    sheetNumber: sheet.sheetNumber,
    filename: `${base}_ark_${formatSheetNumber(sheet.sheetNumber)}.svg`,
    content: renderSlicesSheetSvg(
      sheet.placements,
      sheet.widthMm,
      sheet.heightMm,
      frame,
      ` — Ark ${sheet.sheetNumber}/${pagination.sheets.length}`,
    ),
  }));
  return {
    sheets,
    workspaceWidthMm: pagination.workspaceWidthMm,
    workspaceHeightMm: pagination.workspaceHeightMm,
    oversizedParts: pagination.oversizedParts,
    warning: pagination.warning,
  };
}

// ---------------------------------------------------------------------------
// 2. Paving & Cardboard Milling DXF, SVG, and 1:1 mm PDF
// ---------------------------------------------------------------------------

/**
 * Exports roads/paving cutouts (`CUT` ACI 1) and curb/detail milling lines
 * (`MILL_KANTSTEN` ACI 5 blue, `MILL_DETALJ` ACI 6 magenta, `REF` ACI 3 green)
 * as R2000 DXF (`$INSUNITS = 4`, mm).
 */
export function exportPavingCardboardDxf(
  cutout: PavingCardboardCutout,
  frame: ModelFrame,
): string {
  const w = new MmDxfWriter();
  w.pair(0, 'SECTION');
  w.pair(2, 'ENTITIES');

  for (const poly of cutout.cutPolygonsMm) {
    emitPolygonMm(w, MODEL_DXF_LAYER_CUT, poly, 1);
  }
  for (const line of cutout.curbLinesMm) {
    emitLwPolyline(w, MODEL_DXF_LAYER_MILL_KANTSTEN, line, false, 5);
  }
  for (const line of cutout.detailLinesMm) {
    emitLwPolyline(w, MODEL_DXF_LAYER_MILL_DETALJ, line, false, 6);
  }

  emitPolygonMm(w, MODEL_DXF_LAYER_REF, cutout.framePolygonMm, 3);
  emitTextMm(
    w,
    MODEL_DXF_LAYER_REF,
    `Papp & Fras 1:${frame.scaleDenominator} (${cutout.frameWidthMm.toFixed(1)} x ${cutout.frameHeightMm.toFixed(1)} mm)`,
    4,
    Math.max(4, cutout.frameHeightMm - 6),
    Math.max(2.5, Math.min(4.5, cutout.frameWidthMm * 0.015)),
    3,
  );

  w.pair(0, 'ENDSEC');

  return assembleMmDxf(
    w,
    [
      { name: MODEL_DXF_LAYER_CUT, aciColor: 1, linetype: 'CONTINUOUS' },
      { name: MODEL_DXF_LAYER_MILL_KANTSTEN, aciColor: 5, linetype: 'CONTINUOUS' },
      { name: MODEL_DXF_LAYER_MILL_DETALJ, aciColor: 6, linetype: 'CONTINUOUS' },
      { name: MODEL_DXF_LAYER_REF, aciColor: 3, linetype: 'DASHED' },
    ],
    [
      `Fysisk modell - Papp & Fras (skala 1:${frame.scaleDenominator}, mm)`,
      CATALOG_ATTRIBUTION,
    ],
  );
}

/**
 * Exports roads/paving cardboard cutout and curb/detail milling lines as pure vector SVG
 * in exact 1:1 model millimeters (`viewBox="0 0 widthMm heightMm"`).
 */
export function exportPavingCardboardSvg(
  cutout: PavingCardboardCutout,
  frame: ModelFrame,
): string {
  const wMm = cutout.frameWidthMm;
  const hMm = cutout.frameHeightMm;
  const wStr = fmtNum(wMm);
  const hStr = fmtNum(hMm);

  const cutPaths: string[] = [];
  for (const poly of cutout.cutPolygonsMm) {
    const d = polygonToSvgPathD(poly, 0, 0, hMm);
    if (d) {
      cutPaths.push(
        `<path d="${d}" fill="#DC2626" fill-opacity="0.16" fill-rule="evenodd" stroke="#DC2626" stroke-width="0.25" />`,
      );
    }
  }

  const curbPaths: string[] = [];
  for (const line of cutout.curbLinesMm) {
    const d = polylineToSvgPathD(line, 0, 0, hMm);
    if (d) {
      curbPaths.push(`<path d="${d}" fill="none" stroke="#2563EB" stroke-width="0.25" />`);
    }
  }

  const detailPaths: string[] = [];
  for (const line of cutout.detailLinesMm) {
    const d = polylineToSvgPathD(line, 0, 0, hMm);
    if (d) {
      detailPaths.push(`<path d="${d}" fill="none" stroke="#C026D3" stroke-width="0.2" />`);
    }
  }

  const refPaths: string[] = [];
  const frameD = polygonToSvgPathD(cutout.framePolygonMm, 0, 0, hMm);
  if (frameD) {
    refPaths.push(
      `<path d="${frameD}" fill="none" stroke="#16A34A" stroke-width="0.25" stroke-dasharray="3 1.5" />`,
    );
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${wStr}mm" height="${hStr}mm" viewBox="0 0 ${wStr} ${hStr}">`,
    `  <title>Papp &amp; Fräs 1:${frame.scaleDenominator}</title>`,
    `  <g id="${MODEL_DXF_LAYER_CUT}">${cutPaths.join('')}</g>`,
    `  <g id="${MODEL_DXF_LAYER_MILL_KANTSTEN}">${curbPaths.join('')}</g>`,
    `  <g id="${MODEL_DXF_LAYER_MILL_DETALJ}">${detailPaths.join('')}</g>`,
    `  <g id="${MODEL_DXF_LAYER_REF}">${refPaths.join('')}</g>`,
    '</svg>',
    '',
  ].join('\n');
}

export function exportPavingCardboardPaginatedDxf(
  cutout: PavingCardboardCutout,
  frame: ModelFrame,
  options: {
    readonly workspace?: Partial<ModelWorkspaceSpec> | ModelWorkspacePresetId;
    readonly baseFilename?: string;
  } = {},
): PaginatedExportResult {
  const base = options.baseFilename ?? 'vag_hordgjort_papp';
  const fit = checkCutoutFitsWorkspace(
    'Papp & fräs',
    cutout.frameWidthMm,
    cutout.frameHeightMm,
    options.workspace,
  );
  return {
    sheets: [
      {
        sheetNumber: 1,
        filename: `${base}_ark_01.dxf`,
        content: exportPavingCardboardDxf(cutout, frame),
      },
    ],
    workspaceWidthMm: fit.workspaceWidthMm,
    workspaceHeightMm: fit.workspaceHeightMm,
    oversizedParts: fit.oversizedParts,
    warning: fit.warning,
  };
}

export function exportPavingCardboardPaginatedSvg(
  cutout: PavingCardboardCutout,
  frame: ModelFrame,
  options: {
    readonly workspace?: Partial<ModelWorkspaceSpec> | ModelWorkspacePresetId;
    readonly baseFilename?: string;
  } = {},
): PaginatedExportResult {
  const base = options.baseFilename ?? 'vag_hordgjort_papp';
  const fit = checkCutoutFitsWorkspace(
    'Papp & fräs',
    cutout.frameWidthMm,
    cutout.frameHeightMm,
    options.workspace,
  );
  return {
    sheets: [
      {
        sheetNumber: 1,
        filename: `${base}_ark_01.svg`,
        content: exportPavingCardboardSvg(cutout, frame),
      },
    ],
    workspaceWidthMm: fit.workspaceWidthMm,
    workspaceHeightMm: fit.workspaceHeightMm,
    oversizedParts: fit.oversizedParts,
    warning: fit.warning,
  };
}

function tracePolygonInPainter(
  painter: PdfBackend,
  poly: Polygon2D,
  originX: number,
  topY: number,
  frameHeightMm: number,
): void {
  painter.beginPath();
  for (const ring of poly) {
    const open = stripClosingRing2D(ring);
    if (open.length < 3) continue;
    painter.moveTo(originX + open[0][0], topY + (frameHeightMm - open[0][1]));
    for (let i = 1; i < open.length; i++) {
      painter.lineTo(originX + open[i][0], topY + (frameHeightMm - open[i][1]));
    }
    painter.closePath();
  }
}

/**
 * Exports a true 1:1 millimeter PDF printing/cutting template for the cardboard roads & milling lines.
 */
export async function exportPavingCardboardPdf(
  cutout: PavingCardboardCutout,
  frame: ModelFrame,
): Promise<Uint8Array> {
  const padX = 12;
  const topMargin = 16;
  const botMargin = 16;
  const pageW = Math.max(210, cutout.frameWidthMm + padX * 2);
  const pageH = Math.max(297, cutout.frameHeightMm + topMargin + botMargin);

  const doc = await PDFDocument.create({ updateMetadata: false });
  const now = new Date();
  doc.setTitle(`Papp & Fräs 1:1 mall — Skala 1:${frame.scaleDenominator}`);
  doc.setProducer('Plankan (pdf-lib)');
  doc.setCreator('Plankan');
  doc.setSubject(`Fysisk modell 1:1 mm-mall. ${CATALOG_ATTRIBUTION}`);
  doc.setCreationDate(now);
  doc.setModificationDate(now);

  const page = doc.addPage([pageW * PT_PER_MM, pageH * PT_PER_MM]);
  const fonts = await embedArimoFontSet(doc, page);
  const p = new PdfBackend(doc, page, fonts, pageH);

  // Header
  p.setFont(9.5, { bold: true, family: 'Arimo' });
  p.drawText(`PAPP & FRÄS — 1:1 SKÄRMALL · SKALA 1:${frame.scaleDenominator}`, padX, 5.5, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });
  p.setFont(7.2, { bold: false, family: 'Arimo' });
  p.drawText(
    `Modellram: ${cutout.frameWidthMm.toFixed(1)} × ${cutout.frameHeightMm.toFixed(1)} mm · Skriv ut i 100 % skala (Actual Size)`,
    pageW - padX,
    6.2,
    { align: 'right', baseline: 'top', colorHex: '#475569' },
  );

  // Center cutout on page at exact 1:1 mm
  const ox = 0.5 * (pageW - cutout.frameWidthMm);
  const oy = topMargin;

  // Reference frame border (REF)
  p.save();
  p.setStroke('#16A34A', 0.3, 1.0);
  p.setDash([3.0, 1.5]);
  tracePolygonInPainter(p, cutout.framePolygonMm, ox, oy, cutout.frameHeightMm);
  p.stroke();
  p.restore();

  // Paving cutouts (CUT)
  p.save();
  p.setFill('#FEE2E2', 0.45);
  p.setStroke('#DC2626', 0.3, 1.0);
  p.setDash([]);
  for (const poly of cutout.cutPolygonsMm) {
    tracePolygonInPainter(p, poly, ox, oy, cutout.frameHeightMm);
    p.fill('evenodd');
    tracePolygonInPainter(p, poly, ox, oy, cutout.frameHeightMm);
    p.stroke();
  }
  p.restore();

  // Curbs (MILL_KANTSTEN)
  p.save();
  p.setStroke('#2563EB', 0.28, 1.0);
  p.setDash([]);
  for (const line of cutout.curbLinesMm) {
    if (line.length < 2) continue;
    p.beginPath();
    p.moveTo(ox + line[0][0], oy + (cutout.frameHeightMm - line[0][1]));
    for (let i = 1; i < line.length; i++) {
      p.lineTo(ox + line[i][0], oy + (cutout.frameHeightMm - line[i][1]));
    }
    p.stroke();
  }
  p.restore();

  // Details (MILL_DETALJ)
  p.save();
  p.setStroke('#C026D3', 0.22, 1.0);
  p.setDash([]);
  for (const line of cutout.detailLinesMm) {
    if (line.length < 2) continue;
    p.beginPath();
    p.moveTo(ox + line[0][0], oy + (cutout.frameHeightMm - line[0][1]));
    for (let i = 1; i < line.length; i++) {
      p.lineTo(ox + line[i][0], oy + (cutout.frameHeightMm - line[i][1]));
    }
    p.stroke();
  }
  p.restore();

  // Footer: 50 mm 1:1 check ruler + legend + attribution
  const footY = pageH - 11;
  p.save();
  p.setStroke('#1E2429', 0.35, 1.0);
  p.beginPath();
  p.moveTo(padX, footY);
  p.lineTo(padX + 50, footY);
  p.moveTo(padX, footY - 1.5);
  p.lineTo(padX, footY + 1.5);
  p.moveTo(padX + 25, footY - 1.0);
  p.lineTo(padX + 25, footY + 1.0);
  p.moveTo(padX + 50, footY - 1.5);
  p.lineTo(padX + 50, footY + 1.5);
  p.stroke();
  p.setFont(6.5, { bold: false, family: 'Arimo' });
  p.drawText('0', padX, footY + 2.2, { align: 'center', baseline: 'top', colorHex: '#1E2429' });
  p.drawText('25 mm', padX + 25, footY + 2.2, { align: 'center', baseline: 'top', colorHex: '#1E2429' });
  p.drawText('50 mm (kontrollmått 1:1)', padX + 50, footY + 2.2, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });

  p.drawText(
    `FYSISK MODELL — EJ JURIDISKT BINDANDE · ${CATALOG_ATTRIBUTION}`,
    pageW - padX,
    footY + 2.2,
    { align: 'right', baseline: 'top', colorHex: '#5C656C' },
  );
  p.restore();

  p.flush();
  return doc.save();
}

// ---------------------------------------------------------------------------
// 3. Assembly Key PDF (Numrerad översiktskarta + tabell)
// ---------------------------------------------------------------------------

function isBuildingAssumedHeight(b: PhysicalModelBuildingMesh): boolean {
  return Boolean(b.isAssumedHeight || b.isDefaultHeight);
}

function formatAssemblyLabel(b: PhysicalModelBuildingMesh): string {
  if (isBuildingAssumedHeight(b) && !b.label.endsWith('*')) {
    return `${b.label}*`;
  }
  return b.label;
}

function formatRoofFormSv(form: SurroundingRoofForm): string {
  switch (form) {
    case 'platt':
      return 'Platt';
    case 'sadeltak':
      return 'Sadeltak';
    case 'valmat':
      return 'Valmat';
    case 'pulpettak':
      return 'Pulpettak';
  }
}

function chooseNiceScaleBarM(frameWidthM: number): number {
  const target = Math.max(10, frameWidthM * 0.25);
  const candidates = [5, 10, 20, 25, 50, 100, 150, 200, 250, 500];
  let best = candidates[0];
  for (const c of candidates) {
    if (c <= target * 1.15) best = c;
  }
  return best;
}

function drawAssemblyHeaderAndFooter(
  p: PdfBackend,
  pageW: number,
  pageH: number,
  planName: string,
  frame: ModelFrame,
  cfg: PhysicalModelConfig,
  pageNum: number,
  totalPages: number,
): void {
  const m = 14;
  p.save();
  p.setFont(8.0, { bold: true, family: 'Arimo' });
  p.drawText('FYSISK MODELL · MONTERINGSKARTA', m, 9.5, {
    align: 'left',
    baseline: 'top',
    colorHex: '#9A3412',
  });
  p.setFont(15.0, { bold: true, family: 'Arimo' });
  p.drawText(planName, m, 14.5, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });

  p.setFont(7.4, { bold: false, family: 'Arimo' });
  const stlTxt =
    cfg.stlLayoutMode === 'flat_grid'
      ? 'Plattlagt på Z=0 (4 mm)'
      : 'Verklig terränghöjd';
  p.drawText(
    `Skala 1:${cfg.scaleDenominator} · Skiva ${frame.sliceThicknessMm.toFixed(1)} mm (${cfg.contourStepM} m) · Sockel ${cfg.sockelDepthM.toFixed(1)} m · STL: ${stlTxt}`,
    pageW - m,
    10.0,
    { align: 'right', baseline: 'top', colorHex: '#475569' },
  );
  p.drawText(
    `Modellutsnitt: ${frame.widthM.toFixed(0)} × ${frame.heightM.toFixed(0)} m (${frame.widthMm.toFixed(0)} × ${frame.heightMm.toFixed(0)} mm) · Sida ${pageNum}/${totalPages}`,
    pageW - m,
    15.5,
    { align: 'right', baseline: 'top', colorHex: '#475569' },
  );

  p.setStroke('#CBD5E1', 0.35, 1.0);
  p.beginPath();
  p.moveTo(m, 23.0);
  p.lineTo(pageW - m, 23.0);
  p.stroke();

  p.setFont(6.5, { bold: false, family: 'Arimo' });
  p.drawText(
    `FYSISK MODELL — EJ JURIDISKT BINDANDE · ${CATALOG_ATTRIBUTION}`,
    m,
    pageH - 7.5,
    { align: 'left', baseline: 'bottom', colorHex: '#5C656C' },
  );
  p.restore();
}

function drawAssemblyTableHeader(
  p: PdfBackend,
  x: number,
  y: number,
  w: number,
): number {
  const cols = {
    nr: x,
    typ: x + 15,
    hojd: x + 48,
    tak: x + 68,
    vinkel: x + 98,
    basZ: x + 123,
    mm: x + w,
  };
  p.save();
  p.setFill('#F1F5F9', 1.0);
  p.beginPath();
  p.rect(x, y, w, 6.0);
  p.fill('nonzero');

  p.setFont(6.8, { bold: true, family: 'Arimo' });
  p.drawText('Nr', cols.nr + 1.5, y + 3.0, { align: 'left', baseline: 'middle', colorHex: '#334155' });
  p.drawText('Typ', cols.typ, y + 3.0, { align: 'left', baseline: 'middle', colorHex: '#334155' });
  p.drawText('Höjd (m)', cols.hojd, y + 3.0, { align: 'right', baseline: 'middle', colorHex: '#334155' });
  p.drawText('Takform', cols.tak, y + 3.0, { align: 'left', baseline: 'middle', colorHex: '#334155' });
  p.drawText('Takvinkel', cols.vinkel, y + 3.0, { align: 'right', baseline: 'middle', colorHex: '#334155' });
  p.drawText('Bas Z (m)', cols.basZ, y + 3.0, { align: 'right', baseline: 'middle', colorHex: '#334155' });
  p.drawText('Fysisk höjd', cols.mm - 1.5, y + 3.0, { align: 'right', baseline: 'middle', colorHex: '#334155' });
  p.restore();
  return y + 6.4;
}

function drawAssemblyTableRow(
  p: PdfBackend,
  b: PhysicalModelBuildingMesh,
  frame: ModelFrame,
  x: number,
  y: number,
  w: number,
  striped: boolean,
): number {
  const rowH = 5.4;
  const cols = {
    nr: x,
    typ: x + 15,
    hojd: x + 48,
    tak: x + 68,
    vinkel: x + 98,
    basZ: x + 123,
    mm: x + w,
  };
  const physHeightMm = Math.max(0, b.ridgeZ - b.baseZ) * frame.mmPerM;
  const isAssumed = isBuildingAssumedHeight(b);
  const displayLabel = formatAssemblyLabel(b);

  p.save();
  if (striped) {
    p.setFill('#F8FAFC', 1.0);
    p.beginPath();
    p.rect(x, y, w, rowH);
    p.fill('nonzero');
  }

  p.setFont(6.8, { bold: true, family: 'Arimo' });
  p.drawText(displayLabel, cols.nr + 1.5, y + rowH * 0.5, {
    align: 'left',
    baseline: 'middle',
    colorHex: b.kind === 'proposal' ? '#9A3412' : isAssumed ? '#B45309' : '#1E293B',
  });

  p.setFont(6.6, { bold: false, family: 'Arimo' });
  p.drawText(b.kind === 'proposal' ? 'Förslag' : 'Omgivning', cols.typ, y + rowH * 0.5, {
    align: 'left',
    baseline: 'middle',
    colorHex: '#334155',
  });
  p.setFont(6.6, { bold: isAssumed, family: 'Arimo' });
  p.drawText(`${b.heightM.toFixed(1)}${isAssumed ? '*' : ''}`, cols.hojd, y + rowH * 0.5, {
    align: 'right',
    baseline: 'middle',
    colorHex: isAssumed ? '#B45309' : '#1E2429',
  });
  p.setFont(6.6, { bold: false, family: 'Arimo' });
  p.drawText(formatRoofFormSv(b.roofForm), cols.tak, y + rowH * 0.5, {
    align: 'left',
    baseline: 'middle',
    colorHex: '#1E2429',
  });
  p.drawText(`${Math.round(b.roofPitchDeg)}°`, cols.vinkel, y + rowH * 0.5, {
    align: 'right',
    baseline: 'middle',
    colorHex: '#1E2429',
  });
  p.drawText(b.baseZ.toFixed(2), cols.basZ, y + rowH * 0.5, {
    align: 'right',
    baseline: 'middle',
    colorHex: '#1E2429',
  });
  p.drawText(`${physHeightMm.toFixed(1)} mm`, cols.mm - 1.5, y + rowH * 0.5, {
    align: 'right',
    baseline: 'middle',
    colorHex: '#0F172A',
  });

  p.setStroke('#E2E8F0', 0.15, 1.0);
  p.beginPath();
  p.moveTo(x, y + rowH);
  p.lineTo(x + w, y + rowH);
  p.stroke();
  p.restore();
  return y + rowH;
}

/**
 * Exports the A3 landscape Assembly Key PDF (`hus_monteringskarta.pdf`) with a numbered
 * overview map (`P1..Pn` / `B1..Bn`), north arrow, scale bar, building table, and
 * Boverket source attribution.
 */
export async function exportAssemblyKeyPdf(
  buildings: readonly PhysicalModelBuildingMesh[],
  frame: ModelFrame,
  cfg: PhysicalModelConfig,
  meta?: PlanMetadata | null,
): Promise<Uint8Array> {
  const pageW = 420;
  const pageH = 297;
  const margin = 14;
  const mapX = margin;
  const mapY = 27;
  const mapW = 216;
  const mapH = 250;
  const tblX = mapX + mapW + 10;
  const tblY = 27;
  const tblW = pageW - margin - tblX;

  const firstPageRows = 42;
  const contPageRows = 44;
  const remainingAfterFirst = Math.max(0, buildings.length - firstPageRows);
  const totalPages = 1 + Math.ceil(remainingAfterFirst / contPageRows);

  const planName = meta?.plannamn || 'Detaljplan';
  const doc = await PDFDocument.create({ updateMetadata: false });
  const now = new Date();
  doc.setTitle(`${planName} — Monteringskarta (Fysisk modell)`);
  doc.setProducer('Plankan (pdf-lib)');
  doc.setCreator('Plankan');
  doc.setSubject(`Monteringskarta fysisk modell 1:${cfg.scaleDenominator}. ${CATALOG_ATTRIBUTION}`);
  doc.setCreationDate(now);
  doc.setModificationDate(now);

  // Page 1: Overview map + first slice of building table
  const page1 = doc.addPage([pageW * PT_PER_MM, pageH * PT_PER_MM]);
  const fonts1 = await embedArimoFontSet(doc, page1);
  const p = new PdfBackend(doc, page1, fonts1, pageH);

  drawAssemblyHeaderAndFooter(p, pageW, pageH, planName, frame, cfg, 1, totalPages);

  // Map container & world-to-map transform
  p.save();
  p.setFill('#FAFAF8', 1.0);
  p.setStroke('#CBD5E1', 0.3, 1.0);
  p.beginPath();
  p.rect(mapX, mapY, mapW, mapH);
  p.fill('nonzero');
  p.stroke();

  const innerPad = 14;
  const innerW = mapW - innerPad * 2;
  const innerH = mapH - innerPad * 2 - 14; // leave bottom strip for scalebar & legend
  const pxPerM = Math.min(innerW / Math.max(1, frame.widthM), innerH / Math.max(1, frame.heightM));
  const drawnW = frame.widthM * pxPerM;
  const drawnH = frame.heightM * pxPerM;
  const ox = mapX + 0.5 * (mapW - drawnW);
  const oy = mapY + innerPad + 0.5 * (innerH - drawnH);

  const toMapXY = (lx: number, ly: number): Coord2D => [
    ox + (lx + frame.widthM * 0.5) * pxPerM,
    oy + (frame.heightM * 0.5 - ly) * pxPerM,
  ];

  // Frame outline
  p.setStroke('#64748B', 0.3, 1.0);
  p.setDash([2.0, 1.5]);
  p.beginPath();
  p.rect(ox, oy, drawnW, drawnH);
  p.stroke();
  p.setDash([]);

  // Plan area bounds if known
  if (frame.planBoundsLocalM) {
    const [px0, py0, px1, py1] = frame.planBoundsLocalM;
    const [mx0, my0] = toMapXY(px0, py1);
    const [mx1, my1] = toMapXY(px1, py0);
    p.setStroke('#1E293B', 0.45, 1.0);
    p.setDash([3.5, 1.5, 0.6, 1.5]);
    p.beginPath();
    p.rect(mx0, my0, mx1 - mx0, my1 - my0);
    p.stroke();
    p.setDash([]);
  }

  // Buildings & labels
  for (const b of buildings) {
    const isProp = b.kind === 'proposal';
    const isAssumed = isBuildingAssumedHeight(b);
    const displayLabel = formatAssemblyLabel(b);
    if (isProp) {
      p.setFill('#F59E0B', 0.55);
      p.setStroke('#9A3412', 0.35, 1.0);
      p.setDash([]);
    } else if (isAssumed) {
      p.setFill('#FEF3C7', 0.85);
      p.setStroke('#D97706', 0.4, 1.0);
      p.setDash([1.6, 1.0]);
    } else {
      p.setFill('#CBD5E1', 0.75);
      p.setStroke('#475569', 0.25, 1.0);
      p.setDash([]);
    }
    p.beginPath();
    for (const ring of b.footprintLocalM) {
      const open = stripClosingRing2D(ring);
      if (open.length < 3) continue;
      const [sx0, sy0] = toMapXY(open[0][0], open[0][1]);
      p.moveTo(sx0, sy0);
      for (let i = 1; i < open.length; i++) {
        const [sxi, syi] = toMapXY(open[i][0], open[i][1]);
        p.lineTo(sxi, syi);
      }
      p.closePath();
    }
    p.fill('evenodd');
    p.stroke();
    p.setDash([]);

    // Label at representative point
    const pcPoly = b.footprintLocalM.map((r) => r.map(([x, y]): [number, number] => [x, y]));
    if (pcPoly.length > 0 && pcPoly[0].length >= 3) {
      const rep = representativePoint2D(pcPoly);
      const [lx, ly] = toMapXY(rep[0], rep[1]);
      p.setFont(6.5, { bold: true, family: 'Arimo' });
      p.drawText(displayLabel, lx, ly, {
        align: 'center',
        baseline: 'middle',
        colorHex: isProp ? '#7C2D12' : isAssumed ? '#92400E' : '#0F172A',
      });
    }
  }

  // North arrow in upper-right corner of map box (accounting for frame.rotationDeg)
  const naCx = mapX + mapW - 14;
  const naCy = mapY + 14;
  const rad = (frame.rotationDeg * Math.PI) / 180;
  const ndx = Math.sin(rad);
  const ndy = -Math.cos(rad);
  const perpX = -ndy;
  const perpY = ndx;
  const tipX = naCx + ndx * 7.5;
  const tipY = naCy + ndy * 7.5;
  const tailX = naCx - ndx * 5.5;
  const tailY = naCy - ndy * 5.5;

  p.setFill('#1E2429', 1.0);
  p.setStroke('#1E2429', 0.3, 1.0);
  p.beginPath();
  p.moveTo(tipX, tipY);
  p.lineTo(tailX + perpX * 2.4, tailY + perpY * 2.4);
  p.lineTo(naCx - ndx * 2.0, naCy - ndy * 2.0);
  p.lineTo(tailX - perpX * 2.4, tailY - perpY * 2.4);
  p.closePath();
  p.fill('nonzero');
  p.setFont(7.0, { bold: true, family: 'Arimo' });
  p.drawText('N', naCx + ndx * 10.5, naCy + ndy * 10.5, {
    align: 'center',
    baseline: 'middle',
    colorHex: '#1E2429',
  });

  // Scale bar & legend in lower strip of map box
  const sbM = chooseNiceScaleBarM(frame.widthM);
  const sbMmOnSheet = sbM * pxPerM;
  const sbModelMm = sbM * frame.mmPerM;
  const sbX = mapX + 10;
  const sbY = mapY + mapH - 10;

  p.setFill('#1E2429', 1.0);
  p.setStroke('#1E2429', 0.25, 1.0);
  p.beginPath();
  p.rect(sbX, sbY, sbMmOnSheet * 0.5, 1.8);
  p.fill('nonzero');
  p.beginPath();
  p.rect(sbX + sbMmOnSheet * 0.5, sbY, sbMmOnSheet * 0.5, 1.8);
  p.stroke();
  p.beginPath();
  p.rect(sbX, sbY, sbMmOnSheet, 1.8);
  p.stroke();
  p.setFont(6.2, { bold: false, family: 'Arimo' });
  p.drawText(`0`, sbX, sbY - 1.2, { align: 'left', baseline: 'bottom', colorHex: '#1E2429' });
  p.drawText(`${sbM} m (${sbModelMm.toFixed(0)} mm i modell)`, sbX + sbMmOnSheet, sbY - 1.2, {
    align: 'right',
    baseline: 'bottom',
    colorHex: '#1E2429',
  });

  // Compact legend right of scale bar
  const legX = mapX + 82;
  p.setFill('#F59E0B', 0.6);
  p.setStroke('#9A3412', 0.3, 1.0);
  p.setDash([]);
  p.beginPath();
  p.rect(legX, sbY - 1.0, 4.5, 3.0);
  p.fill('nonzero');
  p.stroke();
  p.drawText('P1.. Förslag', legX + 6.0, sbY + 0.5, {
    align: 'left',
    baseline: 'middle',
    colorHex: '#1E2429',
  });

  p.setFill('#CBD5E1', 0.8);
  p.setStroke('#475569', 0.25, 1.0);
  p.beginPath();
  p.rect(legX + 35, sbY - 1.0, 4.5, 3.0);
  p.fill('nonzero');
  p.stroke();
  p.drawText('B1.. Omgivning', legX + 41, sbY + 0.5, {
    align: 'left',
    baseline: 'middle',
    colorHex: '#1E2429',
  });

  p.setFill('#FEF3C7', 0.9);
  p.setStroke('#D97706', 0.35, 1.0);
  p.setDash([1.2, 0.8]);
  p.beginPath();
  p.rect(legX + 74, sbY - 1.0, 4.5, 3.0);
  p.fill('nonzero');
  p.stroke();
  p.setDash([]);
  p.drawText('* Antagen höjd', legX + 80, sbY + 0.5, {
    align: 'left',
    baseline: 'middle',
    colorHex: '#92400E',
  });
  p.restore();

  // Table on Page 1
  const assumedHeightCount = buildings.filter(isBuildingAssumedHeight).length;
  const assumedNote =
    assumedHeightCount > 0
      ? `* Antagen höjd (ej angiven i grundkarta) · ${assumedHeightCount} av ${buildings.length} byggnader har antagen höjd.`
      : `* Antagen höjd (ej angiven i grundkarta) · 0 av ${buildings.length} byggnader har antagen höjd.`;

  p.setFont(8.0, { bold: true, family: 'Arimo' });
  p.drawText(
    `BYGGNADSFÖRTECKNING (${buildings.length} st${assumedHeightCount > 0 ? `, varav ${assumedHeightCount} antagen höjd *` : ''})`,
    tblX,
    tblY,
    {
      align: 'left',
      baseline: 'top',
      colorHex: '#1E2429',
    },
  );
  let cy = drawAssemblyTableHeader(p, tblX, tblY + 5.0, tblW);
  const slice1 = buildings.slice(0, firstPageRows);
  for (let i = 0; i < slice1.length; i++) {
    cy = drawAssemblyTableRow(p, slice1[i], frame, tblX, cy, tblW, i % 2 === 1);
  }
  p.setFont(6.4, { bold: assumedHeightCount > 0, family: 'Arimo' });
  p.drawText(assumedNote, tblX, cy + 3.0, {
    align: 'left',
    baseline: 'top',
    colorHex: assumedHeightCount > 0 ? '#92400E' : '#475569',
  });
  p.flush();

  // Continuation pages if needed
  for (let pg = 1; pg < totalPages; pg++) {
    const start = firstPageRows + (pg - 1) * contPageRows;
    const chunk = buildings.slice(start, start + contPageRows);
    const pageN = doc.addPage([pageW * PT_PER_MM, pageH * PT_PER_MM]);
    const fontsN = await embedArimoFontSet(doc, pageN);
    const pN = new PdfBackend(doc, pageN, fontsN, pageH);
    drawAssemblyHeaderAndFooter(pN, pageW, pageH, planName, frame, cfg, pg + 1, totalPages);

    const contW = pageW - margin * 2;
    let cyN = drawAssemblyTableHeader(pN, margin, 28, contW);
    for (let i = 0; i < chunk.length; i++) {
      cyN = drawAssemblyTableRow(pN, chunk[i], frame, margin, cyN, contW, i % 2 === 1);
    }
    pN.setFont(6.4, { bold: assumedHeightCount > 0, family: 'Arimo' });
    pN.drawText(assumedNote, margin, cyN + 3.0, {
      align: 'left',
      baseline: 'top',
      colorHex: assumedHeightCount > 0 ? '#92400E' : '#475569',
    });
    pN.flush();
  }

  return doc.save();
}

// ---------------------------------------------------------------------------
// 4. Complete Physical Model .zip Package
// ---------------------------------------------------------------------------

function buildModelInfoText(
  input: PhysicalModelZipInput,
  sliceFiles: readonly string[],
  pavingFiles: readonly string[],
  sliceSheetCount: number,
  pavingSheetCount: number,
  workspaceWidthMm: number,
  workspaceHeightMm: number,
  warnings: readonly string[],
): string {
  const { buildings, terrainSlices, terrainMesh, pavingCutout, frame, cfg, meta } = input;
  const propCount = buildings.filter((b) => b.kind === 'proposal').length;
  const surrCount = buildings.filter((b) => b.kind === 'surrounding').length;
  const assumedCount = buildings.filter(isBuildingAssumedHeight).length;
  const terrainSpanM = Math.max(0, terrainMesh.maxZ - terrainMesh.minZ);
  const terrainModeSv =
    terrainMesh.mode === 'smooth' ? 'Slät 3D-terräng' : 'Stegad skivterräng';

  const lines = [
    '========================================================================',
    'FYSISK MODELL — EXPORTPAKET (Plankan)',
    '========================================================================',
    `Plannamn:         ${meta?.plannamn ?? 'Detaljplan'}`,
    `Kommun:           ${meta?.kommunnamn ?? '-'}`,
    `Koordinatsystem:  ${meta?.crs_plan ?? '-'} / ${meta?.crs_hojd ?? 'RH 2000'}`,
    `Skala:            1:${cfg.scaleDenominator} (1 m = ${frame.mmPerM.toFixed(3)} mm)`,
    `Modellmått:       ${frame.widthMm.toFixed(1)} × ${frame.heightMm.toFixed(1)} mm (${frame.widthM.toFixed(1)} × ${frame.heightM.toFixed(1)} m)`,
    `Arbetsyta (skär): ${workspaceWidthMm.toFixed(0)} × ${workspaceHeightMm.toFixed(0)} mm`,
    `Rotation:         ${frame.rotationDeg.toFixed(1)}°`,
    `Ekvidistans:      ${cfg.contourStepM} m -> skivtjocklek ${frame.sliceThicknessMm.toFixed(2)} mm`,
    `Terrängspann:     ${terrainMesh.minZ.toFixed(2)}–${terrainMesh.maxZ.toFixed(2)} m (spänn ${terrainSpanM.toFixed(2)} m, bas ${terrainMesh.baseZ.toFixed(2)} m, läge: ${terrainModeSv})`,
    `Frigolitskivor:   ${terrainSlices.length} skivor/nivåer (${sliceSheetCount} skärark)`,
    `Sockeldjup:       ${cfg.sockelDepthM.toFixed(1)} m`,
    `STL-utläggning:   ${cfg.stlLayoutMode === 'flat_grid' ? 'Plattlagd på Z=0 med 4 mm mellanrum (utan stödmaterial)' : 'Verklig terränghöjd'}`,
    `Byggnader:        ${propCount} förslag (P1–P${propCount}), ${surrCount} omgivande (B1–B${surrCount})`,
    `Antagen höjd:     ${assumedCount} st (saknar höjduppgift i grundkarta, markerade med *)`,
    `Papp-utskärning:  ${pavingCutout.cutPolygonsMm.length} väg-/torgytor, ${pavingCutout.curbLinesMm.length} kantstenar, ${pavingCutout.detailLinesMm.length} detaljer (${pavingSheetCount} skärark)`,
    '',
    'INNEHÅLL I PAKETET:',
    '- hus_forslag.stl               3D-utskrift föreslagna byggnader (mm, binär STL)',
    '- hus_omgivning.stl             3D-utskrift omgivande byggnader (mm, binär STL)',
    '- hus_alla.obj (+ .mtl)         Alla byggnader med materialgrupper (mm)',
    ...sliceFiles.map(
      (f) => `- ${f.padEnd(28, ' ')}  Laserskärning frigolitskivor ($INSUNITS=4 mm: CUT, SCORE_NEXT, SCORE_HUS, LABEL)`,
    ),
    '- mark_3d_terrang.stl           Vattentät 3D-terrängmesh för 3D-utskrift/CNC (mm, botten Z=0)',
    ...pavingFiles.map(
      (f) => `- ${f.padEnd(28, ' ')}  Laserskärning/fräsning papp ($INSUNITS=4 mm: CUT, MILL_KANTSTEN, MILL_DETALJ, REF)`,
    ),
    '- vag_hordgjort_papp_1_1.pdf    1:1 mm skärmall för utskrift (100 % skala)',
    '- hus_monteringskarta.pdf       Numrerad översiktskarta P1–Pn / B1–Bn (* = antagen höjd) + tabell',
    '- 00_modellinfo.txt             Denna sammanfattning (UTF-8)',
    ...(warnings.length > 0 ? ['', 'VARNINGAR:', ...warnings.map((w) => `- ${w}`)] : []),
    '',
    'FYSISK MODELL — EJ JURIDISKT BINDANDE',
    CATALOG_ATTRIBUTION,
    '',
  ];
  return lines.join('\n');
}

/**
 * Packages all physical model deliverables (binary STLs, OBJ+MTL, foam-board DXF/SVG sheets,
 * cardboard DXF/SVG sheets & 1:1 PDF, assembly key PDF, and README) into a single `.zip` buffer.
 */
export async function exportPhysicalModelZip(input: PhysicalModelZipInput): Promise<Uint8Array> {
  const { buildings, terrainSlices, terrainMesh, pavingCutout, frame, cfg, meta, workspace } = input;

  const proposalStl = exportPhysicalBuildingsToBinaryStl(buildings, cfg, 'proposal');
  const surroundingStl = exportPhysicalBuildingsToBinaryStl(buildings, cfg, 'surrounding');
  const terrainStl = exportTerrainMeshToBinaryStl(terrainMesh, cfg);
  const objRes = exportPhysicalBuildingsToObj(buildings, cfg, {
    kindFilter: 'all',
    objFilename: 'hus_alla.obj',
    mtlFilename: 'hus_alla.mtl',
  });

  const slicesDxf = exportTerrainSlicesPaginatedDxf(terrainSlices, frame, { workspace });
  const slicesSvg = exportTerrainSlicesPaginatedSvg(terrainSlices, frame, { workspace });

  const pavingDxf = exportPavingCardboardPaginatedDxf(pavingCutout, frame, { workspace });
  const pavingSvg = exportPavingCardboardPaginatedSvg(pavingCutout, frame, { workspace });

  const [pavingPdf, assemblyPdf] = await Promise.all([
    exportPavingCardboardPdf(pavingCutout, frame),
    exportAssemblyKeyPdf(buildings, frame, cfg, meta),
  ]);

  const ws = resolveModelWorkspace(workspace);
  const assumedCount = buildings.filter(isBuildingAssumedHeight).length;
  const derivedWarnings: string[] = [];
  if (assumedCount > 0) {
    derivedWarnings.push(
      `${assumedCount} omgivande byggnad(er) saknar höjduppgift i grundkartan och använder antagen höjd (markerade med * i hus_monteringskarta.pdf).`,
    );
  }
  if (terrainSlices.length === 0 && cfg.terrainMode === 'stepped') {
    derivedWarnings.push(
      'Inga frigolitskivor genererades (saknar terrängdata eller överskred maxgränsen för skivor).',
    );
  }
  const warnings = Array.from(
    new Set(
      [...(input.warnings ?? []), slicesDxf.warning, pavingDxf.warning, ...derivedWarnings].filter(
        (w): w is string => Boolean(w && w.trim().length > 0),
      ),
    ),
  );
  const sliceFileNames = [
    ...slicesDxf.sheets.map((s) => s.filename),
    ...slicesSvg.sheets.map((s) => s.filename),
  ];
  const pavingFileNames = [
    ...pavingDxf.sheets.map((s) => s.filename),
    ...pavingSvg.sheets.map((s) => s.filename),
  ];

  const infoTxt = buildModelInfoText(
    input,
    sliceFileNames,
    pavingFileNames,
    slicesDxf.sheets.length,
    pavingDxf.sheets.length,
    ws.widthMm,
    ws.heightMm,
    warnings,
  );

  const entries: Record<string, Uint8Array> = {
    '00_modellinfo.txt': strToU8(infoTxt),
    'hus_forslag.stl': proposalStl,
    'hus_omgivning.stl': surroundingStl,
    'hus_alla.obj': strToU8(objRes.obj),
    'hus_alla.mtl': strToU8(objRes.mtl),
    'mark_3d_terrang.stl': terrainStl,
    'vag_hordgjort_papp_1_1.pdf': pavingPdf,
    'hus_monteringskarta.pdf': assemblyPdf,
  };

  for (const s of slicesDxf.sheets) {
    entries[s.filename] = strToU8(s.content);
  }
  for (const s of slicesSvg.sheets) {
    entries[s.filename] = strToU8(s.content);
  }
  for (const s of pavingDxf.sheets) {
    entries[s.filename] = strToU8(s.content);
  }
  for (const s of pavingSvg.sheets) {
    entries[s.filename] = strToU8(s.content);
  }

  return zipSync(entries, { level: 6 });
}
