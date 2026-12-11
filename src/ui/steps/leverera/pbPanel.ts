import { Archive, CheckCircle2, FileCode2, FileDown, FileText, Upload } from 'lucide';
import {
  classifySectionsOffline,
  exportDetaljplanNgpV4,
  exportPlanbeskrivningNgpV2,
  formatCrossValidationMarkdown,
  generatePlanbeskrivningDraftSections,
  validateNgpReadiness,
  type ActivePlanProvision,
  type Bfs20208Taxonomy,
  type BoverketCatalog,
  type NgpReadinessReport,
  type PlanMetadata,
  type PlanProject,
} from '../../../engine';
import {
  buildPlanbeskrivningDraftDocxBytes,
  parseUntaggedDocx,
  readTaggedDocx,
  writeTaggedDocx,
} from '../../../io/docxPlanbeskrivning';
import { saveBinaryFile } from '../../../io/files';
import { exportGpkg } from '../../../io/gpkg';
import { I18N_SV } from '../../i18n-sv';
import { createAiTaggingBox } from './aiBox';
import { assertLegalOnlyNgpCollection, buildNgpManifestPayload, buildPurePlanGpkgDoc } from './cryptoAndNgp';
import { computeKeyFiguresForState } from './deliveryZip';
import { buildPbReadinessCard } from './pbReadinessView';
import { buildPbSectionsList } from './pbSectionsList';
import {
  makeLevereraIcon,
  type MakeActionBtnFn,
  type PlanbeskrivningUiState,
  type Step5Callbacks,
  type Step5State,
} from './types';

const AI_DISABLED = typeof __PLANKAN_DISABLE_AI__ !== 'undefined' && __PLANKAN_DISABLE_AI__;

export function buildPlanbeskrivningPanel(params: {
  readonly state: Step5State;
  readonly callbacks: Step5Callbacks;
  readonly project: PlanProject;
  readonly metadata: PlanMetadata | null;
  readonly effectiveCrs: string;
  readonly baseName: string;
  readonly catalog: BoverketCatalog;
  readonly taxonomy: Bfs20208Taxonomy;
  readonly activeProvisions: readonly ActivePlanProvision[];
  readonly isDisposed: () => boolean;
  readonly getCurrentPbState: () => PlanbeskrivningUiState | null;
  readonly setCurrentPbStateRef: (next: PlanbeskrivningUiState | null) => void;
  readonly updatePbState: (next: PlanbeskrivningUiState | null) => void;
  readonly computeReadiness: (pb: PlanbeskrivningUiState | null) => NgpReadinessReport | null;
  readonly ensurePlanGeometry: (exportLabel: string) => void;
  readonly makeActionBtn: MakeActionBtnFn;
  readonly withDownloadNote: (msg: string) => string;
}): HTMLElement {
  const {
    state,
    callbacks,
    project,
    metadata,
    effectiveCrs,
    baseName,
    catalog,
    taxonomy,
    activeProvisions,
    isDisposed,
    getCurrentPbState,
    setCurrentPbStateRef,
    updatePbState,
    computeReadiness,
    ensurePlanGeometry,
    makeActionBtn,
    withDownloadNote,
  } = params;

  const pbPanel = document.createElement('section');
  pbPanel.className = 'pv-glass-card pv-pb-panel';
  pbPanel.style.overflowY = 'auto';
  pbPanel.setAttribute('data-testid', 'pb-panel');

  const pbSv = I18N_SV.step5.planbeskrivning;
  const pbHeader = document.createElement('div');
  const pbTitle = document.createElement('h2');
  pbTitle.className = 'pv-card-title';
  pbTitle.textContent = 'Digital Planbeskrivning (BFS 2020:8)';
  const pbIntro = document.createElement('p');
  pbIntro.className = 'pv-muted';
  pbIntro.textContent = pbSv.intro;
  pbHeader.append(pbTitle, pbIntro);

  // Top action row: create draft, upload .docx, offline autotag
  const pbActions = document.createElement('div');
  pbActions.className = 'pv-export-group';

  const uploadLabel = document.createElement('label');
  uploadLabel.className = 'pv-btn pv-btn-sm';
  uploadLabel.append(makeLevereraIcon(Upload), document.createTextNode(pbSv.uploadDocxBtn));
  const uploadInput = document.createElement('input');
  uploadInput.type = 'file';
  uploadInput.accept = '.docx';
  uploadInput.setAttribute('data-testid', 'pb-upload-docx-input');
  uploadInput.style.position = 'absolute';
  uploadInput.style.width = '1px';
  uploadInput.style.height = '1px';
  uploadInput.style.opacity = '0';
  uploadInput.style.pointerEvents = 'none';
  uploadLabel.style.position = 'relative';
  uploadLabel.appendChild(uploadInput);

  const createDraftBtn = document.createElement('button');
  createDraftBtn.type = 'button';
  createDraftBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  createDraftBtn.setAttribute('data-testid', 'pb-create-draft-btn');
  createDraftBtn.append(makeLevereraIcon(FileText), document.createTextNode(pbSv.createDraftBtn));

  const offlineTagBtn = document.createElement('button');
  offlineTagBtn.type = 'button';
  offlineTagBtn.className = 'pv-btn pv-btn-sm';
  offlineTagBtn.setAttribute('data-testid', 'pb-offline-tag-btn');
  offlineTagBtn.append(
    makeLevereraIcon(CheckCircle2),
    document.createTextNode(pbSv.runOfflineTaggingBtn),
  );

  pbActions.append(createDraftBtn, uploadLabel, offlineTagBtn);

  // Dynamic body container inside pbPanel
  const pbReadinessHost = document.createElement('div');
  const pbDynamic = document.createElement('div');
  pbDynamic.className = 'pv-step5-actions';

  // Optional session-only AI box (omitted entirely when __PLANKAN_DISABLE_AI__ is true)
  let aiBox: HTMLDetailsElement | null = null;
  let syncAiTagBtnDisabled: () => void = () => {};

  const renderPbDynamic = (): void => {
    pbReadinessHost.replaceChildren();
    pbDynamic.replaceChildren();
    const pb = getCurrentPbState();
    offlineTagBtn.disabled = !pb || pb.sections.length === 0;
    syncAiTagBtnDisabled();

    // Always recompute cross-validation readiness against current plankarta/metadata
    const readiness = pb ? computeReadiness(pb) : null;
    if (pb && readiness) {
      setCurrentPbStateRef({
        ...pb,
        readinessReport: readiness,
      });
    }

    pbReadinessHost.appendChild(
      buildPbReadinessCard({ pb, readiness, taxonomy, callbacks }),
    );

    // Sections list
    if (pb && pb.sections.length > 0) {
      const secTitle = document.createElement('h4');
      secTitle.className = 'pv-panel-subheading pv-mt-sm';
      secTitle.textContent = `${pbSv.sectionsHeading} (${pb.sections.length})`;
      pbDynamic.appendChild(secTitle);

      pbDynamic.appendChild(
        buildPbSectionsList({
          pb,
          taxonomy,
          activeProvisions,
          computeReadiness,
          updatePbState,
          renderPbDynamic,
        }),
      );
    }

    // Export buttons for Planbeskrivning & NGP 2.0
    const pbExportsRow = document.createElement('div');
    pbExportsRow.className = 'pv-export-group';

    const expTaggedDocxBtn = makeActionBtn(
      pbSv.exportTaggedDocxBtn,
      'pb-export-tagged-docx-btn',
      true,
      FileDown,
      async () => {
        const cur = getCurrentPbState();
        if (!cur || cur.sections.length === 0) {
          throw new Error('Ingen planbeskrivning att exportera.');
        }
        const bytes = cur.sourceDocxBytes
          ? writeTaggedDocx(cur.sourceDocxBytes, cur.sections, metadata, {
              reorganizeToStandard: false,
            })
          : buildPlanbeskrivningDraftDocxBytes(cur.sections, metadata);
        const fname = 'planbeskrivning_taggad.docx';
        const saved = await saveBinaryFile(
          bytes,
          fname,
          'Word-dokument (.docx)',
          '.docx',
        );
        return saved ? withDownloadNote(`Taggad planbeskrivning exporterad: ${fname}`) : 'Export avbröts.';
      },
      true,
    );

    const expNgpV2Btn = makeActionBtn(
      pbSv.exportNgpV2Btn,
      'pb-export-ngp-v2-btn',
      false,
      FileCode2,
      async () => {
        const cur = getCurrentPbState();
        if (!cur || cur.sections.length === 0) {
          throw new Error('Ingen planbeskrivning att exportera.');
        }
        const payload = exportPlanbeskrivningNgpV2(cur.sections, metadata, {
          catalog,
          docMeta: cur.docMeta ?? undefined,
          taxonomy,
        });
        const bytes = new TextEncoder().encode(JSON.stringify(payload, null, 2));
        const fname = 'planbeskrivning_ngp_v2.json';
        const saved = await saveBinaryFile(bytes, fname, 'NGP Planbeskrivning 2.0 (.json)', '.json');
        return saved ? withDownloadNote(`Exporterade ${fname}`) : 'Export avbröts.';
      },
      true,
    );

    const expCrossMdBtn = makeActionBtn(
      pbSv.exportCrossReportMdBtn,
      'pb-export-cross-md-btn',
      false,
      FileText,
      async () => {
        const cur = getCurrentPbState();
        const rep =
          computeReadiness(cur) ??
          validateNgpReadiness(
            project.layers,
            metadata,
            cur?.sections ?? [],
            catalog,
            { docMeta: cur?.docMeta ?? undefined, crs: effectiveCrs, taxonomy },
          );
        const md = formatCrossValidationMarkdown(rep);
        const fname = 'korsvalidering_ngp.md';
        const saved = await saveBinaryFile(
          new TextEncoder().encode(md),
          fname,
          'Markdown-rapport (.md)',
          '.md',
        );
        return saved ? withDownloadNote(`Exporterade ${fname}`) : 'Export avbröts.';
      },
      true,
    );

    const expCrossJsonBtn = makeActionBtn(
      pbSv.exportCrossReportJsonBtn,
      'pb-export-cross-json-btn',
      false,
      FileCode2,
      async () => {
        const cur = getCurrentPbState();
        const rep =
          computeReadiness(cur) ??
          validateNgpReadiness(
            project.layers,
            metadata,
            cur?.sections ?? [],
            catalog,
            { docMeta: cur?.docMeta ?? undefined, crs: effectiveCrs, taxonomy },
          );
        const fname = 'korsvalidering_ngp.json';
        const saved = await saveBinaryFile(
          new TextEncoder().encode(JSON.stringify(rep, null, 2)),
          fname,
          'Korsvalidering (.json)',
          '.json',
        );
        return saved ? withDownloadNote(`Exporterade ${fname}`) : 'Export avbröts.';
      },
      true,
    );

    const expNgpManifestBtn = makeActionBtn(
      pbSv.exportNgpManifestBtn,
      'pb-export-ngp-manifest-btn',
      false,
      Archive,
      async () => {
        ensurePlanGeometry('ngp_manifest.json');
        const cur = getCurrentPbState();
        const enc = new TextEncoder();
        const pureDoc = buildPurePlanGpkgDoc(state.planDoc!);
        const gpkgBytes = await exportGpkg(pureDoc);
        const ngpObj = assertLegalOnlyNgpCollection(
          exportDetaljplanNgpV4(project.layers, metadata, { sourceCrs: project.crs }),
        );
        const ngpBytes = enc.encode(JSON.stringify(ngpObj, null, 2));
        const manifestEntries: Array<readonly [string, Uint8Array]> = [
          ['detaljplan.gpkg', gpkgBytes],
          ['detaljplan_ngp_v4.geojson', ngpBytes],
        ];
        if (cur && cur.sections.length > 0) {
          const docxBytes = cur.sourceDocxBytes
            ? writeTaggedDocx(cur.sourceDocxBytes, cur.sections, metadata, {
                reorganizeToStandard: false,
              })
            : buildPlanbeskrivningDraftDocxBytes(cur.sections, metadata);
          const ngpV2Bytes = enc.encode(
            JSON.stringify(
              exportPlanbeskrivningNgpV2(cur.sections, metadata, {
                catalog,
                docMeta: cur.docMeta ?? undefined,
                taxonomy,
              }),
              null,
              2,
            ),
          );
          manifestEntries.push(['planbeskrivning_taggad.docx', docxBytes]);
          manifestEntries.push(['planbeskrivning_ngp_v2.json', ngpV2Bytes]);
        }
        const rep =
          computeReadiness(cur) ??
          validateNgpReadiness(
            project.layers,
            metadata,
            cur?.sections ?? [],
            catalog,
            { docMeta: cur?.docMeta ?? undefined, crs: effectiveCrs, taxonomy },
          );
        const payload = buildNgpManifestPayload({
          metadata,
          readiness: rep,
          entries: manifestEntries,
        });
        const fname = 'ngp_manifest.json';
        const saved = await saveBinaryFile(
          enc.encode(JSON.stringify(payload, null, 2)),
          fname,
          'NGP Leveransmanifest (.json)',
          '.json',
        );
        return saved ? withDownloadNote(`Exporterade ${fname}`) : 'Export avbröts.';
      },
      true,
    );

    if (!pb || pb.sections.length === 0) {
      expTaggedDocxBtn.disabled = true;
      expNgpV2Btn.disabled = true;
    }

    pbExportsRow.append(
      expTaggedDocxBtn,
      expNgpV2Btn,
      expCrossMdBtn,
      expCrossJsonBtn,
      expNgpManifestBtn,
    );
    pbDynamic.appendChild(pbExportsRow);
  };

  if (!AI_DISABLED) {
    const aiCtrl = createAiTaggingBox({
      activeProvisions,
      callbacks,
      isDisposed,
      getCurrentPbState,
      computeReadiness,
      updatePbState,
      renderPbDynamic,
    });
    aiBox = aiCtrl.box;
    syncAiTagBtnDisabled = aiCtrl.syncAiTagBtnDisabled;
  }

  // Wire Planbeskrivning actions
  uploadInput.addEventListener('change', async () => {
    const file = uploadInput.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const parsed = readTaggedDocx(bytes);
      const baseParsed = parsed.isTagged ? parsed : parseUntaggedDocx(bytes);
      const taggedSections = classifySectionsOffline(baseParsed.sections, activeProvisions);
      const draftPb: PlanbeskrivningUiState = {
        sections: taggedSections,
        sourceDocxBytes: bytes,
        sourceFileName: file.name,
        docMeta: baseParsed.metadata,
        readinessReport: null,
      };
      const nextPb: PlanbeskrivningUiState = {
        ...draftPb,
        readinessReport: computeReadiness(draftPb),
      };
      updatePbState(nextPb);
      renderPbDynamic();
      callbacks.onFeedback({
        kind: 'ok',
        message: `Läste in och autotaggade ${file.name} (${taggedSections.length} avsnitt).`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({ kind: 'err', message: `Kunde inte läsa .docx: ${msg}` });
    } finally {
      uploadInput.value = '';
    }
  });

  createDraftBtn.addEventListener('click', () => {
    const kf = computeKeyFiguresForState(state, project);
    const draftSections = generatePlanbeskrivningDraftSections(
      project.layers,
      metadata,
      catalog,
      kf,
    );
    const draftBytes = buildPlanbeskrivningDraftDocxBytes(draftSections, metadata);
    const parsedDraft = readTaggedDocx(draftBytes);
    const parsedById = new Map(parsedDraft.sections.map((s) => [s.sectionId, s]));
    const syncedSections = draftSections.map((sec, idx) => {
      const matched = parsedById.get(sec.sectionId) ?? parsedDraft.sections[idx];
      if (!matched) return sec;
      return {
        ...sec,
        sdtId: matched.sdtId ?? sec.sdtId,
        blockIndices:
          matched.blockIndices.length > 0 ? [...matched.blockIndices] : sec.blockIndices,
      };
    });
    const draftPb: PlanbeskrivningUiState = {
      sections: syncedSections,
      sourceDocxBytes: draftBytes,
      sourceFileName: `${baseName}_planbeskrivning_utkast.docx`,
      docMeta: null,
      readinessReport: null,
    };
    const nextPb: PlanbeskrivningUiState = {
      ...draftPb,
      readinessReport: computeReadiness(draftPb),
    };
    updatePbState(nextPb);
    renderPbDynamic();
    callbacks.onFeedback({
      kind: 'ok',
      message: `Skapade planbeskrivningsutkast (${syncedSections.length} avsnitt) från plankartan.`,
    });
  });

  offlineTagBtn.addEventListener('click', () => {
    const currentPbState = getCurrentPbState();
    if (!currentPbState || currentPbState.sections.length === 0) return;
    const classified = classifySectionsOffline(currentPbState.sections, activeProvisions);
    const draftPb: PlanbeskrivningUiState = {
      ...currentPbState,
      sections: classified,
      readinessReport: null,
    };
    const nextPb: PlanbeskrivningUiState = {
      ...draftPb,
      readinessReport: computeReadiness(draftPb),
    };
    updatePbState(nextPb);
    renderPbDynamic();
    const readyLabel =
      nextPb.readinessReport?.status === 'NGP_READY'
        ? 'Klar för leverans'
        : 'Ej klar för leverans';
    callbacks.onFeedback({
      kind: 'ok',
      message: `Körde offline-autotaggning på ${classified.length} avsnitt (${readyLabel}).`,
    });
  });

  renderPbDynamic();
  pbPanel.append(pbHeader, pbReadinessHost, pbActions, pbDynamic);
  if (aiBox) pbPanel.appendChild(aiBox);

  return pbPanel;
}
