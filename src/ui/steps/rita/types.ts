import { createElement } from 'lucide';
import type {
  BoundaryRole,
  Coord2D,
  PlanLayersMap,
  PlanMetadata,
} from '../../../engine';
import type {
  GrundkartaLayerRenderItem,
  LabelPositionOverrides,
  MapViewport,
} from '../../../render/mapView';
import type { PlanLegendItem } from '../../legend/planLegend';
import type { GrundkartaLayerState, PlanLayerVisibility } from '../../panels/layerPanel';
import type { CadSelection, DrawController } from '../../tools/drawController';

export const CSS_PX_PER_MM = 96.0 / 25.4;

export const isMacPlatform =
  typeof navigator !== 'undefined' &&
  /Mac|iPod|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');

export function makeIcon(iconNode: Parameters<typeof createElement>[0], size = 15): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export function parseSvFloat(raw: string): number | null {
  const n = Number(raw.trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

export function selectionSignature(items: readonly CadSelection[]): string {
  return items.map((s) => `${s.kind}:${s.id}`).join('|');
}

export function hideActiveHoverTooltip(): void {
  const tip = document.querySelector<HTMLElement>('[data-testid="ui-hover-tooltip"]');
  if (tip && !tip.hidden) {
    tip.hidden = true;
  }
}

export function makeExtraBoundarySwatchSvg(
  kind: 'administrativ_grans' | 'illustration_linje',
): SVGSVGElement {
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

export type RitaPanelTab = 'teckenforklaring' | 'objekt' | 'lager';

export interface ActiveBoxDragState {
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
}

export interface RitaMutableState {
  planLayers: PlanLayersMap;
  lastSyncedRev: number;
  lastSelectionSig: string;
  lastMagicFailPoint: Coord2D | null;
  lastMagicFailGaps: ReadonlyArray<{ distanceM: number }>;
  localMetadata: PlanMetadata | null;
  activePanelTab: RitaPanelTab;
  activeLegendId: string | null;
  focusedLegendId: string | null;
  settingFocusSelection: boolean;
  extraLegendItems: PlanLegendItem[];
  layerPanelImportRole: BoundaryRole;
  inspectorUseLegendId: string;
  inspectorEgLegendId: string;
  inspectorEdgeLegendId: string;
  readonly planLayerVis: PlanLayerVisibility;
  zLayerMinText: string;
  zLayerMaxText: string;
  zLayerErrorMsg: string | null;
  localLabelPositions: LabelPositionOverrides;
  hoveredLabelKey: string | null;
  isLabelDragActive: () => boolean;
  getBoxDragState: () => ActiveBoxDragState | null;
  destroyed: boolean;
}

export interface RitaViewportBridge {
  readonly currentViewport: () => MapViewport;
  readonly meterPerPx: () => number;
  readonly clientToWorld: (clientX: number, clientY: number) => Coord2D;
  readonly getEffectiveGkLayers: () => GrundkartaLayerRenderItem[];
  readonly scheduleDraw: () => void;
  readonly fitBoundsInSafeViewport: (
    bounds: readonly [number, number, number, number],
    padFactor?: number,
  ) => void;
  readonly hitTestPlacedLabel: (clientX: number, clientY: number) => import('../../../render/mapView').PlacedPlanLabel | null;
  readonly invalidateGkCacheAndStopZoom: () => void;
  readonly openInlineTextInput: (clientX: number, clientY: number, worldPt: Coord2D) => void;
  readonly closeInlineTextInput: () => void;
}
