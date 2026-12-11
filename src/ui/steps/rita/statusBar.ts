import { Check, Trash2, X } from 'lucide';
import { formatera, getOverlappingFacesForFace } from '../../../engine';
import { I18N_SV } from '../../i18n-sv';
import { setElementTooltip } from '../../tooltip';
import {
  CAD_TOOL_HINTS_SV,
  formatSymbolTypLabelSv,
  type DrawController,
} from '../../tools/drawController';
import { createNumericInputBar, type NumericInputBarHandles } from '../../tools/numericInput';
import type { OffsetBarHandle } from './offsetBar';
import { hideActiveHoverTooltip, makeIcon, type RitaMutableState } from './types';

export interface StatusBarHandle {
  readonly statusBar: HTMLDivElement;
  readonly numBar: NumericInputBarHandles;
  readonly isNumericBarCollapsed: () => boolean;
  readonly setNumericBarCollapsed: (collapsed: boolean) => void;
  readonly syncStatusControls: () => void;
}

export function createStatusBar(
  controller: DrawController,
  mutable: RitaMutableState,
  offsetHandle: OffsetBarHandle,
  viewportEl: HTMLElement,
  callbacks: {
    readonly onSyncControls: () => void;
    readonly onScheduleDraw: () => void;
    readonly onCloseOsnapPopover: () => void;
    readonly onCloseInlineTextInput: () => void;
  },
): StatusBarHandle {
  const statusBar = document.createElement('div');
  statusBar.className = 'pv-cad-status-bar';
  statusBar.style.flexWrap = 'nowrap';
  const statusTextEl = document.createElement('span');
  statusTextEl.className = 'pv-muted';
  statusTextEl.style.flex = '1 1 auto';
  statusTextEl.style.minWidth = '0';
  statusTextEl.style.overflow = 'hidden';
  statusTextEl.style.textOverflow = 'ellipsis';
  statusTextEl.style.whiteSpace = 'nowrap';
  statusTextEl.setAttribute('data-testid', 'cad-status-text');

  const draftActionsEl = document.createElement('div');
  draftActionsEl.className = 'pv-cad-draft-actions';
  draftActionsEl.style.flexShrink = '0';

  const finishDraftBtn = document.createElement('button');
  finishDraftBtn.type = 'button';
  finishDraftBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  finishDraftBtn.setAttribute('data-testid', 'cad-finish-draft-btn');
  finishDraftBtn.append(makeIcon(Check), document.createTextNode('Slutför (Enter)'));
  finishDraftBtn.addEventListener('click', () => {
    controller.confirmDraft();
  });

  const cancelDraftBtn = document.createElement('button');
  cancelDraftBtn.type = 'button';
  cancelDraftBtn.className = 'pv-btn pv-btn-sm';
  cancelDraftBtn.setAttribute('data-testid', 'cad-cancel-draft-btn');
  cancelDraftBtn.append(makeIcon(X), document.createTextNode('Avbryt (Esc)'));
  cancelDraftBtn.addEventListener('click', () => {
    hideActiveHoverTooltip();
    callbacks.onCloseOsnapPopover();
    callbacks.onCloseInlineTextInput();
    controller.handleKey({ key: 'Escape' });
  });

  const bridgeGapsBtn = document.createElement('button');
  bridgeGapsBtn.type = 'button';
  bridgeGapsBtn.className = 'pv-btn pv-btn-sm pv-btn-warn';
  bridgeGapsBtn.setAttribute('data-testid', 'bridge-gaps-btn');
  bridgeGapsBtn.hidden = true;
  bridgeGapsBtn.addEventListener('click', () => {
    if (!mutable.lastMagicFailPoint || mutable.lastMagicFailGaps.length === 0) return;
    const maxGap = Math.max(...mutable.lastMagicFailGaps.map((g) => g.distanceM));
    controller.commitMagicFillAt(mutable.lastMagicFailPoint, undefined, maxGap + 0.005);
    mutable.lastMagicFailPoint = null;
    mutable.lastMagicFailGaps = [];
  });

  let numericBarCollapsed = false;
  const numBar = createNumericInputBar(controller, () => {
    callbacks.onSyncControls();
    callbacks.onScheduleDraw();
  });

  const toggleNumericBarBtn = document.createElement('button');
  toggleNumericBarBtn.type = 'button';
  toggleNumericBarBtn.className = 'pv-btn pv-btn-sm pv-toggle-num-btn';
  toggleNumericBarBtn.setAttribute('data-testid', 'toggle-numeric-bar-btn');
  toggleNumericBarBtn.setAttribute('aria-expanded', 'true');
  setElementTooltip(toggleNumericBarBtn, { title: 'Visa eller dölj mått- och koordinatraden', side: 'top' });
  toggleNumericBarBtn.textContent = 'Mått ▾';
  const setNumericBarCollapsed = (collapsed: boolean): void => {
    numericBarCollapsed = collapsed;
    numBar.element.hidden = collapsed;
    toggleNumericBarBtn.setAttribute('aria-expanded', String(!collapsed));
    toggleNumericBarBtn.textContent = collapsed ? 'Mått ▴' : 'Mått ▾';
    callbacks.onScheduleDraw();
  };
  toggleNumericBarBtn.addEventListener('click', () => {
    setNumericBarCollapsed(!numericBarCollapsed);
  });

  const cycleLayerBtn = document.createElement('button');
  cycleLayerBtn.type = 'button';
  cycleLayerBtn.className = 'pv-btn pv-btn-sm';
  cycleLayerBtn.setAttribute('data-testid', 'rita-zlayer-cycle-btn');
  cycleLayerBtn.textContent = I18N_SV.step2.zLayerCycleBtn;
  cycleLayerBtn.hidden = true;
  cycleLayerBtn.addEventListener('click', () => {
    controller.cycleSelectedVerticalLayer();
  });

  const deleteSelectionBtn = document.createElement('button');
  deleteSelectionBtn.type = 'button';
  deleteSelectionBtn.className = 'pv-btn pv-btn-sm pv-btn-warn';
  deleteSelectionBtn.setAttribute('data-testid', 'cad-delete-selection-btn');
  deleteSelectionBtn.hidden = true;
  deleteSelectionBtn.addEventListener('click', () => {
    controller.deleteCurrentSelection();
  });

  draftActionsEl.append(
    cycleLayerBtn,
    offsetHandle.offsetSelectionBtn,
    deleteSelectionBtn,
    bridgeGapsBtn,
    finishDraftBtn,
    cancelDraftBtn,
    toggleNumericBarBtn,
  );
  statusBar.append(statusTextEl, draftActionsEl);

  const syncStatusControls = (): void => {
    const draft = controller.getDraftState();
    const tool = draft.tool;
    const drafting = draft.draftPoints.length > 0;
    const hasSubState =
      drafting ||
      Boolean(draft.activeLegendMeta) ||
      draft.m2pState.active ||
      draft.selectionOffsetActive ||
      draft.otrackPoints.length > 0 ||
      draft.filletFirstEdgeId !== null ||
      draft.chamferFirstEdgeId !== null ||
      draft.mergeFirstFaceId !== null;
    finishDraftBtn.hidden = !drafting || draft.draftPoints.length < 2;
    cancelDraftBtn.hidden = !hasSubState && tool === 'select';

    const stackedUseAtSel =
      tool === 'select' && !drafting
        ? controller.getOverlappingVerticalUseFacesAtSelection()
        : [];
    if (stackedUseAtSel.length > 1) {
      const selId = controller.getSelection()?.id ?? '';
      const curIdx = stackedUseAtSel.findIndex((s) => s.id === selId);
      cycleLayerBtn.hidden = false;
      cycleLayerBtn.textContent =
        curIdx >= 0
          ? `${I18N_SV.step2.zLayerCycleBtn} (${curIdx + 1}/${stackedUseAtSel.length})`
          : I18N_SV.step2.zLayerCycleBtn;
    } else {
      cycleLayerBtn.hidden = true;
    }

    offsetHandle.sync(draft, tool, drafting);

    const selSummary = controller.getSelectionSummary();
    if (!drafting && selSummary.count >= 1) {
      deleteSelectionBtn.hidden = false;
      deleteSelectionBtn.replaceChildren(
        makeIcon(Trash2, 13),
        document.createTextNode(`Ta bort (${selSummary.count} st)`),
      );
      deleteSelectionBtn.title = selSummary.text
        ? `Ta bort ${selSummary.text} (Backspace / Delete)`
        : 'Ta bort markering (Backspace / Delete)';
    } else {
      deleteSelectionBtn.hidden = true;
    }

    if (
      tool === 'magic_fill' &&
      draft.magicFillPreview &&
      !draft.magicFillPreview.ok &&
      draft.magicFillPreview.openGaps.length > 0
    ) {
      const smallGaps = draft.magicFillPreview.openGaps.filter((g) => g.distanceM <= 0.25);
      if (smallGaps.length > 0 && draft.cursorPoint) {
        mutable.lastMagicFailPoint = draft.cursorPoint;
        mutable.lastMagicFailGaps = smallGaps;
        const maxCm = formatera(Math.max(...smallGaps.map((g) => g.distanceM)) * 100, 1);
        bridgeGapsBtn.hidden = false;
        bridgeGapsBtn.textContent = `Slut glapp (${maxCm} cm) & fyll yta`;
      } else {
        bridgeGapsBtn.hidden = true;
      }
    } else if (tool !== 'magic_fill') {
      mutable.lastMagicFailPoint = null;
      mutable.lastMagicFailGaps = [];
      bridgeGapsBtn.hidden = true;
    } else if (mutable.lastMagicFailGaps.length === 0) {
      bridgeGapsBtn.hidden = true;
    }

    if (draft.statusMessage) {
      statusTextEl.textContent = draft.statusMessage.text;
      statusTextEl.className = draft.statusMessage.kind === 'err' ? 'pv-status-err' : 'pv-status-info';
    } else if (draft.activeLegendMeta) {
      const lm = draft.activeLegendMeta;
      if (lm.targetLayer === 'egenskapspunkt') {
        statusTextEl.textContent = `${lm.title}: Klicka på kartan för att placera punktbestämmelsen.`;
      } else if (lm.targetLayer === 'egenskapslinje') {
        statusTextEl.textContent =
          draft.legendLineMode === 'edge'
            ? `${lm.title}: Klicka på en gränslinje för att sätta eller ta bort bestämmelsen.`
            : `${lm.title}: Klicka brytpunkter för att rita linjen (Enter slutför).`;
      } else if (draft.legendAreaMode === 'stamp') {
        statusTextEl.textContent = `${lm.title}: Klicka på de ytor där bestämmelsen ska gälla (klicka igen för att ta bort).`;
      } else if (draft.legendAreaMode === 'rect') {
        statusTextEl.textContent = `${lm.title}: Klicka 3 punkter för att rita en rektangel.`;
      } else {
        statusTextEl.textContent = `${lm.title}: Klicka hörn för att rita nytt område (klicka startpunkten eller tryck Enter).`;
      }
      statusTextEl.className = 'pv-muted';
    } else {
      const selectedItems = controller.getSelectedItems();
      const sel = controller.getSelection();
      if (tool === 'select' && draft.hoveredSelectGrip) {
        statusTextEl.textContent = 'Dra punkt för att flytta — snäpper mot grundkartan';
        statusTextEl.className = 'pv-status-info';
      } else if (tool === 'select' && selectedItems.length > 1) {
        statusTextEl.textContent = `Markerat: ${selSummary.text || `${selSummary.count} st`} — tryck Backspace/Delete eller klicka Ta bort`;
        statusTextEl.className = 'pv-status-info';
      } else if (tool === 'select' && sel?.kind === 'face') {
        const stack = getOverlappingFacesForFace(controller.graph, sel.id);
        if (stack.length > 0) {
          const ordered = [...stack].sort((a, b) => {
            if (a.layer !== b.layer) {
              return a.layer === 'anvandningsomrade' ? -1 : 1;
            }
            const la = a.beteckning || formatSymbolTypLabelSv(a.symbolTyp) || '';
            const lb = b.beteckning || formatSymbolTypLabelSv(b.symbolTyp) || '';
            return la.localeCompare(lb, 'sv');
          });
          const labels: string[] = [];
          for (const s of ordered) {
            if (s.layer === 'anvandningsomrade') {
              const ff = controller.graph.faces.get(s.id);
              const prim = ff ? String(ff.properties['primar_beteckning'] ?? '').trim() : '';
              const sec = ff ? String(ff.properties['sekundar_anvandning'] ?? '').trim() : '';
              if (prim && sec) {
                labels.push(`${prim} + ${sec}`);
                continue;
              }
            }
            labels.push(
              s.beteckning ||
                formatSymbolTypLabelSv(s.symbolTyp) ||
                (s.layer === 'anvandningsomrade' ? 'Användning' : 'Egenskap'),
            );
          }
          const provCount = ordered.reduce((acc, s) => {
            if (s.layer !== 'anvandningsomrade') return acc + 1;
            const ff = controller.graph.faces.get(s.id);
            return acc + (ff && String(ff.properties['sekundar_anvandning'] ?? '').trim() ? 2 : 1);
          }, 0);
          const countLbl =
            provCount === 1 ? '1 bestämmelse' : `${provCount} bestämmelser`;
          statusTextEl.textContent =
            mutable.activePanelTab === 'teckenforklaring'
              ? `Vald plats: ${labels.join(', ')} (${countLbl}) — öppna fliken Objekt för att redigera`
              : `Vald plats: ${labels.join(', ')} (${countLbl}) — redigera i Objekt`;
          statusTextEl.className = 'pv-status-info';
        } else {
          statusTextEl.textContent = CAD_TOOL_HINTS_SV[tool];
          statusTextEl.className = 'pv-muted';
        }
      } else if (tool === 'select' && selSummary.count === 1 && selSummary.text) {
        statusTextEl.textContent = `Markerat: ${selSummary.text} — tryck Backspace/Delete eller klicka Ta bort`;
        statusTextEl.className = 'pv-status-info';
      } else {
        statusTextEl.textContent = CAD_TOOL_HINTS_SV[tool];
        statusTextEl.className = 'pv-muted';
      }
    }

    statusTextEl.title = statusTextEl.textContent ?? '';
    viewportEl.dataset.tool = tool;
    numBar.syncFromController();
  };

  return {
    statusBar,
    numBar,
    isNumericBarCollapsed: () => numericBarCollapsed,
    setNumericBarCollapsed,
    syncStatusControls,
  };
}
