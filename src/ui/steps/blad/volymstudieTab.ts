import { Box, Camera, FileDown } from 'lucide';
import {
  build3dEnvelope,
  computeVolumeKeyFigures,
  formatera,
  getVolumeStyle,
  listVolumeStyles,
  volumeLegend,
  type PlanProject,
} from '../../../engine';
import { saveBinaryFile } from '../../../io/files';
import { exportVolymstudiePdfBytes } from '../../../sheet/volumeSheet';
import { buildVolumeObjMtl } from '../../../three/objExport';
import {
  mountVolumeScene,
  type CameraPresetId,
  type VolumeSceneController,
} from '../../../three/volumeScene';
import { I18N_SV } from '../../i18n-sv';
import { buildPlanProjectForSheet, formatSweInt, makeIcon, observeViewportResize } from './shared';
import type { BladTabContext } from './types';

function renderVolumeInfoPanel(
  panelEl: HTMLElement,
  project: PlanProject,
  styleId: string,
  profileId: string,
): void {
  const st = getVolumeStyle(styleId);
  const feats =
    project.layers.byggratt_3d.length > 0
      ? project.layers.byggratt_3d
      : build3dEnvelope(project.layers).features;

  const sec = document.createElement('section');
  sec.className = 'pv-card pv-panel-section';

  const h = document.createElement('h3');
  h.className = 'pv-card-title';
  h.textContent = `${I18N_SV.step4.tabVolymstudie} \u2014 ${st.label}`;

  const desc = document.createElement('p');
  desc.className = 'pv-hint';
  desc.textContent = st.description;

  const legTitle = document.createElement('h4');
  legTitle.className = 'pv-panel-subheading';
  legTitle.textContent = 'Teckenförklaring';

  const legList = document.createElement('div');
  for (const [label, colHex, op] of volumeLegend(feats, st.style_id, profileId)) {
    const row = document.createElement('div');
    row.className = 'pv-legend-swatch-row';
    const box = document.createElement('span');
    box.className = 'pv-legend-swatch-box';
    box.style.background = colHex;
    box.style.opacity = `${Math.max(0.45, op).toFixed(2)}`;
    const txt = document.createElement('span');
    txt.textContent = label;
    row.append(box, txt);
    legList.appendChild(row);
  }

  const figTitle = document.createElement('h4');
  figTitle.className = 'pv-panel-subheading';
  figTitle.textContent = I18N_SV.step4.keyFiguresHeading;

  const table = document.createElement('table');
  table.className = 'pv-table pv-volume-figs-table';
  table.setAttribute('data-testid', 'volume-key-figures-table');
  const thead = document.createElement('thead');
  const htr = document.createElement('tr');
  for (const [lbl, isNum] of [
    ['Bet.', false],
    ['Del', false],
    ['BYA m²', true],
    ['Höjd m', true],
    ['Volym m³', true],
  ] as const) {
    const th = document.createElement('th');
    if (isNum) th.className = 'is-num num';
    th.textContent = lbl;
    htr.appendChild(th);
  }
  thead.appendChild(htr);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  const figs = computeVolumeKeyFigures(feats);
  let totBya = 0;
  let totVol = 0;
  for (const row of figs) {
    totBya += row.byggnadsarea_m2;
    totVol += row.volym_m3;
    const tr = document.createElement('tr');
    const cells: ReadonlyArray<readonly [string, boolean]> = [
      [row.beteckning, false],
      [row.del, false],
      [formatSweInt(row.byggnadsarea_m2), true],
      [formatera(row.hojd_m, 1), true],
      [formatSweInt(row.volym_m3), true],
    ];
    for (const [val, isNum] of cells) {
      const td = document.createElement('td');
      if (isNum) td.className = 'is-num num';
      td.textContent = val;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  const totTr = document.createElement('tr');
  totTr.className = 'pv-volume-figs-total';
  for (const [val, isNum] of [
    ['Totalt', false],
    ['', false],
    [formatSweInt(totBya), true],
    ['', true],
    [formatSweInt(totVol), true],
  ] as const) {
    const td = document.createElement('td');
    if (isNum) td.className = 'is-num num';
    td.textContent = val;
    totTr.appendChild(td);
  }
  tbody.appendChild(totTr);
  table.appendChild(tbody);

  if (figs.length === 0) {
    const emptyNote = document.createElement('p');
    emptyNote.className = 'pv-hint pv-mt-sm';
    emptyNote.setAttribute('data-testid', 'volume-empty-hint');
    emptyNote.textContent =
      'Inga 3D-volymer ännu. Rita ett användningsområde (t.ex. B) med höjd- eller våningsbestämmelse i Rita plan.';
    sec.append(h, desc, legTitle, legList, figTitle, table, emptyNote);
  } else {
    const note = document.createElement('p');
    note.className = 'pv-hint pv-mt-md';
    note.textContent =
      'Volymerna visar största möjliga byggrätt enligt planbestämmelserna (byggnadsarea, höjd och takform). Illustration – ej juridiskt bindande. Volym är ungefärlig.';
    sec.append(h, desc, legTitle, legList, figTitle, table, note);
  }
  panelEl.replaceChildren(sec);
}

export function renderVolymstudieTab(ctx: BladTabContext): void {
  const {
    railEl,
    stageEl,
    panelEl,
    state,
    callbacks,
    session,
    project,
    gkItems,
    baseName,
    stageNodes,
    guidanceBanner,
    signal,
    isDisposed,
    bindCardClearance,
    scheduleRaf,
    setResizeHandler,
    setVolumeController,
  } = ctx;

  let volController: VolumeSceneController | null = null;

  const styleSel = document.createElement('select');
  styleSel.className = 'pv-select';
  styleSel.setAttribute('data-testid', 'volume-style-select');
  for (const sid of listVolumeStyles()) {
    const st = getVolumeStyle(sid);
    const opt = document.createElement('option');
    opt.value = sid;
    opt.textContent = st.label;
    opt.selected = sid === session.currentVolStyle;
    styleSel.appendChild(opt);
  }

  const camGroup = document.createElement('div');
  camGroup.className = 'pv-btn-group';
  const camButtons = new Map<CameraPresetId, HTMLButtonElement>();
  for (const [preset, lbl] of [
    ['sw', I18N_SV.step4.cameraSw],
    ['ne', I18N_SV.step4.cameraNe],
    ['top', I18N_SV.step4.cameraTop],
  ] as const) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      preset === session.currentCamPreset ? 'pv-btn pv-btn-sm is-active' : 'pv-btn pv-btn-sm';
    btn.setAttribute('data-testid', `volume-camera-${preset}`);
    btn.textContent = lbl;
    btn.addEventListener('click', () => {
      session.currentCamPreset = preset;
      callbacks.onVolumeCameraChanged?.(preset);
      for (const [pId, b] of camButtons) {
        b.className = pId === preset ? 'pv-btn pv-btn-sm is-active' : 'pv-btn pv-btn-sm';
      }
      volController?.setCameraPreset(preset);
    });
    camButtons.set(preset, btn);
    camGroup.appendChild(btn);
  }

  const viewport3d = document.createElement('div');
  viewport3d.className = 'pv-3d-viewport';
  viewport3d.setAttribute('data-testid', 'volume-3d-viewport');

  const exportPngBtn = document.createElement('button');
  exportPngBtn.type = 'button';
  exportPngBtn.className = 'pv-btn';
  exportPngBtn.setAttribute('data-testid', 'export-volume-png-btn');
  exportPngBtn.append(makeIcon(Camera), document.createTextNode(I18N_SV.step4.exportVolPngBtn));
  exportPngBtn.addEventListener('click', async () => {
    if (!volController) return;
    const snap = volController.renderSnapshot({
      styleId: session.currentVolStyle,
      preset: session.currentCamPreset,
      widthPx: 1440,
      heightPx: 960,
    });
    const fname = `${baseName}_volym_${session.currentVolStyle}_${session.currentCamPreset}.png`;
    await saveBinaryFile(snap.pngBytes, fname, 'PNG-bild', '.png');
    callbacks.onFeedback({
      kind: 'ok',
      message: `${I18N_SV.step4.volPngExportedPrefix}${fname}`,
    });
  });

  const exportPdfBtn = document.createElement('button');
  exportPdfBtn.type = 'button';
  exportPdfBtn.className = 'pv-btn pv-btn-primary';
  exportPdfBtn.setAttribute('data-testid', 'export-volume-pdf-btn');
  exportPdfBtn.append(makeIcon(FileDown), document.createTextNode(I18N_SV.step4.exportVolPdfBtn));
  exportPdfBtn.addEventListener('click', async () => {
    exportPdfBtn.disabled = true;
    try {
      const latest = buildPlanProjectForSheet(state.planDoc);
      const bytes = await exportVolymstudiePdfBytes(
        latest.project,
        gkItems,
        session.currentConfig,
        session.currentVolStyle,
        volController,
      );
      const fname = `${baseName}_volymstudie_${session.currentVolStyle}.pdf`;
      await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
      callbacks.onFeedback({
        kind: 'ok',
        message: `${I18N_SV.step4.volPdfExportedPrefix}${fname}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({ kind: 'err', message: `${I18N_SV.step4.pdfErrorPrefix}${msg}` });
    } finally {
      exportPdfBtn.disabled = false;
    }
  });

  const exportObjBtn = document.createElement('button');
  exportObjBtn.type = 'button';
  exportObjBtn.className = 'pv-btn';
  exportObjBtn.setAttribute('data-testid', 'export-volume-obj-btn');
  exportObjBtn.append(makeIcon(Box), document.createTextNode(I18N_SV.step4.exportVolObjBtn));
  exportObjBtn.addEventListener('click', async () => {
    const latest = buildPlanProjectForSheet(state.planDoc);
    const feats =
      latest.project.layers.byggratt_3d.length > 0
        ? latest.project.layers.byggratt_3d
        : build3dEnvelope(latest.project.layers).features;
    const { obj, mtl, objFilename, mtlFilename } = buildVolumeObjMtl(feats, {
      styleId: session.currentVolStyle,
      profileId: session.currentConfig.profileId,
    });
    const enc = new TextEncoder();
    await saveBinaryFile(enc.encode(obj), objFilename, 'Wavefront OBJ', '.obj');
    await saveBinaryFile(enc.encode(mtl), mtlFilename, 'Wavefront MTL', '.mtl');
    callbacks.onFeedback({
      kind: 'ok',
      message: `${I18N_SV.step4.volObjExportedPrefix}${objFilename} + ${mtlFilename}`,
    });
  });

  railEl.replaceChildren();

  const card = document.createElement('section');
  card.className = 'pv-card pv-map-card';

  const toolbar = document.createElement('div');
  toolbar.className = 'pv-map-toolbar pv-ill-toolbar';

  const leftGrp = document.createElement('div');
  leftGrp.className = 'pv-map-toolbar-group';
  const heading = document.createElement('strong');
  heading.textContent = I18N_SV.step4.volumeTitle;
  const styleLbl = document.createElement('label');
  styleLbl.className = 'pv-toolbar-field';
  styleLbl.textContent = `${I18N_SV.step4.volumeStyleLabel}: `;
  styleLbl.appendChild(styleSel);
  leftGrp.append(heading, styleLbl, camGroup);

  const rightGrp = document.createElement('div');
  rightGrp.className = 'pv-map-toolbar-group';
  rightGrp.append(exportPngBtn, exportPdfBtn, exportObjBtn);
  toolbar.append(leftGrp, rightGrp);

  const attrib = document.createElement('p');
  attrib.className = 'pv-attrib';
  attrib.textContent = `VOLYMSTUDIE \u2014 EJ JURIDISKT BINDANDE \u00b7 ${I18N_SV.step4.catalogAttribution}`;

  const viewport3dWrap = document.createElement('div');
  viewport3dWrap.style.flex = '1 1 auto';
  viewport3dWrap.style.minHeight = '0';
  viewport3dWrap.style.display = 'flex';
  viewport3dWrap.style.padding = '12px 16px 4px';
  viewport3dWrap.appendChild(viewport3d);

  if (guidanceBanner) {
    card.append(toolbar, guidanceBanner, viewport3dWrap, attrib);
  } else {
    card.append(toolbar, viewport3dWrap, attrib);
  }
  stageNodes.push(card);
  stageEl.replaceChildren(...stageNodes);

  renderVolumeInfoPanel(
    panelEl,
    project,
    session.currentVolStyle,
    session.currentConfig.profileId,
  );
  bindCardClearance(card, () => volController?.resize());
  observeViewportResize(viewport3d, signal, () => {
    if (!isDisposed() && session.activeTab === 'volymstudie') volController?.resize();
  });

  styleSel.addEventListener('change', () => {
    session.currentVolStyle = styleSel.value;
    callbacks.onVolumeStyleChanged?.(session.currentVolStyle);
    volController?.setStyle(session.currentVolStyle);
    const latestProj = buildPlanProjectForSheet(state.planDoc).project;
    renderVolumeInfoPanel(
      panelEl,
      latestProj,
      session.currentVolStyle,
      session.currentConfig.profileId,
    );
  });

  scheduleRaf(() => {
    if (isDisposed() || session.activeTab !== 'volymstudie') return;
    const latestProj = buildPlanProjectForSheet(state.planDoc).project;
    volController = mountVolumeScene(viewport3d, {
      planLayers: latestProj.layers,
      grundkartaLayers: gkItems,
      profileId: session.currentConfig.profileId,
      styleId: session.currentVolStyle,
    });
    setVolumeController(volController);
    volController.setCameraPreset(session.currentCamPreset);
    setResizeHandler(() => {
      if (!isDisposed() && session.activeTab === 'volymstudie') volController?.resize();
    });
  });
}
