/**
 * Planar graph CAD topology engine (`PlanarGraph`) in float64 SWEREF 99 meters.
 *
 * Barrel module preserving all public exports across `topo/*` submodules.
 */

export {
  GEOM_TOL_M,
  type BoundaryRole,
  type FaceLayerName,
  type GraphAdminFeature,
  type GraphEdge,
  type GraphFace,
  type GraphNode,
  type GraphPointFeature,
  type GraphSelectionTarget,
  type NodedEdge,
  type NodedGraph,
  type PlanarGraphSnapshot,
  type PlanarSegment,
  type PointLayerName,
  type PolygonCycle,
  type RawPolygonFace,
} from './topo/types';

export {
  dist2D,
  ensureCCWRing,
  ensureClosedRing,
  ensureCWRing,
  ensureOpenRing,
  lineProvisionMatchKey,
  pointInFace2D,
  pointInRing2D,
  pointToSegmentDist,
  signedRingArea,
} from './topo/geom2d';

export {
  graphAdjacency,
  nodeSegments,
  polygonizeGraph,
} from './topo/noding';

export { PlanarGraph } from './topo/planarGraph';

export {
  deleteSelectionWithCleanup,
  removeOrphanEdges,
} from './topo/cleanup';
