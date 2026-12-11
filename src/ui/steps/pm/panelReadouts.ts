import { formatera, type PhysicalModelConfig } from '../../../engine';
import type { PmReadoutEls } from './types';

export function makeNumInput(
  label: string,
  testId: string,
  value: number,
  min: number,
  max: number,
  step: number,
  isDisposed: () => boolean,
  onApply: (v: number) => void,
): HTMLElement {
  const wrap = document.createElement('label');
  wrap.className = 'pv-pm-mini-field';
  const lbl = document.createElement('span');
  lbl.textContent = label;
  const inp = document.createElement('input');
  inp.type = 'number';
  inp.className = 'pv-input';
  inp.min = String(min);
  inp.max = String(max);
  inp.step = String(step);
  inp.value = String(value);
  inp.setAttribute('data-testid', testId);
  inp.addEventListener('change', () => {
    if (isDisposed() || !inp.isConnected) return;
    const num = Number(inp.value);
    if (Number.isFinite(num)) {
      onApply(Math.max(min, Math.min(max, num)));
    }
  });
  wrap.append(lbl, inp);
  return wrap;
}

export function makeToggle(
  label: string,
  checked: boolean,
  testId: string,
  onChange: (next: boolean) => void,
): HTMLLabelElement {
  const lbl = document.createElement('label');
  lbl.className = 'pv-sol-check-row';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = checked;
  cb.setAttribute('data-testid', testId);
  cb.addEventListener('change', () => onChange(cb.checked));
  lbl.append(cb, document.createTextNode(label));
  return lbl;
}

export function updatePanelDimensionReadouts(
  els: PmReadoutEls,
  data: {
    readonly frame: {
      readonly widthM: number;
      readonly heightM: number;
      readonly widthMm: number;
      readonly heightMm: number;
      readonly sliceThicknessMm: number;
      readonly planBoundsLocalM?: readonly [number, number, number, number] | null;
    };
    readonly terrainGrid: {
      readonly hasTerrainData: boolean;
      readonly minZ: number;
      readonly maxZ: number;
      readonly spanM: number;
      readonly unreasonableSpanWarning: string | null;
      readonly rejectedOutliersCount: number;
    };
    readonly sliceLimitExceeded: {
      readonly count: number;
      readonly max: number;
      readonly suggestedStepM: number;
    } | null;
    readonly slices: readonly unknown[];
    readonly slicePagination: {
      readonly sheets: readonly unknown[];
      readonly workspaceWidthMm: number;
      readonly workspaceHeightMm: number;
    };
    readonly oversizedParts: readonly string[];
    readonly summaries: ReadonlyArray<{
      readonly inFrame: boolean;
      readonly demolished: boolean;
      readonly isAssumedHeight: boolean;
      readonly isDefaultHeight: boolean;
    }>;
  },
  cfg: PhysicalModelConfig,
  onUpdateConfig: (next: PhysicalModelConfig) => void,
): void {
  if (els.dimsReadoutEl) {
    const planW = data.frame.planBoundsLocalM
      ? data.frame.planBoundsLocalM[2] - data.frame.planBoundsLocalM[0]
      : 0;
    const planH = data.frame.planBoundsLocalM
      ? data.frame.planBoundsLocalM[3] - data.frame.planBoundsLocalM[1]
      : 0;
    els.dimsReadoutEl.textContent = `Modellram: ${formatera(data.frame.widthM, 0)} × ${formatera(data.frame.heightM, 0)} m (${Math.round(data.frame.widthMm)} × ${Math.round(data.frame.heightMm)} mm · skiva ${formatera(data.frame.sliceThicknessMm, 1)} mm)${planW > 0 ? ` · Plan: ${formatera(planW, 0)} × ${formatera(planH, 0)} m` : ''}`;
  }

  if (els.terrainSpanEl) {
    const tg = data.terrainGrid;
    els.terrainSpanEl.textContent = tg.hasTerrainData
      ? `Min–max höjd: ${formatera(tg.minZ, 1)}–${formatera(tg.maxZ, 1)} m (spänn ${formatera(tg.spanM, 1)} m)`
      : 'Min–max höjd: 0,0–0,0 m (spänn 0,0 m) · inga höjddata';
  }

  if (els.terrainWarnSlotEl) {
    els.terrainWarnSlotEl.replaceChildren();
    const tg = data.terrainGrid;
    if (tg.unreasonableSpanWarning || tg.rejectedOutliersCount > 0) {
      const warnBox = document.createElement('div');
      warnBox.className = 'pv-pm-warning-banner';
      warnBox.setAttribute('data-testid', 'pm-terrain-warning');
      const parts: string[] = [];
      if (tg.unreasonableSpanWarning) {
        parts.push(tg.unreasonableSpanWarning);
      }
      if (tg.rejectedOutliersCount > 0) {
        parts.push(
          `${tg.rejectedOutliersCount} avvikande höjdpunkt${tg.rejectedOutliersCount === 1 ? '' : 'er'} filtrerades bort automatiskt.`,
        );
      }
      warnBox.textContent = parts.join(' ');
      els.terrainWarnSlotEl.appendChild(warnBox);
    }
  }

  if (els.sliceLimitWarnSlotEl) {
    els.sliceLimitWarnSlotEl.replaceChildren();
    const info = data.sliceLimitExceeded;
    if (info) {
      const box = document.createElement('div');
      box.className = 'pv-pm-warning-banner';
      box.setAttribute('data-testid', 'pm-slice-limit-warning');

      const msg = document.createElement('div');
      msg.textContent = `Antalet frigolitskivor (${info.count} st) överskrider gränsen ${info.max} st. Automatisk skivgenerering har stoppats. Välj större ekvidistans eller ett mindre utsnitt, eller byt till Slät 3D-terräng.`;

      const actions = document.createElement('div');
      actions.className = 'pv-pm-warning-actions';

      const applyStepBtn = document.createElement('button');
      applyStepBtn.type = 'button';
      applyStepBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
      applyStepBtn.setAttribute('data-testid', 'pm-apply-suggested-step-btn');
      applyStepBtn.textContent = `Använd ${formatera(info.suggestedStepM, 1)} m ekvidistans`;
      applyStepBtn.addEventListener('click', () => {
        onUpdateConfig({ ...cfg, contourStepM: info.suggestedStepM });
      });

      const smoothBtn = document.createElement('button');
      smoothBtn.type = 'button';
      smoothBtn.className = 'pv-btn pv-btn-sm';
      smoothBtn.setAttribute('data-testid', 'pm-switch-smooth-terrain-btn');
      smoothBtn.textContent = 'Slät 3D-terräng';
      smoothBtn.addEventListener('click', () => {
        onUpdateConfig({ ...cfg, terrainMode: 'smooth' });
      });

      actions.append(applyStepBtn, smoothBtn);
      box.append(msg, actions);
      els.sliceLimitWarnSlotEl.appendChild(box);
    }
  }

  if (els.sheetCountEl) {
    const sliceSheetsCount = data.slices.length > 0 ? data.slicePagination.sheets.length : 0;
    const wsW = Math.round(data.slicePagination.workspaceWidthMm);
    const wsH = Math.round(data.slicePagination.workspaceHeightMm);
    els.sheetCountEl.textContent = `Skärark: ${sliceSheetsCount} frigolitark + 1 pappark (arbetsyta ${wsW} × ${wsH} mm)`;
  }

  if (els.oversizedWarnSlotEl) {
    els.oversizedWarnSlotEl.replaceChildren();
    if (data.oversizedParts.length > 0) {
      const box = document.createElement('div');
      box.className = 'pv-pm-warning-banner';
      box.setAttribute('data-testid', 'pm-oversized-warning');
      box.textContent = `${data.oversizedParts.join(' · ')}. Välj en mindre skala eller en delad modell.`;
      els.oversizedWarnSlotEl.appendChild(box);
    }
  }

  if (els.preExportSummaryEl) {
    els.preExportSummaryEl.replaceChildren();
    const tg = data.terrainGrid;
    const inFrameActive = data.summaries.filter((s) => s.inFrame && !s.demolished);
    const assumedCount = inFrameActive.filter(
      (s) => s.isAssumedHeight || s.isDefaultHeight,
    ).length;
    const sliceSheetsCount = data.slices.length > 0 ? data.slicePagination.sheets.length : 0;
    const pavingSheetsCount = 1;
    const totalSheets = sliceSheetsCount + pavingSheetsCount;

    const titleEl = document.createElement('div');
    titleEl.className = 'pv-pm-preexport-title';
    titleEl.textContent = 'Förhandskontroll före export';

    const gridEl = document.createElement('div');
    gridEl.className = 'pv-pm-preexport-list';
    const addMetric = (k: string, v: string): void => {
      const kEl = document.createElement('span');
      kEl.className = 'pv-pm-preexport-key';
      kEl.textContent = k;
      const vEl = document.createElement('span');
      vEl.textContent = v;
      gridEl.append(kEl, vEl);
    };

    const sliceText =
      cfg.terrainMode === 'smooth'
        ? 'Slät 3D-terräng'
        : data.sliceLimitExceeded
          ? `0 skivor (stoppad > ${data.sliceLimitExceeded.max})`
          : `${data.slices.length} skivor`;
    const terrainText = tg.hasTerrainData
      ? `${formatera(tg.minZ, 1)}–${formatera(tg.maxZ, 1)} m, spänn ${formatera(tg.spanM, 1)} m`
      : '0,0–0,0 m, spänn 0,0 m (inga höjddata)';

    addMetric('Modellmått', `${Math.round(data.frame.widthMm)} × ${Math.round(data.frame.heightMm)} mm`);
    addMetric('Terrängskivor', sliceText);
    addMetric('Terränghöjd', terrainText);
    addMetric('Byggnader', `${assumedCount} av ${inFrameActive.length} hus har antagen höjd`);
    addMetric('Laserark', `${totalSheets} ark (${sliceSheetsCount} frigolit + ${pavingSheetsCount} papp)`);

    const warnings: string[] = [];
    if (data.sliceLimitExceeded) {
      warnings.push(
        `Skivantalet (${data.sliceLimitExceeded.count} st) överskrider max ${data.sliceLimitExceeded.max} st.`,
      );
    }
    if (data.oversizedParts.length > 0) {
      warnings.push(`Delar överskrider arbetsyta: ${data.oversizedParts.join(', ')}.`);
    }
    if (tg.unreasonableSpanWarning) {
      warnings.push(tg.unreasonableSpanWarning);
    }
    if (tg.rejectedOutliersCount > 0) {
      warnings.push(
        `${tg.rejectedOutliersCount} avvikande höjdpunkt${tg.rejectedOutliersCount === 1 ? '' : 'er'} filtrerades bort.`,
      );
    }
    if (assumedCount > 0) {
      warnings.push(`${assumedCount} av ${inFrameActive.length} hus har antagen höjd.`);
    }

    els.preExportSummaryEl.append(titleEl, gridEl);
    if (warnings.length === 0) {
      const okEl = document.createElement('div');
      okEl.className = 'pv-pm-preexport-ok';
      okEl.setAttribute('data-testid', 'pm-preexport-warnings');
      okEl.textContent = 'Inga varningar';
      els.preExportSummaryEl.appendChild(okEl);
    } else {
      const warnList = document.createElement('ul');
      warnList.className = 'pv-pm-preexport-warn-list';
      warnList.setAttribute('data-testid', 'pm-preexport-warnings');
      for (const w of warnings) {
        const li = document.createElement('li');
        li.textContent = w;
        warnList.appendChild(li);
      }
      els.preExportSummaryEl.appendChild(warnList);
    }
  }
}
