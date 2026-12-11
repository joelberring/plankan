// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { BoverketCatalog } from '../../src/engine/catalog';
import { createDefaultPhysicalModelConfig } from '../../src/engine/physicalModel';
import { createPlanTemplateProject, defaultOriginForCrs } from '../../src/engine/templates';
import type {
  EngineFeature,
  PlanLayersMap,
  SectionLineDef,
  SheetDisplayOptions,
  SheetLayoutConfig,
} from '../../src/engine';
import {
  createEmptyPlanGpkg,
  syncEngineLayersToGpkgDoc,
  type GpkgDocument,
  type GpkgLayer,
} from '../../src/io/gpkg';
import {
  renderStep4Blad,
  type Step4Callbacks,
  type Step4State,
  type Step4TabId,
} from '../../src/ui/steps/step4Blad';

const ALL_TABS: readonly Step4TabId[] = [
  'plankarta',
  'illustrationsplan',
  'volymstudie',
  'solstudie',
  'sektioner',
  'fysisk_modell',
];

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
  }
  if (typeof globalThis.requestAnimationFrame === 'undefined') {
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
      setTimeout(() => cb(Date.now()), 0) as unknown as number);
    globalThis.cancelAnimationFrame = ((id: number) => clearTimeout(id)) as typeof cancelAnimationFrame;
  }
  if (typeof HTMLCanvasElement !== 'undefined') {
    const fakeCtx = {
      save() {},
      restore() {},
      setTransform() {},
      scale() {},
      translate() {},
      rotate() {},
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      rect() {},
      arc() {},
      clip() {},
      fill() {},
      stroke() {},
      fillRect() {},
      strokeRect() {},
      clearRect() {},
      fillText() {},
      strokeText() {},
      measureText: (t: string) => ({ width: t.length * 6 }),
      setLineDash() {},
      drawImage() {},
      createLinearGradient: () => ({ addColorStop() {} }),
      createPattern: () => null,
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      font: '10px sans-serif',
      textAlign: 'left',
      textBaseline: 'alphabetic',
    };
    HTMLCanvasElement.prototype.getContext = (() =>
      fakeCtx) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toDataURL = (() => 'data:image/png;base64,iVBORw0KGgo=') as typeof HTMLCanvasElement.prototype.toDataURL;
  }
});

function createContainers() {
  const workspace = document.createElement('div');
  workspace.className = 'pv-workspace';
  const railEl = document.createElement('aside');
  const stageEl = document.createElement('main');
  const panelEl = document.createElement('aside');
  workspace.append(railEl, stageEl, panelEl);
  document.body.replaceChildren(workspace);
  return { workspace, railEl, stageEl, panelEl };
}

function defaultSheetConfig(): SheetLayoutConfig {
  return {
    pageFormat: 'A1',
    orientation: 'landscape',
    scale: 1000,
    autoScale: true,
    profileId: 'boverket_standard',
    columns: 'auto',
    show_section_lines: false,
    show_3d_inset: false,
  };
}

function defaultDisplayOptions(): SheetDisplayOptions {
  return {};
}

function makeCallbacks(overrides: Partial<Step4Callbacks> = {}): Step4Callbacks {
  return {
    onSheetConfigChanged: vi.fn(),
    onMetadataChanged: vi.fn(),
    onDisplayOptionsChanged: vi.fn(),
    onFeedback: vi.fn(),
    onTabChanged: vi.fn(),
    onIllustrationStyleChanged: vi.fn(),
    onIllustrationStudioChanged: vi.fn(),
    onVolumeStyleChanged: vi.fn(),
    onVolumeCameraChanged: vi.fn(),
    onSolstudieDatesChanged: vi.fn(),
    onSolstudieHoursChanged: vi.fn(),
    onSolstudieOverridesChanged: vi.fn(),
    onSolstudieModeChanged: vi.fn(),
    onSolstudieSunHoursDateChanged: vi.fn(),
    onSectionLinesChanged: vi.fn(),
    onPhysicalModelConfigChanged: vi.fn(),
    onNavigateStep: vi.fn(),
    ...overrides,
  };
}

function makeBaseState(overrides: Partial<Step4State> = {}): Step4State {
  return {
    planDoc: null,
    planFileName: null,
    grundkartaDoc: null,
    grundkartaLayers: [],
    sheetConfig: defaultSheetConfig(),
    displayOptions: defaultDisplayOptions(),
    feedback: null,
    physicalModelConfig: createDefaultPhysicalModelConfig(),
    ...overrides,
  };
}

const [DEFAULT_STOCKHOLM_E, DEFAULT_STOCKHOLM_N] = defaultOriginForCrs('EPSG:3011', '0180');

function makeFakeGrundkartaDoc(
  buildingIds: readonly string[],
  centerE = DEFAULT_STOCKHOLM_E,
  centerN = DEFAULT_STOCKHOLM_N,
): GpkgDocument {
  const base = createEmptyPlanGpkg('EPSG:3011');
  const features = buildingIds.map((id, i) => {
    const cx = centerE + 65 + i * 24;
    const cy = centerN + 10;
    return {
      fid: i + 1,
      geometry: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [cx - 6, cy - 6],
            [cx + 6, cy - 6],
            [cx + 6, cy + 6],
            [cx - 6, cy + 6],
            [cx - 6, cy - 6],
          ],
        ],
      },
      properties: {
        objekt_uuid: id,
        etikett: `Hus ${id}`,
        hojd_m: 11,
      },
    };
  });
  const layer: GpkgLayer = {
    tableName: 'gk_befintliga_byggnader',
    dataType: 'features',
    identifier: 'gk_befintliga_byggnader',
    description: '',
    srsId: 3011,
    geometryColumn: 'geom',
    geometryTypeName: 'POLYGON',
    hasZ: false,
    hasM: false,
    minX: centerE,
    minY: centerN,
    maxX: centerE + 300,
    maxY: centerN + 100,
    pkColumn: 'fid',
    columns: [
      { name: 'objekt_uuid', sqlType: 'TEXT', notNull: false, defaultValue: null, primaryKey: false },
      { name: 'etikett', sqlType: 'TEXT', notNull: false, defaultValue: null, primaryKey: false },
      { name: 'hojd_m', sqlType: 'REAL', notNull: false, defaultValue: null, primaryKey: false },
    ],
    features: features as unknown as GpkgLayer['features'],
  };
  return {
    ...base,
    layers: { ...base.layers, gk_befintliga_byggnader: layer },
    layerOrder: [...base.layerOrder, 'gk_befintliga_byggnader'],
  };
}

function flushRaf(): Promise<void> {
  return new Promise((resolveFn) => {
    setTimeout(resolveFn, 25);
  });
}

describe('Blad Studio Audit (Step 5: all 6 tabs)', () => {
  it('opens ALL 6 tabs on null plan without crashing and shows Swedish guidance with Underlag/Rita plan buttons', async () => {
    const { railEl, stageEl, panelEl } = createContainers();
    const onNavigateStep = vi.fn();
    const cleanup = renderStep4Blad(
      railEl,
      stageEl,
      panelEl,
      makeBaseState({ planDoc: null, grundkartaDoc: null, activeTab: 'plankarta' }),
      makeCallbacks({ onNavigateStep }),
    );

    for (const tab of ALL_TABS) {
      if (tab !== 'plankarta') {
        const tabBtn = stageEl.querySelector<HTMLButtonElement>(`[data-testid="step4-tab-${tab}"]`);
        expect(tabBtn).toBeTruthy();
        tabBtn!.click();
      }
      await flushRaf();

      const guidance = stageEl.querySelector('[data-testid="step4-empty-guidance"]');
      expect(guidance, `Guidance banner missing on null plan tab=${tab}`).toBeTruthy();
      expect(guidance!.textContent).toContain('Underlag');

      const underlagBtn = guidance!.querySelector<HTMLButtonElement>('[data-testid="step4-goto-underlag-btn"]');
      const ritaBtn = guidance!.querySelector<HTMLButtonElement>('[data-testid="step4-goto-rita-btn"]');
      expect(underlagBtn).toBeTruthy();
      expect(ritaBtn).toBeTruthy();
      underlagBtn!.click();
      ritaBtn!.click();
    }

    expect(onNavigateStep).toHaveBeenCalledWith(1);
    expect(onNavigateStep).toHaveBeenCalledWith(3);
    cleanup();
  });

  it('opens ALL 6 tabs on a completely empty plan (no grundkarta, no blocks) without crashing', async () => {
    const { railEl, stageEl, panelEl } = createContainers();
    const emptyPlan = createEmptyPlanGpkg('EPSG:3011');
    const cleanup = renderStep4Blad(
      railEl,
      stageEl,
      panelEl,
      makeBaseState({
        planDoc: emptyPlan,
        planFileName: 'ny_tom_plan.gpkg',
        grundkartaDoc: null,
        activeTab: 'plankarta',
      }),
      makeCallbacks(),
    );

    for (const tab of ALL_TABS) {
      if (tab !== 'plankarta') {
        stageEl.querySelector<HTMLButtonElement>(`[data-testid="step4-tab-${tab}"]`)!.click();
      }
      await flushRaf();
      const guidance = stageEl.querySelector('[data-testid="step4-empty-guidance"]');
      expect(guidance, `Empty plan guidance missing on tab=${tab}`).toBeTruthy();
      expect(guidance!.textContent).toContain('Rita plan');

      if (tab === 'volymstudie') {
        expect(panelEl.querySelector('[data-testid="volume-empty-hint"]')).toBeTruthy();
      }
      if (tab === 'fysisk_modell') {
        // Also switch through physical model sub-views (3d -> slices -> paving) on empty plan
        stageEl.querySelector<HTMLButtonElement>('[data-testid="pm-subview-slices"]')?.click();
        await flushRaf();
        expect(stageEl.querySelector('[data-testid="pm-slices-canvas"]')).toBeTruthy();
        stageEl.querySelector<HTMLButtonElement>('[data-testid="pm-subview-paving"]')?.click();
        await flushRaf();
        expect(stageEl.querySelector('[data-testid="pm-paving-canvas"]')).toBeTruthy();
      }
    }

    cleanup();
  });

  it('shows Rita plan guidance on minimal plan with planomrade only (no kvarter/anvandningsomrade)', async () => {
    const { railEl, stageEl, panelEl } = createContainers();
    const emptyDoc = createEmptyPlanGpkg('EPSG:3011');
    const planomradeFeat: EngineFeature = {
      fid: 1,
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [
            [
              [142350, 6582350],
              [142450, 6582350],
              [142450, 6582450],
              [142350, 6582450],
              [142350, 6582350],
            ],
          ],
        ],
      },
      properties: { plan_uuid: 'p-min', plannamn: 'Minimal Plan' },
    };
    const minimalLayers: PlanLayersMap = {
      planomrade: [planomradeFeat],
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
    const minDoc = syncEngineLayersToGpkgDoc(emptyDoc, minimalLayers, 'EPSG:3011');

    const cleanup = renderStep4Blad(
      railEl,
      stageEl,
      panelEl,
      makeBaseState({ planDoc: minDoc, activeTab: 'volymstudie' }),
      makeCallbacks(),
    );

    for (const tab of ['volymstudie', 'solstudie', 'sektioner', 'fysisk_modell'] as const) {
      stageEl.querySelector<HTMLButtonElement>(`[data-testid="step4-tab-${tab}"]`)!.click();
      await flushRaf();
      const guidance = stageEl.querySelector('[data-testid="step4-empty-guidance"]');
      expect(guidance, `Minimal plan guidance missing on tab=${tab}`).toBeTruthy();
      expect(guidance!.textContent).toContain('Rita plan');
    }

    cleanup();
  });

  it('does NOT leak stale module-level Solstudie mode/date across plan changes or omitted state', async () => {
    const { railEl, stageEl, panelEl } = createContainers();
    const proj = createPlanTemplateProject('bostadskvarter_gata', {
      crs: 'EPSG:3011',
      plannamn: 'Plan Ett',
      kommunkod: '0180',
      kommun: 'Stockholm',
      katalog: BoverketCatalog.load(),
      genomforandetidAr: 10,
    });
    const doc1 = syncEngineLayersToGpkgDoc(createEmptyPlanGpkg('EPSG:3011'), proj.layers, 'EPSG:3011');

    // First visit: switch to sunhours mode and change date
    const cleanup1 = renderStep4Blad(
      railEl,
      stageEl,
      panelEl,
      makeBaseState({ planDoc: doc1, activeTab: 'solstudie' }),
      makeCallbacks(),
    );
    await flushRaf();
    stageEl.querySelector<HTMLButtonElement>('[data-testid="sol-mode-sunhours"]')!.click();
    const dateSel = panelEl.querySelector<HTMLSelectElement>('[data-testid="sol-sunhours-date"]')!;
    dateSel.value = '2027-03-20';
    dateSel.dispatchEvent(new Event('change'));
    cleanup1();

    // Second visit with same or new plan when caller passes undefined solstudieMode:
    // must start cleanly in default 'matrix' mode & '2027-06-21', NOT stale module-level state!
    const cleanup2 = renderStep4Blad(
      railEl,
      stageEl,
      panelEl,
      makeBaseState({ planDoc: doc1, activeTab: 'solstudie' }),
      makeCallbacks(),
    );
    await flushRaf();
    const matrixBtn = stageEl.querySelector<HTMLButtonElement>('[data-testid="sol-mode-matrix"]')!;
    const sunHoursSel2 = panelEl.querySelector<HTMLSelectElement>('[data-testid="sol-sunhours-date"]')!;
    expect(matrixBtn.getAttribute('aria-selected')).toBe('true');
    expect(sunHoursSel2.value).toBe('2027-06-21');
    cleanup2();
  });

  it('invalidates stale Sektioner section line when plan coordinates jump to another CRS/origin', async () => {
    const { railEl, stageEl, panelEl } = createContainers();
    const proj3006 = createPlanTemplateProject('bostadskvarter_gata', {
      crs: 'EPSG:3006',
      plannamn: 'SWEREF 99 TM Plan',
      kommunkod: '0180',
      kommun: 'Stockholm',
      katalog: BoverketCatalog.load(),
      genomforandetidAr: 10,
    });
    const doc3006 = syncEngineLayersToGpkgDoc(
      createEmptyPlanGpkg('EPSG:3006'),
      proj3006.layers,
      'EPSG:3006',
    );

    const staleEmptyLine: SectionLineDef = {
      id: 'sec_stale',
      label: "A–A'",
      a: [-40, 0],
      b: [40, 0],
      flip: false,
      mode: 'combined',
      verticalScale: 1,
      enabled: true,
    };

    const cleanup = renderStep4Blad(
      railEl,
      stageEl,
      panelEl,
      makeBaseState({
        planDoc: doc3006,
        activeTab: 'sektioner',
        sectionLines: [staleEmptyLine],
        activeSectionId: 'sec_stale',
      }),
      makeCallbacks(),
    );
    await flushRaf();

    // The stale [-40, 0]..[40, 0] line must have been replaced by a fresh line inside EPSG:3006 bounds
    const secListBtn = panelEl.querySelector<HTMLButtonElement>('[data-testid="sektion-list-item-sec_stale"]');
    expect(secListBtn).toBeNull();
    const freshItem = panelEl.querySelector<HTMLButtonElement>('[data-testid^="sektion-list-item-"]');
    expect(freshItem).toBeTruthy();
    cleanup();
  });

  it('updates Volymstudie, Solstudie, and Fysisk modell immediately when planDoc or grundkartaDoc changes', async () => {
    const { railEl, stageEl, panelEl } = createContainers();
    const catalog = BoverketCatalog.load();
    const proj = createPlanTemplateProject('bostadskvarter_gata', {
      crs: 'EPSG:3011',
      plannamn: 'Uppdaterad Plan',
      kommunkod: '0180',
      kommun: 'Stockholm',
      katalog: catalog,
      genomforandetidAr: 10,
    });
    const doc = syncEngineLayersToGpkgDoc(createEmptyPlanGpkg('EPSG:3011'), proj.layers, 'EPSG:3011');
    const gkA = makeFakeGrundkartaDoc(['A1', 'A2']);
    const gkLayerState = [
      {
        tableName: 'gk_befintliga_byggnader',
        label: 'Befintliga byggnader',
        visible: true,
        opacity: 1,
        featureCount: 2,
      },
    ];

    const cleanup1 = renderStep4Blad(
      railEl,
      stageEl,
      panelEl,
      makeBaseState({
        planDoc: doc,
        grundkartaDoc: gkA,
        grundkartaLayers: gkLayerState,
        activeTab: 'solstudie',
      }),
      makeCallbacks(),
    );
    await flushRaf();
    expect(panelEl.querySelector('[data-testid="sol-demolish-A1"]')).toBeTruthy();
    expect(panelEl.querySelector('[data-testid="sol-demolish-B1"]')).toBeNull();
    cleanup1();

    // Return to Blad with a DIFFERENT grundkartaDoc (B1, B2, B3) -> no stale A1/A2
    const gkB = makeFakeGrundkartaDoc(['B1', 'B2', 'B3']);
    const cleanup2 = renderStep4Blad(
      railEl,
      stageEl,
      panelEl,
      makeBaseState({
        planDoc: doc,
        grundkartaDoc: gkB,
        grundkartaLayers: [{ ...gkLayerState[0], featureCount: 3 }],
        activeTab: 'fysisk_modell',
      }),
      makeCallbacks(),
    );
    await flushRaf();
    expect(panelEl.querySelector('[data-testid="pm-bldg-item-B1"]')).toBeTruthy();
    expect(panelEl.querySelector('[data-testid="pm-bldg-item-A1"]')).toBeNull();
    cleanup2();
  });

  it('gives STL-läge full-width row with untruncated labels and full-width Monteringskarta button in Fysisk modell', async () => {
    const { railEl, stageEl, panelEl } = createContainers();
    const proj = createPlanTemplateProject('bostadskvarter_gata', {
      crs: 'EPSG:3011',
      plannamn: 'Layouttest',
      kommunkod: '0180',
      kommun: 'Stockholm',
      katalog: BoverketCatalog.load(),
      genomforandetidAr: 10,
    });
    const doc = syncEngineLayersToGpkgDoc(createEmptyPlanGpkg('EPSG:3011'), proj.layers, 'EPSG:3011');

    const cleanup = renderStep4Blad(
      railEl,
      stageEl,
      panelEl,
      makeBaseState({ planDoc: doc, activeTab: 'fysisk_modell' }),
      makeCallbacks(),
    );
    await flushRaf();

    const stlSel = panelEl.querySelector<HTMLSelectElement>('[data-testid="pm-stl-mode-select"]');
    expect(stlSel).toBeTruthy();
    expect(stlSel!.parentElement?.classList.contains('pv-pm-field-full')).toBe(true);
    const optTexts = Array.from(stlSel!.options).map((o) => o.textContent ?? '');
    expect(optTexts).toEqual(['Plattlagt på Z=0 (med bas)', 'På verklig terränghöjd']);
    for (const txt of optTexts) {
      expect(txt.length).toBeLessThanOrEqual(28);
    }

    const assemblyBtn = panelEl.querySelector<HTMLButtonElement>('[data-testid="pm-export-assembly-pdf-btn"]');
    expect(assemblyBtn).toBeTruthy();
    expect(assemblyBtn!.classList.contains('pv-pm-export-full')).toBe(true);

    const toolbarZipBtn = stageEl.querySelector<HTMLButtonElement>('[data-testid="pm-toolbar-zip-btn"]');
    expect(toolbarZipBtn).toBeTruthy();

    // Verify CSS rules exist for full-width STL row, toolbar wrapping, and banner clearance
    const stylesEntry = readFileSync(resolve(process.cwd(), 'src/ui/styles.css'), 'utf-8');
    const css = [
      stylesEntry,
      ...Array.from(stylesEntry.matchAll(/@import\s+['"]\.\/([^'"]+)['"]\s*;/g), (m) =>
        readFileSync(resolve(process.cwd(), 'src/ui', m[1]), 'utf-8'),
      ),
    ].join('\n');
    expect(css).toContain('.pv-pm-field-full');
    expect(css).toContain('.pv-pm-export-grid .pv-btn.pv-pm-export-full');
    expect(css).toContain('.pv-ill-toolbar .pv-map-toolbar-group');
    expect(css).toContain('.pv-blad-empty-banner');

    cleanup();
  });

  it('cleanly disposes RAFs, resize listeners, and keydown listeners across all sub-tab transitions', async () => {
    const { railEl, stageEl, panelEl } = createContainers();
    const proj = createPlanTemplateProject('bostadskvarter_gata', {
      crs: 'EPSG:3011',
      plannamn: 'Städtest',
      kommunkod: '0180',
      kommun: 'Stockholm',
      katalog: BoverketCatalog.load(),
      genomforandetidAr: 10,
    });
    const doc = syncEngineLayersToGpkgDoc(createEmptyPlanGpkg('EPSG:3011'), proj.layers, 'EPSG:3011');

    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    const cleanup = renderStep4Blad(
      railEl,
      stageEl,
      panelEl,
      makeBaseState({ planDoc: doc, activeTab: 'plankarta' }),
      makeCallbacks(),
    );

    for (const tab of ALL_TABS) {
      stageEl.querySelector<HTMLButtonElement>(`[data-testid="step4-tab-${tab}"]`)!.click();
      await flushRaf();
    }

    cleanup();

    // Triggering window resize and keydown after cleanup must not throw or trigger errors
    expect(() => {
      window.dispatchEvent(new Event('resize'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 't' }));
    }).not.toThrow();

    const addedResize = addSpy.mock.calls.filter((c) => c[0] === 'resize').length;
    const removedResize = removeSpy.mock.calls.filter((c) => c[0] === 'resize').length;
    expect(removedResize).toBe(addedResize);

    addSpy.mockRestore();
    removeSpy.mockRestore();
  });
});
