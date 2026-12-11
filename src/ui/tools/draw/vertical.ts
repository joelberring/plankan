import {
  getOverlappingFacesForFace,
  pointInFace2D,
  type Coord2D,
} from '../../../engine';
import {
  formatVerticalLayerSpan,
  getTopSelection,
  parseOptVerticalZ,
} from './state';
import type { DrawContext, StackedVerticalFaceInfo } from './types';

export function getStackedUseFacesAt(ctx: DrawContext, pt: Coord2D): StackedVerticalFaceInfo[] {
  const out: StackedVerticalFaceInfo[] = [];
  for (const face of ctx.graph.faces.values()) {
    if (face.layer !== 'anvandningsomrade') continue;
    if (!pointInFace2D(pt[0], pt[1], face.outer, face.holes)) continue;
    const minZ = parseOptVerticalZ(face.properties['vertikal_avgransning_min']);
    const maxZ = parseOptVerticalZ(face.properties['vertikal_avgransning_max']);
    const beteckning =
      String(face.properties['kombinerad_beteckning'] ?? '').trim() ||
      String(face.properties['primar_beteckning'] ?? '').trim();
    out.push({
      id: face.id,
      beteckning,
      minZ,
      maxZ,
      hasVerticalBounds: minZ !== null || maxZ !== null,
    });
  }
  return out.sort((a, b) => {
    const aMax = a.maxZ ?? Infinity;
    const bMax = b.maxZ ?? Infinity;
    if (aMax !== bMax) return bMax - aMax;
    const aMin = a.minZ ?? -Infinity;
    const bMin = b.minZ ?? -Infinity;
    if (aMin !== bMin) return bMin - aMin;
    return a.id.localeCompare(b.id);
  });
}

export function getOverlappingVerticalUseFacesAtSelection(
  ctx: DrawContext,
): readonly StackedVerticalFaceInfo[] {
  const { state, graph } = ctx;
  const sel = getTopSelection(state);
  if (sel?.kind !== 'face') return [];
  const face = graph.faces.get(sel.id);
  if (!face) return [];
  if (
    state.lastSelectClickPt &&
    pointInFace2D(state.lastSelectClickPt[0], state.lastSelectClickPt[1], face.outer, face.holes)
  ) {
    const atPt = getStackedUseFacesAt(ctx, state.lastSelectClickPt);
    if (atPt.length > 1) return atPt;
  }
  const overlapping = getOverlappingFacesForFace(graph, face.id).filter(
    (s) => s.layer === 'anvandningsomrade',
  );
  if (overlapping.length <= 1) return [];
  const infos: StackedVerticalFaceInfo[] = [];
  for (const ov of overlapping) {
    const f = graph.faces.get(ov.id);
    if (!f) continue;
    const minZ = parseOptVerticalZ(f.properties['vertikal_avgransning_min']);
    const maxZ = parseOptVerticalZ(f.properties['vertikal_avgransning_max']);
    infos.push({
      id: f.id,
      beteckning: ov.beteckning,
      minZ,
      maxZ,
      hasVerticalBounds: minZ !== null || maxZ !== null,
    });
  }
  return infos.sort((a, b) => {
    const aMax = a.maxZ ?? Infinity;
    const bMax = b.maxZ ?? Infinity;
    if (aMax !== bMax) return bMax - aMax;
    const aMin = a.minZ ?? -Infinity;
    const bMin = b.minZ ?? -Infinity;
    if (aMin !== bMin) return bMin - aMin;
    return a.id.localeCompare(b.id);
  });
}

export function cycleSelectedVerticalLayer(ctx: DrawContext): {
  readonly id: string;
  readonly beteckning: string;
  readonly minZ: number | null;
  readonly maxZ: number | null;
  readonly index: number;
  readonly total: number;
} | null {
  const { state } = ctx;
  const stack = getOverlappingVerticalUseFacesAtSelection(ctx);
  if (stack.length <= 1) return null;
  const sel = getTopSelection(state);
  const curId = sel?.kind === 'face' ? sel.id : null;
  const curIdx = curId ? stack.findIndex((s) => s.id === curId) : -1;
  const nextIdx = (curIdx + 1) % stack.length;
  const next = stack[nextIdx];
  state.selectedItems = [{ kind: 'face', id: next.id }];
  state.statusMessage = {
    kind: 'info',
    text: `Skikt ${nextIdx + 1}/${stack.length}: ${next.beteckning || 'Användning'} (${formatVerticalLayerSpan(next.minZ, next.maxZ)})`,
  };
  ctx.emit();
  return {
    id: next.id,
    beteckning: next.beteckning,
    minZ: next.minZ,
    maxZ: next.maxZ,
    index: nextIdx,
    total: stack.length,
  };
}
