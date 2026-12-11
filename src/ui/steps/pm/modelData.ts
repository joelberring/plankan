import { createElement } from 'lucide';
import {
  buildPavingCardboardCutout,
  buildPhysicalModelBuildings,
  buildTerrainDemGrid,
  buildTerrainMesh3d,
  checkCutoutFitsWorkspace,
  computeEstimatedSliceCount,
  computeModelFrame,
  extractGkBuildingFeatures,
  extractTerrainSlicesWithStatus,
  listSurroundingBuildingSummaries,
  MAX_RECOMMENDED_SLICES,
  paginateTerrainSlicesToSheets,
  resolveModelWorkspace,
  type EngineFeature,
  type ModelWorkspacePresetId,
  type ModelWorkspaceSpec,
  type PhysicalModelConfig,
  type PlanProject,
  type ShadowOverrides,
  type SliceLimitExceededInfo,
  type TerrainSliceLevel,
} from '../../../engine';
import type { SolstudieOverridesRecord } from '../../../io/draftStore';
import type { GrundkartaLayerRenderItem } from '../../../render/mapView';
import type { ComputedModelData, SheetFitResult } from './types';

export function fitSheetCanvasToViewport(
  canvas: HTMLElement,
  viewport: HTMLElement,
  pageWMm: number,
  pageHMm: number,
  padPx = 0,
): SheetFitResult {
  const safeW = Math.max(1, pageWMm);
  const safeH = Math.max(1, pageHMm);

  let padLeft = 0;
  let padRight = 0;
  let padTop = 0;
  let padBottom = 0;
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const cs = window.getComputedStyle(viewport);
    padLeft = parseFloat(cs.paddingLeft) || 0;
    padRight = parseFloat(cs.paddingRight) || 0;
    padTop = parseFloat(cs.paddingTop) || 0;
    padBottom = parseFloat(cs.paddingBottom) || 0;
  }

  const extraPad = Math.max(0, padPx);
  const clientW = viewport.clientWidth;
  const clientH = viewport.clientHeight;
  const availW =
    clientW > 0
      ? Math.max(40, clientW - padLeft - padRight - extraPad * 2)
      : Math.max(120, 860 - extraPad * 2);
  const availH =
    clientH > 0
      ? Math.max(40, clientH - padTop - padBottom - extraPad * 2)
      : Math.max(120, 560 - extraPad * 2);

  const cssPxPerMm = Math.min(availW / safeW, availH / safeH);
  const cssW = Math.max(1, Math.floor(safeW * cssPxPerMm));
  const cssH = Math.max(1, Math.floor(safeH * cssPxPerMm));

  canvas.style.aspectRatio = `${safeW} / ${safeH}`;
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  canvas.style.objectFit = 'contain';

  return { cssPxPerMm, cssW, cssH };
}

const WORKSPACE_STORAGE_PREFIX = 'plankan_pm_workspace_v1_';
const workspaceMemoryStore = new Map<string, ModelWorkspaceSpec>();

function getWorkspaceStorageKey(planKey: string): string {
  return `${WORKSPACE_STORAGE_PREFIX}${planKey || 'default'}`;
}

export function normalizeWorkspaceSpec(
  raw: Partial<ModelWorkspaceSpec> | ModelWorkspacePresetId | undefined | null,
): ModelWorkspaceSpec {
  const resolved = resolveModelWorkspace(raw ?? undefined);
  return {
    presetId: resolved.presetId,
    widthMm: resolved.widthMm,
    heightMm: resolved.heightMm,
  };
}

export function loadPersistedWorkspace(planKey: string): ModelWorkspaceSpec {
  const mem = workspaceMemoryStore.get(planKey);
  if (mem) return normalizeWorkspaceSpec(mem);
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(getWorkspaceStorageKey(planKey));
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ModelWorkspaceSpec>;
        const norm = normalizeWorkspaceSpec(parsed);
        workspaceMemoryStore.set(planKey, norm);
        return norm;
      }
    } catch {
      // Ignore storage errors in restricted environments
    }
  }
  return normalizeWorkspaceSpec('900x600');
}

export function savePersistedWorkspace(planKey: string, spec: ModelWorkspaceSpec): void {
  const norm = normalizeWorkspaceSpec(spec);
  workspaceMemoryStore.set(planKey, norm);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(getWorkspaceStorageKey(planKey), JSON.stringify(norm));
    } catch {
      // Ignore storage errors in restricted environments
    }
  }
}

export function makePmIcon(iconNode: Parameters<typeof createElement>[0]): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', '15');
  el.setAttribute('height', '15');
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export function slugifyLayer(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[åä]/g, 'a')
      .replace(/ö/g, 'o')
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'layer'
  );
}

export function toShadowOverrides(sol: SolstudieOverridesRecord): ShadowOverrides {
  return {
    defaultExistingHeightM: sol.defaultExistingHeightM,
    buildingHeightById: sol.buildingHeightById,
    demolishedBuildingIds: sol.demolishedBuildingIds,
  };
}

function collectContourAndPointFeatures(gkItems: readonly GrundkartaLayerRenderItem[]): {
  readonly contourFeatures: EngineFeature[];
  readonly pointFeatures: EngineFeature[];
  readonly allVisibleFeatures: EngineFeature[];
} {
  const contourFeatures: EngineFeature[] = [];
  const pointFeatures: EngineFeature[] = [];
  const allVisibleFeatures: EngineFeature[] = [];

  for (const item of gkItems) {
    if (!item.visible || item.opacity <= 0) continue;
    const tableLower = item.tableName.trim().toLowerCase();
    const isExplicitElevTable =
      tableLower === 'gk_hojdkurvor' ||
      tableLower === 'gk_hojd' ||
      tableLower === 'gk_hojd_punkt' ||
      tableLower === 'gk_markhojd';

    for (const f of item.features) {
      allVisibleFeatures.push(f);
      const feat: EngineFeature =
        f.properties.table_name !== undefined
          ? f
          : { ...f, properties: { ...f.properties, table_name: item.tableName } };
      const layer = String(feat.properties.dxf_layer ?? feat.properties.layer ?? '').toLowerCase();
      const sym = String(feat.properties.symbol_typ ?? '').trim().toLowerCase();
      const isPointGeom = feat.geometry?.type === 'Point' || feat.geometry?.type === 'MultiPoint';

      const isContourLayer =
        tableLower === 'gk_hojdkurvor' ||
        isExplicitElevTable ||
        (!isPointGeom &&
          /hojdkurv|höjdkurv|indexkurv|stodkurv|hjalpkurv|contour|\bkurva\b/.test(layer));
      const isExplicitPointElevLayer =
        isExplicitElevTable ||
        sym === 'hojd_rh2000' ||
        sym === 'hojdpunkt' ||
        sym === 'plus_hojd' ||
        /hojdkurv|höjdkurv|markhojd|markhöjd|hojdpunkt|höjdpunkt|hojdangivelse|höjdangivelse|rh2000|\bhojd\b|\bhöjd\b/.test(
          layer,
        );

      if (isContourLayer) {
        contourFeatures.push(feat);
      }
      // Never supply gk_ovrigt or unclassified non-elevation free-text attributes as elevation spot points
      if (isExplicitPointElevLayer) {
        pointFeatures.push(feat);
      }
    }
  }
  return { contourFeatures, pointFeatures, allVisibleFeatures };
}

export function computeAllModelData(
  project: PlanProject,
  gkItems: readonly GrundkartaLayerRenderItem[],
  cfg: PhysicalModelConfig,
  solOverrides: SolstudieOverridesRecord,
  workspace: ModelWorkspaceSpec,
): ComputedModelData {
  const { contourFeatures, pointFeatures, allVisibleFeatures } =
    collectContourAndPointFeatures(gkItems);
  const gkBuildingFeatures = extractGkBuildingFeatures(gkItems, project.layers);
  const frame = computeModelFrame(project.layers, cfg, [
    ...gkBuildingFeatures,
    ...allVisibleFeatures,
  ]);
  const terrainGrid = buildTerrainDemGrid(
    project.layers,
    contourFeatures,
    pointFeatures,
    frame,
  );
  const terrainMesh = buildTerrainMesh3d(terrainGrid, cfg, cfg.terrainMode);
  const shadowOv = toShadowOverrides(solOverrides);
  const buildings = buildPhysicalModelBuildings(
    project.layers,
    gkBuildingFeatures,
    terrainGrid,
    cfg,
    shadowOv,
  );

  let slices: readonly TerrainSliceLevel[] = [];
  let sliceLimitExceeded: SliceLimitExceededInfo | null = null;
  if (cfg.terrainMode === 'stepped') {
    const sliceRes = extractTerrainSlicesWithStatus(terrainGrid, cfg, buildings);
    slices = sliceRes.slices;
    sliceLimitExceeded = sliceRes.sliceLimitExceeded;
  } else {
    const est = computeEstimatedSliceCount(terrainGrid.minZ, terrainGrid.maxZ, cfg.contourStepM);
    if (est <= MAX_RECOMMENDED_SLICES) {
      slices = extractTerrainSlicesWithStatus(terrainGrid, cfg, buildings).slices;
    }
  }

  const slicePagination = paginateTerrainSlicesToSheets(slices, frame, workspace);

  const summaries = listSurroundingBuildingSummaries(
    gkBuildingFeatures,
    frame,
    cfg,
    shadowOv,
  );
  const cutout = buildPavingCardboardCutout(
    project.layers,
    allVisibleFeatures,
    buildings,
    frame,
    cfg,
  );
  const pavingFit = checkCutoutFitsWorkspace(
    'Papp & fräs',
    cutout.frameWidthMm,
    cutout.frameHeightMm,
    workspace,
  );
  const oversizedParts = [...slicePagination.oversizedParts, ...pavingFit.oversizedParts];
  return {
    frame,
    terrainGrid,
    terrainMesh,
    slices,
    sliceLimitExceeded,
    slicePagination,
    pavingFit,
    oversizedParts,
    buildings,
    summaries,
    cutout,
    gkBuildingFeatures,
  };
}
