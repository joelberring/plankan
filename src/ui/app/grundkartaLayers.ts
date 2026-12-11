import {
  gpkgLayersToEngineLayers,
  type EngineFeature,
} from '../../engine';
import {
  clearCadUnderlaysCache,
  saveCadUnderlaysCache,
  type CadUnderlayCacheEntry,
} from '../../io/draftStore';
import { DEFAULT_ARC_MAX_SAGITTA_M } from '../../io/dxf';
import { openBinaryFile } from '../../io/files';
import {
  exportGpkg,
  getCachedEngineFeaturesForGpkgLayer,
  getLayerSummary,
  loadGpkg,
  type GpkgDocument,
} from '../../io/gpkg';
import {
  isDwgBytesHeader,
  parseDwgToGpkgInWorker,
  parseDxfToGpkgInWorker,
} from '../../io/workerRunner';
import {
  chooseMapFitScale,
  computePlanBounds,
  computeRobustGrundkartaBounds,
  getFilteredGkSublayerFeatures,
  type GrundkartaLayerRenderItem,
} from '../../render/mapView';
import { getSwedishLayerLabel, I18N_SV } from '../i18n-sv';
import type { GrundkartaLayerState } from '../panels/layerPanel';
import type { AppHost } from './types';

export function buildGrundkartaLayerStates(
  doc: GpkgDocument,
  savedVisibility?: Readonly<Record<string, boolean>>,
): GrundkartaLayerState[] {
  const summary = getLayerSummary(doc);
  const out: GrundkartaLayerState[] = [];
  for (const item of summary) {
    if (item.tableName !== 'gk_ovrigt') {
      out.push({
        tableName: item.tableName,
        label: getSwedishLayerLabel(item.tableName),
        featureCount: item.count,
        visible: savedVisibility?.[item.tableName] ?? true,
        opacity: 1.0,
      });
      continue;
    }

    const raw = doc.layers[item.tableName];
    const feats = raw ? getCachedEngineFeaturesForGpkgLayer(raw) : [];
    const counts = new Map<string, number>();
    let hasNamedLayer = false;
    for (let i = 0; i < feats.length; i += 1) {
      const dxfLayer = String(feats[i].properties.dxf_layer ?? '').trim();
      if (dxfLayer) hasNamedLayer = true;
      counts.set(dxfLayer, (counts.get(dxfLayer) ?? 0) + 1);
    }

    if (!hasNamedLayer || counts.size === 0) {
      out.push({
        tableName: item.tableName,
        label: getSwedishLayerLabel(item.tableName),
        featureCount: item.count,
        visible: savedVisibility?.[item.tableName] ?? true,
        opacity: 1.0,
      });
      continue;
    }

    const sortedLayers = Array.from(counts.entries()).sort(([a], [b]) => {
      if (!a && b) return 1;
      if (a && !b) return -1;
      return a.localeCompare(b, 'sv');
    });
    for (const [dxfLayer, count] of sortedLayers) {
      const visKey = `${item.tableName}:${dxfLayer}`;
      out.push({
        tableName: item.tableName,
        sourceDxfLayer: dxfLayer,
        label: dxfLayer || getSwedishLayerLabel(item.tableName),
        featureCount: count,
        visible: savedVisibility?.[visKey] ?? savedVisibility?.[item.tableName] ?? true,
        opacity: 1.0,
      });
    }
  }
  return out;
}

export function buildCadUnderlayLayerStates(
  doc: GpkgDocument,
  fileName: string,
  colorOverride: string,
  savedVisibility?: Readonly<Record<string, boolean>>,
): GrundkartaLayerState[] {
  const out: GrundkartaLayerState[] = [];
  for (const [tableName, raw] of Object.entries(doc.layers)) {
    const feats = getCachedEngineFeaturesForGpkgLayer(raw);
    if (feats.length === 0) continue;
    const counts = new Map<string, number>();
    let hasNamed = false;
    for (const f of feats) {
      const dxfLayer = String(f.properties.dxf_layer ?? '').trim();
      if (dxfLayer) hasNamed = true;
      counts.set(dxfLayer, (counts.get(dxfLayer) ?? 0) + 1);
    }
    if (!hasNamed) {
      out.push({
        tableName,
        sourceFileName: fileName,
        isCadUnderlay: true,
        colorOverride,
        label: getSwedishLayerLabel(tableName),
        featureCount: feats.length,
        visible: savedVisibility?.[tableName] ?? true,
        opacity: 0.9,
      });
      continue;
    }
    const sorted = Array.from(counts.entries()).sort(([a], [b]) => a.localeCompare(b, 'sv'));
    for (const [dxfLayer, count] of sorted) {
      const visKey = `${tableName}:${dxfLayer}`;
      out.push({
        tableName,
        sourceDxfLayer: dxfLayer,
        sourceFileName: fileName,
        isCadUnderlay: true,
        colorOverride,
        label: dxfLayer || getSwedishLayerLabel(tableName),
        featureCount: count,
        visible: savedVisibility?.[visKey] ?? savedVisibility?.[tableName] ?? true,
        opacity: 0.9,
      });
    }
  }
  return out;
}

export async function persistCadUnderlaysCache(host: AppHost): Promise<void> {
  try {
    if (host.state.cadUnderlays.length === 0) {
      await clearCadUnderlaysCache();
      return;
    }
    const entries: CadUnderlayCacheEntry[] = [];
    for (const ul of host.state.cadUnderlays) {
      const gpkgBytes = await exportGpkg(ul.doc);
      const visEntries = host.state.grundkartaLayers
        .filter((l) => l.isCadUnderlay && l.sourceFileName === ul.fileName)
        .map((l) => [
          l.sourceDxfLayer !== undefined ? `${l.tableName}:${l.sourceDxfLayer}` : l.tableName,
          l.visible,
        ]);
      entries.push({
        fileName: ul.fileName,
        colorOverride: ul.colorOverride,
        gpkgBytes,
        layerVisibility: Object.fromEntries(visEntries),
      });
    }
    await saveCadUnderlaysCache({
      underlays: entries,
      savedAt: new Date().toISOString(),
    });
  } catch {
    // Ignorera lagringsfel i begränsade webbläsarlägen
  }
}

export function buildCombinedCadRenderItems(
  host: AppHost,
  includeUnderlays = true,
): GrundkartaLayerRenderItem[] {
  const items: GrundkartaLayerRenderItem[] = [];
  const underlayByFile = new Map(host.state.cadUnderlays.map((u) => [u.fileName, u]));
  for (const ls of host.state.grundkartaLayers) {
    if (ls.isCadUnderlay) {
      if (!includeUnderlays || !ls.sourceFileName) continue;
      const ul = underlayByFile.get(ls.sourceFileName);
      const raw = ul?.doc.layers[ls.tableName];
      if (!raw) continue;
      const allFeats = getCachedEngineFeaturesForGpkgLayer(raw);
      items.push({
        tableName: ls.tableName,
        sourceDxfLayer: ls.sourceDxfLayer,
        sourceFileName: ls.sourceFileName,
        visible: ls.visible,
        opacity: ls.opacity,
        colorOverride: ls.colorOverride ?? ul?.colorOverride,
        features: getFilteredGkSublayerFeatures(allFeats, ls.sourceDxfLayer),
      });
    } else {
      if (!host.state.grundkartaDoc) continue;
      const raw = host.state.grundkartaDoc.layers[ls.tableName];
      if (!raw) continue;
      const allFeats = getCachedEngineFeaturesForGpkgLayer(raw);
      items.push({
        tableName: ls.tableName,
        sourceDxfLayer: ls.sourceDxfLayer,
        visible: ls.visible,
        opacity: ls.opacity,
        features: getFilteredGkSublayerFeatures(allFeats, ls.sourceDxfLayer),
      });
    }
  }
  return items;
}

export function collectGrundkartaFeatures(host: AppHost): EngineFeature[] {
  const items = buildCombinedCadRenderItems(host, true);
  const out: EngineFeature[] = [];
  for (const item of items) {
    if (!item.visible || item.opacity <= 0) continue;
    for (const f of item.features) {
      out.push(f);
    }
  }
  return out;
}

export function addCadUnderlayDoc(host: AppHost, doc: GpkgDocument, fileName: string): void {
  const palette = ['#1D63A8', '#9A4A2C', '#0F766E', '#6D28D9'];
  const color = palette[host.state.cadUnderlays.length % palette.length];
  const cleanName = fileName.trim() || `cad_underlag_${host.state.cadUnderlays.length + 1}`;
  // Replace existing underlay with same filename if re-imported
  host.state.cadUnderlays = [
    ...host.state.cadUnderlays.filter((u) => u.fileName !== cleanName),
    { fileName: cleanName, doc, colorOverride: color },
  ];
  const keptLayers = host.state.grundkartaLayers.filter(
    (l) => !(l.isCadUnderlay && l.sourceFileName === cleanName),
  );
  const newLayers = buildCadUnderlayLayerStates(doc, cleanName, color);
  if (newLayers.length > 12) {
    host.state.collapsedGkGroups.add(`underlay:${cleanName}`);
  }
  host.state.grundkartaLayers = [...newLayers, ...keptLayers];
  host.gkSnapDirty = true;
  host.cadController.setGrundkartaFeatures(collectGrundkartaFeatures(host));

  const hasPlanGeom =
    host.state.planDoc !== null &&
    computePlanBounds(gpkgLayersToEngineLayers(host.state.planDoc.layers)) !== null;
  if (!hasPlanGeom && !host.state.grundkartaDoc) {
    const robust = computeRobustGrundkartaBounds(buildCombinedCadRenderItems(host, true));
    if (robust) {
      const [minX, minY, maxX, maxY] = robust.bounds;
      const cx = 0.5 * (minX + maxX);
      const cy = 0.5 * (minY + maxY);
      host.state.viewCenter = { e: cx, n: cy };
      host.state.viewOrigin = { e: cx, n: cy };
      host.state.cursorCoord = { n: cy, e: cx };
      host.state.scaleDenominator = chooseMapFitScale(maxX - minX, maxY - minY, 230, 140);
      host.pendingAutoFitGrundkarta = true;
    }
  }
  host.state.feedback = {
    kind: 'ok',
    message: `CAD-underlag tillagt: ${cleanName} (${newLayers.length} lager). Använd «Hämta från CAD» i Rita plan för att föra över linjer/ytor.`,
    step: host.state.activeStep,
  };
  void persistCadUnderlaysCache(host);
  host.render();
}

export function removeCadUnderlay(host: AppHost, fileName: string): void {
  host.state.cadUnderlays = host.state.cadUnderlays.filter((u) => u.fileName !== fileName);
  host.state.grundkartaLayers = host.state.grundkartaLayers.filter(
    (l) => !(l.isCadUnderlay && l.sourceFileName === fileName),
  );
  host.gkSnapDirty = true;
  host.cadController.setGrundkartaFeatures(collectGrundkartaFeatures(host));
  void persistCadUnderlaysCache(host);
  host.render();
}

export async function promptAddCadUnderlay(host: AppHost): Promise<void> {
  try {
    const opened = await openBinaryFile(
      ['.dwg', '.dxf', '.gpkg'],
      'CAD-underlag från A/L (.dwg, .dxf, .gpkg)',
    );
    if (!opened) return;
    const lower = opened.name.toLowerCase();
    if (lower.endsWith('.dwg') || isDwgBytesHeader(opened.bytes)) {
      const { doc } = await parseDwgToGpkgInWorker(opened.bytes, {
        sourceCrs: host.state.crs,
        targetCrs: host.state.crs,
        arcMaxSagittaM: DEFAULT_ARC_MAX_SAGITTA_M,
      });
      addCadUnderlayDoc(host, doc, opened.name);
    } else if (lower.endsWith('.dxf')) {
      const { doc } = await parseDxfToGpkgInWorker(opened.bytes, {
        sourceCrs: host.state.crs,
        targetCrs: host.state.crs,
        arcMaxSagittaM: DEFAULT_ARC_MAX_SAGITTA_M,
      });
      addCadUnderlayDoc(host, doc, opened.name);
    } else {
      const doc = await loadGpkg(opened.bytes);
      addCadUnderlayDoc(host, doc, opened.name);
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    host.state.feedback = {
      kind: 'err',
      message: `${I18N_SV.step1.loadErrorPrefix}${msg}`,
      step: host.state.activeStep,
    };
    host.render();
  }
}

export function resolveGrundkartaCenter(host: AppHost): {
  readonly center: readonly [number, number];
  readonly bounds: readonly [number, number, number, number];
} | null {
  if (host.state.grundkartaLayers.length === 0) return null;
  const gkItems = buildCombinedCadRenderItems(host, true);
  const robust = computeRobustGrundkartaBounds(gkItems);
  if (!robust) return null;
  const [minX, minY, maxX, maxY] = robust.bounds;
  const cx = 0.5 * (minX + maxX);
  const cy = 0.5 * (minY + maxY);
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  return { center: [cx, cy], bounds: robust.bounds };
}
