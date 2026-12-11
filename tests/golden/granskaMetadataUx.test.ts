// @vitest-environment jsdom
import { describe, expect, it, vi, beforeAll } from 'vitest';
import { BoverketCatalog } from '../../src/engine/catalog';
import { createPlanTemplateProject } from '../../src/engine/templates';
import type { PlanMetadata } from '../../src/engine/types';
import { validateDetaljplan, type ValidationIssue } from '../../src/engine/validator';
import {
  detectMetadataQuickFixField,
  isMetadataIssue,
  overlayForIssue,
  renderStep3Granska,
} from '../../src/ui/steps/step3Granska';

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
  }
  if (typeof HTMLCanvasElement !== 'undefined') {
    HTMLCanvasElement.prototype.getContext = (() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  }
});

function createProjectWithMissingDiarienummer() {
  const catalog = BoverketCatalog.load();
  const project = createPlanTemplateProject('bostadskvarter_gata', {
    crs: 'EPSG:3011',
    plannamn: 'Kvarteret Eken',
    kommunkod: '0180',
    kommun: 'Stockholm',
    katalog: catalog,
    genomforandetidAr: 10,
  });
  const planFeats = project.layers.planomrade.map((feat) => ({
    ...feat,
    properties: {
      ...feat.properties,
      diarienummer: null,
    },
  }));
  const layers = {
    ...project.layers,
    planomrade: planFeats,
  };
  const metadata: PlanMetadata = {
    ...(project.metadata as PlanMetadata),
    diarienummer: null,
  };
  return { layers, metadata, catalog };
}

describe('Granska metadata UX (META_*)', () => {
  it('identifies all META_* codes and extracts quick-fix fields', () => {
    const base: ValidationIssue = {
      severity: 'ERROR',
      code: 'META_REQUIRED_FIELD',
      message: "Obligatoriskt metadatafält 'diarienummer' saknas i planområde.",
      layer: 'planomrade',
      objekt_uuid: 'abc',
      x: 100,
      y: 200,
      hint: null,
    };

    expect(isMetadataIssue(base)).toBe(true);
    expect(isMetadataIssue({ ...base, code: 'META_CRS_INVALID' })).toBe(true);
    expect(isMetadataIssue({ ...base, code: 'META_PLAN_UUID_MISSING' })).toBe(true);
    expect(isMetadataIssue({ ...base, code: 'META_GENOMFORANDETID_RANGE' })).toBe(true);
    expect(isMetadataIssue({ ...base, code: 'GEOM_INVALID' })).toBe(false);
    expect(isMetadataIssue({ ...base, code: 'HIERARCHY_OUTSIDE_PLANOMRADE' })).toBe(false);

    expect(detectMetadataQuickFixField(base)).toBe('diarienummer');
    expect(
      detectMetadataQuickFixField({
        ...base,
        message: "Obligatoriskt fält 'kommunkod' saknas eller har ogiltigt format (null); 4 siffror krävs.",
      }),
    ).toBe('kommunkod');
    expect(
      detectMetadataQuickFixField({
        ...base,
        message: "Obligatoriskt metadatafält 'kommunnamn' saknas i planområde.",
      }),
    ).toBe('kommunnamn');
    expect(
      detectMetadataQuickFixField({
        ...base,
        message: "Obligatoriskt metadatafält 'plannamn' saknas i planområde.",
      }),
    ).toBe('plannamn');
    expect(
      detectMetadataQuickFixField({
        ...base,
        message: "Obligatoriskt metadatafält 'huvudmannaskap' saknas i planområde.",
      }),
    ).toBe('huvudmannaskap');
    expect(
      detectMetadataQuickFixField({
        ...base,
        code: 'META_GENOMFORANDETID',
        message: 'Genomförandetid (3) måste vara mellan 5 och 15 år (PBL 4 kap. 21 §).',
      }),
    ).toBe('genomforandetid_ar');
    expect(
      detectMetadataQuickFixField({
        ...base,
        code: 'META_GENOMFORANDETID_RANGE',
        message: 'Genomförandetid utanför 5–15 år.',
      }),
    ).toBe('genomforandetid_ar');
  });

  it('produces no map highlightPoint or polygon overlay for META_REQUIRED_FIELD even when issue has centroid x/y', () => {
    const { layers, catalog } = createProjectWithMissingDiarienummer();
    const report = validateDetaljplan(layers, 'EPSG:3011', 'test.gpkg', catalog);
    const metaIssue = report.issues.find((i) => i.code === 'META_REQUIRED_FIELD');
    expect(metaIssue).toBeDefined();
    expect(metaIssue!.x).not.toBeNull();
    expect(metaIssue!.y).not.toBeNull();

    const overlay = overlayForIssue(layers, metaIssue!);
    expect(overlay).toBeDefined();
    expect(overlay!.highlightPoint).toBeNull();
    expect(overlay!.selectedPolygonRings).toEqual([]);
    expect(overlay!.selectedLines).toEqual([]);
    expect(overlay!.selectedPoints).toEqual([]);

    // Non-metadata geometric issue still gets a map marker
    const geomIssue: ValidationIssue = {
      severity: 'ERROR',
      code: 'HIERARCHY_OUTSIDE_PLANOMRADE',
      message: 'Yta utanför planområde.',
      layer: 'anvandningsomrade',
      objekt_uuid: String(layers.anvandningsomrade[0]?.properties.objekt_uuid ?? ''),
      x: 150020,
      y: 6580020,
      hint: null,
    };
    const geomOverlay = overlayForIssue(layers, geomIssue);
    expect(geomOverlay?.highlightPoint).toEqual({
      x: 150020,
      y: 6580020,
      severity: 'error',
    });
    expect((geomOverlay?.selectedPolygonRings?.length ?? 0) > 0).toBe(true);
  });

  it('renders Planmetadata (ej ritfel) without coords or Visa/Rita plan, protects shortcuts, and inline save clears META_REQUIRED_FIELD to 0 errors', () => {
    const { layers, metadata } = createProjectWithMissingDiarienummer();
    const railEl = document.createElement('div');
    const stageEl = document.createElement('div');
    const panelEl = document.createElement('div');
    document.body.replaceChildren(railEl, stageEl, panelEl);

    const onFocusIssue = vi.fn();
    const onOpenInEditor = vi.fn();
    const onUpdateMetadata = vi.fn();
    const onGoToTeckenforklaring = vi.fn();

    const cleanup = renderStep3Granska(
      railEl,
      stageEl,
      panelEl,
      {
        planLayers: layers,
        grundkartaLayers: [],
        planFileName: 'test.gpkg',
        planMetadata: metadata,
        crs: 'EPSG:3011',
        viewCenter: { e: 150000, n: 6580000 },
        viewOrigin: { e: 150000, n: 6580000 },
        scaleDenominator: 1000,
        focusedIssue: null,
      },
      {
        onFocusIssue,
        onOpenInEditor,
        onGoToBlad: vi.fn(),
        onRevalidate: vi.fn(),
        onUpdateMetadata,
        onGoToTeckenforklaring,
      },
    );

    const traffic = stageEl.querySelector('[data-testid="validation-traffic-light"]');
    expect(traffic?.getAttribute('data-status')).toBe('red');

    const issueCard = stageEl.querySelector(
      '[data-testid="validation-issue-item"][data-code="META_REQUIRED_FIELD"]',
    );
    expect(issueCard).not.toBeNull();
    expect(issueCard!.textContent).toContain('Planmetadata (ej ritfel)');
    expect(issueCard!.textContent).toContain('Diarienummer saknas i planuppgifterna.');
    expect(issueCard!.textContent).not.toContain('Plangräns / planområde');
    expect(issueCard!.textContent).not.toMatch(/N\s+\d+.*\/\s*E\s+\d+/);
    expect(issueCard!.textContent).not.toContain('Visa');
    expect(issueCard!.textContent).not.toContain('Rita plan');
    const techDetails = issueCard!.querySelector<HTMLDetailsElement>(
      'details[data-testid="issue-tech-details"]',
    );
    expect(techDetails).not.toBeNull();
    expect(techDetails!.open).toBe(false);
    expect(techDetails!.textContent).toContain('META_REQUIRED_FIELD');

    const teckenBtn = issueCard!.querySelector<HTMLButtonElement>(
      '[data-testid="granska-meta-teckenforklaring-btn"]',
    );
    expect(teckenBtn).not.toBeNull();
    expect(teckenBtn!.textContent).toBe('Teckenförklaring →');
    teckenBtn!.click();
    expect(onGoToTeckenforklaring).toHaveBeenCalledTimes(1);

    const input = issueCard!.querySelector<HTMLInputElement>(
      '[data-testid="granska-meta-diarienummer-input"]',
    );
    const saveBtn = issueCard!.querySelector<HTMLButtonElement>(
      '[data-testid="granska-meta-save-btn"]',
    );
    expect(input).not.toBeNull();
    expect(saveBtn).not.toBeNull();

    // Global keydown on window should NOT receive typing events from the inline field
    const windowKeySpy = vi.fn();
    window.addEventListener('keydown', windowKeySpy);
    input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', bubbles: true }));
    input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(windowKeySpy).not.toHaveBeenCalled();
    window.removeEventListener('keydown', windowKeySpy);

    // Submitting empty value should not invoke onUpdateMetadata
    saveBtn!.click();
    expect(onUpdateMetadata).not.toHaveBeenCalled();

    // Entering a valid diarienummer and saving updates metadata and clears the error to 0 fel
    input!.value = 'Dnr 2026-105';
    saveBtn!.click();

    expect(onUpdateMetadata).toHaveBeenCalledWith({ diarienummer: 'Dnr 2026-105' });
    expect(traffic?.getAttribute('data-status')).toBe('green');
    expect(
      stageEl.querySelectorAll('[data-testid="validation-issue-item"]').length,
    ).toBe(0);

    cleanup();
  });

  it('supports inline quick-fix for META_GENOMFORANDETID and validates 5-15 years range', () => {
    const { layers, metadata } = createProjectWithMissingDiarienummer();
    const fixedLayers = {
      ...layers,
      planomrade: layers.planomrade.map((f) => ({
        ...f,
        properties: {
          ...f.properties,
          diarienummer: 'Dnr 2026-001',
          genomforandetid_ar: 3,
        },
      })),
    };
    const fixedMeta: PlanMetadata = {
      ...metadata,
      diarienummer: 'Dnr 2026-001',
      genomforandetid_ar: 3,
    };

    const railEl = document.createElement('div');
    const stageEl = document.createElement('div');
    const panelEl = document.createElement('div');
    document.body.replaceChildren(railEl, stageEl, panelEl);

    const onUpdateMetadata = vi.fn();

    const cleanup = renderStep3Granska(
      railEl,
      stageEl,
      panelEl,
      {
        planLayers: fixedLayers,
        grundkartaLayers: [],
        planFileName: 'test.gpkg',
        planMetadata: fixedMeta,
        crs: 'EPSG:3011',
        viewCenter: { e: 150000, n: 6580000 },
        viewOrigin: { e: 150000, n: 6580000 },
        scaleDenominator: 1000,
        focusedIssue: null,
      },
      {
        onFocusIssue: vi.fn(),
        onOpenInEditor: vi.fn(),
        onGoToBlad: vi.fn(),
        onRevalidate: vi.fn(),
        onUpdateMetadata,
        onGoToTeckenforklaring: vi.fn(),
      },
    );

    const issueCard = stageEl.querySelector(
      '[data-testid="validation-issue-item"][data-code="META_GENOMFORANDETID"]',
    );
    expect(issueCard).not.toBeNull();
    const input = issueCard!.querySelector<HTMLInputElement>(
      '[data-testid="granska-meta-genomforandetid_ar-input"]',
    );
    const saveBtn = issueCard!.querySelector<HTMLButtonElement>(
      '[data-testid="granska-meta-save-btn"]',
    );
    expect(input).not.toBeNull();
    expect(saveBtn).not.toBeNull();

    // Out-of-range value rejected
    input!.value = '2';
    saveBtn!.click();
    expect(onUpdateMetadata).not.toHaveBeenCalled();

    // Valid value clears error cleanly
    input!.value = '10';
    saveBtn!.click();
    expect(onUpdateMetadata).toHaveBeenCalledWith({ genomforandetid_ar: 10 });
    expect(
      stageEl
        .querySelector('[data-testid="validation-traffic-light"]')
        ?.getAttribute('data-status'),
    ).toBe('green');

    cleanup();
  });
});
