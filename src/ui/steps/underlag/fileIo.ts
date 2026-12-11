import { BoverketCatalog } from '../../../engine';
import { DEFAULT_ARC_MAX_SAGITTA_M } from '../../../io/dxf';
import { openBinaryFile, saveBinaryFile, usesDownloadFallback } from '../../../io/files';
import { exportGpkg, isGrundkartaGpkg, isPlanGpkg, loadGpkg } from '../../../io/gpkg';
import { importDetaljplanNgpV4 } from '../../../io/ngpImport';
import {
  isDwgBytesHeader,
  parseDwgToGpkgInWorker,
  parseDxfToGpkgInWorker,
} from '../../../io/workerRunner';
import { I18N_SV } from '../../i18n-sv';
import {
  detectNgpTargetCrs,
  type DxfImportUiState,
  type Step1Callbacks,
  type Step1State,
} from './types';

export interface Step1FileIoHandlers {
  readonly handleOpenPlan: () => Promise<void>;
  readonly handleOpenNgp: () => Promise<void>;
  readonly handleSavePlan: () => Promise<void>;
  readonly processGrundkartaBytes: (
    bytes: Uint8Array,
    fileName: string,
    asUnderlay?: boolean,
  ) => Promise<void>;
  readonly handleOpenGrundkarta: () => Promise<void>;
  readonly handleAddCadUnderlay: () => Promise<void>;
  readonly handleSaveGrundkarta: () => Promise<void>;
}

export function createStep1FileIo(
  state: Step1State,
  callbacks: Step1Callbacks,
  dxfUi: DxfImportUiState,
): Step1FileIoHandlers {
  const importNgpGeojsonBytes = async (bytes: Uint8Array, fileName: string): Promise<void> => {
    const rawText = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
    const catalog = state.catalog ?? BoverketCatalog.load();
    const targetCrs = detectNgpTargetCrs(rawText, state.crs);
    const result = importDetaljplanNgpV4(rawText, { targetCrs, catalog });
    const gpkgBytes = await exportGpkg(result.doc);
    const lowerName = fileName.toLowerCase();
    const outName = lowerName.endsWith('.geojson')
      ? fileName.replace(/\.geojson$/i, '.gpkg')
      : lowerName.endsWith('.json')
        ? fileName.replace(/\.json$/i, '.gpkg')
        : `${fileName}.gpkg`;
    callbacks.onPlanLoaded(result.doc, outName, gpkgBytes, { fromImport: true });

    const unknownPart =
      result.unknownProvisionCodes.length > 0
        ? ` ${I18N_SV.step1.importNgpUnknownCodesPrefix}${result.unknownProvisionCodes.join(', ')}.`
        : '';
    const extraWarning =
      result.unknownProvisionCodes.length === 0 && result.warnings.length > 0
        ? ` (${result.warnings[0]})`
        : '';
    callbacks.onFeedback({
      kind: 'ok',
      message: `${I18N_SV.step1.importNgpSuccessPrefix}${fileName} (${result.importedCount} objekt, ${result.targetCrs}).${unknownPart}${extraWarning}`,
    });
  };

  const handleOpenPlan = async (): Promise<void> => {
    if (callbacks.shouldConfirmUnsavedFileChanges?.() && callbacks.onConfirmUnsavedBeforeOpen) {
      const proceed = await callbacks.onConfirmUnsavedBeforeOpen();
      if (!proceed) return;
    }
    let isNgpFile = false;
    try {
      const opened = await openBinaryFile(
        ['.gpkg', '.geojson', '.json'],
        'Planprojekt (.gpkg, .geojson)',
      );
      if (!opened) return;
      const lower = opened.name.toLowerCase();
      if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
        isNgpFile = true;
        await importNgpGeojsonBytes(opened.bytes, opened.name);
        return;
      }
      const doc = await loadGpkg(opened.bytes);
      if (isGrundkartaGpkg(doc) && !isPlanGpkg(doc)) {
        callbacks.onFeedback({ kind: 'err', message: I18N_SV.step1.wrongFileGrundkarta });
        return;
      }
      callbacks.onPlanLoaded(doc, opened.name, opened.bytes);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const prefix = isNgpFile ? I18N_SV.step1.importNgpErrorPrefix : I18N_SV.step1.loadErrorPrefix;
      callbacks.onFeedback({
        kind: 'err',
        message: `${prefix}${msg}`,
      });
    }
  };

  const handleOpenNgp = async (): Promise<void> => {
    try {
      const opened = await openBinaryFile(
        ['.geojson', '.json'],
        'NGP v4.1 Detaljplan (.geojson, .json)',
      );
      if (!opened) return;
      await importNgpGeojsonBytes(opened.bytes, opened.name);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({
        kind: 'err',
        message: `${I18N_SV.step1.importNgpErrorPrefix}${msg}`,
      });
    }
  };

  const handleSavePlan = async (): Promise<void> => {
    if (!state.planDoc) return;
    try {
      const bytes = await exportGpkg(state.planDoc);
      const outName = state.planFileName ?? 'detaljplan.gpkg';
      const saved = await saveBinaryFile(bytes, outName, 'GeoPackage (.gpkg)', '.gpkg');
      if (saved) {
        callbacks.onPlanSaved(outName, bytes);
        const suffix = usesDownloadFallback() ? ' (sparad i Hämtade filer)' : '';
        callbacks.onFeedback({ kind: 'ok', message: `${I18N_SV.step1.saveSuccess}${suffix}` });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({
        kind: 'err',
        message: `${I18N_SV.step1.saveErrorPrefix}${msg}`,
      });
    }
  };

  const processGrundkartaBytes = async (
    bytes: Uint8Array,
    fileName: string,
    asUnderlay = false,
  ): Promise<void> => {
    const lowerName = fileName.toLowerCase();
    const looksLikeDwg = lowerName.endsWith('.dwg') || isDwgBytesHeader(bytes);
    if (looksLikeDwg) {
      if (dxfUi.progressEl) {
        dxfUi.progressEl.hidden = false;
        dxfUi.progressEl.value = 0;
      }
      if (dxfUi.progressTextEl) {
        dxfUi.progressTextEl.hidden = false;
        dxfUi.progressTextEl.textContent = 'Läser DWG i bakgrundstråd… 0 %';
      }
      const { doc, gpkgBytes, stats } = await parseDwgToGpkgInWorker(bytes, {
        sourceCrs: dxfUi.sourceCrs,
        targetCrs: state.crs,
        arcMaxSagittaM: DEFAULT_ARC_MAX_SAGITTA_M,
        onProgress: (phase, percent) => {
          if (dxfUi.progressEl) dxfUi.progressEl.value = percent;
          if (dxfUi.progressTextEl) dxfUi.progressTextEl.textContent = `${phase} ${percent} %`;
        },
      });
      const outName = lowerName.endsWith('.dwg')
        ? fileName.replace(/\.dwg$/i, '.gpkg')
        : `${fileName}.gpkg`;
      if (dxfUi.progressEl) dxfUi.progressEl.hidden = true;
      if (dxfUi.progressTextEl) dxfUi.progressTextEl.hidden = true;
      if (asUnderlay && callbacks.onCadUnderlayAdded) {
        callbacks.onCadUnderlayAdded(doc, fileName);
      } else {
        callbacks.onGrundkartaLoaded(doc, outName, gpkgBytes);
      }
      if (stats.skipped > 0) {
        callbacks.onFeedback({
          kind: 'ok',
          message: `DWG inläst (${stats.totalFeatures} objekt). ${stats.skipped} specialobjekt kunde inte tolkas och hoppades över — spara som ASCII DXF i CAD som reserv om något saknas.`,
        });
      }
      return;
    }

    const looksLikeDxf = lowerName.endsWith('.dxf');
    if (looksLikeDxf) {
      if (dxfUi.progressEl) {
        dxfUi.progressEl.hidden = false;
        dxfUi.progressEl.value = 0;
      }
      if (dxfUi.progressTextEl) {
        dxfUi.progressTextEl.hidden = false;
        dxfUi.progressTextEl.textContent = 'Läser DXF i bakgrundstråd… 0 %';
      }
      const { doc, gpkgBytes, stats } = await parseDxfToGpkgInWorker(bytes, {
        sourceCrs: dxfUi.sourceCrs,
        targetCrs: state.crs,
        arcMaxSagittaM: DEFAULT_ARC_MAX_SAGITTA_M,
        onProgress: (phase, percent) => {
          if (dxfUi.progressEl) dxfUi.progressEl.value = percent;
          if (dxfUi.progressTextEl) dxfUi.progressTextEl.textContent = `${phase} ${percent} %`;
        },
      });
      const outName = fileName.replace(/\.dxf$/i, '.gpkg');
      if (dxfUi.progressEl) dxfUi.progressEl.hidden = true;
      if (dxfUi.progressTextEl) dxfUi.progressTextEl.hidden = true;
      if (asUnderlay && callbacks.onCadUnderlayAdded) {
        callbacks.onCadUnderlayAdded(doc, fileName);
      } else {
        callbacks.onGrundkartaLoaded(doc, outName, gpkgBytes);
      }
      if (stats.skipped > 0) {
        callbacks.onFeedback({
          kind: 'ok',
          message: `DXF inläst (${stats.totalFeatures} objekt, ${stats.skipped} okända objekt hoppades över).`,
        });
      }
      return;
    }

    const doc = await loadGpkg(bytes);
    if (isPlanGpkg(doc) && !isGrundkartaGpkg(doc)) {
      callbacks.onFeedback({ kind: 'err', message: I18N_SV.step1.wrongFilePlan });
      return;
    }
    if (asUnderlay && callbacks.onCadUnderlayAdded) {
      callbacks.onCadUnderlayAdded(doc, fileName);
    } else {
      callbacks.onGrundkartaLoaded(doc, fileName, bytes);
    }
  };

  const handleOpenGrundkarta = async (): Promise<void> => {
    try {
      const opened = await openBinaryFile(['.gpkg', '.dxf', '.dwg'], 'Grundkarta (.gpkg, .dxf, .dwg)');
      if (!opened) return;
      await processGrundkartaBytes(opened.bytes, opened.name, false);
    } catch (err: unknown) {
      if (dxfUi.progressEl) dxfUi.progressEl.hidden = true;
      if (dxfUi.progressTextEl) dxfUi.progressTextEl.hidden = true;
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({
        kind: 'err',
        message: `${I18N_SV.step1.loadErrorPrefix}${msg}`,
      });
    }
  };

  const handleAddCadUnderlay = async (): Promise<void> => {
    try {
      const opened = await openBinaryFile(
        ['.dwg', '.dxf', '.gpkg'],
        'CAD-underlag från A/L (.dwg, .dxf, .gpkg)',
      );
      if (!opened) return;
      await processGrundkartaBytes(opened.bytes, opened.name, true);
    } catch (err: unknown) {
      if (dxfUi.progressEl) dxfUi.progressEl.hidden = true;
      if (dxfUi.progressTextEl) dxfUi.progressTextEl.hidden = true;
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({
        kind: 'err',
        message: `${I18N_SV.step1.loadErrorPrefix}${msg}`,
      });
    }
  };

  const handleSaveGrundkarta = async (): Promise<void> => {
    if (!state.grundkartaDoc) return;
    try {
      const bytes = await exportGpkg(state.grundkartaDoc);
      const outName = state.grundkartaFileName?.endsWith('.gpkg')
        ? state.grundkartaFileName
        : 'grundkarta.gpkg';
      const saved = await saveBinaryFile(bytes, outName, 'Grundkarta (.gpkg)', '.gpkg');
      if (saved) {
        const suffix = usesDownloadFallback() ? ' (sparad i Hämtade filer)' : '';
        callbacks.onFeedback({
          kind: 'ok',
          message: `Grundkarta (.gpkg) sparad separat.${suffix}`,
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({
        kind: 'err',
        message: `${I18N_SV.step1.saveErrorPrefix}${msg}`,
      });
    }
  };

  return {
    handleOpenPlan,
    handleOpenNgp,
    handleSavePlan,
    processGrundkartaBytes,
    handleOpenGrundkarta,
    handleAddCadUnderlay,
    handleSaveGrundkarta,
  };
}
