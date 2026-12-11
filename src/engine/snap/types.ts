import type RBush from 'rbush';
import type { Coord2D } from '../types';

export type SnapMode =
  | 'vertex'
  | 'endpoint'
  | 'midpoint'
  | 'intersection'
  | 'apparent_intersection'
  | 'center'
  | 'quadrant'
  | 'nearest'
  | 'perpendicular'
  | 'parallel'
  | 'extension'
  | 'grid'
  | 'm2p';

export const ALL_SNAP_MODES: readonly SnapMode[] = [
  'vertex',
  'endpoint',
  'midpoint',
  'intersection',
  'apparent_intersection',
  'center',
  'quadrant',
  'nearest',
  'perpendicular',
  'parallel',
  'extension',
  'grid',
  'm2p',
];

export const OSNAP_TOGGLE_MODES: readonly SnapMode[] = [
  'vertex',
  'endpoint',
  'midpoint',
  'intersection',
  'apparent_intersection',
  'center',
  'quadrant',
  'perpendicular',
  'parallel',
  'extension',
  'nearest',
  'grid',
];

export const SNAP_MODE_LABELS_SV: Readonly<Record<SnapMode, string>> = {
  vertex: 'Hörnpunkt',
  endpoint: 'Ändpunkt',
  midpoint: 'Mittpunkt',
  intersection: 'Skärning',
  apparent_intersection: 'Förlängd skärning',
  center: 'Centrum',
  quadrant: 'Kvadrant',
  nearest: 'Närmast på linje',
  perpendicular: 'Vinkelrät',
  parallel: 'Parallell',
  extension: 'Förlängning',
  grid: 'Rutnät',
  m2p: 'Mitt mellan 2 punkter',
};

export type PolarStepDeg = 15 | 30 | 45 | 90;

export const POLAR_STEP_OPTIONS: readonly PolarStepDeg[] = [15, 30, 45, 90];

export const GRID_STEP_OPTIONS_M: readonly number[] = [0.1, 0.5, 1, 5, 10];

export interface IndexedVertex {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly x: number;
  readonly y: number;
  readonly source: 'graph' | 'grundkarta';
  readonly nodeId?: string;
  readonly edgeId?: string;
  readonly vertexIndex?: number;
  readonly isEndpoint: boolean;
  readonly sourcePolyline?: readonly Coord2D[];
  readonly sourceClosed?: boolean;
}

export interface IndexedSegment {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly source: 'graph' | 'grundkarta';
  readonly edgeId?: string;
  readonly segmentIndex: number;
  readonly isStartOpenEnd: boolean;
  readonly isEndOpenEnd: boolean;
  readonly sourcePolyline?: readonly Coord2D[];
  readonly sourceClosed?: boolean;
}

export interface IndexedCenter {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly x: number;
  readonly y: number;
  readonly source: 'graph' | 'grundkarta';
  readonly kind: 'arc' | 'circle' | 'face' | 'polygon';
  readonly edgeId?: string;
  readonly faceId?: string;
  readonly radiusM?: number;
}

export interface IndexedQuadrant {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly x: number;
  readonly y: number;
  readonly angleDeg: 0 | 90 | 180 | 270;
  readonly centerX: number;
  readonly centerY: number;
  readonly radiusM: number;
  readonly source: 'graph' | 'grundkarta';
  readonly edgeId?: string;
  readonly faceId?: string;
}

export interface SnapIndex {
  readonly vertexTree: RBush<IndexedVertex>;
  readonly segmentTree: RBush<IndexedSegment>;
  readonly centerTree: RBush<IndexedCenter>;
  readonly quadrantTree: RBush<IndexedQuadrant>;
  readonly allSegments: readonly IndexedSegment[];
  readonly allVertices: readonly IndexedVertex[];
  readonly allCenters: readonly IndexedCenter[];
  readonly allQuadrants: readonly IndexedQuadrant[];
}

export interface SnapTargetRef {
  readonly source: 'graph' | 'grundkarta' | 'draft' | 'grid';
  readonly nodeId?: string;
  readonly edgeId?: string;
  readonly faceId?: string;
  readonly segmentIndex?: number;
  readonly t?: number;
  readonly from?: Coord2D;
  readonly to?: Coord2D;
  readonly sourcePolyline?: readonly Coord2D[];
  readonly sourceClosed?: boolean;
}

export interface SnapHit {
  readonly mode: SnapMode;
  readonly at: Coord2D;
  readonly distanceM: number;
  readonly labelSv: string;
  readonly target: SnapTargetRef;
  readonly secondaryTarget?: SnapTargetRef;
  readonly guideLine?: readonly [Coord2D, Coord2D];
  readonly secondaryGuideLine?: readonly [Coord2D, Coord2D];
}

export interface SnapQueryOptions {
  readonly cursor: Coord2D;
  readonly pickToleranceM: number;
  readonly enabledModes?: ReadonlySet<SnapMode> | readonly SnapMode[];
  readonly anchor?: Coord2D | null;
  readonly gridStepM?: number;
  readonly draftPoints?: readonly Coord2D[];
  readonly excludeEdgeIds?: ReadonlySet<string>;
  readonly excludeNodeIds?: ReadonlySet<string>;
}

export interface OtrackPoint {
  readonly pt: Coord2D;
  readonly tangentAngleRad?: number;
}

export interface OtrackHit {
  readonly at: Coord2D;
  readonly distanceM: number;
  readonly labelSv: string;
  readonly trackPoints: readonly Coord2D[];
  readonly guideLines: ReadonlyArray<readonly [Coord2D, Coord2D]>;
  readonly isIntersection: boolean;
}

export interface OtrackQueryOptions {
  readonly cursor: Coord2D;
  readonly trackPoints: readonly OtrackPoint[];
  readonly pickToleranceM: number;
  readonly polarStepDeg?: PolarStepDeg;
}

export interface PolarOrthoOptions {
  readonly anchor: Coord2D;
  readonly cursor: Coord2D;
  readonly orthoEnabled: boolean;
  readonly polarEnabled: boolean;
  readonly polarStepDeg: PolarStepDeg;
  readonly shiftPressed?: boolean;
  readonly angleToleranceDeg?: number;
}

export interface PolarOrthoResult {
  readonly snappedXy: Coord2D;
  readonly kind: 'ortho' | 'polar' | 'shift_lock' | 'free';
  readonly angleDeg: number;
  readonly lengthM: number;
  readonly labelSv: string;
  readonly guideLine: readonly [Coord2D, Coord2D] | null;
}

export interface SmartGuideSnap {
  readonly snappedXy: Coord2D;
  readonly kind: string;
  readonly label: string;
  readonly angleDeg: number;
  readonly lengthM: number;
  readonly guideLines: ReadonlyArray<readonly [Coord2D, Coord2D]>;
  readonly refSegment: readonly [Coord2D, Coord2D] | null;
  readonly alignLines: ReadonlyArray<readonly [Coord2D, Coord2D]>;
}

export interface SmartGuideOptions {
  readonly anchorXy: Coord2D;
  readonly cursorXy: Coord2D;
  readonly prevXy?: Coord2D | null;
  readonly referenceSegments?: ReadonlyArray<readonly [Coord2D, Coord2D]>;
  readonly referenceVertices?: readonly Coord2D[];
  readonly angleToleranceDeg?: number;
  readonly alignToleranceM?: number;
  readonly vertexToleranceM?: number;
  readonly lockedLengthM?: number | null;
  readonly forceOrtho45?: boolean;
}
