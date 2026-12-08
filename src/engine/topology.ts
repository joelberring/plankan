/**
 * Planar graph CAD topology engine (`PlanarGraph`) in float64 SWEREF 99 meters.
 *
 * Planar noding & cycle polygonization (`nodeSegments`, `polygonizeCycles`) adapted from
 * O-Tid (`github.com/joelberring/otid @ c6f5ef58f8c4adc9ffede75917c770ccf2454b8a`, MIT):
 * `packages/map-revision/src/faces/node.ts` and `polygonize.ts`.
 */

import { BoverketCatalog } from './catalog';
import { applySyncedPlanbestammelser } from './schema';
import type {
  Coord2D,
  EngineFeature,
  EngineGeometry,
  FeatureProperties,
  MultiPolygon2D,
  PlanLayersMap,
  PlanMetadata,
  PlanProject,
  Polygon2D,
  PropertyScalar,
  Ring2D,
} from './types';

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

const MAX_GRID = 1024;

export function dist2D(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

export function pointToSegmentDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { readonly dist: number; readonly t: number; readonly x: number; readonly y: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq <= 1e-18 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const x = ax + t * dx;
  const y = ay + t * dy;
  return { dist: Math.hypot(px - x, py - y), t, x, y };
}

export function signedRingArea(ring: readonly Coord2D[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum * 0.5;
}

export function ensureClosedRing(pts: readonly Coord2D[]): Coord2D[] {
  if (pts.length === 0) return [];
  const out: Coord2D[] = [];
  for (const pt of pts) {
    const prev = out[out.length - 1];
    if (!prev || dist2D(prev[0], prev[1], pt[0], pt[1]) > 1e-12) {
      out.push([pt[0], pt[1]]);
    }
  }
  if (out.length >= 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (dist2D(first[0], first[1], last[0], last[1]) > 1e-12) {
      out.push([first[0], first[1]]);
    } else {
      out[out.length - 1] = [first[0], first[1]];
    }
  }
  return out;
}

export function ensureOpenRing(pts: readonly Coord2D[]): Coord2D[] {
  const out = pts.map(([x, y]): Coord2D => [x, y]);
  while (
    out.length >= 2 &&
    dist2D(out[0][0], out[0][1], out[out.length - 1][0], out[out.length - 1][1]) <= 1e-12
  ) {
    out.pop();
  }
  return out;
}

export function ensureCCWRing(pts: readonly Coord2D[]): Coord2D[] {
  const open = ensureOpenRing(pts);
  if (open.length < 3) return ensureClosedRing(open);
  if (signedRingArea(open) < 0) open.reverse();
  return ensureClosedRing(open);
}

export function ensureCWRing(pts: readonly Coord2D[]): Coord2D[] {
  const open = ensureOpenRing(pts);
  if (open.length < 3) return ensureClosedRing(open);
  if (signedRingArea(open) > 0) open.reverse();
  return ensureClosedRing(open);
}

export function pointInRing2D(px: number, py: number, ring: readonly Coord2D[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i++) {
    const ax = ring[i][0];
    const ay = ring[i][1];
    const bx = ring[j][0];
    const by = ring[j][1];
    if ((ay > py) !== (by > py) && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) {
      inside = !inside;
    }
  }
  return inside;
}

export function pointInFace2D(
  px: number,
  py: number,
  outer: readonly Coord2D[],
  holes: readonly (readonly Coord2D[])[],
): boolean {
  if (!pointInRing2D(px, py, outer)) return false;
  for (const h of holes) {
    if (pointInRing2D(px, py, h)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// O-Tid planar noding & cycle polygonization (float64 SWEREF meters)
// ---------------------------------------------------------------------------

function createNodeIndex(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  snap: number,
) {
  const safeSnap = Math.max(1e-9, snap);
  const cell = Math.max(safeSnap, (Math.max(maxX - minX, maxY - minY) + 4 * safeSnap) / 3e7);
  const width = Math.ceil((maxY - minY) / cell) + 5;
  const cells = new Map<number, number[]>();
  const xs: number[] = [];
  const ys: number[] = [];
  const limit = safeSnap * safeSnap;

  return {
    xs,
    ys,
    get(x: number, y: number): number {
      const ix = Math.floor((x - minX) / cell) + 1;
      const iy = Math.floor((y - minY) / cell) + 1;
      let best = -1;
      let bestDist = limit;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const list = cells.get((ix + dx) * width + iy + dy);
          if (!list) continue;
          for (const node of list) {
            const d2 = (xs[node] - x) ** 2 + (ys[node] - y) ** 2;
            if (d2 <= bestDist) {
              best = node;
              bestDist = d2;
            }
          }
        }
      }
      if (best >= 0) return best;
      const node = xs.length;
      xs.push(x);
      ys.push(y);
      const key = ix * width + iy;
      const list = cells.get(key);
      if (list) list.push(node);
      else cells.set(key, [node]);
      return node;
    },
  };
}

function touchAt(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  snap: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t =
    lenSq === 0
      ? 0
      : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const ox = ax + t * dx - px;
  const oy = ay + t * dy - py;
  return ox * ox + oy * oy <= snap * snap ? t : -1;
}

export function nodeSegments(
  segments: readonly PlanarSegment[],
  snap: number = GEOM_TOL_M,
): NodedGraph {
  const count = segments.length;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const boxes = new Float64Array(count * 4);

  segments.forEach((seg, idx) => {
    const x0 = Math.min(seg.ax, seg.bx) - snap;
    const y0 = Math.min(seg.ay, seg.by) - snap;
    const x1 = Math.max(seg.ax, seg.bx) + snap;
    const y1 = Math.max(seg.ay, seg.by) + snap;
    boxes.set([x0, y0, x1, y1], idx * 4);
    if (x0 < minX) minX = x0;
    if (y0 < minY) minY = y0;
    if (x1 > maxX) maxX = x1;
    if (y1 > maxY) maxY = y1;
  });

  const nodes = createNodeIndex(
    count ? minX : 0,
    count ? minY : 0,
    count ? maxX : 0,
    count ? maxY : 0,
    snap,
  );
  if (count === 0) {
    return { xs: nodes.xs, ys: nodes.ys, edges: [] };
  }

  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const cell = Math.max(
    Math.sqrt(Math.max(spanX * spanY, 1e-12) / count) * 2,
    Math.max(spanX, spanY) / MAX_GRID,
    Math.max(snap, 1e-6) * 4,
  );
  const cols = Math.max(1, Math.ceil(spanX / cell));
  const rows = Math.max(1, Math.ceil(spanY / cell));
  const col = (x: number): number => Math.max(0, Math.min(cols - 1, Math.floor((x - minX) / cell)));
  const row = (y: number): number => Math.max(0, Math.min(rows - 1, Math.floor((y - minY) / cell)));
  const grid: (number[] | undefined)[] = new Array<number[] | undefined>(cols * rows);

  for (let i = 0; i < count; i++) {
    const c0 = col(boxes[i * 4]);
    const c1 = col(boxes[i * 4 + 2]);
    const r0 = row(boxes[i * 4 + 1]);
    const r1 = row(boxes[i * 4 + 3]);
    for (let c = c0; c <= c1; c++) {
      for (let r = r0; r <= r1; r++) {
        (grid[r * cols + c] ??= []).push(i);
      }
    }
  }

  const splits: (number[] | undefined)[] = new Array<number[] | undefined>(count);
  const split = (idx: number, t: number, x: number, y: number): void => {
    (splits[idx] ??= []).push(t, x, y);
  };

  for (let key = 0; key < grid.length; key++) {
    const list = grid[key];
    if (!list || list.length < 2) continue;
    const c = key % cols;
    const r = (key - c) / cols;

    for (let first = 0; first < list.length; first++) {
      const i = list[first];
      const a = segments[i];
      for (let second = first + 1; second < list.length; second++) {
        const j = list[second];
        const x0 = Math.max(boxes[i * 4], boxes[j * 4]);
        const y0 = Math.max(boxes[i * 4 + 1], boxes[j * 4 + 1]);
        if (
          x0 > Math.min(boxes[i * 4 + 2], boxes[j * 4 + 2]) ||
          y0 > Math.min(boxes[i * 4 + 3], boxes[j * 4 + 3])
        ) {
          continue;
        }
        if (col(x0) !== c || row(y0) !== r) continue;
        const b = segments[j];

        let touched = false;
        let t = touchAt(b.ax, b.ay, a.ax, a.ay, a.bx, a.by, snap);
        if (t >= 0) {
          split(i, t, b.ax, b.ay);
          touched = true;
        }
        t = touchAt(b.bx, b.by, a.ax, a.ay, a.bx, a.by, snap);
        if (t >= 0) {
          split(i, t, b.bx, b.by);
          touched = true;
        }
        t = touchAt(a.ax, a.ay, b.ax, b.ay, b.bx, b.by, snap);
        if (t >= 0) {
          split(j, t, a.ax, a.ay);
          touched = true;
        }
        t = touchAt(a.bx, a.by, b.ax, b.ay, b.bx, b.by, snap);
        if (t >= 0) {
          split(j, t, a.bx, a.by);
          touched = true;
        }
        if (touched) continue;

        const rx = a.bx - a.ax;
        const ry = a.by - a.ay;
        const sx = b.bx - b.ax;
        const sy = b.by - b.ay;
        const cross = rx * sy - ry * sx;
        if (Math.abs(cross) < 1e-12) continue;
        const qx = b.ax - a.ax;
        const qy = b.ay - a.ay;
        const ta = (qx * sy - qy * sx) / cross;
        const tb = (qx * ry - qy * rx) / cross;
        if (ta <= 0 || ta >= 1 || tb <= 0 || tb >= 1) continue;
        const ix = a.ax + ta * rx;
        const iy = a.ay + ta * ry;
        split(i, ta, ix, iy);
        split(j, tb, ix, iy);
      }
    }
  }

  const edges: NodedEdge[] = [];
  const byPair = new Map<number, Map<number, NodedEdge>>();
  const addNodedEdge = (u: number, v: number, seg: PlanarSegment): void => {
    if (u === v) return;
    const low = Math.min(u, v);
    const high = Math.max(u, v);
    let rowMap = byPair.get(low);
    if (!rowMap) {
      rowMap = new Map();
      byPair.set(low, rowMap);
    }
    const known = rowMap.get(high);
    if (!known) {
      const edge: NodedEdge = {
        u: low,
        v: high,
        sources: seg.sources,
        closure: seg.closure,
        bridge: seg.bridge,
      };
      rowMap.set(high, edge);
      edges.push(edge);
      return;
    }
    known.closure = known.closure && seg.closure;
    if (!known.closure || seg.bridge === undefined) known.bridge = undefined;
    if (seg.sources.some((s) => !known.sources.includes(s))) {
      known.sources = Array.from(new Set([...known.sources, ...seg.sources]));
    }
  };

  segments.forEach((seg, idx) => {
    const start = nodes.get(seg.ax, seg.ay);
    const end = nodes.get(seg.bx, seg.by);
    const list = splits[idx];
    if (!list) {
      addNodedEdge(start, end, seg);
      return;
    }
    const order = Array.from({ length: list.length / 3 }, (_, at) => at * 3).sort(
      (p, q) => list[p] - list[q],
    );
    let prev = start;
    for (const at of order) {
      const node = nodes.get(list[at + 1], list[at + 2]);
      addNodedEdge(prev, node, seg);
      prev = node;
    }
    addNodedEdge(prev, end, seg);
  });

  return { xs: nodes.xs, ys: nodes.ys, edges };
}

export function graphAdjacency(graph: NodedGraph): number[][] {
  const out: number[][] = graph.xs.map(() => []);
  graph.edges.forEach((edge, idx) => {
    out[edge.u].push(idx);
    out[edge.v].push(idx);
  });
  return out;
}

function traceHalfEdgeCycles(
  graph: NodedGraph,
  alive: Uint8Array,
): { cycles: PolygonCycle[]; cycleOf: Int32Array } {
  const { xs, ys, edges } = graph;
  const outgoing: number[][] = xs.map(() => []);
  edges.forEach((edge, idx) => {
    if (alive[idx]) {
      outgoing[edge.u].push(idx * 2);
      outgoing[edge.v].push(idx * 2 + 1);
    }
  });
  const tail = (half: number): number => (half % 2 === 0 ? edges[half >> 1].u : edges[half >> 1].v);
  const head = (half: number): number => (half % 2 === 0 ? edges[half >> 1].v : edges[half >> 1].u);
  const angle = new Float64Array(edges.length * 2);
  const place = new Int32Array(edges.length * 2);

  outgoing.forEach((list, node) => {
    for (const half of list) {
      angle[half] = Math.atan2(ys[head(half)] - ys[node], xs[head(half)] - xs[node]);
    }
    list.sort((a, b) => angle[a] - angle[b]);
    list.forEach((half, at) => {
      place[half] = at;
    });
  });

  const cycleOf = new Int32Array(edges.length * 2).fill(-1);
  const cycles: PolygonCycle[] = [];
  for (let start = 0; start < edges.length * 2; start++) {
    if (!alive[start >> 1] || cycleOf[start] >= 0) continue;
    const nodes: number[] = [];
    const used: number[] = [];
    let area = 0;
    for (let half = start; cycleOf[half] < 0; ) {
      cycleOf[half] = cycles.length;
      const from = tail(half);
      const to = head(half);
      nodes.push(from);
      used.push(half >> 1);
      area += xs[from] * ys[to] - xs[to] * ys[from];
      const list = outgoing[to];
      const twin = half ^ 1;
      half = list[(place[twin] + list.length - 1) % list.length];
    }
    cycles.push({ nodes, edges: used, area: area * 0.5 });
  }
  return { cycles, cycleOf };
}

function insideNodeRing(
  graph: NodedGraph,
  ring: readonly number[],
  x: number,
  y: number,
): boolean {
  const { xs, ys } = graph;
  let inside = false;
  for (let i = 0, prev = ring.length - 1; i < ring.length; prev = i, i++) {
    const ax = xs[ring[i]];
    const ay = ys[ring[i]];
    const bx = xs[ring[prev]];
    const by = ys[ring[prev]];
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) {
      inside = !inside;
    }
  }
  return inside;
}

export function polygonizeGraph(graph: NodedGraph): RawPolygonFace[] {
  const { xs, ys, edges } = graph;
  const alive = new Uint8Array(edges.length).fill(1);
  const degree = new Int32Array(xs.length);
  const around: number[][] = xs.map(() => []);

  edges.forEach((edge, idx) => {
    degree[edge.u] += 1;
    degree[edge.v] += 1;
    around[edge.u].push(idx);
    around[edge.v].push(idx);
  });

  const loose: number[] = [];
  for (let n = 0; n < xs.length; n++) {
    if (degree[n] === 1) loose.push(n);
  }
  while (loose.length > 0) {
    const node = loose.pop()!;
    if (degree[node] !== 1) continue;
    const idx = around[node].find((c) => alive[c] === 1);
    if (idx === undefined) continue;
    const edge = edges[idx];
    const other = edge.u === node ? edge.v : edge.u;
    alive[idx] = 0;
    degree[node] = 0;
    degree[other] -= 1;
    if (degree[other] === 1) loose.push(other);
  }

  let traced = traceHalfEdgeCycles(graph, alive);
  for (;;) {
    let bridges = 0;
    for (let idx = 0; idx < edges.length; idx++) {
      if (alive[idx] && traced.cycleOf[idx * 2] === traced.cycleOf[idx * 2 + 1]) {
        alive[idx] = 0;
        bridges += 1;
      }
    }
    if (bridges === 0) break;
    traced = traceHalfEdgeCycles(graph, alive);
  }

  const parent = Int32Array.from(xs, (_, n) => n);
  const find = (n: number): number => {
    let cur = n;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]];
      cur = parent[cur];
    }
    return cur;
  };
  edges.forEach((edge, idx) => {
    if (alive[idx]) parent[find(edge.u)] = find(edge.v);
  });

  const boxOf = (cycle: PolygonCycle) => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of cycle.nodes) {
      const x = xs[node];
      const y = ys[node];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return { minX, minY, maxX, maxY };
  };

  const outers = traced.cycles
    .filter((c) => c.area > 0)
    .sort((a, b) => a.area - b.area)
    .map((cycle) => ({
      outer: cycle,
      holes: [] as PolygonCycle[],
      box: boxOf(cycle),
      part: find(cycle.nodes[0]),
    }));

  for (const cycle of traced.cycles) {
    if (cycle.area >= 0) continue;
    const node = cycle.nodes[0];
    const x = xs[node];
    const y = ys[node];
    const part = find(node);
    const holeArea = -cycle.area;
    let lo = 0;
    let hi = outers.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (outers[mid].outer.area <= holeArea) lo = mid + 1;
      else hi = mid;
    }
    for (let idx = lo; idx < outers.length; idx++) {
      const face = outers[idx];
      if (
        face.part !== part &&
        x >= face.box.minX &&
        x <= face.box.maxX &&
        y >= face.box.minY &&
        y <= face.box.maxY &&
        insideNodeRing(graph, face.outer.nodes, x, y)
      ) {
        face.holes.push(cycle);
        break;
      }
    }
  }

  return outers.map(({ outer, holes }) => ({ outer, holes }));
}

// ---------------------------------------------------------------------------
// PlanarGraph editable CAD topology model
// ---------------------------------------------------------------------------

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

function cloneProps(p: FeatureProperties): FeatureProperties {
  return { ...p };
}

function hasLineProvisionProps(p: FeatureProperties): boolean {
  return Boolean(
    String(p['katalog_uuid'] ?? '').trim() ||
      String(p['formulering'] ?? '').trim() ||
      String(p['symbol_typ'] ?? '').trim() ||
      String(p['beteckning'] ?? '').trim(),
  );
}

export function lineProvisionMatchKey(props: FeatureProperties): string {
  const uuid = String(props['katalog_uuid'] ?? '').trim();
  const form = String(props['formulering'] ?? '').trim();
  const sym = String(props['symbol_typ'] ?? '').trim().toLowerCase();
  const bet = String(props['beteckning'] ?? '').trim();
  return `${uuid}\0${form}\0${sym}\0${bet}`;
}

function cloneRing(r: readonly Coord2D[]): Coord2D[] {
  return r.map(([x, y]): Coord2D => [x, y]);
}

function createUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  // Deterministic fallback pattern if crypto.randomUUID unavailable
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

export class PlanarGraph {
  public readonly nodes = new Map<string, GraphNode>();
  public readonly edges = new Map<string, GraphEdge>();
  public readonly faces = new Map<string, GraphFace>();
  public readonly points = new Map<string, GraphPointFeature>();
  public readonly adminFeatures = new Map<string, GraphAdminFeature>();
  public extraLayers: {
    illustration_linje: EngineFeature[];
    illustration_punkt: EngineFeature[];
    byggratt_3d: EngineFeature[];
  } = {
    illustration_linje: [],
    illustration_punkt: [],
    byggratt_3d: [],
  };
  private nextSeq = 1;

  private genId(prefix: string): string {
    const id = `${prefix}_${this.nextSeq}`;
    this.nextSeq += 1;
    return id;
  }

  public snapshot(): PlanarGraphSnapshot {
    return {
      nodes: Array.from(this.nodes.entries()).map(([k, n]) => [k, { ...n }]),
      edges: Array.from(this.edges.entries()).map(([k, e]) => [
        k,
        {
          id: e.id,
          from: e.from,
          to: e.to,
          vertices: cloneRing(e.vertices),
          roles: [...e.roles],
          properties: cloneProps(e.properties),
          ...(e.lineProvisions ? { lineProvisions: e.lineProvisions.map(cloneProps) } : {}),
        },
      ]),
      faces: Array.from(this.faces.entries()).map(([k, f]) => [
        k,
        {
          id: f.id,
          layer: f.layer,
          outer: cloneRing(f.outer),
          holes: f.holes.map(cloneRing),
          outerEdgeIds: [...f.outerEdgeIds],
          holeEdgeIds: f.holeEdgeIds.map((h) => [...h]),
          edgeIds: [...f.edgeIds],
          properties: cloneProps(f.properties),
        },
      ]),
      points: Array.from(this.points.entries()).map(([k, pt]) => [
        k,
        { ...pt, properties: cloneProps(pt.properties) },
      ]),
      adminFeatures: Array.from(this.adminFeatures.entries()).map(([k, af]) => [
        k,
        { ...af, properties: cloneProps(af.properties) },
      ]),
      extraLayers: {
        illustration_linje: this.extraLayers.illustration_linje.map((f) => ({
          ...f,
          properties: cloneProps(f.properties),
        })),
        illustration_punkt: this.extraLayers.illustration_punkt.map((f) => ({
          ...f,
          properties: cloneProps(f.properties),
        })),
        byggratt_3d: this.extraLayers.byggratt_3d.map((f) => ({
          ...f,
          properties: cloneProps(f.properties),
        })),
      },
      nextSeq: this.nextSeq,
    };
  }

  public restoreSnapshot(snap: PlanarGraphSnapshot): void {
    this.nodes.clear();
    for (const [k, n] of snap.nodes) this.nodes.set(k, { ...n });

    this.edges.clear();
    for (const [k, e] of snap.edges) {
      this.edges.set(k, {
        id: e.id,
        from: e.from,
        to: e.to,
        vertices: cloneRing(e.vertices),
        roles: [...e.roles],
        properties: cloneProps(e.properties),
        ...(e.lineProvisions ? { lineProvisions: e.lineProvisions.map(cloneProps) } : {}),
      });
    }

    this.faces.clear();
    for (const [k, f] of snap.faces) {
      this.faces.set(k, {
        id: f.id,
        layer: f.layer,
        outer: cloneRing(f.outer),
        holes: f.holes.map(cloneRing),
        outerEdgeIds: [...f.outerEdgeIds],
        holeEdgeIds: f.holeEdgeIds.map((h) => [...h]),
        edgeIds: [...f.edgeIds],
        properties: cloneProps(f.properties),
      });
    }

    this.points.clear();
    for (const [k, pt] of snap.points) {
      this.points.set(k, { ...pt, properties: cloneProps(pt.properties) });
    }

    this.adminFeatures.clear();
    for (const [k, af] of snap.adminFeatures) {
      this.adminFeatures.set(k, { ...af, properties: cloneProps(af.properties) });
    }

    this.extraLayers = {
      illustration_linje: snap.extraLayers.illustration_linje.map((f) => ({
        ...f,
        properties: cloneProps(f.properties),
      })),
      illustration_punkt: snap.extraLayers.illustration_punkt.map((f) => ({
        ...f,
        properties: cloneProps(f.properties),
      })),
      byggratt_3d: snap.extraLayers.byggratt_3d.map((f) => ({
        ...f,
        properties: cloneProps(f.properties),
      })),
    };
    this.nextSeq = snap.nextSeq;
  }

  public clone(): PlanarGraph {
    const copy = new PlanarGraph();
    copy.restoreSnapshot(this.snapshot());
    return copy;
  }

  public getEdgePolyline(edgeId: string): Coord2D[] {
    const edge = this.edges.get(edgeId);
    if (!edge) return [];
    const nFrom = this.nodes.get(edge.from);
    const nTo = this.nodes.get(edge.to);
    const verts = cloneRing(edge.vertices);
    if (verts.length === 0) {
      return nFrom && nTo ? [[nFrom.x, nFrom.y], [nTo.x, nTo.y]] : [];
    }
    if (nFrom) verts[0] = [nFrom.x, nFrom.y];
    if (nTo) verts[verts.length - 1] = [nTo.x, nTo.y];
    return verts;
  }

  public findNodeNear(x: number, y: number, tolM = GEOM_TOL_M): GraphNode | null {
    let best: GraphNode | null = null;
    let bestD = tolM;
    for (const node of this.nodes.values()) {
      const d = dist2D(node.x, node.y, x, y);
      if (d <= bestD) {
        bestD = d;
        best = node;
      }
    }
    return best;
  }

  public findOrCreateNode(x: number, y: number, tolM = 1e-6): GraphNode {
    const existing = this.findNodeNear(x, y, tolM);
    if (existing) return existing;
    const node: GraphNode = { id: this.genId('n'), x, y };
    this.nodes.set(node.id, node);
    return node;
  }

  public edgesConnectedToNode(nodeId: string): GraphEdge[] {
    const out: GraphEdge[] = [];
    for (const edge of this.edges.values()) {
      if (edge.from === nodeId || edge.to === nodeId) {
        out.push(edge);
      }
    }
    return out;
  }

  private replaceEdgeIdInFaces(oldEdgeId: string, newEdgeIds: readonly string[]): void {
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
        const firstEdge = this.edges.get(newEdgeIds[0]);
        const lastEdge = this.edges.get(newEdgeIds[newEdgeIds.length - 1]);
        const prevEdge = prevId !== oldEdgeId ? this.edges.get(prevId) : undefined;
        const nextEdge = nextId !== oldEdgeId ? this.edges.get(nextId) : undefined;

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

    for (const face of this.faces.values()) {
      if (!face.edgeIds.includes(oldEdgeId)) continue;
      face.outerEdgeIds = replaceInLoop(face.outerEdgeIds);
      face.holeEdgeIds = face.holeEdgeIds.map(replaceInLoop);
      face.edgeIds = Array.from(
        new Set([...face.outerEdgeIds, ...face.holeEdgeIds.flat()]),
      );
      this.syncFaceRingsFromEdges(face);
    }
  }

  private stitchLoop(edgeIds: readonly string[]): Coord2D[] | null {
    if (edgeIds.length === 0) return null;
    if (edgeIds.length === 1) {
      const poly = this.getEdgePolyline(edgeIds[0]);
      return poly.length >= 3 ? ensureClosedRing(poly) : null;
    }

    const e0 = this.edges.get(edgeIds[0]);
    const e1 = this.edges.get(edgeIds[1]);
    if (!e0 || !e1) return null;

    // Orient first edge so its end connects to e1
    let currentEndNode: string;
    const pts: Coord2D[] = [];
    const poly0 = this.getEdgePolyline(e0.id);
    if (e0.to === e1.from || e0.to === e1.to) {
      pts.push(...poly0);
      currentEndNode = e0.to;
    } else {
      pts.push(...[...poly0].reverse());
      currentEndNode = e0.from;
    }

    for (let i = 1; i < edgeIds.length; i++) {
      const e = this.edges.get(edgeIds[i]);
      if (!e) return null;
      const poly = this.getEdgePolyline(e.id);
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

  public syncFaceRingsFromEdges(face: GraphFace): void {
    const outerStitched = this.stitchLoop(face.outerEdgeIds);
    if (outerStitched && outerStitched.length >= 4) {
      face.outer = outerStitched;
    }
    const rebuiltHoles: Coord2D[][] = [];
    for (let i = 0; i < face.holeEdgeIds.length; i++) {
      const hs = this.stitchLoop(face.holeEdgeIds[i]);
      if (hs && hs.length >= 4) rebuiltHoles.push(hs);
      else if (face.holes[i]) rebuiltHoles.push(face.holes[i]);
    }
    face.holes = rebuiltHoles;
  }

  /**
   * Splits an existing edge at exact point (x, y) (or snaps to existing endpoint/vertex).
   * Updates all GraphFace.edgeIds so neighbor polygons share the new node cleanly.
   */
  public splitEdgeAt(
    edgeId: string,
    x: number,
    y: number,
    tolM = GEOM_TOL_M,
  ): { readonly nodeId: string; readonly edgeIds: readonly string[] } | null {
    const edge = this.edges.get(edgeId);
    if (!edge) return null;
    const poly = this.getEdgePolyline(edgeId);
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
      splitNode = this.findOrCreateNode(bestPt[0], bestPt[1], 1e-6);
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
      splitNode = this.findOrCreateNode(bestPt[0], bestPt[1], 1e-6);
      firstVerts = [...poly.slice(0, bestSegIdx + 1), [splitNode.x, splitNode.y]];
      secondVerts = [[splitNode.x, splitNode.y], ...poly.slice(bestSegIdx + 1)];
    }

    const edgeA: GraphEdge = {
      id: this.genId('e'),
      from: edge.from,
      to: splitNode.id,
      vertices: firstVerts,
      roles: [...edge.roles],
      properties: cloneProps(edge.properties),
      ...(edge.lineProvisions ? { lineProvisions: edge.lineProvisions.map(cloneProps) } : {}),
    };
    const edgeB: GraphEdge = {
      id: this.genId('e'),
      from: splitNode.id,
      to: edge.to,
      vertices: secondVerts,
      roles: [...edge.roles],
      properties: cloneProps(edge.properties),
      ...(edge.lineProvisions ? { lineProvisions: edge.lineProvisions.map(cloneProps) } : {}),
    };

    this.edges.delete(edgeId);
    this.edges.set(edgeA.id, edgeA);
    this.edges.set(edgeB.id, edgeB);
    this.replaceEdgeIdInFaces(edgeId, [edgeA.id, edgeB.id]);
    return { nodeId: splitNode.id, edgeIds: [edgeA.id, edgeB.id] };
  }

  /**
   * Adds a polyline edge into the planar graph, splitting any existing edges touched by
   * its endpoints or crossed by its segments so neighbor areas share exact vertices (zero T-junctions).
   */
  public addEdge(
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
      const existingNode = this.findNodeNear(pt[0], pt[1], snapTol);
      if (existingNode) return [existingNode.x, existingNode.y];

      for (const edge of Array.from(this.edges.values())) {
        const poly = this.getEdgePolyline(edge.id);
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
            const splitRes = this.splitEdgeAt(edge.id, proj.x, proj.y, snapTol);
            if (splitRes) {
              const n = this.nodes.get(splitRes.nodeId);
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

        for (const edge of this.edges.values()) {
          const poly = this.getEdgePolyline(edge.id);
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
        for (const edge of Array.from(this.edges.values())) {
          const poly = this.getEdgePolyline(edge.id);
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
            this.splitEdgeAt(edge.id, cross.x, cross.y, snapTol);
            break;
          }
        }
      }

      // Split incoming segments at every existing graph node lying on any segment (prevents T-junctions & duplicates)
      const splitAtVertex = new Set<number>();
      for (const node of this.nodes.values()) {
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
          if (dist2D(currentChain[currentChain.length - 1][0], currentChain[currentChain.length - 1][1], sp.x, sp.y) > snapTol) {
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
        !this.findNodeNear(verts[0][0], verts[0][1], snapTol)
      ) {
        const firstChain = rebuiltChains[0];
        const lastChain = rebuiltChains[rebuiltChains.length - 1];
        const mergedWrap: Coord2D[] = [...lastChain.slice(0, -1), ...firstChain];
        rebuiltChains.splice(0, 1, mergedWrap);
        rebuiltChains.pop();
      }

      return this.commitEdgeChains(rebuiltChains, roles, properties, snapTol);
    }

    return this.commitEdgeChains([verts], roles, properties, snapTol);
  }

  private commitEdgeChains(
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
          ...this.commitEdgeChains(
            [rawChain.slice(0, midIdx + 1), rawChain.slice(midIdx)],
            roles,
            properties,
            snapTol,
          ),
        );
        continue;
      }

      const nFrom = this.findOrCreateNode(first[0], first[1], snapTol);
      const nTo = this.findOrCreateNode(last[0], last[1], snapTol);
      const cleanVerts: Coord2D[] = [
        [nFrom.x, nFrom.y],
        ...rawChain.slice(1, -1).map(([x, y]): Coord2D => [x, y]),
        [nTo.x, nTo.y],
      ];

      // Reuse identical existing edge if both endpoints and interior match
      const existing = this.findMatchingEdge(nFrom.id, nTo.id, cleanVerts, snapTol);
      if (existing) {
        for (const r of roles) {
          if (!existing.roles.includes(r)) existing.roles.push(r);
        }
        if (roles.includes('egenskapslinje') && hasLineProvisionProps(properties)) {
          this.addEdgeLineProvision(existing.id, properties);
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
        id: this.genId('e'),
        from: nFrom.id,
        to: nTo.id,
        vertices: cleanVerts,
        roles: Array.from(new Set(roles)),
        properties: cloneProps(properties),
        ...(initProvs ? { lineProvisions: initProvs } : {}),
      };
      this.edges.set(edge.id, edge);
      createdIds.push(edge.id);
    }
    return createdIds;
  }

  private findMatchingEdge(
    fromId: string,
    toId: string,
    verts: readonly Coord2D[],
    tolM: number,
  ): GraphEdge | null {
    for (const e of this.edges.values()) {
      const sameDir = e.from === fromId && e.to === toId;
      const revDir = e.from === toId && e.to === fromId;
      if (!sameDir && !revDir) continue;
      const eVerts = this.getEdgePolyline(e.id);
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

  public moveNode(nodeId: string, newX: number, newY: number): boolean {
    const node = this.nodes.get(nodeId);
    if (!node) return false;
    node.x = newX;
    node.y = newY;

    const affectedEdgeIds = new Set<string>();
    for (const edge of this.edges.values()) {
      if (edge.from === nodeId) {
        edge.vertices[0] = [newX, newY];
        affectedEdgeIds.add(edge.id);
      }
      if (edge.to === nodeId) {
        edge.vertices[edge.vertices.length - 1] = [newX, newY];
        affectedEdgeIds.add(edge.id);
      }
    }

    for (const face of this.faces.values()) {
      if (face.edgeIds.some((eid) => affectedEdgeIds.has(eid))) {
        this.syncFaceRingsFromEdges(face);
      }
    }
    return true;
  }

  public moveEdgeVertex(
    edgeId: string,
    vertexIndex: number,
    newX: number,
    newY: number,
  ): boolean {
    const edge = this.edges.get(edgeId);
    if (!edge || vertexIndex < 0 || vertexIndex >= edge.vertices.length) return false;
    if (vertexIndex === 0) return this.moveNode(edge.from, newX, newY);
    if (vertexIndex === edge.vertices.length - 1) return this.moveNode(edge.to, newX, newY);

    edge.vertices[vertexIndex] = [newX, newY];
    for (const face of this.faces.values()) {
      if (face.edgeIds.includes(edgeId)) {
        this.syncFaceRingsFromEdges(face);
      }
    }
    return true;
  }

  public insertVertexOnEdge(edgeId: string, pt: Coord2D): number | null {
    const edge = this.edges.get(edgeId);
    if (!edge) return null;
    const poly = this.getEdgePolyline(edgeId);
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
    for (const face of this.faces.values()) {
      if (face.edgeIds.includes(edgeId)) {
        this.syncFaceRingsFromEdges(face);
      }
    }
    return insertAt;
  }

  public removeVertexFromEdge(edgeId: string, vertexIndex: number): boolean {
    const edge = this.edges.get(edgeId);
    if (!edge) return false;
    const poly = this.getEdgePolyline(edgeId);
    if (vertexIndex > 0 && vertexIndex < poly.length - 1) {
      if (poly.length <= 2) return false;
      edge.vertices = poly.filter((_, idx) => idx !== vertexIndex);
      for (const face of this.faces.values()) {
        if (face.edgeIds.includes(edgeId)) {
          this.syncFaceRingsFromEdges(face);
        }
      }
      return true;
    }

    // If vertex is a degree-2 node between two edges of matching roles, merge them and delete the node
    const nodeId = vertexIndex === 0 ? edge.from : edge.to;
    const connected = this.edgesConnectedToNode(nodeId);
    if (connected.length !== 2) return false;
    const [e1, e2] = connected;
    if (e1.id === e2.id) return false;

    const p1 = this.getEdgePolyline(e1.id);
    const p2 = this.getEdgePolyline(e2.id);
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
      id: this.genId('e'),
      from: other1,
      to: other2,
      vertices: mergedVerts,
      roles: Array.from(new Set([...e1.roles, ...e2.roles])),
      properties: dedupedProvs.length > 0 ? cloneProps(dedupedProvs[0]) : cloneProps(e1.properties),
      ...(dedupedProvs.length > 0 ? { lineProvisions: dedupedProvs } : {}),
    };
    this.edges.delete(e1.id);
    this.edges.delete(e2.id);
    this.nodes.delete(nodeId);
    this.edges.set(merged.id, merged);

    for (const face of this.faces.values()) {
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
      this.syncFaceRingsFromEdges(face);
    }
    return true;
  }

  public deleteEdge(edgeId: string): boolean {
    const edge = this.edges.get(edgeId);
    if (!edge) return false;
    this.edges.delete(edgeId);

    for (const [fid, face] of Array.from(this.faces.entries())) {
      if (face.edgeIds.includes(edgeId)) {
        this.faces.delete(fid);
      }
    }

    for (const nid of [edge.from, edge.to]) {
      if (this.edgesConnectedToNode(nid).length === 0) {
        this.nodes.delete(nid);
      }
    }
    return true;
  }

  public addFace(
    layer: FaceLayerName,
    outer: readonly Coord2D[],
    holes: readonly (readonly Coord2D[])[],
    properties: FeatureProperties,
    role: BoundaryRole,
    existingOuterEdgeIds?: readonly string[],
    existingHoleEdgeIds?: readonly (readonly string[])[],
  ): string {
    const cleanOuter = ensureCCWRing(outer);
    const cleanHoles = holes.map(ensureCWRing).filter((h) => h.length >= 4);

    const outerEdgeIds =
      existingOuterEdgeIds && existingOuterEdgeIds.length > 0
        ? [...existingOuterEdgeIds]
        : this.addEdge(cleanOuter, [role], {}, { snapTolM: GEOM_TOL_M, autoNodeIntersections: true });

    const holeEdgeIds =
      existingHoleEdgeIds && existingHoleEdgeIds.length === cleanHoles.length
        ? existingHoleEdgeIds.map((ids) => [...ids])
        : cleanHoles.map((h) =>
            this.addEdge(h, [role], {}, { snapTolM: GEOM_TOL_M, autoNodeIntersections: true }),
          );

    const face: GraphFace = {
      id: this.genId('f'),
      layer,
      outer: cleanOuter,
      holes: cleanHoles,
      outerEdgeIds,
      holeEdgeIds,
      edgeIds: Array.from(new Set([...outerEdgeIds, ...holeEdgeIds.flat()])),
      properties: cloneProps(properties),
    };
    this.faces.set(face.id, face);
    return face.id;
  }

  public updateFaceProperties(faceId: string, patch: Partial<FeatureProperties>): boolean {
    const face = this.faces.get(faceId);
    if (!face) return false;
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) face.properties[k] = v;
    }
    return true;
  }

  public deleteFace(faceId: string): boolean {
    return this.faces.delete(faceId);
  }

  public addPointFeature(
    layer: PointLayerName,
    x: number,
    y: number,
    properties: FeatureProperties = {},
  ): string {
    const pt: GraphPointFeature = {
      id: this.genId('pt'),
      layer,
      x,
      y,
      properties: cloneProps(properties),
    };
    this.points.set(pt.id, pt);
    return pt.id;
  }

  public movePointFeature(pointId: string, x: number, y: number): boolean {
    const pt = this.points.get(pointId);
    if (!pt) return false;
    pt.x = x;
    pt.y = y;
    return true;
  }

  public deletePointFeature(pointId: string): boolean {
    return this.points.delete(pointId);
  }

  public addAdminFeature(
    properties: FeatureProperties,
    geometry: EngineGeometry | null = null,
  ): string {
    const nextProps = cloneProps(properties);
    if (!nextProps['objekt_uuid']) {
      nextProps['objekt_uuid'] = createUuid();
    }
    if (geometry === null && nextProps['galler_hela_planomradet'] === undefined) {
      nextProps['galler_hela_planomradet'] = 1;
    }
    const af: GraphAdminFeature = {
      id: this.genId('adm'),
      geometry,
      properties: nextProps,
    };
    this.adminFeatures.set(af.id, af);
    return af.id;
  }

  public updateAdminFeature(adminId: string, patch: Partial<FeatureProperties>): boolean {
    const af = this.adminFeatures.get(adminId);
    if (!af) return false;
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) af.properties[k] = v;
    }
    return true;
  }

  public deleteAdminFeature(adminId: string): boolean {
    return this.adminFeatures.delete(adminId);
  }

  public isEdgeUsedByAnyFace(edgeId: string): boolean {
    for (const f of this.faces.values()) {
      if (f.edgeIds.includes(edgeId)) return true;
    }
    return false;
  }

  public getEdgeLineProvisions(edgeId: string): FeatureProperties[] {
    const edge = this.edges.get(edgeId);
    if (!edge || !edge.roles.includes('egenskapslinje')) return [];
    if (edge.lineProvisions && edge.lineProvisions.length > 0) {
      return edge.lineProvisions.map(cloneProps);
    }
    return [cloneProps(edge.properties)];
  }

  public addEdgeLineProvision(edgeId: string, props: FeatureProperties): boolean {
    const edge = this.edges.get(edgeId);
    if (!edge) return false;
    const current: FeatureProperties[] =
      edge.lineProvisions && edge.lineProvisions.length > 0
        ? edge.lineProvisions.map(cloneProps)
        : edge.roles.includes('egenskapslinje') && hasLineProvisionProps(edge.properties)
          ? [cloneProps(edge.properties)]
          : [];
    if (!edge.roles.includes('egenskapslinje')) {
      edge.roles.push('egenskapslinje');
    }
    const key = lineProvisionMatchKey(props);
    const existingIdx = current.findIndex((p) => lineProvisionMatchKey(p) === key);
    if (existingIdx >= 0) {
      current[existingIdx] = cloneProps(props);
    } else {
      current.push(cloneProps(props));
    }
    edge.lineProvisions = current;
    edge.properties = cloneProps(current[0] ?? {});
    return true;
  }

  public toggleEdgeLineProvision(
    edgeId: string,
    props: FeatureProperties,
  ): { readonly action: 'added' | 'removed'; readonly edgeDeleted: boolean; readonly remainingCount: number } {
    const edge = this.edges.get(edgeId);
    if (!edge) {
      return { action: 'removed', edgeDeleted: false, remainingCount: 0 };
    }
    const current: FeatureProperties[] =
      edge.lineProvisions && edge.lineProvisions.length > 0
        ? edge.lineProvisions.map(cloneProps)
        : edge.roles.includes('egenskapslinje') && hasLineProvisionProps(edge.properties)
          ? [cloneProps(edge.properties)]
          : [];
    const key = lineProvisionMatchKey(props);
    const existingIdx = current.findIndex((p) => lineProvisionMatchKey(p) === key);
    if (existingIdx >= 0 && edge.roles.includes('egenskapslinje')) {
      current.splice(existingIdx, 1);
      if (current.length === 0) {
        edge.roles = edge.roles.filter((r) => r !== 'egenskapslinje');
        edge.lineProvisions = undefined;
        edge.properties = {};
        if (edge.roles.length === 0 && !this.isEdgeUsedByAnyFace(edge.id)) {
          this.deleteEdge(edge.id);
          return { action: 'removed', edgeDeleted: true, remainingCount: 0 };
        }
        return { action: 'removed', edgeDeleted: false, remainingCount: 0 };
      }
      edge.lineProvisions = current;
      edge.properties = cloneProps(current[0]);
      return { action: 'removed', edgeDeleted: false, remainingCount: current.length };
    }
    this.addEdgeLineProvision(edgeId, props);
    const nextCount = this.getEdgeLineProvisions(edgeId).length;
    return { action: 'added', edgeDeleted: false, remainingCount: nextCount };
  }

  public addIllustrationLine(
    coords: readonly Coord2D[],
    properties: FeatureProperties = {},
  ): string {
    const clean: Coord2D[] = [];
    for (const c of coords) {
      const prev = clean[clean.length - 1];
      if (!prev || dist2D(prev[0], prev[1], c[0], c[1]) > 1e-9) {
        clean.push([c[0], c[1]]);
      }
    }
    if (clean.length < 2) return '';
    const uuid = String(properties['objekt_uuid'] ?? '').trim() || createUuid();
    const feat: EngineFeature = {
      fid: this.extraLayers.illustration_linje.length + 1,
      geometry: {
        type: 'MultiLineString',
        coordinates: [clean],
      },
      properties: {
        typ: 'illustration_linje',
        ...cloneProps(properties),
        objekt_uuid: uuid,
      },
    };
    this.extraLayers.illustration_linje.push(feat);
    return uuid;
  }

  public getIllustrationLines(): ReadonlyArray<{
    readonly id: string;
    readonly coords: readonly Coord2D[];
    readonly properties: FeatureProperties;
  }> {
    const out: Array<{
      readonly id: string;
      readonly coords: readonly Coord2D[];
      readonly properties: FeatureProperties;
    }> = [];
    for (let i = 0; i < this.extraLayers.illustration_linje.length; i++) {
      const feat = this.extraLayers.illustration_linje[i];
      if (!feat.geometry) continue;
      const id = String(feat.properties['objekt_uuid'] ?? '').trim() || `ill_line_${i}`;
      let coords: Coord2D[] = [];
      if (feat.geometry.type === 'LineString') {
        coords = feat.geometry.coordinates.map(([x, y]): Coord2D => [x, y]);
      } else if (feat.geometry.type === 'MultiLineString' && feat.geometry.coordinates.length > 0) {
        coords = feat.geometry.coordinates[0].map(([x, y]): Coord2D => [x, y]);
      }
      if (coords.length >= 2) {
        out.push({ id, coords, properties: feat.properties });
      }
    }
    return out;
  }

  public deleteIllustrationLine(id: string): boolean {
    const idx = this.extraLayers.illustration_linje.findIndex((f, i) => {
      const fidId = String(f.properties['objekt_uuid'] ?? '').trim() || `ill_line_${i}`;
      return fidId === id;
    });
    if (idx < 0) return false;
    this.extraLayers.illustration_linje.splice(idx, 1);
    return true;
  }

  public translateIllustrationLine(id: string, dx: number, dy: number): boolean {
    const idx = this.extraLayers.illustration_linje.findIndex((f, i) => {
      const fidId = String(f.properties['objekt_uuid'] ?? '').trim() || `ill_line_${i}`;
      return fidId === id;
    });
    if (idx < 0) return false;
    const feat = this.extraLayers.illustration_linje[idx];
    if (!feat.geometry) return false;
    let nextGeom: EngineGeometry = feat.geometry;
    if (feat.geometry.type === 'LineString') {
      nextGeom = {
        type: 'LineString',
        coordinates: feat.geometry.coordinates.map(([x, y]): Coord2D => [x + dx, y + dy]),
      };
    } else if (feat.geometry.type === 'MultiLineString') {
      nextGeom = {
        type: 'MultiLineString',
        coordinates: feat.geometry.coordinates.map((line) =>
          line.map(([x, y]): Coord2D => [x + dx, y + dy]),
        ),
      };
    }
    this.extraLayers.illustration_linje[idx] = { ...feat, geometry: nextGeom };
    return true;
  }

  public static buildFromPlanProject(
    project: PlanProject,
    nodeTolM = GEOM_TOL_M,
  ): PlanarGraph {
    const graph = new PlanarGraph();

    const extractPolys = (geom: EngineGeometry | null): Polygon2D[] => {
      if (!geom) return [];
      if (geom.type === 'Polygon') {
        return [geom.coordinates.map((ring) => ring.map(([x, y]): Coord2D => [x, y]))];
      }
      if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
        return geom.coordinates.map((poly) =>
          poly.map((ring) => ring.map(([x, y]): Coord2D => [x, y])),
        );
      }
      return [];
    };

    const extractLines = (geom: EngineGeometry | null): Coord2D[][] => {
      if (!geom) return [];
      if (geom.type === 'LineString') {
        return [geom.coordinates.map(([x, y]): Coord2D => [x, y])];
      }
      if (geom.type === 'MultiLineString') {
        return geom.coordinates.map((line) => line.map(([x, y]): Coord2D => [x, y]));
      }
      return [];
    };

    const ingestFaceLayer = (
      layerName: FaceLayerName,
      defaultRole: BoundaryRole,
    ): void => {
      for (const feat of project.layers[layerName]) {
        const polys = extractPolys(feat.geometry);
        const role: BoundaryRole =
          layerName === 'egenskapsomrade' && Number(feat.properties['sekundar_grans'] ?? 0) === 1
            ? 'sekundar_egenskapsgrans'
            : defaultRole;
        for (const poly of polys) {
          if (poly.length === 0 || poly[0].length < 3) continue;
          const outer = ensureCCWRing(poly[0]);
          const holes = poly.slice(1).map(ensureCWRing).filter((h) => h.length >= 4);
          const outerEdges = graph.addEdge(outer, [role], {}, {
            snapTolM: nodeTolM,
            autoNodeIntersections: false,
          });
          const holeEdges = holes.map((h) =>
            graph.addEdge(h, [role], {}, { snapTolM: nodeTolM, autoNodeIntersections: false }),
          );
          graph.addFace(
            layerName,
            outer,
            holes,
            feat.properties,
            role,
            outerEdges,
            holeEdges,
          );
        }
      }
    };

    // Ingest planomrade first so anvandningsomrade & egenskapsomrade snap onto its outer border cleanly
    ingestFaceLayer('planomrade', 'planomradesgrans');
    ingestFaceLayer('anvandningsomrade', 'anvandningsgrans');
    ingestFaceLayer('egenskapsomrade', 'egenskapsgrans');
    ingestFaceLayer('illustration_yta', 'illustration');

    for (const feat of project.layers.egenskapslinje) {
      for (const line of extractLines(feat.geometry)) {
        graph.addEdge(line, ['egenskapslinje'], feat.properties, {
          snapTolM: nodeTolM,
          autoNodeIntersections: false,
        });
      }
    }

    for (const ptLayer of ['egenskapspunkt', 'illustration_punkt'] as const) {
      for (const feat of project.layers[ptLayer]) {
        if (feat.geometry && feat.geometry.type === 'Point') {
          graph.addPointFeature(
            ptLayer,
            feat.geometry.coordinates[0],
            feat.geometry.coordinates[1],
            feat.properties,
          );
        }
      }
    }

    for (const feat of project.layers.administrativ_bestammelse) {
      if (
        feat.geometry &&
        (feat.geometry.type === 'LineString' || feat.geometry.type === 'MultiLineString')
      ) {
        for (const line of extractLines(feat.geometry)) {
          graph.addEdge(line, ['administrativ_grans'], feat.properties, {
            snapTolM: nodeTolM,
            autoNodeIntersections: false,
          });
        }
      } else {
        graph.addAdminFeature(feat.properties, feat.geometry);
      }
    }

    graph.extraLayers = {
      illustration_linje: [...project.layers.illustration_linje],
      illustration_punkt: [...project.layers.illustration_punkt],
      byggratt_3d: [...project.layers.byggratt_3d],
    };

    return graph;
  }

  public exportToPlanProject(
    metadata: PlanMetadata | null,
    crs = 'EPSG:3011',
  ): PlanProject {
    const faceLayers: Record<FaceLayerName, EngineFeature[]> = {
      planomrade: [],
      anvandningsomrade: [],
      egenskapsomrade: [],
      illustration_yta: [],
    };

    const planomradePolys: Polygon2D[] = [];
    let planomradeProps: FeatureProperties | null = null;

    for (const face of this.faces.values()) {
      this.syncFaceRingsFromEdges(face);
      const outer = ensureCCWRing(face.outer);
      if (outer.length < 4) continue;
      const holes = face.holes.map(ensureCWRing).filter((h) => h.length >= 4);
      const poly: Polygon2D = [outer as Ring2D, ...holes.map((h) => h as Ring2D)];
      if (face.layer === 'planomrade') {
        planomradePolys.push(poly);
        if (!planomradeProps) {
          const props = cloneProps(face.properties);
          if (metadata) {
            const metaRec = metadata as unknown as Record<string, PropertyScalar>;
            for (const [k, v] of Object.entries(metaRec)) {
              if (v !== undefined) props[k] = v;
            }
          }
          planomradeProps = props;
        }
        continue;
      }
      const geom: EngineGeometry = {
        type: 'MultiPolygon',
        coordinates: [poly] as MultiPolygon2D,
      };
      faceLayers[face.layer].push({
        fid: faceLayers[face.layer].length + 1,
        geometry: geom,
        properties: cloneProps(face.properties),
      });
    }

    if (planomradePolys.length > 0 && planomradeProps) {
      faceLayers.planomrade.push({
        fid: 1,
        geometry: {
          type: 'MultiPolygon',
          coordinates: planomradePolys as MultiPolygon2D,
        },
        properties: planomradeProps,
      });
    }

    const egenskapslinje: EngineFeature[] = [];
    for (const edge of this.edges.values()) {
      if (!edge.roles.includes('egenskapslinje')) continue;
      const poly = this.getEdgePolyline(edge.id);
      if (poly.length < 2) continue;
      const provisions = this.getEdgeLineProvisions(edge.id);
      for (const provProps of provisions) {
        egenskapslinje.push({
          fid: egenskapslinje.length + 1,
          geometry: {
            type: 'MultiLineString',
            coordinates: [poly],
          },
          properties: cloneProps(provProps),
        });
      }
    }

    const egenskapspunkt: EngineFeature[] = [];
    const illPunkt: EngineFeature[] = [];
    for (const pt of this.points.values()) {
      const feat: EngineFeature = {
        fid: (pt.layer === 'egenskapspunkt' ? egenskapspunkt.length : illPunkt.length) + 1,
        geometry: { type: 'Point', coordinates: [pt.x, pt.y] },
        properties: cloneProps(pt.properties),
      };
      if (pt.layer === 'egenskapspunkt') egenskapspunkt.push(feat);
      else illPunkt.push(feat);
    }

    const administrativ_bestammelse: EngineFeature[] = [];
    for (const af of this.adminFeatures.values()) {
      administrativ_bestammelse.push({
        fid: administrativ_bestammelse.length + 1,
        geometry: af.geometry,
        properties: cloneProps(af.properties),
      });
    }
    for (const edge of this.edges.values()) {
      if (!edge.roles.includes('administrativ_grans')) continue;
      if (!String(edge.properties['katalog_uuid'] ?? '').trim()) continue;
      const poly = this.getEdgePolyline(edge.id);
      if (poly.length < 2) continue;
      const props = cloneProps(edge.properties);
      if (props['galler_hela_planomradet'] === undefined) {
        props['galler_hela_planomradet'] = 0;
      }
      administrativ_bestammelse.push({
        fid: administrativ_bestammelse.length + 1,
        geometry: {
          type: 'MultiLineString',
          coordinates: [poly],
        },
        properties: props,
      });
    }

    const layers: PlanLayersMap = {
      planomrade: faceLayers.planomrade,
      anvandningsomrade: faceLayers.anvandningsomrade,
      egenskapsomrade: faceLayers.egenskapsomrade,
      egenskapslinje,
      egenskapspunkt,
      administrativ_bestammelse,
      planbestammelser: [],
      illustration_yta: faceLayers.illustration_yta,
      illustration_linje: [...this.extraLayers.illustration_linje],
      illustration_punkt:
        illPunkt.length > 0 ? illPunkt : [...this.extraLayers.illustration_punkt],
      byggratt_3d: [...this.extraLayers.byggratt_3d],
    };

    applySyncedPlanbestammelser(layers, BoverketCatalog.load());

    return {
      crs,
      metadata,
      layers,
    };
  }
}

export type GraphSelectionTarget =
  | { readonly kind: 'face'; readonly id: string }
  | { readonly kind: 'edge'; readonly id: string }
  | { readonly kind: 'node'; readonly id: string }
  | { readonly kind: 'point'; readonly id: string }
  | { readonly kind: 'admin'; readonly id: string }
  | { readonly kind: 'illustration_linje'; readonly id: string };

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
