/**
 * Model cutting workspace presets, slice sheet pagination, and cutout fit checks.
 */

import type { ModelFrame } from '../pm/types';
import {
  MODEL_WORKSPACE_PRESETS,
  type CutoutWorkspaceCheckResult,
  type ModelWorkspacePresetId,
  type ModelWorkspaceSpec,
  type PaginatedSliceSheet,
  type SheetSlicePlacement,
  type TerrainSliceLevel,
  type WorkspacePaginationResult,
} from './types';

export function resolveModelWorkspace(
  spec?: Partial<ModelWorkspaceSpec> | ModelWorkspacePresetId,
): Required<ModelWorkspaceSpec> {
  if (typeof spec === 'string') {
    const preset =
      spec !== 'custom' ? MODEL_WORKSPACE_PRESETS[spec] : MODEL_WORKSPACE_PRESETS['900x600'];
    return {
      presetId: preset.id,
      widthMm: preset.widthMm,
      heightMm: preset.heightMm,
      marginMm: 10,
      gapMm: 12,
    };
  }
  const presetId: ModelWorkspacePresetId = spec?.presetId ?? '900x600';
  const basePreset =
    presetId !== 'custom' ? MODEL_WORKSPACE_PRESETS[presetId] : MODEL_WORKSPACE_PRESETS['900x600'];
  const widthMm =
    spec?.widthMm !== undefined && Number.isFinite(spec.widthMm) && spec.widthMm > 20
      ? spec.widthMm
      : basePreset.widthMm;
  const heightMm =
    spec?.heightMm !== undefined && Number.isFinite(spec.heightMm) && spec.heightMm > 20
      ? spec.heightMm
      : basePreset.heightMm;
  const marginMm =
    spec?.marginMm !== undefined && Number.isFinite(spec.marginMm) && spec.marginMm >= 0
      ? spec.marginMm
      : 10;
  const gapMm =
    spec?.gapMm !== undefined && Number.isFinite(spec.gapMm) && spec.gapMm >= 0
      ? spec.gapMm
      : 12;
  return {
    presetId,
    widthMm,
    heightMm,
    marginMm,
    gapMm,
  };
}

export function paginateTerrainSlicesToSheets(
  slices: readonly TerrainSliceLevel[],
  frame: ModelFrame,
  workspace?: Partial<ModelWorkspaceSpec> | ModelWorkspacePresetId,
): WorkspacePaginationResult {
  const ws = resolveModelWorkspace(workspace);
  const usableW = Math.max(10, ws.widthMm - 2 * ws.marginMm);
  const usableH = Math.max(10, ws.heightMm - 2 * ws.marginMm);
  const sliceW = Math.max(1, frame.widthMm);
  const sliceH = Math.max(1, frame.heightMm);

  const oversizedParts: string[] = [];
  const fits = sliceW <= usableW + 1e-6 && sliceH <= usableH + 1e-6;
  if (!fits && slices.length > 0) {
    oversizedParts.push(
      `Terrängskiva (${sliceW.toFixed(1)} × ${sliceH.toFixed(1)} mm) överskrider arbetsyta (${usableW.toFixed(0)} × ${usableH.toFixed(0)} mm effektiv yta)`,
    );
  }

  if (slices.length === 0) {
    return {
      workspaceWidthMm: ws.widthMm,
      workspaceHeightMm: ws.heightMm,
      marginMm: ws.marginMm,
      sheets: [
        {
          sheetIndex: 0,
          sheetNumber: 1,
          widthMm: ws.widthMm,
          heightMm: ws.heightMm,
          placements: [],
        },
      ],
      oversizedParts,
      warning: null,
    };
  }

  const cols = fits ? Math.max(1, Math.floor((usableW + ws.gapMm) / (sliceW + ws.gapMm))) : 1;
  const rows = fits ? Math.max(1, Math.floor((usableH + ws.gapMm) / (sliceH + ws.gapMm))) : 1;
  const perSheet = cols * rows;

  const sheets: PaginatedSliceSheet[] = [];
  for (let start = 0; start < slices.length; start += perSheet) {
    const chunk = slices.slice(start, start + perSheet);
    const rowsUsed = Math.ceil(chunk.length / cols);
    const sheetIdx = sheets.length;
    const sheetWidthMm = fits ? ws.widthMm : Math.max(ws.widthMm, sliceW + 2 * ws.marginMm);
    const sheetHeightMm = fits ? ws.heightMm : Math.max(ws.heightMm, sliceH + 2 * ws.marginMm);

    const placements: SheetSlicePlacement[] = chunk.map((slice, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const oxMm = ws.marginMm + col * (sliceW + ws.gapMm);
      const oyMm = ws.marginMm + (rowsUsed - 1 - row) * (sliceH + ws.gapMm);
      const topYMm = ws.marginMm + row * (sliceH + ws.gapMm);
      return { slice, oxMm, oyMm, topYMm };
    });

    sheets.push({
      sheetIndex: sheetIdx,
      sheetNumber: sheetIdx + 1,
      widthMm: sheetWidthMm,
      heightMm: sheetHeightMm,
      placements,
    });
  }

  const warning =
    oversizedParts.length > 0
      ? `En eller flera skivor (${sliceW.toFixed(0)} × ${sliceH.toFixed(0)} mm) är större än vald arbetsyta (${ws.widthMm} × ${ws.heightMm} mm). Välj en mindre skala eller en delad modell.`
      : null;

  return {
    workspaceWidthMm: ws.widthMm,
    workspaceHeightMm: ws.heightMm,
    marginMm: ws.marginMm,
    sheets,
    oversizedParts,
    warning,
  };
}

export function checkCutoutFitsWorkspace(
  partLabel: string,
  widthMm: number,
  heightMm: number,
  workspace?: Partial<ModelWorkspaceSpec> | ModelWorkspacePresetId,
): CutoutWorkspaceCheckResult {
  const ws = resolveModelWorkspace(workspace);
  const usableW = Math.max(10, ws.widthMm - 2 * ws.marginMm);
  const usableH = Math.max(10, ws.heightMm - 2 * ws.marginMm);
  const fits = widthMm <= usableW + 1e-6 && heightMm <= usableH + 1e-6;
  const oversizedParts = fits
    ? []
    : [
        `${partLabel} (${widthMm.toFixed(1)} × ${heightMm.toFixed(1)} mm) överskrider arbetsyta (${usableW.toFixed(0)} × ${usableH.toFixed(0)} mm effektiv yta)`,
      ];
  const warning = fits
    ? null
    : `${partLabel} (${widthMm.toFixed(0)} × ${heightMm.toFixed(0)} mm) får inte plats i vald arbetsyta (${ws.widthMm} × ${ws.heightMm} mm). Välj en mindre skala eller en delad modell.`;
  return {
    fits,
    workspaceWidthMm: ws.widthMm,
    workspaceHeightMm: ws.heightMm,
    marginMm: ws.marginMm,
    oversizedParts,
    warning,
  };
}
