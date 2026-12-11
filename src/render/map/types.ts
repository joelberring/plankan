import type { EngineFeature, PlanLayersMap } from '../../engine';
import type { PaperBBox, PaperPoint } from '../symbols';

export interface MapViewport {
  readonly boxMm: readonly [number, number, number, number];
  readonly centerE: number;
  readonly centerN: number;
  readonly scale: number;
  readonly originE?: number;
  readonly originN?: number;
  readonly fs?: number;
}

export interface GrundkartaLayerRenderItem {
  readonly tableName: string;
  readonly sourceDxfLayer?: string;
  readonly sourceFileName?: string;
  readonly visible: boolean;
  readonly opacity: number;
  readonly features: readonly EngineFeature[];
  /** Optional custom stroke/label tint for imported CAD-underlag (e.g. arkitekt A-ritning). */
  readonly colorOverride?: string;
}

export interface CadOverlayGap {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly distanceM?: number;
}

export interface CadOverlayGuide {
  readonly a: readonly [number, number];
  readonly b: readonly [number, number];
  readonly kind?: string;
}

export interface CadOverlaySnapMarker {
  readonly at: readonly [number, number];
  readonly mode: string;
  readonly label?: string;
}

export interface CadOverlayVertexHandle {
  readonly coord: readonly [number, number];
  readonly kind: 'node' | 'vertex';
  readonly active?: boolean;
}

export interface CadOverlayBoundaryEdge {
  readonly points: readonly (readonly [number, number])[];
  readonly role: string;
  readonly label?: string;
}

export interface CadOverlayDeleteTarget {
  readonly rings?: readonly (readonly (readonly [number, number])[])[];
  readonly lines?: readonly (readonly (readonly [number, number])[])[];
  readonly points?: readonly (readonly [number, number])[];
}

export interface CadOverlaySelectionBox {
  readonly a: readonly [number, number];
  readonly b: readonly [number, number];
  readonly mode: 'window' | 'crossing' | 'delete';
}

export interface CadOverlayIllustrationLine {
  readonly id: string;
  readonly points: readonly (readonly [number, number])[];
  readonly label?: string;
  readonly selected?: boolean;
}

export interface CadOverlayIllustrationText {
  readonly id: string;
  readonly coord: readonly [number, number];
  readonly text: string;
  readonly fontSizePt: number;
  readonly rotationDeg: number;
  readonly selected?: boolean;
}

export interface CadOverlayInput {
  readonly draftPoints?: readonly (readonly [number, number])[];
  readonly previewLineTo?: readonly [number, number] | null;
  readonly previewPolygonRings?: readonly (readonly (readonly [number, number])[])[];
  readonly previewValid?: boolean;
  readonly previewTone?: 'add' | 'remove' | 'warn';
  readonly cadPickPreview?: {
    readonly coords: readonly (readonly [number, number])[];
    readonly isPolygon: boolean;
  } | null;
  readonly openGaps?: readonly CadOverlayGap[];
  readonly looseEnds?: readonly (readonly [number, number])[];
  readonly smartGuideLines?: readonly CadOverlayGuide[];
  readonly snapMarker?: CadOverlaySnapMarker | null;
  readonly unboundBoundaryEdges?: readonly CadOverlayBoundaryEdge[];
  readonly illustrationLines?: readonly CadOverlayIllustrationLine[];
  readonly illustrationTexts?: readonly CadOverlayIllustrationText[];
  readonly hoveredDeleteTarget?: CadOverlayDeleteTarget | null;
  readonly selectionBox?: CadOverlaySelectionBox | null;
  readonly selectedPolygonRings?: readonly (readonly (readonly [number, number])[])[];
  readonly selectedLines?: readonly (readonly (readonly [number, number])[])[];
  readonly selectedPoints?: readonly (readonly [number, number])[];
  readonly editableVertices?: readonly CadOverlayVertexHandle[];
  readonly highlightPoint?: {
    readonly x: number;
    readonly y: number;
    readonly severity?: 'error' | 'warning' | 'info';
  } | null;
}

export type LabelPositionOverrides = Record<string, readonly [number, number]>;

export interface PlacedPlanLabel {
  readonly key: string;
  readonly kind: 'anvandning' | 'egenskap' | 'punkt';
  readonly text: string;
  readonly worldE: number;
  readonly worldN: number;
  readonly paperX: number;
  readonly paperY: number;
  readonly fontPt: number;
  readonly bold: boolean;
  readonly align: 'center' | 'left' | 'right';
  readonly baseline: 'middle' | 'bottom';
  readonly haloWidthMm: number;
  readonly box: PaperBBox;
  readonly isCustom: boolean;
}

export interface MapRenderInput {
  readonly planLayers: PlanLayersMap;
  readonly grundkartaLayers: readonly GrundkartaLayerRenderItem[];
  readonly profileId?: string;
  readonly showGrid?: boolean;
  readonly showGridLabels?: boolean;
  readonly showPlanLabels?: boolean;
  readonly showGrundkartaLabels?: boolean;
  readonly skipBackground?: boolean;
  readonly skipGrundkarta?: boolean;
  readonly cadOverlay?: CadOverlayInput;
  readonly labelPositions?: LabelPositionOverrides;
}

export type WorldBBox = readonly [number, number, number, number];

export type CanonicalBoundaryTier =
  | 'planomradesgrans'
  | 'anvandningsgrans'
  | 'egenskapsgrans'
  | 'sekundar_egenskapsgrans';

export interface ResolvedBoundaryPolyline {
  readonly tier: CanonicalBoundaryTier;
  readonly points: readonly PaperPoint[];
  readonly closed: boolean;
}

export interface ResolvedPlanBoundaries {
  readonly planomradesgrans: readonly ResolvedBoundaryPolyline[];
  readonly anvandningsgrans: readonly ResolvedBoundaryPolyline[];
  readonly egenskapsgrans: readonly ResolvedBoundaryPolyline[];
  readonly sekundar_egenskapsgrans: readonly ResolvedBoundaryPolyline[];
}

export interface RenderIllustrationOptions {
  readonly rotationByUuid?: Readonly<Record<string, number>>;
  readonly showGrid?: boolean;
  readonly showGrundkartaLabels?: boolean;
}
