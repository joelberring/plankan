import earcut from 'earcut';
import {
  Archive,
  Box,
  FileCode2,
  FileDown,
  Layers,
  RotateCcw,
  Scissors,
  createElement,
} from 'lucide';
import {
  AmbientLight,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  Line,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  PCFSoftShadowMap,
  PerspectiveCamera,
  Raycaster,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  buildPavingCardboardCutout,
  buildPhysicalModelBuildings,
  buildTerrainDemGrid,
  buildTerrainMesh3d,
  checkCutoutFitsWorkspace,
  classifyCardboardSourceLayer,
  clipPolylineToModelFrame,
  computeEstimatedSliceCount,
  computeModelFrame,
  createDefaultPhysicalModelConfig,
  extractGkBuildingFeatures,
  extractPolygons2D,
  extractTerrainSlicesWithStatus,
  formatera,
  listSurroundingBuildingSummaries,
  localMToSheetMm,
  MAX_RECOMMENDED_SLICES,
  MODEL_WORKSPACE_PRESETS,
  paginateTerrainSlicesToSheets,
  resolveModelWorkspace,
  type CardboardLayerCategory,
  type Coord2D,
  type Coord3D,
  type CutoutWorkspaceCheckResult,
  type EngineFeature,
  type ModelFrame,
  type ModelWorkspacePresetId,
  type ModelWorkspaceSpec,
  type PavingCardboardCutout,
  type PhysicalModelBuildingMesh,
  type PhysicalModelConfig,
  type PlanMetadata,
  type PlanProject,
  type Polygon2D,
  type Polygon3D,
  type RidgeMode,
  type ShadowOverrides,
  type SliceLimitExceededInfo,
  type SurroundingBuildingOverride,
  type SurroundingBuildingSummary,
  type SurroundingRoofForm,
  type TerrainDemGrid,
  type TerrainMesh3D,
  type TerrainSliceLevel,
  type WorkspacePaginationResult,
} from '../../engine';
import type { SolstudieOverridesRecord } from '../../io/draftStore';
import { saveBinaryFile } from '../../io/files';
import {
  exportAssemblyKeyPdf,
  exportPavingCardboardDxf,
  exportPavingCardboardPdf,
  exportPavingCardboardSvg,
  exportPhysicalModelZip,
  exportTerrainSlicesDxf,
  exportTerrainSlicesSvg,
} from '../../io/modelPackageExport';
import type { GrundkartaLayerRenderItem } from '../../render/mapView';
import {
  exportPhysicalBuildingsToBinaryStl,
  exportTerrainMeshToBinaryStl,
} from '../../three/stlExport';
import { I18N_SV } from '../i18n-sv';

export type PhysicalModelSubViewId = '3d' | 'slices' | 'paving';

export interface SheetFitResult {
  readonly cssPxPerMm: number;
  readonly cssW: number;
  readonly cssH: number;
}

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

export interface PhysicalModelViewContext {
  readonly stageEl: HTMLElement;
  readonly railEl: HTMLElement;
  readonly panelEl: HTMLElement;
  readonly stageNodesPrefix: readonly HTMLElement[];
  readonly emptyGuidanceBanner?: HTMLElement | null;
  readonly project: PlanProject;
  readonly metadata: PlanMetadata | null;
  readonly gkItems: readonly GrundkartaLayerRenderItem[];
  readonly baseName: string;
  readonly config: PhysicalModelConfig;
  readonly solOverrides: SolstudieOverridesRecord;
  readonly bindCardClearance: (card: HTMLElement, onPanelToggled?: () => void) => void;
  readonly onConfigChanged: (next: PhysicalModelConfig) => void;
  readonly onSolOverridesChanged: (next: SolstudieOverridesRecord) => void;
  readonly onFeedback: (fb: { kind: 'ok' | 'err'; message: string } | null) => void;
}

export interface PhysicalModelViewHandle {
  dispose(): void;
}

interface ComputedModelData {
  readonly frame: ModelFrame;
  readonly terrainGrid: TerrainDemGrid;
  readonly terrainMesh: TerrainMesh3D;
  readonly slices: readonly TerrainSliceLevel[];
  readonly sliceLimitExceeded: SliceLimitExceededInfo | null;
  readonly slicePagination: WorkspacePaginationResult;
  readonly pavingFit: CutoutWorkspaceCheckResult;
  readonly oversizedParts: readonly string[];
  readonly buildings: readonly PhysicalModelBuildingMesh[];
  readonly summaries: readonly SurroundingBuildingSummary[];
  readonly cutout: PavingCardboardCutout;
  readonly gkBuildingFeatures: readonly EngineFeature[];
}

const WORKSPACE_STORAGE_PREFIX = 'plankan_pm_workspace_v1_';
const workspaceMemoryStore = new Map<string, ModelWorkspaceSpec>();

function getWorkspaceStorageKey(planKey: string): string {
  return `${WORKSPACE_STORAGE_PREFIX}${planKey || 'default'}`;
}

function normalizeWorkspaceSpec(
  raw: Partial<ModelWorkspaceSpec> | ModelWorkspacePresetId | undefined | null,
): ModelWorkspaceSpec {
  const resolved = resolveModelWorkspace(raw ?? undefined);
  return {
    presetId: resolved.presetId,
    widthMm: resolved.widthMm,
    heightMm: resolved.heightMm,
  };
}

function loadPersistedWorkspace(planKey: string): ModelWorkspaceSpec {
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

function savePersistedWorkspace(planKey: string, spec: ModelWorkspaceSpec): void {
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

function makeIcon(iconNode: Parameters<typeof createElement>[0]): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', '15');
  el.setAttribute('height', '15');
  el.setAttribute('aria-hidden', 'true');
  return el;
}

function slugifyLayer(name: string): string {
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

function toShadowOverrides(sol: SolstudieOverridesRecord): ShadowOverrides {
  return {
    defaultExistingHeightM: sol.defaultExistingHeightM,
    buildingHeightById: sol.buildingHeightById,
    demolishedBuildingIds: sol.demolishedBuildingIds,
  };
}

function stripClosingPt3(ring: readonly Coord3D[]): Coord3D[] {
  if (ring.length < 2) return [...ring];
  const f = ring[0];
  const l = ring[ring.length - 1];
  if (
    Math.abs(f[0] - l[0]) <= 1e-9 &&
    Math.abs(f[1] - l[1]) <= 1e-9 &&
    Math.abs(f[2] - l[2]) <= 1e-9
  ) {
    return ring.slice(0, ring.length - 1);
  }
  return [...ring];
}

function computeNewellNormal(ring: readonly Coord3D[]): Coord3D {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const len = Math.hypot(nx, ny, nz);
  return len > 1e-9 ? [nx / len, ny / len, nz / len] : [0, 0, 1];
}

function triangulatePoly3(poly: Polygon3D): Array<readonly [Coord3D, Coord3D, Coord3D]> {
  const outer = stripClosingPt3(poly[0] ?? []);
  if (outer.length < 3) return [];
  const holes = poly.slice(1).map((r) => stripClosingPt3(r)).filter((r) => r.length >= 3);

  const pts: Coord3D[] = [...outer];
  const holeIdx: number[] = [];
  for (const h of holes) {
    holeIdx.push(pts.length);
    pts.push(...h);
  }

  const normal = computeNewellNormal(outer);
  const flat2d: number[] = [];
  if (Math.abs(normal[2]) < 0.15) {
    const ox = outer[0][0];
    const oy = outer[0][1];
    let ux = 1;
    let uy = 0;
    for (let i = 1; i < outer.length; i++) {
      const dx = outer[i][0] - ox;
      const dy = outer[i][1] - oy;
      const d = Math.hypot(dx, dy);
      if (d > 1e-6) {
        ux = dx / d;
        uy = dy / d;
        break;
      }
    }
    for (const p of pts) {
      flat2d.push((p[0] - ox) * ux + (p[1] - oy) * uy, p[2]);
    }
  } else {
    for (const p of pts) {
      flat2d.push(p[0], p[1]);
    }
  }

  const idx = earcut(flat2d, holeIdx.length > 0 ? holeIdx : undefined, 2);
  const tris: Array<readonly [Coord3D, Coord3D, Coord3D]> = [];
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const a = pts[idx[i]];
    const b = pts[idx[i + 1]];
    const c = pts[idx[i + 2]];
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const acx = c[0] - a[0];
    const acy = c[1] - a[1];
    const acz = c[2] - a[2];
    const cx = aby * acz - abz * acy;
    const cy = abz * acx - abx * acz;
    const cz = abx * acy - aby * acx;
    const dot = cx * normal[0] + cy * normal[1] + cz * normal[2];
    if (dot < 0) {
      tris.push([a, c, b]);
    } else {
      tris.push([a, b, c]);
    }
  }
  return tris;
}

function buildPolysBufferGeometry(
  polys: readonly Polygon3D[],
  centerZ: number,
): BufferGeometry | null {
  const positions: number[] = [];
  for (const poly of polys) {
    for (const [a, b, c] of triangulatePoly3(poly)) {
      positions.push(
        a[0],
        a[2] - centerZ,
        -a[1],
        b[0],
        b[2] - centerZ,
        -b[1],
        c[0],
        c[2] - centerZ,
        -c[1],
      );
    }
  }
  if (positions.length === 0) return null;
  const geom = new BufferGeometry();
  geom.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geom.computeVertexNormals();
  return geom;
}

function buildTerrainBufferGeometry(
  mesh: TerrainMesh3D,
  centerZ: number,
): BufferGeometry | null {
  if (mesh.triangleCount === 0 || mesh.positionsM.length === 0) return null;
  const n = mesh.positionsM.length;
  const pos = new Float32Array(n);
  const norm = new Float32Array(n);
  for (let i = 0; i + 2 < n; i += 3) {
    pos[i] = mesh.positionsM[i];
    pos[i + 1] = mesh.positionsM[i + 2] - centerZ;
    pos[i + 2] = -mesh.positionsM[i + 1];

    norm[i] = mesh.normalsM[i];
    norm[i + 1] = mesh.normalsM[i + 2];
    norm[i + 2] = -mesh.normalsM[i + 1];
  }
  const geom = new BufferGeometry();
  geom.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geom.setAttribute('normal', new Float32BufferAttribute(norm, 3));
  return geom;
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

function computeAllModelData(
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

function tracePoly2DRingsOnCanvas(
  ctx: CanvasRenderingContext2D,
  polys: readonly Polygon2D[],
  toPx: (xMm: number, yMm: number) => readonly [number, number],
): void {
  ctx.beginPath();
  for (const poly of polys) {
    for (const ring of poly) {
      if (ring.length < 2) continue;
      const [x0, y0] = toPx(ring[0][0], ring[0][1]);
      ctx.moveTo(x0, y0);
      for (let i = 1; i < ring.length; i++) {
        const [xi, yi] = toPx(ring[i][0], ring[i][1]);
        ctx.lineTo(xi, yi);
      }
      ctx.closePath();
    }
  }
}

function drawSlicesCanvas(
  canvas: HTMLCanvasElement,
  data: ComputedModelData,
  selectedLevel: number | 'all',
  cfg: PhysicalModelConfig,
): void {
  const parent = canvas.parentElement;
  const rectW = Math.max(120, Math.floor(parent?.clientWidth || 860));
  const rectH = Math.max(120, Math.floor(parent?.clientHeight || 560));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(rectW * dpr);
  canvas.height = Math.round(rectH * dpr);
  if (parent) {
    fitSheetCanvasToViewport(canvas, parent, rectW, rectH, 0);
  } else {
    canvas.style.aspectRatio = `${rectW} / ${rectH}`;
    canvas.style.width = `${rectW}px`;
    canvas.style.height = `${rectH}px`;
    canvas.style.objectFit = 'contain';
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, rectW, rectH);

  const { slices, frame } = data;
  canvas.dataset.sliceCount = String(slices.length);
  canvas.dataset.sliceThicknessMm = formatera(frame.sliceThicknessMm, 1);
  canvas.dataset.activeLevel = String(selectedLevel);

  const drawSingleSlice = (
    slice: TerrainSliceLevel,
    boxX: number,
    boxY: number,
    boxW: number,
    boxH: number,
    showRuler: boolean,
  ): void => {
    const padL = showRuler ? 34 : 8;
    const padT = showRuler ? 24 : 22;
    const padR = 10;
    const padB = 10;
    const availW = Math.max(20, boxW - padL - padR);
    const availH = Math.max(20, boxH - padT - padB);
    const sc = Math.min(availW / Math.max(1, frame.widthMm), availH / Math.max(1, frame.heightMm));
    const sheetW = frame.widthMm * sc;
    const sheetH = frame.heightMm * sc;
    const ox = boxX + padL + (availW - sheetW) * 0.5;
    const oy = boxY + padT + (availH - sheetH) * 0.5;

    const toPx = (xMm: number, yMm: number): readonly [number, number] => [
      ox + xMm * sc,
      oy + (frame.heightMm - yMm) * sc,
    ];

    // Sheet background & border
    ctx.fillStyle = '#FAFAFA';
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1;
    ctx.fillRect(ox, oy, sheetW, sheetH);
    ctx.strokeRect(ox, oy, sheetW, sheetH);

    // Header label
    ctx.fillStyle = '#181A1C';
    ctx.font = '600 11.5px "Public Sans", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    const zSign = slice.zLevelM >= 0 ? '+' : '';
    ctx.fillText(
      `Skiva #${slice.sliceIndex + 1} · ${zSign}${formatera(slice.zLevelM, 1)} m · ${formatera(slice.thicknessMm, 1)} mm`,
      ox,
      oy - 4,
    );

    if (showRuler) {
      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.fillStyle = '#525C65';
      const stepMm = frame.widthMm > 400 ? 100 : 50;
      for (let m = 0; m <= frame.widthMm + 0.1; m += stepMm) {
        const rx = ox + m * sc;
        ctx.beginPath();
        ctx.moveTo(rx, oy + sheetH);
        ctx.lineTo(rx, oy + sheetH + 4);
        ctx.strokeStyle = '#94A3B8';
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(`${Math.round(m)}`, rx, oy + sheetH + 5);
      }
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (let m = 0; m <= frame.heightMm + 0.1; m += stepMm) {
        const ry = oy + (frame.heightMm - m) * sc;
        ctx.beginPath();
        ctx.moveTo(ox - 4, ry);
        ctx.lineTo(ox, ry);
        ctx.strokeStyle = '#94A3B8';
        ctx.stroke();
        ctx.fillText(`${Math.round(m)}`, ox - 6, ry);
      }
    }

    // Registration marks
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 0.8;
    for (const [rmx, rmy] of slice.registrationMarksMm) {
      const [px, py] = toPx(rmx, rmy);
      ctx.beginPath();
      ctx.moveTo(px - 4, py);
      ctx.lineTo(px + 4, py);
      ctx.moveTo(px, py - 4);
      ctx.lineTo(px, py + 4);
      ctx.stroke();
    }

    // CUT polygons (red)
    if (slice.cutPolygonsMm.length > 0) {
      tracePoly2DRingsOnCanvas(ctx, slice.cutPolygonsMm, toPx);
      ctx.fillStyle = 'rgba(220, 38, 38, 0.08)';
      ctx.fill('evenodd');
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = showRuler ? 1.8 : 1.25;
      ctx.stroke();
    }

    // SCORE_NEXT polygons (blue dashed)
    if (slice.scoreNextPolygonsMm.length > 0) {
      ctx.save();
      tracePoly2DRingsOnCanvas(ctx, slice.scoreNextPolygonsMm, toPx);
      ctx.strokeStyle = '#2563EB';
      ctx.lineWidth = showRuler ? 1.4 : 1.0;
      ctx.setLineDash([5, 3]);
      ctx.stroke();
      ctx.restore();
    }

    // SCORE_HUS building footprints (cyan)
    if (slice.scoreBuildingFootprintsMm.length > 0) {
      tracePoly2DRingsOnCanvas(ctx, slice.scoreBuildingFootprintsMm, toPx);
      ctx.fillStyle = 'rgba(8, 145, 178, 0.12)';
      ctx.fill('evenodd');
      ctx.strokeStyle = '#0891B2';
      ctx.lineWidth = showRuler ? 1.3 : 0.9;
      ctx.stroke();
    }
  };

  // Top legend bar
  ctx.fillStyle = '#F8F9FA';
  ctx.fillRect(0, 0, rectW, 30);
  ctx.strokeStyle = 'rgba(20, 24, 26, 0.09)';
  ctx.beginPath();
  ctx.moveTo(0, 30);
  ctx.lineTo(rectW, 30);
  ctx.stroke();

  const legendItems: ReadonlyArray<readonly [string, string, boolean]> = [
    ['#DC2626', 'CUT (Skär denna skiva)', false],
    ['#2563EB', 'SCORE_NEXT (Ritsa nästa nivå)', true],
    ['#0891B2', 'Husfotavtryck', false],
  ];
  let lx = 14;
  ctx.font = '600 11.5px "Public Sans", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const [col, label, dashed] of legendItems) {
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = 2;
    if (dashed) ctx.setLineDash([4, 2]);
    ctx.beginPath();
    ctx.moveTo(lx, 15);
    ctx.lineTo(lx + 18, 15);
    ctx.stroke();
    ctx.restore();
    lx += 24;
    ctx.fillStyle = '#181A1C';
    ctx.fillText(label, lx, 15);
    lx += ctx.measureText(label).width + 18;
  }

  const sheetCnt = slices.length > 0 ? data.slicePagination.sheets.length : 0;
  const thickLabel = `Skala 1:${cfg.scaleDenominator} · Skivtjocklek: ${formatera(frame.sliceThicknessMm, 1)} mm · ${slices.length} skivor · ${sheetCnt} ark`;
  ctx.font = '11px "IBM Plex Mono", monospace';
  ctx.fillStyle = '#525C65';
  ctx.textAlign = 'right';
  ctx.fillText(thickLabel, rectW - 14, 15);

  const bodyY = 34;
  const bodyH = Math.max(100, rectH - bodyY - 8);

  if (slices.length === 0) {
    ctx.fillStyle = data.sliceLimitExceeded ? '#92400E' : '#525C65';
    ctx.font = '13px "Public Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const emptyMsg = data.sliceLimitExceeded
      ? `Skivgenerering stoppad (${data.sliceLimitExceeded.count} skivor > max ${data.sliceLimitExceeded.max}). Välj större ekvidistans eller mindre utsnitt i panelen.`
      : 'Inga terrängskivor genererade (läs in grundkarta med höjdkurvor).';
    ctx.fillText(
      emptyMsg,
      rectW * 0.5,
      bodyY + bodyH * 0.5,
    );
    ctx.restore();
    return;
  }

  if (selectedLevel !== 'all') {
    const idx = Math.max(0, Math.min(slices.length - 1, selectedLevel));
    drawSingleSlice(slices[idx], 12, bodyY + 4, rectW - 24, bodyH - 18, true);
  } else {
    const n = slices.length;
    const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(n * (rectW / Math.max(1, bodyH))))));
    const rows = Math.ceil(n / cols);
    const cellW = (rectW - 24) / cols;
    const cellH = bodyH / rows;
    for (let i = 0; i < n; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      drawSingleSlice(
        slices[i],
        12 + col * cellW,
        bodyY + row * cellH,
        cellW - 4,
        cellH - 4,
        n === 1,
      );
    }
  }
  ctx.restore();
}

function drawPavingCanvas(
  canvas: HTMLCanvasElement,
  data: ComputedModelData,
  cfg: PhysicalModelConfig,
): void {
  const parent = canvas.parentElement;
  const rectW = Math.max(120, Math.floor(parent?.clientWidth || 860));
  const rectH = Math.max(120, Math.floor(parent?.clientHeight || 560));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(rectW * dpr);
  canvas.height = Math.round(rectH * dpr);
  if (parent) {
    fitSheetCanvasToViewport(canvas, parent, rectW, rectH, 0);
  } else {
    canvas.style.aspectRatio = `${rectW} / ${rectH}`;
    canvas.style.width = `${rectW}px`;
    canvas.style.height = `${rectH}px`;
    canvas.style.objectFit = 'contain';
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, rectW, rectH);

  const { cutout, frame, buildings } = data;
  canvas.dataset.cutCount = String(cutout.cutPolygonsMm.length);
  canvas.dataset.curbCount = String(cutout.curbLinesMm.length);
  canvas.dataset.detailCount = String(cutout.detailLinesMm.length);

  // Top legend bar
  ctx.fillStyle = '#F8F9FA';
  ctx.fillRect(0, 0, rectW, 30);
  ctx.strokeStyle = 'rgba(20, 24, 26, 0.09)';
  ctx.beginPath();
  ctx.moveTo(0, 30);
  ctx.lineTo(rectW, 30);
  ctx.stroke();

  const legendItems: ReadonlyArray<readonly [string, string]> = [
    ['#DC2626', 'CUT (Väg / torg / hårdgjort)'],
    ['#2563EB', 'MILL_KANTSTEN'],
    ['#9333EA', 'MILL_DETALJ'],
    ['#0891B2', 'Husfotavtryck (ref)'],
  ];
  let lx = 14;
  ctx.font = '600 11.5px "Public Sans", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const [col, label] of legendItems) {
    ctx.strokeStyle = col;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(lx, 15);
    ctx.lineTo(lx + 18, 15);
    ctx.stroke();
    lx += 24;
    ctx.fillStyle = '#181A1C';
    ctx.fillText(label, lx, 15);
    lx += ctx.measureText(label).width + 16;
  }

  const padL = 44;
  const padT = 46;
  const padR = 24;
  const padB = 30;
  const availW = Math.max(40, rectW - padL - padR);
  const availH = Math.max(40, rectH - padT - padB);
  const sc = Math.min(
    availW / Math.max(1, cutout.frameWidthMm),
    availH / Math.max(1, cutout.frameHeightMm),
  );
  const sheetW = cutout.frameWidthMm * sc;
  const sheetH = cutout.frameHeightMm * sc;
  const ox = padL + (availW - sheetW) * 0.5;
  const oy = padT + (availH - sheetH) * 0.5;

  const toPx = (xMm: number, yMm: number): readonly [number, number] => [
    ox + xMm * sc,
    oy + (cutout.frameHeightMm - yMm) * sc,
  ];

  // Cardboard base sheet
  ctx.fillStyle = '#F3EFE6';
  ctx.fillRect(ox, oy, sheetW, sheetH);
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(ox, oy, sheetW, sheetH);

  // Ruler ticks in mm
  ctx.font = '10px "IBM Plex Mono", monospace';
  ctx.fillStyle = '#525C65';
  const stepMm = cutout.frameWidthMm > 400 ? 100 : 50;
  for (let m = 0; m <= cutout.frameWidthMm + 0.1; m += stepMm) {
    const rx = ox + m * sc;
    ctx.beginPath();
    ctx.moveTo(rx, oy + sheetH);
    ctx.lineTo(rx, oy + sheetH + 4);
    ctx.strokeStyle = '#94A3B8';
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`${Math.round(m)}`, rx, oy + sheetH + 6);
  }
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let m = 0; m <= cutout.frameHeightMm + 0.1; m += stepMm) {
    const ry = oy + (cutout.frameHeightMm - m) * sc;
    ctx.beginPath();
    ctx.moveTo(ox - 4, ry);
    ctx.lineTo(ox, ry);
    ctx.strokeStyle = '#94A3B8';
    ctx.stroke();
    ctx.fillText(`${Math.round(m)}`, ox - 6, ry);
  }

  // CUT paving polygons
  if (cutout.cutPolygonsMm.length > 0) {
    tracePoly2DRingsOnCanvas(ctx, cutout.cutPolygonsMm, toPx);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill('evenodd');
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  // Building footprints reference
  if (buildings.length > 0) {
    const bPolysMm: Polygon2D[] = buildings.map((b) =>
      b.footprintLocalM.map((ring) =>
        ring.map(([x, y]): Coord2D => localMToSheetMm(x, y, frame)),
      ),
    );
    ctx.save();
    tracePoly2DRingsOnCanvas(ctx, bPolysMm, toPx);
    if (cfg.cutBuildingsFromCardboard) {
      ctx.fillStyle = 'rgba(8, 145, 178, 0.10)';
      ctx.fill('evenodd');
    }
    ctx.strokeStyle = '#0891B2';
    ctx.lineWidth = 1.1;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.restore();
  }

  // MILL_DETALJ (magenta)
  if (cutout.detailLinesMm.length > 0) {
    ctx.strokeStyle = '#9333EA';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (const line of cutout.detailLinesMm) {
      if (line.length < 2) continue;
      const [x0, y0] = toPx(line[0][0], line[0][1]);
      ctx.moveTo(x0, y0);
      for (let i = 1; i < line.length; i++) {
        const [xi, yi] = toPx(line[i][0], line[i][1]);
        ctx.lineTo(xi, yi);
      }
    }
    ctx.stroke();
  }

  // MILL_KANTSTEN (blue)
  if (cutout.curbLinesMm.length > 0) {
    ctx.strokeStyle = '#2563EB';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (const line of cutout.curbLinesMm) {
      if (line.length < 2) continue;
      const [x0, y0] = toPx(line[0][0], line[0][1]);
      ctx.moveTo(x0, y0);
      for (let i = 1; i < line.length; i++) {
        const [xi, yi] = toPx(line[i][0], line[i][1]);
        ctx.lineTo(xi, yi);
      }
    }
    ctx.stroke();
  }

  ctx.restore();
}

interface SoftwareSceneController {
  setCameraPose(headingDeg: number, pitchDeg: number): void;
  setSelectedBuilding(sourceId: string | null): void;
  redraw(): void;
  dispose(): void;
}

function mountSoftware3dFallback(
  container: HTMLElement,
  project: PlanProject,
  data: ComputedModelData,
  initialHeadingDeg: number,
  initialPitchDeg: number,
  initialSelectedId: string | null,
  onSelectBuilding: (sourceId: string | null) => void,
): SoftwareSceneController {
  const canvas = document.createElement('canvas');
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.cursor = 'grab';
  canvas.setAttribute('data-testid', 'pm-3d-canvas');
  canvas.dataset.renderer = 'canvas2d';
  canvas.dataset.buildingCount = String(data.buildings.length);
  canvas.dataset.frameWidthMm = String(Math.round(data.frame.widthMm));
  canvas.dataset.frameHeightMm = String(Math.round(data.frame.heightMm));
  container.replaceChildren(canvas);

  let headingDeg = initialHeadingDeg;
  let pitchDeg = initialPitchDeg;
  let selectedId = initialSelectedId;
  let hitTargets: Array<{ sourceId: string; cx: number; cy: number; r: number }> = [];
  let dragStart: { x: number; y: number; h: number; p: number; moved: boolean } | null = null;

  const draw = (): void => {
    const w = Math.max(320, container.clientWidth || 720);
    const h = Math.max(240, container.clientHeight || 480);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.dataset.selectedBuilding = selectedId ?? '';
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#F4F5F7';
    ctx.fillRect(0, 0, w, h);

    const { frame, terrainMesh, terrainGrid, buildings } = data;
    const hRad = (headingDeg * Math.PI) / 180;
    const pRad = (pitchDeg * Math.PI) / 180;
    const camDir: Coord3D = [
      Math.cos(pRad) * Math.sin(hRad),
      Math.cos(pRad) * Math.cos(hRad),
      Math.sin(pRad),
    ];
    const rightVec: Coord3D = [Math.cos(hRad), -Math.sin(hRad), 0];
    const upVec: Coord3D = [
      -Math.sin(pRad) * Math.sin(hRad),
      -Math.sin(pRad) * Math.cos(hRad),
      Math.cos(pRad),
    ];

    const centerZ = 0.5 * (terrainMesh.minZ + terrainMesh.maxZ);
    const span = Math.max(frame.widthM, frame.heightM, 40);
    const dist = span * 1.65;
    const focal = Math.min(w, h) * 1.15;

    const projectPt = (x: number, y: number, z: number): readonly [number, number, number] => {
      const dz = z - centerZ;
      const vx = x * rightVec[0] + y * rightVec[1] + dz * rightVec[2];
      const vy = x * upVec[0] + y * upVec[1] + dz * upVec[2];
      const vz = x * camDir[0] + y * camDir[1] + dz * camDir[2];
      const depth = dist - vz;
      const s = focal / Math.max(8, depth);
      return [w * 0.5 + vx * s, h * 0.54 - vy * s, depth];
    };

    interface RenderTri {
      readonly pts: readonly [readonly [number, number], readonly [number, number], readonly [number, number]];
      readonly depth: number;
      readonly fill: string;
      readonly stroke: string;
      readonly lineWidth: number;
    }
    const tris: RenderTri[] = [];
    const sunDir: Coord3D = [-0.52, -0.42, 0.74];

    const pushLitTri = (
      a: Coord3D,
      b: Coord3D,
      c: Coord3D,
      baseRgb: readonly [number, number, number],
      stroke: string,
      lineWidth: number,
      forceDouble = false,
    ): void => {
      const abx = b[0] - a[0];
      const aby = b[1] - a[1];
      const abz = b[2] - a[2];
      const acx = c[0] - a[0];
      const acy = c[1] - a[1];
      const acz = c[2] - a[2];
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen <= 1e-9) return;
      const ux = nx / nLen;
      const uy = ny / nLen;
      const uz = nz / nLen;
      const viewDot = ux * camDir[0] + uy * camDir[1] + uz * camDir[2];
      if (!forceDouble && viewDot < -0.05) return;

      const pa = projectPt(a[0], a[1], a[2]);
      const pb = projectPt(b[0], b[1], b[2]);
      const pc = projectPt(c[0], c[1], c[2]);
      const shade = Math.max(0.5, Math.min(1.08, 0.72 + 0.34 * (ux * sunDir[0] + uy * sunDir[1] + uz * sunDir[2])));
      const r = Math.min(255, Math.round(baseRgb[0] * shade));
      const g = Math.min(255, Math.round(baseRgb[1] * shade));
      const bl = Math.min(255, Math.round(baseRgb[2] * shade));
      tris.push({
        pts: [
          [pa[0], pa[1]],
          [pb[0], pb[1]],
          [pc[0], pc[1]],
        ],
        depth: (pa[2] + pb[2] + pc[2]) / 3,
        fill: `rgb(${r},${g},${bl})`,
        stroke,
        lineWidth,
      });
    };

    // Terrain mesh triangles (downsample smoothly if huge)
    const tPos = terrainMesh.positionsM;
    const tCount = terrainMesh.triangleCount;
    const stride = tCount > 7000 ? 2 : 1;
    for (let t = 0; t < tCount; t += stride) {
      const i = t * 9;
      pushLitTri(
        [tPos[i], tPos[i + 1], tPos[i + 2]],
        [tPos[i + 3], tPos[i + 4], tPos[i + 5]],
        [tPos[i + 6], tPos[i + 7], tPos[i + 8]],
        [232, 227, 218],
        'rgba(148, 163, 184, 0.28)',
        0.5,
      );
    }

    // Buildings
    hitTargets = [];
    for (const b of buildings) {
      const isSelected = b.kind === 'surrounding' && b.sourceId === selectedId;
      const wallRgb: readonly [number, number, number] =
        b.kind === 'proposal'
          ? [230, 217, 199]
          : isSelected
            ? [195, 224, 206]
            : [243, 245, 248];
      const roofRgb: readonly [number, number, number] =
        b.kind === 'proposal'
          ? [194, 120, 86]
          : isSelected
            ? [46, 107, 85]
            : [212, 220, 228];
      const edgeCol =
        b.kind === 'proposal' ? '#334155' : isSelected ? '#143326' : '#64748B';

      for (const poly of b.walls3d) {
        for (const tri of triangulatePoly3(poly)) {
          pushLitTri(tri[0], tri[1], tri[2], wallRgb, edgeCol, 0.7);
        }
      }
      for (const poly of b.roof3d) {
        for (const tri of triangulatePoly3(poly)) {
          pushLitTri(tri[0], tri[1], tri[2], roofRgb, edgeCol, 0.85, true);
        }
      }

      if (b.kind === 'surrounding') {
        const ring = b.footprintLocalM[0] ?? [];
        if (ring.length > 0) {
          let sx = 0;
          let sy = 0;
          for (const pt of ring) {
            sx += pt[0];
            sy += pt[1];
          }
          const cxLocal = sx / ring.length;
          const cyLocal = sy / ring.length;
          const pr = projectPt(cxLocal, cyLocal, 0.5 * (b.eavesZ + b.ridgeZ));
          hitTargets.push({ sourceId: b.sourceId, cx: pr[0], cy: pr[1], r: 22 });
        }
      }
    }

    tris.sort((a, b) => b.depth - a.depth);
    for (const tri of tris) {
      ctx.beginPath();
      ctx.moveTo(tri.pts[0][0], tri.pts[0][1]);
      ctx.lineTo(tri.pts[1][0], tri.pts[1][1]);
      ctx.lineTo(tri.pts[2][0], tri.pts[2][1]);
      ctx.closePath();
      ctx.fillStyle = tri.fill;
      ctx.fill();
      ctx.strokeStyle = tri.stroke;
      ctx.lineWidth = tri.lineWidth;
      ctx.stroke();
    }

    // Draw model frame rectangle & planomrade boundary on terrain
    const [minX, minY, maxX, maxY] = frame.localBoundsM;
    const frameCorners: Coord3D[] = [
      [minX, minY, terrainMesh.baseZ],
      [maxX, minY, terrainMesh.baseZ],
      [maxX, maxY, terrainMesh.baseZ],
      [minX, maxY, terrainMesh.baseZ],
      [minX, minY, terrainMesh.baseZ],
    ];
    ctx.strokeStyle = '#2E6B55';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < frameCorners.length; i++) {
      const [px, py] = projectPt(frameCorners[i][0], frameCorners[i][1], frameCorners[i][2]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // Planomrade outline draped on terrain
    for (const pf of project.layers.planomrade) {
      for (const poly of extractPolygons2D(pf.geometry)) {
        for (const ring of poly) {
          for (const chain of clipPolylineToModelFrame(ring, frame, 'world')) {
            if (chain.length < 2) continue;
            ctx.save();
            ctx.strokeStyle = '#181A1C';
            ctx.lineWidth = 1.6;
            ctx.setLineDash([5, 3]);
            ctx.beginPath();
            for (let i = 0; i < chain.length; i++) {
              const z = terrainGrid.sampleZ(chain[i][0], chain[i][1]) + 0.3;
              const [px, py] = projectPt(chain[i][0], chain[i][1], z);
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.stroke();
            ctx.restore();
          }
        }
      }
    }
    // Building labels (P1..Pn / B1..Bn)
    ctx.font = '700 10.5px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const b of buildings) {
      const ring = b.footprintLocalM[0] ?? [];
      if (ring.length === 0) continue;
      let sx = 0;
      let sy = 0;
      for (const pt of ring) {
        sx += pt[0];
        sy += pt[1];
      }
      const [px, py] = projectPt(sx / ring.length, sy / ring.length, b.ridgeZ + 1.2);
      ctx.fillStyle = b.kind === 'proposal' ? '#7C2D12' : '#1E293B';
      ctx.fillText(b.label, px, py);
    }

    ctx.restore();
  };

  const onPointerDown = (ev: PointerEvent): void => {
    if (ev.button !== 0) return;
    dragStart = { x: ev.clientX, y: ev.clientY, h: headingDeg, p: pitchDeg, moved: false };
    canvas.style.cursor = 'grabbing';
  };
  const onPointerMove = (ev: PointerEvent): void => {
    if (!dragStart) return;
    const dx = ev.clientX - dragStart.x;
    const dy = ev.clientY - dragStart.y;
    if (Math.hypot(dx, dy) > 4) {
      dragStart.moved = true;
      headingDeg = (dragStart.h - dx * 0.45 + 360) % 360;
      pitchDeg = Math.max(8, Math.min(86, dragStart.p + dy * 0.35));
      draw();
    }
  };
  const onPointerUp = (ev: PointerEvent): void => {
    if (!dragStart) return;
    const wasClick = !dragStart.moved;
    dragStart = null;
    canvas.style.cursor = 'grab';
    if (wasClick) {
      const rect = canvas.getBoundingClientRect();
      const px = ev.clientX - rect.left;
      const py = ev.clientY - rect.top;
      let bestId: string | null = null;
      let bestDist = 30;
      for (const t of hitTargets) {
        const d = Math.hypot(px - t.cx, py - t.cy);
        if (d < bestDist) {
          bestDist = d;
          bestId = t.sourceId;
        }
      }
      if (bestId !== null) {
        onSelectBuilding(bestId);
      }
    }
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);

  draw();

  return {
    setCameraPose(hDeg: number, pDeg: number): void {
      headingDeg = hDeg;
      pitchDeg = pDeg;
      draw();
    },
    setSelectedBuilding(sourceId: string | null): void {
      selectedId = sourceId;
      draw();
    },
    redraw: draw,
    dispose(): void {
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    },
  };
}

interface WebGl3dController {
  setCameraPreset(preset: 'sw' | 'ne' | 'top'): void;
  setSelectedBuilding(sourceId: string | null): void;
  resize(): void;
  dispose(): void;
}

function mountPhysical3dScene(
  container: HTMLElement,
  project: PlanProject,
  data: ComputedModelData,
  initialPreset: 'sw' | 'ne' | 'top',
  initialSelectedId: string | null,
  onSelectBuilding: (sourceId: string) => void,
): WebGl3dController {
  const { frame, terrainMesh, terrainGrid, buildings } = data;
  const presetAngles = (p: 'sw' | 'ne' | 'top'): { h: number; pitch: number } =>
    p === 'ne'
      ? { h: 45, pitch: 32 }
      : p === 'top'
        ? { h: 180, pitch: 85 }
        : { h: 225, pitch: 32 };

  const initAngles = presetAngles(initialPreset);
  const width = Math.max(320, container.clientWidth || 720);
  const height = Math.max(240, container.clientHeight || 480);

  let renderer: WebGLRenderer | null = null;
  let controls: OrbitControls | null = null;
  let rafId: number | null = null;
  let disposed = false;
  let selectedId = initialSelectedId;

  const scene = new Scene();
  scene.background = new Color('#F4F5F7');

  const centerZ = 0.5 * (terrainMesh.minZ + terrainMesh.maxZ);
  const span = Math.max(frame.widthM, frame.heightM, 40);

  scene.add(new HemisphereLight(0xffffff, 0xd8d4cc, 0.85));
  scene.add(new AmbientLight(0xffffff, 0.35));
  const sun = new DirectionalLight(0xfffaf0, 1.05);
  sun.position.set(-span * 0.85, span * 1.35, -span * 0.7);
  sun.castShadow = true;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);

  const fillLight = new DirectionalLight(0xeef4ff, 0.32);
  fillLight.position.set(span * 0.9, span * 0.7, span * 0.8);
  scene.add(fillLight);

  // Terrain mesh
  const terrainGeom = buildTerrainBufferGeometry(terrainMesh, centerZ);
  if (terrainGeom) {
    const terrainMat = new MeshStandardMaterial({
      color: new Color('#EAE5DC'),
      roughness: 0.92,
      metalness: 0.0,
      side: DoubleSide,
    });
    const tMesh = new Mesh(terrainGeom, terrainMat);
    tMesh.receiveShadow = true;
    tMesh.castShadow = false;
    scene.add(tMesh);

    const edges = new EdgesGeometry(terrainGeom, 24);
    const edgeLines = new LineSegments(
      edges,
      new LineBasicMaterial({ color: new Color('#94A3B8'), transparent: true, opacity: 0.55 }),
    );
    scene.add(edgeLines);
  }

  // Model frame outline
  const [minX, minY, maxX, maxY] = frame.localBoundsM;
  const frameBaseY = terrainMesh.baseZ - centerZ;
  const framePts = [
    new Vector3(minX, frameBaseY, -minY),
    new Vector3(maxX, frameBaseY, -minY),
    new Vector3(maxX, frameBaseY, -maxY),
    new Vector3(minX, frameBaseY, -maxY),
    new Vector3(minX, frameBaseY, -minY),
  ];
  const frameGeom = new BufferGeometry().setFromPoints(framePts);
  scene.add(new Line(frameGeom, new LineBasicMaterial({ color: new Color('#2E6B55') })));

  // Plan boundary draped on terrain
  for (const pf of project.layers.planomrade) {
    for (const poly of extractPolygons2D(pf.geometry)) {
      for (const ring of poly) {
        for (const chain of clipPolylineToModelFrame(ring, frame, 'world')) {
          if (chain.length < 2) continue;
          const pts = chain.map(([lx, ly]) => {
            const z = terrainGrid.sampleZ(lx, ly) - centerZ + 0.25;
            return new Vector3(lx, z, -ly);
          });
          const g = new BufferGeometry().setFromPoints(pts);
          scene.add(new Line(g, new LineBasicMaterial({ color: new Color('#181A1C') })));
        }
      }
    }
  }

  // Buildings
  const clickableMeshes: Mesh[] = [];
  const surroundingGroups = new Map<
    string,
    { wallMats: MeshStandardMaterial[]; roofMats: MeshStandardMaterial[] }
  >();

  const applyBuildingHighlight = (nextId: string | null): void => {
    selectedId = nextId;
    for (const [srcId, mats] of surroundingGroups.entries()) {
      const sel = srcId === nextId;
      for (const wm of mats.wallMats) wm.color.set(sel ? '#CFE3D6' : '#F3F5F8');
      for (const rm of mats.roofMats) rm.color.set(sel ? '#2E6B55' : '#D4DCE4');
    }
  };

  for (const b of buildings) {
    const grp = new Group();
    const isProp = b.kind === 'proposal';
    const isSel = !isProp && b.sourceId === selectedId;

    const wallMat = new MeshStandardMaterial({
      color: new Color(isProp ? '#E6D9C7' : isSel ? '#CFE3D6' : '#F3F5F8'),
      roughness: 0.85,
      metalness: 0.0,
      side: DoubleSide,
    });
    const roofMat = new MeshStandardMaterial({
      color: new Color(isProp ? '#C27856' : isSel ? '#2E6B55' : '#D4DCE4'),
      roughness: 0.78,
      metalness: 0.02,
      side: DoubleSide,
    });

    if (!isProp) {
      const entry = surroundingGroups.get(b.sourceId) ?? { wallMats: [], roofMats: [] };
      entry.wallMats.push(wallMat);
      entry.roofMats.push(roofMat);
      surroundingGroups.set(b.sourceId, entry);
    }

    const wallGeom = buildPolysBufferGeometry([...b.walls3d, ...b.bottom3d], centerZ);
    if (wallGeom) {
      const wMesh = new Mesh(wallGeom, wallMat);
      wMesh.castShadow = true;
      wMesh.receiveShadow = true;
      if (!isProp) {
        wMesh.userData.buildingSourceId = b.sourceId;
        clickableMeshes.push(wMesh);
      }
      grp.add(wMesh);
      grp.add(
        new LineSegments(
          new EdgesGeometry(wallGeom, 20),
          new LineBasicMaterial({ color: new Color(isProp ? '#334155' : '#64748B') }),
        ),
      );
    }

    const roofGeom = buildPolysBufferGeometry(b.roof3d, centerZ);
    if (roofGeom) {
      const rMesh = new Mesh(roofGeom, roofMat);
      rMesh.castShadow = true;
      rMesh.receiveShadow = true;
      if (!isProp) {
        rMesh.userData.buildingSourceId = b.sourceId;
        clickableMeshes.push(rMesh);
      }
      grp.add(rMesh);
      grp.add(
        new LineSegments(
          new EdgesGeometry(roofGeom, 16),
          new LineBasicMaterial({ color: new Color(isProp ? '#334155' : '#475569') }),
        ),
      );
    }

    scene.add(grp);
  }

  const target = new Vector3(0, 3, 0);
  const camera = new PerspectiveCamera(36, width / height, 0.5, span * 15);
  const setCamAngles = (hDeg: number, pDeg: number): void => {
    const hRad = (hDeg * Math.PI) / 180;
    const pRad = (pDeg * Math.PI) / 180;
    const d = span * 1.18;
    const horiz = d * Math.cos(pRad);
    camera.position.set(
      target.x + horiz * Math.sin(hRad),
      target.y + d * Math.sin(pRad),
      target.z + horiz * Math.cos(hRad),
    );
    camera.lookAt(target);
    camera.updateProjectionMatrix();
  };
  setCamAngles(initAngles.h, initAngles.pitch);

  try {
    renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFSoftShadowMap;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.setAttribute('data-testid', 'pm-3d-canvas');
    renderer.domElement.dataset.renderer = 'webgl';
    renderer.domElement.dataset.buildingCount = String(buildings.length);
    renderer.domElement.dataset.frameWidthMm = String(Math.round(frame.widthMm));
    renderer.domElement.dataset.frameHeightMm = String(Math.round(frame.heightMm));
    renderer.domElement.dataset.selectedBuilding = selectedId ?? '';
    container.replaceChildren(renderer.domElement);

    controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(target);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.update();

    const raycaster = new Raycaster();
    let downPt: { x: number; y: number } | null = null;
    const onDown = (ev: PointerEvent): void => {
      if (ev.button === 0) downPt = { x: ev.clientX, y: ev.clientY };
    };
    const onUp = (ev: PointerEvent): void => {
      if (!downPt || ev.button !== 0 || !renderer) return;
      const moved = Math.hypot(ev.clientX - downPt.x, ev.clientY - downPt.y);
      downPt = null;
      if (moved > 5 || clickableMeshes.length === 0) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new Vector2(
        ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
        -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(clickableMeshes, false);
      if (hits.length > 0) {
        const srcId = hits[0].object.userData.buildingSourceId;
        if (typeof srcId === 'string' && srcId) {
          onSelectBuilding(srcId);
        }
      }
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);

    const animate = (): void => {
      if (disposed || !renderer) return;
      rafId = requestAnimationFrame(animate);
      controls?.update();
      renderer.render(scene, camera);
    };
    animate();

    return {
      setCameraPreset(preset): void {
        const a = presetAngles(preset);
        setCamAngles(a.h, a.pitch);
        if (controls) {
          controls.target.copy(target);
          controls.update();
        }
        renderer?.render(scene, camera);
      },
      setSelectedBuilding(sourceId): void {
        applyBuildingHighlight(sourceId);
        if (renderer) {
          renderer.domElement.dataset.selectedBuilding = sourceId ?? '';
          renderer.render(scene, camera);
        }
      },
      resize(): void {
        if (!renderer) return;
        const nw = Math.max(240, container.clientWidth || 720);
        const nh = Math.max(180, container.clientHeight || 480);
        camera.aspect = nw / nh;
        camera.updateProjectionMatrix();
        renderer.setSize(nw, nh);
      },
      dispose(): void {
        disposed = true;
        if (rafId !== null) cancelAnimationFrame(rafId);
        renderer?.domElement.removeEventListener('pointerdown', onDown);
        renderer?.domElement.removeEventListener('pointerup', onUp);
        controls?.dispose();
        scene.traverse((obj) => {
          if (obj instanceof Mesh || obj instanceof Line || obj instanceof LineSegments) {
            obj.geometry.dispose();
            if (Array.isArray(obj.material)) {
              for (const m of obj.material) m.dispose();
            } else {
              obj.material.dispose();
            }
          }
        });
        renderer?.dispose();
      },
    };
  } catch {
    const sw = mountSoftware3dFallback(
      container,
      project,
      data,
      initAngles.h,
      initAngles.pitch,
      selectedId,
      (srcId) => {
        if (srcId) onSelectBuilding(srcId);
      },
    );
    return {
      setCameraPreset(preset): void {
        const a = presetAngles(preset);
        sw.setCameraPose(a.h, a.pitch);
      },
      setSelectedBuilding(sourceId): void {
        sw.setSelectedBuilding(sourceId);
      },
      resize(): void {
        sw.redraw();
      },
      dispose(): void {
        sw.dispose();
      },
    };
  }
}

export function renderPhysicalModelView(ctx: PhysicalModelViewContext): PhysicalModelViewHandle {
  const sv = I18N_SV.step4.physicalModel;
  const workspacePlanKey = ctx.metadata?.plan_uuid || ctx.baseName || 'default';
  let workspace: ModelWorkspaceSpec = loadPersistedWorkspace(workspacePlanKey);
  let cfg: PhysicalModelConfig = createDefaultPhysicalModelConfig(ctx.config);
  let solOverrides: SolstudieOverridesRecord = {
    defaultExistingHeightM: ctx.solOverrides.defaultExistingHeightM,
    buildingHeightById: { ...ctx.solOverrides.buildingHeightById },
    demolishedBuildingIds: [...ctx.solOverrides.demolishedBuildingIds],
  };

  let subView: PhysicalModelSubViewId = '3d';
  let camPreset: 'sw' | 'ne' | 'top' = 'sw';
  let selectedSliceLevel: number | 'all' = 'all';
  let selectedBuildingId: string | null = null;
  let showOutsideBuildings = false;
  const selectedBulkBuildingIds = new Set<string>();
  let bulkHeightDraft = '10';
  let disposed = false;

  let data = computeAllModelData(ctx.project, ctx.gkItems, cfg, solOverrides, workspace);
  let scene3dCtl: WebGl3dController | null = null;
  let slicesCanvasEl: HTMLCanvasElement | null = null;
  let pavingCanvasEl: HTMLCanvasElement | null = null;
  let rafId: number | null = null;
  let resizeListener: (() => void) | null = null;
  let subViewResizeObserver: ResizeObserver | null = null;

  const disconnectSubViewObserver = (): void => {
    if (subViewResizeObserver) {
      subViewResizeObserver.disconnect();
      subViewResizeObserver = null;
    }
  };

  const observeSubViewContainer = (el: HTMLElement, onResize: () => void): void => {
    disconnectSubViewObserver();
    if (typeof ResizeObserver === 'undefined') return;
    let prevW = el.clientWidth;
    let prevH = el.clientHeight;
    subViewResizeObserver = new ResizeObserver(() => {
      if (disposed) return;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w === prevW && h === prevH) return;
      prevW = w;
      prevH = h;
      onResize();
    });
    subViewResizeObserver.observe(el);
  };

  ctx.railEl.replaceChildren();

  const card = document.createElement('section');
  card.className = 'pv-card pv-map-card';

  // Toolbar
  const toolbar = document.createElement('div');
  toolbar.className = 'pv-map-toolbar pv-ill-toolbar pv-pm-toolbar';

  const leftGrp = document.createElement('div');
  leftGrp.className = 'pv-map-toolbar-group';
  const heading = document.createElement('strong');
  heading.textContent = sv.heading;

  const subTabs = document.createElement('div');
  subTabs.className = 'pv-mode-tabs';
  subTabs.setAttribute('role', 'tablist');

  const btn3d = document.createElement('button');
  btn3d.type = 'button';
  btn3d.role = 'tab';
  btn3d.setAttribute('data-testid', 'pm-subview-3d');
  btn3d.textContent = sv.subview3d;

  const btnSlices = document.createElement('button');
  btnSlices.type = 'button';
  btnSlices.role = 'tab';
  btnSlices.setAttribute('data-testid', 'pm-subview-slices');
  btnSlices.textContent = sv.subviewSlices;

  const btnPaving = document.createElement('button');
  btnPaving.type = 'button';
  btnPaving.role = 'tab';
  btnPaving.setAttribute('data-testid', 'pm-subview-paving');
  btnPaving.textContent = sv.subviewPaving;

  subTabs.append(btn3d, btnSlices, btnPaving);

  // Contextual controls inside toolbar
  const ctx3dGrp = document.createElement('div');
  ctx3dGrp.className = 'pv-map-toolbar-group';

  const terrainModeGroup = document.createElement('div');
  terrainModeGroup.className = 'pv-btn-group';
  const btnStepped = document.createElement('button');
  btnStepped.type = 'button';
  btnStepped.setAttribute('data-testid', 'pm-terrain-stepped');
  btnStepped.textContent = sv.terrainStepped;
  const btnSmooth = document.createElement('button');
  btnSmooth.type = 'button';
  btnSmooth.setAttribute('data-testid', 'pm-terrain-smooth');
  btnSmooth.textContent = sv.terrainSmooth;
  terrainModeGroup.append(btnStepped, btnSmooth);

  const camGroup = document.createElement('div');
  camGroup.className = 'pv-btn-group';
  const camButtons = new Map<'sw' | 'ne' | 'top', HTMLButtonElement>();
  for (const [pId, lbl] of [
    ['sw', 'SV'],
    ['ne', 'NO'],
    ['top', 'Ovan'],
  ] as const) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('data-testid', `pm-cam-${pId}`);
    b.textContent = lbl;
    b.addEventListener('click', () => {
      camPreset = pId;
      syncToolbarState();
      scene3dCtl?.setCameraPreset(pId);
    });
    camButtons.set(pId, b);
    camGroup.appendChild(b);
  }
  ctx3dGrp.append(terrainModeGroup, camGroup);

  const ctxSlicesGrp = document.createElement('div');
  ctxSlicesGrp.className = 'pv-map-toolbar-group';
  const sliceLevelSel = document.createElement('select');
  sliceLevelSel.className = 'pv-select';
  sliceLevelSel.setAttribute('data-testid', 'pm-slice-level-select');
  const sliceThickBadge = document.createElement('span');
  sliceThickBadge.className = 'pv-pm-badge';
  sliceThickBadge.setAttribute('data-testid', 'pm-slice-thickness-badge');
  ctxSlicesGrp.append(sliceLevelSel, sliceThickBadge);

  const ctxPavingGrp = document.createElement('div');
  ctxPavingGrp.className = 'pv-map-toolbar-group';
  const pavingMetaBadge = document.createElement('span');
  pavingMetaBadge.className = 'pv-pm-badge';
  pavingMetaBadge.setAttribute('data-testid', 'pm-paving-meta');
  ctxPavingGrp.appendChild(pavingMetaBadge);

  leftGrp.append(heading, subTabs, ctx3dGrp, ctxSlicesGrp, ctxPavingGrp);

  const rightGrp = document.createElement('div');
  rightGrp.className = 'pv-map-toolbar-group';
  const frameSummaryBadge = document.createElement('span');
  frameSummaryBadge.className = 'pv-sheet-meta';
  frameSummaryBadge.setAttribute('data-testid', 'pm-frame-summary');
  const toolbarZipBtn = document.createElement('button');
  toolbarZipBtn.type = 'button';
  toolbarZipBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  toolbarZipBtn.setAttribute('data-testid', 'pm-toolbar-zip-btn');
  toolbarZipBtn.title = sv.exportZipBtn;
  toolbarZipBtn.append(makeIcon(Archive), document.createTextNode('Modellpaket (.zip)'));
  rightGrp.append(frameSummaryBadge, toolbarZipBtn);
  toolbar.append(leftGrp, rightGrp);

  const stageBody = document.createElement('div');
  stageBody.className = 'pv-pm-stage-body';

  const attrib = document.createElement('p');
  attrib.className = 'pv-attrib';
  attrib.setAttribute('data-testid', 'physical-model-footer-attrib');
  attrib.textContent = sv.footerText;

  if (ctx.emptyGuidanceBanner) {
    card.append(toolbar, ctx.emptyGuidanceBanner, stageBody, attrib);
  } else {
    card.append(toolbar, stageBody, attrib);
  }
  ctx.stageEl.replaceChildren(...ctx.stageNodesPrefix, card);

  const syncSliceSelectOptions = (): void => {
    sliceLevelSel.replaceChildren();
    const allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = `Alla nivåer (${data.slices.length})`;
    allOpt.selected = selectedSliceLevel === 'all';
    sliceLevelSel.appendChild(allOpt);
    for (const s of data.slices) {
      const opt = document.createElement('option');
      opt.value = String(s.sliceIndex);
      const zSign = s.zLevelM >= 0 ? '+' : '';
      opt.textContent = `Nivå ${zSign}${formatera(s.zLevelM, 1)} m`;
      opt.selected = selectedSliceLevel === s.sliceIndex;
      sliceLevelSel.appendChild(opt);
    }
    if (
      selectedSliceLevel !== 'all' &&
      (selectedSliceLevel < 0 || selectedSliceLevel >= data.slices.length)
    ) {
      selectedSliceLevel = 'all';
      allOpt.selected = true;
    }
  };

  const syncToolbarState = (): void => {
    const syncTab = (btn: HTMLButtonElement, active: boolean): void => {
      btn.className = active ? 'pv-mode-tab is-active' : 'pv-mode-tab';
      btn.setAttribute('aria-selected', String(active));
    };
    syncTab(btn3d, subView === '3d');
    syncTab(btnSlices, subView === 'slices');
    syncTab(btnPaving, subView === 'paving');

    ctx3dGrp.hidden = subView !== '3d';
    ctxSlicesGrp.hidden = subView !== 'slices';
    ctxPavingGrp.hidden = subView !== 'paving';

    btnStepped.className =
      cfg.terrainMode === 'stepped' ? 'pv-btn pv-btn-sm is-active' : 'pv-btn pv-btn-sm';
    btnSmooth.className =
      cfg.terrainMode === 'smooth' ? 'pv-btn pv-btn-sm is-active' : 'pv-btn pv-btn-sm';
    for (const [pId, b] of camButtons.entries()) {
      b.className = pId === camPreset ? 'pv-btn pv-btn-sm is-active' : 'pv-btn pv-btn-sm';
    }

    const sliceSheetsCnt = data.slices.length > 0 ? data.slicePagination.sheets.length : 0;
    sliceThickBadge.textContent = `Skivtjocklek: ${formatera(data.frame.sliceThicknessMm, 1)} mm · ${sliceSheetsCnt} ark`;
    pavingMetaBadge.textContent = `${data.cutout.cutPolygonsMm.length} skär · ${data.cutout.curbLinesMm.length} kantsten · ${data.cutout.detailLinesMm.length} detalj`;
    frameSummaryBadge.textContent = `1:${cfg.scaleDenominator} · ${Math.round(data.frame.widthMm)} × ${Math.round(data.frame.heightMm)} mm · ${formatera(data.frame.sliceThicknessMm, 1)} mm/skiva`;
  };

  const renderSubViewStage = (): void => {
    disconnectSubViewObserver();
    if (scene3dCtl) {
      scene3dCtl.dispose();
      scene3dCtl = null;
    }
    slicesCanvasEl = null;
    pavingCanvasEl = null;
    syncToolbarState();

    if (subView === '3d') {
      const vp3d = document.createElement('div');
      vp3d.className = 'pv-3d-viewport pv-pm-3d-viewport';
      vp3d.setAttribute('data-testid', 'pm-3d-viewport');
      stageBody.replaceChildren(vp3d);

      observeSubViewContainer(vp3d, () => {
        if (!disposed && subView === '3d') scene3dCtl?.resize();
      });

      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (disposed || subView !== '3d') return;
        scene3dCtl = mountPhysical3dScene(
          vp3d,
          ctx.project,
          data,
          camPreset,
          selectedBuildingId,
          (srcId) => {
            selectedBuildingId = srcId;
            scene3dCtl?.setSelectedBuilding(srcId);
            renderRightPanel();
          },
        );
      });
    } else if (subView === 'slices') {
      syncSliceSelectOptions();
      const wrap = document.createElement('div');
      wrap.className = 'pv-pm-canvas-wrap';
      const canvas = document.createElement('canvas');
      canvas.className = 'pv-pm-2d-canvas';
      canvas.setAttribute('data-testid', 'pm-slices-canvas');
      wrap.appendChild(canvas);
      stageBody.replaceChildren(wrap);
      slicesCanvasEl = canvas;

      observeSubViewContainer(wrap, () => {
        if (!disposed && subView === 'slices' && slicesCanvasEl) {
          drawSlicesCanvas(slicesCanvasEl, data, selectedSliceLevel, cfg);
        }
      });

      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (disposed || subView !== 'slices') return;
        drawSlicesCanvas(canvas, data, selectedSliceLevel, cfg);
      });
    } else {
      const wrap = document.createElement('div');
      wrap.className = 'pv-pm-canvas-wrap';
      const canvas = document.createElement('canvas');
      canvas.className = 'pv-pm-2d-canvas';
      canvas.setAttribute('data-testid', 'pm-paving-canvas');
      wrap.appendChild(canvas);
      stageBody.replaceChildren(wrap);
      pavingCanvasEl = canvas;

      observeSubViewContainer(wrap, () => {
        if (!disposed && subView === 'paving' && pavingCanvasEl) {
          drawPavingCanvas(pavingCanvasEl, data, cfg);
        }
      });

      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (disposed || subView !== 'paving') return;
        drawPavingCanvas(canvas, data, cfg);
      });
    }
  };

  const redrawActiveSubViewInPlace = (): void => {
    syncToolbarState();
    if (subView === '3d') {
      renderSubViewStage();
    } else if (subView === 'slices' && slicesCanvasEl) {
      syncSliceSelectOptions();
      drawSlicesCanvas(slicesCanvasEl, data, selectedSliceLevel, cfg);
    } else if (subView === 'paving' && pavingCanvasEl) {
      drawPavingCanvas(pavingCanvasEl, data, cfg);
    }
  };

  const updateConfig = (
    next: PhysicalModelConfig,
    opts: { readonly resyncPanel?: boolean } = {},
  ): void => {
    cfg = createDefaultPhysicalModelConfig(next);
    ctx.onConfigChanged(cfg);
    data = computeAllModelData(ctx.project, ctx.gkItems, cfg, solOverrides, workspace);
    redrawActiveSubViewInPlace();
    if (opts.resyncPanel !== false) {
      renderRightPanel();
    } else {
      updatePanelDimensionReadouts();
    }
  };

  const updateWorkspace = (
    nextWs: ModelWorkspaceSpec,
    opts: { readonly resyncPanel?: boolean } = {},
  ): void => {
    workspace = normalizeWorkspaceSpec(nextWs);
    savePersistedWorkspace(workspacePlanKey, workspace);
    data = computeAllModelData(ctx.project, ctx.gkItems, cfg, solOverrides, workspace);
    redrawActiveSubViewInPlace();
    if (opts.resyncPanel !== false) {
      renderRightPanel();
    } else {
      updatePanelDimensionReadouts();
    }
  };

  const updateBuildingOverride = (
    sourceId: string,
    patch: Partial<SurroundingBuildingOverride>,
    opts: { readonly syncDemolished?: boolean; readonly syncHeight?: boolean; readonly resyncPanel?: boolean } = {},
  ): void => {
    const prevOv = cfg.buildingOverrides[sourceId] ?? {};
    const nextOv: SurroundingBuildingOverride = { ...prevOv, ...patch };
    if (opts.syncDemolished) {
      delete (nextOv as { demolished?: boolean }).demolished;
    }
    const nextMap = { ...cfg.buildingOverrides, [sourceId]: nextOv };
    cfg = createDefaultPhysicalModelConfig({ ...cfg, buildingOverrides: nextMap });
    ctx.onConfigChanged(cfg);

    if (opts.syncDemolished || opts.syncHeight) {
      const nextHeights = { ...solOverrides.buildingHeightById };
      if (opts.syncHeight && patch.heightM !== undefined) {
        nextHeights[sourceId] = patch.heightM;
      }
      let nextDem = [...solOverrides.demolishedBuildingIds];
      if (opts.syncDemolished) {
        const wantDem = Boolean(patch.demolished);
        nextDem = wantDem
          ? Array.from(new Set([...nextDem, sourceId]))
          : nextDem.filter((id) => id !== sourceId);
      }
      solOverrides = {
        ...solOverrides,
        buildingHeightById: nextHeights,
        demolishedBuildingIds: nextDem,
      };
      ctx.onSolOverridesChanged(solOverrides);
    }

    data = computeAllModelData(ctx.project, ctx.gkItems, cfg, solOverrides, workspace);
    redrawActiveSubViewInPlace();
    if (opts.resyncPanel !== false) {
      renderRightPanel();
    }
  };

  const applyBulkBuildingHeight = (targetIds: readonly string[], heightM: number): void => {
    const validIds = targetIds.filter((id) => data.summaries.some((s) => s.id === id));
    if (validIds.length === 0 || !Number.isFinite(heightM)) return;
    const clampedH = Math.max(1, Math.min(150, heightM));
    const nextMap: Record<string, SurroundingBuildingOverride> = { ...cfg.buildingOverrides };
    const nextHeights: Record<string, number> = { ...solOverrides.buildingHeightById };
    for (const id of validIds) {
      nextMap[id] = { ...(nextMap[id] ?? {}), heightM: clampedH };
      nextHeights[id] = clampedH;
    }
    cfg = createDefaultPhysicalModelConfig({ ...cfg, buildingOverrides: nextMap });
    ctx.onConfigChanged(cfg);
    solOverrides = {
      ...solOverrides,
      buildingHeightById: nextHeights,
    };
    ctx.onSolOverridesChanged(solOverrides);
    data = computeAllModelData(ctx.project, ctx.gkItems, cfg, solOverrides, workspace);
    redrawActiveSubViewInPlace();
    renderRightPanel();
  };

  let dimsReadoutEl: HTMLElement | null = null;
  let terrainSpanEl: HTMLElement | null = null;
  let terrainWarnSlotEl: HTMLElement | null = null;
  let sliceLimitWarnSlotEl: HTMLElement | null = null;
  let sheetCountEl: HTMLElement | null = null;
  let oversizedWarnSlotEl: HTMLElement | null = null;
  let preExportSummaryEl: HTMLElement | null = null;

  const updatePanelDimensionReadouts = (): void => {
    if (dimsReadoutEl) {
      const planW = data.frame.planBoundsLocalM
        ? data.frame.planBoundsLocalM[2] - data.frame.planBoundsLocalM[0]
        : 0;
      const planH = data.frame.planBoundsLocalM
        ? data.frame.planBoundsLocalM[3] - data.frame.planBoundsLocalM[1]
        : 0;
      dimsReadoutEl.textContent = `Modellram: ${formatera(data.frame.widthM, 0)} × ${formatera(data.frame.heightM, 0)} m (${Math.round(data.frame.widthMm)} × ${Math.round(data.frame.heightMm)} mm · skiva ${formatera(data.frame.sliceThicknessMm, 1)} mm)${planW > 0 ? ` · Plan: ${formatera(planW, 0)} × ${formatera(planH, 0)} m` : ''}`;
    }

    if (terrainSpanEl) {
      const tg = data.terrainGrid;
      terrainSpanEl.textContent = tg.hasTerrainData
        ? `Min–max höjd: ${formatera(tg.minZ, 1)}–${formatera(tg.maxZ, 1)} m (spänn ${formatera(tg.spanM, 1)} m)`
        : 'Min–max höjd: 0,0–0,0 m (spänn 0,0 m) · inga höjddata';
    }

    if (terrainWarnSlotEl) {
      terrainWarnSlotEl.replaceChildren();
      const tg = data.terrainGrid;
      if (tg.unreasonableSpanWarning || tg.rejectedOutliersCount > 0) {
        const warnBox = document.createElement('div');
        warnBox.className = 'pv-pm-warning-banner';
        warnBox.setAttribute('data-testid', 'pm-terrain-warning');
        const parts: string[] = [];
        if (tg.unreasonableSpanWarning) {
          parts.push(tg.unreasonableSpanWarning);
        }
        if (tg.rejectedOutliersCount > 0) {
          parts.push(
            `${tg.rejectedOutliersCount} avvikande höjdpunkt${tg.rejectedOutliersCount === 1 ? '' : 'er'} filtrerades bort automatiskt.`,
          );
        }
        warnBox.textContent = parts.join(' ');
        terrainWarnSlotEl.appendChild(warnBox);
      }
    }

    if (sliceLimitWarnSlotEl) {
      sliceLimitWarnSlotEl.replaceChildren();
      const info = data.sliceLimitExceeded;
      if (info) {
        const box = document.createElement('div');
        box.className = 'pv-pm-warning-banner';
        box.setAttribute('data-testid', 'pm-slice-limit-warning');

        const msg = document.createElement('div');
        msg.textContent = `Antalet frigolitskivor (${info.count} st) överskrider gränsen ${info.max} st. Automatisk skivgenerering har stoppats. Välj större ekvidistans eller ett mindre utsnitt, eller byt till Slät 3D-terräng.`;

        const actions = document.createElement('div');
        actions.className = 'pv-pm-warning-actions';

        const applyStepBtn = document.createElement('button');
        applyStepBtn.type = 'button';
        applyStepBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
        applyStepBtn.setAttribute('data-testid', 'pm-apply-suggested-step-btn');
        applyStepBtn.textContent = `Använd ${formatera(info.suggestedStepM, 1)} m ekvidistans`;
        applyStepBtn.addEventListener('click', () => {
          updateConfig({ ...cfg, contourStepM: info.suggestedStepM });
        });

        const smoothBtn = document.createElement('button');
        smoothBtn.type = 'button';
        smoothBtn.className = 'pv-btn pv-btn-sm';
        smoothBtn.setAttribute('data-testid', 'pm-switch-smooth-terrain-btn');
        smoothBtn.textContent = 'Slät 3D-terräng';
        smoothBtn.addEventListener('click', () => {
          updateConfig({ ...cfg, terrainMode: 'smooth' });
        });

        actions.append(applyStepBtn, smoothBtn);
        box.append(msg, actions);
        sliceLimitWarnSlotEl.appendChild(box);
      }
    }

    if (sheetCountEl) {
      const sliceSheetsCount = data.slices.length > 0 ? data.slicePagination.sheets.length : 0;
      const wsW = Math.round(data.slicePagination.workspaceWidthMm);
      const wsH = Math.round(data.slicePagination.workspaceHeightMm);
      sheetCountEl.textContent = `Skärark: ${sliceSheetsCount} frigolitark + 1 pappark (arbetsyta ${wsW} × ${wsH} mm)`;
    }

    if (oversizedWarnSlotEl) {
      oversizedWarnSlotEl.replaceChildren();
      if (data.oversizedParts.length > 0) {
        const box = document.createElement('div');
        box.className = 'pv-pm-warning-banner';
        box.setAttribute('data-testid', 'pm-oversized-warning');
        box.textContent = `${data.oversizedParts.join(' · ')}. Välj en mindre skala eller en delad modell.`;
        oversizedWarnSlotEl.appendChild(box);
      }
    }

    if (preExportSummaryEl) {
      preExportSummaryEl.replaceChildren();
      const tg = data.terrainGrid;
      const inFrameActive = data.summaries.filter((s) => s.inFrame && !s.demolished);
      const assumedCount = inFrameActive.filter(
        (s) => s.isAssumedHeight || s.isDefaultHeight,
      ).length;
      const sliceSheetsCount = data.slices.length > 0 ? data.slicePagination.sheets.length : 0;
      const pavingSheetsCount = 1;
      const totalSheets = sliceSheetsCount + pavingSheetsCount;

      const titleEl = document.createElement('div');
      titleEl.className = 'pv-pm-preexport-title';
      titleEl.textContent = 'Förhandskontroll före export';

      const gridEl = document.createElement('div');
      gridEl.className = 'pv-pm-preexport-list';
      const addMetric = (k: string, v: string): void => {
        const kEl = document.createElement('span');
        kEl.className = 'pv-pm-preexport-key';
        kEl.textContent = k;
        const vEl = document.createElement('span');
        vEl.textContent = v;
        gridEl.append(kEl, vEl);
      };

      const sliceText =
        cfg.terrainMode === 'smooth'
          ? 'Slät 3D-terräng'
          : data.sliceLimitExceeded
            ? `0 skivor (stoppad > ${data.sliceLimitExceeded.max})`
            : `${data.slices.length} skivor`;
      const terrainText = tg.hasTerrainData
        ? `${formatera(tg.minZ, 1)}–${formatera(tg.maxZ, 1)} m, spänn ${formatera(tg.spanM, 1)} m`
        : '0,0–0,0 m, spänn 0,0 m (inga höjddata)';

      addMetric('Modellmått', `${Math.round(data.frame.widthMm)} × ${Math.round(data.frame.heightMm)} mm`);
      addMetric('Terrängskivor', sliceText);
      addMetric('Terränghöjd', terrainText);
      addMetric('Byggnader', `${assumedCount} av ${inFrameActive.length} hus har antagen höjd`);
      addMetric('Laserark', `${totalSheets} ark (${sliceSheetsCount} frigolit + ${pavingSheetsCount} papp)`);

      const warnings: string[] = [];
      if (data.sliceLimitExceeded) {
        warnings.push(
          `Skivantalet (${data.sliceLimitExceeded.count} st) överskrider max ${data.sliceLimitExceeded.max} st.`,
        );
      }
      if (data.oversizedParts.length > 0) {
        warnings.push(`Delar överskrider arbetsyta: ${data.oversizedParts.join(', ')}.`);
      }
      if (tg.unreasonableSpanWarning) {
        warnings.push(tg.unreasonableSpanWarning);
      }
      if (tg.rejectedOutliersCount > 0) {
        warnings.push(
          `${tg.rejectedOutliersCount} avvikande höjdpunkt${tg.rejectedOutliersCount === 1 ? '' : 'er'} filtrerades bort.`,
        );
      }
      if (assumedCount > 0) {
        warnings.push(`${assumedCount} av ${inFrameActive.length} hus har antagen höjd.`);
      }

      preExportSummaryEl.append(titleEl, gridEl);
      if (warnings.length === 0) {
        const okEl = document.createElement('div');
        okEl.className = 'pv-pm-preexport-ok';
        okEl.setAttribute('data-testid', 'pm-preexport-warnings');
        okEl.textContent = 'Inga varningar';
        preExportSummaryEl.appendChild(okEl);
      } else {
        const warnList = document.createElement('ul');
        warnList.className = 'pv-pm-preexport-warn-list';
        warnList.setAttribute('data-testid', 'pm-preexport-warnings');
        for (const w of warnings) {
          const li = document.createElement('li');
          li.textContent = w;
          warnList.appendChild(li);
        }
        preExportSummaryEl.appendChild(warnList);
      }
    }
  };

  function renderRightPanel(): void {
    const panelSec = document.createElement('section');
    panelSec.className = 'pv-card pv-panel-section pv-pm-panel';

    // 1. Scale & Model Frame
    const secScale = document.createElement('div');
    secScale.className = 'pv-pm-group';
    const hScale = document.createElement('h3');
    hScale.className = 'pv-card-title';
    hScale.textContent = sv.scaleSectionHeading;
    secScale.appendChild(hScale);

    const scaleField = document.createElement('div');
    scaleField.className = 'pv-field';
    const scaleLbl = document.createElement('label');
    scaleLbl.htmlFor = 'pv-pm-scale-select';
    scaleLbl.textContent = sv.scaleLabel;
    const scaleSel = document.createElement('select');
    scaleSel.id = 'pv-pm-scale-select';
    scaleSel.className = 'pv-select';
    scaleSel.setAttribute('data-testid', 'pm-scale-select');
    for (const denom of [200, 400, 500, 1000] as const) {
      const opt = document.createElement('option');
      opt.value = String(denom);
      const thick = (1000 * cfg.contourStepM) / denom;
      const stepTxt = cfg.contourStepM === 1 ? '1 m' : `${formatera(cfg.contourStepM, 1)} m`;
      opt.textContent = `1:${denom} (${formatera(thick, 1)} mm / ${stepTxt})`;
      opt.selected = cfg.scaleDenominator === denom;
      scaleSel.appendChild(opt);
    }
    scaleSel.addEventListener('change', () => {
      updateConfig({ ...cfg, scaleDenominator: Number(scaleSel.value) });
    });
    scaleField.append(scaleLbl, scaleSel);
    secScale.appendChild(scaleField);

    const frameGrid = document.createElement('div');
    frameGrid.className = 'pv-pm-grid-2';

    const makeNumInput = (
      label: string,
      testId: string,
      value: number,
      min: number,
      max: number,
      step: number,
      onApply: (v: number) => void,
    ): HTMLElement => {
      const wrap = document.createElement('label');
      wrap.className = 'pv-pm-mini-field';
      const lbl = document.createElement('span');
      lbl.textContent = label;
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.className = 'pv-input';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(value);
      inp.setAttribute('data-testid', testId);
      inp.addEventListener('change', () => {
        if (disposed || !inp.isConnected) return;
        const num = Number(inp.value);
        if (Number.isFinite(num)) {
          onApply(Math.max(min, Math.min(max, num)));
        }
      });
      wrap.append(lbl, inp);
      return wrap;
    };

    frameGrid.append(
      makeNumInput(sv.marginLabel, 'pm-margin-input', cfg.marginM, 5, 500, 5, (v) =>
        updateConfig({ ...cfg, marginM: v }, { resyncPanel: false }),
      ),
      makeNumInput('Ekvidistans (m)', 'pm-contour-step-input', cfg.contourStepM, 0.2, 50, 0.5, (v) =>
        updateConfig({ ...cfg, contourStepM: v }),
      ),
      makeNumInput(sv.rotationLabel, 'pm-rotation-input', cfg.rotationDeg, -180, 180, 1, (v) =>
        updateConfig({ ...cfg, rotationDeg: v }, { resyncPanel: false }),
      ),
      makeNumInput(sv.offsetELabel, 'pm-offset-e-input', cfg.offsetEM, -500, 500, 5, (v) =>
        updateConfig({ ...cfg, offsetEM: v }, { resyncPanel: false }),
      ),
      makeNumInput(sv.offsetNLabel, 'pm-offset-n-input', cfg.offsetNM, -500, 500, 5, (v) =>
        updateConfig({ ...cfg, offsetNM: v }, { resyncPanel: false }),
      ),
    );
    secScale.appendChild(frameGrid);

    const dimsEl = document.createElement('div');
    dimsEl.className = 'pv-pm-dims-readout';
    dimsEl.setAttribute('data-testid', 'pm-physical-dims');
    dimsReadoutEl = dimsEl;

    const spanEl = document.createElement('div');
    spanEl.className = 'pv-pm-dims-readout';
    spanEl.setAttribute('data-testid', 'pm-terrain-span');
    terrainSpanEl = spanEl;

    terrainWarnSlotEl = document.createElement('div');
    sliceLimitWarnSlotEl = document.createElement('div');

    // Workspace size selector (B3)
    const wsField = document.createElement('div');
    wsField.className = 'pv-field';
    const wsLbl = document.createElement('label');
    wsLbl.htmlFor = 'pv-pm-workspace-preset';
    wsLbl.textContent = 'Arbetsyta skärare / laser (mm)';
    const wsSel = document.createElement('select');
    wsSel.id = 'pv-pm-workspace-preset';
    wsSel.className = 'pv-select';
    wsSel.setAttribute('data-testid', 'pm-workspace-preset');
    const activePresetId: ModelWorkspacePresetId = workspace.presetId ?? '900x600';
    for (const preset of [
      MODEL_WORKSPACE_PRESETS['600x300'],
      MODEL_WORKSPACE_PRESETS['900x600'],
      MODEL_WORKSPACE_PRESETS['1200x900'],
      { id: 'custom' as const, label: 'Anpassad (mm)' },
    ]) {
      const opt = document.createElement('option');
      opt.value = preset.id;
      opt.textContent = preset.label;
      opt.selected = activePresetId === preset.id;
      wsSel.appendChild(opt);
    }
    wsSel.addEventListener('change', () => {
      const val = wsSel.value as ModelWorkspacePresetId;
      if (val === 'custom') {
        updateWorkspace({
          presetId: 'custom',
          widthMm: workspace.widthMm || 900,
          heightMm: workspace.heightMm || 600,
        });
      } else {
        const p = MODEL_WORKSPACE_PRESETS[val];
        updateWorkspace({ presetId: val, widthMm: p.widthMm, heightMm: p.heightMm });
      }
    });
    wsField.append(wsLbl, wsSel);

    const sheetEl = document.createElement('div');
    sheetEl.className = 'pv-pm-dims-readout';
    sheetEl.setAttribute('data-testid', 'pm-sheet-count');
    sheetCountEl = sheetEl;

    oversizedWarnSlotEl = document.createElement('div');

    secScale.append(dimsEl, spanEl, terrainWarnSlotEl, sliceLimitWarnSlotEl, wsField);

    if (activePresetId === 'custom') {
      const customGrid = document.createElement('div');
      customGrid.className = 'pv-pm-grid-2';
      customGrid.append(
        makeNumInput('Bredd (mm)', 'pm-workspace-width-input', workspace.widthMm, 50, 5000, 10, (v) => {
          if (workspace.presetId !== 'custom') return;
          updateWorkspace({ presetId: 'custom', widthMm: v, heightMm: workspace.heightMm }, { resyncPanel: false });
        }),
        makeNumInput('Höjd (mm)', 'pm-workspace-height-input', workspace.heightMm, 50, 5000, 10, (v) => {
          if (workspace.presetId !== 'custom') return;
          updateWorkspace({ presetId: 'custom', widthMm: workspace.widthMm, heightMm: v }, { resyncPanel: false });
        }),
      );
      secScale.appendChild(customGrid);
    }

    secScale.append(sheetEl, oversizedWarnSlotEl);
    updatePanelDimensionReadouts();

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'pv-btn pv-btn-sm';
    resetBtn.setAttribute('data-testid', 'pm-reset-frame-btn');
    resetBtn.append(makeIcon(RotateCcw), document.createTextNode(sv.resetFrameBtn));
    resetBtn.addEventListener('click', () => {
      updateConfig({ ...cfg, marginM: 60, offsetEM: 0, offsetNM: 0, rotationDeg: 0 });
    });
    secScale.appendChild(resetBtn);

    // 2. Sockel & STL Mode
    const secSockel = document.createElement('div');
    secSockel.className = 'pv-pm-group';
    const hSockel = document.createElement('h4');
    hSockel.className = 'pv-panel-subheading';
    hSockel.textContent = sv.sockelSectionHeading;
    secSockel.appendChild(hSockel);

    const sockelGrid = document.createElement('div');
    sockelGrid.className = 'pv-pm-grid-2';
    sockelGrid.appendChild(
      makeNumInput(sv.sockelDepthLabel, 'pm-sockel-depth-input', cfg.sockelDepthM, 0.5, 25, 0.5, (v) =>
        updateConfig({ ...cfg, sockelDepthM: v }, { resyncPanel: false }),
      ),
    );

    const stlModeWrap = document.createElement('label');
    stlModeWrap.className = 'pv-pm-mini-field pv-pm-field-full';
    const stlLbl = document.createElement('span');
    stlLbl.textContent = sv.stlModeLabel;
    const stlSel = document.createElement('select');
    stlSel.className = 'pv-select';
    stlSel.setAttribute('data-testid', 'pm-stl-mode-select');
    for (const [val, label, title] of [
      ['flat_grid', 'Plattlagt på Z=0 (med bas)', sv.stlModeFlatGrid],
      ['terrain_coords', sv.stlModeTerrainCoords, sv.stlModeTerrainCoords],
    ] as const) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      opt.title = title;
      opt.selected = cfg.stlLayoutMode === val;
      stlSel.appendChild(opt);
    }
    stlSel.addEventListener('change', () => {
      updateConfig(
        { ...cfg, stlLayoutMode: stlSel.value as PhysicalModelConfig['stlLayoutMode'] },
        { resyncPanel: false },
      );
    });
    stlModeWrap.append(stlLbl, stlSel);
    sockelGrid.appendChild(stlModeWrap);
    secSockel.appendChild(sockelGrid);

    // 3. Surrounding Buildings Editor + List (B7, B8)
    const inFrameSummaries = data.summaries.filter((s) => s.inFrame);
    const outsideCount = data.summaries.length - inFrameSummaries.length;
    const visibleSummaries = showOutsideBuildings ? data.summaries : inFrameSummaries;

    const secBldg = document.createElement('div');
    secBldg.className = 'pv-pm-group';
    const hBldg = document.createElement('h4');
    hBldg.className = 'pv-panel-subheading';
    hBldg.textContent =
      outsideCount > 0 && !showOutsideBuildings
        ? `${sv.buildingsSectionHeading} (${inFrameSummaries.length})`
        : `${sv.buildingsSectionHeading} (${visibleSummaries.length})`;
    secBldg.appendChild(hBldg);

    const activeSummary =
      selectedBuildingId !== null
        ? data.summaries.find((s) => s.id === selectedBuildingId) ?? null
        : null;

    if (activeSummary) {
      const editor = document.createElement('div');
      editor.className = 'pv-pm-bldg-editor';
      editor.setAttribute('data-testid', 'pm-bldg-editor');

      const edHead = document.createElement('div');
      edHead.className = 'pv-pm-bldg-editor-head';
      const edTitle = document.createElement('strong');
      edTitle.textContent =
        activeSummary.isAssumedHeight || activeSummary.isDefaultHeight
          ? `Redigerar ${activeSummary.label} (antagen höjd *)`
          : `Redigerar ${activeSummary.label}`;
      const deselBtn = document.createElement('button');
      deselBtn.type = 'button';
      deselBtn.className = 'pv-btn pv-btn-sm';
      deselBtn.textContent = 'Stäng';
      deselBtn.addEventListener('click', () => {
        selectedBuildingId = null;
        scene3dCtl?.setSelectedBuilding(null);
        renderRightPanel();
      });
      edHead.append(edTitle, deselBtn);
      editor.appendChild(edHead);

      const edGrid = document.createElement('div');
      edGrid.className = 'pv-pm-grid-2';

      edGrid.appendChild(
        makeNumInput(sv.bldgHeightLabel, 'pm-bldg-height-input', activeSummary.heightM, 1, 150, 0.5, (v) =>
          updateBuildingOverride(activeSummary.id, { heightM: v }, { syncHeight: true }),
        ),
      );

      const rfWrap = document.createElement('label');
      rfWrap.className = 'pv-pm-mini-field';
      const rfLbl = document.createElement('span');
      rfLbl.textContent = sv.bldgRoofFormLabel;
      const rfSel = document.createElement('select');
      rfSel.className = 'pv-select';
      rfSel.setAttribute('data-testid', 'pm-bldg-roof-form-select');
      for (const [val, lbl] of [
        ['platt', 'Platt'],
        ['sadeltak', 'Sadeltak'],
        ['valmat', 'Valmat'],
        ['pulpettak', 'Pulpettak'],
      ] as const) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = lbl;
        opt.selected = activeSummary.roofForm === val;
        rfSel.appendChild(opt);
      }
      rfSel.addEventListener('change', () => {
        const nextForm = rfSel.value as SurroundingRoofForm;
        const nextPitch =
          nextForm === 'platt'
            ? 0
            : activeSummary.roofPitchDeg > 0
              ? activeSummary.roofPitchDeg
              : nextForm === 'pulpettak'
                ? 15
                : 22;
        updateBuildingOverride(activeSummary.id, {
          roofForm: nextForm,
          roofPitchDeg: nextPitch,
        });
      });
      rfWrap.append(rfLbl, rfSel);
      edGrid.appendChild(rfWrap);

      const pitchInpWrap = document.createElement('label');
      pitchInpWrap.className = 'pv-pm-mini-field';
      const pitchLbl = document.createElement('span');
      pitchLbl.textContent = sv.bldgRoofPitchLabel;
      const pitchInp = document.createElement('input');
      pitchInp.type = 'number';
      pitchInp.className = 'pv-input';
      pitchInp.min = '0';
      pitchInp.max = '45';
      pitchInp.step = '1';
      pitchInp.value = String(activeSummary.roofPitchDeg);
      pitchInp.disabled = activeSummary.roofForm === 'platt';
      pitchInp.setAttribute('data-testid', 'pm-bldg-roof-pitch-input');
      pitchInp.addEventListener('change', () => {
        const num = Number(pitchInp.value);
        if (Number.isFinite(num)) {
          updateBuildingOverride(activeSummary.id, {
            roofPitchDeg: Math.max(0, Math.min(45, num)),
          });
        }
      });
      pitchInpWrap.append(pitchLbl, pitchInp);
      edGrid.appendChild(pitchInpWrap);

      const ridgeWrap = document.createElement('label');
      ridgeWrap.className = 'pv-pm-mini-field';
      const ridgeLbl = document.createElement('span');
      ridgeLbl.textContent = sv.bldgRidgeModeLabel;
      const ridgeSel = document.createElement('select');
      ridgeSel.className = 'pv-select';
      ridgeSel.setAttribute('data-testid', 'pm-bldg-ridge-mode-select');
      for (const [val, lbl] of [
        ['auto', 'Automatisk'],
        ['across', 'Tvärs'],
        ['angle', 'Egen vinkel'],
      ] as const) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = lbl;
        opt.selected = activeSummary.ridgeMode === val;
        ridgeSel.appendChild(opt);
      }
      ridgeSel.addEventListener('change', () => {
        updateBuildingOverride(activeSummary.id, { ridgeMode: ridgeSel.value as RidgeMode });
      });
      ridgeWrap.append(ridgeLbl, ridgeSel);
      edGrid.appendChild(ridgeWrap);

      if (activeSummary.ridgeMode === 'angle') {
        edGrid.appendChild(
          makeNumInput(
            sv.bldgRidgeAngleLabel,
            'pm-bldg-ridge-angle-input',
            activeSummary.ridgeAngleDeg,
            -180,
            180,
            5,
            (v) => updateBuildingOverride(activeSummary.id, { ridgeAngleDeg: v }),
          ),
        );
      }

      editor.appendChild(edGrid);

      const demLbl = document.createElement('label');
      demLbl.className = 'pv-sol-check-row pv-mt-sm';
      const demCb = document.createElement('input');
      demCb.type = 'checkbox';
      demCb.checked = activeSummary.demolished;
      demCb.setAttribute('data-testid', 'pm-bldg-demolished-check');
      demCb.addEventListener('change', () => {
        updateBuildingOverride(
          activeSummary.id,
          { demolished: demCb.checked },
          { syncDemolished: true },
        );
      });
      demLbl.append(demCb, document.createTextNode(sv.bldgDemolishedLabel));
      editor.appendChild(demLbl);

      secBldg.appendChild(editor);
    } else {
      const hint = document.createElement('p');
      hint.className = 'pv-hint';
      hint.textContent = sv.buildingsHint;
      secBldg.appendChild(hint);
    }

    if (outsideCount > 0) {
      const outsideBar = document.createElement('div');
      outsideBar.className = 'pv-pm-outside-bar';

      const outsideNote = document.createElement('span');
      outsideNote.className = 'pv-pm-outside-note';
      outsideNote.setAttribute('data-testid', 'pm-outside-buildings-count');
      outsideNote.textContent = `${outsideCount} utanför utsnittet`;

      const showOutLbl = document.createElement('label');
      showOutLbl.className = 'pv-sol-check-row';
      const showOutCb = document.createElement('input');
      showOutCb.type = 'checkbox';
      showOutCb.checked = showOutsideBuildings;
      showOutCb.setAttribute('data-testid', 'pm-show-outside-buildings');
      showOutCb.addEventListener('change', () => {
        showOutsideBuildings = showOutCb.checked;
        renderRightPanel();
      });
      showOutLbl.append(showOutCb, document.createTextNode('Visa även utanför utsnitt'));

      outsideBar.append(outsideNote, showOutLbl);
      secBldg.appendChild(outsideBar);
    }

    if (data.summaries.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'pv-hint';
      empty.textContent = sv.noSurroundingBuildings;
      secBldg.appendChild(empty);
    } else if (visibleSummaries.length === 0) {
      const emptyInFrame = document.createElement('p');
      emptyInFrame.className = 'pv-hint';
      emptyInFrame.textContent = 'Inga omgivande byggnader inom modellutsnittet.';
      secBldg.appendChild(emptyInFrame);
    } else {
      const bulkBar = document.createElement('div');
      bulkBar.className = 'pv-pm-bulk-bar';

      const bulkActions = document.createElement('div');
      bulkActions.className = 'pv-pm-bulk-actions';

      const btnSelAssumed = document.createElement('button');
      btnSelAssumed.type = 'button';
      btnSelAssumed.className = 'pv-btn pv-btn-sm';
      btnSelAssumed.setAttribute('data-testid', 'pm-bulk-select-assumed-btn');
      btnSelAssumed.textContent = 'Markera antagna';

      const btnSelAll = document.createElement('button');
      btnSelAll.type = 'button';
      btnSelAll.className = 'pv-btn pv-btn-sm';
      btnSelAll.setAttribute('data-testid', 'pm-bulk-select-all-btn');
      btnSelAll.textContent = 'Alla';

      const btnSelClear = document.createElement('button');
      btnSelClear.type = 'button';
      btnSelClear.className = 'pv-btn pv-btn-sm';
      btnSelClear.setAttribute('data-testid', 'pm-bulk-clear-btn');
      btnSelClear.textContent = 'Avmarkera';

      bulkActions.append(btnSelAssumed, btnSelAll, btnSelClear);

      const bulkHeightLabel = document.createElement('span');
      bulkHeightLabel.className = 'pv-pm-bulk-label';
      bulkHeightLabel.textContent = 'Sätt höjd för alla markerade (m)';

      const bulkHeightRow = document.createElement('div');
      bulkHeightRow.className = 'pv-pm-bulk-height-row';

      const bulkInp = document.createElement('input');
      bulkInp.type = 'number';
      bulkInp.className = 'pv-input';
      bulkInp.min = '1';
      bulkInp.max = '150';
      bulkInp.step = '0.5';
      bulkInp.value = bulkHeightDraft;
      bulkInp.setAttribute('aria-label', 'Sätt höjd för alla markerade');
      bulkInp.setAttribute('data-testid', 'pm-bulk-height-input');
      bulkInp.addEventListener('input', () => {
        bulkHeightDraft = bulkInp.value;
      });

      const bulkApplyBtn = document.createElement('button');
      bulkApplyBtn.type = 'button';
      bulkApplyBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
      bulkApplyBtn.setAttribute('data-testid', 'pm-bulk-height-apply-btn');

      const syncBulkApplyState = (): void => {
        const selectedVisible = visibleSummaries.filter((s) =>
          selectedBulkBuildingIds.has(s.id),
        );
        bulkApplyBtn.disabled = selectedVisible.length === 0;
        bulkApplyBtn.textContent =
          selectedVisible.length > 0
            ? `Sätt höjd (${selectedVisible.length})`
            : 'Sätt höjd';
      };

      bulkApplyBtn.addEventListener('click', () => {
        const parsed = Number(bulkInp.value);
        if (!Number.isFinite(parsed)) return;
        const targetIds = visibleSummaries
          .filter((s) => selectedBulkBuildingIds.has(s.id))
          .map((s) => s.id);
        bulkHeightDraft = String(parsed);
        applyBulkBuildingHeight(targetIds, parsed);
      });

      bulkHeightRow.append(bulkInp, bulkApplyBtn);
      bulkBar.append(bulkActions, bulkHeightLabel, bulkHeightRow);
      secBldg.appendChild(bulkBar);

      const bldgList = document.createElement('div');
      bldgList.className = 'pv-sol-buildings-list';
      bldgList.setAttribute('data-testid', 'pm-bldg-list');

      const rowCheckboxes = new Map<string, HTMLInputElement>();
      for (const s of visibleSummaries.slice(0, 60)) {
        const rowWrap = document.createElement('div');
        rowWrap.className = 'pv-pm-bldg-row';

        const selCb = document.createElement('input');
        selCb.type = 'checkbox';
        selCb.className = 'pv-pm-bldg-check';
        selCb.checked = selectedBulkBuildingIds.has(s.id);
        selCb.setAttribute('aria-label', `Markera ${s.label}`);
        selCb.setAttribute('data-testid', 'pm-bldg-select');
        selCb.dataset.buildingId = s.id;
        selCb.addEventListener('change', () => {
          if (selCb.checked) selectedBulkBuildingIds.add(s.id);
          else selectedBulkBuildingIds.delete(s.id);
          syncBulkApplyState();
        });
        rowCheckboxes.set(s.id, selCb);

        const row = document.createElement('button');
        row.type = 'button';
        row.className =
          s.id === selectedBuildingId ? 'pv-pm-bldg-item is-active' : 'pv-pm-bldg-item';
        row.setAttribute('data-testid', `pm-bldg-item-${s.id}`);

        const left = document.createElement('span');
        left.className = 'pv-pm-bldg-item-label';
        const roofTxt =
          s.roofForm === 'platt' ? 'Platt' : `${s.roofForm} ${Math.round(s.roofPitchDeg)}°`;
        left.textContent = `${s.label} · ${formatera(s.heightM, 1)} m · ${roofTxt}`;

        const metaWrap = document.createElement('span');
        metaWrap.className = 'pv-pm-bldg-meta';
        if (s.isAssumedHeight || s.isDefaultHeight) {
          const assumedBadge = document.createElement('span');
          assumedBadge.className = 'pv-pm-assumed-badge';
          assumedBadge.setAttribute('data-testid', 'pm-assumed-height-badge');
          assumedBadge.textContent = 'Antagen höjd *';
          metaWrap.appendChild(assumedBadge);
        }

        const right = document.createElement('span');
        right.className = 'pv-pm-bldg-tag';
        right.textContent = s.demolished ? 'Rivs' : s.inFrame ? 'I ram' : 'Utanför';
        metaWrap.appendChild(right);

        row.append(left, metaWrap);
        row.addEventListener('click', () => {
          selectedBuildingId = s.id;
          scene3dCtl?.setSelectedBuilding(s.id);
          renderRightPanel();
        });
        rowWrap.append(selCb, row);
        bldgList.appendChild(rowWrap);
      }

      btnSelAssumed.addEventListener('click', () => {
        selectedBulkBuildingIds.clear();
        for (const s of visibleSummaries) {
          if (s.isAssumedHeight || s.isDefaultHeight) {
            selectedBulkBuildingIds.add(s.id);
          }
        }
        for (const [id, cb] of rowCheckboxes.entries()) {
          cb.checked = selectedBulkBuildingIds.has(id);
        }
        syncBulkApplyState();
      });

      btnSelAll.addEventListener('click', () => {
        for (const s of visibleSummaries) {
          selectedBulkBuildingIds.add(s.id);
        }
        for (const [id, cb] of rowCheckboxes.entries()) {
          cb.checked = selectedBulkBuildingIds.has(id);
        }
        syncBulkApplyState();
      });

      btnSelClear.addEventListener('click', () => {
        selectedBulkBuildingIds.clear();
        for (const cb of rowCheckboxes.values()) {
          cb.checked = false;
        }
        syncBulkApplyState();
      });

      syncBulkApplyState();

      if (visibleSummaries.length > 60) {
        const more = document.createElement('p');
        more.className = 'pv-hint';
        more.textContent = `Visar de 60 första av ${visibleSummaries.length} omgivande byggnader.`;
        bldgList.appendChild(more);
      }
      secBldg.appendChild(bldgList);
    }

    // 4. Paving & Milling Layer Checkboxes
    const secPaving = document.createElement('details');
    secPaving.className = 'pv-pm-group';
    secPaving.open = subView === 'paving';
    const hPaving = document.createElement('summary');
    hPaving.className = 'pv-panel-subheading pv-pm-summary-toggle';
    hPaving.textContent = sv.pavingSectionHeading;
    secPaving.appendChild(hPaving);

    const makeToggle = (
      label: string,
      checked: boolean,
      testId: string,
      onChange: (next: boolean) => void,
    ): HTMLLabelElement => {
      const lbl = document.createElement('label');
      lbl.className = 'pv-sol-check-row';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = checked;
      cb.setAttribute('data-testid', testId);
      cb.addEventListener('change', () => onChange(cb.checked));
      lbl.append(cb, document.createTextNode(label));
      return lbl;
    };

    const togglesWrap = document.createElement('div');
    togglesWrap.className = 'pv-pm-checks-col';
    togglesWrap.append(
      makeToggle(
        sv.cutBuildingsFromCardboardLabel,
        cfg.cutBuildingsFromCardboard,
        'pm-cut-buildings-check',
        (v) => updateConfig({ ...cfg, cutBuildingsFromCardboard: v }, { resyncPanel: false }),
      ),
      makeToggle(
        sv.engravePlanBoundaryLabel,
        cfg.engravePlanBoundary,
        'pm-engrave-plan-boundary-check',
        (v) => updateConfig({ ...cfg, engravePlanBoundary: v }, { resyncPanel: false }),
      ),
      makeToggle(
        sv.engravePropertyBoundsLabel,
        cfg.engravePropertyBounds,
        'pm-engrave-property-bounds-check',
        (v) => updateConfig({ ...cfg, engravePropertyBounds: v }, { resyncPanel: false }),
      ),
    );
    secPaving.appendChild(togglesWrap);

    if (data.cutout.sourceLayers.length > 0) {
      const layerList = document.createElement('div');
      layerList.className = 'pv-sol-buildings-list';
      layerList.setAttribute('data-testid', 'pm-paving-layers-list');
      const catLabel: Record<CardboardLayerCategory, string> = {
        cut_road: 'CUT väg',
        mill_curb: 'MILL kantsten',
        mill_detail: 'MILL detalj',
        ignore: 'Övrigt',
      };
      for (const info of data.cutout.sourceLayers) {
        const defaultEnabled = classifyCardboardSourceLayer(info.layerName) !== 'ignore';
        const checked =
          cfg.engraveLayers[info.layerName] !== undefined
            ? Boolean(cfg.engraveLayers[info.layerName])
            : defaultEnabled;
        const row = document.createElement('label');
        row.className = 'pv-pm-layer-row';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = checked;
        cb.setAttribute('data-testid', `pm-layer-toggle-${slugifyLayer(info.layerName)}`);
        cb.addEventListener('change', () => {
          updateConfig(
            {
              ...cfg,
              engraveLayers: { ...cfg.engraveLayers, [info.layerName]: cb.checked },
            },
            { resyncPanel: false },
          );
        });
        const nameSpan = document.createElement('span');
        nameSpan.className = 'pv-pm-layer-name';
        nameSpan.textContent = info.layerName;
        const badgeSpan = document.createElement('span');
        badgeSpan.className = 'pv-pm-bldg-tag';
        badgeSpan.textContent = `${catLabel[info.defaultCategory]} (${info.featureCount})`;
        row.append(cb, nameSpan, badgeSpan);
        layerList.appendChild(row);
      }
      secPaving.appendChild(layerList);
    }

    // 5. Exports (B10 pre-export verification + action buttons)
    const secExport = document.createElement('div');
    secExport.className = 'pv-pm-group';
    const hExport = document.createElement('h4');
    hExport.className = 'pv-panel-subheading';
    hExport.textContent = sv.exportSectionHeading;
    secExport.appendChild(hExport);

    const preExportEl = document.createElement('div');
    preExportEl.className = 'pv-pm-preexport';
    preExportEl.setAttribute('data-testid', 'pm-preexport-summary');
    preExportSummaryEl = preExportEl;
    secExport.appendChild(preExportEl);
    updatePanelDimensionReadouts();

    const zipBtn = document.createElement('button');
    zipBtn.type = 'button';
    zipBtn.className = 'pv-btn pv-btn-primary pv-pm-zip-btn';
    zipBtn.setAttribute('data-testid', 'pm-export-zip-btn');
    zipBtn.append(makeIcon(Archive), document.createTextNode(sv.exportZipBtn));
    zipBtn.addEventListener('click', async () => {
      zipBtn.disabled = true;
      try {
        const bytes = await exportPhysicalModelZip({
          buildings: data.buildings,
          terrainSlices: data.slices,
          terrainMesh: data.terrainMesh,
          pavingCutout: data.cutout,
          frame: data.frame,
          cfg,
          meta: ctx.metadata,
          workspace,
        });
        const fname = `${ctx.baseName}_fysisk_modell_1_${cfg.scaleDenominator}.zip`;
        await saveBinaryFile(bytes, fname, 'ZIP-arkiv', '.zip');
        ctx.onFeedback({ kind: 'ok', message: `Modellpaket exporterat: ${fname}` });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        ctx.onFeedback({ kind: 'err', message: `Kunde inte exportera modellpaket: ${msg}` });
      } finally {
        zipBtn.disabled = false;
      }
    });
    secExport.appendChild(zipBtn);

    const exportGrid = document.createElement('div');
    exportGrid.className = 'pv-pm-export-grid';
    const enc = new TextEncoder();

    const addExportBtn = (
      label: string,
      testId: string,
      icon: Parameters<typeof createElement>[0],
      action: () => Promise<void>,
      fullWidth = false,
    ): void => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = fullWidth ? 'pv-btn pv-btn-sm pv-pm-export-full' : 'pv-btn pv-btn-sm';
      btn.setAttribute('data-testid', testId);
      btn.title = label;
      btn.append(makeIcon(icon), document.createTextNode(label));
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await action();
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          ctx.onFeedback({ kind: 'err', message: `Exportfel: ${msg}` });
        } finally {
          btn.disabled = false;
        }
      });
      exportGrid.appendChild(btn);
    };

    addExportBtn(sv.exportStlProposalBtn, 'pm-export-stl-proposal-btn', Box, async () => {
      const bytes = exportPhysicalBuildingsToBinaryStl(data.buildings, cfg, 'proposal');
      const fname = `${ctx.baseName}_hus_forslag_1_${cfg.scaleDenominator}.stl`;
      await saveBinaryFile(bytes, fname, 'STL 3D-modell', '.stl');
      ctx.onFeedback({ kind: 'ok', message: `STL exporterad: ${fname}` });
    });

    addExportBtn(sv.exportStlSurroundingBtn, 'pm-export-stl-surrounding-btn', Box, async () => {
      const bytes = exportPhysicalBuildingsToBinaryStl(data.buildings, cfg, 'surrounding');
      const fname = `${ctx.baseName}_hus_omgivning_1_${cfg.scaleDenominator}.stl`;
      await saveBinaryFile(bytes, fname, 'STL 3D-modell', '.stl');
      ctx.onFeedback({ kind: 'ok', message: `STL exporterad: ${fname}` });
    });

    addExportBtn(sv.exportSlicesDxfBtn, 'pm-export-slices-dxf-btn', Layers, async () => {
      const dxf = exportTerrainSlicesDxf(data.slices, data.frame, { layout: 'sheets' });
      const fname = `${ctx.baseName}_mark_frigolit_1m.dxf`;
      await saveBinaryFile(enc.encode(dxf), fname, 'AutoCAD DXF', '.dxf');
      ctx.onFeedback({ kind: 'ok', message: `Frigolit-DXF exporterad: ${fname}` });
    });

    addExportBtn(sv.exportSlicesSvgBtn, 'pm-export-slices-svg-btn', FileCode2, async () => {
      const svg = exportTerrainSlicesSvg(data.slices, data.frame, { layout: 'sheets' });
      const fname = `${ctx.baseName}_mark_frigolit_1m.svg`;
      await saveBinaryFile(enc.encode(svg), fname, 'SVG-vektor', '.svg');
      ctx.onFeedback({ kind: 'ok', message: `Frigolit-SVG exporterad: ${fname}` });
    });

    addExportBtn(sv.exportTerrainStlBtn, 'pm-export-terrain-stl-btn', Box, async () => {
      const bytes = exportTerrainMeshToBinaryStl(data.terrainMesh, cfg);
      const fname = `${ctx.baseName}_mark_3d_terrang.stl`;
      await saveBinaryFile(bytes, fname, 'STL 3D-modell', '.stl');
      ctx.onFeedback({ kind: 'ok', message: `Terräng-STL exporterad: ${fname}` });
    });

    addExportBtn(sv.exportPavingDxfBtn, 'pm-export-paving-dxf-btn', Scissors, async () => {
      const dxf = exportPavingCardboardDxf(data.cutout, data.frame);
      const fname = `${ctx.baseName}_papp_fras.dxf`;
      await saveBinaryFile(enc.encode(dxf), fname, 'AutoCAD DXF', '.dxf');
      ctx.onFeedback({ kind: 'ok', message: `Papp & fräs DXF exporterad: ${fname}` });
    });

    addExportBtn(sv.exportPavingSvgBtn, 'pm-export-paving-svg-btn', FileCode2, async () => {
      const svg = exportPavingCardboardSvg(data.cutout, data.frame);
      const fname = `${ctx.baseName}_papp_fras.svg`;
      await saveBinaryFile(enc.encode(svg), fname, 'SVG-vektor', '.svg');
      ctx.onFeedback({ kind: 'ok', message: `Papp & fräs SVG exporterad: ${fname}` });
    });

    addExportBtn(sv.exportPavingPdfBtn, 'pm-export-paving-pdf-btn', FileDown, async () => {
      const bytes = await exportPavingCardboardPdf(data.cutout, data.frame);
      const fname = `${ctx.baseName}_papp_fras_1_1.pdf`;
      await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
      ctx.onFeedback({ kind: 'ok', message: `Papp & fräs 1:1 PDF exporterad: ${fname}` });
    });

    addExportBtn(
      sv.exportAssemblyPdfBtn,
      'pm-export-assembly-pdf-btn',
      FileDown,
      async () => {
        const bytes = await exportAssemblyKeyPdf(data.buildings, data.frame, cfg, ctx.metadata);
        const fname = `${ctx.baseName}_monteringskarta.pdf`;
        await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
        ctx.onFeedback({ kind: 'ok', message: `Monteringskarta PDF exporterad: ${fname}` });
      },
      true,
    );

    secExport.appendChild(exportGrid);

    panelSec.append(secScale, secSockel, secBldg, secPaving, secExport);
    ctx.panelEl.replaceChildren(panelSec);
  }

  // Event listeners for toolbar
  btn3d.addEventListener('click', () => {
    if (subView === '3d') return;
    subView = '3d';
    renderSubViewStage();
    renderRightPanel();
  });
  btnSlices.addEventListener('click', () => {
    if (subView === 'slices') return;
    subView = 'slices';
    renderSubViewStage();
    renderRightPanel();
  });
  btnPaving.addEventListener('click', () => {
    if (subView === 'paving') return;
    subView = 'paving';
    renderSubViewStage();
    renderRightPanel();
  });
  btnStepped.addEventListener('click', () => {
    if (cfg.terrainMode === 'stepped') return;
    updateConfig({ ...cfg, terrainMode: 'stepped' }, { resyncPanel: false });
  });
  btnSmooth.addEventListener('click', () => {
    if (cfg.terrainMode === 'smooth') return;
    updateConfig({ ...cfg, terrainMode: 'smooth' }, { resyncPanel: false });
  });
  sliceLevelSel.addEventListener('change', () => {
    selectedSliceLevel = sliceLevelSel.value === 'all' ? 'all' : Number(sliceLevelSel.value);
    if (slicesCanvasEl) {
      drawSlicesCanvas(slicesCanvasEl, data, selectedSliceLevel, cfg);
    }
  });

  toolbarZipBtn.addEventListener('click', () => {
    const panelZipBtn = ctx.panelEl.querySelector<HTMLButtonElement>('[data-testid="pm-export-zip-btn"]');
    panelZipBtn?.click();
  });

  renderRightPanel();
  ctx.bindCardClearance(card, () => {
    if (disposed) return;
    if (subView === '3d') scene3dCtl?.resize();
    else if (subView === 'slices' && slicesCanvasEl) {
      drawSlicesCanvas(slicesCanvasEl, data, selectedSliceLevel, cfg);
    } else if (subView === 'paving' && pavingCanvasEl) {
      drawPavingCanvas(pavingCanvasEl, data, cfg);
    }
  });
  renderSubViewStage();

  resizeListener = () => {
    if (disposed) return;
    if (subView === '3d') scene3dCtl?.resize();
    else if (subView === 'slices' && slicesCanvasEl) {
      drawSlicesCanvas(slicesCanvasEl, data, selectedSliceLevel, cfg);
    } else if (subView === 'paving' && pavingCanvasEl) {
      drawPavingCanvas(pavingCanvasEl, data, cfg);
    }
  };
  window.addEventListener('resize', resizeListener);

  return {
    dispose(): void {
      disposed = true;
      disconnectSubViewObserver();
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (resizeListener) {
        window.removeEventListener('resize', resizeListener);
        resizeListener = null;
      }
      if (scene3dCtl) {
        scene3dCtl.dispose();
        scene3dCtl = null;
      }
      slicesCanvasEl = null;
      pavingCanvasEl = null;
      dimsReadoutEl = null;
      terrainSpanEl = null;
      terrainWarnSlotEl = null;
      sliceLimitWarnSlotEl = null;
      sheetCountEl = null;
      oversizedWarnSlotEl = null;
      preExportSummaryEl = null;
    },
  };
}
