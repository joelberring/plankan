import type { PlanarGraph } from './planarGraph';
import type { BoundaryRole, GraphSelectionTarget } from './types';

const STANDALONE_EDGE_ROLES: ReadonlySet<BoundaryRole> = new Set<BoundaryRole>([
  'egenskapslinje',
  'administrativ_grans',
  'sekundar_egenskapsgrans',
]);

/**
 * Removes boundary edges that are no longer referenced by any remaining face and carry
 * no standalone line role (`egenskapslinje`, `administrativ_grans`, `sekundar_egenskapsgrans`),
 * along with any isolated nodes left behind.
 */
export function removeOrphanEdges(
  graph: PlanarGraph,
  candidateEdgeIds?: Iterable<string>,
): { readonly removedEdgeIds: string[]; readonly removedNodeIds: string[] } {
  const usedByFace = new Set<string>();
  for (const face of graph.faces.values()) {
    for (const eid of face.edgeIds) usedByFace.add(eid);
  }

  const checkIds = candidateEdgeIds ? Array.from(candidateEdgeIds) : Array.from(graph.edges.keys());
  const removedEdgeIds: string[] = [];
  const touchedNodeIds = new Set<string>();

  for (const eid of checkIds) {
    const edge = graph.edges.get(eid);
    if (!edge) continue;
    if (usedByFace.has(eid)) continue;
    if (edge.roles.some((r) => STANDALONE_EDGE_ROLES.has(r))) continue;
    touchedNodeIds.add(edge.from);
    touchedNodeIds.add(edge.to);
    graph.edges.delete(eid);
    removedEdgeIds.push(eid);
  }

  const removedNodeIds: string[] = [];
  const nodeIdsToCheck = candidateEdgeIds
    ? Array.from(touchedNodeIds)
    : Array.from(graph.nodes.keys());
  for (const nid of nodeIdsToCheck) {
    if (!graph.nodes.has(nid)) continue;
    if (graph.edgesConnectedToNode(nid).length === 0) {
      graph.nodes.delete(nid);
      removedNodeIds.push(nid);
    }
  }

  return { removedEdgeIds, removedNodeIds };
}

/**
 * Deletes a batch of selected targets and automatically cleans up orphaned boundary edges
 * and isolated nodes left behind by deleted faces.
 */
export function deleteSelectionWithCleanup(
  graph: PlanarGraph,
  targets: readonly GraphSelectionTarget[],
): {
  readonly deletedCount: number;
  readonly removedEdgeIds: string[];
  readonly removedNodeIds: string[];
} {
  let deletedCount = 0;
  const candidateEdgeIds = new Set<string>();
  const seenKeys = new Set<string>();

  for (const t of targets) {
    const key = `${t.kind}:${t.id}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    if (t.kind === 'face') {
      const face = graph.faces.get(t.id);
      if (face) {
        for (const eid of face.edgeIds) candidateEdgeIds.add(eid);
        if (graph.deleteFace(t.id)) deletedCount += 1;
      }
    } else if (t.kind === 'edge') {
      if (graph.deleteEdge(t.id)) deletedCount += 1;
    } else if (t.kind === 'point') {
      if (graph.deletePointFeature(t.id)) deletedCount += 1;
    } else if (t.kind === 'admin') {
      if (graph.deleteAdminFeature(t.id)) deletedCount += 1;
    } else if (t.kind === 'illustration_linje') {
      if (graph.deleteIllustrationLine(t.id)) deletedCount += 1;
    } else if (t.kind === 'node') {
      if (graph.nodes.has(t.id) && graph.edgesConnectedToNode(t.id).length === 0) {
        if (graph.nodes.delete(t.id)) deletedCount += 1;
      }
    }
  }

  const cleanup =
    candidateEdgeIds.size > 0
      ? removeOrphanEdges(graph, candidateEdgeIds)
      : { removedEdgeIds: [], removedNodeIds: [] };

  return {
    deletedCount,
    removedEdgeIds: cleanup.removedEdgeIds,
    removedNodeIds: cleanup.removedNodeIds,
  };
}
