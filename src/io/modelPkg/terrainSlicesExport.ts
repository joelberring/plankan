/**
 * 1 m Terrain Foam-Board Contour Slices DXF & SVG exporters (including paginated sheets).
 */

import { CATALOG_ATTRIBUTION } from '../../engine/catalog';
import type { ModelFrame } from '../../engine/physicalModel';
import {
  paginateTerrainSlicesToSheets,
  type ModelWorkspacePresetId,
  type ModelWorkspaceSpec,
  type PaginatedSliceSheet,
  type TerrainSliceLevel,
} from '../../engine/terrainSlices';
import {
  assembleMmDxf,
  emitLwPolyline,
  emitPolygonMm,
  emitTextMm,
  fmtNum,
  formatSheetNumber,
  MmDxfWriter,
  polygonToSvgPathD,
  xmlEscape,
} from './dxfWriter';
import {
  MODEL_DXF_LAYER_CUT,
  MODEL_DXF_LAYER_LABEL,
  MODEL_DXF_LAYER_SCORE_HUS,
  MODEL_DXF_LAYER_SCORE_NEXT,
  type PaginatedExportResult,
  type PaginatedSheetFile,
  type TerrainSlicesExportOptions,
} from './types';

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
