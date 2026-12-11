import { formateraHogst, type BoundaryRole } from '../../../engine';
import type { DrawController, DrawDraftState, OffsetDirectionMode } from '../../tools/drawController';
import { parseSvFloat } from './types';

export interface OffsetBarHandle {
  readonly offsetSelectionBtn: HTMLButtonElement;
  readonly offsetBar: HTMLDivElement;
  readonly sync: (draft: DrawDraftState, tool: string, drafting: boolean) => void;
}

export function createOffsetBar(controller: DrawController): OffsetBarHandle {
  const offsetSelectionBtn = document.createElement('button');
  offsetSelectionBtn.type = 'button';
  offsetSelectionBtn.className = 'pv-btn pv-btn-sm';
  offsetSelectionBtn.style.borderRadius = '0px';
  offsetSelectionBtn.setAttribute('data-testid', 'cad-offset-selection-btn');
  offsetSelectionBtn.textContent = 'Offset…';
  offsetSelectionBtn.title = 'Parallellförskjut markerade linjer eller yta (t.ex. för husmån)';
  offsetSelectionBtn.hidden = true;

  // Compact inline Studio-themed offset bar (0px flat, no styles.css edits)
  const offsetBar = document.createElement('div');
  offsetBar.className = 'pv-cad-tool-options cad-offset-bar';
  offsetBar.setAttribute('data-testid', 'cad-offset-bar');
  offsetBar.style.borderRadius = '0px';
  offsetBar.style.border = 'var(--border-subtle)';
  offsetBar.style.background = 'var(--glass-bg-strong)';
  offsetBar.style.boxShadow = 'var(--glass-shadow)';
  offsetBar.hidden = true;

  const offsetDistLbl = document.createElement('label');
  offsetDistLbl.className = 'pv-num-lbl';
  offsetDistLbl.textContent = 'Offset (m):';

  const offsetDistInp = document.createElement('input');
  offsetDistInp.type = 'text';
  offsetDistInp.className = 'pv-num-input pv-num-input-sm';
  offsetDistInp.style.borderRadius = '0px';
  offsetDistInp.setAttribute('data-testid', 'cad-offset-dist-input');
  offsetDistInp.value = formateraHogst(controller.getParallelDistanceM(), 2);

  const offsetDirGroup = document.createElement('div');
  offsetDirGroup.className = 'pv-btn-group';
  offsetDirGroup.style.gap = '2px';

  const makeOffsetDirBtn = (
    dir: OffsetDirectionMode,
    label: string,
    testId: string,
  ): HTMLButtonElement => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pv-btn pv-btn-sm';
    btn.style.borderRadius = '0px';
    btn.textContent = label;
    btn.setAttribute('data-testid', testId);
    btn.addEventListener('click', () => {
      controller.setSelectionOffsetDirection(dir);
    });
    return btn;
  };
  const offsetOutwardBtn = makeOffsetDirBtn('outward', 'Utåt', 'cad-offset-dir-outward');
  const offsetInwardBtn = makeOffsetDirBtn('inward', 'Inåt', 'cad-offset-dir-inward');
  const offsetClickBtn = makeOffsetDirBtn('click', 'Klicka sida', 'cad-offset-dir-click');
  offsetDirGroup.append(offsetOutwardBtn, offsetInwardBtn, offsetClickBtn);

  const offsetRoleSel = document.createElement('select');
  offsetRoleSel.className = 'pv-select pv-select-sm';
  offsetRoleSel.style.borderRadius = '0px';
  offsetRoleSel.setAttribute('data-testid', 'cad-offset-role-select');
  for (const [val, txt] of [
    ['egenskapsgrans', 'Egenskapsgräns'],
    ['anvandningsgrans', 'Användningsgräns'],
    ['planomradesgrans', 'Plangräns'],
    ['sekundar_egenskapsgrans', 'Sekundär egenskapsgräns (+)'],
    ['egenskapslinje', 'Egenskapslinje'],
    ['illustration', 'Illustrationslinje'],
  ] as const) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = txt;
    offsetRoleSel.appendChild(opt);
  }
  offsetRoleSel.value = controller.getSelectionOffsetTargetRole();
  offsetRoleSel.addEventListener('change', () => {
    controller.setSelectionOffsetTargetRole(offsetRoleSel.value as BoundaryRole);
  });

  const offsetApplyBtn = document.createElement('button');
  offsetApplyBtn.type = 'button';
  offsetApplyBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  offsetApplyBtn.style.borderRadius = '0px';
  offsetApplyBtn.textContent = 'Verkställ';
  offsetApplyBtn.setAttribute('data-testid', 'cad-offset-apply-btn');

  const offsetCancelBtn = document.createElement('button');
  offsetCancelBtn.type = 'button';
  offsetCancelBtn.className = 'pv-btn pv-btn-sm';
  offsetCancelBtn.style.borderRadius = '0px';
  offsetCancelBtn.textContent = 'Avbryt';
  offsetCancelBtn.setAttribute('data-testid', 'cad-offset-cancel-btn');

  const commitOffsetFromBar = (): void => {
    const parsed = parseSvFloat(offsetDistInp.value);
    if (parsed !== null && parsed > 0) {
      controller.setParallelDistanceM(parsed);
      controller.commitDirectionalOffsetFromSelection({ distanceM: parsed });
    } else {
      controller.commitDirectionalOffsetFromSelection();
    }
  };

  offsetRoleSel.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Escape') {
      ev.preventDefault();
      controller.cancelSelectionOffset();
      offsetRoleSel.blur();
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      commitOffsetFromBar();
      offsetRoleSel.blur();
    }
  });

  offsetDistInp.addEventListener('input', () => {
    const v = parseSvFloat(offsetDistInp.value);
    if (v !== null && v > 0) {
      controller.setParallelDistanceM(v);
    }
  });
  offsetDistInp.addEventListener('change', () => {
    const v = parseSvFloat(offsetDistInp.value);
    if (v !== null && v > 0) {
      controller.setParallelDistanceM(v);
      offsetDistInp.value = formateraHogst(v, 2);
    }
  });
  offsetDistInp.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Enter') {
      ev.preventDefault();
      commitOffsetFromBar();
      offsetDistInp.blur();
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      controller.cancelSelectionOffset();
      offsetDistInp.blur();
    }
  });

  offsetApplyBtn.addEventListener('click', () => {
    commitOffsetFromBar();
  });
  offsetCancelBtn.addEventListener('click', () => {
    controller.cancelSelectionOffset();
  });
  offsetSelectionBtn.addEventListener('click', () => {
    if (controller.getDraftState().selectionOffsetActive) {
      controller.cancelSelectionOffset();
      return;
    }
    if (controller.startOffsetFromSelection()) {
      offsetDistInp.value = formateraHogst(controller.getParallelDistanceM(), 2);
      offsetDistInp.focus();
      offsetDistInp.select();
    }
  });

  offsetBar.append(
    offsetDistLbl,
    offsetDistInp,
    offsetDirGroup,
    offsetRoleSel,
    offsetApplyBtn,
    offsetCancelBtn,
  );

  const sync = (draft: DrawDraftState, tool: string, drafting: boolean): void => {
    const canOffsetSel = !drafting && tool === 'select' && controller.hasOffsettableSelection();
    offsetSelectionBtn.hidden = !canOffsetSel;
    offsetSelectionBtn.classList.toggle('is-toggled', canOffsetSel && draft.selectionOffsetActive);

    const showOffsetBar = canOffsetSel && draft.selectionOffsetActive;
    offsetBar.hidden = !showOffsetBar;
    if (showOffsetBar) {
      if (document.activeElement !== offsetDistInp) {
        offsetDistInp.value = formateraHogst(draft.selectionOffsetDistanceM, 2);
      }
      offsetOutwardBtn.classList.toggle('is-toggled', draft.selectionOffsetDirection === 'outward');
      offsetInwardBtn.classList.toggle('is-toggled', draft.selectionOffsetDirection === 'inward');
      offsetClickBtn.classList.toggle('is-toggled', draft.selectionOffsetDirection === 'click');
      offsetRoleSel.value = draft.selectionOffsetTargetRole;
    }
  };

  return { offsetSelectionBtn, offsetBar, sync };
}
