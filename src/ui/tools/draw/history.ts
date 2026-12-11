import { refreshHoverPreviewAfterGraphChange } from './hud';
import { replaceSelection } from './state';
import {
  HISTORY_LIMIT,
  type CadSelection,
  type DrawContext,
  type HistoryEntry,
} from './types';

function countHistoryUnits(stack: readonly HistoryEntry[]): number {
  let units = 0;
  let i = 0;
  while (i < stack.length) {
    const grp = stack[i].group;
    units += 1;
    if (grp) {
      while (i < stack.length && stack[i].group === grp) i++;
    } else {
      i++;
    }
  }
  return units;
}

export function pushHistory(ctx: DrawContext, entry: HistoryEntry): void {
  const { state } = ctx;
  state.undoStack.push(entry);
  state.redoStack = [];
  // Trim oldest grouped unit beyond HISTORY_LIMIT
  while (countHistoryUnits(state.undoStack) > HISTORY_LIMIT) {
    const firstGroup = state.undoStack[0]?.group;
    if (!firstGroup) {
      state.undoStack.shift();
    } else {
      while (state.undoStack[0]?.group === firstGroup) {
        state.undoStack.shift();
      }
    }
  }
  state.snapDirty = true;
  state.graphRevision += 1;
}

function isSelectionAlive(ctx: DrawContext, item: CadSelection): boolean {
  const { graph } = ctx;
  if (item.kind === 'face') return graph.faces.has(item.id);
  if (item.kind === 'edge') return graph.edges.has(item.id);
  if (item.kind === 'node') return graph.nodes.has(item.id);
  if (item.kind === 'point') return graph.points.has(item.id);
  if (item.kind === 'admin') return graph.adminFeatures.has(item.id);
  return graph.getIllustrationLines().some((l) => l.id === item.id);
}

function clearTransientToolStateAfterHistory(ctx: DrawContext): void {
  const { state } = ctx;
  state.activeDrag = null;
  state.pendingSelectGripDrag = null;
  state.hoveredSelectGrip = null;
  state.altCopyDrag = null;
  state.draftPoints = [];
  state.filletFirstEdge = null;
  state.chamferFirstEdge = null;
  state.mergeFirstFaceId = null;
  state.offsetSourceEdgeId = null;
  state.splitAreaFaceId = null;
  state.transformPreview = null;
  state.transformMirrorLine = null;
  state.lastRectPreview = null;
  state.lastArcPreview = null;
  state.selectionOffsetActive = false;
  state.lastOffsetPreviews = [];
  state.lastOffsetPreview = null;
  state.selectedItems = state.selectedItems.filter((s) => isSelectionAlive(ctx, s));
  if (state.transformTarget && !isSelectionAlive(ctx, state.transformTarget)) {
    state.transformTarget = null;
  }
}

export function recordMutation(
  ctx: DrawContext,
  label: string,
  fn: () => boolean,
  group?: string,
): boolean {
  const before = ctx.graph.snapshot();
  const ok = fn();
  if (!ok) {
    ctx.graph.restoreSnapshot(before);
    ctx.emit();
    return false;
  }
  const after = ctx.graph.snapshot();
  pushHistory(ctx, { label, before, after, group });
  ctx.emit();
  return true;
}

export function undo(ctx: DrawContext): boolean {
  const { state, graph } = ctx;
  const last = state.undoStack[state.undoStack.length - 1];
  if (!last) return false;
  const group = last.group;
  const popped: HistoryEntry[] = [];
  while (state.undoStack.length > 0) {
    const top = state.undoStack[state.undoStack.length - 1];
    if (group && top.group !== group) break;
    popped.push(state.undoStack.pop()!);
    if (!group) break;
  }
  const earliest = popped[popped.length - 1];
  graph.restoreSnapshot(earliest.before);
  state.redoStack.push(...popped);
  state.snapDirty = true;
  state.graphRevision += 1;
  replaceSelection(state, null);
  clearTransientToolStateAfterHistory(ctx);
  refreshHoverPreviewAfterGraphChange(ctx);
  state.statusMessage = { kind: 'info', text: `Ångrade: ${earliest.label}` };
  ctx.emit();
  return true;
}

export function redo(ctx: DrawContext): boolean {
  const { state, graph } = ctx;
  const last = state.redoStack[state.redoStack.length - 1];
  if (!last) return false;
  const group = last.group;
  const popped: HistoryEntry[] = [];
  while (state.redoStack.length > 0) {
    const top = state.redoStack[state.redoStack.length - 1];
    if (group && top.group !== group) break;
    popped.push(state.redoStack.pop()!);
    if (!group) break;
  }
  const latest = popped[popped.length - 1];
  graph.restoreSnapshot(latest.after);
  state.undoStack.push(...popped);
  state.snapDirty = true;
  state.graphRevision += 1;
  clearTransientToolStateAfterHistory(ctx);
  refreshHoverPreviewAfterGraphChange(ctx);
  state.statusMessage = { kind: 'info', text: `Gjorde om: ${latest.label}` };
  ctx.emit();
  return true;
}
