import { Archive, Compass, Database, FileCode2 } from 'lucide';
import {
  CATALOG_ATTRIBUTION,
  exportDetaljplanNgpV4,
  type PlanMetadata,
  type PlanProject,
  type ValidationReport,
} from '../../../engine';
import { exportPlanToDxfString } from '../../../io/dxfExport';
import { saveBinaryFile, usesDownloadFallback } from '../../../io/files';
import { exportGpkg } from '../../../io/gpkg';
import { I18N_SV } from '../../i18n-sv';
import { assertLegalOnlyNgpCollection, buildPurePlanGpkgDoc } from './cryptoAndNgp';
import { buildDeliveryZipBytes } from './deliveryZip';
import {
  type DeliveryAttachmentSelection,
  type MakeActionBtnFn,
  type PlanbeskrivningUiState,
  type Step5Callbacks,
  type Step5State,
} from './types';

export function buildGroupData(params: {
  readonly state: Step5State;
  readonly callbacks: Step5Callbacks;
  readonly project: PlanProject;
  readonly metadata: PlanMetadata | null;
  readonly report: ValidationReport;
  readonly baseName: string;
  readonly hasPlanGeometry: boolean;
  readonly hasAnyLegalFeature: boolean;
  readonly currentAttachments: {
    sections: boolean;
    illustrationStudio: boolean;
    keyFigures: boolean;
    dxf: boolean;
    samradsvy: boolean;
    planbeskrivning: boolean;
  };
  readonly getCurrentPbState: () => PlanbeskrivningUiState | null;
  readonly syncAttachmentPref: () => void;
  readonly ensurePlanGeometry: (exportLabel: string) => void;
  readonly makeActionBtn: MakeActionBtnFn;
  readonly withDownloadNote: (msg: string) => string;
}): HTMLElement {
  const {
    state,
    callbacks,
    project,
    metadata,
    report,
    baseName,
    hasPlanGeometry,
    hasAnyLegalFeature,
    currentAttachments,
    getCurrentPbState,
    syncAttachmentPref,
    ensurePlanGeometry,
    makeActionBtn,
    withDownloadNote,
  } = params;

  const groupData = document.createElement('div');
  groupData.className = 'pv-step5-actions';
  const titleData = document.createElement('h3');
  titleData.className = 'pv-panel-subheading';
  titleData.textContent = I18N_SV.step5.groupDataHeading;
  const descData = document.createElement('p');
  descData.className = 'pv-muted';
  descData.textContent =
    'Endast juridiska planlager ingår (inga illustrationer, 3D-volymer eller grundkartelager).';
  const actionsData = document.createElement('div');
  actionsData.className = 'pv-export-group';

  const exportPlanBtn = makeActionBtn(
    'Spara detaljplan (.gpkg)',
    'export-plan-gpkg-btn',
    false,
    Database,
    async () => {
      if (!state.planDoc) throw new Error('Ingen plan öppen.');
      const pureDoc = buildPurePlanGpkgDoc(state.planDoc);
      const bytes = await exportGpkg(pureDoc);
      const fname = `${baseName}.gpkg`;
      const saved = await saveBinaryFile(bytes, fname, 'GeoPackage (.gpkg)', '.gpkg');
      if (saved) callbacks.onPlanSaved?.(fname, bytes);
      return saved ? withDownloadNote(`Detaljplan sparad: ${fname}`) : 'Sparande avbröts.';
    },
    true,
  );

  const exportNgpBtn = makeActionBtn(
    'Exportera NGP v4.1 (.geojson)',
    'export-ngp-btn',
    false,
    FileCode2,
    async () => {
      ensurePlanGeometry('NGP v4.1 GeoJSON');
      const ngp = assertLegalOnlyNgpCollection(
        exportDetaljplanNgpV4(project.layers, metadata, { sourceCrs: project.crs }),
      );
      const bytes = new TextEncoder().encode(JSON.stringify(ngp, null, 2));
      const fname = `${baseName}_ngp_v4.geojson`;
      const saved = await saveBinaryFile(bytes, fname, 'NGP v4.1 GeoJSON', '.geojson');
      if (!saved) return 'Export avbröts.';
      const warnNote =
        report.error_count > 0
          ? ` (Obs: ${report.error_count} granskningsfel återstår i Granska)`
          : '';
      return withDownloadNote(
        `NGP v4.1 GeoJSON exporterad (${ngp.features.length} objekt): ${fname}${warnNote}`,
      );
    },
    true,
  );

  const exportDxfBtn = makeActionBtn(
    I18N_SV.step5.exportDxfBtn,
    'export-dxf-btn',
    false,
    Compass,
    async () => {
      if (!hasAnyLegalFeature) {
        throw new Error(
          'Kan inte exportera AutoCAD DXF: planen saknar ritade objekt. Rita planområde eller bestämmelser i Rita plan först.',
        );
      }
      const dxfStr = exportPlanToDxfString(project.layers, metadata, {
        profileId: state.sheetConfig.profileId,
        include3dEnvelope: true,
        includeIllustrations: false,
      });
      const bytes = new TextEncoder().encode(dxfStr);
      const fname = `${baseName}_plankarta.dxf`;
      const saved = await saveBinaryFile(bytes, fname, 'AutoCAD DXF (.dxf)', '.dxf');
      return saved ? withDownloadNote(`AutoCAD DXF exporterad: ${fname}`) : 'Export avbröts.';
    },
    true,
  );

  const exportZipBtn = makeActionBtn(
    'Skapa leveranspaket (.zip)',
    'export-delivery-zip-btn',
    true,
    Archive,
    async () => {
      ensurePlanGeometry('leveranspaket (.zip)');
      const currentPbState = getCurrentPbState();
      const stateForZip: Step5State = {
        ...state,
        planbeskrivningState: currentPbState,
      };
      const { zipBytes } = await buildDeliveryZipBytes(stateForZip, currentAttachments);
      const fname = `${baseName}_leveranspaket.zip`;
      const saved = await saveBinaryFile(zipBytes, fname, 'ZIP-leveranspaket', '.zip');
      if (!saved) return 'Export avbröts.';
      const notes: string[] = [];
      if (currentAttachments.sections && (state.sectionLines?.length ?? 0) === 0) {
        notes.push('inga snittlinjer ritade under Blad → Sektioner');
      }
      if (currentAttachments.planbeskrivning && (!currentPbState || currentPbState.sections.length === 0)) {
        notes.push('ingen planbeskrivning inläst (endast korsvalidering inkluderad)');
      }
      const noteSuffix = notes.length > 0 ? ` (Obs: ${notes.join('; ')})` : '';
      return withDownloadNote(`Leveranspaket skapat: ${fname}${noteSuffix}`);
    },
  );
  exportZipBtn.classList.add('pv-btn-full');

  const getZipBlockedReason = (): string | null => {
    if (!state.planDoc) {
      return 'Leveranspaketet kan inte skapas förrän en detaljplan har skapats eller öppnats.';
    }
    if (!hasPlanGeometry) {
      return 'Leveranspaketet kan inte skapas förrän planen har ett ritat planområde och användningsområden i Rita plan.';
    }
    if (report.error_count > 0) {
      return `Leveranspaketet är spärrat eftersom planen har ${report.error_count} granskningsfel${!report.summary.is_1to1_consistent ? ' och avvikelse mellan karta och bestämmelsetabell' : ''}. Åtgärda felen i Granska först.`;
    }
    if (!report.summary.is_1to1_consistent) {
      return 'Leveranspaketet är spärrat eftersom kartan och bestämmelsetabellen inte stämmer överens. Kör «Auto-laga topologi» i Granska först.';
    }
    return null;
  };

  const zipBlockedReason = getZipBlockedReason();
  let zipReasonEl: HTMLParagraphElement | null = null;
  if (zipBlockedReason) {
    exportZipBtn.disabled = true;
    exportZipBtn.setAttribute('aria-describedby', 'pv-zip-disabled-reason');
    zipReasonEl = document.createElement('p');
    zipReasonEl.id = 'pv-zip-disabled-reason';
    zipReasonEl.className = 'pv-zip-disabled-reason';
    zipReasonEl.setAttribute('data-testid', 'delivery-zip-disabled-reason');
    zipReasonEl.setAttribute('role', 'status');
    zipReasonEl.textContent = zipBlockedReason;
  }

  actionsData.append(exportPlanBtn, exportNgpBtn, exportDxfBtn);

  // Selectable ZIP attachments checklist (unchecked by default)
  const attachHeading = document.createElement('h4');
  attachHeading.className = 'pv-panel-subheading';
  attachHeading.textContent = I18N_SV.step5.attachmentsHeading;

  const attachList = document.createElement('div');
  attachList.className = 'pv-attachment-list';
  attachList.style.display = 'grid';
  attachList.style.gridTemplateColumns = 'repeat(auto-fit, minmax(220px, 1fr))';
  attachList.style.gap = '6px';
  attachList.setAttribute('data-testid', 'zip-attachments-list');

  const attachDefs: ReadonlyArray<{
    key: keyof Required<DeliveryAttachmentSelection>;
    testId: string;
    label: string;
  }> = [
    { key: 'sections', testId: 'attach-sections', label: I18N_SV.step5.attachSectionsLabel },
    {
      key: 'illustrationStudio',
      testId: 'attach-illustration-studio',
      label: I18N_SV.step5.attachIllustrationStudioLabel,
    },
    { key: 'keyFigures', testId: 'attach-key-figures', label: I18N_SV.step5.attachKeyFiguresLabel },
    { key: 'dxf', testId: 'attach-dxf', label: I18N_SV.step5.attachDxfLabel },
    { key: 'samradsvy', testId: 'attach-samradsvy', label: I18N_SV.step5.attachSamradsvyLabel },
    {
      key: 'planbeskrivning',
      testId: 'attach-planbeskrivning',
      label: I18N_SV.step5.attachPlanbeskrivningLabel,
    },
  ];

  for (const def of attachDefs) {
    const lbl = document.createElement('label');
    lbl.className = 'pv-attachment-item';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = currentAttachments[def.key];
    cb.setAttribute('data-testid', def.testId);
    cb.addEventListener('change', () => {
      currentAttachments[def.key] = cb.checked;
      syncAttachmentPref();
    });
    lbl.append(cb, document.createTextNode(def.label));
    attachList.appendChild(lbl);
  }

  if (zipReasonEl) {
    groupData.append(exportZipBtn, zipReasonEl, attachHeading, attachList, titleData, descData, actionsData);
  } else {
    groupData.append(exportZipBtn, attachHeading, attachList, titleData, descData, actionsData);
  }
  return groupData;
}

export function buildSummaryFooter(
  project: PlanProject,
  metadata: PlanMetadata | null,
): HTMLElement {
  const summaryFooter = document.createElement('div');
  summaryFooter.className = 'pv-step5-actions';
  summaryFooter.style.borderTop = 'var(--border-subtle)';
  summaryFooter.style.paddingTop = '12px';

  const infoHead = document.createElement('h3');
  infoHead.className = 'pv-panel-subheading';
  infoHead.style.margin = '0';
  infoHead.textContent = 'Leveranssammanfattning';
  summaryFooter.appendChild(infoHead);

  const metaKv = document.createElement('div');
  metaKv.className = 'pv-kv-grid';
  const metaPairs: ReadonlyArray<readonly [string, string]> = [
    ['Plannamn', metadata?.plannamn ?? '—'],
    ['Kommun / Kod', `${metadata?.kommunnamn ?? '—'} (${metadata?.kommunkod ?? '—'})`],
    ['Diarienummer', metadata?.diarienummer ?? '—'],
    ['Koordinatsystem', `${project.crs} / ${metadata?.crs_hojd ?? 'RH 2000'}`],
    ['NGP-format', 'application/vnd.lm.detaljplan.v4+json'],
    ['Katalog', metadata?.katalog_release ?? '7 (20251201)'],
  ];
  for (const [k, v] of metaPairs) {
    const kEl = document.createElement('div');
    kEl.className = 'pv-kv-key';
    kEl.textContent = k;
    const vEl = document.createElement('div');
    vEl.className = 'pv-kv-val';
    vEl.textContent = v;
    metaKv.append(kEl, vEl);
  }
  summaryFooter.appendChild(metaKv);

  const zipNote = document.createElement('p');
  zipNote.className = 'pv-muted';
  zipNote.textContent =
    'Standardpaketet (.zip) innehåller detaljplan.gpkg, detaljplan_ngp_v4.geojson, plankarta.pdf och manifest.json (SHA-256). Valfria bilagor läggs till när du markerar dem.';

  const attrEl = document.createElement('p');
  attrEl.className = 'pv-attrib';
  attrEl.textContent = CATALOG_ATTRIBUTION;
  summaryFooter.append(zipNote, attrEl);

  if (usesDownloadFallback()) {
    const dlNote = document.createElement('p');
    dlNote.className = 'pv-muted';
    dlNote.textContent =
      'Direkt filväljare saknas i den här webbläsaren — sparade filer sparas i mappen Hämtade filer.';
    summaryFooter.appendChild(dlNote);
  }

  return summaryFooter;
}
