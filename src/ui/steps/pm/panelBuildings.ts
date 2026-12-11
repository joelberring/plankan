import {
  formatera,
  type RidgeMode,
  type SurroundingRoofForm,
} from '../../../engine';
import { I18N_SV } from '../../i18n-sv';
import { makeNumInput } from './panelReadouts';
import type { PmPanelActions } from './types';

export function renderBuildingsSection(actions: PmPanelActions): HTMLElement {
  const sv = I18N_SV.step4.physicalModel;
  const data = actions.getData();
  const selectedBuildingId = actions.getSelectedBuildingId();
  const showOutsideBuildings = actions.getShowOutsideBuildings();

  const inFrameSummaries = data.summaries.filter((s) => s.inFrame);
  const outsideCount = data.summaries.length - inFrameSummaries.length;
  const visibleSummaries = showOutsideBuildings ? data.summaries : inFrameSummaries;

  const secBldg = document.createElement('div');
  secBldg.className = 'pv-pm-group';
  const hBldg = document.createElement('h4');
  hBldg.className = 'pv-panel-subheading';
  hBldg.textContent =
    outsideCount > 0 && !showOutsideBuildings
      ? `${sv.buildingsSectionHeading} (${inFrameSummaries.length})`
      : `${sv.buildingsSectionHeading} (${visibleSummaries.length})`;
  secBldg.appendChild(hBldg);

  const activeSummary =
    selectedBuildingId !== null
      ? data.summaries.find((s) => s.id === selectedBuildingId) ?? null
      : null;

  if (activeSummary) {
    const editor = document.createElement('div');
    editor.className = 'pv-pm-bldg-editor';
    editor.setAttribute('data-testid', 'pm-bldg-editor');

    const edHead = document.createElement('div');
    edHead.className = 'pv-pm-bldg-editor-head';
    const edTitle = document.createElement('strong');
    edTitle.textContent =
      activeSummary.isAssumedHeight || activeSummary.isDefaultHeight
        ? `Redigerar ${activeSummary.label} (antagen höjd *)`
        : `Redigerar ${activeSummary.label}`;
    const deselBtn = document.createElement('button');
    deselBtn.type = 'button';
    deselBtn.className = 'pv-btn pv-btn-sm';
    deselBtn.textContent = 'Stäng';
    deselBtn.addEventListener('click', () => {
      actions.setSelectedBuildingId(null);
      actions.syncSceneSelectedBuilding(null);
      actions.renderRightPanel();
    });
    edHead.append(edTitle, deselBtn);
    editor.appendChild(edHead);

    const edGrid = document.createElement('div');
    edGrid.className = 'pv-pm-grid-2';

    edGrid.appendChild(
      makeNumInput(
        sv.bldgHeightLabel,
        'pm-bldg-height-input',
        activeSummary.heightM,
        1,
        150,
        0.5,
        actions.isDisposed,
        (v) => actions.updateBuildingOverride(activeSummary.id, { heightM: v }, { syncHeight: true }),
      ),
    );

    const rfWrap = document.createElement('label');
    rfWrap.className = 'pv-pm-mini-field';
    const rfLbl = document.createElement('span');
    rfLbl.textContent = sv.bldgRoofFormLabel;
    const rfSel = document.createElement('select');
    rfSel.className = 'pv-select';
    rfSel.setAttribute('data-testid', 'pm-bldg-roof-form-select');
    for (const [val, lbl] of [
      ['platt', 'Platt'],
      ['sadeltak', 'Sadeltak'],
      ['valmat', 'Valmat'],
      ['pulpettak', 'Pulpettak'],
    ] as const) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = lbl;
      opt.selected = activeSummary.roofForm === val;
      rfSel.appendChild(opt);
    }
    rfSel.addEventListener('change', () => {
      const nextForm = rfSel.value as SurroundingRoofForm;
      const nextPitch =
        nextForm === 'platt'
          ? 0
          : activeSummary.roofPitchDeg > 0
            ? activeSummary.roofPitchDeg
            : nextForm === 'pulpettak'
              ? 15
              : 22;
      actions.updateBuildingOverride(activeSummary.id, {
        roofForm: nextForm,
        roofPitchDeg: nextPitch,
      });
    });
    rfWrap.append(rfLbl, rfSel);
    edGrid.appendChild(rfWrap);

    const pitchInpWrap = document.createElement('label');
    pitchInpWrap.className = 'pv-pm-mini-field';
    const pitchLbl = document.createElement('span');
    pitchLbl.textContent = sv.bldgRoofPitchLabel;
    const pitchInp = document.createElement('input');
    pitchInp.type = 'number';
    pitchInp.className = 'pv-input';
    pitchInp.min = '0';
    pitchInp.max = '45';
    pitchInp.step = '1';
    pitchInp.value = String(activeSummary.roofPitchDeg);
    pitchInp.disabled = activeSummary.roofForm === 'platt';
    pitchInp.setAttribute('data-testid', 'pm-bldg-roof-pitch-input');
    pitchInp.addEventListener('change', () => {
      const num = Number(pitchInp.value);
      if (Number.isFinite(num)) {
        actions.updateBuildingOverride(activeSummary.id, {
          roofPitchDeg: Math.max(0, Math.min(45, num)),
        });
      }
    });
    pitchInpWrap.append(pitchLbl, pitchInp);
    edGrid.appendChild(pitchInpWrap);

    const ridgeWrap = document.createElement('label');
    ridgeWrap.className = 'pv-pm-mini-field';
    const ridgeLbl = document.createElement('span');
    ridgeLbl.textContent = sv.bldgRidgeModeLabel;
    const ridgeSel = document.createElement('select');
    ridgeSel.className = 'pv-select';
    ridgeSel.setAttribute('data-testid', 'pm-bldg-ridge-mode-select');
    for (const [val, lbl] of [
      ['auto', 'Automatisk'],
      ['across', 'Tvärs'],
      ['angle', 'Egen vinkel'],
    ] as const) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = lbl;
      opt.selected = activeSummary.ridgeMode === val;
      ridgeSel.appendChild(opt);
    }
    ridgeSel.addEventListener('change', () => {
      actions.updateBuildingOverride(activeSummary.id, { ridgeMode: ridgeSel.value as RidgeMode });
    });
    ridgeWrap.append(ridgeLbl, ridgeSel);
    edGrid.appendChild(ridgeWrap);

    if (activeSummary.ridgeMode === 'angle') {
      edGrid.appendChild(
        makeNumInput(
          sv.bldgRidgeAngleLabel,
          'pm-bldg-ridge-angle-input',
          activeSummary.ridgeAngleDeg,
          -180,
          180,
          5,
          actions.isDisposed,
          (v) => actions.updateBuildingOverride(activeSummary.id, { ridgeAngleDeg: v }),
        ),
      );
    }

    editor.appendChild(edGrid);

    const demLbl = document.createElement('label');
    demLbl.className = 'pv-sol-check-row pv-mt-sm';
    const demCb = document.createElement('input');
    demCb.type = 'checkbox';
    demCb.checked = activeSummary.demolished;
    demCb.setAttribute('data-testid', 'pm-bldg-demolished-check');
    demCb.addEventListener('change', () => {
      actions.updateBuildingOverride(
        activeSummary.id,
        { demolished: demCb.checked },
        { syncDemolished: true },
      );
    });
    demLbl.append(demCb, document.createTextNode(sv.bldgDemolishedLabel));
    editor.appendChild(demLbl);

    secBldg.appendChild(editor);
  } else {
    const hint = document.createElement('p');
    hint.className = 'pv-hint';
    hint.textContent = sv.buildingsHint;
    secBldg.appendChild(hint);
  }

  if (outsideCount > 0) {
    const outsideBar = document.createElement('div');
    outsideBar.className = 'pv-pm-outside-bar';

    const outsideNote = document.createElement('span');
    outsideNote.className = 'pv-pm-outside-note';
    outsideNote.setAttribute('data-testid', 'pm-outside-buildings-count');
    outsideNote.textContent = `${outsideCount} utanför utsnittet`;

    const showOutLbl = document.createElement('label');
    showOutLbl.className = 'pv-sol-check-row';
    const showOutCb = document.createElement('input');
    showOutCb.type = 'checkbox';
    showOutCb.checked = showOutsideBuildings;
    showOutCb.setAttribute('data-testid', 'pm-show-outside-buildings');
    showOutCb.addEventListener('change', () => {
      actions.setShowOutsideBuildings(showOutCb.checked);
      actions.renderRightPanel();
    });
    showOutLbl.append(showOutCb, document.createTextNode('Visa även utanför utsnitt'));

    outsideBar.append(outsideNote, showOutLbl);
    secBldg.appendChild(outsideBar);
  }

  if (data.summaries.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'pv-hint';
    empty.textContent = sv.noSurroundingBuildings;
    secBldg.appendChild(empty);
  } else if (visibleSummaries.length === 0) {
    const emptyInFrame = document.createElement('p');
    emptyInFrame.className = 'pv-hint';
    emptyInFrame.textContent = 'Inga omgivande byggnader inom modellutsnittet.';
    secBldg.appendChild(emptyInFrame);
  } else {
    const bulkBar = document.createElement('div');
    bulkBar.className = 'pv-pm-bulk-bar';

    const bulkActions = document.createElement('div');
    bulkActions.className = 'pv-pm-bulk-actions';

    const btnSelAssumed = document.createElement('button');
    btnSelAssumed.type = 'button';
    btnSelAssumed.className = 'pv-btn pv-btn-sm';
    btnSelAssumed.setAttribute('data-testid', 'pm-bulk-select-assumed-btn');
    btnSelAssumed.textContent = 'Markera antagna';

    const btnSelAll = document.createElement('button');
    btnSelAll.type = 'button';
    btnSelAll.className = 'pv-btn pv-btn-sm';
    btnSelAll.setAttribute('data-testid', 'pm-bulk-select-all-btn');
    btnSelAll.textContent = 'Alla';

    const btnSelClear = document.createElement('button');
    btnSelClear.type = 'button';
    btnSelClear.className = 'pv-btn pv-btn-sm';
    btnSelClear.setAttribute('data-testid', 'pm-bulk-clear-btn');
    btnSelClear.textContent = 'Avmarkera';

    bulkActions.append(btnSelAssumed, btnSelAll, btnSelClear);

    const bulkHeightLabel = document.createElement('span');
    bulkHeightLabel.className = 'pv-pm-bulk-label';
    bulkHeightLabel.textContent = 'Sätt höjd för alla markerade (m)';

    const bulkHeightRow = document.createElement('div');
    bulkHeightRow.className = 'pv-pm-bulk-height-row';

    const bulkInp = document.createElement('input');
    bulkInp.type = 'number';
    bulkInp.className = 'pv-input';
    bulkInp.min = '1';
    bulkInp.max = '150';
    bulkInp.step = '0.5';
    bulkInp.value = actions.getBulkHeightDraft();
    bulkInp.setAttribute('aria-label', 'Sätt höjd för alla markerade');
    bulkInp.setAttribute('data-testid', 'pm-bulk-height-input');
    bulkInp.addEventListener('input', () => {
      actions.setBulkHeightDraft(bulkInp.value);
    });

    const bulkApplyBtn = document.createElement('button');
    bulkApplyBtn.type = 'button';
    bulkApplyBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
    bulkApplyBtn.setAttribute('data-testid', 'pm-bulk-height-apply-btn');

    const syncBulkApplyState = (): void => {
      const selectedVisible = visibleSummaries.filter((s) =>
        actions.selectedBulkBuildingIds.has(s.id),
      );
      bulkApplyBtn.disabled = selectedVisible.length === 0;
      bulkApplyBtn.textContent =
        selectedVisible.length > 0
          ? `Sätt höjd (${selectedVisible.length})`
          : 'Sätt höjd';
    };

    bulkApplyBtn.addEventListener('click', () => {
      const parsed = Number(bulkInp.value);
      if (!Number.isFinite(parsed)) return;
      const targetIds = visibleSummaries
        .filter((s) => actions.selectedBulkBuildingIds.has(s.id))
        .map((s) => s.id);
      actions.setBulkHeightDraft(String(parsed));
      actions.applyBulkBuildingHeight(targetIds, parsed);
    });

    bulkHeightRow.append(bulkInp, bulkApplyBtn);
    bulkBar.append(bulkActions, bulkHeightLabel, bulkHeightRow);
    secBldg.appendChild(bulkBar);

    const bldgList = document.createElement('div');
    bldgList.className = 'pv-sol-buildings-list';
    bldgList.setAttribute('data-testid', 'pm-bldg-list');

    const rowCheckboxes = new Map<string, HTMLInputElement>();
    for (const s of visibleSummaries.slice(0, 60)) {
      const rowWrap = document.createElement('div');
      rowWrap.className = 'pv-pm-bldg-row';

      const selCb = document.createElement('input');
      selCb.type = 'checkbox';
      selCb.className = 'pv-pm-bldg-check';
      selCb.checked = actions.selectedBulkBuildingIds.has(s.id);
      selCb.setAttribute('aria-label', `Markera ${s.label}`);
      selCb.setAttribute('data-testid', 'pm-bldg-select');
      selCb.dataset.buildingId = s.id;
      selCb.addEventListener('change', () => {
        if (selCb.checked) actions.selectedBulkBuildingIds.add(s.id);
        else actions.selectedBulkBuildingIds.delete(s.id);
        syncBulkApplyState();
      });
      rowCheckboxes.set(s.id, selCb);

      const row = document.createElement('button');
      row.type = 'button';
      row.className =
        s.id === selectedBuildingId ? 'pv-pm-bldg-item is-active' : 'pv-pm-bldg-item';
      row.setAttribute('data-testid', `pm-bldg-item-${s.id}`);

      const left = document.createElement('span');
      left.className = 'pv-pm-bldg-item-label';
      const roofTxt =
        s.roofForm === 'platt' ? 'Platt' : `${s.roofForm} ${Math.round(s.roofPitchDeg)}°`;
      left.textContent = `${s.label} · ${formatera(s.heightM, 1)} m · ${roofTxt}`;

      const metaWrap = document.createElement('span');
      metaWrap.className = 'pv-pm-bldg-meta';
      if (s.isAssumedHeight || s.isDefaultHeight) {
        const assumedBadge = document.createElement('span');
        assumedBadge.className = 'pv-pm-assumed-badge';
        assumedBadge.setAttribute('data-testid', 'pm-assumed-height-badge');
        assumedBadge.textContent = 'Antagen höjd *';
        metaWrap.appendChild(assumedBadge);
      }

      const right = document.createElement('span');
      right.className = 'pv-pm-bldg-tag';
      right.textContent = s.demolished ? 'Rivs' : s.inFrame ? 'I ram' : 'Utanför';
      metaWrap.appendChild(right);

      row.append(left, metaWrap);
      row.addEventListener('click', () => {
        actions.setSelectedBuildingId(s.id);
        actions.syncSceneSelectedBuilding(s.id);
        actions.renderRightPanel();
      });
      rowWrap.append(selCb, row);
      bldgList.appendChild(rowWrap);
    }

    btnSelAssumed.addEventListener('click', () => {
      actions.selectedBulkBuildingIds.clear();
      for (const s of visibleSummaries) {
        if (s.isAssumedHeight || s.isDefaultHeight) {
          actions.selectedBulkBuildingIds.add(s.id);
        }
      }
      for (const [id, cb] of rowCheckboxes.entries()) {
        cb.checked = actions.selectedBulkBuildingIds.has(id);
      }
      syncBulkApplyState();
    });

    btnSelAll.addEventListener('click', () => {
      for (const s of visibleSummaries) {
        actions.selectedBulkBuildingIds.add(s.id);
      }
      for (const [id, cb] of rowCheckboxes.entries()) {
        cb.checked = actions.selectedBulkBuildingIds.has(id);
      }
      syncBulkApplyState();
    });

    btnSelClear.addEventListener('click', () => {
      actions.selectedBulkBuildingIds.clear();
      for (const cb of rowCheckboxes.values()) {
        cb.checked = false;
      }
      syncBulkApplyState();
    });

    syncBulkApplyState();

    if (visibleSummaries.length > 60) {
      const more = document.createElement('p');
      more.className = 'pv-hint';
      more.textContent = `Visar de 60 första av ${visibleSummaries.length} omgivande byggnader.`;
      bldgList.appendChild(more);
    }
    secBldg.appendChild(bldgList);
  }

  return secBldg;
}
