import type {
  Coord2D,
  EngineFeature,
  EngineGeometry,
  FeatureProperties,
} from '../types';

export const GEOM_TOL_M = 0.001;

export type BoundaryRole =
  | 'planomradesgrans'
  | 'anvandningsgrans'
  | 'egenskapsgrans'
  | 'sekundar_egenskapsgrans'
  | 'administrativ_grans'
  | 'egenskapslinje'
  | 'illustration';

export type FaceLayerName =
  | 'planomrade'
  | 'anvandningsomrade'
  | 'egenskapsomrade'
  | 'illustration_yta';

export type PointLayerName = 'egenskapspunkt' | 'illustration_punkt';

export interface GraphNode {
  readonly id: string;
  x: number;
  y: number;
}

export interface GraphEdge {
  readonly id: string;
  from: string;
  to: string;
  vertices: Coord2D[];
  roles: BoundaryRole[];
  properties: FeatureProperties;
  lineProvisions?: FeatureProperties[];
}

export interface GraphFace {
  readonly id: string;
  layer: FaceLayerName;
  outer: Coord2D[];
  holes: Coord2D[][];
  outerEdgeIds: string[];
  holeEdgeIds: string[][];
  edgeIds: string[];
  properties: FeatureProperties;
}

export interface GraphPointFeature {
  readonly id: string;
  layer: PointLayerName;
  x: number;
  y: number;
  properties: FeatureProperties;
}

export interface GraphAdminFeature {
  readonly id: string;
  geometry: EngineGeometry | null;
  properties: FeatureProperties;
}

export interface PlanarSegment {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly sources: readonly number[];
  readonly closure: boolean;
  readonly bridge?: number;
}

export interface NodedEdge {
  readonly u: number;
  readonly v: number;
  sources: readonly number[];
  closure: boolean;
  bridge?: number;
}

export interface NodedGraph {
  readonly xs: number[];
  readonly ys: number[];
  readonly edges: NodedEdge[];
}

export interface PolygonCycle {
  readonly nodes: number[];
  readonly edges: number[];
  readonly area: number;
}

export interface RawPolygonFace {
  readonly outer: PolygonCycle;
  readonly holes: PolygonCycle[];
}

export interface PlanarGraphSnapshot {
  readonly nodes: Array<[string, GraphNode]>;
  readonly edges: Array<[string, GraphEdge]>;
  readonly faces: Array<[string, GraphFace]>;
  readonly points: Array<[string, GraphPointFeature]>;
  readonly adminFeatures: Array<[string, GraphAdminFeature]>;
  readonly extraLayers: {
    readonly illustration_linje: EngineFeature[];
    readonly illustration_punkt: EngineFeature[];
    readonly byggratt_3d: EngineFeature[];
  };
  readonly nextSeq: number;
}

export type GraphSelectionTarget =
  | { readonly kind: 'face'; readonly id: string }
  | { readonly kind: 'edge'; readonly id: string }
  | { readonly kind: 'node'; readonly id: string }
  | { readonly kind: 'point'; readonly id: string }
  | { readonly kind: 'admin'; readonly id: string }
  | { readonly kind: 'illustration_linje'; readonly id: string };

export interface PlanarGraphHost {
  readonly nodes: Map<string, GraphNode>;
  readonly edges: Map<string, GraphEdge>;
  readonly faces: Map<string, GraphFace>;
  readonly points: Map<string, GraphPointFeature>;
  readonly adminFeatures: Map<string, GraphAdminFeature>;
  extraLayers: {
    illustration_linje: EngineFeature[];
    illustration_punkt: EngineFeature[];
    byggratt_3d: EngineFeature[];
  };
  genId: (prefix: string) => string;
  getEdgePolyline: (edgeId: string) => Coord2D[];
  findNodeNear: (x: number, y: number, tolM?: number) => GraphNode | null;
  findOrCreateNode: (x: number, y: number, tolM?: number) => GraphNode;
  edgesConnectedToNode: (nodeId: string) => GraphEdge[];
  syncFaceRingsFromEdges: (face: GraphFace) => void;
  isEdgeUsedByAnyFace: (edgeId: string) => boolean;
  getEdgeLineProvisions: (edgeId: string) => FeatureProperties[];
  addEdgeLineProvision: (edgeId: string, props: FeatureProperties) => boolean;
  addEdge: (
    rawVertices: readonly Coord2D[],
    roles: readonly BoundaryRole[],
    properties?: FeatureProperties,
    opts?: { readonly snapTolM?: number; readonly autoNodeIntersections?: boolean },
  ) => string[];
  addFace: (
    layer: FaceLayerName,
    outer: readonly Coord2D[],
    holes: readonly (readonly Coord2D[])[],
    properties: FeatureProperties,
    role: BoundaryRole,
    existingOuterEdgeIds?: readonly string[],
    existingHoleEdgeIds?: readonly (readonly string[])[],
  ) => string;
  addPointFeature: (
    layer: PointLayerName,
    x: number,
    y: number,
    properties?: FeatureProperties,
  ) => string;
  addAdminFeature: (
    properties: FeatureProperties,
    geometry?: EngineGeometry | null,
  ) => string;
}
