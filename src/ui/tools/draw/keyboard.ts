import { backspace, cancel, confirmDraft } from './draft';
import { redo, undo } from './history';
import { deleteCurrentSelection, selectAll } from './selection';
import {
  acquireOtrackPoint,
  setOrthoEnabled,
  setOtrackEnabled,
  setPolarEnabled,
  setSnapEnabled,
  startM2p,
} from './snapResolve';
import { clearActiveLegend, setTool } from './toolConfig';
import type { DrawContext, KeyEventLike } from './types';

export function handleKey(ctx: DrawContext, ev: KeyEventLike): boolean {
  const { state } = ctx;
  const key = ev.key;
  const lower = key.toLowerCase();
  const mod = Boolean(ev.ctrlKey || ev.metaKey);

  if (mod && !ev.altKey && lower === 'a') {
    selectAll(ctx);
    return true;
  }
  if (mod && lower === 'z') {
    return ev.shiftKey ? redo(ctx) : undo(ctx);
  }
  if (mod && lower === 'y') {
    return redo(ctx);
  }
  if (key === 'Escape') {
    const hadActiveDraft =
      state.draftPoints.length > 0 ||
      state.m2pActive ||
      state.otrackPoints.length > 0 ||
      state.offsetSourceEdgeId !== null ||
      state.selectionOffsetActive ||
      state.filletFirstEdge !== null ||
      state.chamferFirstEdge !== null ||
      state.mergeFirstFaceId !== null ||
      state.activeDrag !== null ||
      state.pendingSelectGripDrag !== null ||
      state.altCopyDrag !== null;
    if (hadActiveDraft) {
      cancel(ctx);
    } else if (state.activeLegendMeta || state.tool !== 'select') {
      clearActiveLegend(ctx);
    } else {
      cancel(ctx);
    }
    return true;
  }
  if (key === 'Enter') {
    return confirmDraft(ctx);
  }
  if (key === 'Backspace') {
    if (state.draftPoints.length > 0) {
      return backspace(ctx);
    }
    return deleteCurrentSelection(ctx);
  }
  if (key === 'Delete') {
    if (state.draftPoints.length > 0) {
      return backspace(ctx);
    }
    return deleteCurrentSelection(ctx);
  }
  if (key === 'F3') {
    setSnapEnabled(ctx, !state.snapEnabled);
    return true;
  }
  if (key === 'F8') {
    setOrthoEnabled(ctx, !state.orthoEnabled);
    return true;
  }
  if (key === 'F10') {
    setPolarEnabled(ctx, !state.polarEnabled);
    return true;
  }
  if (key === 'F11') {
    setOtrackEnabled(ctx, !state.otrackEnabled);
    return true;
  }

  if (mod || ev.altKey) return false;
  switch (lower) {
    case 'q':
      setTool(ctx, 'select');
      return true;
    case 'i':
      setTool(ctx, 'pipette');
      return true;
    case 'w':
      setTool(ctx, 'anvandningsgrans');
      return true;
    case 'e':
      setTool(ctx, 'egenskapslinje');
      return true;
    case 'a':
      setTool(ctx, 'add_vertex');
      return true;
    case 's':
      setTool(ctx, 'remove_vertex');
      return true;
    case 'm':
      if (ev.shiftKey) {
        startM2p(ctx);
      } else {
        setTool(ctx, 'measure');
      }
      return true;
    case 't': {
      const pt = state.lastSnapHit?.at ?? state.cursorPoint;
      if (pt && state.otrackEnabled) {
        let tangRad: number | undefined;
        if (state.lastSnapHit?.target.from && state.lastSnapHit?.target.to) {
          tangRad = Math.atan2(
            state.lastSnapHit.target.to[1] - state.lastSnapHit.target.from[1],
            state.lastSnapHit.target.to[0] - state.lastSnapHit.target.from[0],
          );
        }
        acquireOtrackPoint(ctx, pt, tangRad);
        state.statusMessage = {
          kind: 'info',
          text: `OTRACK: ${state.otrackPoints.length} spårpunkt${state.otrackPoints.length === 1 ? '' : 'er'} aktiv.`,
        };
        ctx.emit();
      } else {
        setOtrackEnabled(ctx, !state.otrackEnabled);
      }
      return true;
    }
    case 'r':
      setOrthoEnabled(ctx, !state.orthoEnabled);
      return true;
    case 'f':
      state.followEdge = !state.followEdge;
      ctx.emit();
      return true;
    case 'z':
      return ev.shiftKey ? redo(ctx) : undo(ctx);
    default:
      return false;
  }
}
