// @vitest-environment jsdom
import { unzipSync } from 'fflate';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { BoverketCatalog } from '../../src/engine/catalog';
import { computePlanKeyFigures } from '../../src/engine/keyFigures';
import { exportDetaljplanNgpV4 } from '../../src/engine/ngp';
import {
  generatePlanbeskrivningDraftSections,
  validateNgpReadiness,
} from '../../src/engine/planbeskrivningNgp';
import {
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
} from '../../src/engine/shadows';
import {
  SOL_DATE_PRESETS,
  SOL_DEFAULT_HOURS,
} from '../../src/engine/sol';
import { applySyncedPlanbestammelser } from '../../src/engine/schema';
import { createPlanTemplateProject } from '../../src/engine/templates';
import { repairPlanTopology } from '../../src/engine/topologyRepair';
import type { PlanLayersMap, PlanMetadata } from '../../src/engine/types';
import { gpkgLayersToEngineLayers, validateDetaljplan } from '../../src/engine/validator';
import { buildPlanbeskrivningDraftDocxBytes } from '../../src/io/docxPlanbeskrivning';
import { syncEngineLayersToGpkgDoc, type GpkgDocument } from '../../src/io/gpkg';
import { buildSamradsvyHtml } from '../../src/io/samradsvyExport';
import { renderStep3Granska } from '../../src/ui/steps/step3Granska';
import {
  assertLegalOnlyNgpCollection,
  buildDeliveryZipBytes,
  renderStep5Leverera,
  type PlanbeskrivningUiState,
} from '../../src/ui/steps/step5Leverera';

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
  }
  if (typeof HTMLCanvasElement !== 'undefined') {
    HTMLCanvasElement.prototype.getContext = (() =>
      null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  }
});

function emptyLayers(): PlanLayersMap {
  return {
    planomrade: [],
    anvandningsomrade: [],
    egenskapsomrade: [],
    egenskapslinje: [],
    egenskapspunkt: [],
    administrativ_bestammelse: [],
    planbestammelser: [],
    illustration_yta: [],
    illustration_linje: [],
    illustration_punkt: [],
    byggratt_3d: [],
  };
}

function defaultSheetState() {
  return {
    sheetConfig: {
      pageFormat: 'A3' as const,
      orientation: 'landscape' as const,
      scale: 500,
      autoScale: true,
      profileId: 'boverket_standard',
      columns: 'auto' as const,
    },
    displayOptions: {},
    illustrationStyleId: 'arkitekt',
    volumeStyleId: 'material',
    solstudieDates: SOL_DATE_PRESETS.filter((p) => p.defaultEnabled).map((p) => p.dateIso),
    solstudieHours: [...SOL_DEFAULT_HOURS],
    solstudieOverrides: {
      defaultExistingHeightM: DEFAULT_EXISTING_BUILDING_HEIGHT_M,
      buildingHeightById: {},
      demolishedBuildingIds: [],
    },
  };
}

function makeReadyPlan(catalog: BoverketCatalog) {
  const proj = createPlanTemplateProject('bostadskvarter_gata', {
    crs: 'EPSG:3011',
    plannamn: 'Kvarteret Audit',
    kommunkod: '0180',
    kommun: 'Stockholm',
    katalog: catalog,
    genomforandetidAr: 10,
    origin: [150000, 6580000],
  });
  const planomrade = proj.layers.planomrade.map((f) => ({
    ...f,
    properties: { ...f.properties, diarienummer: 'Dnr 2026-100' },
  }));
  const layers: PlanLayersMap = {
    ...proj.layers,
    planomrade,
  };
  const metadata: PlanMetadata = {
    ...(proj.metadata as PlanMetadata),
    diarienummer: 'Dnr 2026-100',
  };
  const doc = syncEngineLayersToGpkgDoc(null, layers, 'EPSG:3011');
  return { layers, metadata, doc };
}

describe('Granska & Leverera Audit Regressions', () => {
  it('guards keyFigures, validator, repairPlanTopology, and samradsvyExport against empty plans and NaN geometry', () => {
    const empty = emptyLayers();
    const kfEmpty = computePlanKeyFigures(empty);
    expect(kfEmpty.planAreaM2).toBe(0);
    expect(kfEmpty.planAreaHa).toBe(0);
    expect(kfEmpty.kvartersmarkM2).toBe(0);
    expect(kfEmpty.allmanPlatsM2).toBe(0);
    expect(kfEmpty.buildableAreaM2).toBe(0);
    expect(kfEmpty.allowedByaM2).toBe(0);
    expect(kfEmpty.estimatedBtaM2).toBe(0);
    expect(kfEmpty.estimatedVolumeM3).toBe(0);
    expect(kfEmpty.estimatedDwellingCount).toBe(0);
    expect(kfEmpty.exploateringstalBta).toBeNull();
    expect(kfEmpty.exploateringstalBya).toBeNull();
    expect(kfEmpty.greenSharePct).toBe(0);

    // Inject NaN coordinates into point & polygon
    const brokenLayers: PlanLayersMap = {
      ...empty,
      anvandningsomrade: [
        {
          fid: 1,
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [NaN, 6580000],
                [150050, 6580000],
                [150050, 6580050],
                [NaN, 6580000],
              ],
            ],
          },
          properties: {
            objekt_uuid: 'anv-nan-1',
            anvandningsform: 'Kvartersmark',
            primar_beteckning: 'B',
            kombinerad_beteckning: 'B',
          },
        },
      ],
      egenskapspunkt: [
        {
          fid: 1,
          geometry: { type: 'Point', coordinates: [NaN, NaN] },
          properties: {
            objekt_uuid: 'pt-nan-1',
            symbol_typ: 'hojd_rh2000',
            varde_numeriskt: 20,
          },
        },
      ],
    };

    const kfBroken = computePlanKeyFigures(brokenLayers);
    expect(Number.isFinite(kfBroken.planAreaM2)).toBe(true);
    expect(Number.isFinite(kfBroken.estimatedBtaM2)).toBe(true);
    expect(Number.isFinite(kfBroken.greenSharePct)).toBe(true);

    const valReport = validateDetaljplan(brokenLayers, 'EPSG:3011', 'broken.gpkg');
    expect(valReport.error_count).toBeGreaterThan(0);
    for (const iss of valReport.issues) {
      if (iss.x !== null) expect(Number.isFinite(iss.x)).toBe(true);
      if (iss.y !== null) expect(Number.isFinite(iss.y)).toBe(true);
      if (iss.hint) {
        expect(iss.hint).not.toContain('syncPlanbestammelserTable');
        expect(iss.hint).not.toContain('resolveProvision');
      }
    }

    const repaired = repairPlanTopology({
      crs: 'EPSG:3011',
      metadata: null,
      layers: brokenLayers,
    });
    expect(repaired.project.layers.egenskapspunkt.length).toBeGreaterThanOrEqual(0);

    const samradHtml = buildSamradsvyHtml({
      project: { crs: 'EPSG:3011', metadata: null, layers: empty },
    });
    expect(samradHtml).toContain('<!DOCTYPE html>');
    expect(samradHtml).not.toContain(':NaN');
  });

  it('Step 3 Granska handles empty plan without NaN, offers Rita plan shortcut, and clears stale focusedIssue on revisit', () => {
    const railEl = document.createElement('div');
    const stageEl = document.createElement('div');
    const panelEl = document.createElement('div');
    document.body.replaceChildren(railEl, stageEl, panelEl);

    const onOpenInEditor = vi.fn();
    const cleanupEmpty = renderStep3Granska(
      railEl,
      stageEl,
      panelEl,
      {
        planLayers: emptyLayers(),
        grundkartaLayers: [],
        planFileName: 'tom.gpkg',
        crs: 'EPSG:3011',
        viewCenter: { e: 150000, n: 6580000 },
        viewOrigin: { e: 150000, n: 6580000 },
        scaleDenominator: 1000,
        focusedIssue: {
          severity: 'ERROR',
          code: 'TOPOLOGY_GAP',
          message: 'Gammalt fixat fel som inte längre finns.',
          layer: 'anvandningsomrade',
          objekt_uuid: 'deleted-uuid',
          x: 150010,
          y: 6580010,
          hint: null,
        },
      },
      {
        onFocusIssue: vi.fn(),
        onOpenInEditor,
        onGoToBlad: vi.fn(),
        onRevalidate: vi.fn(),
      },
    );

    expect(stageEl.textContent).not.toContain('NaN');
    const emptyNote = stageEl.querySelector('[data-testid="kf-empty-plan-note"]');
    expect(emptyNote).not.toBeNull();
    const autoBtn = stageEl.querySelector<HTMLButtonElement>('[data-testid="granska-auto-repair-btn"]');
    expect(autoBtn?.disabled).toBe(true);

    // Stale focusedIssue must not stay selected when absent from current report;
    // localFocused falls back to report.issues[0] (META_MISSING_PLANOMRADE), not stale TOPOLOGY_GAP
    const selectedItems = stageEl.querySelectorAll('[data-testid="validation-issue-item"].is-selected');
    expect(selectedItems.length).toBe(1);
    expect(selectedItems[0].getAttribute('data-code')).toBe('META_MISSING_PLANOMRADE');
    expect(selectedItems[0].textContent).toContain(
      'Planen saknar planområde. Rita plangränsen i Rita plan.',
    );

    // Technical code is tucked inside a collapsed <details> ("Tekniska detaljer")
    const techDetails = selectedItems[0].querySelector<HTMLDetailsElement>(
      'details[data-testid="issue-tech-details"]',
    );
    expect(techDetails).not.toBeNull();
    expect(techDetails!.open).toBe(false);
    expect(techDetails!.querySelector('summary')?.textContent).toBe('Tekniska detaljer');
    expect(techDetails!.textContent).toContain('META_MISSING_PLANOMRADE');

    // Only one "Gå till Blad" and one "Kör om kontroll" inside Granska
    expect(stageEl.querySelectorAll('[data-testid="granska-revalidate-btn"]').length).toBe(1);
    expect(stageEl.querySelectorAll('[data-testid="granska-go-to-blad-btn"]').length).toBe(1);

    // e-tal card has plain-Swedish explanation and tooltip
    const etalCard = stageEl.querySelector<HTMLElement>('[data-testid="kf-etal-card"]');
    expect(etalCard).not.toBeNull();
    expect(etalCard!.textContent).toContain('Bruttoarea (BTA)');
    expect(etalCard!.getAttribute('data-tooltip-desc')).toContain('byggnadsarea');

    // META_MISSING_PLANOMRADE gets direct Rita plan shortcut
    const ritaShortcut = stageEl.querySelector<HTMLButtonElement>(
      '[data-testid="granska-missing-plan-rita-btn"]',
    );
    expect(ritaShortcut).not.toBeNull();
    ritaShortcut!.click();
    expect(onOpenInEditor).toHaveBeenCalledTimes(1);

    cleanupEmpty();
  });

  it('Step 5 Leverera recomputes cross-validation automatically on revisit after plan/metadata edits without re-uploading .docx', () => {
    const catalog = BoverketCatalog.load();
    const { layers, metadata, doc } = makeReadyPlan(catalog);
    const draftSections = generatePlanbeskrivningDraftSections(layers, metadata, catalog);
    const draftBytes = buildPlanbeskrivningDraftDocxBytes(draftSections, metadata);
    const initialReadiness = validateNgpReadiness(layers, metadata, draftSections, catalog);
    expect(initialReadiness.status).toBe('NGP_READY');

    const stalePbState: PlanbeskrivningUiState = {
      sections: draftSections,
      sourceDocxBytes: draftBytes,
      sourceFileName: 'utkast.docx',
      readinessReport: initialReadiness,
      docMeta: { diarienummer: 'Dnr 2026-100', plannamn: 'Kvarteret Audit' },
    };

    // Simulate user going back to Teckenförklaring & Rita plan:
    // 1) changing diarienummer to a new value, AND 2) adding a new provision (PARK) not yet motivated in .docx
    const parkEntry = catalog.getByCode('DP_AP_Park')!;
    const updatedLayers: PlanLayersMap = {
      ...layers,
      planomrade: layers.planomrade.map((f) => ({
        ...f,
        properties: { ...f.properties, diarienummer: 'Dnr 2026-999' },
      })),
      anvandningsomrade: [
        ...layers.anvandningsomrade,
        {
          fid: 99,
          geometry: {
            type: 'MultiPolygon',
            coordinates: [
              [
                [
                  [150080, 6580000],
                  [150095, 6580000],
                  [150095, 6580015],
                  [150080, 6580015],
                  [150080, 6580000],
                ],
              ],
            ],
          },
          properties: {
            objekt_uuid: 'park-added-uuid',
            anvandningsform: parkEntry.anvandningsform,
            primar_beteckning: parkEntry.beteckning,
            kombinerad_beteckning: parkEntry.beteckning,
            katalog_uuid: parkEntry.uuid,
            bestammelsekod: parkEntry.bestammelsekod,
            formulering: parkEntry.bestammelseformulering,
            farg_namn: parkEntry.farg,
            sekundar_anvandning: null,
            sekundar_katalog_uuid: null,
            vertikal_avgransning_min: null,
            vertikal_avgransning_max: null,
          },
        },
      ],
    };
    applySyncedPlanbestammelser(updatedLayers, catalog);
    const updatedDoc: GpkgDocument = syncEngineLayersToGpkgDoc(doc, updatedLayers, 'EPSG:3011');

    const railEl = document.createElement('div');
    const stageEl = document.createElement('div');
    const panelEl = document.createElement('div');
    document.body.replaceChildren(railEl, stageEl, panelEl);

    const onGoToGranska = vi.fn();
    const onGoToTeckenforklaring = vi.fn();
    const onGoToRita = vi.fn();
    const onPlanbeskrivningChanged = vi.fn();

    const cleanup = renderStep5Leverera(
      railEl,
      stageEl,
      panelEl,
      {
        planDoc: updatedDoc,
        planFileName: 'audit.gpkg',
        crs: 'EPSG:3011',
        grundkartaDoc: null,
        grundkartaFileName: null,
        grundkartaLayers: [],
        ...defaultSheetState(),
        planbeskrivningState: stalePbState,
        feedback: null,
      },
      {
        onGoToGranska,
        onGoToTeckenforklaring,
        onGoToRita,
        onFeedback: vi.fn(),
        onPlanbeskrivningChanged,
      },
    );

    // Cross-validation status must immediately flip from Klar för leverans to Ej klar för leverans
    const statusBadge = stageEl.querySelector('[data-testid="pb-readiness-status"]');
    expect(statusBadge?.textContent).toBe('Ej klar för leverans');

    // Plain-Swedish UI labels without developer jargon and only one .gpkg button
    const readinessCardEl = stageEl.querySelector('[data-testid="step5-readiness-card"]');
    expect(readinessCardEl?.textContent).toContain('Planlager');
    expect(readinessCardEl?.textContent).toContain('Grundkartelager');
    expect(readinessCardEl?.textContent).not.toContain('11 kanoniska');
    expect(readinessCardEl?.textContent).not.toContain('gk_*');
    expect(readinessCardEl?.textContent).not.toContain('0 fel');
    expect(stageEl.textContent).not.toContain('exkluderar strikt');
    expect(stageEl.querySelectorAll('[data-testid="export-plan-gpkg-btn"]').length).toBe(1);
    expect(stageEl.querySelector('[data-testid="export-grundkarta-gpkg-btn"]')).toBeNull();

    const pbCard = stageEl.querySelector('[data-testid="pb-readiness-card"]');
    expect(pbCard?.textContent).toContain('Bestämmelser utan motiv');
    expect(pbCard?.textContent).toContain('PARK');
    expect(pbCard?.textContent).toContain('Metadataavvikelser');
    expect(onPlanbeskrivningChanged).toHaveBeenCalledTimes(1);
    const updatedStateArg = onPlanbeskrivningChanged.mock.calls[0][0] as PlanbeskrivningUiState;
    expect(updatedStateArg.readinessReport?.status).toBe('INCOMPLETE');

    // Clickable shortcuts must navigate directly to Granska, Teckenförklaring, and Rita plan
    stageEl.querySelector<HTMLButtonElement>('[data-testid="pb-shortcut-rita"]')?.click();
    stageEl.querySelector<HTMLButtonElement>('[data-testid="pb-shortcut-teckenforklaring-meta"]')?.click();
    stageEl.querySelector<HTMLButtonElement>('[data-testid="pb-shortcut-granska-meta"]')?.click();
    expect(onGoToRita).toHaveBeenCalledTimes(1);
    expect(onGoToTeckenforklaring).toHaveBeenCalledTimes(1);
    expect(onGoToGranska).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it('Step 5 Leverera export buttons show Swedish errors on empty plan and guarantee zero illustration_*/byggratt_3d leakage in NGP', async () => {
    const emptyDoc = syncEngineLayersToGpkgDoc(null, emptyLayers(), 'EPSG:3011');
    const railEl = document.createElement('div');
    const stageEl = document.createElement('div');
    const panelEl = document.createElement('div');
    document.body.replaceChildren(railEl, stageEl, panelEl);

    const feedbackCalls: Array<{ kind: 'ok' | 'err'; message: string } | null> = [];
    const cleanup = renderStep5Leverera(
      railEl,
      stageEl,
      panelEl,
      {
        planDoc: emptyDoc,
        planFileName: 'tom.gpkg',
        crs: 'EPSG:3011',
        grundkartaDoc: null,
        grundkartaFileName: null,
        grundkartaLayers: [],
        ...defaultSheetState(),
        feedback: null,
      },
      {
        onGoToGranska: vi.fn(),
        onFeedback: (fb) => feedbackCalls.push(fb),
      },
    );

    // Delivery ZIP button must be disabled with inline plain-Swedish explanation on empty plan
    const zipBtn = stageEl.querySelector<HTMLButtonElement>('[data-testid="export-delivery-zip-btn"]');
    expect(zipBtn).not.toBeNull();
    expect(zipBtn!.disabled).toBe(true);
    const zipReason = stageEl.querySelector('[data-testid="delivery-zip-disabled-reason"]');
    expect(zipReason?.textContent).toContain('Leveranspaketet kan inte skapas');

    const exportBtnIds = [
      'export-ngp-btn',
      'export-dxf-btn',
      'export-samradsvy-btn',
      'export-plankarta-pdf-btn',
      'export-sections-pdf-btn',
      'export-volume-obj-btn',
      'export-byggratt-3d-btn',
      'export-key-figures-csv-btn',
    ];
    for (const id of exportBtnIds) {
      const btn = stageEl.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
      expect(btn, `Button ${id} should exist`).not.toBeNull();
      btn!.click();
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(feedbackCalls.length).toBe(exportBtnIds.length);
    for (const fb of feedbackCalls) {
      expect(fb?.kind).toBe('err');
      expect(fb?.message).toContain('Exportfel:');
    }
    cleanup();

    // Verify assertLegalOnlyNgpCollection rejects leaked non-legal features
    expect(() =>
      assertLegalOnlyNgpCollection({
        features: [{ id: 'illustration_yta-1', properties: { objekt_typ: 'IllustrationYta' } }],
      }),
    ).toThrow(/Otillåtet/);
    expect(() =>
      assertLegalOnlyNgpCollection({
        features: [{ id: 'vol-1', properties: { objekt_typ: 'byggratt_3d' } }],
      }),
    ).toThrow(/Otillåtet/);

    // Verify buildDeliveryZipBytes strictly excludes injected illustration_* and byggratt_3d from detaljplan_ngp_v4.geojson
    const catalog = BoverketCatalog.load();
    const { layers } = makeReadyPlan(catalog);
    const noisyLayers: PlanLayersMap = {
      ...layers,
      illustration_yta: [
        {
          fid: 1,
          geometry: layers.anvandningsomrade[0].geometry,
          properties: { objekt_uuid: 'ill-yta-noise', typ: 'trad', label: 'Parkträd', beskrivning: null },
        },
      ],
      illustration_linje: [
        {
          fid: 1,
          geometry: { type: 'MultiLineString', coordinates: [[[150000, 6580000], [150040, 6580040]]] },
          properties: { objekt_uuid: 'ill-linje-noise', typ: 'gang', label: 'Stråk', beskrivning: null },
        },
      ],
      illustration_punkt: [
        {
          fid: 1,
          geometry: { type: 'Point', coordinates: [150010, 6580010] },
          properties: { objekt_uuid: 'ill-pt-noise', typ: 'trad', label: 'Träd', radius_m: 3 },
        },
      ],
      byggratt_3d: [
        {
          fid: 1,
          geometry: layers.anvandningsomrade[0].geometry,
          properties: { objekt_uuid: 'byggratt-noise', part_type: 'facade', extrusion_m: 12 },
        },
      ],
    };
    const noisyDoc = syncEngineLayersToGpkgDoc(null, noisyLayers, 'EPSG:3011');
    const ngpDirect = exportDetaljplanNgpV4(gpkgLayersToEngineLayers(noisyDoc.layers), null, {
      sourceCrs: 'EPSG:3011',
    });
    expect(() => assertLegalOnlyNgpCollection(ngpDirect)).not.toThrow();

    const { zipBytes, ngpGeoJson } = await buildDeliveryZipBytes({
      planDoc: noisyDoc,
      planFileName: 'noisy.gpkg',
      grundkartaDoc: null,
      grundkartaFileName: null,
      grundkartaLayers: [],
      ...defaultSheetState(),
      feedback: null,
    });
    const zipEntries = unzipSync(zipBytes);
    const ngpInZip = new TextDecoder().decode(zipEntries['detaljplan_ngp_v4.geojson']);
    expect(ngpInZip).toBe(ngpGeoJson);
    expect(ngpInZip.toLowerCase()).not.toContain('illustration_');
    expect(ngpInZip.toLowerCase()).not.toContain('byggratt_3d');
    expect(ngpInZip.toLowerCase()).not.toContain('ill-yta-noise');
    expect(ngpInZip.toLowerCase()).not.toContain('byggratt-noise');
  });

  it('Step 5 Leverera disables delivery ZIP with inline reason for missing plan or blocking validation errors, and enables it when ready', () => {
    const railEl = document.createElement('div');
    const stageEl = document.createElement('div');
    const panelEl = document.createElement('div');
    document.body.replaceChildren(railEl, stageEl, panelEl);

    // 1. Missing plan (planDoc: null)
    const cleanupNull = renderStep5Leverera(
      railEl,
      stageEl,
      panelEl,
      {
        planDoc: null,
        planFileName: null,
        crs: 'EPSG:3011',
        grundkartaDoc: null,
        grundkartaFileName: null,
        grundkartaLayers: [],
        ...defaultSheetState(),
        feedback: null,
      },
      { onGoToGranska: vi.fn(), onFeedback: vi.fn() },
    );
    const nullZipBtn = stageEl.querySelector<HTMLButtonElement>('[data-testid="export-delivery-zip-btn"]');
    expect(nullZipBtn?.disabled).toBe(true);
    expect(
      stageEl.querySelector('[data-testid="delivery-zip-disabled-reason"]')?.textContent,
    ).toContain('Leveranspaketet kan inte skapas');
    cleanupNull();

    // 2. Plan with geometry but blocking validation error (missing diarienummer)
    const catalog = BoverketCatalog.load();
    const { layers } = makeReadyPlan(catalog);
    const badLayers: PlanLayersMap = {
      ...layers,
      planomrade: layers.planomrade.map((f) => ({
        ...f,
        properties: { ...f.properties, diarienummer: null },
      })),
    };
    const badDoc = syncEngineLayersToGpkgDoc(null, badLayers, 'EPSG:3011');
    const cleanupErr = renderStep5Leverera(
      railEl,
      stageEl,
      panelEl,
      {
        planDoc: badDoc,
        planFileName: 'bad.gpkg',
        crs: 'EPSG:3011',
        grundkartaDoc: null,
        grundkartaFileName: null,
        grundkartaLayers: [],
        ...defaultSheetState(),
        feedback: null,
      },
      { onGoToGranska: vi.fn(), onFeedback: vi.fn() },
    );
    const errZipBtn = stageEl.querySelector<HTMLButtonElement>('[data-testid="export-delivery-zip-btn"]');
    expect(errZipBtn?.disabled).toBe(true);
    expect(
      stageEl.querySelector('[data-testid="delivery-zip-disabled-reason"]')?.textContent,
    ).toContain('granskningsfel');
    cleanupErr();

    // 3. Valid ready plan -> ZIP enabled, no disabled reason, plain-Swedish readiness card
    const { doc: readyDoc } = makeReadyPlan(catalog);
    const cleanupOk = renderStep5Leverera(
      railEl,
      stageEl,
      panelEl,
      {
        planDoc: readyDoc,
        planFileName: 'ready.gpkg',
        crs: 'EPSG:3011',
        grundkartaDoc: null,
        grundkartaFileName: null,
        grundkartaLayers: [],
        ...defaultSheetState(),
        feedback: null,
      },
      { onGoToGranska: vi.fn(), onFeedback: vi.fn() },
    );
    const okZipBtn = stageEl.querySelector<HTMLButtonElement>('[data-testid="export-delivery-zip-btn"]');
    expect(okZipBtn?.disabled).toBe(false);
    expect(stageEl.querySelector('[data-testid="delivery-zip-disabled-reason"]')).toBeNull();
    expect(stageEl.querySelector('[data-testid="step5-readiness-badge"]')?.textContent).toBe(
      'Redo för leverans',
    );
    expect(stageEl.querySelector('[data-testid="step5-readiness-card"]')?.textContent).toContain(
      'Godkänd (inga fel eller varningar)',
    );
    cleanupOk();
  });
});
