import {
  BoverketCatalog,
  createDefaultPhysicalModelConfig,
  createDefaultStudioDocument,
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
  gpkgLayersToEngineLayers,
  parseStudioDocument,
  type PlanMetadata,
  type PlanTemplateId,
  type SectionLineDef,
  type SheetDisplayOptions,
  type SheetLayoutConfig,
} from '../../engine';
import {
  clearPlanDraft,
  createDefaultExtraLayerToggles,
  decodeDraftSourceDocxBytes,
  loadCadUnderlaysCache,
  loadGrundkartaCache,
  loadPlanDraft,
  loadSolstudieOverrides,
  sanitizePlanbeskrivningDraft,
  savePlanDraft,
  type PlanDraftRecord,
} from '../../io/draftStore';
import {
  saveBinaryFileWithHandle,
  writeBinaryToFileHandle,
} from '../../io/files';
import {
  exportGpkg,
  getDocumentCrsString,
  loadGpkg,
} from '../../io/gpkg';
import { computePlanBounds } from '../../render/mapView';
import { I18N_SV } from '../i18n-sv';
import {
  derivePlanLegendFromLayers,
  legendSignature,
  type PlanLegendItem,
} from '../legend/planLegend';
import type { GrundkartaLayerState } from '../panels/layerPanel';
import type { CadUnderlayRef } from '../steps/step1Underlag';
import { createDefaultLegendBrowserUiState } from '../steps/step2Teckenforklaring';
import { formatTimeHHMM } from './helpers';
import type { AppHost } from './types';

export async function checkInitialDraft(host: AppHost): Promise<void> {
  try {
    const draft = await loadPlanDraft();
    if (!draft || host.state.planDoc) return;
    host.state.pendingDraft = draft;
    host.render();
  } catch {
    // Ignorera lagringsfel i begränsade webbläsarlägen
  }
}

export async function restorePendingDraft(host: AppHost): Promise<void> {
  const draft = host.state.pendingDraft;
  if (!draft) return;
  try {
    const doc = await loadGpkg(draft.planGpkgBytes);
    host.state.planDoc = doc;
    host.state.planFileName = draft.fileName ?? 'utkast.gpkg';
    host.state.focusedIssue = null;
    host.state.pendingDraft = null;
    const docCrs = draft.crs ?? getDocumentCrsString(doc);
    if (docCrs) host.state.crs = docCrs;

    if (draft.sheetDisplayOptions) {
      host.state.sheetDisplayOptions = {
        ...(draft.sheetDisplayOptions as SheetDisplayOptions),
      };
    }
    if (draft.sheetConfig) {
      host.state.sheetConfig = {
        ...host.state.sheetConfig,
        ...(draft.sheetConfig as Partial<SheetLayoutConfig>),
      };
    }

    host.rebuildControllerFromPlanDoc(doc);
    if (draft.planMeta) {
      host.applyMetadataPatch(draft.planMeta as Partial<PlanMetadata>);
      host.syncControllerToPlanDoc();
    }

    const derivedLegend = derivePlanLegendFromLayers(
      gpkgLayersToEngineLayers(doc.layers),
      BoverketCatalog.load(),
    );
    if (Array.isArray(draft.planLegend)) {
      const seenSigs = new Set(derivedLegend.map((i) => legendSignature(i)));
      for (const raw of draft.planLegend as PlanLegendItem[]) {
        if (raw && typeof raw === 'object' && typeof raw.beteckning === 'string') {
          const sig = legendSignature(raw);
          if (!seenSigs.has(sig)) {
            seenSigs.add(sig);
            derivedLegend.push(raw);
          }
        }
      }
    }
    host.state.planLegend = derivedLegend;
    host.state.extraLayerToggles = draft.extraLayerToggles
      ? { ...createDefaultExtraLayerToggles(), ...draft.extraLayerToggles }
      : createDefaultExtraLayerToggles();
    host.state.activeLegendItemId = null;
    host.state.labelPositions = draft.labelPositions ? { ...draft.labelPositions } : {};
    host.state.sectionLines = Array.isArray(draft.sectionLines)
      ? (draft.sectionLines as SectionLineDef[])
      : [];
    host.state.activeSectionId =
      typeof draft.activeSectionId === 'string' ? draft.activeSectionId : null;
    host.state.illustrationStudio = draft.illustrationStudio
      ? parseStudioDocument(JSON.stringify(draft.illustrationStudio))
      : createDefaultStudioDocument(host.state.planMetadata.plannamn);
    host.state.illustrationStyleId = host.state.illustrationStudio.studioStyleId;
    host.state.solstudieMode =
      draft.solstudieMode === 'sunhours' ? 'sunhours' : 'matrix';
    host.state.solstudieSunHoursDate =
      typeof draft.solstudieSunHoursDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(draft.solstudieSunHoursDate)
        ? draft.solstudieSunHoursDate
        : '2027-06-21';
    host.state.physicalModelConfig = draft.physicalModelConfig
      ? createDefaultPhysicalModelConfig(draft.physicalModelConfig)
      : createDefaultPhysicalModelConfig();
    const sanitizedPb = sanitizePlanbeskrivningDraft(draft.planbeskrivningState ?? null);
    host.state.planbeskrivningState = sanitizedPb
      ? {
          sections: sanitizedPb.sections,
          sourceDocxBytes: decodeDraftSourceDocxBytes(sanitizedPb.sourceDocxBytes),
          sourceFileName: sanitizedPb.sourceFileName,
          readinessReport: sanitizedPb.readinessReport,
          docMeta: sanitizedPb.docMeta ?? null,
        }
      : null;
    host.autosaveFileHandle = null;
    host.state.legendBrowserUi = createDefaultLegendBrowserUiState();

    const bounds = computePlanBounds(gpkgLayersToEngineLayers(doc.layers));
    if (bounds) {
      const cx = 0.5 * (bounds[0] + bounds[2]);
      const cy = 0.5 * (bounds[1] + bounds[3]);
      host.state.viewCenter = { e: cx, n: cy };
      host.state.viewOrigin = { e: cx, n: cy };
      host.state.cursorCoord = { n: cy, e: cx };
    }

    if (!host.state.grundkartaDoc) {
      const gkCache = await loadGrundkartaCache();
      if (gkCache) {
        try {
          const gkDoc = await loadGpkg(gkCache.grundkartaGpkgBytes);
          host.state.grundkartaDoc = gkDoc;
          host.state.grundkartaFileName = gkCache.fileName ?? 'grundkarta.gpkg';
          host.state.grundkartaLayers = [
            ...host.state.grundkartaLayers.filter((l) => l.isCadUnderlay),
            ...host.buildGrundkartaLayerStates(gkDoc, gkCache.layerVisibility),
          ];
          host.gkSnapDirty = true;
        } catch {
          // Ignorera trasig grundkartecache utan att avbryta planåterställning
        }
      }
    }

    if (host.state.cadUnderlays.length === 0) {
      const ulCache = await loadCadUnderlaysCache();
      if (ulCache && ulCache.underlays.length > 0) {
        const restoredUnderlays: CadUnderlayRef[] = [];
        const restoredLayers: GrundkartaLayerState[] = [];
        for (const entry of ulCache.underlays) {
          try {
            const ulDoc = await loadGpkg(entry.gpkgBytes);
            restoredUnderlays.push({
              fileName: entry.fileName,
              doc: ulDoc,
              colorOverride: entry.colorOverride,
            });
            const layers = buildCadUnderlayLayerStatesFromHost(
              host,
              ulDoc,
              entry.fileName,
              entry.colorOverride,
              entry.layerVisibility,
            );
            if (layers.length > 12) {
              host.state.collapsedGkGroups.add(`underlay:${entry.fileName}`);
            }
            restoredLayers.push(...layers);
          } catch {
            // Ignorera trasigt enskilt underlag utan att avbryta återställning
          }
        }
        if (restoredUnderlays.length > 0) {
          host.state.cadUnderlays = restoredUnderlays;
          host.state.grundkartaLayers = [
            ...restoredLayers,
            ...host.state.grundkartaLayers.filter((l) => !l.isCadUnderlay),
          ];
          host.gkSnapDirty = true;
        }
      }
    }

    const dt = new Date(draft.savedAt);
    host.state.draftSavedAt = Number.isFinite(dt.getTime()) ? dt.getTime() : null;
    host.state.fileSavedAt = null;
    host.state.hasUnsavedFileChanges = true;
    if (host.state.activeStep === 1 && host.cadController.graph.faces.size > 0) {
      host.state.activeStep = 3;
    }
    host.state.feedback = {
      kind: 'ok',
      message: I18N_SV.draftRecovery.restoredMessage,
      step: host.state.activeStep,
    };
    host.render();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    host.state.pendingDraft = null;
    host.state.feedback = {
      kind: 'err',
      message: `${I18N_SV.draftRecovery.restoreErrorPrefix}${msg}`,
      step: host.state.activeStep,
    };
    host.render();
  }
}

// Local import helper avoiding circular import between persistence and grundkartaLayers
import { buildCadUnderlayLayerStates } from './grundkartaLayers';

function buildCadUnderlayLayerStatesFromHost(
  _host: AppHost,
  doc: Parameters<typeof buildCadUnderlayLayerStates>[0],
  fileName: string,
  colorOverride: string,
  savedVisibility?: Readonly<Record<string, boolean>>,
): GrundkartaLayerState[] {
  return buildCadUnderlayLayerStates(doc, fileName, colorOverride, savedVisibility);
}

export async function discardPendingDraft(host: AppHost): Promise<void> {
  host.state.pendingDraft = null;
  try {
    await clearPlanDraft();
  } catch {
    // Ignorera lagringsfel i begränsade webbläsarlägen
  }
  host.render();
}

export function formatDraftStatusText(host: AppHost): string {
  return host.state.draftSavedAt !== null
    ? `Utkast i webbläsaren ${formatTimeHHMM(new Date(host.state.draftSavedAt))}`
    : 'Utkast: ej sparat';
}

export function formatFileStatusText(host: AppHost): string {
  if (host.state.fileSavedAt !== null && !host.state.hasUnsavedFileChanges) {
    return `Fil sparad ${formatTimeHHMM(new Date(host.state.fileSavedAt))}`;
  }
  if (host.state.fileSavedAt !== null && host.state.hasUnsavedFileChanges) {
    return 'Fil: osparade ändringar';
  }
  return 'Fil: inte sparad';
}

export function updateStatusSaveState(host: AppHost): void {
  if (host.savedEl) {
    host.savedEl.textContent = formatDraftStatusText(host);
  }
  if (host.fileStateEl) {
    host.fileStateEl.textContent = formatFileStatusText(host);
  }
}

export function markUnsavedFileChanges(host: AppHost): void {
  if (!host.state.planDoc) return;
  if (!host.state.hasUnsavedFileChanges) {
    host.state.hasUnsavedFileChanges = true;
    updateStatusSaveState(host);
  }
}

export function confirmUnsavedFileChanges(
  host: AppHost,
  actionLabel: string,
): Promise<'save' | 'discard' | 'cancel'> {
  if (host.unsavedConfirmState) {
    const prev = host.unsavedConfirmState;
    host.unsavedConfirmState = null;
    prev.resolve('cancel');
  }
  return new Promise<'save' | 'discard' | 'cancel'>((resolve) => {
    host.unsavedConfirmState = { actionLabel, resolve };
    host.render();
  });
}

export async function ensureUnsavedChangesHandled(
  host: AppHost,
  actionLabel: string,
): Promise<boolean> {
  if (host.state.planDoc === null || !host.state.hasUnsavedFileChanges) {
    return true;
  }
  const choice = await confirmUnsavedFileChanges(host, actionLabel);
  if (choice === 'cancel') return false;
  if (choice === 'save') {
    return await host.saveCurrentPlan();
  }
  return true;
}

export function requestCreateNewPlan(host: AppHost, templateId?: PlanTemplateId): void {
  if (host.state.planDoc === null || !host.state.hasUnsavedFileChanges) {
    host.state.kommunDialog = { mode: 'new', templateId };
    host.render();
    return;
  }
  void ensureUnsavedChangesHandled(host, 'skapa en ny plan').then((proceed) => {
    if (!proceed) return;
    host.state.kommunDialog = { mode: 'new', templateId };
    host.render();
  });
}

export function scheduleDraftSave(host: AppHost): void {
  if (host.taraSession) return;
  if (!host.state.planDoc) return;
  if (!host.state.autosaveEnabled) {
    host.draftSavePending = false;
    if (host.draftSaveTimer !== null) {
      window.clearTimeout(host.draftSaveTimer);
      host.draftSaveTimer = null;
    }
    if (host.diskSaveTimer !== null) {
      window.clearTimeout(host.diskSaveTimer);
      host.diskSaveTimer = null;
    }
    return;
  }
  host.draftSavePending = true;
  if (host.draftSaveTimer !== null) {
    window.clearTimeout(host.draftSaveTimer);
  }
  host.draftSaveTimer = window.setTimeout(() => {
    host.draftSaveTimer = null;
    void flushDraftSave(host);
  }, 300);
  if (host.autosaveFileHandle) {
    scheduleDiskSave(host);
  }
}

export function scheduleDiskSave(host: AppHost): void {
  if (!host.state.planDoc || !host.state.autosaveEnabled || !host.autosaveFileHandle) return;
  if (host.diskSaveTimer !== null) {
    window.clearTimeout(host.diskSaveTimer);
  }
  host.diskSaveTimer = window.setTimeout(() => {
    host.diskSaveTimer = null;
    void flushDiskSave(host);
  }, 1200);
}

export async function flushDiskSave(host: AppHost): Promise<void> {
  if (!host.state.planDoc || !host.state.autosaveEnabled || !host.autosaveFileHandle) return;
  try {
    host.syncControllerToPlanDoc();
    const bytes = await exportGpkg(host.state.planDoc);
    const ok = await writeBinaryToFileHandle(host.autosaveFileHandle, bytes);
    if (!ok) {
      host.autosaveFileHandle = null;
      syncAutosaveButtonLabel(host);
    } else {
      host.state.hasUnsavedFileChanges = false;
      host.state.fileSavedAt = Date.now();
      updateStatusSaveState(host);
    }
  } catch {
    host.autosaveFileHandle = null;
    syncAutosaveButtonLabel(host);
  }
}

export function syncAutosaveButtonLabel(host: AppHost): void {
  if (!host.autosaveBtnEl) return;
  const isFile = Boolean(host.autosaveFileHandle) && host.state.autosaveEnabled;
  const lbl = !host.state.autosaveEnabled
    ? 'Autosparning: Av'
    : isFile
      ? 'Autosparning: Fil'
      : 'Autosparning: På';
  host.autosaveBtnEl.textContent = lbl;
  host.autosaveBtnEl.classList.toggle('is-off', !host.state.autosaveEnabled);
  host.autosaveBtnEl.classList.toggle('is-file', isFile);
}

export function buildDraftRecord(
  host: AppHost,
  planGpkgBytes: Uint8Array,
  fileName: string | null,
  savedAt = new Date().toISOString(),
): PlanDraftRecord {
  return {
    planGpkgBytes,
    fileName,
    savedAt,
    crs: host.state.crs,
    planMeta: { ...(host.state.planMetadata as unknown as Record<string, string | number | null>) },
    sheetConfig: { ...(host.state.sheetConfig as unknown as Record<string, unknown>) },
    sheetDisplayOptions: {
      ...(host.state.sheetDisplayOptions as Record<string, string | boolean | undefined>),
    },
    planLegend: host.state.planLegend,
    extraLayerToggles: { ...host.state.extraLayerToggles },
    labelPositions: host.state.labelPositions,
    sectionLines: host.state.sectionLines,
    activeSectionId: host.state.activeSectionId,
    illustrationStudio: host.state.illustrationStudio,
    solstudieMode: host.state.solstudieMode,
    solstudieSunHoursDate: host.state.solstudieSunHoursDate,
    physicalModelConfig: host.state.physicalModelConfig,
    planbeskrivningState: host.state.planbeskrivningState
      ? sanitizePlanbeskrivningDraft({
          sections: host.state.planbeskrivningState.sections,
          sourceDocxBytes: host.state.planbeskrivningState.sourceDocxBytes,
          sourceFileName: host.state.planbeskrivningState.sourceFileName,
          readinessReport: host.state.planbeskrivningState.readinessReport,
          docMeta: host.state.planbeskrivningState.docMeta ?? null,
        })
      : null,
  };
}

export async function flushDraftSave(host: AppHost): Promise<void> {
  if (host.taraSession) return;
  if (!host.state.planDoc || !host.state.autosaveEnabled) return;
  if (host.draftSaveTimer !== null) {
    window.clearTimeout(host.draftSaveTimer);
    host.draftSaveTimer = null;
  }
  if (host.draftSavingInFlight) {
    host.draftSavePending = true;
    return;
  }
  host.draftSavePending = false;
  host.draftSavingInFlight = true;
  try {
    const bytes = await exportGpkg(host.state.planDoc);
    const ok = await savePlanDraft(buildDraftRecord(host, bytes, host.state.planFileName));
    if (ok) {
      host.state.draftSavedAt = Date.now();
      updateStatusSaveState(host);
    }
  } catch {
    // Ignorera bakgrundslagringsfel tyst
  } finally {
    host.draftSavingInFlight = false;
    if (host.draftSavePending && host.state.autosaveEnabled) {
      scheduleDraftSave(host);
    }
  }
}

export async function restoreSolstudieOverrides(host: AppHost): Promise<void> {
  try {
    const saved = await loadSolstudieOverrides();
    if (!saved) return;
    host.state.solstudieOverrides = {
      defaultExistingHeightM:
        typeof saved.defaultExistingHeightM === 'number' &&
        Number.isFinite(saved.defaultExistingHeightM)
          ? saved.defaultExistingHeightM
          : DEFAULT_EXISTING_BUILDING_HEIGHT_M,
      buildingHeightById: { ...(saved.buildingHeightById ?? {}) },
      demolishedBuildingIds: [...(saved.demolishedBuildingIds ?? [])],
    };
    if (host.state.activeStep === 5 && host.state.step4Tab === 'solstudie') {
      host.render();
    }
  } catch {
    // Ignorera lagringsfel i begränsade webbläsarlägen
  }
}

export async function saveCurrentPlan(
  host: AppHost,
  opts?: { readonly pickNewFile?: boolean },
): Promise<boolean> {
  if (!host.state.planDoc) return false;
  try {
    host.syncControllerToPlanDoc();
    const bytes = await exportGpkg(host.state.planDoc);
    const suggestedName = host.state.planFileName ?? 'detaljplan.gpkg';

    let saved = false;
    let outName = suggestedName;
    let linkedHandle = host.autosaveFileHandle;

    if (!opts?.pickNewFile && host.autosaveFileHandle) {
      const wroteDirect = await writeBinaryToFileHandle(host.autosaveFileHandle, bytes);
      if (wroteDirect) {
        saved = true;
        outName = host.autosaveFileHandle.name || suggestedName;
      } else {
        host.autosaveFileHandle = null;
        linkedHandle = null;
      }
    }

    if (!saved) {
      const res = await saveBinaryFileWithHandle(bytes, suggestedName, 'GeoPackage (.gpkg)', '.gpkg');
      saved = res.saved;
      outName = res.fileName;
      linkedHandle = res.handle;
      host.autosaveFileHandle = res.handle;
    }

    if (saved) {
      host.state.planFileName = outName;
      host.state.hasUnsavedFileChanges = false;
      host.state.fileSavedAt = Date.now();
      updateStatusSaveState(host);
      host.state.feedback = {
        kind: 'ok',
        message: linkedHandle
          ? `${I18N_SV.step1.saveSuccess} Filen (${outName}) är nu länkad för automatisk sparning.`
          : I18N_SV.step1.saveSuccess,
        step: host.state.activeStep,
      };
      void savePlanDraft(buildDraftRecord(host, bytes, outName)).then((ok) => {
        if (ok) {
          host.state.draftSavedAt = Date.now();
          updateStatusSaveState(host);
        }
      });
      host.render();
      return true;
    }
    return false;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    host.state.feedback = {
      kind: 'err',
      message: `${I18N_SV.step1.saveErrorPrefix}${msg}`,
      step: host.state.activeStep,
    };
    host.render();
    return false;
  }
}
