import {
  Archive,
  Box,
  FileCode2,
  FileDown,
  Layers,
  Scissors,
  createElement,
} from 'lucide';
import {
  classifyCardboardSourceLayer,
  type CardboardLayerCategory,
} from '../../../engine';
import { saveBinaryFile } from '../../../io/files';
import {
  exportAssemblyKeyPdf,
  exportPavingCardboardDxf,
  exportPavingCardboardPdf,
  exportPavingCardboardSvg,
  exportPhysicalModelZip,
  exportTerrainSlicesDxf,
  exportTerrainSlicesSvg,
} from '../../../io/modelPackageExport';
import {
  exportPhysicalBuildingsToBinaryStl,
  exportTerrainMeshToBinaryStl,
} from '../../../three/stlExport';
import { I18N_SV } from '../../i18n-sv';
import { makePmIcon, slugifyLayer } from './modelData';
import { makeToggle } from './panelReadouts';
import type { PhysicalModelViewContext, PmPanelActions, PmReadoutEls } from './types';

export function renderPavingLayersSection(actions: PmPanelActions): HTMLElement {
  const sv = I18N_SV.step4.physicalModel;
  const cfg = actions.getCfg();
  const data = actions.getData();

  // 4. Paving & Milling Layer Checkboxes
  const secPaving = document.createElement('details');
  secPaving.className = 'pv-pm-group';
  secPaving.open = actions.getSubView() === 'paving';
  const hPaving = document.createElement('summary');
  hPaving.className = 'pv-panel-subheading pv-pm-summary-toggle';
  hPaving.textContent = sv.pavingSectionHeading;
  secPaving.appendChild(hPaving);

  const togglesWrap = document.createElement('div');
  togglesWrap.className = 'pv-pm-checks-col';
  togglesWrap.append(
    makeToggle(
      sv.cutBuildingsFromCardboardLabel,
      cfg.cutBuildingsFromCardboard,
      'pm-cut-buildings-check',
      (v) =>
        actions.updateConfig(
          { ...actions.getCfg(), cutBuildingsFromCardboard: v },
          { resyncPanel: false },
        ),
    ),
    makeToggle(
      sv.engravePlanBoundaryLabel,
      cfg.engravePlanBoundary,
      'pm-engrave-plan-boundary-check',
      (v) =>
        actions.updateConfig(
          { ...actions.getCfg(), engravePlanBoundary: v },
          { resyncPanel: false },
        ),
    ),
    makeToggle(
      sv.engravePropertyBoundsLabel,
      cfg.engravePropertyBounds,
      'pm-engrave-property-bounds-check',
      (v) =>
        actions.updateConfig(
          { ...actions.getCfg(), engravePropertyBounds: v },
          { resyncPanel: false },
        ),
    ),
  );
  secPaving.appendChild(togglesWrap);

  if (data.cutout.sourceLayers.length > 0) {
    const layerList = document.createElement('div');
    layerList.className = 'pv-sol-buildings-list';
    layerList.setAttribute('data-testid', 'pm-paving-layers-list');
    const catLabel: Record<CardboardLayerCategory, string> = {
      cut_road: 'CUT väg',
      mill_curb: 'MILL kantsten',
      mill_detail: 'MILL detalj',
      ignore: 'Övrigt',
    };
    for (const info of data.cutout.sourceLayers) {
      const defaultEnabled = classifyCardboardSourceLayer(info.layerName) !== 'ignore';
      const checked =
        cfg.engraveLayers[info.layerName] !== undefined
          ? Boolean(cfg.engraveLayers[info.layerName])
          : defaultEnabled;
      const row = document.createElement('label');
      row.className = 'pv-pm-layer-row';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = checked;
      cb.setAttribute('data-testid', `pm-layer-toggle-${slugifyLayer(info.layerName)}`);
      cb.addEventListener('change', () => {
        const curCfg = actions.getCfg();
        actions.updateConfig(
          {
            ...curCfg,
            engraveLayers: { ...curCfg.engraveLayers, [info.layerName]: cb.checked },
          },
          { resyncPanel: false },
        );
      });
      const nameSpan = document.createElement('span');
      nameSpan.className = 'pv-pm-layer-name';
      nameSpan.textContent = info.layerName;
      const badgeSpan = document.createElement('span');
      badgeSpan.className = 'pv-pm-bldg-tag';
      badgeSpan.textContent = `${catLabel[info.defaultCategory]} (${info.featureCount})`;
      row.append(cb, nameSpan, badgeSpan);
      layerList.appendChild(row);
    }
    secPaving.appendChild(layerList);
  }

  return secPaving;
}

export function renderExportSection(
  ctx: PhysicalModelViewContext,
  actions: PmPanelActions,
  readoutEls: PmReadoutEls,
): HTMLElement {
  const sv = I18N_SV.step4.physicalModel;

  // 5. Exports (B10 pre-export verification + action buttons)
  const secExport = document.createElement('div');
  secExport.className = 'pv-pm-group';
  const hExport = document.createElement('h4');
  hExport.className = 'pv-panel-subheading';
  hExport.textContent = sv.exportSectionHeading;
  secExport.appendChild(hExport);

  const preExportEl = document.createElement('div');
  preExportEl.className = 'pv-pm-preexport';
  preExportEl.setAttribute('data-testid', 'pm-preexport-summary');
  readoutEls.preExportSummaryEl = preExportEl;
  secExport.appendChild(preExportEl);

  const zipBtn = document.createElement('button');
  zipBtn.type = 'button';
  zipBtn.className = 'pv-btn pv-btn-primary pv-pm-zip-btn';
  zipBtn.setAttribute('data-testid', 'pm-export-zip-btn');
  zipBtn.append(makePmIcon(Archive), document.createTextNode(sv.exportZipBtn));
  zipBtn.addEventListener('click', async () => {
    zipBtn.disabled = true;
    try {
      const cfg = actions.getCfg();
      const data = actions.getData();
      const workspace = actions.getWorkspace();
      const bytes = await exportPhysicalModelZip({
        buildings: data.buildings,
        terrainSlices: data.slices,
        terrainMesh: data.terrainMesh,
        pavingCutout: data.cutout,
        frame: data.frame,
        cfg,
        meta: ctx.metadata,
        workspace,
      });
      const fname = `${ctx.baseName}_fysisk_modell_1_${cfg.scaleDenominator}.zip`;
      await saveBinaryFile(bytes, fname, 'ZIP-arkiv', '.zip');
      ctx.onFeedback({ kind: 'ok', message: `Modellpaket exporterat: ${fname}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      ctx.onFeedback({ kind: 'err', message: `Kunde inte exportera modellpaket: ${msg}` });
    } finally {
      zipBtn.disabled = false;
    }
  });
  secExport.appendChild(zipBtn);

  const exportGrid = document.createElement('div');
  exportGrid.className = 'pv-pm-export-grid';
  const enc = new TextEncoder();

  const addExportBtn = (
    label: string,
    testId: string,
    icon: Parameters<typeof createElement>[0],
    action: () => Promise<void>,
    fullWidth = false,
  ): void => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = fullWidth ? 'pv-btn pv-btn-sm pv-pm-export-full' : 'pv-btn pv-btn-sm';
    btn.setAttribute('data-testid', testId);
    btn.title = label;
    btn.append(makePmIcon(icon), document.createTextNode(label));
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await action();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        ctx.onFeedback({ kind: 'err', message: `Exportfel: ${msg}` });
      } finally {
        btn.disabled = false;
      }
    });
    exportGrid.appendChild(btn);
  };

  addExportBtn(sv.exportStlProposalBtn, 'pm-export-stl-proposal-btn', Box, async () => {
    const cfg = actions.getCfg();
    const data = actions.getData();
    const bytes = exportPhysicalBuildingsToBinaryStl(data.buildings, cfg, 'proposal');
    const fname = `${ctx.baseName}_hus_forslag_1_${cfg.scaleDenominator}.stl`;
    await saveBinaryFile(bytes, fname, 'STL 3D-modell', '.stl');
    ctx.onFeedback({ kind: 'ok', message: `STL exporterad: ${fname}` });
  });

  addExportBtn(sv.exportStlSurroundingBtn, 'pm-export-stl-surrounding-btn', Box, async () => {
    const cfg = actions.getCfg();
    const data = actions.getData();
    const bytes = exportPhysicalBuildingsToBinaryStl(data.buildings, cfg, 'surrounding');
    const fname = `${ctx.baseName}_hus_omgivning_1_${cfg.scaleDenominator}.stl`;
    await saveBinaryFile(bytes, fname, 'STL 3D-modell', '.stl');
    ctx.onFeedback({ kind: 'ok', message: `STL exporterad: ${fname}` });
  });

  addExportBtn(sv.exportSlicesDxfBtn, 'pm-export-slices-dxf-btn', Layers, async () => {
    const data = actions.getData();
    const dxf = exportTerrainSlicesDxf(data.slices, data.frame, { layout: 'sheets' });
    const fname = `${ctx.baseName}_mark_frigolit_1m.dxf`;
    await saveBinaryFile(enc.encode(dxf), fname, 'AutoCAD DXF', '.dxf');
    ctx.onFeedback({ kind: 'ok', message: `Frigolit-DXF exporterad: ${fname}` });
  });

  addExportBtn(sv.exportSlicesSvgBtn, 'pm-export-slices-svg-btn', FileCode2, async () => {
    const data = actions.getData();
    const svg = exportTerrainSlicesSvg(data.slices, data.frame, { layout: 'sheets' });
    const fname = `${ctx.baseName}_mark_frigolit_1m.svg`;
    await saveBinaryFile(enc.encode(svg), fname, 'SVG-vektor', '.svg');
    ctx.onFeedback({ kind: 'ok', message: `Frigolit-SVG exporterad: ${fname}` });
  });

  addExportBtn(sv.exportTerrainStlBtn, 'pm-export-terrain-stl-btn', Box, async () => {
    const cfg = actions.getCfg();
    const data = actions.getData();
    const bytes = exportTerrainMeshToBinaryStl(data.terrainMesh, cfg);
    const fname = `${ctx.baseName}_mark_3d_terrang.stl`;
    await saveBinaryFile(bytes, fname, 'STL 3D-modell', '.stl');
    ctx.onFeedback({ kind: 'ok', message: `Terräng-STL exporterad: ${fname}` });
  });

  addExportBtn(sv.exportPavingDxfBtn, 'pm-export-paving-dxf-btn', Scissors, async () => {
    const data = actions.getData();
    const dxf = exportPavingCardboardDxf(data.cutout, data.frame);
    const fname = `${ctx.baseName}_papp_fras.dxf`;
    await saveBinaryFile(enc.encode(dxf), fname, 'AutoCAD DXF', '.dxf');
    ctx.onFeedback({ kind: 'ok', message: `Papp & fräs DXF exporterad: ${fname}` });
  });

  addExportBtn(sv.exportPavingSvgBtn, 'pm-export-paving-svg-btn', FileCode2, async () => {
    const data = actions.getData();
    const svg = exportPavingCardboardSvg(data.cutout, data.frame);
    const fname = `${ctx.baseName}_papp_fras.svg`;
    await saveBinaryFile(enc.encode(svg), fname, 'SVG-vektor', '.svg');
    ctx.onFeedback({ kind: 'ok', message: `Papp & fräs SVG exporterad: ${fname}` });
  });

  addExportBtn(sv.exportPavingPdfBtn, 'pm-export-paving-pdf-btn', FileDown, async () => {
    const data = actions.getData();
    const bytes = await exportPavingCardboardPdf(data.cutout, data.frame);
    const fname = `${ctx.baseName}_papp_fras_1_1.pdf`;
    await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
    ctx.onFeedback({ kind: 'ok', message: `Papp & fräs 1:1 PDF exporterad: ${fname}` });
  });

  addExportBtn(
    sv.exportAssemblyPdfBtn,
    'pm-export-assembly-pdf-btn',
    FileDown,
    async () => {
      const cfg = actions.getCfg();
      const data = actions.getData();
      const bytes = await exportAssemblyKeyPdf(data.buildings, data.frame, cfg, ctx.metadata);
      const fname = `${ctx.baseName}_monteringskarta.pdf`;
      await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
      ctx.onFeedback({ kind: 'ok', message: `Monteringskarta PDF exporterad: ${fname}` });
    },
    true,
  );

  secExport.appendChild(exportGrid);
  return secExport;
}
