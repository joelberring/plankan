import type { Coord2D } from '../../../engine';
import { attachCadShortcuts } from '../../tools/shortcuts';
import { openToolWheel } from '../../tools/toolWheel';
import type { StatusBarHandle } from './statusBar';
import type { ToolOptionsBarHandle } from './toolOptionsBar';
import {
  CSS_PX_PER_MM,
  hideActiveHoverTooltip,
  type ActiveBoxDragState,
  type RitaMutableState,
  type Step2Callbacks,
  type Step2State,
} from './types';
import type { ViewportCanvasHandle } from './viewportCanvas';

export interface CanvasInteractionsHandle {
  readonly isLabelDragActive: () => boolean;
  readonly getBoxDragState: () => ActiveBoxDragState | null;
  readonly cleanup: () => void;
}

export function attachCanvasInteractions(
  elements: {
    readonly viewportEl: HTMLElement;
    readonly canvas: HTMLCanvasElement;
    readonly offsetBar: HTMLElement;
  },
  state: Step2State,
  callbacks: Step2Callbacks,
  mutable: RitaMutableState,
  viewport: ViewportCanvasHandle,
  hooks: {
    readonly statusBarHandle: StatusBarHandle;
    readonly toolOptionsHandle: ToolOptionsBarHandle;
    readonly closeOsnapPopover: () => void;
    readonly syncPanel: () => void;
    readonly syncControls: () => void;
  },
): CanvasInteractionsHandle {
  const { viewportEl, canvas, offsetBar } = elements;
  const { controller } = state;

  let spacePanning = false;
  let closeToolWheel: (() => void) | null = null;
  let activeLabelDrag: {
    key: string;
    pointerId: number;
    startX: number;
    startY: number;
    offsetE: number;
    offsetN: number;
    moved: boolean;
    downWorld: Coord2D;
    downMods: { ctrl: boolean; shift: boolean; alt: boolean; pointerType: 'mouse' | 'touch' | 'pen' };
  } | null = null;
  let panState: {
    pointerId: number;
    startX: number;
    startY: number;
    startCenterE: number;
    startCenterN: number;
    moved: boolean;
    pendingSelectIfClick: boolean;
    downWorld: Coord2D;
    downMods: { ctrl: boolean; shift: boolean; alt: boolean; pointerType: 'mouse' | 'touch' | 'pen' };
  } | null = null;
  let rightPanState: {
    pointerId: number;
    startX: number;
    startY: number;
    startCenterE: number;
    startCenterN: number;
    moved: boolean;
  } | null = null;
  let suppressNextContextMenuUntil = 0;
  let boxDragState: ActiveBoxDragState | null = null;
  let activeIllTextDrag: {
    pointId: string;
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    offsetE: number;
    offsetN: number;
    moved: boolean;
    downWorld: Coord2D;
    downMods: { ctrl: boolean; shift: boolean; alt: boolean; pointerType: 'mouse' | 'touch' | 'pen' };
  } | null = null;

  let otrackHoverTimer: number | null = null;
  let lastHoverSnapKey = '';
  const clearOtrackHoverTimer = (): void => {
    if (otrackHoverTimer !== null) {
      window.clearTimeout(otrackHoverTimer);
      otrackHoverTimer = null;
    }
  };

  canvas.addEventListener('pointerdown', (ev) => {
    if (closeToolWheel) {
      closeToolWheel();
      closeToolWheel = null;
    }

    const pt = viewport.clientToWorld(ev.clientX, ev.clientY);
    const pType =
      ev.pointerType === 'touch' || ev.pointerType === 'pen' ? ev.pointerType : 'mouse';
    const mods = {
      ctrl: ev.ctrlKey || ev.metaKey,
      shift: ev.shiftKey,
      alt: ev.altKey,
      pointerType: pType,
    } as const;

    // Middle mouse OR Space+left click pans
    if (ev.button === 1 || (ev.button === 0 && spacePanning)) {
      ev.preventDefault();
      const c = viewport.getCenter();
      panState = {
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        startCenterE: c.e,
        startCenterN: c.n,
        moved: true,
        pendingSelectIfClick: false,
        downWorld: pt,
        downMods: mods,
      };
      viewportEl.classList.add('is-panning');
      canvas.setPointerCapture(ev.pointerId);
      return;
    }

    // Right mouse drag (>= 4 px) pans; quick right click (< 4 px) opens tool wheel via contextmenu
    if (ev.button === 2) {
      const c = viewport.getCenter();
      rightPanState = {
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        startCenterE: c.e,
        startCenterN: c.n,
        moved: false,
      };
      try {
        canvas.setPointerCapture(ev.pointerId);
      } catch {
        // Ignore synthetic pointer events without capture support
      }
      return;
    }

    if (ev.button !== 0) return;

    const curTool = controller.getTool();
    const curDraft = controller.getDraftState();
    if (
      curTool === 'select' &&
      curDraft.selectionOffsetActive &&
      curDraft.selectionOffsetDirection === 'click' &&
      !ev.altKey &&
      !ev.ctrlKey &&
      !ev.metaKey
    ) {
      controller.pointerDown(pt, viewport.meterPerPx(), mods);
      hooks.syncPanel();
      hooks.syncControls();
      viewport.scheduleDraw();
      return;
    }
    if (curTool === 'illustration_text') {
      viewport.openInlineTextInput(ev.clientX, ev.clientY, pt);
      return;
    }

    if ((curTool === 'select' || curTool === 'move_label') && !ev.altKey) {
      const hitLbl = viewport.hitTestPlacedLabel(ev.clientX, ev.clientY);
      if (hitLbl) {
        activeLabelDrag = {
          key: hitLbl.key,
          pointerId: ev.pointerId,
          startX: ev.clientX,
          startY: ev.clientY,
          offsetE: hitLbl.worldE - pt[0],
          offsetN: hitLbl.worldN - pt[1],
          moved: false,
          downWorld: pt,
          downMods: mods,
        };
        mutable.hoveredLabelKey = hitLbl.key;
        canvas.setPointerCapture(ev.pointerId);
        viewport.scheduleDraw();
        return;
      }
      if (curTool === 'select' && !ev.shiftKey) {
        const hitIllId = controller.hitTestIllustrationText(pt, viewport.meterPerPx() * 8);
        if (hitIllId) {
          const illPt = controller.graph.points.get(hitIllId);
          if (illPt) {
            activeIllTextDrag = {
              pointId: hitIllId,
              pointerId: ev.pointerId,
              startX: ev.clientX,
              startY: ev.clientY,
              origX: illPt.x,
              origY: illPt.y,
              offsetE: illPt.x - pt[0],
              offsetN: illPt.y - pt[1],
              moved: false,
              downWorld: pt,
              downMods: mods,
            };
            canvas.setPointerCapture(ev.pointerId);
            viewport.scheduleDraw();
            return;
          }
        }
      }
      if (curTool === 'move_label') {
        return;
      }
    }

    // Direct vertex/grip drag in Markera (Q) when pointerDown hits a selected grip
    if (
      curTool === 'select' &&
      !ev.altKey &&
      !ev.shiftKey &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      !curDraft.selectionOffsetActive
    ) {
      const gripHit = controller.hitTestSelectedGripAt(pt, viewport.meterPerPx(), mods);
      if (gripHit) {
        controller.pointerDown(pt, viewport.meterPerPx(), mods);
        try {
          canvas.setPointerCapture(ev.pointerId);
        } catch {
          // Ignore synthetic pointer events without capture support
        }
        return;
      }
    }

    // In 'select' tool, regular left-drag (>= 4 px) draws AutoCAD window/crossing selection box
    if (curTool === 'select' && !ev.altKey) {
      boxDragState = {
        mode: 'select',
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        currentX: ev.clientX,
        currentY: ev.clientY,
        startWorld: pt,
        currentWorld: pt,
        moved: false,
        mods,
      };
      canvas.setPointerCapture(ev.pointerId);
      return;
    }

    // In 'delete' tool, left-drag (>= 4 px) draws red dashed crossing sweep box
    if (curTool === 'delete') {
      boxDragState = {
        mode: 'delete',
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        currentX: ev.clientX,
        currentY: ev.clientY,
        startWorld: pt,
        currentWorld: pt,
        moved: false,
        mods,
      };
      canvas.setPointerCapture(ev.pointerId);
      return;
    }

    if (controller.getTool() === 'select' && ev.altKey) {
      controller.pointerDown(pt, viewport.meterPerPx(), mods);
      canvas.setPointerCapture(ev.pointerId);
      return;
    }

    if (controller.getTool() === 'magic_fill') {
      const previewBefore = controller.getDraftState().magicFillPreview;
      if (previewBefore && !previewBefore.ok && previewBefore.openGaps.length > 0) {
        mutable.lastMagicFailPoint = pt;
        mutable.lastMagicFailGaps = previewBefore.openGaps.filter((g) => g.distanceM <= 0.25);
      } else {
        mutable.lastMagicFailPoint = null;
        mutable.lastMagicFailGaps = [];
      }
    }

    controller.pointerDown(pt, viewport.meterPerPx(), mods);
    if (controller.getDraftState().activeVertexDrag) {
      canvas.setPointerCapture(ev.pointerId);
    }
  });

  canvas.addEventListener('pointermove', (ev) => {
    const pt = viewport.clientToWorld(ev.clientX, ev.clientY);
    callbacks.onCursorMoved(pt[1], pt[0]);

    if (activeLabelDrag && activeLabelDrag.pointerId === ev.pointerId) {
      const distPx = Math.hypot(
        ev.clientX - activeLabelDrag.startX,
        ev.clientY - activeLabelDrag.startY,
      );
      if (!activeLabelDrag.moved && distPx > (controller.getTool() === 'move_label' ? 2 : 4)) {
        activeLabelDrag.moved = true;
      }
      if (activeLabelDrag.moved) {
        mutable.localLabelPositions = {
          ...mutable.localLabelPositions,
          [activeLabelDrag.key]: [
            pt[0] + activeLabelDrag.offsetE,
            pt[1] + activeLabelDrag.offsetN,
          ],
        };
        canvas.style.cursor = 'grabbing';
        viewport.scheduleDraw();
      }
      return;
    }

    if (rightPanState && rightPanState.pointerId === ev.pointerId) {
      const dxPx = ev.clientX - rightPanState.startX;
      const dyPx = ev.clientY - rightPanState.startY;
      if (!rightPanState.moved && Math.hypot(dxPx, dyPx) >= 4) {
        rightPanState.moved = true;
        viewportEl.classList.add('is-panning');
      }
      if (rightPanState.moved) {
        const dxMm = dxPx / CSS_PX_PER_MM;
        const dyMm = dyPx / CSS_PX_PER_MM;
        const mPerMm = viewport.getScale() / 1000.0;
        viewport.setCenter(
          rightPanState.startCenterE - dxMm * mPerMm,
          rightPanState.startCenterN + dyMm * mPerMm,
        );
        viewport.scheduleDraw();
        return;
      }
    }

    if (activeIllTextDrag && activeIllTextDrag.pointerId === ev.pointerId) {
      const distPx = Math.hypot(
        ev.clientX - activeIllTextDrag.startX,
        ev.clientY - activeIllTextDrag.startY,
      );
      if (!activeIllTextDrag.moved && distPx >= 4) {
        activeIllTextDrag.moved = true;
      }
      if (activeIllTextDrag.moved) {
        controller.graph.movePointFeature(
          activeIllTextDrag.pointId,
          pt[0] + activeIllTextDrag.offsetE,
          pt[1] + activeIllTextDrag.offsetN,
        );
        canvas.style.cursor = 'grabbing';
        viewport.scheduleDraw();
      }
      return;
    }

    if (boxDragState && boxDragState.pointerId === ev.pointerId) {
      const distPx = Math.hypot(
        ev.clientX - boxDragState.startX,
        ev.clientY - boxDragState.startY,
      );
      if (!boxDragState.moved && distPx >= 4) {
        boxDragState.moved = true;
      }
      boxDragState.currentX = ev.clientX;
      boxDragState.currentY = ev.clientY;
      boxDragState.currentWorld = pt;
      if (boxDragState.moved) {
        viewport.scheduleDraw();
        return;
      }
    }

    if (panState && panState.pointerId === ev.pointerId) {
      const dxPx = ev.clientX - panState.startX;
      const dyPx = ev.clientY - panState.startY;
      if (!panState.moved && Math.hypot(dxPx, dyPx) > 4) {
        panState.moved = true;
        viewportEl.classList.add('is-panning');
      }
      if (panState.moved) {
        const dxMm = dxPx / CSS_PX_PER_MM;
        const dyMm = dyPx / CSS_PX_PER_MM;
        const mPerMm = viewport.getScale() / 1000.0;
        viewport.setCenter(
          panState.startCenterE - dxMm * mPerMm,
          panState.startCenterN + dyMm * mPerMm,
        );
        viewport.scheduleDraw();
        return;
      }
    }

    if (controller.getTool() === 'select' || controller.getTool() === 'move_label') {
      const hoverHit = viewport.hitTestPlacedLabel(ev.clientX, ev.clientY);
      const nextKey = hoverHit?.key ?? null;
      if (nextKey !== mutable.hoveredLabelKey) {
        mutable.hoveredLabelKey = nextKey;
        canvas.style.cursor = nextKey ? 'move' : '';
        viewport.scheduleDraw();
      }
    } else if (mutable.hoveredLabelKey) {
      mutable.hoveredLabelKey = null;
      canvas.style.cursor = '';
    }

    const pType =
      ev.pointerType === 'touch' || ev.pointerType === 'pen' ? ev.pointerType : 'mouse';
    controller.pointerMove(pt, viewport.meterPerPx(), {
      ctrl: ev.ctrlKey || ev.metaKey,
      shift: ev.shiftKey,
      alt: ev.altKey,
      pointerType: pType,
    });

    const postMoveDraft = controller.getDraftState();
    if (controller.getTool() === 'select') {
      if (postMoveDraft.activeVertexDrag) {
        canvas.style.cursor = 'grabbing';
      } else if (postMoveDraft.hoveredSelectGrip) {
        canvas.style.cursor = 'grab';
      } else if (mutable.hoveredLabelKey) {
        canvas.style.cursor = 'move';
      } else {
        canvas.style.cursor = '';
      }
    }

    // AutoCAD / Illustrator Smart Guides hover-to-acquire OTRACK point (450 ms dwell on exact OSNAP)
    const snap = controller.getDraftState().snapHit;
    if (
      controller.isOtrackEnabled() &&
      controller.getTool() !== 'select' &&
      snap &&
      (snap.mode === 'vertex' ||
        snap.mode === 'endpoint' ||
        snap.mode === 'midpoint' ||
        snap.mode === 'intersection' ||
        snap.mode === 'center' ||
        snap.mode === 'quadrant')
    ) {
      const key = `${snap.at[0].toFixed(4)}:${snap.at[1].toFixed(4)}`;
      if (key !== lastHoverSnapKey) {
        lastHoverSnapKey = key;
        clearOtrackHoverTimer();
        const snappedAt: Coord2D = [snap.at[0], snap.at[1]];
        const tang =
          snap.target.from && snap.target.to
            ? Math.atan2(
                snap.target.to[1] - snap.target.from[1],
                snap.target.to[0] - snap.target.from[0],
              )
            : undefined;
        otrackHoverTimer = window.setTimeout(() => {
          otrackHoverTimer = null;
          if (!mutable.destroyed && controller.isOtrackEnabled()) {
            const already = controller
              .getOtrackPoints()
              .some((tp) => Math.hypot(tp.pt[0] - snappedAt[0], tp.pt[1] - snappedAt[1]) <= 0.01);
            if (!already) {
              controller.acquireOtrackPoint(snappedAt, tang);
            }
          }
        }, 450);
      }
    } else {
      lastHoverSnapKey = '';
      clearOtrackHoverTimer();
    }
  });

  const endPointer = (ev: PointerEvent, isCancel: boolean): void => {
    if (activeLabelDrag && activeLabelDrag.pointerId === ev.pointerId) {
      const drag = activeLabelDrag;
      activeLabelDrag = null;
      canvas.style.cursor = mutable.hoveredLabelKey ? 'move' : '';
      if (canvas.hasPointerCapture(ev.pointerId)) {
        canvas.releasePointerCapture(ev.pointerId);
      }
      if (drag.moved && !isCancel) {
        callbacks.onLabelPositionsChanged?.({ ...mutable.localLabelPositions });
        if (controller.getTool() === 'move_label') {
          hooks.toolOptionsHandle.resetKey();
          hooks.toolOptionsHandle.sync();
        }
        viewport.scheduleDraw();
      } else if (!isCancel && controller.getTool() === 'select') {
        controller.pointerDown(drag.downWorld, viewport.meterPerPx(), drag.downMods);
        controller.pointerUp(drag.downWorld, viewport.meterPerPx(), drag.downMods);
        hooks.syncPanel();
      }
      return;
    }

    if (rightPanState && rightPanState.pointerId === ev.pointerId) {
      const rp = rightPanState;
      rightPanState = null;
      viewportEl.classList.remove('is-panning');
      if (canvas.hasPointerCapture(ev.pointerId)) {
        canvas.releasePointerCapture(ev.pointerId);
      }
      if (rp.moved) {
        suppressNextContextMenuUntil = performance.now() + 350;
        const c = viewport.getCenter();
        callbacks.onViewChanged(c.e, c.n, viewport.getScale());
      }
      return;
    }

    if (activeIllTextDrag && activeIllTextDrag.pointerId === ev.pointerId) {
      const drag = activeIllTextDrag;
      activeIllTextDrag = null;
      canvas.style.cursor = '';
      if (canvas.hasPointerCapture(ev.pointerId)) {
        canvas.releasePointerCapture(ev.pointerId);
      }
      if (drag.moved && !isCancel) {
        const curPt = controller.graph.points.get(drag.pointId);
        if (curPt) {
          const finalX = curPt.x;
          const finalY = curPt.y;
          controller.graph.movePointFeature(drag.pointId, drag.origX, drag.origY);
          controller.movePointInHistory(drag.pointId, finalX, finalY, 'Flytta illustrationstext');
        }
        viewport.scheduleDraw();
      } else if (drag.moved && isCancel) {
        controller.graph.movePointFeature(drag.pointId, drag.origX, drag.origY);
        viewport.scheduleDraw();
      } else if (!isCancel) {
        controller.pointerDown(drag.downWorld, viewport.meterPerPx(), drag.downMods);
        controller.pointerUp(drag.downWorld, viewport.meterPerPx(), drag.downMods);
        hooks.syncPanel();
      }
      return;
    }

    if (boxDragState && boxDragState.pointerId === ev.pointerId) {
      const bd = boxDragState;
      boxDragState = null;
      if (canvas.hasPointerCapture(ev.pointerId)) {
        canvas.releasePointerCapture(ev.pointerId);
      }
      if (bd.moved && !isCancel) {
        if (bd.mode === 'delete') {
          controller.deleteInBox(bd.startWorld, bd.currentWorld);
        } else {
          const selectMode = bd.currentX >= bd.startX ? 'window' : 'crossing';
          controller.selectInBox(bd.startWorld, bd.currentWorld, selectMode, bd.mods.shift);
        }
        hooks.syncPanel();
        hooks.syncControls();
        viewport.scheduleDraw();
      } else if (!isCancel) {
        controller.pointerDown(bd.startWorld, viewport.meterPerPx(), bd.mods);
        controller.pointerUp(bd.startWorld, viewport.meterPerPx(), bd.mods);
        hooks.syncPanel();
        viewport.scheduleDraw();
      }
      return;
    }

    if (panState && panState.pointerId === ev.pointerId) {
      const ps = panState;
      panState = null;
      viewportEl.classList.remove('is-panning');
      if (canvas.hasPointerCapture(ev.pointerId)) {
        canvas.releasePointerCapture(ev.pointerId);
      }
      if (ps.moved) {
        const c = viewport.getCenter();
        callbacks.onViewChanged(c.e, c.n, viewport.getScale());
        return;
      }
      if (!isCancel && ps.pendingSelectIfClick) {
        controller.pointerDown(ps.downWorld, viewport.meterPerPx(), ps.downMods);
        controller.pointerUp(ps.downWorld, viewport.meterPerPx(), ps.downMods);
        hooks.syncPanel();
      }
      return;
    }

    if (ev.button === 0 || isCancel) {
      if (isCancel && controller.getDraftState().activeVertexDrag) {
        controller.cancel();
      } else {
        const pt = viewport.clientToWorld(ev.clientX, ev.clientY);
        const pType =
          ev.pointerType === 'touch' || ev.pointerType === 'pen' ? ev.pointerType : 'mouse';
        controller.pointerUp(pt, viewport.meterPerPx(), {
          ctrl: ev.ctrlKey || ev.metaKey,
          shift: ev.shiftKey,
          alt: ev.altKey,
          pointerType: pType,
        });
      }
      if (canvas.hasPointerCapture(ev.pointerId)) {
        canvas.releasePointerCapture(ev.pointerId);
      }
    }
  };

  canvas.addEventListener('pointerup', (ev) => endPointer(ev, false));
  canvas.addEventListener('pointercancel', (ev) => endPointer(ev, true));
  canvas.addEventListener('pointerleave', () => {
    clearOtrackHoverTimer();
    if (mutable.hoveredLabelKey) {
      mutable.hoveredLabelKey = null;
      canvas.style.cursor = '';
      viewport.scheduleDraw();
    } else if (canvas.style.cursor === 'grab' || canvas.style.cursor === 'grabbing') {
      canvas.style.cursor = '';
    }
    if (!panState && !activeLabelDrag && !controller.getDraftState().activeVertexDrag) {
      controller.clearHoverPreview();
    }
  });

  canvas.addEventListener('dblclick', (ev) => {
    if (controller.getTool() === 'select' || controller.getTool() === 'move_label') {
      const hitLbl = viewport.hitTestPlacedLabel(ev.clientX, ev.clientY);
      if (hitLbl && hitLbl.isCustom) {
        ev.preventDefault();
        const next = { ...mutable.localLabelPositions };
        delete next[hitLbl.key];
        mutable.localLabelPositions = next;
        callbacks.onLabelPositionsChanged?.(next);
        hooks.toolOptionsHandle.resetKey();
        hooks.toolOptionsHandle.sync();
        viewport.scheduleDraw();
        return;
      }
    }
    if (controller.getDraftState().draftPoints.length >= 2) {
      ev.preventDefault();
      controller.confirmDraft();
    }
  });

  canvas.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    if (rightPanState?.moved || performance.now() < suppressNextContextMenuUntil) {
      suppressNextContextMenuUntil = 0;
      return;
    }
    if (closeToolWheel) {
      closeToolWheel();
      closeToolWheel = null;
    }
    closeToolWheel = openToolWheel({
      viewportEl,
      clientX: ev.clientX,
      clientY: ev.clientY,
      activeTool: controller.getTool(),
      canUndo: controller.canUndo(),
      canRedo: controller.canRedo(),
      snapEnabled: controller.isSnapEnabled(),
      orthoEnabled: controller.isOrthoEnabled(),
      polarEnabled: controller.isPolarEnabled(),
      drafting: controller.getDraftState().draftPoints.length > 0,
      onSelectTool: (tool) => controller.setTool(tool),
      onUndo: () => controller.undo(),
      onRedo: () => controller.redo(),
      onToggleSnap: () => controller.setSnapEnabled(!controller.isSnapEnabled()),
      onToggleOrtho: () => controller.setOrthoEnabled(!controller.isOrthoEnabled()),
      onTogglePolar: () => controller.setPolarEnabled(!controller.isPolarEnabled()),
      onStartM2p: () => controller.startM2p(),
      onFinishDraft: () => controller.confirmDraft(),
    });
  });

  canvas.addEventListener(
    'wheel',
    (ev) => {
      viewport.handleWheel(ev);
    },
    { passive: false },
  );

  const onSpaceDown = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') {
      hideActiveHoverTooltip();
      hooks.closeOsnapPopover();
      viewport.closeInlineTextInput();
      if (closeToolWheel) {
        closeToolWheel();
        closeToolWheel = null;
      }
      if (boxDragState || activeLabelDrag || activeIllTextDrag) {
        if (activeIllTextDrag) {
          controller.graph.movePointFeature(
            activeIllTextDrag.pointId,
            activeIllTextDrag.origX,
            activeIllTextDrag.origY,
          );
        }
        boxDragState = null;
        activeLabelDrag = null;
        activeIllTextDrag = null;
        canvas.style.cursor = '';
        viewport.scheduleDraw();
      }
      return;
    }
    if (ev.code === 'Space') {
      const tgt = ev.target as HTMLElement | null;
      if (tgt && tgt.closest('input, textarea, select, [contenteditable="true"]')) return;
      ev.preventDefault();
      spacePanning = true;
      viewportEl.classList.add('is-pan-ready');
    } else if (ev.key === 'Tab') {
      const tgt = ev.target as HTMLElement | null;
      if (!tgt || !tgt.closest('input, textarea, select')) {
        if (controller.getDraftState().draftPoints.length > 0) {
          ev.preventDefault();
          if (hooks.statusBarHandle.isNumericBarCollapsed()) {
            hooks.statusBarHandle.setNumericBarCollapsed(false);
          }
          hooks.statusBarHandle.numBar.focusCommand();
        }
      }
    }
  };
  const onSpaceUp = (ev: KeyboardEvent): void => {
    if (ev.code === 'Space') {
      spacePanning = false;
      viewportEl.classList.remove('is-pan-ready');
    }
  };
  window.addEventListener('keydown', onSpaceDown);
  window.addEventListener('keyup', onSpaceUp);

  const detachShortcuts = attachCadShortcuts(controller, {
    isBlocked: () => {
      if (state.isModalOpen?.()) return true;
      const active = document.activeElement as HTMLElement | null;
      if (active && offsetBar.contains(active) && active.closest('input, textarea, select')) {
        return true;
      }
      return false;
    },
    onAfterCommand: () => {
      hooks.syncControls();
      viewport.scheduleDraw();
    },
  });

  return {
    isLabelDragActive: () => activeLabelDrag !== null,
    getBoxDragState: () => boxDragState,
    cleanup: () => {
      clearOtrackHoverTimer();
      if (closeToolWheel) closeToolWheel();
      detachShortcuts();
      window.removeEventListener('keydown', onSpaceDown);
      window.removeEventListener('keyup', onSpaceUp);
    },
  };
}
