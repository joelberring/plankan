import type { Coord2D, FeatureProperties } from '../types';
import {
  cloneProps,
  dist2D,
  ensureClosedRing,
  hasLineProvisionProps,
  lineProvisionMatchKey,
  pointToSegmentDist,
} from './geom2d';
import {
  type BoundaryRole,
  GEOM_TOL_M,
  type GraphEdge,
  type GraphNode,
  type PlanarGraphHost,
} from './types';

function replaceEdgeIdInFaces(
  host: PlanarGraphHost,
  oldEdgeId: string,
  newEdgeIds: readonly string[],
): void {
  const replaceInLoop = (loop: readonly string[]): string[] => {
    if (!loop.includes(oldEdgeId)) return [...loop];
    const out: string[] = [];
    for (let i = 0; i < loop.length; i++) {
      if (loop[i] !== oldEdgeId) {
        out.push(loop[i]);
        continue;
      }
      if (newEdgeIds.length <= 1) {
        out.push(...newEdgeIds);
        continue;
      }
      // Determine traversal direction along loop so new edges remain connected
      const prevId = loop[(i - 1 + loop.length) % loop.length];
      const nextId = loop[(i + 1) % loop.length];
      const firstEdge = host.edges.get(newEdgeIds[0]);
      const lastEdge = host.edges.get(newEdgeIds[newEdgeIds.length - 1]);
      const prevEdge = prevId !== oldEdgeId ? host.edges.get(prevId) : undefined;
      const nextEdge = nextId !== oldEdgeId ? host.edges.get(nextId) : undefined;

      let forward = true;
      if (prevEdge && firstEdge && lastEdge) {
        const sharesPrevWithFirst =
          firstEdge.from === prevEdge.from ||
          firstEdge.from === prevEdge.to ||
          firstEdge.to === prevEdge.from ||
          firstEdge.to === prevEdge.to;
        const sharesPrevWithLast =
          lastEdge.from === prevEdge.from ||
          lastEdge.from === prevEdge.to ||
          lastEdge.to === prevEdge.from ||
          lastEdge.to === prevEdge.to;
        if (!sharesPrevWithFirst && sharesPrevWithLast) forward = false;
      } else if (nextEdge && firstEdge && lastEdge) {
        const sharesNextWithLast =
          lastEdge.from === nextEdge.from ||
          lastEdge.from === nextEdge.to ||
          lastEdge.to === nextEdge.from ||
          lastEdge.to === nextEdge.to;
        if (!sharesNextWithLast) forward = false;
      }
      if (forward) out.push(...newEdgeIds);
      else out.push(...[...newEdgeIds].reverse());
    }
    return out;
  };

  for (const face of host.faces.values()) {
    if (!face.edgeIds.includes(oldEdgeId)) continue;
    face.outerEdgeIds = replaceInLoop(face.outerEdgeIds);
    face.holeEdgeIds = face.holeEdgeIds.map(replaceInLoop);
    face.edgeIds = Array.from(
      new Set([...face.outerEdgeIds, ...face.holeEdgeIds.flat()]),
    );
    host.syncFaceRingsFromEdges(face);
  }
}

export function stitchLoop(host: PlanarGraphHost, edgeIds: readonly string[]): Coord2D[] | null {
  if (edgeIds.length === 0) return null;
  if (edgeIds.length === 1) {
    const poly = host.getEdgePolyline(edgeIds[0]);
    return poly.length >= 3 ? ensureClosedRing(poly) : null;
  }

  const e0 = host.edges.get(edgeIds[0]);
  const e1 = host.edges.get(edgeIds[1]);
  if (!e0 || !e1) return null;

  // Orient first edge so its end connects to e1
  let currentEndNode: string;
  const pts: Coord2D[] = [];
  const poly0 = host.getEdgePolyline(e0.id);
  if (e0.to === e1.from || e0.to === e1.to) {
    pts.push(...poly0);
    currentEndNode = e0.to;
  } else {
    pts.push(...[...poly0].reverse());
    currentEndNode = e0.from;
  }

  for (let i = 1; i < edgeIds.length; i++) {
    const e = host.edges.get(edgeIds[i]);
    if (!e) return null;
    const poly = host.getEdgePolyline(e.id);
    if (e.from === currentEndNode) {
      pts.push(...poly.slice(1));
      currentEndNode = e.to;
    } else if (e.to === currentEndNode) {
      const rev = [...poly].reverse();
      pts.push(...rev.slice(1));
      currentEndNode = e.from;
    } else {
      // Fallback nearest-endpoint stitch if edge order was flipped
      const last = pts[pts.length - 1];
      const dStart = dist2D(last[0], last[1], poly[0][0], poly[0][1]);
      const dEnd = dist2D(
        last[0],
        last[1],
        poly[poly.length - 1][0],
        poly[poly.length - 1][1],
      );
      if (dStart <= dEnd) {
        pts.push(...poly.slice(1));
        currentEndNode = e.to;
      } else {
        const rev = [...poly].reverse();
        pts.push(...rev.slice(1));
        currentEndNode = e.from;
      }
    }
  }
  return ensureClosedRing(pts);
}

export function splitEdgeAtOp(
  host: PlanarGraphHost,
  edgeId: string,
  x: number,
  y: number,
  tolM = GEOM_TOL_M,
): { readonly nodeId: string; readonly edgeIds: readonly string[] } | null {
  const edge = host.edges.get(edgeId);
  if (!edge) return null;
  const poly = host.getEdgePolyline(edgeId);
  if (poly.length < 2) return null;

  // Check endpoints first
  if (dist2D(x, y, poly[0][0], poly[0][1]) <= tolM) {
    return { nodeId: edge.from, edgeIds: [edgeId] };
  }
  const lastPt = poly[poly.length - 1];
  if (dist2D(x, y, lastPt[0], lastPt[1]) <= tolM) {
    return { nodeId: edge.to, edgeIds: [edgeId] };
  }

  // Check interior vertices or closest segment
  let bestSegIdx = -1;
  let bestDist = Infinity;
  let bestPt: Coord2D = [x, y];
  let exactVertexIdx = -1;

  for (let i = 1; i < poly.length - 1; i++) {
    const d = dist2D(x, y, poly[i][0], poly[i][1]);
    if (d <= tolM && d < bestDist) {
      bestDist = d;
      exactVertexIdx = i;
      bestPt = poly[i];
    }
  }

  let firstVerts: Coord2D[];
  let secondVerts: Coord2D[];
  let splitNode: GraphNode;

  if (exactVertexIdx >= 1) {
    splitNode = host.findOrCreateNode(bestPt[0], bestPt[1], 1e-6);
    firstVerts = poly.slice(0, exactVertexIdx + 1);
    secondVerts = poly.slice(exactVertexIdx);
  } else {
    bestDist = Infinity;
    for (let i = 0; i < poly.length - 1; i++) {
      const proj = pointToSegmentDist(
        x,
        y,
        poly[i][0],
        poly[i][1],
        poly[i + 1][0],
        poly[i + 1][1],
      );
      if (proj.dist < bestDist) {
        bestDist = proj.dist;
        bestSegIdx = i;
        bestPt = [proj.x, proj.y];
      }
    }
    if (bestSegIdx < 0) return null;
    splitNode = host.findOrCreateNode(bestPt[0], bestPt[1], 1e-6);
    firstVerts = [...poly.slice(0, bestSegIdx + 1), [splitNode.x, splitNode.y]];
    secondVerts = [[splitNode.x, splitNode.y], ...poly.slice(bestSegIdx + 1)];
  }

  const edgeA: GraphEdge = {
    id: host.genId('e'),
    from: edge.from,
    to: splitNode.id,
    vertices: firstVerts,
    roles: [...edge.roles],
    properties: cloneProps(edge.properties),
    ...(edge.lineProvisions ? { lineProvisions: edge.lineProvisions.map(cloneProps) } : {}),
  };
  const edgeB: GraphEdge = {
    id: host.genId('e'),
    from: splitNode.id,
    to: edge.to,
    vertices: secondVerts,
    roles: [...edge.roles],
    properties: cloneProps(edge.properties),
    ...(edge.lineProvisions ? { lineProvisions: edge.lineProvisions.map(cloneProps) } : {}),
  };

  host.edges.delete(edgeId);
  host.edges.set(edgeA.id, edgeA);
  host.edges.set(edgeB.id, edgeB);
  replaceEdgeIdInFaces(host, edgeId, [edgeA.id, edgeB.id]);
  return { nodeId: splitNode.id, edgeIds: [edgeA.id, edgeB.id] };
}

function findMatchingEdge(
  host: PlanarGraphHost,
  fromId: string,
  toId: string,
  verts: readonly Coord2D[],
  tolM: number,
): GraphEdge | null {
  for (const e of host.edges.values()) {
    const sameDir = e.from === fromId && e.to === toId;
    const revDir = e.from === toId && e.to === fromId;
    if (!sameDir && !revDir) continue;
    const eVerts = host.getEdgePolyline(e.id);
    if (eVerts.length !== verts.length) continue;
    let match = true;
    for (let i = 0; i < verts.length; i++) {
      const other = sameDir ? eVerts[i] : eVerts[verts.length - 1 - i];
      if (dist2D(verts[i][0], verts[i][1], other[0], other[1]) > tolM) {
        match = false;
        break;
      }
    }
    if (match) return e;
  }
  return null;
}

function commitEdgeChains(
  host: PlanarGraphHost,
  chains: readonly (readonly Coord2D[])[],
  roles: readonly BoundaryRole[],
  properties: FeatureProperties,
  snapTol: number,
): string[] {
  const createdIds: string[] = [];
  for (const rawChain of chains) {
    if (rawChain.length < 2) continue;
    // Avoid zero-length self-loop single edge: if closed ring of >= 4 pts, split in two edges so from !== to
    const first = rawChain[0];
    const last = rawChain[rawChain.length - 1];
    if (rawChain.length >= 4 && dist2D(first[0], first[1], last[0], last[1]) <= snapTol) {
      const midIdx = Math.floor(rawChain.length / 2);
      createdIds.push(
        ...commitEdgeChains(
          host,
          [rawChain.slice(0, midIdx + 1), rawChain.slice(midIdx)],
          roles,
          properties,
          snapTol,
        ),
      );
      continue;
    }

    const nFrom = host.findOrCreateNode(first[0], first[1], snapTol);
    const nTo = host.findOrCreateNode(last[0], last[1], snapTol);
    const cleanVerts: Coord2D[] = [
      [nFrom.x, nFrom.y],
      ...rawChain.slice(1, -1).map(([x, y]): Coord2D => [x, y]),
      [nTo.x, nTo.y],
    ];

    // Reuse identical existing edge if both endpoints and interior match
    const existing = findMatchingEdge(host, nFrom.id, nTo.id, cleanVerts, snapTol);
    if (existing) {
      for (const r of roles) {
        if (!existing.roles.includes(r)) existing.roles.push(r);
      }
      if (roles.includes('egenskapslinje') && hasLineProvisionProps(properties)) {
        host.addEdgeLineProvision(existing.id, properties);
      } else if (roles.includes('administrativ_grans') && Object.keys(properties).length > 0) {
        existing.properties = { ...existing.properties, ...cloneProps(properties) };
      }
      createdIds.push(existing.id);
      continue;
    }

    const initProvs =
      roles.includes('egenskapslinje') && hasLineProvisionProps(properties)
        ? [cloneProps(properties)]
        : undefined;
    const edge: GraphEdge = {
      id: host.genId('e'),
      from: nFrom.id,
      to: nTo.id,
      vertices: cleanVerts,
      roles: Array.from(new Set(roles)),
      properties: cloneProps(properties),
      ...(initProvs ? { lineProvisions: initProvs } : {}),
    };
    host.edges.set(edge.id, edge);
    createdIds.push(edge.id);
  }
  return createdIds;
}

export function addEdgeOp(
  host: PlanarGraphHost,
  rawVertices: readonly Coord2D[],
  roles: readonly BoundaryRole[],
  properties: FeatureProperties = {},
  opts?: { readonly snapTolM?: number; readonly autoNodeIntersections?: boolean },
): string[] {
  const snapTol = opts?.snapTolM ?? GEOM_TOL_M;
  const autoIntersect = opts?.autoNodeIntersections !== false;
  const verts: Coord2D[] = [];
  for (const pt of rawVertices) {
    const prev = verts[verts.length - 1];
    if (!prev || dist2D(prev[0], prev[1], pt[0], pt[1]) > 1e-9) {
      verts.push([pt[0], pt[1]]);
    }
  }
  if (verts.length < 2) return [];

  // Split any existing edges touched by vertices of this new edge (or existing interior vertices)
  const snapVertexToGraph = (pt: Coord2D): Coord2D => {
    const existingNode = host.findNodeNear(pt[0], pt[1], snapTol);
    if (existingNode) return [existingNode.x, existingNode.y];

    for (const edge of Array.from(host.edges.values())) {
      const poly = host.getEdgePolyline(edge.id);
      for (let i = 0; i < poly.length - 1; i++) {
        const proj = pointToSegmentDist(
          pt[0],
          pt[1],
          poly[i][0],
          poly[i][1],
          poly[i + 1][0],
          poly[i + 1][1],
        );
        if (proj.dist <= snapTol) {
          const splitRes = splitEdgeAtOp(host, edge.id, proj.x, proj.y, snapTol);
          if (splitRes) {
            const n = host.nodes.get(splitRes.nodeId);
            if (n) return [n.x, n.y];
          }
        }
      }
    }
    return pt;
  };

  const isClosedInput =
    verts.length >= 3 &&
    dist2D(verts[0][0], verts[0][1], verts[verts.length - 1][0], verts[verts.length - 1][1]) <=
      snapTol;
  if (isClosedInput) {
    const p0 = snapVertexToGraph(verts[0]);
    verts[0] = p0;
    verts[verts.length - 1] = p0;
    if (autoIntersect) {
      for (let i = 1; i < verts.length - 1; i++) {
        verts[i] = snapVertexToGraph(verts[i]);
      }
    }
  } else {
    verts[0] = snapVertexToGraph(verts[0]);
    verts[verts.length - 1] = snapVertexToGraph(verts[verts.length - 1]);
    if (autoIntersect) {
      for (let i = 1; i < verts.length - 1; i++) {
        verts[i] = snapVertexToGraph(verts[i]);
      }
    }
  }

  // Also split existing edges at segment intersections AND split incoming polyline at all existing nodes
  if (autoIntersect) {
    const crossingsToSplit: Array<{ edgeId: string; x: number; y: number }> = [];
    const newSegSplits: Map<number, Array<{ t: number; x: number; y: number }>> = new Map();

    for (let si = 0; si < verts.length - 1; si++) {
      const a = verts[si];
      const b = verts[si + 1];
      const rx = b[0] - a[0];
      const ry = b[1] - a[1];

      for (const edge of host.edges.values()) {
        const poly = host.getEdgePolyline(edge.id);
        for (let ei = 0; ei < poly.length - 1; ei++) {
          const c = poly[ei];
          const d = poly[ei + 1];
          const sx = d[0] - c[0];
          const sy = d[1] - c[1];
          const cross = rx * sy - ry * sx;
          if (Math.abs(cross) <= 1e-12) continue;
          const qx = c[0] - a[0];
          const qy = c[1] - a[1];
          const ta = (qx * sy - qy * sx) / cross;
          const tb = (qx * ry - qy * rx) / cross;
          if (ta > 1e-6 && ta < 1 - 1e-6 && tb > 1e-6 && tb < 1 - 1e-6) {
            const ix = a[0] + ta * rx;
            const iy = a[1] + ta * ry;
            crossingsToSplit.push({ edgeId: edge.id, x: ix, y: iy });
            const list = newSegSplits.get(si) ?? [];
            list.push({ t: ta, x: ix, y: iy });
            newSegSplits.set(si, list);
          }
        }
      }
    }

    for (const cross of crossingsToSplit) {
      // Re-locate current edge containing (x, y) since earlier splits may have subdivided it
      for (const edge of Array.from(host.edges.values())) {
        const poly = host.getEdgePolyline(edge.id);
        const nearSeg = poly.some((_, idx) => {
          if (idx >= poly.length - 1) return false;
          return (
            pointToSegmentDist(
              cross.x,
              cross.y,
              poly[idx][0],
              poly[idx][1],
              poly[idx + 1][0],
              poly[idx + 1][1],
            ).dist <= snapTol
          );
        });
        if (nearSeg) {
          splitEdgeAtOp(host, edge.id, cross.x, cross.y, snapTol);
          break;
        }
      }
    }

    // Split incoming segments at every existing graph node lying on any segment (prevents T-junctions & duplicates)
    const splitAtVertex = new Set<number>();
    for (const node of host.nodes.values()) {
      for (let si = 0; si < verts.length - 1; si++) {
        const a = verts[si];
        const b = verts[si + 1];
        const proj = pointToSegmentDist(node.x, node.y, a[0], a[1], b[0], b[1]);
        if (proj.dist > snapTol) continue;
        const dStart = dist2D(node.x, node.y, a[0], a[1]);
        const dEnd = dist2D(node.x, node.y, b[0], b[1]);
        if (dStart <= snapTol) {
          if (si > 0) splitAtVertex.add(si);
          continue;
        }
        if (dEnd <= snapTol) {
          if (si + 1 < verts.length - 1) splitAtVertex.add(si + 1);
          continue;
        }
        const list = newSegSplits.get(si) ?? [];
        const dup = list.some((s) => dist2D(s.x, s.y, node.x, node.y) <= snapTol);
        if (!dup) {
          list.push({ t: proj.t, x: node.x, y: node.y });
          newSegSplits.set(si, list);
        }
      }
    }

    // Split incoming polyline into chains separated at crossing/existing nodes
    const rebuiltChains: Coord2D[][] = [];
    let currentChain: Coord2D[] = [verts[0]];
    for (let si = 0; si < verts.length - 1; si++) {
      const splits = (newSegSplits.get(si) ?? []).sort((p, q) => p.t - q.t);
      for (const sp of splits) {
        if (
          dist2D(
            currentChain[currentChain.length - 1][0],
            currentChain[currentChain.length - 1][1],
            sp.x,
            sp.y,
          ) > snapTol
        ) {
          currentChain.push([sp.x, sp.y]);
        }
        if (currentChain.length >= 2) {
          rebuiltChains.push(currentChain);
        }
        currentChain = [[sp.x, sp.y]];
      }
      const nextPt = verts[si + 1];
      if (
        dist2D(
          currentChain[currentChain.length - 1][0],
          currentChain[currentChain.length - 1][1],
          nextPt[0],
          nextPt[1],
        ) > 1e-9
      ) {
        currentChain.push(nextPt);
      }
      if (splitAtVertex.has(si + 1) && currentChain.length >= 2) {
        rebuiltChains.push(currentChain);
        currentChain = [nextPt];
      }
    }
    if (currentChain.length >= 2) {
      rebuiltChains.push(currentChain);
    }

    // If closed ring started at an arbitrary vertex (not an existing node) and was split at nodes,
    // merge the wrap-around last chain with the first chain so we don't invent a spurious node at verts[0].
    if (
      isClosedInput &&
      rebuiltChains.length >= 2 &&
      !host.findNodeNear(verts[0][0], verts[0][1], snapTol)
    ) {
      const firstChain = rebuiltChains[0];
      const lastChain = rebuiltChains[rebuiltChains.length - 1];
      const mergedWrap: Coord2D[] = [...lastChain.slice(0, -1), ...firstChain];
      rebuiltChains.splice(0, 1, mergedWrap);
      rebuiltChains.pop();
    }

    return commitEdgeChains(host, rebuiltChains, roles, properties, snapTol);
  }

  return commitEdgeChains(host, [verts], roles, properties, snapTol);
}

export function moveNodeOp(
  host: PlanarGraphHost,
  nodeId: string,
  newX: number,
  newY: number,
): boolean {
  const node = host.nodes.get(nodeId);
  if (!node) return false;
  node.x = newX;
  node.y = newY;

  const affectedEdgeIds = new Set<string>();
  for (const edge of host.edges.values()) {
    if (edge.from === nodeId) {
      edge.vertices[0] = [newX, newY];
      affectedEdgeIds.add(edge.id);
    }
    if (edge.to === nodeId) {
      edge.vertices[edge.vertices.length - 1] = [newX, newY];
      affectedEdgeIds.add(edge.id);
    }
  }

  for (const face of host.faces.values()) {
    if (face.edgeIds.some((eid) => affectedEdgeIds.has(eid))) {
      host.syncFaceRingsFromEdges(face);
    }
  }
  return true;
}

export function moveEdgeVertexOp(
  host: PlanarGraphHost,
  edgeId: string,
  vertexIndex: number,
  newX: number,
  newY: number,
): boolean {
  const edge = host.edges.get(edgeId);
  if (!edge || vertexIndex < 0 || vertexIndex >= edge.vertices.length) return false;
  if (vertexIndex === 0) return moveNodeOp(host, edge.from, newX, newY);
  if (vertexIndex === edge.vertices.length - 1) return moveNodeOp(host, edge.to, newX, newY);

  edge.vertices[vertexIndex] = [newX, newY];
  for (const face of host.faces.values()) {
    if (face.edgeIds.includes(edgeId)) {
      host.syncFaceRingsFromEdges(face);
    }
  }
  return true;
}

export function insertVertexOnEdgeOp(
  host: PlanarGraphHost,
  edgeId: string,
  pt: Coord2D,
): number | null {
  const edge = host.edges.get(edgeId);
  if (!edge) return null;
  const poly = host.getEdgePolyline(edgeId);
  let bestIdx = -1;
  let bestDist = Infinity;
  let bestPt: Coord2D = pt;
  for (let i = 0; i < poly.length - 1; i++) {
    const proj = pointToSegmentDist(
      pt[0],
      pt[1],
      poly[i][0],
      poly[i][1],
      poly[i + 1][0],
      poly[i + 1][1],
    );
    if (proj.dist < bestDist) {
      bestDist = proj.dist;
      bestIdx = i;
      bestPt = [proj.x, proj.y];
    }
  }
  if (bestIdx < 0) return null;
  const insertAt = bestIdx + 1;
  edge.vertices = [
    ...poly.slice(0, insertAt),
    [bestPt[0], bestPt[1]],
    ...poly.slice(insertAt),
  ];
  for (const face of host.faces.values()) {
    if (face.edgeIds.includes(edgeId)) {
      host.syncFaceRingsFromEdges(face);
    }
  }
  return insertAt;
}

export function removeVertexFromEdgeOp(
  host: PlanarGraphHost,
  edgeId: string,
  vertexIndex: number,
): boolean {
  const edge = host.edges.get(edgeId);
  if (!edge) return false;
  const poly = host.getEdgePolyline(edgeId);
  if (vertexIndex > 0 && vertexIndex < poly.length - 1) {
    if (poly.length <= 2) return false;
    edge.vertices = poly.filter((_, idx) => idx !== vertexIndex);
    for (const face of host.faces.values()) {
      if (face.edgeIds.includes(edgeId)) {
        host.syncFaceRingsFromEdges(face);
      }
    }
    return true;
  }

  // If vertex is a degree-2 node between two edges of matching roles, merge them and delete the node
  const nodeId = vertexIndex === 0 ? edge.from : edge.to;
  const connected = host.edgesConnectedToNode(nodeId);
  if (connected.length !== 2) return false;
  const [e1, e2] = connected;
  if (e1.id === e2.id) return false;

  const p1 = host.getEdgePolyline(e1.id);
  const p2 = host.getEdgePolyline(e2.id);
  const other1 = e1.from === nodeId ? e1.to : e1.from;
  const other2 = e2.from === nodeId ? e2.to : e2.from;
  if (other1 === other2) return false;

  const seg1 = e1.to === nodeId ? p1 : [...p1].reverse();
  const seg2 = e2.from === nodeId ? p2 : [...p2].reverse();
  const mergedVerts = [...seg1.slice(0, -1), ...seg2];
  if (mergedVerts.length < 2) return false;

  const mergedProvs = [
    ...(e1.lineProvisions ?? (hasLineProvisionProps(e1.properties) ? [e1.properties] : [])),
    ...(e2.lineProvisions ?? (hasLineProvisionProps(e2.properties) ? [e2.properties] : [])),
  ];
  const dedupedProvs: FeatureProperties[] = [];
  const seenKeys = new Set<string>();
  for (const pr of mergedProvs) {
    const k = lineProvisionMatchKey(pr);
    if (!seenKeys.has(k)) {
      seenKeys.add(k);
      dedupedProvs.push(cloneProps(pr));
    }
  }

  const merged: GraphEdge = {
    id: host.genId('e'),
    from: other1,
    to: other2,
    vertices: mergedVerts,
    roles: Array.from(new Set([...e1.roles, ...e2.roles])),
    properties: dedupedProvs.length > 0 ? cloneProps(dedupedProvs[0]) : cloneProps(e1.properties),
    ...(dedupedProvs.length > 0 ? { lineProvisions: dedupedProvs } : {}),
  };
  host.edges.delete(e1.id);
  host.edges.delete(e2.id);
  host.nodes.delete(nodeId);
  host.edges.set(merged.id, merged);

  for (const face of host.faces.values()) {
    if (!face.edgeIds.includes(e1.id) && !face.edgeIds.includes(e2.id)) continue;
    const collapse = (loop: readonly string[]): string[] => {
      const out: string[] = [];
      for (const eid of loop) {
        if (eid === e1.id || eid === e2.id) {
          if (out[out.length - 1] !== merged.id) out.push(merged.id);
        } else {
          out.push(eid);
        }
      }
      return out;
    };
    face.outerEdgeIds = collapse(face.outerEdgeIds);
    face.holeEdgeIds = face.holeEdgeIds.map(collapse);
    face.edgeIds = Array.from(
      new Set([...face.outerEdgeIds, ...face.holeEdgeIds.flat()]),
    );
    host.syncFaceRingsFromEdges(face);
  }
  return true;
}

export function deleteEdgeOp(host: PlanarGraphHost, edgeId: string): boolean {
  const edge = host.edges.get(edgeId);
  if (!edge) return false;
  host.edges.delete(edgeId);

  for (const [fid, face] of Array.from(host.faces.entries())) {
    if (face.edgeIds.includes(edgeId)) {
      host.faces.delete(fid);
    }
  }

  for (const nid of [edge.from, edge.to]) {
    if (host.edgesConnectedToNode(nid).length === 0) {
      host.nodes.delete(nid);
    }
  }
  return true;
}
