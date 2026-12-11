import {
  dist2D,
  formatera,
  offsetEdgeChains,
  pointInFace2D,
  stitchPolylinesForOffset,
  type BoundaryRole,
  type Coord2D,
  type GraphFace,
  type OffsetSideOrDirection,
} from '../../../engine';
import { recordMutation } from './history';
import type {
  CadSelection,
  CommitSelectionOffsetOptions,
  DrawContext,
  OffsetDirectionMode,
} from './types';

export function hasOffsettableSelection(ctx: DrawContext): boolean {
  const { state, graph } = ctx;
  for (const item of state.selectedItems) {
    if (item.kind === 'edge' && graph.edges.has(item.id)) return true;
    if (item.kind === 'face' && graph.faces.has(item.id)) return true;
    if (
      item.kind === 'illustration_linje' &&
      graph.getIllustrationLines().some((l) => l.id === item.id)
    ) {
      return true;
    }
  }
  return false;
}

export function cancelSelectionOffset(ctx: DrawContext): void {
  const { state } = ctx;
  const hadOffset =
    state.selectionOffsetActive ||
    state.lastOffsetPreviews.length > 0 ||
    state.lastOffsetPreview !== null;
  if (!hadOffset) return;
  state.selectionOffsetActive = false;
  state.lastOffsetPreviews = [];
  state.lastOffsetPreview = null;
  if (state.statusMessage?.text.startsWith('Förskjutning')) {
    state.statusMessage = null;
  }
  ctx.emit();
}

function collectSelectionOffsetGeometry(ctx: DrawContext): {
  edgePolylines: Coord2D[][];
  faces: GraphFace[];
  onlyIllustration: boolean;
} {
  const { state, graph } = ctx;
  const edgePolylines: Coord2D[][] = [];
  const selectedEdgeIds = new Set<string>();
  const rawFaces: GraphFace[] = [];
  let hasNonIll = false;
  let hasIll = false;

  const illById = new Map(graph.getIllustrationLines().map((l) => [l.id, l]));
  for (const item of state.selectedItems) {
    if (item.kind === 'edge') {
      const poly = graph.getEdgePolyline(item.id);
      if (poly.length >= 2) {
        edgePolylines.push(poly);
        selectedEdgeIds.add(item.id);
        hasNonIll = true;
      }
    } else if (item.kind === 'illustration_linje') {
      const il = illById.get(item.id);
      if (il && il.coords.length >= 2) {
        edgePolylines.push(il.coords.map(([x, y]): Coord2D => [x, y]));
        hasIll = true;
      }
    } else if (item.kind === 'face') {
      const face = graph.faces.get(item.id);
      if (face) {
        rawFaces.push(face);
        hasNonIll = true;
      }
    }
  }

  const faces = rawFaces.filter((face) => {
    if (face.outerEdgeIds.length === 0) return true;
    return !face.outerEdgeIds.every((eid) => selectedEdgeIds.has(eid));
  });

  return {
    edgePolylines,
    faces,
    onlyIllustration: hasIll && !hasNonIll,
  };
}

function computeSelectionOffsetPolylines(
  ctx: DrawContext,
  distM: number,
  sidePtOrDir: OffsetSideOrDirection,
): { polys: Coord2D[][]; onlyIllustration: boolean } {
  if (!Number.isFinite(distM) || distM <= 0) {
    return { polys: [], onlyIllustration: false };
  }
  const { edgePolylines, faces, onlyIllustration } = collectSelectionOffsetGeometry(ctx);
  const outPolys: Coord2D[][] = [];

  if (edgePolylines.length > 0) {
    const chains = stitchPolylinesForOffset(edgePolylines, 1e-4);
    const offsetChains = offsetEdgeChains(chains, distM, sidePtOrDir, 5.0);
    outPolys.push(...offsetChains);
  }

  for (const face of faces) {
    let faceDir: 'outward' | 'inward';
    if (Array.isArray(sidePtOrDir)) {
      faceDir = pointInFace2D(sidePtOrDir[0], sidePtOrDir[1], face.outer, face.holes)
        ? 'inward'
        : 'outward';
    } else if (sidePtOrDir === 'inward' || sidePtOrDir === 'left') {
      faceDir = 'inward';
    } else {
      faceDir = 'outward';
    }
    outPolys.push(...offsetEdgeChains([face.outer], distM, faceDir, 5.0));
    if (face.holes.length > 0) {
      const holeDir: 'outward' | 'inward' = faceDir === 'outward' ? 'inward' : 'outward';
      outPolys.push(...offsetEdgeChains(face.holes, distM, holeDir, 5.0));
    }
  }

  return { polys: outPolys, onlyIllustration };
}

export function refreshSelectionOffsetPreview(ctx: DrawContext, sidePt?: Coord2D): void {
  const { state } = ctx;
  if (!state.selectionOffsetActive || !hasOffsettableSelection(ctx)) {
    state.lastOffsetPreviews = [];
    state.lastOffsetPreview = null;
    return;
  }
  let sideArg: OffsetSideOrDirection;
  if (state.selectionOffsetDirection === 'click') {
    sideArg = sidePt ?? state.rawCursorPoint ?? state.cursorPoint ?? 'outward';
  } else {
    sideArg = state.selectionOffsetDirection;
  }
  const { polys } = computeSelectionOffsetPolylines(ctx, state.parallelDistanceM, sideArg);
  state.lastOffsetPreviews = polys;
  state.lastOffsetPreview = polys[0] ?? null;
}

export function syncSelectionOffsetAfterSelectionChange(ctx: DrawContext): void {
  const { state } = ctx;
  if (!state.selectionOffsetActive) return;
  if (!hasOffsettableSelection(ctx)) {
    state.selectionOffsetActive = false;
    state.lastOffsetPreviews = [];
    state.lastOffsetPreview = null;
    return;
  }
  refreshSelectionOffsetPreview(ctx);
}

export function startOffsetFromSelection(
  ctx: DrawContext,
  opts?: {
    readonly distanceM?: number;
    readonly direction?: OffsetDirectionMode;
    readonly role?: BoundaryRole;
  },
): boolean {
  const { state } = ctx;
  if (!hasOffsettableSelection(ctx)) {
    state.statusMessage = { kind: 'err', text: 'Markera minst en linje eller yta först.' };
    ctx.emit();
    return false;
  }
  if (opts?.distanceM !== undefined && Number.isFinite(opts.distanceM) && opts.distanceM > 0) {
    state.parallelDistanceM = opts.distanceM;
  }
  const { edgePolylines, faces, onlyIllustration } = collectSelectionOffsetGeometry(ctx);
  const stitched = edgePolylines.length > 0 ? stitchPolylinesForOffset(edgePolylines, 1e-4) : [];
  const hasClosedChain = stitched.some(
    (c) =>
      c.length >= 4 &&
      dist2D(c[0][0], c[0][1], c[c.length - 1][0], c[c.length - 1][1]) <= 1e-4,
  );
  state.selectionOffsetDirection =
    opts?.direction ?? (faces.length > 0 || hasClosedChain ? 'outward' : 'click');
  if (opts?.role) {
    state.selectionOffsetTargetRole = opts.role;
  } else if (onlyIllustration) {
    state.selectionOffsetTargetRole = 'illustration';
  }
  state.selectionOffsetActive = true;
  refreshSelectionOffsetPreview(ctx);
  state.statusMessage = {
    kind: 'info',
    text:
      state.selectionOffsetDirection === 'click'
        ? `Förskjutning (${formatera(state.parallelDistanceM, 2)} m): peka och klicka på mål-sidan, eller välj Utåt/Inåt.`
        : `Förskjutning (${formatera(state.parallelDistanceM, 2)} m): tryck Verkställ eller Enter.`,
  };
  ctx.emit();
  return true;
}

export function commitDirectionalOffsetFromSelection(
  ctx: DrawContext,
  optsOrSide?: CommitSelectionOffsetOptions | OffsetSideOrDirection,
  distanceOverrideM?: number,
  roleOverride?: BoundaryRole,
): boolean {
  const { state, graph } = ctx;
  if (!hasOffsettableSelection(ctx)) {
    state.statusMessage = { kind: 'err', text: 'Markera minst en linje eller yta först.' };
    ctx.emit();
    return false;
  }

  let distM = state.parallelDistanceM;
  let role: BoundaryRole = state.selectionOffsetTargetRole;
  let sideArg: OffsetSideOrDirection | undefined;

  if (Array.isArray(optsOrSide)) {
    sideArg = optsOrSide as Coord2D;
  } else if (typeof optsOrSide === 'string') {
    sideArg = optsOrSide;
  } else if (optsOrSide && typeof optsOrSide === 'object') {
    const opts = optsOrSide as CommitSelectionOffsetOptions;
    if (opts.distanceM !== undefined) distM = opts.distanceM;
    if (opts.role) role = opts.role;
    if (opts.sidePt) {
      sideArg = opts.sidePt;
    } else if (opts.direction === 'outward' || opts.direction === 'inward') {
      sideArg = opts.direction;
    } else if (opts.direction === 'click') {
      sideArg = state.rawCursorPoint ?? state.cursorPoint ?? 'outward';
    }
  }

  if (distanceOverrideM !== undefined) distM = distanceOverrideM;
  if (roleOverride) role = roleOverride;

  if (!Number.isFinite(distM) || distM <= 0) {
    state.statusMessage = { kind: 'err', text: 'Förskjutningsmåttet måste vara större än 0 m.' };
    ctx.emit();
    return false;
  }

  if (!sideArg) {
    sideArg =
      state.selectionOffsetDirection === 'click'
        ? (state.rawCursorPoint ?? state.cursorPoint ?? 'outward')
        : state.selectionOffsetDirection;
  }

  state.parallelDistanceM = distM;
  const { polys, onlyIllustration } = computeSelectionOffsetPolylines(ctx, distM, sideArg);
  if (polys.length === 0) {
    state.statusMessage = {
      kind: 'err',
      text: 'Kunde inte skapa förskjutning (degenererad eller kollapsad geometri).',
    };
    ctx.emit();
    return false;
  }

  return recordMutation(ctx, `Parallellförskjutning (${formatera(distM, 2)} m)`, () => {
    const created: CadSelection[] = [];
    for (const poly of polys) {
      if (poly.length < 2) continue;
      if (role === 'illustration' && onlyIllustration) {
        const id = graph.addIllustrationLine(poly);
        if (id) created.push({ kind: 'illustration_linje', id });
      } else {
        const ids = graph.addEdge(poly, [role], {});
        for (const id of ids) {
          created.push({ kind: 'edge', id });
        }
      }
    }
    if (created.length === 0) return false;
    state.selectedItems = created;
    state.selectionOffsetActive = false;
    state.lastOffsetPreviews = [];
    state.lastOffsetPreview = null;
    state.statusMessage = {
      kind: 'info',
      text: `Skapade ${created.length} ${created.length === 1 ? 'förskjuten linje' : 'förskjutna linjer'} (${formatera(distM, 2)} m).`,
    };
    return true;
  });
}
