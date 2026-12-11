import type { Pair as PcPair, Polygon as PcPolygon, Ring as PcRing } from 'polygon-clipping';
import type { Coord2D } from '../types';
import { ensureCCW, signedRingArea2D, unionPolygons } from './geom2d';

interface SkeletonVertex {
  readonly id: number;
  readonly pt: Coord2D;
  readonly tCreate: number;
  vel: Coord2D;
  isReflex: boolean;
  isPinch: boolean;
  prev: SkeletonVertex;
  next: SkeletonVertex;
  prevEdge: SkeletonEdge;
  nextEdge: SkeletonEdge;
  alive: boolean;
}

interface SkeletonEdge {
  readonly id: number;
  readonly faceId: number;
  readonly p0: Coord2D;
  readonly u: Coord2D;
  readonly n: Coord2D;
  vStart: SkeletonVertex;
  vEnd: SkeletonVertex;
  tLast: number;
  pStartLast: Coord2D;
  pEndLast: Coord2D;
  alive: boolean;
}

interface SkeletonSlab {
  readonly a0: Coord2D;
  readonly b0: Coord2D;
  readonly b1: Coord2D;
  readonly a1: Coord2D;
}

export interface StraightSkeletonFace {
  readonly poly: PcPolygon;
  readonly p0: Coord2D;
  readonly n: Coord2D;
}

export interface StraightSkeletonResult {
  readonly maxT: number;
  readonly faces: readonly StraightSkeletonFace[];
}

function ringSignedArea2D(ring: readonly Coord2D[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return 0.5 * sum;
}

function cleanSkeletonRing(coords: readonly Coord2D[], wantCCW: boolean): Coord2D[] {
  const pts = coords.slice();
  if (
    pts.length > 1 &&
    Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-9
  ) {
    pts.pop();
  }
  const dedup: Coord2D[] = [];
  for (const p of pts) {
    if (
      dedup.length === 0 ||
      Math.hypot(p[0] - dedup[dedup.length - 1][0], p[1] - dedup[dedup.length - 1][1]) > 1e-7
    ) {
      dedup.push([p[0], p[1]]);
    }
  }
  if (
    dedup.length > 1 &&
    Math.hypot(dedup[0][0] - dedup[dedup.length - 1][0], dedup[0][1] - dedup[dedup.length - 1][1]) <
      1e-7
  ) {
    dedup.pop();
  }
  if (dedup.length < 3) return [];

  const sa = ringSignedArea2D(dedup);
  if ((wantCCW && sa < 0) || (!wantCCW && sa > 0)) dedup.reverse();

  let changed = true;
  while (changed && dedup.length >= 3) {
    changed = false;
    for (let i = 0; i < dedup.length; i++) {
      const p0 = dedup[(i - 1 + dedup.length) % dedup.length];
      const p1 = dedup[i];
      const p2 = dedup[(i + 1) % dedup.length];
      const dx1 = p1[0] - p0[0];
      const dy1 = p1[1] - p0[1];
      const dx2 = p2[0] - p1[0];
      const dy2 = p2[1] - p1[1];
      const l1 = Math.hypot(dx1, dy1);
      const l2 = Math.hypot(dx2, dy2);
      if (l1 < 1e-7 || l2 < 1e-7) {
        dedup.splice(i, 1);
        changed = true;
        break;
      }
      const cross = (dx1 * dy2 - dy1 * dx2) / (l1 * l2);
      const dot = (dx1 * dx2 + dy1 * dy2) / (l1 * l2);
      if (Math.abs(cross) < 1e-7 && dot > 0) {
        dedup.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return dedup.length >= 3 ? dedup : [];
}

/**
 * Computes the 2D straight-skeleton face partition of a polygon (with 0 or more holes)
 * in local meter coordinates around its first outer vertex.
 */
export function computeStraightSkeleton2D(
  ringsInput: readonly PcRing[],
): StraightSkeletonResult | null {
  if (ringsInput.length === 0 || ringsInput[0].length < 4) return null;
  const ox = ringsInput[0][0][0];
  const oy = ringsInput[0][0][1];

  const rings = ringsInput
    .map((r, idx) =>
      cleanSkeletonRing(
        r.map(([x, y]): Coord2D => [x - ox, y - oy]),
        idx === 0,
      ),
    )
    .filter((r) => r.length >= 3);
  if (rings.length === 0) return null;

  const vertices: SkeletonVertex[] = [];
  const edges: SkeletonEdge[] = [];
  const faceSlabs: Array<{ p0: Coord2D; n: Coord2D; slabs: SkeletonSlab[] }> = [];

  const updateVertexMotion = (v: SkeletonVertex): void => {
    const e1 = v.prevEdge;
    const e2 = v.nextEdge;
    const cross = e1.u[0] * e2.u[1] - e1.u[1] * e2.u[0];
    const dot = e1.u[0] * e2.u[0] + e1.u[1] * e2.u[1];
    v.isReflex = cross < -1e-8;
    const det = e1.n[0] * e2.n[1] - e1.n[1] * e2.n[0];
    if (Math.abs(det) > 1e-7) {
      v.vel = [(e2.n[1] - e1.n[1]) / det, (e1.n[0] - e2.n[0]) / det];
      v.isPinch = false;
    } else if (dot > 0) {
      v.vel = [e1.n[0], e1.n[1]];
      v.isPinch = false;
    } else {
      v.vel = [0, 0];
      v.isPinch = true;
    }
  };

  for (const r of rings) {
    const m = r.length;
    const ringVerts: SkeletonVertex[] = [];
    for (const p of r) {
      const v = {
        id: vertices.length,
        pt: [p[0], p[1]] as Coord2D,
        tCreate: 0,
        vel: [0, 0] as Coord2D,
        isReflex: false,
        isPinch: false,
        alive: true,
      } as SkeletonVertex;
      vertices.push(v);
      ringVerts.push(v);
    }
    for (let i = 0; i < m; i++) {
      const a = ringVerts[i];
      const b = ringVerts[(i + 1) % m];
      const dx = b.pt[0] - a.pt[0];
      const dy = b.pt[1] - a.pt[1];
      const len = Math.hypot(dx, dy);
      if (len <= 1e-9) return null;
      const u: Coord2D = [dx / len, dy / len];
      const n: Coord2D = [-u[1], u[0]];
      const faceId = faceSlabs.length;
      faceSlabs.push({ p0: [a.pt[0], a.pt[1]], n, slabs: [] });
      const e: SkeletonEdge = {
        id: edges.length,
        faceId,
        p0: [a.pt[0], a.pt[1]],
        u,
        n,
        vStart: a,
        vEnd: b,
        tLast: 0,
        pStartLast: [a.pt[0], a.pt[1]],
        pEndLast: [b.pt[0], b.pt[1]],
        alive: true,
      };
      edges.push(e);
      a.next = b;
      b.prev = a;
      a.nextEdge = e;
      b.prevEdge = e;
    }
    for (const v of ringVerts) updateVertexMotion(v);
  }

  const posAt = (v: SkeletonVertex, t: number): Coord2D => [
    v.pt[0] + (t - v.tCreate) * v.vel[0],
    v.pt[1] + (t - v.tCreate) * v.vel[1],
  ];

  const flushEdge = (e: SkeletonEdge, tNew: number): void => {
    const aNew = posAt(e.vStart, tNew);
    const bNew = posAt(e.vEnd, tNew);
    if (tNew > e.tLast + 1e-8) {
      faceSlabs[e.faceId].slabs.push({
        a0: e.pStartLast,
        b0: e.pEndLast,
        b1: bNew,
        a1: aNew,
      });
    }
    e.tLast = tNew;
    e.pStartLast = aNew;
    e.pEndLast = bNew;
  };

  let tNow = 0;
  let maxT = 0;
  let guard = 0;

  while (guard++ < 4000) {
    let cleaned = false;
    for (const v of vertices) {
      if (!v.alive) continue;
      if (v.next === v || v.prev === v) {
        v.alive = false;
        v.nextEdge.alive = false;
        v.prevEdge.alive = false;
        cleaned = true;
        break;
      }
      if (v.next.next === v) {
        const w = v.next;
        flushEdge(v.nextEdge, tNow);
        flushEdge(w.nextEdge, tNow);
        v.alive = false;
        w.alive = false;
        v.nextEdge.alive = false;
        w.nextEdge.alive = false;
        cleaned = true;
        break;
      }
      if (v.isPinch) {
        const e1 = v.prevEdge;
        const e2 = v.nextEdge;
        const a = v.prev;
        const b = v.next;
        flushEdge(e1, tNow);
        flushEdge(e2, tNow);
        if (a === b.next) {
          flushEdge(b.nextEdge, tNow);
          a.alive = false;
          b.alive = false;
          v.alive = false;
          e1.alive = false;
          e2.alive = false;
          b.nextEdge.alive = false;
          cleaned = true;
          break;
        }
        const pv = posAt(v, tNow);
        const pa = posAt(a, tNow);
        const pb = posAt(b, tNow);
        const l1 = Math.hypot(pv[0] - pa[0], pv[1] - pa[1]);
        const l2 = Math.hypot(pb[0] - pv[0], pb[1] - pv[1]);
        if (Math.abs(l1 - l2) <= 1e-4) {
          const mid: Coord2D = [0.5 * (pa[0] + pb[0]), 0.5 * (pa[1] + pb[1])];
          const w = {
            id: vertices.length,
            pt: mid,
            tCreate: tNow,
            vel: [0, 0] as Coord2D,
            isReflex: false,
            isPinch: false,
            prev: a.prev,
            next: b.next,
            prevEdge: a.prevEdge,
            nextEdge: b.nextEdge,
            alive: true,
          } as SkeletonVertex;
          vertices.push(w);
          flushEdge(a.prevEdge, tNow);
          flushEdge(b.nextEdge, tNow);
          a.prev.next = w;
          b.next.prev = w;
          a.prevEdge.vEnd = w;
          b.nextEdge.vStart = w;
          a.alive = false;
          b.alive = false;
          v.alive = false;
          e1.alive = false;
          e2.alive = false;
          updateVertexMotion(w);
        } else if (l1 < l2) {
          flushEdge(a.prevEdge, tNow);
          const w = {
            id: vertices.length,
            pt: pa,
            tCreate: tNow,
            vel: [0, 0] as Coord2D,
            isReflex: false,
            isPinch: false,
            prev: a.prev,
            next: b,
            prevEdge: a.prevEdge,
            nextEdge: e2,
            alive: true,
          } as SkeletonVertex;
          vertices.push(w);
          a.prev.next = w;
          b.prev = w;
          a.prevEdge.vEnd = w;
          e2.vStart = w;
          e2.pStartLast = pa;
          a.alive = false;
          v.alive = false;
          e1.alive = false;
          updateVertexMotion(w);
        } else {
          flushEdge(b.nextEdge, tNow);
          const w = {
            id: vertices.length,
            pt: pb,
            tCreate: tNow,
            vel: [0, 0] as Coord2D,
            isReflex: false,
            isPinch: false,
            prev: a,
            next: b.next,
            prevEdge: e1,
            nextEdge: b.nextEdge,
            alive: true,
          } as SkeletonVertex;
          vertices.push(w);
          a.next = w;
          b.next.prev = w;
          e1.vEnd = w;
          e1.pEndLast = pb;
          b.nextEdge.vStart = w;
          b.alive = false;
          v.alive = false;
          e2.alive = false;
          updateVertexMotion(w);
        }
        cleaned = true;
        break;
      }
    }
    if (cleaned) continue;

    type Ev =
      | { kind: 'edge'; t: number; e: SkeletonEdge }
      | {
          kind: 'split';
          t: number;
          v: SkeletonVertex;
          e: SkeletonEdge;
          X: Coord2D;
          da: number;
          db: number;
        };
    let bestEv: Ev | null = null;

    for (const e of edges) {
      if (!e.alive) continue;
      const a = e.vStart;
      const b = e.vEnd;
      const pa = posAt(a, tNow);
      const pb = posAt(b, tNow);
      const l0 = (pb[0] - pa[0]) * e.u[0] + (pb[1] - pa[1]) * e.u[1];
      const dL = (b.vel[0] - a.vel[0]) * e.u[0] + (b.vel[1] - a.vel[1]) * e.u[1];
      if (dL < -1e-9) {
        const tEv = tNow + Math.max(0, l0 / -dL);
        if (!bestEv || tEv < bestEv.t - 1e-9) {
          bestEv = { kind: 'edge', t: tEv, e };
        }
      }
    }

    for (const v of vertices) {
      if (!v.alive || !v.isReflex) continue;
      const pv = posAt(v, tNow);
      for (const e of edges) {
        if (!e.alive || e === v.prevEdge || e === v.nextEdge || e.vStart === v || e.vEnd === v) {
          continue;
        }
        const dist0 = (pv[0] - e.p0[0]) * e.n[0] + (pv[1] - e.p0[1]) * e.n[1] - tNow;
        const dDist = v.vel[0] * e.n[0] + v.vel[1] * e.n[1] - 1.0;
        if (dist0 >= -1e-6 && dDist < -1e-9) {
          const tEv = tNow + Math.max(0, dist0 / -dDist);
          if (bestEv && tEv > bestEv.t + 1e-9) continue;
          const X = posAt(v, tEv);
          const paS = posAt(e.vStart, tEv);
          const pbS = posAt(e.vEnd, tEv);
          const sA = paS[0] * e.u[0] + paS[1] * e.u[1];
          const sB = pbS[0] * e.u[0] + pbS[1] * e.u[1];
          const sX = X[0] * e.u[0] + X[1] * e.u[1];
          if (sX >= Math.min(sA, sB) - 1e-5 && sX <= Math.max(sA, sB) + 1e-5) {
            const da = Math.abs(sX - sA);
            const db = Math.abs(sX - sB);
            if ((e.vStart === v.next && da <= 1e-4) || (e.vEnd === v.prev && db <= 1e-4)) {
              continue;
            }
            const isEnd = da <= 1e-4 || db <= 1e-4;
            if (
              !bestEv ||
              tEv < bestEv.t - 1e-9 ||
              (Math.abs(tEv - bestEv.t) <= 1e-9 &&
                bestEv.kind === 'split' &&
                !isEnd &&
                (bestEv.da <= 1e-4 || bestEv.db <= 1e-4))
            ) {
              bestEv = { kind: 'split', t: tEv, v, e, X, da, db };
            }
          }
        }
      }
    }

    if (!bestEv) break;
    tNow = bestEv.t;
    if (tNow > maxT) maxT = tNow;

    if (bestEv.kind === 'edge') {
      const e = bestEv.e;
      const a = e.vStart;
      const b = e.vEnd;
      flushEdge(e, tNow);
      flushEdge(a.prevEdge, tNow);
      flushEdge(b.nextEdge, tNow);
      const mid = posAt(a, tNow);
      const w = {
        id: vertices.length,
        pt: mid,
        tCreate: tNow,
        vel: [0, 0] as Coord2D,
        isReflex: false,
        isPinch: false,
        prev: a.prev,
        next: b.next,
        prevEdge: a.prevEdge,
        nextEdge: b.nextEdge,
        alive: true,
      } as SkeletonVertex;
      vertices.push(w);
      a.prev.next = w;
      b.next.prev = w;
      a.prevEdge.vEnd = w;
      b.nextEdge.vStart = w;
      updateVertexMotion(w);
      a.alive = false;
      b.alive = false;
      e.alive = false;
    } else {
      const { v, e, X } = bestEv;
      const a = e.vStart;
      const b = e.vEnd;
      flushEdge(e, tNow);
      flushEdge(v.prevEdge, tNow);
      flushEdge(v.nextEdge, tNow);
      const pa = posAt(a, tNow);
      const pb = posAt(b, tNow);
      const da = Math.hypot(X[0] - pa[0], X[1] - pa[1]);
      const db = Math.hypot(X[0] - pb[0], X[1] - pb[1]);
      if (da <= 1e-4) {
        flushEdge(a.prevEdge, tNow);
        const v1 = {
          id: vertices.length,
          pt: X,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: a.prev,
          next: v.next,
          prevEdge: a.prevEdge,
          nextEdge: v.nextEdge,
          alive: true,
        } as SkeletonVertex;
        vertices.push(v1);
        const v2 = {
          id: vertices.length,
          pt: X,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: v.prev,
          next: b,
          prevEdge: v.prevEdge,
          nextEdge: e,
          alive: true,
        } as SkeletonVertex;
        vertices.push(v2);
        a.prev.next = v1;
        v.next.prev = v1;
        a.prevEdge.vEnd = v1;
        v.nextEdge.vStart = v1;
        v.prev.next = v2;
        b.prev = v2;
        v.prevEdge.vEnd = v2;
        e.vStart = v2;
        e.pStartLast = X;
        updateVertexMotion(v1);
        updateVertexMotion(v2);
        a.alive = false;
        v.alive = false;
      } else if (db <= 1e-4) {
        flushEdge(b.nextEdge, tNow);
        const v1 = {
          id: vertices.length,
          pt: X,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: a,
          next: v.next,
          prevEdge: e,
          nextEdge: v.nextEdge,
          alive: true,
        } as SkeletonVertex;
        vertices.push(v1);
        const v2 = {
          id: vertices.length,
          pt: X,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: v.prev,
          next: b.next,
          prevEdge: v.prevEdge,
          nextEdge: b.nextEdge,
          alive: true,
        } as SkeletonVertex;
        vertices.push(v2);
        a.next = v1;
        v.next.prev = v1;
        e.vEnd = v1;
        v.nextEdge.vStart = v1;
        e.pEndLast = X;
        v.prev.next = v2;
        b.next.prev = v2;
        v.prevEdge.vEnd = v2;
        b.nextEdge.vStart = v2;
        updateVertexMotion(v1);
        updateVertexMotion(v2);
        b.alive = false;
        v.alive = false;
      } else {
        const eRight = {
          id: edges.length,
          faceId: e.faceId,
          p0: e.p0,
          u: e.u,
          n: e.n,
          vStart: null as unknown as SkeletonVertex,
          vEnd: b,
          tLast: tNow,
          pStartLast: X,
          pEndLast: pb,
          alive: true,
        } as SkeletonEdge;
        edges.push(eRight);
        const v1 = {
          id: vertices.length,
          pt: X,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: a,
          next: v.next,
          prevEdge: e,
          nextEdge: v.nextEdge,
          alive: true,
        } as SkeletonVertex;
        vertices.push(v1);
        const v2 = {
          id: vertices.length,
          pt: X,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: v.prev,
          next: b,
          prevEdge: v.prevEdge,
          nextEdge: eRight,
          alive: true,
        } as SkeletonVertex;
        vertices.push(v2);
        a.next = v1;
        e.vEnd = v1;
        e.pEndLast = X;
        v.next.prev = v1;
        v.nextEdge.vStart = v1;
        v.prev.next = v2;
        v.prevEdge.vEnd = v2;
        eRight.vStart = v2;
        b.prev = v2;
        b.prevEdge = eRight;
        updateVertexMotion(v1);
        updateVertexMotion(v2);
        v.alive = false;
      }
    }
  }

  const faces: StraightSkeletonFace[] = [];
  for (const fs of faceSlabs) {
    const slabPolys: PcPolygon[] = [];
    for (const s of fs.slabs) {
      const raw: Coord2D[] = [s.a0, s.b0, s.b1, s.a1];
      const dedup: Coord2D[] = [];
      for (const p of raw) {
        if (
          dedup.length === 0 ||
          Math.hypot(p[0] - dedup[dedup.length - 1][0], p[1] - dedup[dedup.length - 1][1]) > 1e-7
        ) {
          dedup.push(p);
        }
      }
      if (
        dedup.length > 1 &&
        Math.hypot(
          dedup[0][0] - dedup[dedup.length - 1][0],
          dedup[0][1] - dedup[dedup.length - 1][1],
        ) < 1e-7
      ) {
        dedup.pop();
      }
      if (dedup.length < 3 || Math.abs(ringSignedArea2D(dedup)) < 1e-6) continue;
      if (ringSignedArea2D(dedup) < 0) dedup.reverse();
      const closed: PcRing = [...dedup.map(([x, y]): PcPair => [x, y]), [dedup[0][0], dedup[0][1]]];
      slabPolys.push([closed]);
    }
    if (slabPolys.length === 0) continue;

    let merged: PcPolygon[] = slabPolys;
    if (slabPolys.length > 1) {
      try {
        merged = unionPolygons(slabPolys);
      } catch {
        merged = slabPolys;
      }
    }

    const p0World: Coord2D = [fs.p0[0] + ox, fs.p0[1] + oy];
    for (const poly of merged) {
      if (poly.length === 0 || poly[0].length < 4) continue;
      const worldRing: PcRing = ensureCCW(
        poly[0].map(([x, y]): PcPair => [x + ox, y + oy]),
      );
      if (Math.abs(signedRingArea2D(worldRing)) <= 1e-6) continue;
      faces.push({
        poly: [worldRing],
        p0: p0World,
        n: fs.n,
      });
    }
  }

  if (faces.length === 0 || maxT <= 1e-6) return null;
  return { maxT, faces };
}
