import {
  GEOM_TOL_M,
  type NodedEdge,
  type NodedGraph,
  type PlanarSegment,
  type PolygonCycle,
  type RawPolygonFace,
} from './types';

const MAX_GRID = 1024;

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
