import {
  computeOtrackSnap,
  computePolarOrOrthoSnap,
  computeSmartGuideSnap,
  dist2D,
  findBestSnap,
  pointToSegmentDist,
  type Coord2D,
  type OtrackHit,
  type PolarOrthoResult,
  type SmartGuideSnap,
  type SnapHit,
  type SnapMode,
} from '../../../engine';
import { ensureSnapIndex, pickToleranceM } from './state';
import type { DrawContext, PointerModifiers } from './types';

export function setSnapEnabled(ctx: DrawContext, enabled: boolean): void {
  ctx.state.snapEnabled = enabled;
  if (!enabled) ctx.state.lastSnapHit = null;
  ctx.emit();
}

export function toggleSnapMode(ctx: DrawContext, mode: SnapMode): void {
  const next = new Set(ctx.state.enabledSnapModes);
  if (next.has(mode)) next.delete(mode);
  else next.add(mode);
  ctx.state.enabledSnapModes = next;
  ctx.emit();
}

export function setOrthoEnabled(ctx: DrawContext, enabled: boolean): void {
  ctx.state.orthoEnabled = enabled;
  if (enabled) ctx.state.polarEnabled = false;
  ctx.emit();
}

export function setPolarEnabled(ctx: DrawContext, enabled: boolean): void {
  ctx.state.polarEnabled = enabled;
  if (enabled) ctx.state.orthoEnabled = false;
  ctx.emit();
}

export function setOtrackEnabled(ctx: DrawContext, enabled: boolean): void {
  ctx.state.otrackEnabled = enabled;
  if (!enabled) {
    ctx.state.otrackPoints = [];
    ctx.state.lastOtrackHit = null;
  }
  ctx.emit();
}

export function acquireOtrackPoint(
  ctx: DrawContext,
  pt: Coord2D,
  tangentAngleRad?: number,
): void {
  const { state } = ctx;
  if (!state.otrackEnabled) return;
  const existingIdx = state.otrackPoints.findIndex(
    (tp) => dist2D(tp.pt[0], tp.pt[1], pt[0], pt[1]) <= 0.01,
  );
  if (existingIdx >= 0) {
    state.otrackPoints = state.otrackPoints.filter((_, idx) => idx !== existingIdx);
  } else {
    const next = [...state.otrackPoints, { pt: [pt[0], pt[1]] as Coord2D, tangentAngleRad }];
    state.otrackPoints = next.length > 3 ? next.slice(next.length - 3) : next;
  }
  ctx.emit();
}

export function clearOtrackPoints(ctx: DrawContext): void {
  const { state } = ctx;
  if (state.otrackPoints.length === 0) return;
  state.otrackPoints = [];
  state.lastOtrackHit = null;
  ctx.emit();
}

export function startM2p(ctx: DrawContext): void {
  const { state } = ctx;
  state.m2pActive = true;
  state.m2pFirstPoint = null;
  state.statusMessage = {
    kind: 'info',
    text: 'M2P (Mitt mellan 2 punkter): klicka första referenspunkten.',
  };
  ctx.emit();
}

export function cancelM2p(ctx: DrawContext): void {
  const { state } = ctx;
  if (!state.m2pActive) return;
  state.m2pActive = false;
  state.m2pFirstPoint = null;
  ctx.emit();
}

export function resolvePoint(
  ctx: DrawContext,
  rawPt: Coord2D,
  meterPerPx: number,
  modifiers?: PointerModifiers,
  excludeEdgeIds?: ReadonlySet<string>,
  excludeNodeIds?: ReadonlySet<string>,
): {
  readonly pt: Coord2D;
  readonly snap: SnapHit | null;
  readonly guide: SmartGuideSnap | null;
  readonly otrack: OtrackHit | null;
  readonly polarOrtho: PolarOrthoResult | null;
} {
  const { state } = ctx;
  const pickTolM = pickToleranceM(meterPerPx, modifiers);
  const anchor =
    state.draftPoints.length > 0 ? state.draftPoints[state.draftPoints.length - 1] : null;
  const prev =
    state.draftPoints.length > 1 ? state.draftPoints[state.draftPoints.length - 2] : null;

  let snapHit: SnapHit | null = null;
  if (state.snapEnabled) {
    const idx = ensureSnapIndex(ctx);
    snapHit = findBestSnap(idx, {
      cursor: rawPt,
      pickToleranceM: pickTolM,
      enabledModes: state.enabledSnapModes,
      anchor,
      gridStepM: state.gridStepM,
      draftPoints: state.draftPoints,
      excludeEdgeIds,
      excludeNodeIds,
    });
  }

  const hardAxisLock = Boolean(state.orthoEnabled || modifiers?.shift);

  // 1. Point-exact OSNAP modes (and all geometric OSNAPs when hard axis lock isn't held)
  if (
    snapHit &&
    (snapHit.mode === 'endpoint' ||
      snapHit.mode === 'vertex' ||
      snapHit.mode === 'intersection' ||
      snapHit.mode === 'apparent_intersection' ||
      snapHit.mode === 'midpoint' ||
      snapHit.mode === 'quadrant' ||
      snapHit.mode === 'center' ||
      (!hardAxisLock &&
        (snapHit.mode === 'perpendicular' ||
          snapHit.mode === 'nearest' ||
          snapHit.mode === 'extension' ||
          snapHit.mode === 'parallel')))
  ) {
    if (anchor) {
      state.lastAngleRad = Math.atan2(snapHit.at[1] - anchor[1], snapHit.at[0] - anchor[0]);
    }
    return { pt: snapHit.at, snap: snapHit, guide: null, otrack: null, polarOrtho: null };
  }

  // 2. OTRACK (Object Snap Tracking from acquired reference points)
  let otrackHit: OtrackHit | null = null;
  if (state.otrackEnabled && state.otrackPoints.length > 0) {
    otrackHit = computeOtrackSnap({
      cursor: rawPt,
      trackPoints: state.otrackPoints,
      pickToleranceM: pickTolM,
      polarStepDeg: state.polarEnabled ? state.polarStepDeg : 90,
    });
    if (otrackHit && otrackHit.isIntersection) {
      if (anchor) {
        state.lastAngleRad = Math.atan2(otrackHit.at[1] - anchor[1], otrackHit.at[0] - anchor[0]);
      }
      return { pt: otrackHit.at, snap: null, guide: null, otrack: otrackHit, polarOrtho: null };
    }
  }

  const basePt = otrackHit ? otrackHit.at : snapHit ? snapHit.at : rawPt;
  if (anchor) {
    const polarOrtho = computePolarOrOrthoSnap({
      anchor,
      cursor: basePt,
      orthoEnabled: state.orthoEnabled,
      polarEnabled: state.polarEnabled,
      polarStepDeg: state.polarStepDeg,
      shiftPressed: Boolean(modifiers?.shift),
    });

    if (polarOrtho.kind === 'ortho' || polarOrtho.kind === 'shift_lock') {
      state.lastAngleRad = (polarOrtho.angleDeg * Math.PI) / 180.0;
      const keepSnap =
        snapHit &&
        dist2D(snapHit.at[0], snapHit.at[1], polarOrtho.snappedXy[0], polarOrtho.snappedXy[1]) <=
          1e-6
          ? snapHit
          : null;
      return {
        pt: polarOrtho.snappedXy,
        snap: keepSnap,
        guide: null,
        otrack: otrackHit,
        polarOrtho,
      };
    }

    if (otrackHit) {
      state.lastAngleRad = Math.atan2(otrackHit.at[1] - anchor[1], otrackHit.at[0] - anchor[0]);
      return {
        pt: otrackHit.at,
        snap: null,
        guide: null,
        otrack: otrackHit,
        polarOrtho: polarOrtho.kind === 'polar' ? polarOrtho : null,
      };
    }

    if (snapHit && snapHit.mode === 'grid') {
      state.lastAngleRad = Math.atan2(snapHit.at[1] - anchor[1], snapHit.at[0] - anchor[0]);
      return { pt: snapHit.at, snap: snapHit, guide: null, otrack: null, polarOrtho: null };
    }

    if (polarOrtho.kind === 'polar') {
      state.lastAngleRad = (polarOrtho.angleDeg * Math.PI) / 180.0;
      return {
        pt: polarOrtho.snappedXy,
        snap: null,
        guide: null,
        otrack: null,
        polarOrtho,
      };
    }

    const idx = ensureSnapIndex(ctx);
    const searchPad = Math.max(pickTolM * 60, 50);
    const guideBox = {
      minX: Math.min(anchor[0], rawPt[0]) - searchPad,
      minY: Math.min(anchor[1], rawPt[1]) - searchPad,
      maxX: Math.max(anchor[0], rawPt[0]) + searchPad,
      maxY: Math.max(anchor[1], rawPt[1]) + searchPad,
    };
    const localSegs = idx.segmentTree
      .search(guideBox)
      .filter((s) => !s.edgeId || !excludeEdgeIds?.has(s.edgeId));
    localSegs.sort(
      (a, b) =>
        pointToSegmentDist(rawPt[0], rawPt[1], a.ax, a.ay, a.bx, a.by).dist -
        pointToSegmentDist(rawPt[0], rawPt[1], b.ax, b.ay, b.bx, b.by).dist,
    );
    const refSegs = localSegs
      .slice(0, 120)
      .map((s): readonly [Coord2D, Coord2D] => [[s.ax, s.ay], [s.bx, s.by]]);

    const localVerts = idx.vertexTree
      .search(guideBox)
      .filter(
        (v) =>
          (!v.nodeId || !excludeNodeIds?.has(v.nodeId)) &&
          (!v.edgeId || !excludeEdgeIds?.has(v.edgeId)),
      );
    localVerts.sort(
      (a, b) =>
        dist2D(rawPt[0], rawPt[1], a.x, a.y) - dist2D(rawPt[0], rawPt[1], b.x, b.y),
    );
    const refVerts = localVerts.slice(0, 200).map((v): Coord2D => [v.x, v.y]);
    const guide = computeSmartGuideSnap({
      anchorXy: anchor,
      cursorXy: basePt,
      prevXy: prev,
      referenceSegments: refSegs,
      referenceVertices: refVerts,
      vertexToleranceM: pickTolM,
      alignToleranceM: pickTolM,
      forceOrtho45: false,
    });
    if (guide.kind !== 'free') {
      state.lastAngleRad = (guide.angleDeg * Math.PI) / 180.0;
      return { pt: guide.snappedXy, snap: null, guide, otrack: null, polarOrtho: null };
    }
    state.lastAngleRad = Math.atan2(basePt[1] - anchor[1], basePt[0] - anchor[0]);
    return { pt: basePt, snap: snapHit, guide, otrack: null, polarOrtho: null };
  }

  return { pt: basePt, snap: snapHit, guide: null, otrack: otrackHit, polarOrtho: null };
}
