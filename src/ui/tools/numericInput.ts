/**
 * Discrete AutoCAD/Floden numeric CAD input bar (length, angle deg/gon, @dx;dy, N ... E ...).
 * Tab switches fields, Enter commits, Esc clears/cancels.
 */

import type { DrawController } from './drawController';

export interface NumericInputBarHandles {
  readonly element: HTMLElement;
  focusCommand(): void;
  syncFromController(): void;
}

export function createNumericInputBar(
  controller: DrawController,
  onAfterCommit?: () => void,
): NumericInputBarHandles {
  const bar = document.createElement('div');
  bar.className = 'pv-cad-numeric-bar';
  bar.setAttribute('data-testid', 'cad-numeric-bar');

  const lenLbl = document.createElement('label');
  lenLbl.className = 'pv-num-lbl';
  lenLbl.textContent = 'Längd:';
  lenLbl.htmlFor = 'pv-cad-len';

  const lenInput = document.createElement('input');
  lenInput.id = 'pv-cad-len';
  lenInput.type = 'text';
  lenInput.className = 'pv-num-input';
  lenInput.style.width = '64px';
  lenInput.placeholder = '23,47';
  lenInput.setAttribute('data-testid', 'cad-length-input');

  const angLbl = document.createElement('label');
  angLbl.className = 'pv-num-lbl';
  angLbl.textContent = 'Vinkel:';
  angLbl.htmlFor = 'pv-cad-ang';

  const angInput = document.createElement('input');
  angInput.id = 'pv-cad-ang';
  angInput.type = 'text';
  angInput.className = 'pv-num-input pv-num-input-sm';
  angInput.style.width = '48px';
  angInput.placeholder = '0';
  angInput.setAttribute('data-testid', 'cad-angle-input');

  const unitBtn = document.createElement('button');
  unitBtn.type = 'button';
  unitBtn.className = 'pv-btn pv-btn-sm';
  unitBtn.setAttribute('data-testid', 'cad-angle-unit-btn');
  unitBtn.title = 'Växla vinkelenhet mellan grader (°) och gon (400)';

  const syncUnitLabel = (): void => {
    unitBtn.textContent = controller.getAngleUnit() === 'gon' ? 'gon' : '°';
  };
  syncUnitLabel();

  unitBtn.addEventListener('click', () => {
    controller.setAngleUnit(controller.getAngleUnit() === 'deg' ? 'gon' : 'deg');
    syncUnitLabel();
  });

  const cmdLbl = document.createElement('label');
  cmdLbl.className = 'pv-num-lbl';
  cmdLbl.textContent = 'Koord:';
  cmdLbl.htmlFor = 'pv-cad-cmd';

  const cmdInput = document.createElement('input');
  cmdInput.id = 'pv-cad-cmd';
  cmdInput.type = 'text';
  cmdInput.className = 'pv-num-input pv-num-input-wide';
  cmdInput.style.width = '156px';
  cmdInput.placeholder = 'N 6582400 E 142400 / @dx;dy';
  cmdInput.setAttribute('data-testid', 'cad-command-input');

  const applyBtn = document.createElement('button');
  applyBtn.type = 'button';
  applyBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  applyBtn.textContent = 'Infoga';
  applyBtn.setAttribute('data-testid', 'cad-numeric-submit-btn');

  const m2pBtn = document.createElement('button');
  m2pBtn.type = 'button';
  m2pBtn.className = 'pv-btn pv-btn-sm';
  m2pBtn.textContent = 'Mittpunkt (2 pkt)';
  m2pBtn.title = 'Mittpunkt (2 pkt) (Shift+M) — klicka 2 referenspunkter för exakt mittpunkt';
  m2pBtn.setAttribute('data-testid', 'cad-m2p-btn');
  m2pBtn.addEventListener('click', () => {
    if (controller.isM2pActive()) {
      controller.cancelM2p();
    } else {
      controller.startM2p();
    }
    onAfterCommit?.();
  });

  const submit = (): void => {
    const cmdText = cmdInput.value.trim();
    const lenText = lenInput.value.trim();
    const angText = angInput.value.trim();

    let payload = '';
    if (cmdText) {
      payload = cmdText;
    } else if (lenText && angText) {
      const unitSuffix = controller.getAngleUnit() === 'gon' ? 'g' : '°';
      payload = `${lenText} < ${angText}${unitSuffix}`;
    } else if (lenText) {
      payload = lenText;
    }

    if (!payload) return;
    const res = controller.submitNumericInput(payload);
    if (res.ok) {
      cmdInput.value = '';
      lenInput.value = '';
      angInput.value = '';
      onAfterCommit?.();
    }
  };

  applyBtn.addEventListener('click', submit);

  const handleFieldKey = (ev: KeyboardEvent): void => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      submit();
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      if (cmdInput.value || lenInput.value || angInput.value) {
        cmdInput.value = '';
        lenInput.value = '';
        angInput.value = '';
      } else {
        controller.cancel();
        (ev.target as HTMLElement).blur();
      }
    }
  };

  lenInput.addEventListener('keydown', handleFieldKey);
  angInput.addEventListener('keydown', handleFieldKey);
  cmdInput.addEventListener('keydown', handleFieldKey);

  bar.append(
    lenLbl,
    lenInput,
    angLbl,
    angInput,
    unitBtn,
    cmdLbl,
    cmdInput,
    applyBtn,
    m2pBtn,
  );

  return {
    element: bar,
    focusCommand(): void {
      cmdInput.focus();
      cmdInput.select();
    },
    syncFromController(): void {
      syncUnitLabel();
      m2pBtn.classList.toggle('is-toggled', controller.isM2pActive());
    },
  };
}
