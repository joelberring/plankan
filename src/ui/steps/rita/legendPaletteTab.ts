import { Focus, Import, Type } from 'lucide';
import {
  formatera,
  NEUTRAL_PROFILE_ID,
  parseDecimal,
} from '../../../engine';
import { I18N_SV } from '../../i18n-sv';
import { renderBoundarySwatchSvg, renderLegendSwatchSvg } from '../../legend/legendSwatch';
import {
  countLegendItemUsage,
  legendItemDisplayTitle,
  type PlanLegendItem,
} from '../../legend/planLegend';
import { setElementTooltip } from '../../tooltip';
import type { LegendControllerHandle } from './legendController';
import {
  makeExtraBoundarySwatchSvg,
  makeIcon,
  type RitaMutableState,
  type RitaViewportBridge,
  type Step2Callbacks,
  type Step2State,
} from './types';

export function renderLegendPaletteTab(
  tabBody: HTMLElement,
  state: Step2State,
  callbacks: Step2Callbacks,
  mutable: RitaMutableState,
  legendCtrl: LegendControllerHandle,
  viewport: RitaViewportBridge,
  hooks: {
    readonly onSyncPanel: () => void;
    readonly onSyncControls: () => void;
  },
): void {
  const { controller } = state;
  const paletteRoot = document.createElement('div');
  paletteRoot.className = 'pv-rita-legend';
  paletteRoot.setAttribute('data-testid', 'rita-legend-palette');

  // Card 1: Boundaries + Pick from CAD
  const boundaryCard = document.createElement('section');
  boundaryCard.className = 'pv-card';
  const boundaryTitle = document.createElement('h3');
  boundaryTitle.className = 'pv-card-title';
  boundaryTitle.textContent = '1. Gränser (rita eller hämta från CAD)';
  boundaryCard.appendChild(boundaryTitle);

  const boundaryList = document.createElement('div');
  boundaryList.className = 'pv-rita-legend-list';
  const curTool = controller.getTool();
  for (const [bTool, bLbl, bDesc] of [
    ['planomradesgrans', 'Plangräns / Planområde', 'Rita yttre gräns runt hela detaljplanen'],
    ['anvandningsgrans', 'Användningsgräns', 'Rita gräns mellan t.ex. B, C, GATA och PARK'],
    ['egenskapsgrans', 'Egenskapsgräns', 'Rita gräns för prickmark, korsmark, höjd m.m.'],
  ] as const) {
    const bBtn = document.createElement('button');
    bBtn.type = 'button';
    bBtn.className =
      curTool === bTool && !mutable.activeLegendId
        ? 'pv-rita-legend-item is-active'
        : 'pv-rita-legend-item';
    bBtn.setAttribute('data-testid', `rita-legend-boundary-${bTool}`);
    setElementTooltip(bBtn, { title: bLbl, desc: bDesc, side: 'left' });
    bBtn.append(renderBoundarySwatchSvg(bTool));
    const txt = document.createElement('span');
    txt.className = 'pv-rita-legend-item-label';
    txt.textContent = bLbl;
    bBtn.appendChild(txt);
    bBtn.addEventListener('click', () => {
      mutable.activeLegendId = null;
      callbacks.onSelectLegendItem?.(null);
      controller.setTool(bTool);
      legendCtrl.syncActiveLegendBanner();
      hooks.onSyncPanel();
    });
    boundaryList.appendChild(bBtn);
  }

  if (state.extraLayerToggles?.sekundarEgenskapsgrans) {
    const secBtn = document.createElement('button');
    secBtn.type = 'button';
    secBtn.className =
      curTool === 'sekundar_egenskapsgrans' && !mutable.activeLegendId
        ? 'pv-rita-legend-item is-active'
        : 'pv-rita-legend-item';
    secBtn.setAttribute('data-testid', 'rita-legend-boundary-sekundar_egenskapsgrans');
    setElementTooltip(secBtn, {
      title: 'Sekundär egenskapsgräns (+)',
      desc: 'Rita sekundär egenskapsgräns enligt BFS 2020:6',
      side: 'left',
    });
    secBtn.append(renderBoundarySwatchSvg('sekundar_egenskapsgrans'));
    const txt = document.createElement('span');
    txt.className = 'pv-rita-legend-item-label';
    txt.textContent = 'Sekundär egenskapsgräns (+)';
    secBtn.appendChild(txt);
    secBtn.addEventListener('click', () => {
      mutable.activeLegendId = null;
      callbacks.onSelectLegendItem?.(null);
      controller.setTool('sekundar_egenskapsgrans');
      legendCtrl.syncActiveLegendBanner();
      hooks.onSyncPanel();
    });
    boundaryList.appendChild(secBtn);
  }

  if (state.extraLayerToggles?.administrativGrans) {
    const admBtn = document.createElement('button');
    admBtn.type = 'button';
    admBtn.className =
      curTool === 'administrativ_grans' && !mutable.activeLegendId
        ? 'pv-rita-legend-item is-active'
        : 'pv-rita-legend-item';
    admBtn.setAttribute('data-testid', 'rita-legend-boundary-administrativ_grans');
    setElementTooltip(admBtn, {
      title: 'Administrativ gräns (— ·· —)',
      desc: 'Rita skärande grov streck-dubbelpunkt för genomförandetid/huvudmannaskap',
      side: 'left',
    });
    admBtn.append(makeExtraBoundarySwatchSvg('administrativ_grans'));
    const txt = document.createElement('span');
    txt.className = 'pv-rita-legend-item-label';
    txt.textContent = 'Administrativ gräns (— ·· —)';
    admBtn.appendChild(txt);
    admBtn.addEventListener('click', () => {
      mutable.activeLegendId = null;
      callbacks.onSelectLegendItem?.(null);
      controller.setTool('administrativ_grans');
      legendCtrl.syncActiveLegendBanner();
      hooks.onSyncPanel();
    });
    boundaryList.appendChild(admBtn);
  }

  if (state.extraLayerToggles?.illustrationLinjer) {
    const ilBtn = document.createElement('button');
    ilBtn.type = 'button';
    ilBtn.className =
      curTool === 'illustration_linje' && !mutable.activeLegendId
        ? 'pv-rita-legend-item is-active'
        : 'pv-rita-legend-item';
    ilBtn.setAttribute('data-testid', 'rita-legend-illustration-linje');
    setElementTooltip(ilBtn, {
      title: 'Illustrationslinje (ej NGP)',
      desc: 'Fri illustrationslinje i icke-juridiskt lager',
      side: 'left',
    });
    ilBtn.append(makeExtraBoundarySwatchSvg('illustration_linje'));
    const txt = document.createElement('span');
    txt.className = 'pv-rita-legend-item-label';
    txt.textContent = 'Illustrationslinje (ej NGP)';
    ilBtn.appendChild(txt);
    ilBtn.addEventListener('click', () => {
      mutable.activeLegendId = null;
      callbacks.onSelectLegendItem?.(null);
      controller.setTool('illustration_linje');
      legendCtrl.syncActiveLegendBanner();
      hooks.onSyncPanel();
    });
    boundaryList.appendChild(ilBtn);
  }

  if (state.extraLayerToggles?.illustrationText) {
    const itBtn = document.createElement('button');
    itBtn.type = 'button';
    itBtn.className =
      curTool === 'illustration_text' && !mutable.activeLegendId
        ? 'pv-rita-legend-item is-active'
        : 'pv-rita-legend-item';
    itBtn.setAttribute('data-testid', 'rita-legend-illustration-text');
    setElementTooltip(itBtn, {
      title: 'Illustrationstext (ej NGP)',
      desc: 'Placera och redigera text på kartan i icke-juridiskt lager',
      side: 'left',
    });
    const icWrap = document.createElement('span');
    icWrap.className = 'pv-legend-icon-swatch';
    icWrap.appendChild(makeIcon(Type, 16));
    const txt = document.createElement('span');
    txt.className = 'pv-rita-legend-item-label';
    txt.textContent = 'Illustrationstext (ej NGP)';
    itBtn.append(icWrap, txt);
    itBtn.addEventListener('click', () => {
      mutable.activeLegendId = null;
      callbacks.onSelectLegendItem?.(null);
      controller.setTool('illustration_text');
      legendCtrl.syncActiveLegendBanner();
      hooks.onSyncPanel();
    });
    boundaryList.appendChild(itBtn);
  }

  if (state.grundkartaLayers.length > 0) {
    const pickBtn = document.createElement('button');
    pickBtn.type = 'button';
    pickBtn.className =
      curTool === 'pick_cad' && !mutable.activeLegendId
        ? 'pv-rita-legend-item is-active'
        : 'pv-rita-legend-item';
    pickBtn.setAttribute('data-testid', 'rita-legend-pick-cad');
    setElementTooltip(pickBtn, {
      title: 'Hämta linje/yta från CAD',
      desc: 'Hämta geometri direkt från grundkarta / CAD-ritning till plankartan',
      side: 'left',
    });
    const icWrap = document.createElement('span');
    icWrap.className = 'pv-legend-icon-swatch';
    icWrap.appendChild(makeIcon(Import, 16));
    const txt = document.createElement('span');
    txt.className = 'pv-rita-legend-item-label';
    txt.textContent = 'Hämta linje/yta från CAD';
    pickBtn.append(icWrap, txt);
    pickBtn.addEventListener('click', () => {
      mutable.activeLegendId = null;
      callbacks.onSelectLegendItem?.(null);
      controller.setTool('pick_cad');
      legendCtrl.syncActiveLegendBanner();
      hooks.onSyncPanel();
    });
    boundaryList.appendChild(pickBtn);
  }

  boundaryCard.appendChild(boundaryList);

  if (mutable.planLayers.planomrade.length === 0 && mutable.planLayers.anvandningsomrade.length > 0) {
    const autoPlanBtn = document.createElement('button');
    autoPlanBtn.type = 'button';
    autoPlanBtn.className = 'pv-btn pv-btn-primary pv-btn-sm pv-mt-sm pv-btn-full';
    autoPlanBtn.setAttribute('data-testid', 'create-planomrade-from-uses-btn');
    autoPlanBtn.textContent = 'Skapa plangräns runt ritade ytor';
    autoPlanBtn.addEventListener('click', () => {
      controller.createPlanBoundaryFromUseAreas();
    });
    boundaryCard.appendChild(autoPlanBtn);
  }

  paletteRoot.appendChild(boundaryCard);

  // Card 2: Planens teckenförklaring (välj bestämmelse -> klicka på ytorna)
  const provCard = document.createElement('section');
  provCard.className = 'pv-card';
  const provTitle = document.createElement('h3');
  provTitle.className = 'pv-card-title';
  provTitle.textContent = '2. Välj bestämmelse — klicka sedan på ytorna';
  provCard.appendChild(provTitle);

  const legendItems = legendCtrl.getAllLegendItems();
  if (legendItems.length === 0) {
    const hint = document.createElement('p');
    hint.className = 'pv-muted';
    hint.textContent =
      'Ingen bestämmelse i teckenförklaringen ännu. Gå till fliken Teckenförklaring eller lägg till standarduppsättning.';
    provCard.appendChild(hint);
    const quickRow = document.createElement('div');
    quickRow.className = 'pv-btn-row pv-mt-sm';
    if (callbacks.onOpenTeckenforklaring) {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'pv-btn pv-btn-primary pv-btn-sm';
      openBtn.setAttribute('data-testid', 'rita-open-legend-btn');
      openBtn.textContent = 'Öppna Teckenförklaring';
      openBtn.addEventListener('click', () => callbacks.onOpenTeckenforklaring?.());
      quickRow.appendChild(openBtn);
    }
    if (callbacks.onAddStarterLegend) {
      const defBtn = document.createElement('button');
      defBtn.type = 'button';
      defBtn.className = 'pv-btn pv-btn-sm';
      defBtn.setAttribute('data-testid', 'rita-add-defaults-btn');
      defBtn.textContent = 'Lägg till vanliga';
      defBtn.addEventListener('click', () => callbacks.onAddStarterLegend?.());
      quickRow.appendChild(defBtn);
    }
    if (callbacks.onOpenUnderlag) {
      const underlagBtn = document.createElement('button');
      underlagBtn.type = 'button';
      underlagBtn.className = 'pv-btn pv-btn-sm';
      underlagBtn.setAttribute('data-testid', 'rita-open-underlag-btn');
      underlagBtn.textContent = '+ Underlag / Grundkarta';
      underlagBtn.addEventListener('click', () => callbacks.onOpenUnderlag?.());
      quickRow.appendChild(underlagBtn);
    }
    provCard.appendChild(quickRow);
  } else {
    const addGroup = (heading: string, items: readonly PlanLegendItem[]): void => {
      if (items.length === 0) return;
      const subH = document.createElement('h4');
      subH.className = 'pv-panel-subheading';
      subH.textContent = heading;
      provCard.appendChild(subH);

      const grpList = document.createElement('div');
      grpList.className = 'pv-rita-legend-list';

      for (const item of items) {
        const rowWrap = document.createElement('div');
        rowWrap.className = 'pv-rita-legend-row';

        const isAdminActive =
          item.targetLayer === 'administrativ_bestammelse' &&
          Array.from(controller.graph.adminFeatures.values()).some(
            (af) =>
              String(af.properties['katalog_uuid'] ?? '') === item.katalogUuid &&
              String(af.properties['formulering'] ?? '') === item.formulering,
          );
        const isSelected = mutable.activeLegendId === item.id || isAdminActive;
        const used = countLegendItemUsage(item, mutable.planLayers);

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = isSelected ? 'pv-rita-legend-item is-active' : 'pv-rita-legend-item';
        btn.setAttribute('data-testid', `rita-legend-item-${item.id}`);
        const itemTitle = legendItemDisplayTitle(item);
        const itemDesc =
          item.targetLayer === 'administrativ_bestammelse'
            ? `${item.formulering} · ${item.kategori}${isAdminActive ? ' · Aktiv för hela planen' : ''}`
            : `${item.formulering} · ${item.kategori}${used > 0 ? ` (${used} st ritade)` : ''}`;
        setElementTooltip(btn, { title: itemTitle, desc: itemDesc, side: 'left' });
        btn.appendChild(
          renderLegendSwatchSvg(item, state.profileId ?? NEUTRAL_PROFILE_ID),
        );

        const txtWrap = document.createElement('span');
        txtWrap.className = 'pv-rita-legend-item-text';
        const topTxt = document.createElement('strong');
        topTxt.textContent = itemTitle;
        const subTxt = document.createElement('span');
        subTxt.className = 'pv-rita-legend-item-sub';
        if (item.targetLayer === 'administrativ_bestammelse') {
          subTxt.textContent = isAdminActive
            ? `${item.formulering} · Aktiv ✓`
            : item.formulering;
        } else {
          subTxt.textContent = used > 0 ? `${item.formulering} (${used} st)` : item.formulering;
        }
        txtWrap.append(topTxt, subTxt);

        btn.appendChild(txtWrap);
        btn.addEventListener('click', () => legendCtrl.activateLegendItem(item));

        const focusBtn = document.createElement('button');
        focusBtn.type = 'button';
        focusBtn.className =
          mutable.focusedLegendId === item.id
            ? 'pv-legend-focus-btn is-active'
            : 'pv-legend-focus-btn';
        focusBtn.setAttribute('data-testid', `rita-legend-focus-${item.id}`);
        focusBtn.setAttribute(
          'aria-label',
          `${I18N_SV.step2.legendFocusTooltipTitle}: ${itemTitle}`,
        );
        setElementTooltip(focusBtn, {
          title: I18N_SV.step2.legendFocusTooltipTitle,
          desc: I18N_SV.step2.legendFocusTooltipDesc,
          side: 'left',
        });
        focusBtn.appendChild(makeIcon(Focus, 14));
        focusBtn.addEventListener('click', () => {
          const res = controller.selectFeaturesForLegendItem({
            targetLayer: item.targetLayer,
            katalogUuid: item.katalogUuid,
            beteckning: item.beteckning,
            formulering: item.formulering,
            symbolTyp: item.symbolTyp,
            title: itemTitle,
          });
          if (res.matched.length === 0) {
            mutable.focusedLegendId = null;
            mutable.settingFocusSelection = true;
            controller.setSelectedItems([]);
            mutable.settingFocusSelection = false;
            controller.setStatusMessage('info', I18N_SV.step2.legendFocusEmpty);
            hooks.onSyncPanel();
            hooks.onSyncControls();
            viewport.scheduleDraw();
            return;
          }
          mutable.activeLegendId = null;
          callbacks.onSelectLegendItem?.(null);
          mutable.focusedLegendId = item.id;
          mutable.settingFocusSelection = true;
          controller.setTool('select');
          controller.setSelectedItems(res.matched);
          mutable.settingFocusSelection = false;
          controller.setStatusMessage(
            'info',
            `Objektfokus (${itemTitle}): ${res.matched.length} ${res.matched.length === 1 ? 'objekt markerat' : 'objekt markerade'}.`,
          );
          if (res.bbox) {
            viewport.fitBoundsInSafeViewport(res.bbox, 1.25);
          }
          legendCtrl.syncActiveLegendBanner();
          hooks.onSyncPanel();
          hooks.onSyncControls();
          viewport.scheduleDraw();
        });

        rowWrap.append(btn, focusBtn);
        grpList.appendChild(rowWrap);
      }

      provCard.appendChild(grpList);
    };

    addGroup(
      'Användning av mark och vatten',
      legendItems.filter((i) => i.targetLayer === 'anvandningsomrade'),
    );
    addGroup(
      'Egenskapsbestämmelser',
      legendItems.filter(
        (i) =>
          i.targetLayer === 'egenskapsomrade' ||
          i.targetLayer === 'egenskapslinje' ||
          i.targetLayer === 'egenskapspunkt',
      ),
    );
    addGroup(
      'Administrativa bestämmelser',
      legendItems.filter((i) => i.targetLayer === 'administrativ_bestammelse'),
    );

    if (callbacks.onOpenTeckenforklaring || callbacks.onOpenUnderlag) {
      const editRow = document.createElement('div');
      editRow.className = 'pv-btn-row pv-mt-md';
      if (callbacks.onOpenTeckenforklaring) {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'pv-btn pv-btn-sm';
        editBtn.setAttribute('data-testid', 'rita-open-legend-btn');
        editBtn.textContent = '+ Redigera teckenförklaring';
        editBtn.addEventListener('click', () => callbacks.onOpenTeckenforklaring?.());
        editRow.appendChild(editBtn);
      }
      if (callbacks.onOpenUnderlag) {
        const underlagBtn = document.createElement('button');
        underlagBtn.type = 'button';
        underlagBtn.className = 'pv-btn pv-btn-sm';
        underlagBtn.setAttribute('data-testid', 'rita-open-underlag-btn');
        underlagBtn.textContent = '+ Underlag / Grundkarta';
        underlagBtn.addEventListener('click', () => callbacks.onOpenUnderlag?.());
        editRow.appendChild(underlagBtn);
      }
      provCard.appendChild(editRow);
    }
  }

  // 3D-fastighet / Höjdskikt (vertikal_avgransning_min / max)
  const zBox = document.createElement('div');
  zBox.className = 'pv-zlayer-box';
  zBox.setAttribute('data-testid', 'rita-zlayer-box');

  const zHead = document.createElement('h4');
  zHead.className = 'pv-panel-subheading';
  zHead.style.margin = '0';
  zHead.textContent = I18N_SV.step2.zLayerHeading;
  zBox.appendChild(zHead);

  const zPresetsRow = document.createElement('div');
  zPresetsRow.className = 'pv-zlayer-presets';

  const zInputsRow = document.createElement('div');
  zInputsRow.className = 'pv-zlayer-inputs';

  const zMinField = document.createElement('div');
  zMinField.className = 'pv-field';
  const zMinLbl = document.createElement('label');
  zMinLbl.textContent = I18N_SV.step2.zLayerMinLabel;
  const zMinInp = document.createElement('input');
  zMinInp.type = 'text';
  zMinInp.inputMode = 'decimal';
  zMinInp.className = 'pv-num-input';
  zMinInp.placeholder = '—';
  zMinInp.value = mutable.zLayerMinText;
  zMinInp.setAttribute('data-testid', 'rita-zlayer-min');
  zMinField.append(zMinLbl, zMinInp);

  const zMaxField = document.createElement('div');
  zMaxField.className = 'pv-field';
  const zMaxLbl = document.createElement('label');
  zMaxLbl.textContent = I18N_SV.step2.zLayerMaxLabel;
  const zMaxInp = document.createElement('input');
  zMaxInp.type = 'text';
  zMaxInp.inputMode = 'decimal';
  zMaxInp.className = 'pv-num-input';
  zMaxInp.placeholder = '—';
  zMaxInp.value = mutable.zLayerMaxText;
  zMaxInp.setAttribute('data-testid', 'rita-zlayer-max');
  zMaxField.append(zMaxLbl, zMaxInp);

  zInputsRow.append(zMinField, zMaxField);

  const zErrEl = document.createElement('div');
  zErrEl.className = 'pv-banner pv-banner-err';
  zErrEl.setAttribute('data-testid', 'rita-zlayer-error');
  zErrEl.hidden = !mutable.zLayerErrorMsg;
  if (mutable.zLayerErrorMsg) zErrEl.textContent = mutable.zLayerErrorMsg;

  const presetGroundBtn = document.createElement('button');
  presetGroundBtn.type = 'button';
  presetGroundBtn.className = 'pv-btn pv-btn-sm';
  presetGroundBtn.setAttribute('data-testid', 'rita-zlayer-preset-ground');
  presetGroundBtn.textContent = I18N_SV.step2.zLayerGround;

  const presetUpperBtn = document.createElement('button');
  presetUpperBtn.type = 'button';
  presetUpperBtn.className = 'pv-btn pv-btn-sm';
  presetUpperBtn.setAttribute('data-testid', 'rita-zlayer-preset-upper');
  presetUpperBtn.textContent = I18N_SV.step2.zLayerUpper;

  const presetUnderBtn = document.createElement('button');
  presetUnderBtn.type = 'button';
  presetUnderBtn.className = 'pv-btn pv-btn-sm';
  presetUnderBtn.setAttribute('data-testid', 'rita-zlayer-preset-underground');
  presetUnderBtn.textContent = I18N_SV.step2.zLayerUnderground;

  const refreshZPresetClasses = (): void => {
    const cur = controller.getActiveVerticalBounds();
    const isGround = cur.min === null && cur.max === null;
    const isUpper = cur.min === 10 && cur.max === 30;
    const isUnder = cur.min === -6 && cur.max === 0;
    presetGroundBtn.classList.toggle('is-toggled', isGround);
    presetUpperBtn.classList.toggle('is-toggled', isUpper);
    presetUnderBtn.classList.toggle('is-toggled', isUnder);
  };

  const parseZField = (raw: string): number | null | 'invalid' => {
    const t = raw.trim();
    if (!t) return null;
    try {
      const val = parseDecimal(t);
      return Number.isFinite(val) ? val : 'invalid';
    } catch {
      return 'invalid';
    }
  };

  const commitZInputs = (): void => {
    mutable.zLayerMinText = zMinInp.value;
    mutable.zLayerMaxText = zMaxInp.value;
    const minVal = parseZField(mutable.zLayerMinText);
    const maxVal = parseZField(mutable.zLayerMaxText);
    if (minVal === 'invalid' || maxVal === 'invalid') {
      mutable.zLayerErrorMsg = 'Ogiltigt höjdvärde (RH 2000).';
      zErrEl.textContent = mutable.zLayerErrorMsg;
      zErrEl.hidden = false;
      return;
    }
    if (minVal !== null && maxVal !== null && minVal >= maxVal) {
      mutable.zLayerErrorMsg = I18N_SV.step2.zLayerRangeInvalid;
      zErrEl.textContent = mutable.zLayerErrorMsg;
      zErrEl.hidden = false;
      return;
    }
    mutable.zLayerErrorMsg = null;
    zErrEl.hidden = true;
    controller.setActiveVerticalBounds(minVal, maxVal);
    refreshZPresetClasses();
  };

  const applyZPreset = (min: number | null, max: number | null): void => {
    mutable.zLayerMinText = min !== null ? formatera(min, 0) : '';
    mutable.zLayerMaxText = max !== null ? formatera(max, 0) : '';
    zMinInp.value = mutable.zLayerMinText;
    zMaxInp.value = mutable.zLayerMaxText;
    mutable.zLayerErrorMsg = null;
    zErrEl.hidden = true;
    controller.setActiveVerticalBounds(min, max);
    refreshZPresetClasses();
  };

  presetGroundBtn.addEventListener('click', () => applyZPreset(null, null));
  presetUpperBtn.addEventListener('click', () => applyZPreset(10, 30));
  presetUnderBtn.addEventListener('click', () => applyZPreset(-6, 0));
  zMinInp.addEventListener('input', commitZInputs);
  zMaxInp.addEventListener('input', commitZInputs);
  zMinInp.addEventListener('change', commitZInputs);
  zMaxInp.addEventListener('change', commitZInputs);

  refreshZPresetClasses();
  zPresetsRow.append(presetGroundBtn, presetUpperBtn, presetUnderBtn);
  zBox.append(zPresetsRow, zInputsRow, zErrEl);
  provCard.appendChild(zBox);

  paletteRoot.appendChild(provCard);
  tabBody.appendChild(paletteRoot);
}
