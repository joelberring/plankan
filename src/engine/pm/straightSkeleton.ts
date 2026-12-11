/**
 * 2D straight-skeleton solver for courtyard wing roofs.
 */

import type {
  Pair as PcPair,
  Polygon as PcPolygon,
  Ring as PcRing,
} from 'polygon-clipping';
import { polygonArea2D, unionPolygons } from '../envelope3d';
import type { Coord2D } from '../types';

export interface SkelFace {
  readonly poly: PcPolygon;
  readonly p0: Coord2D;
  readonly n: Coord2D;
}

interface SkelVertex {
  readonly id: number;
  readonly pt: Coord2D;
  readonly tCreate: number;
  vel: Coord2D;
  isReflex: boolean;
  isPinch: boolean;
  prev: SkelVertex;
  next: SkelVertex;
  prevEdge: SkelEdge;
  nextEdge: SkelEdge;
  alive: boolean;
}

interface SkelEdge {
  readonly id: number;
  readonly faceId: number;
  readonly p0: Coord2D;
  readonly u: Coord2D;
  readonly n: Coord2D;
  vStart: SkelVertex;
  vEnd: SkelVertex;
  tLast: number;
  pStartLast: Coord2D;
  pEndLast: Coord2D;
  alive: boolean;
}

interface SkelSlab {
  readonly a0: Coord2D;
  readonly b0: Coord2D;
  readonly b1: Coord2D;
  readonly a1: Coord2D;
}

export function ensureCCWPairRing(ring: readonly PcPair[]): PcRing {
  if (ring.length < 4) return [...ring];
  const x0 = ring[0][0];
  const y0 = ring[0][1];
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += (ring[i][0] - x0) * (ring[i + 1][1] - y0) - (ring[i + 1][0] - x0) * (ring[i][1] - y0);
  }
  return sum >= 0 ? [...ring] : [...ring].reverse();
}

function ringSignedAreaLocal(ring: readonly Coord2D[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return 0.5 * sum;
}

function cleanSkelRing(coords: readonly Coord2D[], wantCCW: boolean): Coord2D[] {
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
  const sa = ringSignedAreaLocal(dedup);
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

export function computeStraightSkeleton(
  ringsInput: readonly PcRing[],
): { readonly maxT: number; readonly faces: readonly SkelFace[] } | null {
  if (ringsInput.length === 0 || ringsInput[0].length < 4) return null;
  const ox = ringsInput[0][0][0];
  const oy = ringsInput[0][0][1];

  const rings = ringsInput
    .map((r, idx) =>
      cleanSkelRing(
        r.map(([x, y]): Coord2D => [x - ox, y - oy]),
        idx === 0,
      ),
    )
    .filter((r) => r.length >= 3);
  if (rings.length === 0) return null;

  const vertices: SkelVertex[] = [];
  const edges: SkelEdge[] = [];
  const faceSlabs: Array<{ p0: Coord2D; n: Coord2D; slabs: SkelSlab[] }> = [];

  const updateVertexMotion = (v: SkelVertex): void => {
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
    const ringVerts: SkelVertex[] = [];
    for (const p of r) {
      const v = {
        id: vertices.length,
        pt: [p[0], p[1]] as Coord2D,
        tCreate: 0,
        vel: [0, 0] as Coord2D,
        isReflex: false,
        isPinch: false,
        alive: true,
      } as SkelVertex;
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
      const e: SkelEdge = {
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

  const posAt = (v: SkelVertex, t: number): Coord2D => [
    v.pt[0] + (t - v.tCreate) * v.vel[0],
    v.pt[1] + (t - v.tCreate) * v.vel[1],
  ];

  const flushEdge = (e: SkelEdge, tNew: number): void => {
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

  while (guard++ < 3500) {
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
          } as SkelVertex;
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
          } as SkelVertex;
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
          } as SkelVertex;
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

    let bestKind: 'edge' | 'split' | null = null;
    let bestT = Infinity;
    let bestEdge: SkelEdge | null = null;
    let bestReflex: SkelVertex | null = null;
    let bestTarget: SkelEdge | null = null;
    let bestX: Coord2D = [0, 0];

    for (const e of edges) {
      if (!e.alive || !e.vStart.alive || !e.vEnd.alive) continue;
      const a = e.vStart;
      const b = e.vEnd;
      const pa = posAt(a, tNow);
      const pb = posAt(b, tNow);
      const dvx = b.vel[0] - a.vel[0];
      const dvy = b.vel[1] - a.vel[1];
      const dpU = (pb[0] - pa[0]) * e.u[0] + (pb[1] - pa[1]) * e.u[1];
      const dvU = dvx * e.u[0] + dvy * e.u[1];
      if (dvU < -1e-9) {
        const dt = -dpU / dvU;
        if (dt >= -1e-7) {
          const tCand = tNow + Math.max(0, dt);
          if (tCand < bestT - 1e-8) {
            bestT = tCand;
            bestKind = 'edge';
            bestEdge = e;
          }
        }
      }
    }

    for (const v of vertices) {
      if (!v.alive || !v.isReflex) continue;
      const pv = posAt(v, tNow);
      const rvDotN = (e: SkelEdge): number => v.vel[0] * e.n[0] + v.vel[1] * e.n[1];
      for (const e of edges) {
        if (!e.alive || e === v.prevEdge || e === v.nextEdge) continue;
        if (e.vStart === v || e.vEnd === v) continue;
        const denom = rvDotN(e) - 1.0;
        if (denom >= -1e-8) continue;
        const distNow = (pv[0] - e.p0[0]) * e.n[0] + (pv[1] - e.p0[1]) * e.n[1] - tNow;
        if (distNow < -1e-4) continue;
        const dt = -distNow / denom;
        if (dt < -1e-7) continue;
        const tCand = tNow + Math.max(0, dt);
        if (tCand >= bestT - 1e-8) continue;
        const X: Coord2D = [pv[0] + Math.max(0, dt) * v.vel[0], pv[1] + Math.max(0, dt) * v.vel[1]];
        const pa = posAt(e.vStart, tCand);
        const pb = posAt(e.vEnd, tCand);
        const uA = pa[0] * e.u[0] + pa[1] * e.u[1];
        const uB = pb[0] * e.u[0] + pb[1] * e.u[1];
        const uX = X[0] * e.u[0] + X[1] * e.u[1];
        const uMin = Math.min(uA, uB) - 1e-5;
        const uMax = Math.max(uA, uB) + 1e-5;
        if (uX >= uMin && uX <= uMax) {
          bestT = tCand;
          bestKind = 'split';
          bestReflex = v;
          bestTarget = e;
          bestX = X;
        }
      }
    }

    if (bestKind === null || !Number.isFinite(bestT)) break;
    tNow = bestT;
    if (tNow > maxT) maxT = tNow;

    for (const e of edges) {
      if (e.alive) flushEdge(e, tNow);
    }

    if (bestKind === 'edge' && bestEdge) {
      const a = bestEdge.vStart;
      const b = bestEdge.vEnd;
      const pa = posAt(a, tNow);
      const pb = posAt(b, tNow);
      const mid: Coord2D = [0.5 * (pa[0] + pb[0]), 0.5 * (pa[1] + pb[1])];
      if (a.prev === b.next) {
        flushEdge(a.prevEdge, tNow);
        flushEdge(b.nextEdge, tNow);
        a.alive = false;
        b.alive = false;
        a.prev.alive = false;
        bestEdge.alive = false;
        a.prevEdge.alive = false;
        b.nextEdge.alive = false;
      } else {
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
        } as SkelVertex;
        vertices.push(w);
        a.prev.next = w;
        b.next.prev = w;
        a.prevEdge.vEnd = w;
        b.nextEdge.vStart = w;
        a.alive = false;
        b.alive = false;
        bestEdge.alive = false;
        updateVertexMotion(w);
      }
    } else if (bestKind === 'split' && bestReflex && bestTarget) {
      const v = bestReflex;
      const e = bestTarget;
      const a = e.vStart;
      const b = e.vEnd;
      const X = bestX;
      const pa = posAt(a, tNow);
      const pb = posAt(b, tNow);
      if (Math.hypot(X[0] - pa[0], X[1] - pa[1]) <= 1e-5) {
        const w1 = {
          id: vertices.length,
          pt: pa,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: a.prev,
          next: v.next,
          prevEdge: a.prevEdge,
          nextEdge: v.nextEdge,
          alive: true,
        } as SkelVertex;
        vertices.push(w1);
        const w2 = {
          id: vertices.length,
          pt: pa,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: v.prev,
          next: a.next,
          prevEdge: v.prevEdge,
          nextEdge: e,
          alive: true,
        } as SkelVertex;
        vertices.push(w2);
        a.prev.next = w1;
        v.next.prev = w1;
        a.prevEdge.vEnd = w1;
        v.nextEdge.vStart = w1;
        v.prev.next = w2;
        a.next.prev = w2;
        v.prevEdge.vEnd = w2;
        e.vStart = w2;
        updateVertexMotion(w1);
        updateVertexMotion(w2);
        a.alive = false;
        v.alive = false;
      } else if (Math.hypot(X[0] - pb[0], X[1] - pb[1]) <= 1e-5) {
        const w1 = {
          id: vertices.length,
          pt: pb,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: v.prev,
          next: b.next,
          prevEdge: v.prevEdge,
          nextEdge: b.nextEdge,
          alive: true,
        } as SkelVertex;
        vertices.push(w1);
        const w2 = {
          id: vertices.length,
          pt: pb,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: e.vStart,
          next: v.next,
          prevEdge: e,
          nextEdge: v.nextEdge,
          alive: true,
        } as SkelVertex;
        vertices.push(w2);
        v.prev.next = w1;
        b.next.prev = w1;
        v.prevEdge.vEnd = w1;
        b.nextEdge.vStart = w1;
        e.vStart.next = w2;
        v.next.prev = w2;
        e.vEnd = w2;
        v.nextEdge.vStart = w2;
        updateVertexMotion(w1);
        updateVertexMotion(w2);
        b.alive = false;
        v.alive = false;
      } else {
        const eRight = {
          id: edges.length,
          faceId: e.faceId,
          p0: e.p0,
          u: e.u,
          n: e.n,
          vStart: null as unknown as SkelVertex,
          vEnd: b,
          tLast: tNow,
          pStartLast: X,
          pEndLast: pb,
          alive: true,
        } as SkelEdge;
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
        } as SkelVertex;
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
        } as SkelVertex;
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

  const faces: SkelFace[] = [];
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
        Math.hypot(dedup[0][0] - dedup[dedup.length - 1][0], dedup[0][1] - dedup[dedup.length - 1][1]) <
          1e-7
      ) {
        dedup.pop();
      }
      if (dedup.length < 3 || Math.abs(ringSignedAreaLocal(dedup)) < 1e-6) continue;
      if (ringSignedAreaLocal(dedup) < 0) dedup.reverse();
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
      const worldRing: PcRing = ensureCCWPairRing(
        poly[0].map(([x, y]): PcPair => [x + ox, y + oy]),
      );
      if (polygonArea2D([worldRing]) <= 1e-6) continue;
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
