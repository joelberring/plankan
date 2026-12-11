import type { MultiPolygon as PcMultiPolygon } from 'polygon-clipping';
import RBush from 'rbush';
import type { Coord2D, EngineFeature, PlanLayersMap } from '../types';
import {
  closestPointOnSegment,
  collectCoordsFromGeometry,
  dist,
  mapCoordsInGeometry,
  pointInOrOnMultiPolygon,
  toPcMultiPolygon,
} from './geomHelpers';
import type { NodeClusterItem, SegItem } from './types';

export function clipLineSegmentsToMultiPolygon(
  lines: readonly (readonly Coord2D[])[],
  mp: PcMultiPolygon,
): { readonly clipped: Coord2D[][]; readonly modified: boolean } {
  const out: Coord2D[][] = [];
  let modified = false;

  for (const line of lines) {
    if (line.length < 2) {
      if (line.length > 0) modified = true;
      continue;
    }
    let activeChain: Coord2D[] = [];

    const flushChain = (): void => {
      if (activeChain.length >= 2) {
        let len = 0;
        for (let k = 0; k < activeChain.length - 1; k++) {
          len += dist(activeChain[k][0], activeChain[k][1], activeChain[k + 1][0], activeChain[k + 1][1]);
        }
        if (len > 1e-4) {
          out.push(activeChain);
        }
      }
      activeChain = [];
    };

    for (let i = 0; i < line.length - 1; i++) {
      const ax = line[i][0];
      const ay = line[i][1];
      const bx = line[i + 1][0];
      const by = line[i + 1][1];
      const rx = bx - ax;
      const ry = by - ay;
      const segLen = Math.hypot(rx, ry);
      if (segLen <= 1e-9) continue;

      const tValues: number[] = [0, 1];
      for (const poly of mp) {
        for (const ring of poly) {
          for (let k = 0; k < ring.length - 1; k++) {
            const cx = ring[k][0];
            const cy = ring[k][1];
            const dx = ring[k + 1][0];
            const dy = ring[k + 1][1];
            const sx = dx - cx;
            const sy = dy - cy;
            const denom = rx * sy - ry * sx;
            const qx = cx - ax;
            const qy = cy - ay;
            if (Math.abs(denom) > 1e-12) {
              const t = (qx * sy - qy * sx) / denom;
              const u = (qx * ry - qy * rx) / denom;
              if (t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) {
                tValues.push(t);
              }
            } else {
              const lenSq = rx * rx + ry * ry;
              for (const [px, py] of [[cx, cy], [dx, dy]] as const) {
                const tProj = ((px - ax) * rx + (py - ay) * ry) / lenSq;
                if (tProj > 1e-9 && tProj < 1 - 1e-9) {
                  const perp = Math.abs((px - ax) * ry - (py - ay) * rx) / segLen;
                  if (perp <= 1e-7) tValues.push(tProj);
                }
              }
            }
          }
        }
      }

      tValues.sort((u, v) => u - v);
      const uniqT: number[] = [tValues[0]];
      for (let ti = 1; ti < tValues.length; ti++) {
        if (tValues[ti] - uniqT[uniqT.length - 1] > 1e-9) {
          uniqT.push(tValues[ti]);
        }
      }

      for (let ti = 0; ti < uniqT.length - 1; ti++) {
        const t0 = uniqT[ti];
        const t1 = uniqT[ti + 1];
        if (segLen * (t1 - t0) <= 1e-6) continue;
        const tMid = 0.5 * (t0 + t1);
        const mx = ax + tMid * rx;
        const my = ay + tMid * ry;
        if (pointInOrOnMultiPolygon(mx, my, mp, 1e-4)) {
          const p0: Coord2D = [ax + t0 * rx, ay + t0 * ry];
          const p1: Coord2D = [ax + t1 * rx, ay + t1 * ry];
          if (activeChain.length === 0) {
            activeChain.push(p0, p1);
          } else {
            const last = activeChain[activeChain.length - 1];
            if (dist(last[0], last[1], p0[0], p0[1]) <= 1e-5) {
              activeChain.push(p1);
            } else {
              flushChain();
              activeChain.push(p0, p1);
            }
          }
        } else {
          modified = true;
          flushChain();
        }
      }
    }
    flushChain();
  }

  return { clipped: out, modified };
}

export function snapVerticesAndSegments(layers: PlanLayersMap, snapGapTolM: number): number {
  if (snapGapTolM <= 0) return 0;

  let snappedNodes = 0;
  const clusterTree = new RBush<NodeClusterItem>();

  const registerLayerVertices = (feats: readonly EngineFeature[], isPlan: boolean): void => {
    const pts: Coord2D[] = [];
    for (const f of feats) collectCoordsFromGeometry(f.geometry, pts);
    for (const [x, y] of pts) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const cands = clusterTree.search({
        minX: x - snapGapTolM,
        minY: y - snapGapTolM,
        maxX: x + snapGapTolM,
        maxY: y + snapGapTolM,
      });
      let found = false;
      for (const c of cands) {
        if (dist(x, y, c.x, c.y) <= snapGapTolM) {
          found = true;
          break;
        }
      }
      if (!found) {
        clusterTree.insert({ minX: x, minY: y, maxX: x, maxY: y, x, y, isPlan });
      }
    }
  };

  registerLayerVertices(layers.planomrade, true);
  registerLayerVertices(layers.anvandningsomrade, false);
  registerLayerVertices(layers.egenskapsomrade, false);
  registerLayerVertices(layers.egenskapslinje, false);
  registerLayerVertices(layers.egenskapspunkt, false);
  registerLayerVertices(layers.administrativ_bestammelse, false);

  const snapToCluster = (x: number, y: number, selfIsPlan: boolean): Coord2D => {
    const cands = clusterTree.search({
      minX: x - snapGapTolM,
      minY: y - snapGapTolM,
      maxX: x + snapGapTolM,
      maxY: y + snapGapTolM,
    });
    let bestPlan: NodeClusterItem | null = null;
    let bestPlanD = snapGapTolM + 1e-12;
    let bestOther: NodeClusterItem | null = null;
    let bestOtherD = snapGapTolM + 1e-12;
    for (const c of cands) {
      const d = dist(x, y, c.x, c.y);
      if (d > snapGapTolM) continue;
      if (c.isPlan) {
        if (d < bestPlanD) {
          bestPlanD = d;
          bestPlan = c;
        }
      } else if (!selfIsPlan && d < bestOtherD) {
        bestOtherD = d;
        bestOther = c;
      }
    }
    const best = bestPlan ?? bestOther;
    const bestD = bestPlan ? bestPlanD : bestOtherD;
    if (best && bestD > 1e-9) {
      snappedNodes += 1;
      return [best.x, best.y];
    }
    return best ? [best.x, best.y] : [x, y];
  };

  const applyVertexSnap = (feats: EngineFeature[], selfIsPlan: boolean): void => {
    for (let i = 0; i < feats.length; i++) {
      if (!feats[i].geometry) continue;
      feats[i] = {
        ...feats[i],
        geometry: mapCoordsInGeometry(feats[i].geometry, (x, y) => snapToCluster(x, y, selfIsPlan)),
      };
    }
  };

  applyVertexSnap(layers.planomrade, true);
  applyVertexSnap(layers.anvandningsomrade, false);
  applyVertexSnap(layers.egenskapsomrade, false);
  applyVertexSnap(layers.egenskapslinje, false);
  applyVertexSnap(layers.egenskapspunkt, false);
  applyVertexSnap(layers.administrativ_bestammelse, false);

  // Segment projection snap onto planomrade & anvandningsomrade boundaries
  const segTree = new RBush<SegItem>();
  const addPolygonSegs = (
    feats: readonly EngineFeature[],
    isPlan: boolean,
    layerTag: string,
  ): void => {
    for (let fi = 0; fi < feats.length; fi++) {
      const sourceKey = `${layerTag}:${fi}`;
      for (const poly of toPcMultiPolygon(feats[fi].geometry)) {
        for (const ring of poly) {
          for (let i = 0; i < ring.length - 1; i++) {
            const ax = ring[i][0];
            const ay = ring[i][1];
            const bx = ring[i + 1][0];
            const by = ring[i + 1][1];
            if (dist(ax, ay, bx, by) <= 1e-9) continue;
            segTree.insert({
              minX: Math.min(ax, bx),
              minY: Math.min(ay, by),
              maxX: Math.max(ax, bx),
              maxY: Math.max(ay, by),
              ax,
              ay,
              bx,
              by,
              isPlan,
              sourceKey,
            });
          }
        }
      }
    }
  };
  addPolygonSegs(layers.planomrade, true, 'plan');
  addPolygonSegs(layers.anvandningsomrade, false, 'anv');

  const snapToSeg = (x: number, y: number, currentSourceKey: string): Coord2D => {
    const cands = segTree.search({
      minX: x - snapGapTolM,
      minY: y - snapGapTolM,
      maxX: x + snapGapTolM,
      maxY: y + snapGapTolM,
    });
    let bestPlan: { dist: number; x: number; y: number } | null = null;
    let bestOther: { dist: number; x: number; y: number } | null = null;
    let onOtherBoundary = false;

    for (const s of cands) {
      if (!s.isPlan && s.sourceKey === currentSourceKey) {
        continue; // Never short-circuit on own segments
      }
      const res = closestPointOnSegment(x, y, s.ax, s.ay, s.bx, s.by);
      if (s.isPlan) {
        if (res.dist <= 1e-9) {
          return [x, y]; // Already exact on planomrade boundary
        }
        if (res.dist <= snapGapTolM) {
          if (!bestPlan || res.dist < bestPlan.dist) bestPlan = res;
        }
      } else {
        if (dist(x, y, s.ax, s.ay) <= 1e-9 || dist(x, y, s.bx, s.by) <= 1e-9 || res.dist <= 1e-9) {
          onOtherBoundary = true;
          continue;
        }
        if (res.dist <= snapGapTolM) {
          if (!bestOther || res.dist < bestOther.dist) bestOther = res;
        }
      }
    }
    const chosen = bestPlan ?? (onOtherBoundary ? null : bestOther);
    if (chosen) {
      snappedNodes += 1;
      return [chosen.x, chosen.y];
    }
    return [x, y];
  };

  const applySegSnap = (feats: EngineFeature[], layerTag: string): void => {
    for (let i = 0; i < feats.length; i++) {
      if (!feats[i].geometry) continue;
      const sourceKey = `${layerTag}:${i}`;
      feats[i] = {
        ...feats[i],
        geometry: mapCoordsInGeometry(feats[i].geometry, (x, y) => snapToSeg(x, y, sourceKey)),
      };
    }
  };

  applySegSnap(layers.anvandningsomrade, 'anv');
  applySegSnap(layers.egenskapsomrade, 'eg');
  applySegSnap(layers.egenskapslinje, 'egl');
  applySegSnap(layers.egenskapspunkt, 'egp');
  applySegSnap(layers.administrativ_bestammelse, 'adm');

  return snappedNodes;
}
