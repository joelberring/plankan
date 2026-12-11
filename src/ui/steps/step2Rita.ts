import {
  Check,
  ChevronDown,
  Compass,
  createElement,
  Crosshair,
  FilePlus2,
  Focus,
  Import,
  Layers,
  Magnet,
  Maximize2,
  Pencil,
  Redo2,
  Save,
  SlidersHorizontal,
  Spline,
  Trash2,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide';
import {
  BoverketCatalog,
  NEUTRAL_PROFILE_ID,
  formatera,
  formateraHogst,
  getOverlappingFacesForFace,
  GRID_STEP_OPTIONS_M,
  inferEgenskapSymbol,
  OSNAP_TOGGLE_MODES,
  parseDecimal,
  POLAR_STEP_OPTIONS,
  SNAP_MODE_LABELS_SV,
  SWEREF99_ZONER,
  type BoundaryRole,
  type Coord2D,
  type FaceLayerName,
  type PlanLayersMap,
  type PlanMetadata,
  type PolarStepDeg,
  type SnapMode,
} from '../../engine';
import { CanvasBackend } from '../../render/canvasBackend';
import { GrundkartaBitmapCache } from '../../render/grundkartaCache';
import {
  chooseMapFitScale,
  computePlacedPlanLabels,
  computePlanBounds,
  computeRobustGrundkartaBounds,
  MAP_SCALE_CHOICES,
  paperMmToWorld,
  renderMapToPainter,
  worldToPaperMm,
  type CadOverlayBoundaryEdge,
  type CadOverlayInput,
  type CadOverlaySelectionBox,
  type CadOverlayVertexHandle,
  type GrundkartaLayerRenderItem,
  type LabelPositionOverrides,
  type MapViewport,
  type PlacedPlanLabel,
} from '../../render/mapView';
import { I18N_SV } from '../i18n-sv';
import { setElementTooltip } from '../tooltip';
import { renderBoundarySwatchSvg, renderLegendSwatchSvg } from '../legend/legendSwatch';
import {
  buildFeaturePropsFromLegendItem,
  countLegendItemUsage,
  extractInitialParamsFromFormulering,
  extractSubscriptIndexFromBeteckning,
  legendItemDisplayTitle,
  legendSignature,
  type PlanLegendItem,
} from '../legend/planLegend';
import {
  createDefaultPlanLayerVisibility,
  renderGrundkartaLayerPanel,
  renderPlanLayerPanel,
  type GrundkartaLayerState,
  type PlanLayerCounts,
  type PlanLayerVisibility,
} from '../panels/layerPanel';
import { renderProvisionPanel } from '../panels/provisionPanel';
import {
  CAD_TOOL_HINTS_SV,
  formatSymbolTypLabelSv,
  type ArcSubMode,
  type CadSelection,
  type DrawController,
  type OffsetDirectionMode,
  type PickedProvisionResult,
  type TransformSubMode,
} from '../tools/drawController';
import { createNumericInputBar } from '../tools/numericInput';
import { attachCadShortcuts } from '../tools/shortcuts';
import { renderToolRail } from '../tools/toolRail';
import { openToolWheel } from '../tools/toolWheel';
import { syncScaleSelect } from '../scaleSelect';
import { classifyWheelNav } from '../tools/wheelNav';

const CSS_PX_PER_MM = 96.0 / 25.4;
const isMacPlatform =
  typeof navigator !== 'undefined' &&
  /Mac|iPod|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');

function makeIcon(iconNode: Parameters<typeof createElement>[0], size = 15): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export interface ExtraLayerToggles {
  readonly administrativGrans: boolean;
  readonly sekundarEgenskapsgrans: boolean;
  readonly illustrationLinjer: boolean;
  readonly illustrationText: boolean;
}

export interface Step2State {
  readonly controller: DrawController;
  readonly metadata: PlanMetadata | null;
  readonly planFileName: string | null;
  readonly grundkartaLayers: readonly GrundkartaLayerRenderItem[];
  readonly grundkartaLayerStates?: GrundkartaLayerState[];
  readonly collapsedGkGroups?: Set<string>;
  readonly collapsedPanelSections?: Set<string>;
  readonly planLegend?: readonly PlanLegendItem[];
  readonly activeLegendItemId?: string | null;
  readonly extraLayerToggles?: ExtraLayerToggles;
  readonly labelPositions?: LabelPositionOverrides;
  readonly viewCenter: { e: number; n: number };
  readonly viewOrigin: { e: number; n: number };
  readonly scaleDenominator: number;
  readonly crs: string;
  readonly profileId?: string;
  readonly highlightPoint?: {
    readonly x: number;
    readonly y: number;
    readonly severity?: 'error' | 'warning' | 'info';
  } | null;
  readonly hasFocusedIssue?: boolean;
  readonly feedback: { readonly kind: 'ok' | 'err'; readonly message: string } | null;
  readonly isModalOpen?: () => boolean;
}

export interface Step2Callbacks {
  readonly onGraphMutated: () => PlanLayersMap;
  readonly onMetadataChanged: (patch: Partial<PlanMetadata>) => void;
  readonly onNewPlan: () => void;
  readonly onSavePlan: () => Promise<void>;
  readonly onCrsChanged: (crs: string) => void;
  readonly onViewChanged: (centerE: number, centerN: number, scaleDenominator: number) => void;
  readonly onCursorMoved: (n: number, e: number) => void;
  readonly getLatestLayers: () => PlanLayersMap;
  readonly onGrundkartaLayersChanged?: () => void;
  readonly onRemoveCadUnderlay?: (sourceFileName: string) => void;
  readonly onAddCadUnderlay?: () => Promise<void>;
  readonly onSelectLegendItem?: (id: string | null) => void;
  readonly onAddStarterLegend?: () => void;
  readonly onOpenTeckenforklaring?: () => void;
  readonly onOpenUnderlag?: () => void;
  readonly onLabelPositionsChanged?: (next: LabelPositionOverrides) => void;
}

function collectUnboundBoundaryEdges(
  controller: DrawController,
): CadOverlayBoundaryEdge[] {
  const faceBoundEdgeIds = new Set<string>();
  for (const face of controller.graph.faces.values()) {
    for (const eid of face.edgeIds) faceBoundEdgeIds.add(eid);
  }
  const out: CadOverlayBoundaryEdge[] = [];
  for (const edge of controller.graph.edges.values()) {
    if (faceBoundEdgeIds.has(edge.id) && !edge.roles.includes('administrativ_grans')) continue;
    const role = edge.roles.find(
      (r) =>
        r === 'administrativ_grans' ||
        r === 'planomradesgrans' ||
        r === 'anvandningsgrans' ||
        r === 'egenskapsgrans' ||
        r === 'sekundar_egenskapsgrans',
    );
    if (!role) continue;
    const poly = controller.graph.getEdgePolyline(edge.id);
    if (poly.length >= 2) {
      const label =
        role === 'administrativ_grans'
          ? String(edge.properties['beteckning'] ?? '').trim() ||
            String(edge.properties['anteckning'] ?? '').trim() ||
            undefined
          : undefined;
      out.push({ points: poly, role, label });
    }
  }
  return out;
}

function makeExtraBoundarySwatchSvg(kind: 'administrativ_grans' | 'illustration_linje'): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'pv-legend-swatch');
  svg.setAttribute('viewBox', '0 0 38 22');
  svg.setAttribute('width', '38');
  svg.setAttribute('height', '22');
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS(ns, 'line');
  line.setAttribute('x1', '2');
  line.setAttribute('y1', '11');
  line.setAttribute('x2', '36');
  line.setAttribute('y2', '11');
  if (kind === 'administrativ_grans') {
    line.setAttribute('stroke', '#000000');
    line.setAttribute('stroke-width', '2.0');
    line.setAttribute('stroke-dasharray', '9 2.2 1.4 2.2 1.4 2.2');
  } else {
    line.setAttribute('stroke', '#525C65');
    line.setAttribute('stroke-width', '1.4');
    line.setAttribute('stroke-dasharray', '5 3');
  }
  svg.appendChild(line);
  return svg;
}

function buildOverlayFromController(
  controller: DrawController,
  highlightPoint: Step2State['highlightPoint'],
  showUnboundBoundaries: boolean,
  selectionBox: CadOverlaySelectionBox | null = null,
): CadOverlayInput {
  const draft = controller.getDraftState();
  const selectedItems = controller.getSelectedItems();

  const selectedPolygonRings: Coord2D[][] = [];
  const selectedLines: Coord2D[][] = [];
  const selectedPoints: Coord2D[] = [];
  const editableVertices: CadOverlayVertexHandle[] = [];
  const seenGripKeys = new Set<string>();
  const hoveredGrip = draft.hoveredSelectGrip;
  const pushEditableVertex = (coord: Coord2D, kind: 'node' | 'vertex', forceActive = false): void => {
    if (editableVertices.length >= 200) return;
    const key = `${coord[0].toFixed(4)}:${coord[1].toFixed(4)}:${kind}`;
    if (seenGripKeys.has(key)) return;
    seenGripKeys.add(key);
    const isHovered =
      forceActive ||
      (hoveredGrip !== null &&
        Math.hypot(hoveredGrip.coord[0] - coord[0], hoveredGrip.coord[1] - coord[1]) <= 1e-4);
    editableVertices.push({ coord, kind, active: isHovered || undefined });
  };
  const selectedIllLineIds = new Set<string>();
  const selectedPointIds = new Set<string>();

  for (const sel of selectedItems) {
    if (sel.kind === 'face') {
      const face = controller.graph.faces.get(sel.id);
      if (face) {
        selectedPolygonRings.push(face.outer, ...face.holes);
        for (const eid of face.edgeIds) {
          const poly = controller.graph.getEdgePolyline(eid);
          for (let i = 0; i < poly.length; i++) {
            pushEditableVertex(poly[i], i === 0 || i === poly.length - 1 ? 'node' : 'vertex');
          }
        }
      }
    } else if (sel.kind === 'edge') {
      const poly = controller.graph.getEdgePolyline(sel.id);
      if (poly.length >= 2) {
        selectedLines.push(poly);
        const edgeObj = controller.graph.edges.get(sel.id);
        const isArcEdge = Boolean(edgeObj?.properties['arc_json']) && poly.length > 12;
        if (isArcEdge) {
          pushEditableVertex(poly[0], 'node');
          pushEditableVertex(poly[Math.floor(poly.length / 2)], 'vertex');
          pushEditableVertex(poly[poly.length - 1], 'node');
        } else {
          for (let i = 0; i < poly.length; i++) {
            pushEditableVertex(poly[i], i === 0 || i === poly.length - 1 ? 'node' : 'vertex');
          }
        }
      }
    } else if (sel.kind === 'node') {
      const n = controller.graph.nodes.get(sel.id);
      if (n) {
        pushEditableVertex([n.x, n.y], 'node', true);
      }
    } else if (sel.kind === 'point') {
      const pt = controller.graph.points.get(sel.id);
      if (pt) {
        selectedPointIds.add(pt.id);
        if (String(pt.properties['typ'] ?? '').toLowerCase() !== 'illustration_text') {
          selectedPoints.push([pt.x, pt.y]);
        }
      }
    } else if (sel.kind === 'illustration_linje') {
      selectedIllLineIds.add(sel.id);
    } else if (sel.kind === 'admin') {
      const af = controller.graph.adminFeatures.get(sel.id);
      if (af?.geometry && af.geometry.type === 'MultiPolygon') {
        for (const poly of af.geometry.coordinates) {
          for (const ring of poly) {
            selectedPolygonRings.push(ring.map((c) => [c[0], c[1]]));
          }
        }
      }
    }
  }

  if (
    selectedItems.length === 0 &&
    (draft.tool === 'move_vertex' ||
      draft.tool === 'add_vertex' ||
      draft.tool === 'remove_vertex')
  ) {
    for (const n of controller.graph.nodes.values()) {
      editableVertices.push({ coord: [n.x, n.y], kind: 'node' });
    }
  }

  const illustrationLines = controller.graph.getIllustrationLines().map((il) => ({
    id: il.id,
    points: il.coords,
    selected: selectedIllLineIds.has(il.id),
  }));

  const illustrationTexts: Array<{
    readonly id: string;
    readonly coord: readonly [number, number];
    readonly text: string;
    readonly fontSizePt: number;
    readonly rotationDeg: number;
    readonly selected: boolean;
  }> = [];
  for (const pt of controller.graph.points.values()) {
    if (pt.layer !== 'illustration_punkt') continue;
    if (String(pt.properties['typ'] ?? '').toLowerCase() !== 'illustration_text') continue;
    const textVal = String(pt.properties['label'] ?? pt.properties['text'] ?? '').trim();
    if (!textVal) continue;
    const sizeRaw = Number(pt.properties['font_size_pt'] ?? pt.properties['radius_m'] ?? 11);
    const rotRaw = Number(pt.properties['rotation_deg'] ?? 0);
    illustrationTexts.push({
      id: pt.id,
      coord: [pt.x, pt.y],
      text: textVal,
      fontSizePt: Number.isFinite(sizeRaw) && sizeRaw > 0 ? sizeRaw : 11,
      rotationDeg: Number.isFinite(rotRaw) ? rotRaw : 0,
      selected: selectedPointIds.has(pt.id),
    });
  }

  if (!draft.selectionOffsetActive && draft.offsetPreview && draft.offsetPreview.length >= 2) {
    selectedLines.push([...draft.offsetPreview]);
  }
  if (draft.hoveredEdgeForLineAttach && draft.hoveredEdgeForLineAttach.length >= 2) {
    selectedLines.push([...draft.hoveredEdgeForLineAttach]);
  }

  let previewPolygonRings: Coord2D[][] | undefined;
  let previewValid: boolean | undefined;
  let previewTone: 'add' | 'remove' | 'warn' | undefined;
  const openGaps = draft.magicFillPreview && !draft.magicFillPreview.ok
    ? draft.magicFillPreview.openGaps
    : undefined;
  const looseEnds = draft.magicFillPreview
    ? !draft.magicFillPreview.ok
      ? draft.magicFillPreview.looseEnds
      : draft.magicFillPreview.interiorLooseEnds &&
          draft.magicFillPreview.interiorLooseEnds.length > 0
        ? draft.magicFillPreview.interiorLooseEnds
        : undefined
    : undefined;

  if (draft.magicFillPreview?.ok) {
    previewPolygonRings = [draft.magicFillPreview.outer, ...draft.magicFillPreview.holes];
    previewValid = true;
    if (draft.stampInspection) {
      if (
        draft.stampInspection.predictedAction === 'remove' ||
        draft.stampInspection.predictedAction === 'punch_out'
      ) {
        previewTone = 'remove';
      } else if (draft.stampInspection.formMismatchWarning) {
        previewTone = 'warn';
      } else {
        previewTone = 'add';
      }
    }
  } else if (draft.rectPreview && draft.rectPreview.length >= 3) {
    previewPolygonRings = [[...draft.rectPreview]];
    previewValid = true;
  }

  const cadPickPreview = draft.cadPickPreview
    ? {
        coords: draft.cadPickPreview.coords,
        isPolygon: draft.cadPickPreview.kind === 'polygon',
      }
    : null;

  const previewTarget: Coord2D | null =
    draft.draftPoints.length > 0 &&
    draft.tool !== 'measure' &&
    draft.tool !== 'arc_3pt' &&
    draft.tool !== 'transform'
      ? (draft.snapHit?.at ?? draft.otrackHit?.at ?? draft.cursorPoint)
      : null;

  const smartGuideLines = draft.smartGuide
    ? [
        ...draft.smartGuide.guideLines.map((gl) => ({
          a: gl[0],
          b: gl[1],
          kind: draft.smartGuide!.kind,
        })),
        ...draft.smartGuide.alignLines.map((al) => ({
          a: al[0],
          b: al[1],
          kind: 'align',
        })),
      ]
    : undefined;

  return {
    draftPoints:
      draft.tool === 'measure' || draft.tool === 'arc_3pt' || draft.tool === 'transform'
        ? []
        : draft.draftPoints,
    previewLineTo: previewTarget,
    previewPolygonRings,
    previewValid,
    previewTone,
    cadPickPreview,
    openGaps,
    looseEnds,
    smartGuideLines,
    unboundBoundaryEdges: showUnboundBoundaries
      ? collectUnboundBoundaryEdges(controller)
      : [],
    illustrationLines,
    illustrationTexts,
    hoveredDeleteTarget: draft.hoveredDeleteTarget
      ? {
          rings: draft.hoveredDeleteTarget.rings,
          lines: draft.hoveredDeleteTarget.lines,
          points: draft.hoveredDeleteTarget.points,
        }
      : null,
    selectionBox,
    // Crisp AutoCAD OSNAP vector symbols & HUD are rendered by drawCadEnhancements
    snapMarker: null,
    selectedPolygonRings,
    selectedLines,
    selectedPoints,
    editableVertices,
    highlightPoint: highlightPoint ?? null,
  };
}

const OSNAP_GLYPH_CHAR: Readonly<Record<SnapMode, string>> = {
  vertex: '□',
  endpoint: '▢',
  midpoint: '△',
  intersection: '×',
  apparent_intersection: '⊠',
  center: '⊙',
  quadrant: '◇',
  perpendicular: '⊥',
  parallel: '//',
  extension: '┄',
  nearest: '⋈',
  grid: '+',
  m2p: '◈',
};

function drawOsnapSymbol(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  mode: SnapMode,
  dpr: number,
): void {
  const r = 6.5 * dpr;
  ctx.save();
  ctx.lineWidth = 2.0 * dpr;
  ctx.strokeStyle = '#ea580c';
  ctx.fillStyle = 'rgba(255, 247, 237, 0.92)';
  ctx.setLineDash([]);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (mode === 'vertex' || mode === 'endpoint') {
    ctx.beginPath();
    ctx.rect(x - r, y - r, r * 2, r * 2);
    ctx.fill();
    ctx.stroke();
    if (mode === 'endpoint') {
      ctx.beginPath();
      ctx.rect(x - r * 0.4, y - r * 0.4, r * 0.8, r * 0.8);
      ctx.stroke();
    }
  } else if (mode === 'midpoint') {
    ctx.beginPath();
    ctx.moveTo(x, y - r * 1.15);
    ctx.lineTo(x + r * 1.08, y + r * 0.85);
    ctx.lineTo(x - r * 1.08, y + r * 0.85);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (mode === 'intersection') {
    ctx.beginPath();
    ctx.moveTo(x - r, y - r);
    ctx.lineTo(x + r, y + r);
    ctx.moveTo(x - r, y + r);
    ctx.lineTo(x + r, y - r);
    ctx.stroke();
  } else if (mode === 'apparent_intersection') {
    ctx.beginPath();
    ctx.rect(x - r, y - r, r * 2, r * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - r * 0.75, y - r * 0.75);
    ctx.lineTo(x + r * 0.75, y + r * 0.75);
    ctx.moveTo(x - r * 0.75, y + r * 0.75);
    ctx.lineTo(x + r * 0.75, y - r * 0.75);
    ctx.stroke();
  } else if (mode === 'center') {
    ctx.beginPath();
    ctx.arc(x, y, r * 1.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - r * 0.5, y);
    ctx.lineTo(x + r * 0.5, y);
    ctx.moveTo(x, y - r * 0.5);
    ctx.lineTo(x, y + r * 0.5);
    ctx.stroke();
  } else if (mode === 'quadrant') {
    ctx.beginPath();
    ctx.moveTo(x, y - r * 1.15);
    ctx.lineTo(x + r * 1.15, y);
    ctx.lineTo(x, y + r * 1.15);
    ctx.lineTo(x - r * 1.15, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (mode === 'perpendicular') {
    ctx.beginPath();
    ctx.moveTo(x - r, y - r);
    ctx.lineTo(x - r, y + r);
    ctx.lineTo(x + r, y + r);
    ctx.moveTo(x - r, y + r * 0.15);
    ctx.lineTo(x - r * 0.15, y + r * 0.15);
    ctx.lineTo(x - r * 0.15, y + r);
    ctx.stroke();
  } else if (mode === 'parallel') {
    ctx.beginPath();
    ctx.moveTo(x - r * 0.75, y + r);
    ctx.lineTo(x + r * 0.2, y - r);
    ctx.moveTo(x - r * 0.1, y + r);
    ctx.lineTo(x + r * 0.85, y - r);
    ctx.stroke();
  } else if (mode === 'nearest') {
    // Classic AutoCAD hourglass (NEA)
    ctx.beginPath();
    ctx.moveTo(x - r, y - r);
    ctx.lineTo(x + r, y - r);
    ctx.lineTo(x - r, y + r);
    ctx.lineTo(x + r, y + r);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (mode === 'extension') {
    ctx.beginPath();
    ctx.moveTo(x - r, y);
    ctx.lineTo(x + r, y);
    ctx.moveTo(x, y - r);
    ctx.lineTo(x, y + r);
    ctx.stroke();
    ctx.setLineDash([2.5 * dpr, 2.5 * dpr]);
    ctx.beginPath();
    ctx.arc(x, y, r * 1.1, 0, Math.PI * 2);
    ctx.stroke();
  } else if (mode === 'm2p') {
    ctx.strokeStyle = '#0284c7';
    ctx.fillStyle = 'rgba(224, 242, 254, 0.94)';
    ctx.beginPath();
    ctx.moveTo(x, y - r * 1.15);
    ctx.lineTo(x + r * 1.15, y);
    ctx.lineTo(x, y + r * 1.15);
    ctx.lineTo(x - r * 1.15, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.32, 0, Math.PI * 2);
    ctx.fillStyle = '#0284c7';
    ctx.fill();
  } else {
    // grid
    ctx.beginPath();
    ctx.moveTo(x - r, y);
    ctx.lineTo(x + r, y);
    ctx.moveTo(x, y - r);
    ctx.lineTo(x, y + r);
    ctx.stroke();
  }
  ctx.restore();
}

function drawRoundedPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawCadEnhancements(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  vp: MapViewport,
  dpr: number,
  controller: DrawController,
): void {
  const draft = controller.getDraftState();
  const pxPerMm = CSS_PX_PER_MM * dpr;
  const toPx = (pt: readonly [number, number]): [number, number] => {
    const [xm, ym] = worldToPaperMm(pt[0], pt[1], vp);
    return [xm * pxPerMm, ym * pxPerMm];
  };

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  // 1. Polar / Ortho / Shift-lock dashed guide ray
  if (draft.polarOrtho?.guideLine) {
    const [a, b] = draft.polarOrtho.guideLine;
    const [ax, ay] = toPx(a);
    const [bx, by] = toPx(b);
    ctx.save();
    ctx.strokeStyle = draft.polarOrtho.kind === 'ortho' ? '#0284c7' : '#059669';
    ctx.lineWidth = 1.4 * dpr;
    ctx.setLineDash([6 * dpr, 4 * dpr]);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.restore();
  }

  // 2. OTRACK reference crosses & tracking lines
  if (draft.otrackPoints.length > 0) {
    ctx.save();
    for (const tp of draft.otrackPoints) {
      const [px, py] = toPx(tp.pt);
      const sz = 6 * dpr;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3.6 * dpr;
      ctx.beginPath();
      ctx.moveTo(px - sz, py);
      ctx.lineTo(px + sz, py);
      ctx.moveTo(px, py - sz);
      ctx.lineTo(px, py + sz);
      ctx.stroke();
      ctx.strokeStyle = '#16a34a';
      ctx.lineWidth = 1.8 * dpr;
      ctx.beginPath();
      ctx.moveTo(px - sz, py);
      ctx.lineTo(px + sz, py);
      ctx.moveTo(px, py - sz);
      ctx.lineTo(px, py + sz);
      ctx.stroke();
    }
    if (draft.otrackHit) {
      ctx.strokeStyle = '#16a34a';
      ctx.lineWidth = 1.4 * dpr;
      ctx.setLineDash([5 * dpr, 4 * dpr]);
      for (const [ga, gb] of draft.otrackHit.guideLines) {
        const [ax, ay] = toPx(ga);
        const [bx, by] = toPx(gb);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      const [hx, hy] = toPx(draft.otrackHit.at);
      ctx.strokeStyle = '#15803d';
      ctx.lineWidth = 2 * dpr;
      const r = 5.5 * dpr;
      ctx.beginPath();
      ctx.moveTo(hx - r, hy - r);
      ctx.lineTo(hx + r, hy + r);
      ctx.moveTo(hx - r, hy + r);
      ctx.lineTo(hx + r, hy - r);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3. Snap hit guide lines (extension, apparent_intersection, perpendicular, parallel, quadrant)
  if (draft.snapHit) {
    const drawGuide = (seg: readonly [Coord2D, Coord2D]): void => {
      const [ax, ay] = toPx(seg[0]);
      const [bx, by] = toPx(seg[1]);
      ctx.save();
      ctx.strokeStyle = '#ea580c';
      ctx.lineWidth = 1.3 * dpr;
      ctx.setLineDash([5 * dpr, 4 * dpr]);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.restore();
    };
    if (draft.snapHit.guideLine) drawGuide(draft.snapHit.guideLine);
    if (draft.snapHit.secondaryGuideLine) drawGuide(draft.snapHit.secondaryGuideLine);
  }

  // 4. M2P live guide line & midpoint preview
  if (draft.m2pState.active && draft.m2pState.firstPoint && draft.cursorPoint) {
    const [ax, ay] = toPx(draft.m2pState.firstPoint);
    const [bx, by] = toPx(draft.cursorPoint);
    ctx.save();
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 1.5 * dpr;
    ctx.setLineDash([5 * dpr, 4 * dpr]);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.restore();
    if (draft.m2pState.previewMid) {
      const [mx, my] = toPx(draft.m2pState.previewMid);
      drawOsnapSymbol(ctx, mx, my, 'm2p', dpr);
    }
  }

  // 5. Arc / Circle preview
  if (draft.tool === 'arc_3pt' && draft.arcPreview) {
    const arc = draft.arcPreview;
    ctx.save();
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 2.0 * dpr;
    ctx.beginPath();
    arc.points.forEach((pt, idx) => {
      const [px, py] = toPx(pt);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
    const [cx, cy] = toPx(arc.center);
    ctx.setLineDash([4 * dpr, 4 * dpr]);
    ctx.lineWidth = 1.2 * dpr;
    const [sx, sy] = toPx(arc.points[0]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(sx, sy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(cx, cy, 4 * dpr, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // 6. Measure tool live overlay (zero graph mutation)
  if (draft.tool === 'measure' && draft.measureResult && draft.measureResult.points.length >= 2) {
    const mr = draft.measureResult;
    const pxPts = mr.points.map((p) => toPx(p));
    ctx.save();
    if (pxPts.length >= 3) {
      ctx.beginPath();
      pxPts.forEach(([px, py], idx) => {
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
      ctx.fill();
    }
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 2.2 * dpr;
    ctx.beginPath();
    pxPts.forEach(([px, py], idx) => {
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();

    ctx.font = `700 ${11 * dpr}px Arimo, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const seg of mr.segments) {
      const [ax, ay] = toPx(seg.from);
      const [bx, by] = toPx(seg.to);
      if (Math.hypot(bx - ax, by - ay) < 36 * dpr) continue;
      const mx = 0.5 * (ax + bx);
      const my = 0.5 * (ay + by);
      const txt = `${formatera(seg.lengthM, 2)} m`;
      const tw = ctx.measureText(txt).width + 10 * dpr;
      const th = 18 * dpr;
      drawRoundedPill(ctx, mx - tw / 2, my - th / 2, tw, th, 4 * dpr);
      ctx.fillStyle = 'rgba(255, 251, 235, 0.94)';
      ctx.fill();
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 1 * dpr;
      ctx.stroke();
      ctx.fillStyle = '#92400e';
      ctx.fillText(txt, mx, my);
    }

    for (const [px, py] of pxPts) {
      ctx.beginPath();
      ctx.arc(px, py, 4 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#b45309';
      ctx.lineWidth = 1.8 * dpr;
      ctx.stroke();
    }
    ctx.restore();
  }

  // 7. Transform ghost preview & mirror line
  if (draft.transformPreview) {
    ctx.save();
    ctx.strokeStyle = '#4f46e5';
    ctx.fillStyle = 'rgba(79, 70, 229, 0.14)';
    ctx.lineWidth = 1.8 * dpr;
    ctx.setLineDash([6 * dpr, 4 * dpr]);
    for (const ring of draft.transformPreview.rings) {
      if (ring.length < 3) continue;
      ctx.beginPath();
      ring.forEach((p, idx) => {
        const [px, py] = toPx(p);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    for (const line of draft.transformPreview.lines) {
      if (line.length < 2) continue;
      ctx.beginPath();
      line.forEach((p, idx) => {
        const [px, py] = toPx(p);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }
    for (const pt of draft.transformPreview.points) {
      const [px, py] = toPx(pt);
      ctx.beginPath();
      ctx.arc(px, py, 5 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
  if (draft.transformMirrorLine) {
    const [ax, ay] = toPx(draft.transformMirrorLine[0]);
    const [bx, by] = toPx(draft.transformMirrorLine[1]);
    ctx.save();
    ctx.strokeStyle = '#db2777';
    ctx.lineWidth = 1.6 * dpr;
    ctx.setLineDash([7 * dpr, 4 * dpr]);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.restore();
  }

  // 7b. Multi-line / polygon selection offset live preview
  if (draft.selectionOffsetActive && draft.offsetPreviews.length > 0) {
    ctx.save();
    ctx.strokeStyle = '#2E6B55';
    ctx.lineWidth = 2.2 * dpr;
    ctx.setLineDash([6 * dpr, 4 * dpr]);
    for (const poly of draft.offsetPreviews) {
      if (poly.length < 2) continue;
      ctx.beginPath();
      poly.forEach((p, idx) => {
        const [px, py] = toPx(p);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }
    ctx.restore();
  }

  // 7c. Direct grip hover highlight in Markera (Q)
  if (draft.tool === 'select' && draft.hoveredSelectGrip && !draft.activeVertexDrag) {
    const [gx, gy] = toPx(draft.hoveredSelectGrip.coord);
    const sz = 6.5 * dpr;
    ctx.save();
    ctx.fillStyle = 'rgba(2, 132, 199, 0.22)';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3 * dpr;
    ctx.beginPath();
    ctx.rect(gx - sz, gy - sz, sz * 2, sz * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 1.8 * dpr;
    ctx.beginPath();
    ctx.rect(gx - sz, gy - sz, sz * 2, sz * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 8. AutoCAD OSNAP vector symbol
  if (draft.snapHit) {
    const [sx, sy] = toPx(draft.snapHit.at);
    drawOsnapSymbol(ctx, sx, sy, draft.snapHit.mode, dpr);
  }

  // 9. Illustrator Live Cursor HUD (Swedish decimal comma via tal.ts)
  const hud = draft.liveHud;
  if (hud) {
    const parts: string[] = [];
    if (hud.lengthM !== null && hud.lengthM > 1e-4) {
      parts.push(`${formatera(hud.lengthM, 2)} m`);
    }
    if (hud.angleDeg !== null) {
      parts.push(`${formatera(hud.angleDeg, 1)}°`);
    }
    if (hud.snapLabel) {
      parts.push(hud.snapLabel);
    }
    if (hud.extraLabel) {
      parts.push(hud.extraLabel);
    }
    const hudText = parts.join(' · ');
    canvas.dataset.liveHud = hudText;
    if (hudText.length > 0) {
      const [cx, cy] = toPx(hud.at);
      ctx.save();
      ctx.font = `600 ${11.5 * dpr}px Arimo, sans-serif`;
      const padX = 8 * dpr;
      const boxH = 22 * dpr;
      const boxW = ctx.measureText(hudText).width + padX * 2;
      let bx = cx + 14 * dpr;
      let by = cy - boxH - 12 * dpr;
      if (bx + boxW > canvas.width - 6 * dpr) {
        bx = Math.max(6 * dpr, canvas.width - boxW - 6 * dpr);
      }
      if (by < 6 * dpr) by = cy + 16 * dpr;
      bx = Math.max(6 * dpr, Math.min(canvas.width - boxW - 6 * dpr, bx));
      by = Math.max(6 * dpr, Math.min(canvas.height - boxH - 6 * dpr, by));

      drawRoundedPill(ctx, bx, by, boxW, boxH, 5 * dpr);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.fill();
      ctx.strokeStyle = draft.snapHit ? '#fb923c' : draft.otrackHit ? '#4ade80' : '#38bdf8';
      ctx.lineWidth = 1.2 * dpr;
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(hudText, bx + padX, by + boxH * 0.52);
      ctx.restore();
    }
  } else {
    canvas.dataset.liveHud = '';
  }

  ctx.restore();
}

function selectionSignature(items: readonly CadSelection[]): string {
  return items.map((s) => `${s.kind}:${s.id}`).join('|');
}

export function renderStep2Rita(
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
  state: Step2State,
  callbacks: Step2Callbacks,
): () => void {
  railEl.replaceChildren();
  railEl.classList.add('pv-tool-rail-cad');
  stageEl.replaceChildren();
  panelEl.replaceChildren();

  const { controller } = state;
  let planLayers = callbacks.onGraphMutated();
  let lastSyncedRev = controller.getGraphRevision();
  let lastSelectionSig = selectionSignature(controller.getSelectedItems());
  let lastMagicFailPoint: Coord2D | null = null;
  let lastMagicFailGaps: ReadonlyArray<{ distanceM: number }> = [];
  let closeToolWheel: (() => void) | null = null;

  const hideActiveHoverTooltip = (): void => {
    const tip = document.querySelector<HTMLElement>('[data-testid="ui-hover-tooltip"]');
    if (tip && !tip.hidden) {
      tip.hidden = true;
    }
  };

  // 1. Left Tool Rail
  const rebuildRail = (): void => {
    hideActiveHoverTooltip();
    const activeTool = controller.getTool();
    renderToolRail(railEl, activeTool, (tool) => {
      controller.setTool(tool);
    });
    const railList = railEl.querySelector('.pv-cad-rail');
    if (railList) {
      const extras: Array<{
        id: 'administrativ_grans' | 'illustration_linje' | 'illustration_text';
        label: string;
        help: string;
        icon: Parameters<typeof createElement>[0];
      }> = [];
      if (state.extraLayerToggles?.administrativGrans) {
        extras.push({
          id: 'administrativ_grans',
          label: 'Administrativ gräns',
          help: 'Rita administrativ gräns (— ·· —)',
          icon: Spline,
        });
      }
      if (state.extraLayerToggles?.illustrationLinjer) {
        extras.push({
          id: 'illustration_linje',
          label: 'Illustrationslinje',
          help: 'Rita fri illustrationslinje (exkluderas från NGP)',
          icon: Pencil,
        });
      }
      if (state.extraLayerToggles?.illustrationText) {
        extras.push({
          id: 'illustration_text',
          label: 'Illustrationstext',
          help: 'Placera fri text på kartan (exkluderas från NGP)',
          icon: Type,
        });
      }
      const delBtn = railList.querySelector('[data-testid="tool-delete"]');
      for (const ex of extras) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = activeTool === ex.id ? 'pv-rail-tool is-active' : 'pv-rail-tool';
        btn.setAttribute('aria-label', ex.label);
        btn.setAttribute('aria-pressed', String(activeTool === ex.id));
        btn.setAttribute('data-testid', `tool-${ex.id}`);
        setElementTooltip(btn, { title: ex.label, desc: ex.help, side: 'right' });
        btn.appendChild(makeIcon(ex.icon, 16));
        btn.addEventListener('click', () => {
          controller.setTool(ex.id);
        });
        if (delBtn) railList.insertBefore(btn, delBtn);
        else railList.appendChild(btn);
      }
    }
  };
  rebuildRail();

  // 2. Center CAD Map Card
  const mapCard = document.createElement('section');
  mapCard.className = 'pv-card pv-map-card pv-cad-card';

  const toolbar = document.createElement('div');
  toolbar.className = 'pv-map-toolbar';

  const projectTools = document.createElement('div');
  projectTools.className = 'pv-map-toolbar-group';

  const newPlanBtn = document.createElement('button');
  newPlanBtn.type = 'button';
  newPlanBtn.className = 'pv-btn pv-btn-sm';
  newPlanBtn.setAttribute('data-testid', 'new-plan-btn');
  newPlanBtn.append(makeIcon(FilePlus2), document.createTextNode(I18N_SV.step2.newPlanBtn));
  newPlanBtn.addEventListener('click', () => {
    callbacks.onNewPlan();
  });
  projectTools.appendChild(newPlanBtn);

  const leftTools = document.createElement('div');
  leftTools.className = 'pv-map-toolbar-group';

  const undoBtn = document.createElement('button');
  undoBtn.type = 'button';
  undoBtn.className = 'pv-btn pv-btn-sm';
  undoBtn.setAttribute('data-testid', 'cad-undo-btn');
  setElementTooltip(undoBtn, { title: 'Ångra', kbd: isMacPlatform ? '⌘Z' : 'Ctrl+Z', side: 'bottom' });
  undoBtn.append(makeIcon(Undo2), document.createTextNode('Ångra'));
  undoBtn.addEventListener('click', () => {
    controller.undo();
  });

  const redoBtn = document.createElement('button');
  redoBtn.type = 'button';
  redoBtn.className = 'pv-btn pv-btn-sm';
  redoBtn.setAttribute('data-testid', 'cad-redo-btn');
  setElementTooltip(redoBtn, {
    title: 'Gör om',
    kbd: isMacPlatform ? '⌘⇧Z / ⌘Y' : 'Ctrl+Y',
    side: 'bottom',
  });
  redoBtn.append(makeIcon(Redo2), document.createTextNode('Gör om'));
  redoBtn.addEventListener('click', () => {
    controller.redo();
  });

  // OSNAP split button + clickable AutoCAD OSNAP settings popover
  const osnapWrap = document.createElement('div');
  osnapWrap.className = 'pv-osnap-wrap';

  const snapBtn = document.createElement('button');
  snapBtn.type = 'button';
  snapBtn.className = 'pv-btn pv-btn-sm pv-osnap-main-btn';
  snapBtn.setAttribute('data-testid', 'cad-snap-btn');
  setElementTooltip(snapBtn, { title: 'Objektfästning / OSNAP', kbd: 'F3', side: 'bottom' });
  snapBtn.append(makeIcon(Magnet), document.createTextNode('Snäpp'));
  snapBtn.addEventListener('click', () => {
    controller.setSnapEnabled(!controller.isSnapEnabled());
  });

  const osnapCaretBtn = document.createElement('button');
  osnapCaretBtn.type = 'button';
  osnapCaretBtn.className = 'pv-btn pv-btn-sm pv-osnap-caret-btn';
  osnapCaretBtn.setAttribute('data-testid', 'cad-osnap-popover-btn');
  osnapCaretBtn.setAttribute('aria-label', 'OSNAP-inställningar');
  osnapCaretBtn.setAttribute('aria-expanded', 'false');
  setElementTooltip(osnapCaretBtn, {
    title: 'OSNAP-inställningar',
    desc: 'Rutnätssteg, snäpplägen och OTRACK',
    side: 'bottom',
  });
  osnapCaretBtn.appendChild(makeIcon(ChevronDown, 13));

  const osnapPopover = document.createElement('div');
  osnapPopover.className = 'pv-osnap-popover';
  osnapPopover.setAttribute('role', 'dialog');
  osnapPopover.setAttribute('aria-label', I18N_SV.step2.osnapHeading);
  osnapPopover.setAttribute('data-testid', 'cad-osnap-popover');
  osnapPopover.hidden = true;

  const osnapHeader = document.createElement('div');
  osnapHeader.className = 'pv-osnap-header';
  const osnapTitle = document.createElement('span');
  osnapTitle.className = 'pv-osnap-title';
  osnapTitle.textContent = I18N_SV.step2.osnapHeading;
  const osnapQuick = document.createElement('div');
  osnapQuick.className = 'pv-osnap-quick';
  const allOnBtn = document.createElement('button');
  allOnBtn.type = 'button';
  allOnBtn.className = 'pv-btn pv-btn-sm';
  allOnBtn.textContent = 'Alla';
  allOnBtn.addEventListener('click', () => {
    controller.setSnapModes(OSNAP_TOGGLE_MODES);
  });
  const allOffBtn = document.createElement('button');
  allOffBtn.type = 'button';
  allOffBtn.className = 'pv-btn pv-btn-sm';
  allOffBtn.textContent = 'Inga';
  allOffBtn.addEventListener('click', () => {
    controller.setSnapModes([]);
  });
  osnapQuick.append(allOnBtn, allOffBtn);
  osnapHeader.append(osnapTitle, osnapQuick);

  const osnapGrid = document.createElement('div');
  osnapGrid.className = 'pv-osnap-grid';
  const osnapModeChecks = new Map<SnapMode, HTMLInputElement>();
  for (const mode of OSNAP_TOGGLE_MODES) {
    const lbl = document.createElement('label');
    lbl.className = 'pv-osnap-item';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = controller.isSnapModeEnabled(mode);
    cb.setAttribute('data-testid', `osnap-mode-${mode}`);
    cb.addEventListener('change', () => {
      controller.toggleSnapMode(mode);
    });
    const glyph = document.createElement('span');
    glyph.className = 'pv-osnap-glyph';
    glyph.setAttribute('aria-hidden', 'true');
    glyph.textContent = OSNAP_GLYPH_CHAR[mode];
    const txt = document.createElement('span');
    txt.textContent = SNAP_MODE_LABELS_SV[mode];
    lbl.append(cb, glyph, txt);
    osnapGrid.appendChild(lbl);
    osnapModeChecks.set(mode, cb);
  }

  const gridSection = document.createElement('div');
  gridSection.className = 'pv-osnap-section';
  const gridLbl = document.createElement('span');
  gridLbl.className = 'pv-osnap-section-lbl';
  gridLbl.textContent = 'Rutnätssteg (m):';
  const gridStepsRow = document.createElement('div');
  gridStepsRow.className = 'pv-osnap-steps';
  const gridStepBtns = new Map<number, HTMLButtonElement>();
  for (const stepVal of GRID_STEP_OPTIONS_M) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pv-btn pv-btn-sm';
    b.textContent = `${formatera(stepVal, stepVal < 1 ? 1 : 0)} m`;
    b.setAttribute('data-testid', `osnap-grid-step-${String(stepVal).replace('.', '_')}`);
    b.addEventListener('click', () => {
      controller.setGridStepM(stepVal);
    });
    gridStepsRow.appendChild(b);
    gridStepBtns.set(stepVal, b);
  }
  gridSection.append(gridLbl, gridStepsRow);

  const otrackFooter = document.createElement('div');
  otrackFooter.className = 'pv-osnap-footer';
  const otrackLbl = document.createElement('label');
  otrackLbl.className = 'pv-osnap-item';
  const otrackCheck = document.createElement('input');
  otrackCheck.type = 'checkbox';
  otrackCheck.checked = controller.isOtrackEnabled();
  otrackCheck.setAttribute('data-testid', 'osnap-otrack-toggle');
  otrackCheck.addEventListener('change', () => {
    controller.setOtrackEnabled(otrackCheck.checked);
  });
  otrackLbl.append(otrackCheck, document.createTextNode('OTRACK (F11 / T)'));

  const osnapM2pBtn = document.createElement('button');
  osnapM2pBtn.type = 'button';
  osnapM2pBtn.className = 'pv-btn pv-btn-sm';
  osnapM2pBtn.textContent = 'M2P (2 pkt)';
  osnapM2pBtn.setAttribute('data-testid', 'osnap-m2p-btn');
  osnapM2pBtn.title = 'Mitt mellan 2 punkter (Shift+M)';
  osnapM2pBtn.addEventListener('click', () => {
    controller.startM2p();
    osnapPopover.hidden = true;
    osnapCaretBtn.setAttribute('aria-expanded', 'false');
  });
  otrackFooter.append(otrackLbl, osnapM2pBtn);

  osnapPopover.append(osnapHeader, osnapGrid, gridSection, otrackFooter);
  osnapWrap.append(snapBtn, osnapCaretBtn, osnapPopover);

  const closeOsnapPopover = (): void => {
    if (!osnapPopover.hidden) {
      osnapPopover.hidden = true;
      osnapCaretBtn.setAttribute('aria-expanded', 'false');
    }
  };
  osnapCaretBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const opening = osnapPopover.hidden;
    osnapPopover.hidden = !opening;
    osnapCaretBtn.setAttribute('aria-expanded', String(opening));
  });

  const onDocPointerDownForOsnap = (ev: PointerEvent): void => {
    if (!osnapPopover.hidden && ev.target instanceof Node && !osnapWrap.contains(ev.target)) {
      closeOsnapPopover();
    }
  };
  window.addEventListener('pointerdown', onDocPointerDownForOsnap, true);

  // Ortho (F8) & Polar Tracking (F10 + step selector)
  const angleBtn = document.createElement('button');
  angleBtn.type = 'button';
  angleBtn.className = 'pv-btn pv-btn-sm';
  angleBtn.setAttribute('data-testid', 'cad-angle-lock-btn');
  setElementTooltip(angleBtn, { title: 'Orto-lås', kbd: 'F8', desc: 'Lås till 0° / 90° / 180° / 270°', side: 'bottom' });
  angleBtn.append(makeIcon(Crosshair, 14), document.createTextNode('Orto'));
  angleBtn.addEventListener('click', () => {
    controller.setOrthoEnabled(!controller.isOrthoEnabled());
  });

  const polarWrap = document.createElement('div');
  polarWrap.className = 'pv-polar-wrap';
  const polarBtn = document.createElement('button');
  polarBtn.type = 'button';
  polarBtn.className = 'pv-btn pv-btn-sm';
  polarBtn.setAttribute('data-testid', 'cad-polar-btn');
  setElementTooltip(polarBtn, { title: 'Polär spårning', kbd: 'F10', desc: 'Mjuk vinkelsnäppning', side: 'bottom' });
  polarBtn.append(makeIcon(Compass, 14), document.createTextNode('Polär'));
  polarBtn.addEventListener('click', () => {
    controller.setPolarEnabled(!controller.isPolarEnabled());
  });

  const polarStepSelect = document.createElement('select');
  polarStepSelect.className = 'pv-select pv-select-sm';
  polarStepSelect.title = 'Polärt vinkelsteg';
  polarStepSelect.setAttribute('data-testid', 'cad-polar-step-select');
  for (const deg of POLAR_STEP_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = String(deg);
    opt.textContent = `${deg}°`;
    if (deg === controller.getPolarStepDeg()) opt.selected = true;
    polarStepSelect.appendChild(opt);
  }
  polarStepSelect.addEventListener('change', () => {
    const deg = Number(polarStepSelect.value) as PolarStepDeg;
    controller.setPolarStepDeg(deg);
    if (!controller.isPolarEnabled()) controller.setPolarEnabled(true);
  });
  polarWrap.append(polarBtn, polarStepSelect);

  const followBtn = document.createElement('button');
  followBtn.type = 'button';
  followBtn.className = 'pv-btn pv-btn-sm';
  followBtn.setAttribute('data-testid', 'cad-follow-edge-btn');
  setElementTooltip(followBtn, { title: 'Följ befintlig kant mellan noder', kbd: 'F', side: 'bottom' });
  followBtn.textContent = 'Följ kant';
  followBtn.addEventListener('click', () => {
    controller.setFollowEdge(!controller.isFollowEdge());
  });

  const targetSelect = document.createElement('select');
  targetSelect.className = 'pv-select';
  targetSelect.title = 'Mållager för Fyll yta / Rektangel / Fyll över';
  targetSelect.setAttribute('data-testid', 'cad-target-layer-select');
  for (const [val, label] of [
    ['anvandningsomrade', 'Yta: Användning'],
    ['egenskapsomrade', 'Yta: Egenskap'],
    ['planomrade', 'Yta: Planområde'],
  ] as const) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = label;
    targetSelect.appendChild(opt);
  }
  targetSelect.addEventListener('change', () => {
    const layer = targetSelect.value as FaceLayerName;
    controller.setTargetFillLayer(layer);
    controller.setRectTargetLayer(layer);
  });

  const scaleSelect = document.createElement('select');
  scaleSelect.className = 'pv-select';
  scaleSelect.setAttribute('data-testid', 'scale-select');
  const scaleChoices = Array.from(
    new Set([...MAP_SCALE_CHOICES, Math.round(state.scaleDenominator)]),
  ).sort((a, b) => a - b);
  for (const s of scaleChoices) {
    const opt = document.createElement('option');
    opt.value = String(s);
    opt.textContent = `1:${s}`;
    if (s === Math.round(state.scaleDenominator)) opt.selected = true;
    scaleSelect.appendChild(opt);
  }

  const crsSelect = document.createElement('select');
  crsSelect.id = 'cad-crs-select';
  crsSelect.className = 'pv-select';
  crsSelect.title = 'Koordinatsystem i plan (SWEREF 99)';
  crsSelect.setAttribute('data-testid', 'cad-crs-select');
  for (const [epsgStr, zon] of Object.entries(SWEREF99_ZONER)) {
    const epsg = `EPSG:${epsgStr}`;
    const opt = document.createElement('option');
    opt.value = epsg;
    opt.textContent = zon.name;
    opt.title = `${zon.name} (${epsg})`;
    if (epsg === state.crs.toUpperCase()) opt.selected = true;
    crsSelect.appendChild(opt);
  }
  crsSelect.addEventListener('change', () => {
    callbacks.onCrsChanged(crsSelect.value);
  });

  leftTools.append(
    undoBtn,
    redoBtn,
    osnapWrap,
    angleBtn,
    polarWrap,
    followBtn,
    scaleSelect,
    crsSelect,
  );

  const rightTools = document.createElement('div');
  rightTools.className = 'pv-map-toolbar-group';

  const zoomInBtn = document.createElement('button');
  zoomInBtn.type = 'button';
  zoomInBtn.className = 'pv-btn pv-btn-sm';
  zoomInBtn.setAttribute('aria-label', I18N_SV.step1.zoomIn);
  setElementTooltip(zoomInBtn, { title: I18N_SV.step1.zoomIn, side: 'bottom' });
  zoomInBtn.appendChild(makeIcon(ZoomIn));

  const zoomOutBtn = document.createElement('button');
  zoomOutBtn.type = 'button';
  zoomOutBtn.className = 'pv-btn pv-btn-sm';
  zoomOutBtn.setAttribute('aria-label', I18N_SV.step1.zoomOut);
  setElementTooltip(zoomOutBtn, { title: I18N_SV.step1.zoomOut, side: 'bottom' });
  zoomOutBtn.appendChild(makeIcon(ZoomOut));

  const fitBtn = document.createElement('button');
  fitBtn.type = 'button';
  fitBtn.className = 'pv-btn pv-btn-sm';
  fitBtn.setAttribute('data-testid', 'cad-fit-btn');
  setElementTooltip(fitBtn, { title: I18N_SV.step1.fitToPlan, side: 'bottom' });
  fitBtn.setAttribute('aria-label', I18N_SV.step1.fitToPlan);
  fitBtn.appendChild(makeIcon(Maximize2));

  const savePlanBtn = document.createElement('button');
  savePlanBtn.type = 'button';
  savePlanBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  savePlanBtn.setAttribute('data-testid', 'save-gpkg-btn');
  savePlanBtn.setAttribute('aria-label', I18N_SV.step1.savePlanBtn);
  setElementTooltip(savePlanBtn, { title: I18N_SV.step1.savePlanBtn, kbd: isMacPlatform ? '⌘S' : 'Ctrl+S', side: 'bottom' });
  savePlanBtn.append(makeIcon(Save), document.createTextNode('Spara'));
  savePlanBtn.addEventListener('click', () => {
    void callbacks.onSavePlan();
  });

  rightTools.append(zoomInBtn, zoomOutBtn, fitBtn, savePlanBtn);
  toolbar.append(projectTools, leftTools, rightTools);

  // Contextual CAD tool parameter strip (Fillet R, Chamfer D, Offset, Arc/Circle, Transform)
  const toolOptionsBar = document.createElement('div');
  toolOptionsBar.className = 'pv-cad-tool-options';
  toolOptionsBar.setAttribute('data-testid', 'cad-tool-options-bar');
  toolOptionsBar.hidden = true;

  const parseSvFloat = (raw: string): number | null => {
    const n = Number(raw.trim().replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  };

  let lastToolOptionsKey = '';
  const syncToolOptionsBar = (): void => {
    const tool = controller.getTool();
    const selItems = controller.getSelectedItems();
    const singleSel = selItems.length === 1 ? selItems[0] : null;
    const selEdge = singleSel?.kind === 'edge' ? controller.graph.edges.get(singleSel.id) : null;
    const selPoint = singleSel?.kind === 'point' ? controller.graph.points.get(singleSel.id) : null;
    const isSelectedIllText = Boolean(
      selPoint &&
        selPoint.layer === 'illustration_punkt' &&
        String(selPoint.properties['typ'] ?? '').toLowerCase() === 'illustration_text',
    );
    const isSelectedAdminEdge = Boolean(
      selEdge && selEdge.roles.includes('administrativ_grans'),
    );
    const stackedEdgeProvs =
      selEdge && selEdge.roles.includes('egenskapslinje')
        ? controller.graph.getEdgeLineProvisions(selEdge.id)
        : [];

    const edgeStackSig = stackedEdgeProvs
      .map((pr) => `${String(pr['beteckning'] ?? '')}:${String(pr['symbol_typ'] ?? '')}:${String(pr['katalog_uuid'] ?? '')}`)
      .join('|');
    const showStandaloneTarget =
      !controller.getActiveLegendMeta() &&
      (tool === 'magic_fill' || tool === 'rect_3click' || tool === 'fill_over');
    const key =
      tool === 'transform'
        ? `transform:${controller.getTransformMode()}:${controller.isTransformMirrorKeepCopy()}`
        : tool === 'arc_3pt'
          ? `arc:${controller.getArcMode()}:${controller.getArcTargetRole()}`
          : tool === 'pick_cad'
            ? `pick_cad:${controller.getPickCadTargetRole()}:${controller.getLastPickedCadLayer() ?? ''}:${controller.hasVisibleCadFeatures()}`
            : tool === 'administrativ_grans' || (tool === 'select' && isSelectedAdminEdge)
              ? `admin_line:${tool}:${selEdge?.id ?? 'default'}:${String(selEdge?.properties['katalog_uuid'] ?? controller.getDefaultAdminLineProps()['katalog_uuid'] ?? '')}:${String(selEdge?.properties['anteckning'] ?? controller.getDefaultAdminLineProps()['anteckning'] ?? '')}`
              : tool === 'illustration_text' || (tool === 'select' && isSelectedIllText)
                ? `ill_text:${tool}:${selPoint?.id ?? 'default'}:${selPoint ? String(selPoint.properties['label'] ?? '') : controller.getIllustrationTextConfig().text}:${selPoint ? String(selPoint.properties['font_size_pt'] ?? '') : controller.getIllustrationTextConfig().fontSizePt}:${selPoint ? String(selPoint.properties['rotation_deg'] ?? '') : controller.getIllustrationTextConfig().rotationDeg}`
                : tool === 'select' && stackedEdgeProvs.length > 0 && selEdge
                  ? `edge_stack:${selEdge.id}:${stackedEdgeProvs.length}:${edgeStackSig}`
                  : showStandaloneTarget
                    ? `target:${tool}`
                    : tool;
    if (key === lastToolOptionsKey) return;
    lastToolOptionsKey = key;

    toolOptionsBar.replaceChildren();
    if (tool === 'administrativ_grans' || (tool === 'select' && isSelectedAdminEdge)) {
      toolOptionsBar.hidden = false;
      const adminLegendItems = (state.planLegend ?? []).filter(
        (i) => i.targetLayer === 'administrativ_bestammelse',
      );
      const curProps = isSelectedAdminEdge && selEdge
        ? selEdge.properties
        : controller.getDefaultAdminLineProps();
      const applyAdminPatch = (patch: Record<string, string | number | null>): void => {
        if (isSelectedAdminEdge && selEdge) {
          controller.setEdgeAdminProps(selEdge.id, patch);
        } else {
          controller.setDefaultAdminLineProps({ ...controller.getDefaultAdminLineProps(), ...patch });
        }
      };

      const linkLbl = document.createElement('span');
      linkLbl.className = 'pv-num-lbl';
      linkLbl.textContent = 'Koppla admin-rad:';
      const linkSel = document.createElement('select');
      linkSel.className = 'pv-select pv-select-sm';
      linkSel.setAttribute('data-testid', 'cad-admin-link-select');
      const noneOpt = document.createElement('option');
      noneOpt.value = '';
      noneOpt.textContent = 'Fri anteckning / ingen';
      linkSel.appendChild(noneOpt);
      for (const item of adminLegendItems) {
        const opt = document.createElement('option');
        opt.value = item.id;
        opt.textContent = legendItemDisplayTitle(item) || item.formulering.slice(0, 32);
        if (
          String(curProps['katalog_uuid'] ?? '') === item.katalogUuid &&
          String(curProps['formulering'] ?? '') === item.formulering
        ) {
          opt.selected = true;
        }
        linkSel.appendChild(opt);
      }
      linkSel.addEventListener('change', () => {
        const picked = adminLegendItems.find((i) => i.id === linkSel.value);
        if (picked) {
          applyAdminPatch({
            katalog_uuid: picked.katalogUuid,
            bestammelsekod: picked.bestammelsekod,
            beteckning: picked.beteckning,
            formulering: picked.formulering,
            kategori: picked.kategori,
          });
        } else {
          applyAdminPatch({
            katalog_uuid: null,
            bestammelsekod: null,
            beteckning: null,
            formulering: null,
            kategori: null,
          });
        }
      });

      const noteLbl = document.createElement('label');
      noteLbl.className = 'pv-num-lbl';
      noteLbl.textContent = 'Anteckning:';
      const noteInp = document.createElement('input');
      noteInp.type = 'text';
      noteInp.className = 'pv-input pv-input-sm';
      noteInp.placeholder = 't.ex. Genomförandetid 5 år';
      noteInp.value = String(curProps['anteckning'] ?? '');
      noteInp.setAttribute('data-testid', 'cad-admin-note-input');
      noteInp.addEventListener('change', () => {
        applyAdminPatch({ anteckning: noteInp.value.trim() || null });
      });
      toolOptionsBar.append(linkLbl, linkSel, noteLbl, noteInp);
      return;
    }

    if (tool === 'illustration_text' || (tool === 'select' && isSelectedIllText)) {
      toolOptionsBar.hidden = false;
      const curText =
        isSelectedIllText && selPoint
          ? String(selPoint.properties['label'] ?? '')
          : controller.getIllustrationTextConfig().text;
      const curSize =
        isSelectedIllText && selPoint
          ? Number(selPoint.properties['font_size_pt'] ?? selPoint.properties['radius_m'] ?? 11)
          : controller.getIllustrationTextConfig().fontSizePt;
      const curRot =
        isSelectedIllText && selPoint
          ? Number(selPoint.properties['rotation_deg'] ?? 0)
          : controller.getIllustrationTextConfig().rotationDeg;

      const txtLbl = document.createElement('label');
      txtLbl.className = 'pv-num-lbl';
      txtLbl.textContent = 'Text:';
      const txtInp = document.createElement('input');
      txtInp.type = 'text';
      txtInp.className = 'pv-input pv-input-sm';
      txtInp.value = curText;
      txtInp.setAttribute('data-testid', 'cad-ill-text-input');
      txtInp.addEventListener('change', () => {
        if (isSelectedIllText && selPoint) {
          controller.updateIllustrationTextPoint(selPoint.id, { text: txtInp.value });
        } else {
          controller.setIllustrationTextConfig({ text: txtInp.value });
        }
      });

      const szLbl = document.createElement('label');
      szLbl.className = 'pv-num-lbl';
      szLbl.textContent = 'Storlek (pt):';
      const szSel = document.createElement('select');
      szSel.className = 'pv-select pv-select-sm';
      szSel.setAttribute('data-testid', 'cad-ill-text-size');
      for (const ptSz of [8, 10, 11, 14, 18, 24]) {
        const opt = document.createElement('option');
        opt.value = String(ptSz);
        opt.textContent = `${ptSz} pt`;
        if (Math.round(curSize) === ptSz) opt.selected = true;
        szSel.appendChild(opt);
      }
      szSel.addEventListener('change', () => {
        const nextSz = Number(szSel.value) || 11;
        if (isSelectedIllText && selPoint) {
          controller.updateIllustrationTextPoint(selPoint.id, { fontSizePt: nextSz });
        } else {
          controller.setIllustrationTextConfig({ fontSizePt: nextSz });
        }
      });

      const rotLbl = document.createElement('label');
      rotLbl.className = 'pv-num-lbl';
      rotLbl.textContent = 'Rotation (°):';
      const rotInp = document.createElement('input');
      rotInp.type = 'text';
      rotInp.className = 'pv-num-input pv-num-input-sm';
      rotInp.value = formatera(curRot, 0);
      rotInp.setAttribute('data-testid', 'cad-ill-text-rot');
      rotInp.addEventListener('change', () => {
        const v = parseSvFloat(rotInp.value);
        if (v !== null) {
          if (isSelectedIllText && selPoint) {
            controller.updateIllustrationTextPoint(selPoint.id, { rotationDeg: v });
          } else {
            controller.setIllustrationTextConfig({ rotationDeg: v });
          }
        }
      });

      toolOptionsBar.append(txtLbl, txtInp, szLbl, szSel, rotLbl, rotInp);
      return;
    }

    if (tool === 'select' && stackedEdgeProvs.length > 0 && selEdge) {
      toolOptionsBar.hidden = false;
      const lbl = document.createElement('span');
      lbl.className = 'pv-num-lbl';
      lbl.textContent = `Egenskapslinjer (${stackedEdgeProvs.length}):`;
      toolOptionsBar.appendChild(lbl);
      stackedEdgeProvs.forEach((pr, idx) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'pv-btn pv-btn-sm';
        chip.setAttribute('data-testid', `cad-edge-stack-rm-${idx}`);
        const tag =
          String(pr['beteckning'] ?? '').trim() ||
          formatSymbolTypLabelSv(String(pr['symbol_typ'] ?? '')) ||
          'Bestämmelse';
        chip.textContent = `${tag} ×`;
        chip.title = `Ta bort ${tag} från denna kant`;
        chip.addEventListener('click', () => {
          controller.removeEdgeLineProvisionAt(selEdge.id, idx);
        });
        toolOptionsBar.appendChild(chip);
      });
      return;
    }
    if (showStandaloneTarget) {
      toolOptionsBar.hidden = false;
      const lbl = document.createElement('span');
      lbl.className = 'pv-num-lbl';
      lbl.textContent = 'Mållager:';
      targetSelect.className = 'pv-select pv-select-sm';
      targetSelect.hidden = false;
      toolOptionsBar.append(lbl, targetSelect);
      return;
    }
    if (tool === 'pick_cad') {
      toolOptionsBar.hidden = false;
      const roleLbl = document.createElement('span');
      roleLbl.className = 'pv-num-lbl';
      roleLbl.textContent = 'Hämta CAD-objekt som:';
      const roleSel = document.createElement('select');
      roleSel.className = 'pv-select pv-select-sm';
      roleSel.setAttribute('data-testid', 'cad-pick-target-select');
      for (const [val, txt] of [
        ['planomradesgrans', 'Plangräns / Planområde'],
        ['anvandningsgrans', 'Användningsgräns'],
        ['egenskapsgrans', 'Egenskapsgräns'],
        ['sekundar_egenskapsgrans', 'Sekundär egenskapsgräns (+)'],
        ['administrativ_grans', 'Administrativ gräns (— ·· —)'],
        ['egenskapslinje', 'Egenskapslinje'],
      ] as const) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = txt;
        if (val === controller.getPickCadTargetRole()) opt.selected = true;
        roleSel.appendChild(opt);
      }
      roleSel.addEventListener('change', () => {
        controller.setPickCadTargetRole(roleSel.value as BoundaryRole);
      });
      toolOptionsBar.append(roleLbl, roleSel);

      const lastLayer = controller.getLastPickedCadLayer();
      if (lastLayer) {
        const layerBtn = document.createElement('button');
        layerBtn.type = 'button';
        layerBtn.className = 'pv-btn pv-btn-sm';
        layerBtn.setAttribute('data-testid', 'cad-import-layer-btn');
        layerBtn.textContent = `Hämta hela lagret «${lastLayer}»`;
        layerBtn.addEventListener('click', () => {
          controller.importCadLayer(lastLayer);
        });
        toolOptionsBar.appendChild(layerBtn);
      }
      if (!controller.hasVisibleCadFeatures() && callbacks.onAddCadUnderlay) {
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
        addBtn.textContent = '+ Lägg till CAD-underlag (DWG/DXF)';
        addBtn.addEventListener('click', () => {
          void callbacks.onAddCadUnderlay?.();
        });
        toolOptionsBar.appendChild(addBtn);
      }
      return;
    }

    if (tool === 'fillet') {
      toolOptionsBar.hidden = false;
      const lbl = document.createElement('label');
      lbl.className = 'pv-num-lbl';
      lbl.textContent = 'Avrundningsradie R (m):';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'pv-num-input pv-num-input-sm';
      inp.value = formatera(controller.getFilletRadiusM(), 1);
      inp.setAttribute('data-testid', 'cad-fillet-radius-input');
      inp.addEventListener('change', () => {
        const v = parseSvFloat(inp.value);
        if (v !== null && v >= 0) controller.setFilletRadiusM(v);
      });
      toolOptionsBar.append(lbl, inp);
      for (const preset of [0, 2, 4, 6]) {
        const pb = document.createElement('button');
        pb.type = 'button';
        pb.className = 'pv-btn pv-btn-sm';
        pb.textContent = preset === 0 ? '0 m (Skarp)' : `${preset} m`;
        pb.addEventListener('click', () => {
          controller.setFilletRadiusM(preset);
          inp.value = formatera(preset, 1);
        });
        toolOptionsBar.appendChild(pb);
      }
      return;
    }

    if (tool === 'chamfer') {
      toolOptionsBar.hidden = false;
      const lbl = document.createElement('label');
      lbl.className = 'pv-num-lbl';
      lbl.textContent = 'Avfasning D (m):';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'pv-num-input pv-num-input-sm';
      inp.value = formatera(controller.getChamferDistanceM(), 1);
      inp.setAttribute('data-testid', 'cad-chamfer-dist-input');
      inp.addEventListener('change', () => {
        const v = parseSvFloat(inp.value);
        if (v !== null && v > 0) controller.setChamferDistanceM(v);
      });
      toolOptionsBar.append(lbl, inp);
      for (const preset of [1, 2, 4]) {
        const pb = document.createElement('button');
        pb.type = 'button';
        pb.className = 'pv-btn pv-btn-sm';
        pb.textContent = `${preset} m`;
        pb.addEventListener('click', () => {
          controller.setChamferDistanceM(preset);
          inp.value = formatera(preset, 1);
        });
        toolOptionsBar.appendChild(pb);
      }
      return;
    }

    if (tool === 'parallel_offset') {
      toolOptionsBar.hidden = false;
      const lbl = document.createElement('label');
      lbl.className = 'pv-num-lbl';
      lbl.textContent = 'Förskjutning (m):';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'pv-num-input pv-num-input-sm';
      inp.value = formatera(controller.getParallelDistanceM(), 2);
      inp.setAttribute('data-testid', 'cad-offset-dist-input');
      inp.addEventListener('change', () => {
        const v = parseSvFloat(inp.value);
        if (v !== null && v > 0) controller.setParallelDistanceM(v);
      });
      toolOptionsBar.append(lbl, inp);
      return;
    }

    if (tool === 'move_label') {
      toolOptionsBar.hidden = false;
      const lbl = document.createElement('span');
      lbl.className = 'pv-num-lbl';
      const customCount = Object.keys(localLabelPositions).length;
      lbl.textContent =
        customCount > 0
          ? `${customCount} flyttad${customCount === 1 ? ' text' : 'e texter'} — dra text för att flytta, dubbelklicka för att återställa`
          : 'Dra valfri beteckning (B, GATA, h₁) på kartan för att flytta den manuellt.';
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'pv-btn pv-btn-sm';
      resetBtn.setAttribute('data-testid', 'reset-label-positions-btn');
      resetBtn.textContent = 'Återställ alla texter';
      resetBtn.disabled = customCount === 0;
      resetBtn.addEventListener('click', () => {
        localLabelPositions = {};
        callbacks.onLabelPositionsChanged?.({});
        lastToolOptionsKey = '';
        syncToolOptionsBar();
        scheduleDraw();
      });
      toolOptionsBar.append(lbl, resetBtn);
      return;
    }

    if (tool === 'arc_3pt') {
      toolOptionsBar.hidden = false;
      const modeLbl = document.createElement('span');
      modeLbl.className = 'pv-num-lbl';
      modeLbl.textContent = 'Form:';
      const modeSel = document.createElement('select');
      modeSel.className = 'pv-select pv-select-sm';
      modeSel.setAttribute('data-testid', 'cad-arc-mode-select');
      for (const [val, txt] of [
        ['arc', '3-punktsbåge'],
        ['circle', 'Cirkel (centrum + radie)'],
      ] as const) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = txt;
        if (val === controller.getArcMode()) opt.selected = true;
        modeSel.appendChild(opt);
      }
      modeSel.addEventListener('change', () => {
        controller.setArcMode(modeSel.value as ArcSubMode);
      });

      const roleLbl = document.createElement('span');
      roleLbl.className = 'pv-num-lbl';
      roleLbl.textContent = 'Gränstyp:';
      const roleSel = document.createElement('select');
      roleSel.className = 'pv-select pv-select-sm';
      roleSel.setAttribute('data-testid', 'cad-arc-role-select');
      for (const [val, txt] of [
        ['anvandningsgrans', 'Användningsgräns'],
        ['planomradesgrans', 'Plangräns'],
        ['egenskapsgrans', 'Egenskapsgräns'],
        ['sekundar_egenskapsgrans', 'Sekundär egenskapsgräns (+)'],
        ['administrativ_grans', 'Administrativ gräns (— ·· —)'],
        ['egenskapslinje', 'Egenskapslinje'],
      ] as const) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = txt;
        if (val === controller.getArcTargetRole()) opt.selected = true;
        roleSel.appendChild(opt);
      }
      roleSel.addEventListener('change', () => {
        controller.setArcTargetRole(roleSel.value as BoundaryRole);
      });
      toolOptionsBar.append(modeLbl, modeSel, roleLbl, roleSel);
      return;
    }

    if (tool === 'transform') {
      toolOptionsBar.hidden = false;
      const modes: ReadonlyArray<readonly [TransformSubMode, string]> = [
        ['move', 'Flytta'],
        ['copy', 'Kopiera'],
        ['rotate', 'Rotera'],
        ['mirror', 'Spegla'],
      ];
      for (const [m, label] of modes) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className =
          controller.getTransformMode() === m ? 'pv-btn pv-btn-sm is-toggled' : 'pv-btn pv-btn-sm';
        b.textContent = label;
        b.setAttribute('data-testid', `cad-transform-mode-${m}`);
        b.addEventListener('click', () => {
          controller.setTransformMode(m);
        });
        toolOptionsBar.appendChild(b);
      }
      if (controller.getTransformMode() === 'rotate') {
        const angLbl = document.createElement('label');
        angLbl.className = 'pv-num-lbl';
        angLbl.textContent = 'Vinkel (°):';
        const angInp = document.createElement('input');
        angInp.type = 'text';
        angInp.className = 'pv-num-input pv-num-input-sm';
        angInp.value = formatera(controller.getTransformAngleDeg(), 1);
        angInp.setAttribute('data-testid', 'cad-transform-angle-input');
        angInp.addEventListener('change', () => {
          const v = parseSvFloat(angInp.value);
          if (v !== null) controller.setTransformAngleDeg(v);
        });
        toolOptionsBar.append(angLbl, angInp);
      } else if (controller.getTransformMode() === 'mirror') {
        const keepLbl = document.createElement('label');
        keepLbl.className = 'pv-osnap-item';
        const keepCb = document.createElement('input');
        keepCb.type = 'checkbox';
        keepCb.checked = controller.isTransformMirrorKeepCopy();
        keepCb.setAttribute('data-testid', 'cad-transform-mirror-copy');
        keepCb.addEventListener('change', () => {
          controller.setTransformMirrorKeepCopy(keepCb.checked);
        });
        keepLbl.append(keepCb, document.createTextNode('Behåll original'));
        toolOptionsBar.appendChild(keepLbl);
      }
      return;
    }

    toolOptionsBar.hidden = true;
  };

  // Active symbol banner from Teckenförklaring
  const activeLegendBanner = document.createElement('div');
  activeLegendBanner.className = 'pv-active-legend-banner';
  activeLegendBanner.setAttribute('data-testid', 'active-legend-banner');
  activeLegendBanner.hidden = true;

  // Viewport + Canvas
  const viewportEl = document.createElement('div');
  viewportEl.className = 'pv-map-viewport pv-cad-viewport';

  const canvas = document.createElement('canvas');
  canvas.className = 'pv-map-canvas';
  canvas.setAttribute('data-testid', 'map-canvas');
  viewportEl.appendChild(canvas);

  // Draft quick bar (Finish / Cancel / Explicit Gap Bridge)
  const statusBar = document.createElement('div');
  statusBar.className = 'pv-cad-status-bar';
  statusBar.style.flexWrap = 'nowrap';
  const statusTextEl = document.createElement('span');
  statusTextEl.className = 'pv-muted';
  statusTextEl.style.flex = '1 1 auto';
  statusTextEl.style.minWidth = '0';
  statusTextEl.style.overflow = 'hidden';
  statusTextEl.style.textOverflow = 'ellipsis';
  statusTextEl.style.whiteSpace = 'nowrap';
  statusTextEl.setAttribute('data-testid', 'cad-status-text');

  const draftActionsEl = document.createElement('div');
  draftActionsEl.className = 'pv-cad-draft-actions';
  draftActionsEl.style.flexShrink = '0';

  const finishDraftBtn = document.createElement('button');
  finishDraftBtn.type = 'button';
  finishDraftBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  finishDraftBtn.setAttribute('data-testid', 'cad-finish-draft-btn');
  finishDraftBtn.append(makeIcon(Check), document.createTextNode('Slutför (Enter)'));
  finishDraftBtn.addEventListener('click', () => {
    controller.confirmDraft();
  });

  const cancelDraftBtn = document.createElement('button');
  cancelDraftBtn.type = 'button';
  cancelDraftBtn.className = 'pv-btn pv-btn-sm';
  cancelDraftBtn.setAttribute('data-testid', 'cad-cancel-draft-btn');
  cancelDraftBtn.append(makeIcon(X), document.createTextNode('Avbryt (Esc)'));
  cancelDraftBtn.addEventListener('click', () => {
    hideActiveHoverTooltip();
    closeOsnapPopover();
    closeInlineTextInput();
    controller.handleKey({ key: 'Escape' });
  });

  const bridgeGapsBtn = document.createElement('button');
  bridgeGapsBtn.type = 'button';
  bridgeGapsBtn.className = 'pv-btn pv-btn-sm pv-btn-warn';
  bridgeGapsBtn.setAttribute('data-testid', 'bridge-gaps-btn');
  bridgeGapsBtn.hidden = true;
  bridgeGapsBtn.addEventListener('click', () => {
    if (!lastMagicFailPoint || lastMagicFailGaps.length === 0) return;
    const maxGap = Math.max(...lastMagicFailGaps.map((g) => g.distanceM));
    controller.commitMagicFillAt(lastMagicFailPoint, undefined, maxGap + 0.005);
    lastMagicFailPoint = null;
    lastMagicFailGaps = [];
  });

  let numericBarCollapsed = false;
  const numBar = createNumericInputBar(controller, () => {
    syncControls();
    scheduleDraw();
  });

  const toggleNumericBarBtn = document.createElement('button');
  toggleNumericBarBtn.type = 'button';
  toggleNumericBarBtn.className = 'pv-btn pv-btn-sm pv-toggle-num-btn';
  toggleNumericBarBtn.setAttribute('data-testid', 'toggle-numeric-bar-btn');
  toggleNumericBarBtn.setAttribute('aria-expanded', 'true');
  setElementTooltip(toggleNumericBarBtn, { title: 'Visa eller dölj mått- och koordinatraden', side: 'top' });
  toggleNumericBarBtn.textContent = 'Mått ▾';
  const setNumericBarCollapsed = (collapsed: boolean): void => {
    numericBarCollapsed = collapsed;
    numBar.element.hidden = collapsed;
    toggleNumericBarBtn.setAttribute('aria-expanded', String(!collapsed));
    toggleNumericBarBtn.textContent = collapsed ? 'Mått ▴' : 'Mått ▾';
    scheduleDraw();
  };
  toggleNumericBarBtn.addEventListener('click', () => {
    setNumericBarCollapsed(!numericBarCollapsed);
  });

  const cycleLayerBtn = document.createElement('button');
  cycleLayerBtn.type = 'button';
  cycleLayerBtn.className = 'pv-btn pv-btn-sm';
  cycleLayerBtn.setAttribute('data-testid', 'rita-zlayer-cycle-btn');
  cycleLayerBtn.textContent = I18N_SV.step2.zLayerCycleBtn;
  cycleLayerBtn.hidden = true;
  cycleLayerBtn.addEventListener('click', () => {
    controller.cycleSelectedVerticalLayer();
  });

  const offsetSelectionBtn = document.createElement('button');
  offsetSelectionBtn.type = 'button';
  offsetSelectionBtn.className = 'pv-btn pv-btn-sm';
  offsetSelectionBtn.style.borderRadius = '0px';
  offsetSelectionBtn.setAttribute('data-testid', 'cad-offset-selection-btn');
  offsetSelectionBtn.textContent = 'Offset…';
  offsetSelectionBtn.title = 'Parallellförskjut markerade linjer eller yta (t.ex. för husmån)';
  offsetSelectionBtn.hidden = true;

  // Compact inline Studio-themed offset bar (0px flat, no styles.css edits)
  const offsetBar = document.createElement('div');
  offsetBar.className = 'pv-cad-tool-options cad-offset-bar';
  offsetBar.setAttribute('data-testid', 'cad-offset-bar');
  offsetBar.style.borderRadius = '0px';
  offsetBar.style.border = 'var(--border-subtle)';
  offsetBar.style.background = 'var(--glass-bg-strong)';
  offsetBar.style.boxShadow = 'var(--glass-shadow)';
  offsetBar.hidden = true;

  const offsetDistLbl = document.createElement('label');
  offsetDistLbl.className = 'pv-num-lbl';
  offsetDistLbl.textContent = 'Offset (m):';

  const offsetDistInp = document.createElement('input');
  offsetDistInp.type = 'text';
  offsetDistInp.className = 'pv-num-input pv-num-input-sm';
  offsetDistInp.style.borderRadius = '0px';
  offsetDistInp.setAttribute('data-testid', 'cad-offset-dist-input');
  offsetDistInp.value = formateraHogst(controller.getParallelDistanceM(), 2);

  const offsetDirGroup = document.createElement('div');
  offsetDirGroup.className = 'pv-btn-group';
  offsetDirGroup.style.gap = '2px';

  const makeOffsetDirBtn = (dir: OffsetDirectionMode, label: string, testId: string): HTMLButtonElement => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pv-btn pv-btn-sm';
    btn.style.borderRadius = '0px';
    btn.textContent = label;
    btn.setAttribute('data-testid', testId);
    btn.addEventListener('click', () => {
      controller.setSelectionOffsetDirection(dir);
    });
    return btn;
  };
  const offsetOutwardBtn = makeOffsetDirBtn('outward', 'Utåt', 'cad-offset-dir-outward');
  const offsetInwardBtn = makeOffsetDirBtn('inward', 'Inåt', 'cad-offset-dir-inward');
  const offsetClickBtn = makeOffsetDirBtn('click', 'Klicka sida', 'cad-offset-dir-click');
  offsetDirGroup.append(offsetOutwardBtn, offsetInwardBtn, offsetClickBtn);

  const offsetRoleSel = document.createElement('select');
  offsetRoleSel.className = 'pv-select pv-select-sm';
  offsetRoleSel.style.borderRadius = '0px';
  offsetRoleSel.setAttribute('data-testid', 'cad-offset-role-select');
  for (const [val, txt] of [
    ['egenskapsgrans', 'Egenskapsgräns'],
    ['anvandningsgrans', 'Användningsgräns'],
    ['planomradesgrans', 'Plangräns'],
    ['sekundar_egenskapsgrans', 'Sekundär egenskapsgräns (+)'],
    ['egenskapslinje', 'Egenskapslinje'],
    ['illustration', 'Illustrationslinje'],
  ] as const) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = txt;
    offsetRoleSel.appendChild(opt);
  }
  offsetRoleSel.value = controller.getSelectionOffsetTargetRole();
  offsetRoleSel.addEventListener('change', () => {
    controller.setSelectionOffsetTargetRole(offsetRoleSel.value as BoundaryRole);
  });
  offsetRoleSel.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Escape') {
      ev.preventDefault();
      controller.cancelSelectionOffset();
      offsetRoleSel.blur();
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      commitOffsetFromBar();
      offsetRoleSel.blur();
    }
  });

  const offsetApplyBtn = document.createElement('button');
  offsetApplyBtn.type = 'button';
  offsetApplyBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  offsetApplyBtn.style.borderRadius = '0px';
  offsetApplyBtn.textContent = 'Verkställ';
  offsetApplyBtn.setAttribute('data-testid', 'cad-offset-apply-btn');

  const offsetCancelBtn = document.createElement('button');
  offsetCancelBtn.type = 'button';
  offsetCancelBtn.className = 'pv-btn pv-btn-sm';
  offsetCancelBtn.style.borderRadius = '0px';
  offsetCancelBtn.textContent = 'Avbryt';
  offsetCancelBtn.setAttribute('data-testid', 'cad-offset-cancel-btn');

  const commitOffsetFromBar = (): void => {
    const parsed = parseSvFloat(offsetDistInp.value);
    if (parsed !== null && parsed > 0) {
      controller.setParallelDistanceM(parsed);
      controller.commitDirectionalOffsetFromSelection({ distanceM: parsed });
    } else {
      controller.commitDirectionalOffsetFromSelection();
    }
  };

  offsetDistInp.addEventListener('input', () => {
    const v = parseSvFloat(offsetDistInp.value);
    if (v !== null && v > 0) {
      controller.setParallelDistanceM(v);
    }
  });
  offsetDistInp.addEventListener('change', () => {
    const v = parseSvFloat(offsetDistInp.value);
    if (v !== null && v > 0) {
      controller.setParallelDistanceM(v);
      offsetDistInp.value = formateraHogst(v, 2);
    }
  });
  offsetDistInp.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Enter') {
      ev.preventDefault();
      commitOffsetFromBar();
      offsetDistInp.blur();
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      controller.cancelSelectionOffset();
      offsetDistInp.blur();
    }
  });

  offsetApplyBtn.addEventListener('click', () => {
    commitOffsetFromBar();
  });
  offsetCancelBtn.addEventListener('click', () => {
    controller.cancelSelectionOffset();
  });
  offsetSelectionBtn.addEventListener('click', () => {
    if (controller.getDraftState().selectionOffsetActive) {
      controller.cancelSelectionOffset();
      return;
    }
    if (controller.startOffsetFromSelection()) {
      offsetDistInp.value = formateraHogst(controller.getParallelDistanceM(), 2);
      offsetDistInp.focus();
      offsetDistInp.select();
    }
  });

  offsetBar.append(
    offsetDistLbl,
    offsetDistInp,
    offsetDirGroup,
    offsetRoleSel,
    offsetApplyBtn,
    offsetCancelBtn,
  );

  const deleteSelectionBtn = document.createElement('button');
  deleteSelectionBtn.type = 'button';
  deleteSelectionBtn.className = 'pv-btn pv-btn-sm pv-btn-warn';
  deleteSelectionBtn.setAttribute('data-testid', 'cad-delete-selection-btn');
  deleteSelectionBtn.hidden = true;
  deleteSelectionBtn.addEventListener('click', () => {
    controller.deleteCurrentSelection();
  });

  draftActionsEl.append(
    cycleLayerBtn,
    offsetSelectionBtn,
    deleteSelectionBtn,
    bridgeGapsBtn,
    finishDraftBtn,
    cancelDraftBtn,
    toggleNumericBarBtn,
  );
  statusBar.append(statusTextEl, draftActionsEl);

  const bottomStack = document.createElement('div');
  bottomStack.className = 'pv-cad-bottom-stack';
  bottomStack.append(toolOptionsBar, offsetBar, activeLegendBanner, statusBar, numBar.element);

  mapCard.append(toolbar, viewportEl, bottomStack);
  stageEl.appendChild(mapCard);

  // Pan/zoom + drawing coordinate helpers
  let localCenterE = state.viewCenter.e;
  let localCenterN = state.viewCenter.n;
  let localScale = state.scaleDenominator;
  let rafId = 0;
  let destroyed = false;
  let isZooming = false;
  let zoomDebounceTimer: number | null = null;
  const gkCache = new GrundkartaBitmapCache();
  let spacePanning = false;
  let localLabelPositions: LabelPositionOverrides = { ...(state.labelPositions ?? {}) };
  let lastPlacedLabels: PlacedPlanLabel[] = [];
  let hoveredLabelKey: string | null = null;
  let activeLabelDrag: {
    key: string;
    pointerId: number;
    startX: number;
    startY: number;
    offsetE: number;
    offsetN: number;
    moved: boolean;
    downWorld: Coord2D;
    downMods: { ctrl: boolean; shift: boolean; alt: boolean; pointerType: 'mouse' | 'touch' | 'pen' };
  } | null = null;
  let panState: {
    pointerId: number;
    startX: number;
    startY: number;
    startCenterE: number;
    startCenterN: number;
    moved: boolean;
    pendingSelectIfClick: boolean;
    downWorld: Coord2D;
    downMods: { ctrl: boolean; shift: boolean; alt: boolean; pointerType: 'mouse' | 'touch' | 'pen' };
  } | null = null;
  let rightPanState: {
    pointerId: number;
    startX: number;
    startY: number;
    startCenterE: number;
    startCenterN: number;
    moved: boolean;
  } | null = null;
  let suppressNextContextMenuUntil = 0;
  let boxDragState: {
    mode: 'select' | 'delete';
    pointerId: number;
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    startWorld: Coord2D;
    currentWorld: Coord2D;
    moved: boolean;
    mods: { ctrl: boolean; shift: boolean; alt: boolean; pointerType: 'mouse' | 'touch' | 'pen' };
  } | null = null;
  let activeIllTextDrag: {
    pointId: string;
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    offsetE: number;
    offsetN: number;
    moved: boolean;
    downWorld: Coord2D;
    downMods: { ctrl: boolean; shift: boolean; alt: boolean; pointerType: 'mouse' | 'touch' | 'pen' };
  } | null = null;
  let inlineTextInputWrap: HTMLElement | null = null;
  const closeInlineTextInput = (): void => {
    if (inlineTextInputWrap) {
      inlineTextInputWrap.remove();
      inlineTextInputWrap = null;
    }
  };
  const openInlineTextInput = (clientX: number, clientY: number, worldPt: Coord2D): void => {
    closeInlineTextInput();
    const vpRect = viewportEl.getBoundingClientRect();
    const leftPx = Math.max(8, Math.min(Math.max(8, vpRect.width - 210), clientX - vpRect.left));
    const topPx = Math.max(8, Math.min(Math.max(8, vpRect.height - 44), clientY - vpRect.top - 16));
    const wrap = document.createElement('div');
    wrap.style.position = 'absolute';
    wrap.style.left = `${leftPx}px`;
    wrap.style.top = `${topPx}px`;
    wrap.style.zIndex = '40';
    wrap.style.display = 'flex';
    wrap.style.gap = '4px';
    wrap.style.padding = '6px';
    wrap.style.background = 'var(--glass-bg-strong)';
    wrap.style.border = 'var(--glass-border)';
    wrap.style.borderRadius = 'var(--radius-control)';
    wrap.style.boxShadow = 'var(--glass-shadow)';

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'pv-input pv-input-sm';
    inp.setAttribute('data-testid', 'cad-inline-text-input');
    inp.placeholder = 'Skriv text (Enter)…';
    inp.value = controller.getIllustrationTextConfig().text;
    inp.style.width = '150px';

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
    okBtn.textContent = 'OK';

    let settled = false;
    const commit = (): void => {
      if (settled) return;
      settled = true;
      const val = inp.value.trim();
      closeInlineTextInput();
      if (val) {
        const cfg = controller.getIllustrationTextConfig();
        controller.setIllustrationTextConfig({ text: val });
        controller.addIllustrationTextAt(worldPt, val, cfg.fontSizePt, cfg.rotationDeg);
      }
    };
    const abort = (): void => {
      if (settled) return;
      settled = true;
      closeInlineTextInput();
    };
    okBtn.addEventListener('click', commit);
    inp.addEventListener('keydown', (kev) => {
      if (kev.key === 'Enter') {
        kev.preventDefault();
        kev.stopPropagation();
        commit();
      } else if (kev.key === 'Escape') {
        kev.preventDefault();
        kev.stopPropagation();
        abort();
      }
    });
    wrap.append(inp, okBtn);
    viewportEl.appendChild(wrap);
    inlineTextInputWrap = wrap;
    inp.focus();
    inp.select();
  };

  const currentViewport = (): MapViewport => {
    const rect = viewportEl.getBoundingClientRect();
    const cssW = Math.max(320, rect.width || 900);
    const cssH = Math.max(240, rect.height || 500);
    const wMm = cssW / CSS_PX_PER_MM;
    const hMm = cssH / CSS_PX_PER_MM;
    return {
      boxMm: [0, 0, wMm, hMm],
      centerE: localCenterE,
      centerN: localCenterN,
      scale: localScale,
      originE: state.viewOrigin.e,
      originN: state.viewOrigin.n,
      fs: 1.0,
    };
  };

  const meterPerPx = (): number => localScale / (1000.0 * CSS_PX_PER_MM);

  const clientToWorld = (clientX: number, clientY: number): Coord2D => {
    const rect = canvas.getBoundingClientRect();
    const xMm = (clientX - rect.left) / CSS_PX_PER_MM;
    const yMm = (clientY - rect.top) / CSS_PX_PER_MM;
    return paperMmToWorld(xMm, yMm, currentViewport());
  };

  const getEffectiveGkLayers = (): GrundkartaLayerRenderItem[] => {
    const stateByKey = new Map(
      (state.grundkartaLayerStates ?? []).map((ls) => [
        `${ls.sourceFileName ?? ''}\0${ls.tableName}\0${ls.sourceDxfLayer ?? ''}`,
        ls,
      ]),
    );
    return state.grundkartaLayers.map((item, idx) => {
      const idxState = state.grundkartaLayerStates?.[idx];
      const stateMatch =
        idxState &&
        (idxState.sourceFileName ?? '') === (item.sourceFileName ?? '') &&
        idxState.tableName === item.tableName &&
        idxState.sourceDxfLayer === item.sourceDxfLayer
          ? idxState
          : stateByKey.get(
              `${item.sourceFileName ?? ''}\0${item.tableName}\0${item.sourceDxfLayer ?? ''}`,
            );
      return stateMatch
        ? {
            ...item,
            visible: stateMatch.visible,
            opacity: stateMatch.opacity,
            colorOverride: stateMatch.colorOverride ?? item.colorOverride,
          }
        : item;
    });
  };

  const drawNow = (): void => {
    if (destroyed) return;
    const rect = viewportEl.getBoundingClientRect();
    const cssW = Math.max(320, Math.round(rect.width || 900));
    const cssH = Math.max(240, Math.round(rect.height || 500));
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const vp = currentViewport();
    canvas.dataset.scale = String(Math.round(localScale));
    canvas.dataset.centerE = String(localCenterE);
    canvas.dataset.centerN = String(localCenterN);

    const effectiveGkLayers = getEffectiveGkLayers();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#F8F9FA';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.restore();

    const pxPerMm = CSS_PX_PER_MM * dpr;
    gkCache.drawToContext(ctx, {
      layers: effectiveGkLayers,
      vp,
      viewPxW: targetW,
      viewPxH: targetH,
      dpr,
      pxPerMm,
      showLabels: true,
      isZooming,
    });

    const painter = new CanvasBackend(ctx, pxPerMm);
    const effectivePlanLayers: PlanLayersMap = {
      ...planLayers,
      planomrade: planLayerVis.planomrade ? planLayers.planomrade : [],
      anvandningsomrade: planLayerVis.anvandningsomrade ? planLayers.anvandningsomrade : [],
      egenskapsomrade: planLayerVis.egenskapsomrade ? planLayers.egenskapsomrade : [],
      egenskapslinje: planLayerVis.egenskapslinje ? planLayers.egenskapslinje : [],
      egenskapspunkt: planLayerVis.egenskapspunkt ? planLayers.egenskapspunkt : [],
    };
    const activeSelectionBox: CadOverlaySelectionBox | null =
      boxDragState && boxDragState.moved
        ? {
            a: boxDragState.startWorld,
            b: boxDragState.currentWorld,
            mode:
              boxDragState.mode === 'delete'
                ? 'delete'
                : boxDragState.currentX >= boxDragState.startX
                  ? 'window'
                  : 'crossing',
          }
        : null;
    canvas.dataset.selectionBoxMode = activeSelectionBox?.mode ?? '';
    canvas.dataset.selectedCount = String(controller.getSelectedItems().length);
    canvas.dataset.deleteHoverLabel = controller.getDraftState().hoveredDeleteTarget?.label ?? '';

    renderMapToPainter(
      painter,
      {
        planLayers: effectivePlanLayers,
        grundkartaLayers: effectiveGkLayers,
        profileId: state.profileId ?? NEUTRAL_PROFILE_ID,
        showGrid: true,
        showGridLabels: true,
        showPlanLabels: planLayerVis.plan_labels,
        showGrundkartaLabels: true,
        skipBackground: true,
        skipGrundkarta: true,
        labelPositions: localLabelPositions,
        cadOverlay: buildOverlayFromController(
          controller,
          state.highlightPoint,
          planLayerVis.unbound_boundaries,
          activeSelectionBox,
        ),
      },
      vp,
    );
    lastPlacedLabels = planLayerVis.plan_labels
      ? computePlacedPlanLabels(
          {
            planLayers: effectivePlanLayers,
            profileId: state.profileId ?? NEUTRAL_PROFILE_ID,
            labelPositions: localLabelPositions,
          },
          vp,
        )
      : [];
    canvas.dataset.customLabelsCount = String(Object.keys(localLabelPositions).length);
    canvas.dataset.placedLabels = JSON.stringify(
      lastPlacedLabels.map((l) => ({
        key: l.key,
        text: l.text,
        worldE: Math.round(l.worldE * 100) / 100,
        worldN: Math.round(l.worldN * 100) / 100,
        isCustom: l.isCustom,
      })),
    );
    drawCadEnhancements(ctx, canvas, vp, dpr, controller);

    const showAllLabelHandles = controller.getTool() === 'move_label';
    if (showAllLabelHandles || hoveredLabelKey || activeLabelDrag) {
      const pxPerMmCur = CSS_PX_PER_MM * dpr;
      ctx.save();
      for (const lbl of lastPlacedLabels) {
        const isActive = activeLabelDrag?.key === lbl.key || hoveredLabelKey === lbl.key;
        if (!showAllLabelHandles && !isActive) continue;
        const pad = 1.2;
        const rx = (lbl.box.minX - pad) * pxPerMmCur;
        const ry = (lbl.box.minY - pad) * pxPerMmCur;
        const rw = (lbl.box.maxX - lbl.box.minX + pad * 2) * pxPerMmCur;
        const rh = (lbl.box.maxY - lbl.box.minY + pad * 2) * pxPerMmCur;
        ctx.strokeStyle = isActive ? '#1F2933' : lbl.isCustom ? '#2E6B55' : '#525C65';
        ctx.lineWidth = (isActive ? 2 : 1.2) * dpr;
        ctx.setLineDash(isActive ? [] : [4 * dpr, 3 * dpr]);
        ctx.strokeRect(rx, ry, rw, rh);
      }
      ctx.restore();
    }
  };

  const scheduleDraw = (): void => {
    if (rafId !== 0) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      drawNow();
    });
  };

  let localMetadata: PlanMetadata | null = state.metadata ? { ...state.metadata } : null;
  let activePanelTab: 'teckenforklaring' | 'objekt' | 'lager' =
    state.hasFocusedIssue || state.highlightPoint ? 'objekt' : 'teckenforklaring';
  let activeLegendId: string | null = state.activeLegendItemId ?? null;
  let focusedLegendId: string | null = null;
  let settingFocusSelection = false;
  let extraLegendItems: PlanLegendItem[] = [];
  let layerPanelImportRole: BoundaryRole = 'egenskapsgrans';
  let inspectorUseLegendId = '';
  let inspectorEgLegendId = '';
  let inspectorEdgeLegendId = '';
  const planLayerVis: PlanLayerVisibility = createDefaultPlanLayerVisibility();

  const initialBounds = controller.getActiveVerticalBounds();
  let zLayerMinText = initialBounds.min !== null ? formatera(initialBounds.min, 1) : '';
  let zLayerMaxText = initialBounds.max !== null ? formatera(initialBounds.max, 1) : '';
  let zLayerErrorMsg: string | null = null;

  const getAllLegendItems = (): PlanLegendItem[] => {
    const base = state.planLegend ?? [];
    if (extraLegendItems.length === 0) return [...base];
    const seen = new Set(base.map((i) => legendSignature(i)));
    const merged = [...base];
    for (const ex of extraLegendItems) {
      const sig = legendSignature(ex);
      if (!seen.has(sig)) {
        seen.add(sig);
        merged.push(ex);
      }
    }
    return merged;
  };

  const findActiveLegendItem = (): PlanLegendItem | null => {
    if (!activeLegendId) return null;
    return getAllLegendItems().find((i) => i.id === activeLegendId) ?? null;
  };

  const syncActiveLegendBanner = (): void => {
    hideActiveHoverTooltip();
    const activeMeta = controller.getActiveLegendMeta();
    const item = activeMeta
      ? (getAllLegendItems().find((i) => i.id === activeMeta.id) ?? findActiveLegendItem())
      : null;
    if (!item || !activeMeta || activeMeta.id !== item.id) {
      activeLegendBanner.hidden = true;
      activeLegendBanner.replaceChildren();
      return;
    }
    activeLegendBanner.hidden = false;
    activeLegendBanner.replaceChildren();
    const sw = renderLegendSwatchSvg(item, state.profileId ?? NEUTRAL_PROFILE_ID);
    const txtWrap = document.createElement('div');
    txtWrap.className = 'pv-active-legend-text';
    txtWrap.style.whiteSpace = 'nowrap';
    txtWrap.style.overflow = 'hidden';
    txtWrap.style.textOverflow = 'ellipsis';
    txtWrap.style.maxWidth = '240px';
    const title = legendItemDisplayTitle(item);
    txtWrap.title = `${title ? `${title} — ` : ''}${item.formulering}`;
    const strong = document.createElement('strong');
    strong.textContent = title ? `${title} — ` : '';
    const desc = document.createElement('span');
    desc.textContent = item.formulering;
    txtWrap.append(strong, desc);

    const modeWrap = document.createElement('div');
    modeWrap.className = 'pv-legend-mode-group';

    if (item.targetLayer === 'anvandningsomrade' || item.targetLayer === 'egenskapsomrade') {
      const curMode = controller.getLegendAreaMode();
      for (const [mId, mLbl] of [
        ['stamp', 'Klicka på ytor'],
        ['polygon', 'Rita ny yta'],
        ['rect', 'Rektangel'],
      ] as const) {
        const mb = document.createElement('button');
        mb.type = 'button';
        mb.className = curMode === mId ? 'pv-btn pv-btn-sm is-toggled' : 'pv-btn pv-btn-sm';
        mb.setAttribute('data-testid', `legend-mode-${mId}`);
        mb.textContent = mLbl;
        mb.addEventListener('click', () => {
          controller.setLegendAreaMode(mId);
          syncActiveLegendBanner();
        });
        modeWrap.appendChild(mb);
      }
      if (item.targetLayer === 'anvandningsomrade' && curMode === 'stamp') {
        const isCombine = controller.getCombineUseMode();
        const repBtn = document.createElement('button');
        repBtn.type = 'button';
        repBtn.className = !isCombine ? 'pv-btn pv-btn-sm is-toggled' : 'pv-btn pv-btn-sm';
        repBtn.setAttribute('data-testid', 'legend-use-mode-replace');
        repBtn.textContent = 'Byt yta';
        setElementTooltip(repBtn, {
          title: 'Byt ytans användning',
          desc: 'Ersätter användningen på klickad yta.',
          side: 'bottom',
        });
        repBtn.addEventListener('click', () => {
          controller.setCombineUseMode(false);
          syncActiveLegendBanner();
        });

        const combBtn = document.createElement('button');
        combBtn.type = 'button';
        combBtn.className = isCombine ? 'pv-btn pv-btn-sm is-toggled' : 'pv-btn pv-btn-sm';
        combBtn.setAttribute('data-testid', 'legend-use-mode-combine');
        combBtn.textContent = '+ Kombinera';
        setElementTooltip(combBtn, {
          title: 'Kombinera användningar (t.ex. BC₁)',
          desc: 'Lägger till som sekundär användning på befintlig yta utan att byta bort den (även Shift+klick).',
          side: 'bottom',
        });
        combBtn.addEventListener('click', () => {
          controller.setCombineUseMode(true);
          syncActiveLegendBanner();
        });
        modeWrap.append(repBtn, combBtn);
      }
      if (item.targetLayer === 'egenskapsomrade' && curMode === 'stamp') {
        const hasSecondaryBoundaries =
          Boolean(state.extraLayerToggles?.sekundarEgenskapsgrans) ||
          Array.from(controller.graph.edges.values()).some((e) =>
            e.roles.includes('sekundar_egenskapsgrans'),
          );
        if (hasSecondaryBoundaries) {
          const curFilter = controller.getEgenskapsBoundaryFilter();
          for (const [fId, fLbl, fDesc] of [
            [
              'all',
              'Alla gränser',
              'Fyllningen stannar mot både primära (- - -) och sekundära (+) egenskapsgränser.',
            ],
            [
              'primary',
              'Bara - - -',
              'Ignorera sekundära (+) gränser så att egenskapen fyller rakt över dem.',
            ],
            [
              'secondary',
              'Bara +',
              'Ignorera primära (- - -) egenskapsgränser och stanna mot sekundära (+) gränser.',
            ],
          ] as const) {
            const fb = document.createElement('button');
            fb.type = 'button';
            fb.className = curFilter === fId ? 'pv-btn pv-btn-sm is-toggled' : 'pv-btn pv-btn-sm';
            fb.setAttribute('data-testid', `legend-eg-boundary-${fId}`);
            fb.textContent = fLbl;
            setElementTooltip(fb, { title: fLbl, desc: fDesc, side: 'bottom' });
            fb.addEventListener('click', () => {
              controller.setEgenskapsBoundaryFilter(fId);
              syncActiveLegendBanner();
            });
            modeWrap.appendChild(fb);
          }
        } else if (controller.getEgenskapsBoundaryFilter() !== 'all') {
          controller.setEgenskapsBoundaryFilter('all');
        }
      }
    } else if (item.targetLayer === 'egenskapslinje') {
      const curMode = controller.getLegendLineMode();
      for (const [mId, mLbl] of [
        ['edge', 'Klicka på gräns'],
        ['draw', 'Rita ny linje'],
      ] as const) {
        const mb = document.createElement('button');
        mb.type = 'button';
        mb.className = curMode === mId ? 'pv-btn pv-btn-sm is-toggled' : 'pv-btn pv-btn-sm';
        mb.setAttribute('data-testid', `legend-line-mode-${mId}`);
        mb.textContent = mLbl;
        mb.addEventListener('click', () => {
          controller.setLegendLineMode(mId);
          syncActiveLegendBanner();
        });
        modeWrap.appendChild(mb);
      }
    }

    const clrBtn = document.createElement('button');
    clrBtn.type = 'button';
    clrBtn.className = 'pv-btn pv-btn-sm';
    clrBtn.setAttribute('data-testid', 'legend-done-btn');
    clrBtn.textContent = 'Klar';
    clrBtn.addEventListener('click', () => {
      activeLegendId = null;
      callbacks.onSelectLegendItem?.(null);
      controller.clearActiveLegend();
      syncActiveLegendBanner();
      syncPanel();
    });
    activeLegendBanner.append(sw, txtWrap, modeWrap, clrBtn);
  };

  const activateLegendItem = (item: PlanLegendItem): void => {
    const props = buildFeaturePropsFromLegendItem(item);
    if (item.targetLayer === 'administrativ_bestammelse') {
      // Toggle plan-wide administrative provision cleanly instead of creating duplicates
      const existing = Array.from(controller.graph.adminFeatures.values()).find(
        (af) =>
          String(af.properties['katalog_uuid'] ?? '') === item.katalogUuid &&
          String(af.properties['formulering'] ?? '') === item.formulering,
      );
      if (existing) {
        controller.recordMutation(`Ta bort ${item.beteckning || 'administrativ bestämmelse'}`, () =>
          controller.graph.deleteAdminFeature(existing.id),
        );
      } else {
        controller.recordMutation(`Lägg till ${item.beteckning || 'administrativ bestämmelse'}`, () => {
          controller.graph.addAdminFeature(props, null);
          return true;
        });
      }
      callbacks.onGraphMutated();
      syncPanel();
      return;
    }

    // Clicking the already active provision toggles it off cleanly back to Markera
    if (activeLegendId === item.id && controller.getActiveLegendMeta()?.id === item.id) {
      activeLegendId = null;
      callbacks.onSelectLegendItem?.(null);
      controller.clearActiveLegend();
      syncActiveLegendBanner();
      syncPanel();
      return;
    }

    activeLegendId = item.id;
    focusedLegendId = null;
    callbacks.onSelectLegendItem?.(item.id);
    controller.activateLegendPlacement(
      {
        id: item.id,
        title: legendItemDisplayTitle(item),
        formulering: item.formulering,
        targetLayer: item.targetLayer,
        anvandningsform: item.anvandningsform,
      },
      props,
    );
    syncActiveLegendBanner();
    syncPanel();
  };

  const parsePickedParams = (rawJson: string | null): Record<string, string> => {
    if (!rawJson) return {};
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (v !== null && v !== undefined) out[k] = String(v);
      }
      return out;
    } catch {
      return {};
    }
  };

  const findOrCreateLegendItemFromPicked = (picked: PickedProvisionResult): PlanLegendItem => {
    const all = getAllLegendItems();
    const found = all.find((item) => {
      if (item.targetLayer !== picked.targetLayer) return false;
      if (picked.katalog_uuid && item.katalogUuid === picked.katalog_uuid) {
        if (picked.beteckning && item.beteckning !== picked.beteckning) return false;
        if (picked.formulering && item.formulering && item.formulering !== picked.formulering) {
          return false;
        }
        return true;
      }
      if (picked.beteckning && picked.formulering) {
        return item.beteckning === picked.beteckning && item.formulering === picked.formulering;
      }
      if (picked.symbol_typ && picked.formulering) {
        return item.symbolTyp === picked.symbol_typ && item.formulering === picked.formulering;
      }
      return false;
    });
    if (found) return found;

    const catalog = BoverketCatalog.load();
    const entry = picked.katalog_uuid
      ? catalog.getByUuid(picked.katalog_uuid)
      : picked.bestammelsekod
        ? catalog.getByCode(picked.bestammelsekod)
        : null;
    const resolvedForm = picked.formulering || entry?.bestammelseformulering || '';
    const jsonParams = parsePickedParams(picked.parameter_json);
    const params =
      Object.keys(jsonParams).length > 0
        ? jsonParams
        : entry
          ? extractInitialParamsFromFormulering(entry, resolvedForm, catalog)
          : {};
    const subscriptIndex =
      entry && entry.beteckning.includes('#')
        ? extractSubscriptIndexFromBeteckning(picked.beteckning, entry.beteckning.split('#')[0])
        : null;
    const sym =
      picked.symbol_typ ||
      (picked.targetLayer === 'anvandningsomrade'
        ? null
        : inferEgenskapSymbol({
            symbol_typ: entry?.symbol,
            bestammelsekod: picked.bestammelsekod || entry?.bestammelsekod,
            formulering: resolvedForm,
            kategori: picked.kategori || entry?.kategori,
            beteckning: picked.beteckning,
          }));
    const newItem: PlanLegendItem = {
      id: `pipette-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      katalogUuid: picked.katalog_uuid || entry?.uuid || '',
      bestammelsekod: picked.bestammelsekod || entry?.bestammelsekod || '',
      bestammelsetyp:
        entry?.bestammelsetyp ??
        (picked.targetLayer === 'anvandningsomrade'
          ? 'Användningsbestämmelse'
          : 'Egenskapsbestämmelse'),
      anvandningsform: picked.anvandningsform ?? entry?.anvandningsform ?? null,
      kategori:
        picked.kategori ??
        entry?.kategori ??
        (picked.targetLayer === 'anvandningsomrade' ? 'Användning' : 'Egenskapsbestämmelser'),
      geometrityp: entry?.geometrityp ?? (picked.targetLayer === 'egenskapslinje' ? 'Linje' : picked.targetLayer === 'egenskapspunkt' ? 'Punkt' : 'Yta'),
      targetLayer: picked.targetLayer,
      beteckning: picked.beteckning,
      formulering: resolvedForm,
      fargNamn: picked.farg_namn ?? entry?.farg ?? null,
      symbolTyp: sym || null,
      vardeNumeriskt: picked.varde_numeriskt,
      sekundarGrans: picked.sekundar_grans,
      isPlanWide: false,
      params,
      subscriptIndex,
    };
    extraLegendItems = [...extraLegendItems, newItem];
    return newItem;
  };

  controller.setOnProvisionPicked((picked) => {
    const item = findOrCreateLegendItemFromPicked(picked);
    if (picked.vertikal_avgransning_min !== null || picked.vertikal_avgransning_max !== null) {
      const okBounds = controller.setActiveVerticalBounds(
        picked.vertikal_avgransning_min,
        picked.vertikal_avgransning_max,
      );
      if (okBounds) {
        zLayerMinText =
          picked.vertikal_avgransning_min !== null
            ? formatera(picked.vertikal_avgransning_min, 1)
            : '';
        zLayerMaxText =
          picked.vertikal_avgransning_max !== null
            ? formatera(picked.vertikal_avgransning_max, 1)
            : '';
        zLayerErrorMsg = null;
      }
    }

    const baseProps = buildFeaturePropsFromLegendItem(item);
    const props =
      picked.targetLayer === 'anvandningsomrade' && picked.sekundar_anvandning
        ? {
            ...baseProps,
            sekundar_anvandning: picked.sekundar_anvandning,
            sekundar_katalog_uuid: picked.sekundar_katalog_uuid,
            kombinerad_beteckning:
              String(picked.properties['kombinerad_beteckning'] ?? '').trim() ||
              `${item.beteckning}${picked.sekundar_anvandning}`,
          }
        : baseProps;

    activeLegendId = item.id;
    focusedLegendId = null;
    callbacks.onSelectLegendItem?.(item.id);
    const displayTitle = legendItemDisplayTitle(item) || item.formulering;
    const placementLayer =
      item.targetLayer === 'administrativ_bestammelse' ? picked.targetLayer : item.targetLayer;
    controller.activateLegendPlacement(
      {
        id: item.id,
        title: displayTitle,
        formulering: item.formulering,
        targetLayer: placementLayer,
        anvandningsform: item.anvandningsform,
      },
      props,
    );
    controller.setStatusMessage('info', `${I18N_SV.step2.pipettePickedPrefix}${displayTitle}`);
    syncActiveLegendBanner();
    syncPanel();
    syncControls();
    scheduleDraw();
  });

  const computePlanLayerCounts = (): PlanLayerCounts => ({
    planomrade: planLayers.planomrade.length,
    anvandningsomrade: planLayers.anvandningsomrade.length,
    egenskapsomrade: planLayers.egenskapsomrade.length,
    egenskapslinje: planLayers.egenskapslinje.length,
    egenskapspunkt: planLayers.egenskapspunkt.length,
    unbound_boundaries: collectUnboundBoundaryEdges(controller).length,
  });

  const renderSelectedObjectInspectorCard = (
    container: HTMLElement,
    curSelection: CadSelection | null,
  ): void => {
    if (!curSelection) return;
    const legendItems = getAllLegendItems();
    const useLegendItems = legendItems.filter((i) => i.targetLayer === 'anvandningsomrade');
    const egLegendItems = legendItems.filter((i) => i.targetLayer === 'egenskapsomrade');
    const edgeLegendItems = legendItems.filter((i) => i.targetLayer === 'egenskapslinje');

    if (curSelection.kind === 'face') {
      const face = controller.graph.faces.get(curSelection.id);
      if (!face) return;

      const card = document.createElement('section');
      card.className = 'pv-card';
      card.setAttribute('data-testid', 'rita-selected-provisions-card');

      const title = document.createElement('h3');
      title.className = 'pv-card-title';
      title.textContent = 'Bestämmelser på markerad yta';
      card.appendChild(title);

      const stacked = getOverlappingFacesForFace(controller.graph, face.id);
      const ordered = [...stacked].sort((a, b) => {
        if (a.layer !== b.layer) {
          return a.layer === 'anvandningsomrade' ? -1 : 1;
        }
        const la = a.beteckning || formatSymbolTypLabelSv(a.symbolTyp) || '';
        const lb = b.beteckning || formatSymbolTypLabelSv(b.symbolTyp) || '';
        return la.localeCompare(lb, 'sv');
      });

      const listEl = document.createElement('ul');
      listEl.className = 'pv-stacked-list';
      listEl.setAttribute('data-testid', 'rita-inspector-provisions-list');

      const catalog = BoverketCatalog.load();
      let rmFaceIdx = 0;

      for (const sf of ordered) {
        const fullFace = controller.graph.faces.get(sf.id);
        if (!fullFace) continue;

        if (sf.layer === 'anvandningsomrade') {
          const primBet = String(fullFace.properties['primar_beteckning'] ?? '').trim();
          const secBet = String(fullFace.properties['sekundar_anvandning'] ?? '').trim();
          const secUuid = String(fullFace.properties['sekundar_katalog_uuid'] ?? '').trim();
          const primLabel = primBet || sf.beteckning || 'Användning';
          const minZ = fullFace.properties['vertikal_avgransning_min'];
          const maxZ = fullFace.properties['vertikal_avgransning_max'];
          const hasZ =
            (minZ !== null && minZ !== undefined && String(minZ).trim() !== '') ||
            (maxZ !== null && maxZ !== undefined && String(maxZ).trim() !== '');
          const zSpan = hasZ ? ` [${minZ ?? '…'}–${maxZ ?? '…'} m]` : '';

          const li = document.createElement('li');
          li.className =
            sf.id === face.id ? 'pv-stacked-item is-current' : 'pv-stacked-item';
          const selBtn = document.createElement('button');
          selBtn.type = 'button';
          selBtn.className = 'pv-stacked-select-btn';
          selBtn.textContent = sf.formulering
            ? `${primLabel} — ${sf.formulering}${zSpan}`
            : `${primLabel}${zSpan}`;
          selBtn.addEventListener('click', () => {
            controller.setSelection({ kind: 'face', id: sf.id });
          });

          const rmBtn = document.createElement('button');
          rmBtn.type = 'button';
          rmBtn.className = 'pv-btn pv-btn-sm';
          rmBtn.setAttribute('data-testid', `rita-inspector-rm-face-${rmFaceIdx}`);
          rmFaceIdx += 1;
          rmBtn.textContent = '×';
          rmBtn.title = `Ta bort ${primLabel} från ytan (behåller gränslinjer)`;
          rmBtn.addEventListener('click', () => {
            controller.removeFaceProvision(sf.id);
          });
          li.append(selBtn, rmBtn);
          listEl.appendChild(li);

          if (secBet) {
            const secEntry = secUuid ? catalog.getByUuid(secUuid) : null;
            const secMatch = legendItems.find(
              (liItem) =>
                liItem.targetLayer === 'anvandningsomrade' &&
                ((secUuid && liItem.katalogUuid === secUuid) || liItem.beteckning === secBet),
            );
            const secForm =
              secMatch?.formulering || secEntry?.bestammelseformulering || 'Sekundär användning';
            const secLi = document.createElement('li');
            secLi.className =
              sf.id === face.id ? 'pv-stacked-item is-current' : 'pv-stacked-item';
            const secLbl = document.createElement('button');
            secLbl.type = 'button';
            secLbl.className = 'pv-stacked-select-btn';
            secLbl.textContent = `+ ${secBet} — ${secForm} (delad användning)`;
            secLbl.addEventListener('click', () => {
              controller.setSelection({ kind: 'face', id: sf.id });
            });
            const rmSecBtn = document.createElement('button');
            rmSecBtn.type = 'button';
            rmSecBtn.className = 'pv-btn pv-btn-sm';
            rmSecBtn.setAttribute('data-testid', 'rita-inspector-rm-secondary-use');
            rmSecBtn.textContent = '×';
            rmSecBtn.title = `Ta bort sekundär användning ${secBet} (behåller ${primLabel})`;
            rmSecBtn.addEventListener('click', () => {
              controller.removeSecondaryUseFromFace(sf.id);
            });
            secLi.append(secLbl, rmSecBtn);
            listEl.appendChild(secLi);
          }
        } else {
          const symLabel = formatSymbolTypLabelSv(sf.symbolTyp);
          const tag = sf.beteckning || symLabel || 'Egenskap';
          const secBoundary = Number(fullFace.properties['sekundar_grans'] ?? 0) === 1 ? ' (+)' : '';
          const li = document.createElement('li');
          li.className =
            sf.id === face.id ? 'pv-stacked-item is-current' : 'pv-stacked-item';
          const selBtn = document.createElement('button');
          selBtn.type = 'button';
          selBtn.className = 'pv-stacked-select-btn';
          selBtn.textContent = sf.formulering
            ? `${tag}${secBoundary} — ${sf.formulering}`
            : `${tag}${secBoundary}`;
          selBtn.addEventListener('click', () => {
            controller.setSelection({ kind: 'face', id: sf.id });
          });

          const rmBtn = document.createElement('button');
          rmBtn.type = 'button';
          rmBtn.className = 'pv-btn pv-btn-sm';
          rmBtn.setAttribute('data-testid', `rita-inspector-rm-face-${rmFaceIdx}`);
          rmFaceIdx += 1;
          rmBtn.textContent = '×';
          rmBtn.title = `Ta bort ${tag} från ytan (behåller gränslinjer)`;
          rmBtn.addEventListener('click', () => {
            controller.removeFaceProvision(sf.id);
          });
          li.append(selBtn, rmBtn);
          listEl.appendChild(li);
        }
      }

      if (ordered.length > 0) {
        card.appendChild(listEl);
      } else {
        const emptyHint = document.createElement('p');
        emptyHint.className = 'pv-muted';
        emptyHint.textContent =
          face.layer === 'planomrade'
            ? 'Planområde utan användning/egenskap på denna yta ännu.'
            : 'Ingen bestämmelse kopplad till ytan ännu.';
        card.appendChild(emptyHint);
      }

      if (useLegendItems.length > 0 || egLegendItems.length > 0) {
        const quickBox = document.createElement('div');
        quickBox.className = 'pv-form-grid pv-mt-sm';
        quickBox.setAttribute('data-testid', 'rita-inspector-quick-edit');

        const qHead = document.createElement('h4');
        qHead.className = 'pv-panel-subheading';
        qHead.textContent = 'Ändra / lägg till direkt utan att rita om';
        quickBox.appendChild(qHead);

        const targetUseFaceId = controller.resolveTargetUseFaceIdForSelection(face.id);
        const targetUseFace = targetUseFaceId
          ? controller.graph.faces.get(targetUseFaceId)
          : null;
        const targetUseLabel = targetUseFace
          ? String(targetUseFace.properties['kombinerad_beteckning'] ?? '').trim() ||
            String(targetUseFace.properties['primar_beteckning'] ?? '').trim()
          : '';
        const hasUseOnSpot = Boolean(targetUseFaceId);

        if (useLegendItems.length > 0) {
          if (!useLegendItems.some((i) => i.id === inspectorUseLegendId)) {
            inspectorUseLegendId = useLegendItems[0].id;
          }
          const useSel = document.createElement('select');
          useSel.className = 'pv-select pv-select-sm';
          useSel.setAttribute('data-testid', 'rita-inspector-use-select');
          for (const item of useLegendItems) {
            const opt = document.createElement('option');
            opt.value = item.id;
            opt.textContent = `${legendItemDisplayTitle(item)} — ${item.formulering}`;
            if (item.id === inspectorUseLegendId) opt.selected = true;
            useSel.appendChild(opt);
          }
          useSel.addEventListener('change', () => {
            inspectorUseLegendId = useSel.value;
          });

          const useBtnRow = document.createElement('div');
          useBtnRow.className = 'pv-btn-row';

          const swapUseBtn = document.createElement('button');
          swapUseBtn.type = 'button';
          swapUseBtn.className = 'pv-btn pv-btn-sm';
          swapUseBtn.setAttribute('data-testid', 'rita-inspector-swap-use-btn');
          swapUseBtn.textContent = hasUseOnSpot ? 'Byt användning' : 'Sätt användning';
          if (targetUseLabel && face.layer !== 'anvandningsomrade') {
            swapUseBtn.title = `Byter användning på hela ytan ${targetUseLabel}`;
          }
          swapUseBtn.addEventListener('click', () => {
            const picked = useLegendItems.find((i) => i.id === useSel.value);
            if (!picked) return;
            controller.applyProvisionToSelectedFace(
              targetUseFaceId ?? face.id,
              'anvandningsomrade',
              buildFeaturePropsFromLegendItem(picked),
              { combineUse: false, label: legendItemDisplayTitle(picked) },
            );
          });
          useBtnRow.appendChild(swapUseBtn);

          if (hasUseOnSpot) {
            const combBtn = document.createElement('button');
            combBtn.type = 'button';
            combBtn.className = 'pv-btn pv-btn-sm';
            combBtn.setAttribute('data-testid', 'rita-inspector-combine-use-btn');
            combBtn.textContent = '+ Kombinera (t.ex. BC)';
            if (targetUseLabel && face.layer !== 'anvandningsomrade') {
              combBtn.title = `Kombinerar med hela användningsytan ${targetUseLabel}`;
            }
            combBtn.addEventListener('click', () => {
              const picked = useLegendItems.find((i) => i.id === useSel.value);
              if (!picked) return;
              controller.applyProvisionToSelectedFace(
                targetUseFaceId ?? face.id,
                'anvandningsomrade',
                buildFeaturePropsFromLegendItem(picked),
                { combineUse: true, label: legendItemDisplayTitle(picked) },
              );
            });
            useBtnRow.appendChild(combBtn);
          }

          quickBox.append(useSel, useBtnRow);
        }

        if (egLegendItems.length > 0) {
          if (!egLegendItems.some((i) => i.id === inspectorEgLegendId)) {
            inspectorEgLegendId = egLegendItems[0].id;
          }
          const egSel = document.createElement('select');
          egSel.className = 'pv-select pv-select-sm';
          egSel.setAttribute('data-testid', 'rita-inspector-eg-select');
          for (const item of egLegendItems) {
            const opt = document.createElement('option');
            opt.value = item.id;
            opt.textContent = `${legendItemDisplayTitle(item)} — ${item.formulering}`;
            if (item.id === inspectorEgLegendId) opt.selected = true;
            egSel.appendChild(opt);
          }
          egSel.addEventListener('change', () => {
            inspectorEgLegendId = egSel.value;
          });

          const addEgBtn = document.createElement('button');
          addEgBtn.type = 'button';
          addEgBtn.className = 'pv-btn pv-btn-sm';
          addEgBtn.setAttribute('data-testid', 'rita-inspector-add-egenskap-btn');
          addEgBtn.textContent = '+ Lägg till egenskap på ytan';
          addEgBtn.addEventListener('click', () => {
            const picked = egLegendItems.find((i) => i.id === egSel.value);
            if (!picked) return;
            controller.applyProvisionToSelectedFace(
              face.id,
              'egenskapsomrade',
              buildFeaturePropsFromLegendItem(picked),
              { label: legendItemDisplayTitle(picked) },
            );
          });

          quickBox.append(egSel, addEgBtn);
        }

        card.appendChild(quickBox);
      }

      container.appendChild(card);
      return;
    }

    if (curSelection.kind === 'edge') {
      const edge = controller.graph.edges.get(curSelection.id);
      if (!edge) return;
      const lineProvs = controller.graph.getEdgeLineProvisions(edge.id);
      if (lineProvs.length === 0 && edgeLegendItems.length === 0) return;

      const card = document.createElement('section');
      card.className = 'pv-card';
      card.setAttribute('data-testid', 'rita-selected-provisions-card');

      const title = document.createElement('h3');
      title.className = 'pv-card-title';
      title.textContent = 'Bestämmelser på markerad linje';
      card.appendChild(title);

      if (lineProvs.length > 0) {
        const listEl = document.createElement('ul');
        listEl.className = 'pv-stacked-list';
        listEl.setAttribute('data-testid', 'rita-inspector-provisions-list');
        lineProvs.forEach((pr, idx) => {
          const tag =
            String(pr['beteckning'] ?? '').trim() ||
            formatSymbolTypLabelSv(String(pr['symbol_typ'] ?? '')) ||
            'Egenskapslinje';
          const form = String(pr['formulering'] ?? '').trim();
          const li = document.createElement('li');
          li.className = 'pv-stacked-item is-current';
          const lbl = document.createElement('span');
          lbl.className = 'pv-stacked-select-btn';
          lbl.textContent = form && form !== tag ? `${tag} — ${form}` : tag;
          const rmBtn = document.createElement('button');
          rmBtn.type = 'button';
          rmBtn.className = 'pv-btn pv-btn-sm';
          rmBtn.setAttribute('data-testid', `rita-inspector-rm-edge-prov-${idx}`);
          rmBtn.textContent = '×';
          rmBtn.title = `Ta bort ${tag} från linjen`;
          rmBtn.addEventListener('click', () => {
            controller.removeEdgeLineProvisionAt(edge.id, idx);
          });
          li.append(lbl, rmBtn);
          listEl.appendChild(li);
        });
        card.appendChild(listEl);
      } else {
        const emptyHint = document.createElement('p');
        emptyHint.className = 'pv-muted';
        emptyHint.textContent = 'Gränslinje utan kopplad linjebestämmelse.';
        card.appendChild(emptyHint);
      }

      if (edgeLegendItems.length > 0) {
        if (!edgeLegendItems.some((i) => i.id === inspectorEdgeLegendId)) {
          inspectorEdgeLegendId = edgeLegendItems[0].id;
        }
        const quickBox = document.createElement('div');
        quickBox.className = 'pv-form-grid pv-mt-sm';
        const edgeSel = document.createElement('select');
        edgeSel.className = 'pv-select pv-select-sm';
        edgeSel.setAttribute('data-testid', 'rita-inspector-edge-prov-select');
        for (const item of edgeLegendItems) {
          const opt = document.createElement('option');
          opt.value = item.id;
          opt.textContent = `${legendItemDisplayTitle(item)} — ${item.formulering}`;
          if (item.id === inspectorEdgeLegendId) opt.selected = true;
          edgeSel.appendChild(opt);
        }
        edgeSel.addEventListener('change', () => {
          inspectorEdgeLegendId = edgeSel.value;
        });

        const addLineBtn = document.createElement('button');
        addLineBtn.type = 'button';
        addLineBtn.className = 'pv-btn pv-btn-sm';
        addLineBtn.setAttribute('data-testid', 'rita-inspector-add-edge-prov-btn');
        addLineBtn.textContent = '+ Lägg till på linje';
        addLineBtn.addEventListener('click', () => {
          const picked = edgeLegendItems.find((i) => i.id === edgeSel.value);
          if (!picked) return;
          controller.addEdgeLineProvisionFromInspector(
            edge.id,
            buildFeaturePropsFromLegendItem(picked),
            legendItemDisplayTitle(picked),
          );
        });
        quickBox.append(edgeSel, addLineBtn);
        card.appendChild(quickBox);
      }

      container.appendChild(card);
    }
  };

  const syncPanel = (): void => {
    hideActiveHoverTooltip();
    panelEl.replaceChildren();

    const workflowTip = document.createElement('div');
    workflowTip.className = 'pv-workflow-tip';
    workflowTip.setAttribute('data-testid', 'step2-workflow-tip');
    if (planLayers.planomrade.length === 0) {
      workflowTip.textContent =
        state.grundkartaLayers.length > 0
          ? '1. Rita plangräns — eller hämta linjer/ytor direkt från CAD.'
          : '1. Rita plangräns för att avgränsa planområdet.';
    } else if (planLayers.anvandningsomrade.length === 0) {
      workflowTip.textContent =
        '2. Rita ev. användningsgränser — välj sedan användning (t.ex. B, GATA) nedan och klicka i ytorna.';
    } else if (planLayers.egenskapsomrade.length === 0) {
      workflowTip.textContent =
        '3. Rita egenskapsgränser (t.ex. husliv / prickmark) — välj sedan egenskapsbestämmelser nedan och klicka på ytorna.';
    } else {
      workflowTip.textContent =
        'Välj en bestämmelse nedan och klicka på ytorna den ska gälla på (klicka igen för att ta bort).';
    }
    panelEl.appendChild(workflowTip);

    const tabBar = document.createElement('div');
    tabBar.className = 'pv-panel-tabs';
    tabBar.setAttribute('role', 'tablist');
    tabBar.setAttribute('aria-label', 'Teckenförklaring, objekt och lager');

    const legendTab = document.createElement('button');
    legendTab.type = 'button';
    legendTab.setAttribute('role', 'tab');
    legendTab.setAttribute('aria-selected', String(activePanelTab === 'teckenforklaring'));
    legendTab.setAttribute('data-testid', 'step2-tab-teckenforklaring');
    legendTab.className =
      activePanelTab === 'teckenforklaring' ? 'pv-panel-tab is-active' : 'pv-panel-tab';
    const legCount = getAllLegendItems().length;
    legendTab.append(
      makeIcon(Pencil, 14),
      document.createTextNode(`Teckenförklaring (${legCount})`),
    );
    legendTab.addEventListener('click', () => {
      if (activePanelTab === 'teckenforklaring') return;
      activePanelTab = 'teckenforklaring';
      syncPanel();
      syncControls();
    });

    const rawSelList = controller.getSelectedItems().filter(
      (rawSel) =>
        (rawSel.kind === 'face' && controller.graph.faces.has(rawSel.id)) ||
        (rawSel.kind === 'edge' && controller.graph.edges.has(rawSel.id)) ||
        (rawSel.kind === 'node' && controller.graph.nodes.has(rawSel.id)) ||
        (rawSel.kind === 'point' && controller.graph.points.has(rawSel.id)) ||
        (rawSel.kind === 'illustration_linje' &&
          controller.graph.getIllustrationLines().some((l) => l.id === rawSel.id)) ||
        (rawSel.kind === 'admin' && controller.graph.adminFeatures.has(rawSel.id)),
    );
    const curSelection = rawSelList[rawSelList.length - 1] ?? null;
    let selStackCount = 0;
    if (rawSelList.length > 1) {
      selStackCount = rawSelList.length;
    } else if (curSelection?.kind === 'face') {
      const stacked = getOverlappingFacesForFace(controller.graph, curSelection.id);
      const secExtras = stacked.reduce((acc, sf) => {
        if (sf.layer !== 'anvandningsomrade') return acc;
        const ff = controller.graph.faces.get(sf.id);
        return ff && String(ff.properties['sekundar_anvandning'] ?? '').trim() ? acc + 1 : acc;
      }, 0);
      selStackCount = Math.max(1, stacked.length + secExtras);
    } else if (curSelection?.kind === 'edge') {
      const edge = controller.graph.edges.get(curSelection.id);
      selStackCount =
        edge && edge.roles.includes('egenskapslinje')
          ? Math.max(1, controller.graph.getEdgeLineProvisions(edge.id).length)
          : 1;
    } else if (curSelection) {
      selStackCount = 1;
    }
    const objTab = document.createElement('button');
    objTab.type = 'button';
    objTab.setAttribute('role', 'tab');
    objTab.setAttribute('aria-selected', String(activePanelTab === 'objekt'));
    objTab.setAttribute('data-testid', 'step2-tab-objekt');
    objTab.className = [
      'pv-panel-tab',
      activePanelTab === 'objekt' ? 'is-active' : '',
      selStackCount > 0 ? 'has-selection' : '',
    ]
      .filter(Boolean)
      .join(' ');
    objTab.append(
      makeIcon(SlidersHorizontal, 14),
      document.createTextNode(selStackCount > 0 ? `Objekt (${selStackCount})` : 'Objekt'),
    );
    objTab.addEventListener('click', () => {
      if (activePanelTab === 'objekt') return;
      activePanelTab = 'objekt';
      syncPanel();
      syncControls();
    });

    const gkCount = state.grundkartaLayerStates?.length ?? 0;
    const layerTab = document.createElement('button');
    layerTab.type = 'button';
    layerTab.setAttribute('role', 'tab');
    layerTab.setAttribute('aria-selected', String(activePanelTab === 'lager'));
    layerTab.setAttribute('data-testid', 'step2-tab-lager');
    layerTab.className = activePanelTab === 'lager' ? 'pv-panel-tab is-active' : 'pv-panel-tab';
    layerTab.append(
      makeIcon(Layers, 14),
      document.createTextNode(`Lager (${7 + gkCount})`),
    );
    layerTab.addEventListener('click', () => {
      if (activePanelTab === 'lager') return;
      activePanelTab = 'lager';
      syncPanel();
      syncControls();
    });

    tabBar.append(legendTab, objTab, layerTab);
    panelEl.appendChild(tabBar);

    const tabBody = document.createElement('div');
    tabBody.className = 'pv-panel-tab-body';
    panelEl.appendChild(tabBody);

    if (activePanelTab === 'teckenforklaring') {
      const paletteRoot = document.createElement('div');
      paletteRoot.className = 'pv-rita-legend';
      paletteRoot.setAttribute('data-testid', 'rita-legend-palette');

      // Card 1: Boundaries + Pick from CAD
      const boundaryCard = document.createElement('section');
      boundaryCard.className = 'pv-card';
      const boundaryTitle = document.createElement('h3');
      boundaryTitle.className = 'pv-card-title';
      boundaryTitle.textContent = '1. Gränser (rita eller hämta från CAD)';
      boundaryCard.appendChild(boundaryTitle);

      const boundaryList = document.createElement('div');
      boundaryList.className = 'pv-rita-legend-list';
      const curTool = controller.getTool();
      for (const [bTool, bLbl, bDesc] of [
        ['planomradesgrans', 'Plangräns / Planområde', 'Rita yttre gräns runt hela detaljplanen'],
        ['anvandningsgrans', 'Användningsgräns', 'Rita gräns mellan t.ex. B, C, GATA och PARK'],
        ['egenskapsgrans', 'Egenskapsgräns', 'Rita gräns för prickmark, korsmark, höjd m.m.'],
      ] as const) {
        const bBtn = document.createElement('button');
        bBtn.type = 'button';
        bBtn.className =
          curTool === bTool && !activeLegendId
            ? 'pv-rita-legend-item is-active'
            : 'pv-rita-legend-item';
        bBtn.setAttribute('data-testid', `rita-legend-boundary-${bTool}`);
        setElementTooltip(bBtn, { title: bLbl, desc: bDesc, side: 'left' });
        bBtn.append(renderBoundarySwatchSvg(bTool));
        const txt = document.createElement('span');
        txt.className = 'pv-rita-legend-item-label';
        txt.textContent = bLbl;
        bBtn.appendChild(txt);
        bBtn.addEventListener('click', () => {
          activeLegendId = null;
          callbacks.onSelectLegendItem?.(null);
          controller.setTool(bTool);
          syncActiveLegendBanner();
          syncPanel();
        });
        boundaryList.appendChild(bBtn);
      }

      if (state.extraLayerToggles?.sekundarEgenskapsgrans) {
        const secBtn = document.createElement('button');
        secBtn.type = 'button';
        secBtn.className =
          curTool === 'sekundar_egenskapsgrans' && !activeLegendId
            ? 'pv-rita-legend-item is-active'
            : 'pv-rita-legend-item';
        secBtn.setAttribute('data-testid', 'rita-legend-boundary-sekundar_egenskapsgrans');
        setElementTooltip(secBtn, {
          title: 'Sekundär egenskapsgräns (+)',
          desc: 'Rita sekundär egenskapsgräns enligt BFS 2020:6',
          side: 'left',
        });
        secBtn.append(renderBoundarySwatchSvg('sekundar_egenskapsgrans'));
        const txt = document.createElement('span');
        txt.className = 'pv-rita-legend-item-label';
        txt.textContent = 'Sekundär egenskapsgräns (+)';
        secBtn.appendChild(txt);
        secBtn.addEventListener('click', () => {
          activeLegendId = null;
          callbacks.onSelectLegendItem?.(null);
          controller.setTool('sekundar_egenskapsgrans');
          syncActiveLegendBanner();
          syncPanel();
        });
        boundaryList.appendChild(secBtn);
      }

      if (state.extraLayerToggles?.administrativGrans) {
        const admBtn = document.createElement('button');
        admBtn.type = 'button';
        admBtn.className =
          curTool === 'administrativ_grans' && !activeLegendId
            ? 'pv-rita-legend-item is-active'
            : 'pv-rita-legend-item';
        admBtn.setAttribute('data-testid', 'rita-legend-boundary-administrativ_grans');
        setElementTooltip(admBtn, {
          title: 'Administrativ gräns (— ·· —)',
          desc: 'Rita skärande grov streck-dubbelpunkt för genomförandetid/huvudmannaskap',
          side: 'left',
        });
        admBtn.append(makeExtraBoundarySwatchSvg('administrativ_grans'));
        const txt = document.createElement('span');
        txt.className = 'pv-rita-legend-item-label';
        txt.textContent = 'Administrativ gräns (— ·· —)';
        admBtn.appendChild(txt);
        admBtn.addEventListener('click', () => {
          activeLegendId = null;
          callbacks.onSelectLegendItem?.(null);
          controller.setTool('administrativ_grans');
          syncActiveLegendBanner();
          syncPanel();
        });
        boundaryList.appendChild(admBtn);
      }

      if (state.extraLayerToggles?.illustrationLinjer) {
        const ilBtn = document.createElement('button');
        ilBtn.type = 'button';
        ilBtn.className =
          curTool === 'illustration_linje' && !activeLegendId
            ? 'pv-rita-legend-item is-active'
            : 'pv-rita-legend-item';
        ilBtn.setAttribute('data-testid', 'rita-legend-illustration-linje');
        setElementTooltip(ilBtn, {
          title: 'Illustrationslinje (ej NGP)',
          desc: 'Fri illustrationslinje i icke-juridiskt lager',
          side: 'left',
        });
        ilBtn.append(makeExtraBoundarySwatchSvg('illustration_linje'));
        const txt = document.createElement('span');
        txt.className = 'pv-rita-legend-item-label';
        txt.textContent = 'Illustrationslinje (ej NGP)';
        ilBtn.appendChild(txt);
        ilBtn.addEventListener('click', () => {
          activeLegendId = null;
          callbacks.onSelectLegendItem?.(null);
          controller.setTool('illustration_linje');
          syncActiveLegendBanner();
          syncPanel();
        });
        boundaryList.appendChild(ilBtn);
      }

      if (state.extraLayerToggles?.illustrationText) {
        const itBtn = document.createElement('button');
        itBtn.type = 'button';
        itBtn.className =
          curTool === 'illustration_text' && !activeLegendId
            ? 'pv-rita-legend-item is-active'
            : 'pv-rita-legend-item';
        itBtn.setAttribute('data-testid', 'rita-legend-illustration-text');
        setElementTooltip(itBtn, {
          title: 'Illustrationstext (ej NGP)',
          desc: 'Placera och redigera text på kartan i icke-juridiskt lager',
          side: 'left',
        });
        const icWrap = document.createElement('span');
        icWrap.className = 'pv-legend-icon-swatch';
        icWrap.appendChild(makeIcon(Type, 16));
        const txt = document.createElement('span');
        txt.className = 'pv-rita-legend-item-label';
        txt.textContent = 'Illustrationstext (ej NGP)';
        itBtn.append(icWrap, txt);
        itBtn.addEventListener('click', () => {
          activeLegendId = null;
          callbacks.onSelectLegendItem?.(null);
          controller.setTool('illustration_text');
          syncActiveLegendBanner();
          syncPanel();
        });
        boundaryList.appendChild(itBtn);
      }

      if (state.grundkartaLayers.length > 0) {
        const pickBtn = document.createElement('button');
        pickBtn.type = 'button';
        pickBtn.className =
          curTool === 'pick_cad' && !activeLegendId
            ? 'pv-rita-legend-item is-active'
            : 'pv-rita-legend-item';
        pickBtn.setAttribute('data-testid', 'rita-legend-pick-cad');
        setElementTooltip(pickBtn, {
          title: 'Hämta linje/yta från CAD',
          desc: 'Hämta geometri direkt från grundkarta / CAD-ritning till plankartan',
          side: 'left',
        });
        const icWrap = document.createElement('span');
        icWrap.className = 'pv-legend-icon-swatch';
        icWrap.appendChild(makeIcon(Import, 16));
        const txt = document.createElement('span');
        txt.className = 'pv-rita-legend-item-label';
        txt.textContent = 'Hämta linje/yta från CAD';
        pickBtn.append(icWrap, txt);
        pickBtn.addEventListener('click', () => {
          activeLegendId = null;
          callbacks.onSelectLegendItem?.(null);
          controller.setTool('pick_cad');
          syncActiveLegendBanner();
          syncPanel();
        });
        boundaryList.appendChild(pickBtn);
      }

      boundaryCard.appendChild(boundaryList);

      if (planLayers.planomrade.length === 0 && planLayers.anvandningsomrade.length > 0) {
        const autoPlanBtn = document.createElement('button');
        autoPlanBtn.type = 'button';
        autoPlanBtn.className = 'pv-btn pv-btn-primary pv-btn-sm pv-mt-sm pv-btn-full';
        autoPlanBtn.setAttribute('data-testid', 'create-planomrade-from-uses-btn');
        autoPlanBtn.textContent = 'Skapa plangräns runt ritade ytor';
        autoPlanBtn.addEventListener('click', () => {
          controller.createPlanBoundaryFromUseAreas();
        });
        boundaryCard.appendChild(autoPlanBtn);
      }

      paletteRoot.appendChild(boundaryCard);

      // Card 2: Planens teckenförklaring (välj bestämmelse -> klicka på ytorna)
      const provCard = document.createElement('section');
      provCard.className = 'pv-card';
      const provTitle = document.createElement('h3');
      provTitle.className = 'pv-card-title';
      provTitle.textContent = '2. Välj bestämmelse — klicka sedan på ytorna';
      provCard.appendChild(provTitle);

      const legendItems = getAllLegendItems();
      if (legendItems.length === 0) {
        const hint = document.createElement('p');
        hint.className = 'pv-muted';
        hint.textContent =
          'Ingen bestämmelse i teckenförklaringen ännu. Gå till fliken Teckenförklaring eller lägg till standarduppsättning.';
        provCard.appendChild(hint);
        const quickRow = document.createElement('div');
        quickRow.className = 'pv-btn-row pv-mt-sm';
        if (callbacks.onOpenTeckenforklaring) {
          const openBtn = document.createElement('button');
          openBtn.type = 'button';
          openBtn.className = 'pv-btn pv-btn-primary pv-btn-sm';
          openBtn.setAttribute('data-testid', 'rita-open-legend-btn');
          openBtn.textContent = 'Öppna Teckenförklaring';
          openBtn.addEventListener('click', () => callbacks.onOpenTeckenforklaring?.());
          quickRow.appendChild(openBtn);
        }
        if (callbacks.onAddStarterLegend) {
          const defBtn = document.createElement('button');
          defBtn.type = 'button';
          defBtn.className = 'pv-btn pv-btn-sm';
          defBtn.setAttribute('data-testid', 'rita-add-defaults-btn');
          defBtn.textContent = 'Lägg till vanliga';
          defBtn.addEventListener('click', () => callbacks.onAddStarterLegend?.());
          quickRow.appendChild(defBtn);
        }
        if (callbacks.onOpenUnderlag) {
          const underlagBtn = document.createElement('button');
          underlagBtn.type = 'button';
          underlagBtn.className = 'pv-btn pv-btn-sm';
          underlagBtn.setAttribute('data-testid', 'rita-open-underlag-btn');
          underlagBtn.textContent = '+ Underlag / Grundkarta';
          underlagBtn.addEventListener('click', () => callbacks.onOpenUnderlag?.());
          quickRow.appendChild(underlagBtn);
        }
        provCard.appendChild(quickRow);
      } else {
        const addGroup = (heading: string, items: readonly PlanLegendItem[]): void => {
          if (items.length === 0) return;
          const subH = document.createElement('h4');
          subH.className = 'pv-panel-subheading';
          subH.textContent = heading;
          provCard.appendChild(subH);

          const grpList = document.createElement('div');
          grpList.className = 'pv-rita-legend-list';

          for (const item of items) {
            const rowWrap = document.createElement('div');
            rowWrap.className = 'pv-rita-legend-row';

            const isAdminActive =
              item.targetLayer === 'administrativ_bestammelse' &&
              Array.from(controller.graph.adminFeatures.values()).some(
                (af) =>
                  String(af.properties['katalog_uuid'] ?? '') === item.katalogUuid &&
                  String(af.properties['formulering'] ?? '') === item.formulering,
              );
            const isSelected = activeLegendId === item.id || isAdminActive;
            const used = countLegendItemUsage(item, planLayers);

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = isSelected ? 'pv-rita-legend-item is-active' : 'pv-rita-legend-item';
            btn.setAttribute('data-testid', `rita-legend-item-${item.id}`);
            const itemTitle = legendItemDisplayTitle(item);
            const itemDesc =
              item.targetLayer === 'administrativ_bestammelse'
                ? `${item.formulering} · ${item.kategori}${isAdminActive ? ' · Aktiv för hela planen' : ''}`
                : `${item.formulering} · ${item.kategori}${used > 0 ? ` (${used} st ritade)` : ''}`;
            setElementTooltip(btn, { title: itemTitle, desc: itemDesc, side: 'left' });
            btn.appendChild(
              renderLegendSwatchSvg(item, state.profileId ?? NEUTRAL_PROFILE_ID),
            );

            const txtWrap = document.createElement('span');
            txtWrap.className = 'pv-rita-legend-item-text';
            const topTxt = document.createElement('strong');
            topTxt.textContent = itemTitle;
            const subTxt = document.createElement('span');
            subTxt.className = 'pv-rita-legend-item-sub';
            if (item.targetLayer === 'administrativ_bestammelse') {
              subTxt.textContent = isAdminActive
                ? `${item.formulering} · Aktiv ✓`
                : item.formulering;
            } else {
              subTxt.textContent = used > 0 ? `${item.formulering} (${used} st)` : item.formulering;
            }
            txtWrap.append(topTxt, subTxt);

            btn.appendChild(txtWrap);
            btn.addEventListener('click', () => activateLegendItem(item));

            const focusBtn = document.createElement('button');
            focusBtn.type = 'button';
            focusBtn.className =
              focusedLegendId === item.id
                ? 'pv-legend-focus-btn is-active'
                : 'pv-legend-focus-btn';
            focusBtn.setAttribute('data-testid', `rita-legend-focus-${item.id}`);
            focusBtn.setAttribute(
              'aria-label',
              `${I18N_SV.step2.legendFocusTooltipTitle}: ${itemTitle}`,
            );
            setElementTooltip(focusBtn, {
              title: I18N_SV.step2.legendFocusTooltipTitle,
              desc: I18N_SV.step2.legendFocusTooltipDesc,
              side: 'left',
            });
            focusBtn.appendChild(makeIcon(Focus, 14));
            focusBtn.addEventListener('click', () => {
              const res = controller.selectFeaturesForLegendItem({
                targetLayer: item.targetLayer,
                katalogUuid: item.katalogUuid,
                beteckning: item.beteckning,
                formulering: item.formulering,
                symbolTyp: item.symbolTyp,
                title: itemTitle,
              });
              if (res.matched.length === 0) {
                focusedLegendId = null;
                settingFocusSelection = true;
                controller.setSelectedItems([]);
                settingFocusSelection = false;
                controller.setStatusMessage('info', I18N_SV.step2.legendFocusEmpty);
                syncPanel();
                syncControls();
                scheduleDraw();
                return;
              }
              activeLegendId = null;
              callbacks.onSelectLegendItem?.(null);
              focusedLegendId = item.id;
              settingFocusSelection = true;
              controller.setTool('select');
              controller.setSelectedItems(res.matched);
              settingFocusSelection = false;
              controller.setStatusMessage(
                'info',
                `Objektfokus (${itemTitle}): ${res.matched.length} ${res.matched.length === 1 ? 'objekt markerat' : 'objekt markerade'}.`,
              );
              if (res.bbox) {
                fitBoundsInSafeViewport(res.bbox, 1.25);
              }
              syncActiveLegendBanner();
              syncPanel();
              syncControls();
              scheduleDraw();
            });

            rowWrap.append(btn, focusBtn);

            grpList.appendChild(rowWrap);
          }

          provCard.appendChild(grpList);
        };

        addGroup(
          'Användning av mark och vatten',
          legendItems.filter((i) => i.targetLayer === 'anvandningsomrade'),
        );
        addGroup(
          'Egenskapsbestämmelser',
          legendItems.filter(
            (i) =>
              i.targetLayer === 'egenskapsomrade' ||
              i.targetLayer === 'egenskapslinje' ||
              i.targetLayer === 'egenskapspunkt',
          ),
        );
        addGroup(
          'Administrativa bestämmelser',
          legendItems.filter((i) => i.targetLayer === 'administrativ_bestammelse'),
        );

        if (callbacks.onOpenTeckenforklaring || callbacks.onOpenUnderlag) {
          const editRow = document.createElement('div');
          editRow.className = 'pv-btn-row pv-mt-md';
          if (callbacks.onOpenTeckenforklaring) {
            const editBtn = document.createElement('button');
            editBtn.type = 'button';
            editBtn.className = 'pv-btn pv-btn-sm';
            editBtn.setAttribute('data-testid', 'rita-open-legend-btn');
            editBtn.textContent = '+ Redigera teckenförklaring';
            editBtn.addEventListener('click', () => callbacks.onOpenTeckenforklaring?.());
            editRow.appendChild(editBtn);
          }
          if (callbacks.onOpenUnderlag) {
            const underlagBtn = document.createElement('button');
            underlagBtn.type = 'button';
            underlagBtn.className = 'pv-btn pv-btn-sm';
            underlagBtn.setAttribute('data-testid', 'rita-open-underlag-btn');
            underlagBtn.textContent = '+ Underlag / Grundkarta';
            underlagBtn.addEventListener('click', () => callbacks.onOpenUnderlag?.());
            editRow.appendChild(underlagBtn);
          }
          provCard.appendChild(editRow);
        }
      }

      // 3D-fastighet / Höjdskikt (vertikal_avgransning_min / max)
      const zBox = document.createElement('div');
      zBox.className = 'pv-zlayer-box';
      zBox.setAttribute('data-testid', 'rita-zlayer-box');

      const zHead = document.createElement('h4');
      zHead.className = 'pv-panel-subheading';
      zHead.style.margin = '0';
      zHead.textContent = I18N_SV.step2.zLayerHeading;
      zBox.appendChild(zHead);

      const zPresetsRow = document.createElement('div');
      zPresetsRow.className = 'pv-zlayer-presets';

      const zInputsRow = document.createElement('div');
      zInputsRow.className = 'pv-zlayer-inputs';

      const zMinField = document.createElement('div');
      zMinField.className = 'pv-field';
      const zMinLbl = document.createElement('label');
      zMinLbl.textContent = I18N_SV.step2.zLayerMinLabel;
      const zMinInp = document.createElement('input');
      zMinInp.type = 'text';
      zMinInp.inputMode = 'decimal';
      zMinInp.className = 'pv-num-input';
      zMinInp.placeholder = '—';
      zMinInp.value = zLayerMinText;
      zMinInp.setAttribute('data-testid', 'rita-zlayer-min');
      zMinField.append(zMinLbl, zMinInp);

      const zMaxField = document.createElement('div');
      zMaxField.className = 'pv-field';
      const zMaxLbl = document.createElement('label');
      zMaxLbl.textContent = I18N_SV.step2.zLayerMaxLabel;
      const zMaxInp = document.createElement('input');
      zMaxInp.type = 'text';
      zMaxInp.inputMode = 'decimal';
      zMaxInp.className = 'pv-num-input';
      zMaxInp.placeholder = '—';
      zMaxInp.value = zLayerMaxText;
      zMaxInp.setAttribute('data-testid', 'rita-zlayer-max');
      zMaxField.append(zMaxLbl, zMaxInp);

      zInputsRow.append(zMinField, zMaxField);

      const zErrEl = document.createElement('div');
      zErrEl.className = 'pv-banner pv-banner-err';
      zErrEl.setAttribute('data-testid', 'rita-zlayer-error');
      zErrEl.hidden = !zLayerErrorMsg;
      if (zLayerErrorMsg) zErrEl.textContent = zLayerErrorMsg;

      const presetGroundBtn = document.createElement('button');
      presetGroundBtn.type = 'button';
      presetGroundBtn.className = 'pv-btn pv-btn-sm';
      presetGroundBtn.setAttribute('data-testid', 'rita-zlayer-preset-ground');
      presetGroundBtn.textContent = I18N_SV.step2.zLayerGround;

      const presetUpperBtn = document.createElement('button');
      presetUpperBtn.type = 'button';
      presetUpperBtn.className = 'pv-btn pv-btn-sm';
      presetUpperBtn.setAttribute('data-testid', 'rita-zlayer-preset-upper');
      presetUpperBtn.textContent = I18N_SV.step2.zLayerUpper;

      const presetUnderBtn = document.createElement('button');
      presetUnderBtn.type = 'button';
      presetUnderBtn.className = 'pv-btn pv-btn-sm';
      presetUnderBtn.setAttribute('data-testid', 'rita-zlayer-preset-underground');
      presetUnderBtn.textContent = I18N_SV.step2.zLayerUnderground;

      const refreshZPresetClasses = (): void => {
        const cur = controller.getActiveVerticalBounds();
        const isGround = cur.min === null && cur.max === null;
        const isUpper = cur.min === 10 && cur.max === 30;
        const isUnder = cur.min === -6 && cur.max === 0;
        presetGroundBtn.classList.toggle('is-toggled', isGround);
        presetUpperBtn.classList.toggle('is-toggled', isUpper);
        presetUnderBtn.classList.toggle('is-toggled', isUnder);
      };

      const parseZField = (raw: string): number | null | 'invalid' => {
        const t = raw.trim();
        if (!t) return null;
        try {
          const val = parseDecimal(t);
          return Number.isFinite(val) ? val : 'invalid';
        } catch {
          return 'invalid';
        }
      };

      const commitZInputs = (): void => {
        zLayerMinText = zMinInp.value;
        zLayerMaxText = zMaxInp.value;
        const minVal = parseZField(zLayerMinText);
        const maxVal = parseZField(zLayerMaxText);
        if (minVal === 'invalid' || maxVal === 'invalid') {
          zLayerErrorMsg = 'Ogiltigt höjdvärde (RH 2000).';
          zErrEl.textContent = zLayerErrorMsg;
          zErrEl.hidden = false;
          return;
        }
        if (minVal !== null && maxVal !== null && minVal >= maxVal) {
          zLayerErrorMsg = I18N_SV.step2.zLayerRangeInvalid;
          zErrEl.textContent = zLayerErrorMsg;
          zErrEl.hidden = false;
          return;
        }
        zLayerErrorMsg = null;
        zErrEl.hidden = true;
        controller.setActiveVerticalBounds(minVal, maxVal);
        refreshZPresetClasses();
      };

      const applyZPreset = (min: number | null, max: number | null): void => {
        zLayerMinText = min !== null ? formatera(min, 0) : '';
        zLayerMaxText = max !== null ? formatera(max, 0) : '';
        zMinInp.value = zLayerMinText;
        zMaxInp.value = zLayerMaxText;
        zLayerErrorMsg = null;
        zErrEl.hidden = true;
        controller.setActiveVerticalBounds(min, max);
        refreshZPresetClasses();
      };

      presetGroundBtn.addEventListener('click', () => applyZPreset(null, null));
      presetUpperBtn.addEventListener('click', () => applyZPreset(10, 30));
      presetUnderBtn.addEventListener('click', () => applyZPreset(-6, 0));
      zMinInp.addEventListener('input', commitZInputs);
      zMaxInp.addEventListener('input', commitZInputs);
      zMinInp.addEventListener('change', commitZInputs);
      zMaxInp.addEventListener('change', commitZInputs);

      refreshZPresetClasses();
      zPresetsRow.append(presetGroundBtn, presetUpperBtn, presetUnderBtn);
      zBox.append(zPresetsRow, zInputsRow, zErrEl);
      provCard.appendChild(zBox);

      paletteRoot.appendChild(provCard);
      tabBody.appendChild(paletteRoot);
    } else if (activePanelTab === 'objekt') {
      renderSelectedObjectInspectorCard(tabBody, curSelection);
      const provisionMount = document.createElement('div');
      tabBody.appendChild(provisionMount);
      renderProvisionPanel(
        provisionMount,
        controller,
        localMetadata,
        {
          onGraphMutated: () => {
            planLayers = callbacks.onGraphMutated();
            lastSyncedRev = controller.getGraphRevision();
            scheduleDraw();
          },
          onMetadataChanged: (patch) => {
            if (localMetadata) {
              localMetadata = { ...localMetadata, ...patch };
            }
            callbacks.onMetadataChanged(patch);
          },
        },
        state.collapsedPanelSections,
      );
      if (state.grundkartaLayerStates && state.grundkartaLayerStates.length > 0) {
        const gkPanelCard = document.createElement('section');
        gkPanelCard.className = 'pv-card';
        gkPanelCard.setAttribute('data-testid', 'layer-panel');
        const rerenderGk = (): void => {
          renderGrundkartaLayerPanel(
            gkPanelCard,
            state.grundkartaLayerStates!,
            state.collapsedGkGroups ?? new Set<string>(),
            () => {
              rerenderGk();
              isZooming = false;
              gkCache.invalidate();
              scheduleDraw();
              callbacks.onGrundkartaLayersChanged?.();
            },
            {
              collapsedSections: state.collapsedPanelSections,
              sectionId: 'step2:gk',
            },
          );
        };
        rerenderGk();
        tabBody.appendChild(gkPanelCard);
      }
    } else {
      const planLayersCard = document.createElement('section');
      planLayersCard.className = 'pv-card';
      planLayersCard.setAttribute('data-testid', 'plan-layer-panel');
      const rerenderPlanLayers = (): void => {
        renderPlanLayerPanel(
          planLayersCard,
          planLayerVis,
          computePlanLayerCounts(),
          () => {
            rerenderPlanLayers();
            scheduleDraw();
          },
          {
            collapsedSections: state.collapsedPanelSections,
            sectionId: 'step2:planlayers',
          },
        );
      };
      rerenderPlanLayers();
      tabBody.appendChild(planLayersCard);

      const gkPanelCard = document.createElement('section');
      gkPanelCard.className = 'pv-card';
      gkPanelCard.setAttribute('data-testid', 'layer-panel');
      const gkStates = state.grundkartaLayerStates ?? [];
      const rerenderGk = (): void => {
        renderGrundkartaLayerPanel(
          gkPanelCard,
          gkStates,
          state.collapsedGkGroups ?? new Set<string>(),
          () => {
            rerenderGk();
            isZooming = false;
            gkCache.invalidate();
            scheduleDraw();
            callbacks.onGrundkartaLayersChanged?.();
          },
          {
            collapsedSections: state.collapsedPanelSections,
            sectionId: 'step2:gk',
            onRemoveUnderlay: callbacks.onRemoveCadUnderlay,
            importTargetRole: layerPanelImportRole,
            onImportTargetRoleChanged: (role) => {
              layerPanelImportRole = role;
            },
            onImportLayerToPlan: (layerState, targetRole) => {
              const matchedItem = state.grundkartaLayers.find(
                (item) =>
                  (item.sourceFileName ?? '') === (layerState.sourceFileName ?? '') &&
                  item.tableName === layerState.tableName &&
                  (item.sourceDxfLayer ?? '') === (layerState.sourceDxfLayer ?? ''),
              );
              if (matchedItem) {
                controller.importCadFeatures(matchedItem.features, layerState.label, targetRole);
              } else if (layerState.sourceDxfLayer) {
                controller.importCadLayer(layerState.sourceDxfLayer, targetRole);
              }
            },
          },
        );
      };
      rerenderGk();
      if (callbacks.onAddCadUnderlay || callbacks.onOpenUnderlag) {
        const addUnderlayRow = document.createElement('div');
        addUnderlayRow.className = 'pv-btn-row pv-mt-sm';
        if (callbacks.onAddCadUnderlay) {
          const addUnderlayBtn = document.createElement('button');
          addUnderlayBtn.type = 'button';
          addUnderlayBtn.className = 'pv-btn pv-btn-sm';
          addUnderlayBtn.setAttribute('data-testid', 'step2-add-cad-underlay-btn');
          addUnderlayBtn.textContent = '+ Lägg till CAD-underlag (A/L)';
          addUnderlayBtn.addEventListener('click', () => {
            void callbacks.onAddCadUnderlay?.();
          });
          addUnderlayRow.appendChild(addUnderlayBtn);
        }
        if (callbacks.onOpenUnderlag) {
          const gotoUnderlagBtn = document.createElement('button');
          gotoUnderlagBtn.type = 'button';
          gotoUnderlagBtn.className = 'pv-btn pv-btn-sm';
          gotoUnderlagBtn.setAttribute('data-testid', 'step2-goto-underlag-btn');
          gotoUnderlagBtn.textContent = 'Öppna Underlag →';
          gotoUnderlagBtn.addEventListener('click', () => {
            callbacks.onOpenUnderlag?.();
          });
          addUnderlayRow.appendChild(gotoUnderlagBtn);
        }
        gkPanelCard.appendChild(addUnderlayRow);
      }
      tabBody.appendChild(gkPanelCard);
    }
  };

  const syncControls = (): void => {
    const draft = controller.getDraftState();
    const tool = draft.tool;
    undoBtn.disabled = !controller.canUndo();
    redoBtn.disabled = !controller.canRedo();
    snapBtn.classList.toggle('is-toggled', controller.isSnapEnabled());
    angleBtn.classList.toggle('is-toggled', controller.isOrthoEnabled());
    polarBtn.classList.toggle('is-toggled', controller.isPolarEnabled());
    polarStepSelect.value = String(controller.getPolarStepDeg());
    followBtn.classList.toggle('is-toggled', controller.isFollowEdge());

    for (const [mode, cb] of osnapModeChecks.entries()) {
      cb.checked = controller.isSnapModeEnabled(mode);
    }
    const curStep = controller.getGridStepM();
    for (const [stepVal, btn] of gridStepBtns.entries()) {
      btn.classList.toggle('is-toggled', Math.abs(curStep - stepVal) < 1e-6);
    }
    otrackCheck.checked = controller.isOtrackEnabled();
    syncToolOptionsBar();
    targetSelect.value = draft.targetFillLayer;

    const drafting = draft.draftPoints.length > 0;
    const hasSubState =
      drafting ||
      Boolean(draft.activeLegendMeta) ||
      draft.m2pState.active ||
      draft.selectionOffsetActive ||
      draft.otrackPoints.length > 0 ||
      draft.filletFirstEdgeId !== null ||
      draft.chamferFirstEdgeId !== null ||
      draft.mergeFirstFaceId !== null;
    finishDraftBtn.hidden = !drafting || draft.draftPoints.length < 2;
    cancelDraftBtn.hidden = !hasSubState && tool === 'select';

    const stackedUseAtSel =
      tool === 'select' && !drafting
        ? controller.getOverlappingVerticalUseFacesAtSelection()
        : [];
    if (stackedUseAtSel.length > 1) {
      const selId = controller.getSelection()?.id ?? '';
      const curIdx = stackedUseAtSel.findIndex((s) => s.id === selId);
      cycleLayerBtn.hidden = false;
      cycleLayerBtn.textContent =
        curIdx >= 0
          ? `${I18N_SV.step2.zLayerCycleBtn} (${curIdx + 1}/${stackedUseAtSel.length})`
          : I18N_SV.step2.zLayerCycleBtn;
    } else {
      cycleLayerBtn.hidden = true;
    }

    const canOffsetSel = !drafting && tool === 'select' && controller.hasOffsettableSelection();
    offsetSelectionBtn.hidden = !canOffsetSel;
    offsetSelectionBtn.classList.toggle('is-toggled', canOffsetSel && draft.selectionOffsetActive);

    const showOffsetBar = canOffsetSel && draft.selectionOffsetActive;
    offsetBar.hidden = !showOffsetBar;
    if (showOffsetBar) {
      if (document.activeElement !== offsetDistInp) {
        offsetDistInp.value = formateraHogst(draft.selectionOffsetDistanceM, 2);
      }
      offsetOutwardBtn.classList.toggle('is-toggled', draft.selectionOffsetDirection === 'outward');
      offsetInwardBtn.classList.toggle('is-toggled', draft.selectionOffsetDirection === 'inward');
      offsetClickBtn.classList.toggle('is-toggled', draft.selectionOffsetDirection === 'click');
      offsetRoleSel.value = draft.selectionOffsetTargetRole;
    }

    const selSummary = controller.getSelectionSummary();
    if (!drafting && selSummary.count >= 1) {
      deleteSelectionBtn.hidden = false;
      deleteSelectionBtn.replaceChildren(
        makeIcon(Trash2, 13),
        document.createTextNode(`Ta bort (${selSummary.count} st)`),
      );
      deleteSelectionBtn.title = selSummary.text
        ? `Ta bort ${selSummary.text} (Backspace / Delete)`
        : 'Ta bort markering (Backspace / Delete)';
    } else {
      deleteSelectionBtn.hidden = true;
    }

    if (
      tool === 'magic_fill' &&
      draft.magicFillPreview &&
      !draft.magicFillPreview.ok &&
      draft.magicFillPreview.openGaps.length > 0
    ) {
      const smallGaps = draft.magicFillPreview.openGaps.filter((g) => g.distanceM <= 0.25);
      if (smallGaps.length > 0 && draft.cursorPoint) {
        lastMagicFailPoint = draft.cursorPoint;
        lastMagicFailGaps = smallGaps;
        const maxCm = formatera(Math.max(...smallGaps.map((g) => g.distanceM)) * 100, 1);
        bridgeGapsBtn.hidden = false;
        bridgeGapsBtn.textContent = `Slut glapp (${maxCm} cm) & fyll yta`;
      } else {
        bridgeGapsBtn.hidden = true;
      }
    } else if (tool !== 'magic_fill') {
      lastMagicFailPoint = null;
      lastMagicFailGaps = [];
      bridgeGapsBtn.hidden = true;
    } else if (lastMagicFailGaps.length === 0) {
      bridgeGapsBtn.hidden = true;
    }

    if (draft.statusMessage) {
      statusTextEl.textContent = draft.statusMessage.text;
      statusTextEl.className = draft.statusMessage.kind === 'err' ? 'pv-status-err' : 'pv-status-info';
    } else if (draft.activeLegendMeta) {
      const lm = draft.activeLegendMeta;
      if (lm.targetLayer === 'egenskapspunkt') {
        statusTextEl.textContent = `${lm.title}: Klicka på kartan för att placera punktbestämmelsen.`;
      } else if (lm.targetLayer === 'egenskapslinje') {
        statusTextEl.textContent =
          draft.legendLineMode === 'edge'
            ? `${lm.title}: Klicka på en gränslinje för att sätta eller ta bort bestämmelsen.`
            : `${lm.title}: Klicka brytpunkter för att rita linjen (Enter slutför).`;
      } else if (draft.legendAreaMode === 'stamp') {
        statusTextEl.textContent = `${lm.title}: Klicka på de ytor där bestämmelsen ska gälla (klicka igen för att ta bort).`;
      } else if (draft.legendAreaMode === 'rect') {
        statusTextEl.textContent = `${lm.title}: Klicka 3 punkter för att rita en rektangel.`;
      } else {
        statusTextEl.textContent = `${lm.title}: Klicka hörn för att rita nytt område (klicka startpunkten eller tryck Enter).`;
      }
      statusTextEl.className = 'pv-muted';
    } else {
      const selectedItems = controller.getSelectedItems();
      const sel = controller.getSelection();
      if (tool === 'select' && draft.hoveredSelectGrip) {
        statusTextEl.textContent = 'Dra punkt för att flytta — snäpper mot grundkartan';
        statusTextEl.className = 'pv-status-info';
      } else if (tool === 'select' && selectedItems.length > 1) {
        statusTextEl.textContent = `Markerat: ${selSummary.text || `${selSummary.count} st`} — tryck Backspace/Delete eller klicka Ta bort`;
        statusTextEl.className = 'pv-status-info';
      } else if (tool === 'select' && sel?.kind === 'face') {
        const stack = getOverlappingFacesForFace(controller.graph, sel.id);
        if (stack.length > 0) {
          const ordered = [...stack].sort((a, b) => {
            if (a.layer !== b.layer) {
              return a.layer === 'anvandningsomrade' ? -1 : 1;
            }
            const la = a.beteckning || formatSymbolTypLabelSv(a.symbolTyp) || '';
            const lb = b.beteckning || formatSymbolTypLabelSv(b.symbolTyp) || '';
            return la.localeCompare(lb, 'sv');
          });
          const labels: string[] = [];
          for (const s of ordered) {
            if (s.layer === 'anvandningsomrade') {
              const ff = controller.graph.faces.get(s.id);
              const prim = ff ? String(ff.properties['primar_beteckning'] ?? '').trim() : '';
              const sec = ff ? String(ff.properties['sekundar_anvandning'] ?? '').trim() : '';
              if (prim && sec) {
                labels.push(`${prim} + ${sec}`);
                continue;
              }
            }
            labels.push(
              s.beteckning ||
                formatSymbolTypLabelSv(s.symbolTyp) ||
                (s.layer === 'anvandningsomrade' ? 'Användning' : 'Egenskap'),
            );
          }
          const provCount = ordered.reduce((acc, s) => {
            if (s.layer !== 'anvandningsomrade') return acc + 1;
            const ff = controller.graph.faces.get(s.id);
            return acc + (ff && String(ff.properties['sekundar_anvandning'] ?? '').trim() ? 2 : 1);
          }, 0);
          const countLbl =
            provCount === 1 ? '1 bestämmelse' : `${provCount} bestämmelser`;
          statusTextEl.textContent =
            activePanelTab === 'teckenforklaring'
              ? `Vald plats: ${labels.join(', ')} (${countLbl}) — öppna fliken Objekt för att redigera`
              : `Vald plats: ${labels.join(', ')} (${countLbl}) — redigera i Objekt`;
          statusTextEl.className = 'pv-status-info';
        } else {
          statusTextEl.textContent = CAD_TOOL_HINTS_SV[tool];
          statusTextEl.className = 'pv-muted';
        }
      } else if (tool === 'select' && selSummary.count === 1 && selSummary.text) {
        statusTextEl.textContent = `Markerat: ${selSummary.text} — tryck Backspace/Delete eller klicka Ta bort`;
        statusTextEl.className = 'pv-status-info';
      } else {
        statusTextEl.textContent = CAD_TOOL_HINTS_SV[tool];
        statusTextEl.className = 'pv-muted';
      }
    }

    statusTextEl.title = statusTextEl.textContent ?? '';
    viewportEl.dataset.tool = tool;
    syncActiveLegendBanner();
    numBar.syncFromController();
  };

  const fitBoundsInSafeViewport = (
    bounds: readonly [number, number, number, number],
    padFactor = 1.0,
  ): void => {
    const vpRect = viewportEl.getBoundingClientRect();
    const cssW = Math.max(320, vpRect.width || 1440);
    const cssH = Math.max(240, vpRect.height || 900);

    const railRect = railEl.getBoundingClientRect();
    const padLeft =
      railRect.width > 0 && railRect.height > 0
        ? Math.max(16, railRect.right - vpRect.left + 12)
        : 16;

    const panelRect = panelEl.getBoundingClientRect();
    const padRight =
      panelRect.width > 0 && panelRect.height > 0
        ? Math.max(16, vpRect.right - panelRect.left + 12)
        : 16;

    const tbRect = toolbar.getBoundingClientRect();
    const padTop =
      tbRect.height > 0 ? Math.max(72, tbRect.bottom - vpRect.top + 12) : 132;

    const stackRect = bottomStack.getBoundingClientRect();
    const sbEl = document.querySelector<HTMLElement>('.pv-statusbar');
    const sbRect = sbEl?.getBoundingClientRect();
    let measuredBottom = 56;
    if (stackRect.height > 0) {
      measuredBottom = Math.max(measuredBottom, vpRect.bottom - stackRect.top + 14);
    }
    if (sbRect && sbRect.height > 0) {
      measuredBottom = Math.max(measuredBottom, vpRect.bottom - sbRect.top + 12);
    }
    const padBottom = Math.max(210, measuredBottom);

    const safeW = Math.max(200, cssW - padLeft - padRight);
    const safeH = Math.max(180, cssH - padTop - padBottom);
    const spanE = Math.max(10, (bounds[2] - bounds[0]) * padFactor);
    const spanN = Math.max(10, (bounds[3] - bounds[1]) * padFactor);

    isZooming = false;
    gkCache.invalidate();
    localScale = chooseMapFitScale(
      spanE,
      spanN,
      safeW / CSS_PX_PER_MM,
      safeH / CSS_PX_PER_MM,
    );

    const bCenterE = 0.5 * (bounds[0] + bounds[2]);
    const bCenterN = 0.5 * (bounds[1] + bounds[3]);
    const safeCenterXPx = padLeft + safeW * 0.5;
    const safeCenterYPx = padTop + safeH * 0.5;
    const offsetXMm = (safeCenterXPx - cssW * 0.5) / CSS_PX_PER_MM;
    const offsetYMm = (safeCenterYPx - cssH * 0.5) / CSS_PX_PER_MM;
    const mmPerM = 1000.0 / localScale;
    localCenterE = bCenterE - offsetXMm / mmPerM;
    localCenterN = bCenterN + offsetYMm / mmPerM;

    syncScaleSelect(scaleSelect, localScale);
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
  };

  syncPanel();
  syncControls();

  const unsubController = controller.subscribe(() => {
    const rev = controller.getGraphRevision();
    const selSig = selectionSignature(controller.getSelectedItems());
    const revChanged = rev !== lastSyncedRev;
    const selChanged = selSig !== lastSelectionSig;
    if (revChanged) {
      lastSyncedRev = rev;
      planLayers = callbacks.onGraphMutated();
    }
    const curSel = controller.getSelection();
    if (
      revChanged &&
      !activeLegendId &&
      activePanelTab === 'teckenforklaring' &&
      curSel?.kind === 'face'
    ) {
      const face = controller.graph.faces.get(curSel.id);
      if (
        face &&
        (face.layer === 'anvandningsomrade' || face.layer === 'egenskapsomrade') &&
        !face.properties['katalog_uuid'] &&
        !face.properties['beteckning'] &&
        !face.properties['primar_beteckning']
      ) {
        activePanelTab = 'objekt';
      }
    }
    if (selChanged || revChanged) {
      if (selChanged && !settingFocusSelection) {
        focusedLegendId = null;
      }
      lastSelectionSig = selSig;
      syncPanel();
    }
    const metaId = controller.getActiveLegendMeta()?.id ?? null;
    if (controller.getDraftState().tool !== lastRenderedTool) {
      lastRenderedTool = controller.getDraftState().tool;
      if (lastRenderedTool !== 'illustration_text') {
        closeInlineTextInput();
      }
      if (metaId !== activeLegendId) {
        activeLegendId = metaId;
        callbacks.onSelectLegendItem?.(metaId);
      }
      rebuildRail();
      syncPanel();
    } else if (metaId !== activeLegendId) {
      activeLegendId = metaId;
      callbacks.onSelectLegendItem?.(metaId);
      syncPanel();
    }
    syncControls();
    scheduleDraw();
  });
  let lastRenderedTool = controller.getTool();

  // Scale & zoom controls
  scaleSelect.addEventListener('change', () => {
    isZooming = false;
    gkCache.invalidate();
    localScale = Number(scaleSelect.value) || 500;
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
    scheduleDraw();
  });

  zoomInBtn.addEventListener('click', () => {
    isZooming = false;
    gkCache.invalidate();
    localScale = Math.max(20, localScale / 1.25);
    syncScaleSelect(scaleSelect, localScale);
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
    scheduleDraw();
  });

  zoomOutBtn.addEventListener('click', () => {
    isZooming = false;
    gkCache.invalidate();
    localScale = Math.min(20000, localScale * 1.25);
    syncScaleSelect(scaleSelect, localScale);
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
    scheduleDraw();
  });

  fitBtn.addEventListener('click', () => {
    const latest = callbacks.getLatestLayers();
    let bounds = computePlanBounds(latest);
    if (!bounds) {
      const gkLayers = getEffectiveGkLayers();
      if (gkLayers.length > 0) {
        bounds = computeRobustGrundkartaBounds(gkLayers)?.bounds ?? null;
      }
    }
    if (bounds) {
      fitBoundsInSafeViewport(bounds);
      scheduleDraw();
    }
  });

  const hitTestPlacedLabel = (clientX: number, clientY: number): PlacedPlanLabel | null => {
    if (!planLayerVis.plan_labels || lastPlacedLabels.length === 0) return null;
    const rect = canvas.getBoundingClientRect();
    const xMm = (clientX - rect.left) / CSS_PX_PER_MM;
    const yMm = (clientY - rect.top) / CSS_PX_PER_MM;
    const padMm = 1.8;
    for (let i = lastPlacedLabels.length - 1; i >= 0; i--) {
      const lbl = lastPlacedLabels[i];
      if (
        xMm >= lbl.box.minX - padMm &&
        xMm <= lbl.box.maxX + padMm &&
        yMm >= lbl.box.minY - padMm &&
        yMm <= lbl.box.maxY + padMm
      ) {
        return lbl;
      }
    }
    return null;
  };

  // Pointer interactions on CAD canvas
  canvas.addEventListener('pointerdown', (ev) => {
    if (closeToolWheel) {
      closeToolWheel();
      closeToolWheel = null;
    }

    const pt = clientToWorld(ev.clientX, ev.clientY);
    const pType =
      ev.pointerType === 'touch' || ev.pointerType === 'pen' ? ev.pointerType : 'mouse';
    const mods = {
      ctrl: ev.ctrlKey || ev.metaKey,
      shift: ev.shiftKey,
      alt: ev.altKey,
      pointerType: pType,
    } as const;

    // Middle mouse OR Space+left click pans
    if (ev.button === 1 || (ev.button === 0 && spacePanning)) {
      ev.preventDefault();
      panState = {
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        startCenterE: localCenterE,
        startCenterN: localCenterN,
        moved: true,
        pendingSelectIfClick: false,
        downWorld: pt,
        downMods: mods,
      };
      viewportEl.classList.add('is-panning');
      canvas.setPointerCapture(ev.pointerId);
      return;
    }

    // Right mouse drag (>= 4 px) pans; quick right click (< 4 px) opens tool wheel via contextmenu
    if (ev.button === 2) {
      rightPanState = {
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        startCenterE: localCenterE,
        startCenterN: localCenterN,
        moved: false,
      };
      try {
        canvas.setPointerCapture(ev.pointerId);
      } catch {
        // Ignore synthetic pointer events without capture support
      }
      return;
    }

    if (ev.button !== 0) return;

    const curTool = controller.getTool();
    const curDraft = controller.getDraftState();
    if (
      curTool === 'select' &&
      curDraft.selectionOffsetActive &&
      curDraft.selectionOffsetDirection === 'click' &&
      !ev.altKey &&
      !ev.ctrlKey &&
      !ev.metaKey
    ) {
      controller.pointerDown(pt, meterPerPx(), mods);
      syncPanel();
      syncControls();
      scheduleDraw();
      return;
    }
    if (curTool === 'illustration_text') {
      openInlineTextInput(ev.clientX, ev.clientY, pt);
      return;
    }

    if ((curTool === 'select' || curTool === 'move_label') && !ev.altKey) {
      const hitLbl = hitTestPlacedLabel(ev.clientX, ev.clientY);
      if (hitLbl) {
        activeLabelDrag = {
          key: hitLbl.key,
          pointerId: ev.pointerId,
          startX: ev.clientX,
          startY: ev.clientY,
          offsetE: hitLbl.worldE - pt[0],
          offsetN: hitLbl.worldN - pt[1],
          moved: false,
          downWorld: pt,
          downMods: mods,
        };
        hoveredLabelKey = hitLbl.key;
        canvas.setPointerCapture(ev.pointerId);
        scheduleDraw();
        return;
      }
      if (curTool === 'select' && !ev.shiftKey) {
        const hitIllId = controller.hitTestIllustrationText(pt, meterPerPx() * 8);
        if (hitIllId) {
          const illPt = controller.graph.points.get(hitIllId);
          if (illPt) {
            activeIllTextDrag = {
              pointId: hitIllId,
              pointerId: ev.pointerId,
              startX: ev.clientX,
              startY: ev.clientY,
              origX: illPt.x,
              origY: illPt.y,
              offsetE: illPt.x - pt[0],
              offsetN: illPt.y - pt[1],
              moved: false,
              downWorld: pt,
              downMods: mods,
            };
            canvas.setPointerCapture(ev.pointerId);
            scheduleDraw();
            return;
          }
        }
      }
      if (curTool === 'move_label') {
        return;
      }
    }

    // Direct vertex/grip drag in Markera (Q) when pointerDown hits a selected grip
    if (
      curTool === 'select' &&
      !ev.altKey &&
      !ev.shiftKey &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      !curDraft.selectionOffsetActive
    ) {
      const gripHit = controller.hitTestSelectedGripAt(pt, meterPerPx(), mods);
      if (gripHit) {
        controller.pointerDown(pt, meterPerPx(), mods);
        try {
          canvas.setPointerCapture(ev.pointerId);
        } catch {
          // Ignore synthetic pointer events without capture support
        }
        return;
      }
    }

    // In 'select' tool, regular left-drag (>= 4 px) draws AutoCAD window/crossing selection box
    if (curTool === 'select' && !ev.altKey) {
      boxDragState = {
        mode: 'select',
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        currentX: ev.clientX,
        currentY: ev.clientY,
        startWorld: pt,
        currentWorld: pt,
        moved: false,
        mods,
      };
      canvas.setPointerCapture(ev.pointerId);
      return;
    }

    // In 'delete' tool, left-drag (>= 4 px) draws red dashed crossing sweep box
    if (curTool === 'delete') {
      boxDragState = {
        mode: 'delete',
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        currentX: ev.clientX,
        currentY: ev.clientY,
        startWorld: pt,
        currentWorld: pt,
        moved: false,
        mods,
      };
      canvas.setPointerCapture(ev.pointerId);
      return;
    }

    if (controller.getTool() === 'select' && ev.altKey) {
      controller.pointerDown(pt, meterPerPx(), mods);
      canvas.setPointerCapture(ev.pointerId);
      return;
    }

    if (controller.getTool() === 'magic_fill') {
      const previewBefore = controller.getDraftState().magicFillPreview;
      if (previewBefore && !previewBefore.ok && previewBefore.openGaps.length > 0) {
        lastMagicFailPoint = pt;
        lastMagicFailGaps = previewBefore.openGaps.filter((g) => g.distanceM <= 0.25);
      } else {
        lastMagicFailPoint = null;
        lastMagicFailGaps = [];
      }
    }

    controller.pointerDown(pt, meterPerPx(), mods);
    if (controller.getDraftState().activeVertexDrag) {
      canvas.setPointerCapture(ev.pointerId);
    }
  });

  let otrackHoverTimer: number | null = null;
  let lastHoverSnapKey = '';
  const clearOtrackHoverTimer = (): void => {
    if (otrackHoverTimer !== null) {
      window.clearTimeout(otrackHoverTimer);
      otrackHoverTimer = null;
    }
  };

  canvas.addEventListener('pointermove', (ev) => {
    const pt = clientToWorld(ev.clientX, ev.clientY);
    callbacks.onCursorMoved(pt[1], pt[0]);

    if (activeLabelDrag && activeLabelDrag.pointerId === ev.pointerId) {
      const distPx = Math.hypot(
        ev.clientX - activeLabelDrag.startX,
        ev.clientY - activeLabelDrag.startY,
      );
      if (!activeLabelDrag.moved && distPx > (controller.getTool() === 'move_label' ? 2 : 4)) {
        activeLabelDrag.moved = true;
      }
      if (activeLabelDrag.moved) {
        localLabelPositions = {
          ...localLabelPositions,
          [activeLabelDrag.key]: [
            pt[0] + activeLabelDrag.offsetE,
            pt[1] + activeLabelDrag.offsetN,
          ],
        };
        canvas.style.cursor = 'grabbing';
        scheduleDraw();
      }
      return;
    }

    if (rightPanState && rightPanState.pointerId === ev.pointerId) {
      const dxPx = ev.clientX - rightPanState.startX;
      const dyPx = ev.clientY - rightPanState.startY;
      if (!rightPanState.moved && Math.hypot(dxPx, dyPx) >= 4) {
        rightPanState.moved = true;
        viewportEl.classList.add('is-panning');
      }
      if (rightPanState.moved) {
        const dxMm = dxPx / CSS_PX_PER_MM;
        const dyMm = dyPx / CSS_PX_PER_MM;
        const mPerMm = localScale / 1000.0;
        localCenterE = rightPanState.startCenterE - dxMm * mPerMm;
        localCenterN = rightPanState.startCenterN + dyMm * mPerMm;
        scheduleDraw();
        return;
      }
    }

    if (activeIllTextDrag && activeIllTextDrag.pointerId === ev.pointerId) {
      const distPx = Math.hypot(
        ev.clientX - activeIllTextDrag.startX,
        ev.clientY - activeIllTextDrag.startY,
      );
      if (!activeIllTextDrag.moved && distPx >= 4) {
        activeIllTextDrag.moved = true;
      }
      if (activeIllTextDrag.moved) {
        controller.graph.movePointFeature(
          activeIllTextDrag.pointId,
          pt[0] + activeIllTextDrag.offsetE,
          pt[1] + activeIllTextDrag.offsetN,
        );
        canvas.style.cursor = 'grabbing';
        scheduleDraw();
      }
      return;
    }

    if (boxDragState && boxDragState.pointerId === ev.pointerId) {
      const distPx = Math.hypot(
        ev.clientX - boxDragState.startX,
        ev.clientY - boxDragState.startY,
      );
      if (!boxDragState.moved && distPx >= 4) {
        boxDragState.moved = true;
      }
      boxDragState.currentX = ev.clientX;
      boxDragState.currentY = ev.clientY;
      boxDragState.currentWorld = pt;
      if (boxDragState.moved) {
        scheduleDraw();
        return;
      }
    }

    if (panState && panState.pointerId === ev.pointerId) {
      const dxPx = ev.clientX - panState.startX;
      const dyPx = ev.clientY - panState.startY;
      if (!panState.moved && Math.hypot(dxPx, dyPx) > 4) {
        panState.moved = true;
        viewportEl.classList.add('is-panning');
      }
      if (panState.moved) {
        const dxMm = dxPx / CSS_PX_PER_MM;
        const dyMm = dyPx / CSS_PX_PER_MM;
        const mPerMm = localScale / 1000.0;
        localCenterE = panState.startCenterE - dxMm * mPerMm;
        localCenterN = panState.startCenterN + dyMm * mPerMm;
        scheduleDraw();
        return;
      }
    }

    if (controller.getTool() === 'select' || controller.getTool() === 'move_label') {
      const hoverHit = hitTestPlacedLabel(ev.clientX, ev.clientY);
      const nextKey = hoverHit?.key ?? null;
      if (nextKey !== hoveredLabelKey) {
        hoveredLabelKey = nextKey;
        canvas.style.cursor = nextKey ? 'move' : '';
        scheduleDraw();
      }
    } else if (hoveredLabelKey) {
      hoveredLabelKey = null;
      canvas.style.cursor = '';
    }

    const pType =
      ev.pointerType === 'touch' || ev.pointerType === 'pen' ? ev.pointerType : 'mouse';
    controller.pointerMove(pt, meterPerPx(), {
      ctrl: ev.ctrlKey || ev.metaKey,
      shift: ev.shiftKey,
      alt: ev.altKey,
      pointerType: pType,
    });

    const postMoveDraft = controller.getDraftState();
    if (controller.getTool() === 'select') {
      if (postMoveDraft.activeVertexDrag) {
        canvas.style.cursor = 'grabbing';
      } else if (postMoveDraft.hoveredSelectGrip) {
        canvas.style.cursor = 'grab';
      } else if (hoveredLabelKey) {
        canvas.style.cursor = 'move';
      } else {
        canvas.style.cursor = '';
      }
    }

    // AutoCAD / Illustrator Smart Guides hover-to-acquire OTRACK point (450 ms dwell on exact OSNAP)
    const snap = controller.getDraftState().snapHit;
    if (
      controller.isOtrackEnabled() &&
      controller.getTool() !== 'select' &&
      snap &&
      (snap.mode === 'vertex' ||
        snap.mode === 'endpoint' ||
        snap.mode === 'midpoint' ||
        snap.mode === 'intersection' ||
        snap.mode === 'center' ||
        snap.mode === 'quadrant')
    ) {
      const key = `${snap.at[0].toFixed(4)}:${snap.at[1].toFixed(4)}`;
      if (key !== lastHoverSnapKey) {
        lastHoverSnapKey = key;
        clearOtrackHoverTimer();
        const snappedAt: Coord2D = [snap.at[0], snap.at[1]];
        const tang =
          snap.target.from && snap.target.to
            ? Math.atan2(
                snap.target.to[1] - snap.target.from[1],
                snap.target.to[0] - snap.target.from[0],
              )
            : undefined;
        otrackHoverTimer = window.setTimeout(() => {
          otrackHoverTimer = null;
          if (!destroyed && controller.isOtrackEnabled()) {
            const already = controller
              .getOtrackPoints()
              .some((tp) => Math.hypot(tp.pt[0] - snappedAt[0], tp.pt[1] - snappedAt[1]) <= 0.01);
            if (!already) {
              controller.acquireOtrackPoint(snappedAt, tang);
            }
          }
        }, 450);
      }
    } else {
      lastHoverSnapKey = '';
      clearOtrackHoverTimer();
    }
  });

  const endPointer = (ev: PointerEvent, isCancel: boolean): void => {
    if (activeLabelDrag && activeLabelDrag.pointerId === ev.pointerId) {
      const drag = activeLabelDrag;
      activeLabelDrag = null;
      canvas.style.cursor = hoveredLabelKey ? 'move' : '';
      if (canvas.hasPointerCapture(ev.pointerId)) {
        canvas.releasePointerCapture(ev.pointerId);
      }
      if (drag.moved && !isCancel) {
        callbacks.onLabelPositionsChanged?.({ ...localLabelPositions });
        if (controller.getTool() === 'move_label') {
          lastToolOptionsKey = '';
          syncToolOptionsBar();
        }
        scheduleDraw();
      } else if (!isCancel && controller.getTool() === 'select') {
        controller.pointerDown(drag.downWorld, meterPerPx(), drag.downMods);
        controller.pointerUp(drag.downWorld, meterPerPx(), drag.downMods);
        syncPanel();
      }
      return;
    }

    if (rightPanState && rightPanState.pointerId === ev.pointerId) {
      const rp = rightPanState;
      rightPanState = null;
      viewportEl.classList.remove('is-panning');
      if (canvas.hasPointerCapture(ev.pointerId)) {
        canvas.releasePointerCapture(ev.pointerId);
      }
      if (rp.moved) {
        suppressNextContextMenuUntil = performance.now() + 350;
        callbacks.onViewChanged(localCenterE, localCenterN, localScale);
      }
      return;
    }

    if (activeIllTextDrag && activeIllTextDrag.pointerId === ev.pointerId) {
      const drag = activeIllTextDrag;
      activeIllTextDrag = null;
      canvas.style.cursor = '';
      if (canvas.hasPointerCapture(ev.pointerId)) {
        canvas.releasePointerCapture(ev.pointerId);
      }
      if (drag.moved && !isCancel) {
        const curPt = controller.graph.points.get(drag.pointId);
        if (curPt) {
          const finalX = curPt.x;
          const finalY = curPt.y;
          controller.graph.movePointFeature(drag.pointId, drag.origX, drag.origY);
          controller.movePointInHistory(drag.pointId, finalX, finalY, 'Flytta illustrationstext');
        }
        scheduleDraw();
      } else if (drag.moved && isCancel) {
        controller.graph.movePointFeature(drag.pointId, drag.origX, drag.origY);
        scheduleDraw();
      } else if (!isCancel) {
        controller.pointerDown(drag.downWorld, meterPerPx(), drag.downMods);
        controller.pointerUp(drag.downWorld, meterPerPx(), drag.downMods);
        syncPanel();
      }
      return;
    }

    if (boxDragState && boxDragState.pointerId === ev.pointerId) {
      const bd = boxDragState;
      boxDragState = null;
      if (canvas.hasPointerCapture(ev.pointerId)) {
        canvas.releasePointerCapture(ev.pointerId);
      }
      if (bd.moved && !isCancel) {
        if (bd.mode === 'delete') {
          controller.deleteInBox(bd.startWorld, bd.currentWorld);
        } else {
          const selectMode = bd.currentX >= bd.startX ? 'window' : 'crossing';
          controller.selectInBox(bd.startWorld, bd.currentWorld, selectMode, bd.mods.shift);
        }
        syncPanel();
        syncControls();
        scheduleDraw();
      } else if (!isCancel) {
        controller.pointerDown(bd.startWorld, meterPerPx(), bd.mods);
        controller.pointerUp(bd.startWorld, meterPerPx(), bd.mods);
        syncPanel();
        scheduleDraw();
      }
      return;
    }

    if (panState && panState.pointerId === ev.pointerId) {
      const ps = panState;
      panState = null;
      viewportEl.classList.remove('is-panning');
      if (canvas.hasPointerCapture(ev.pointerId)) {
        canvas.releasePointerCapture(ev.pointerId);
      }
      if (ps.moved) {
        callbacks.onViewChanged(localCenterE, localCenterN, localScale);
        return;
      }
      if (!isCancel && ps.pendingSelectIfClick) {
        controller.pointerDown(ps.downWorld, meterPerPx(), ps.downMods);
        controller.pointerUp(ps.downWorld, meterPerPx(), ps.downMods);
        syncPanel();
      }
      return;
    }

    if (ev.button === 0 || isCancel) {
      if (isCancel && controller.getDraftState().activeVertexDrag) {
        controller.cancel();
      } else {
        const pt = clientToWorld(ev.clientX, ev.clientY);
        const pType =
          ev.pointerType === 'touch' || ev.pointerType === 'pen' ? ev.pointerType : 'mouse';
        controller.pointerUp(pt, meterPerPx(), {
          ctrl: ev.ctrlKey || ev.metaKey,
          shift: ev.shiftKey,
          alt: ev.altKey,
          pointerType: pType,
        });
      }
      if (canvas.hasPointerCapture(ev.pointerId)) {
        canvas.releasePointerCapture(ev.pointerId);
      }
    }
  };

  canvas.addEventListener('pointerup', (ev) => endPointer(ev, false));
  canvas.addEventListener('pointercancel', (ev) => endPointer(ev, true));
  canvas.addEventListener('pointerleave', () => {
    clearOtrackHoverTimer();
    if (hoveredLabelKey) {
      hoveredLabelKey = null;
      canvas.style.cursor = '';
      scheduleDraw();
    } else if (canvas.style.cursor === 'grab' || canvas.style.cursor === 'grabbing') {
      canvas.style.cursor = '';
    }
    if (!panState && !activeLabelDrag && !controller.getDraftState().activeVertexDrag) {
      controller.clearHoverPreview();
    }
  });

  canvas.addEventListener('dblclick', (ev) => {
    if (controller.getTool() === 'select' || controller.getTool() === 'move_label') {
      const hitLbl = hitTestPlacedLabel(ev.clientX, ev.clientY);
      if (hitLbl && hitLbl.isCustom) {
        ev.preventDefault();
        const next = { ...localLabelPositions };
        delete next[hitLbl.key];
        localLabelPositions = next;
        callbacks.onLabelPositionsChanged?.(next);
        lastToolOptionsKey = '';
        syncToolOptionsBar();
        scheduleDraw();
        return;
      }
    }
    if (controller.getDraftState().draftPoints.length >= 2) {
      ev.preventDefault();
      controller.confirmDraft();
    }
  });

  canvas.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    if (rightPanState?.moved || performance.now() < suppressNextContextMenuUntil) {
      suppressNextContextMenuUntil = 0;
      return;
    }
    if (closeToolWheel) {
      closeToolWheel();
      closeToolWheel = null;
    }
    closeToolWheel = openToolWheel({
      viewportEl,
      clientX: ev.clientX,
      clientY: ev.clientY,
      activeTool: controller.getTool(),
      canUndo: controller.canUndo(),
      canRedo: controller.canRedo(),
      snapEnabled: controller.isSnapEnabled(),
      orthoEnabled: controller.isOrthoEnabled(),
      polarEnabled: controller.isPolarEnabled(),
      drafting: controller.getDraftState().draftPoints.length > 0,
      onSelectTool: (tool) => controller.setTool(tool),
      onUndo: () => controller.undo(),
      onRedo: () => controller.redo(),
      onToggleSnap: () => controller.setSnapEnabled(!controller.isSnapEnabled()),
      onToggleOrtho: () => controller.setOrthoEnabled(!controller.isOrthoEnabled()),
      onTogglePolar: () => controller.setPolarEnabled(!controller.isPolarEnabled()),
      onStartM2p: () => controller.startM2p(),
      onFinishDraft: () => controller.confirmDraft(),
    });
  });

  canvas.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      const action = classifyWheelNav(ev);
      if (action.kind === 'pan') {
        const mPerMm = localScale / 1000.0;
        localCenterE += (action.deltaXPx / CSS_PX_PER_MM) * mPerMm;
        localCenterN -= (action.deltaYPx / CSS_PX_PER_MM) * mPerMm;
        callbacks.onViewChanged(localCenterE, localCenterN, localScale);
        scheduleDraw();
        return;
      }

      const rect = canvas.getBoundingClientRect();
      const xMm = (ev.clientX - rect.left) / CSS_PX_PER_MM;
      const yMm = (ev.clientY - rect.top) / CSS_PX_PER_MM;
      const vpBefore = currentViewport();
      const [cursorE, cursorN] = paperMmToWorld(xMm, yMm, vpBefore);

      localScale = Math.max(20, Math.min(20000, localScale * action.scaleFactor));

      const [, , wMm, hMm] = vpBefore.boxMm;
      const mmPerM = 1000.0 / localScale;
      localCenterE = cursorE - (xMm - wMm * 0.5) / mmPerM;
      localCenterN = cursorN + (yMm - hMm * 0.5) / mmPerM;

      isZooming = true;
      if (zoomDebounceTimer !== null) {
        window.clearTimeout(zoomDebounceTimer);
      }
      zoomDebounceTimer = window.setTimeout(() => {
        zoomDebounceTimer = null;
        isZooming = false;
        gkCache.invalidate();
        scheduleDraw();
      }, 140);

      syncScaleSelect(scaleSelect, localScale);
      callbacks.onViewChanged(localCenterE, localCenterN, localScale);
      scheduleDraw();
    },
    { passive: false },
  );

  const onSpaceDown = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') {
      hideActiveHoverTooltip();
      closeOsnapPopover();
      closeInlineTextInput();
      if (closeToolWheel) {
        closeToolWheel();
        closeToolWheel = null;
      }
      if (boxDragState || activeLabelDrag || activeIllTextDrag) {
        if (activeIllTextDrag) {
          controller.graph.movePointFeature(
            activeIllTextDrag.pointId,
            activeIllTextDrag.origX,
            activeIllTextDrag.origY,
          );
        }
        boxDragState = null;
        activeLabelDrag = null;
        activeIllTextDrag = null;
        canvas.style.cursor = '';
        scheduleDraw();
      }
      return;
    }
    if (ev.code === 'Space') {
      const tgt = ev.target as HTMLElement | null;
      if (tgt && tgt.closest('input, textarea, select, [contenteditable="true"]')) return;
      ev.preventDefault();
      spacePanning = true;
      viewportEl.classList.add('is-pan-ready');
    } else if (ev.key === 'Tab') {
      const tgt = ev.target as HTMLElement | null;
      if (!tgt || !tgt.closest('input, textarea, select')) {
        if (controller.getDraftState().draftPoints.length > 0) {
          ev.preventDefault();
          if (numericBarCollapsed) setNumericBarCollapsed(false);
          numBar.focusCommand();
        }
      }
    }
  };
  const onSpaceUp = (ev: KeyboardEvent): void => {
    if (ev.code === 'Space') {
      spacePanning = false;
      viewportEl.classList.remove('is-pan-ready');
    }
  };
  window.addEventListener('keydown', onSpaceDown);
  window.addEventListener('keyup', onSpaceUp);

  const detachShortcuts = attachCadShortcuts(controller, {
    isBlocked: () => {
      if (state.isModalOpen?.()) return true;
      const active = document.activeElement as HTMLElement | null;
      if (active && offsetBar.contains(active) && active.closest('input, textarea, select')) {
        return true;
      }
      return false;
    },
    onAfterCommand: () => {
      syncControls();
      scheduleDraw();
    },
  });

  const resizeObserver = new ResizeObserver(() => {
    scheduleDraw();
  });
  resizeObserver.observe(viewportEl);
  scheduleDraw();

  return () => {
    destroyed = true;
    hideActiveHoverTooltip();
    clearOtrackHoverTimer();
    railEl.classList.remove('pv-tool-rail-cad');
    if (rafId !== 0) window.cancelAnimationFrame(rafId);
    if (zoomDebounceTimer !== null) {
      window.clearTimeout(zoomDebounceTimer);
      zoomDebounceTimer = null;
    }
    gkCache.dispose();
    closeInlineTextInput();
    if (closeToolWheel) closeToolWheel();
    unsubController();
    controller.setOnProvisionPicked(null);
    if (controller.getDraftState().activeVertexDrag) {
      controller.cancel();
    } else {
      controller.clearHoverPreview();
    }
    detachShortcuts();
    window.removeEventListener('pointerdown', onDocPointerDownForOsnap, true);
    window.removeEventListener('keydown', onSpaceDown);
    window.removeEventListener('keyup', onSpaceUp);
    resizeObserver.disconnect();
  };
}
