import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  autoPopulateStudioGreenery,
  build3dEnvelope,
  computeDirectionalShadowVector,
  createDefaultStudioDocument,
  extractPolygons2D,
  generateAlleyTrees,
  gpkgLayersToEngineLayers,
  hitTestStudioItem,
  listStudioAreaMaterials,
  listStudioStylePresets,
  parseStudioDocument,
  pointInPolygon2D,
  pointToPolygonDistance2D,
  resolveStudioTheme,
  serializeStudioDocument,
  STUDIO_AREA_MATERIALS,
  STUDIO_STYLE_PRESETS,
  type IllustrationStudioDocument,
  type PlanLayersMap,
  type StudioStyleId,
} from '../../src/engine';
import { loadGpkg } from '../../src/io/gpkg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DEMO_PLAN_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');

const ALL_NINE_STYLES: readonly StudioStyleId[] = [
  'tysk_wettbewerb',
  'freiflachenplan',
  'schwarzplan_accent',
  'nordisk_tusch',
  'arkitekt',
  'akvarell',
  'linje',
  'minimal',
  'kvall',
];

function makeRectPolygon(x0: number, y0: number, x1: number, y1: number) {
  return {
    type: 'Polygon' as const,
    coordinates: [
      [
        [x0, y0] as const,
        [x1, y0] as const,
        [x1, y1] as const,
        [x0, y1] as const,
        [x0, y0] as const,
      ],
    ],
  };
}

function makeEmptyPlanLayers(): PlanLayersMap {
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

describe('Illustrationsplan Studio Engine (illustrationStudio.ts)', () => {
  it('resolves all 9 style presets (4 German/Nordic + 5 classic) and 8 area materials cleanly', () => {
    const allPresets = listStudioStylePresets();
    expect(allPresets).toHaveLength(9);
    expect(listStudioStylePresets('tysk_nordisk').map((p) => p.id)).toEqual([
      'tysk_wettbewerb',
      'freiflachenplan',
      'schwarzplan_accent',
      'nordisk_tusch',
    ]);
    expect(listStudioStylePresets('klassisk').map((p) => p.id)).toEqual([
      'arkitekt',
      'akvarell',
      'linje',
      'minimal',
      'kvall',
    ]);

    for (const id of ALL_NINE_STYLES) {
      expect(STUDIO_STYLE_PRESETS[id].id).toBe(id);
      const theme = resolveStudioTheme(id);
      expect(theme.styleId).toBe(id);
      expect(theme.paper).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(theme.ink).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(theme.treeCanopyHex).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(theme.hatchIntensity).toBeGreaterThan(0);
    }

    // Distinct German/Nordic theme characteristics
    expect(resolveStudioTheme('nordisk_tusch').hatchIntensity).toBeGreaterThanOrEqual(0.95);
    expect(resolveStudioTheme('schwarzplan_accent').building.toUpperCase()).toBe('#1B2129');
    expect(resolveStudioTheme('tysk_wettbewerb').buildingOutlineWidthMm).toBeCloseTo(0.22, 2);
    expect(resolveStudioTheme('unknown-fallback').styleId).toBe('tysk_wettbewerb');

    const materials = listStudioAreaMaterials();
    expect(materials).toHaveLength(8);
    expect(STUDIO_AREA_MATERIALS.tratrall.hatch).toBe('wood_deck');
    expect(STUDIO_AREA_MATERIALS.vatten.hatch).toBe('water_ripples');
    expect(STUDIO_AREA_MATERIALS.torgsten.hatch).toBe('paving_grid');
  });

  it('roundtrips IllustrationStudioDocument via JSON and defensively handles corrupt or partial JSON', () => {
    const doc = createDefaultStudioDocument('Kv. Björken');
    expect(doc.version).toBe(1);
    expect(doc.layoutMode).toBe('frameless');
    expect(doc.studioStyleId).toBe('tysk_wettbewerb');
    expect(doc.caption.title).toContain('Kv. Björken');
    expect(doc.shadow).toEqual({
      enabled: true,
      azimuthDeg: 225,
      lengthFactor: 0.72,
      opacity: 0.24,
      colorHex: '#232B34',
      heightAware: true,
    });

    const populated: IllustrationStudioDocument = {
      ...doc,
      layoutMode: 'classic',
      studioStyleId: 'schwarzplan_accent',
      trees: [
        { id: 't1', kind: 'lovtrad_tysk', x: 100, y: 200, radiusM: 3.5, seed: 42, label: 'Ek' },
      ],
      areas: [
        {
          id: 'a1',
          material: 'torgsten',
          ring: [
            [10, 10],
            [20, 10],
            [20, 20],
            [10, 20],
          ],
          hatch: 'paving_grid',
          opacity: 0.85,
          hatchSpacingMm: 2.0,
        },
      ],
      lines: [
        {
          id: 'l1',
          kind: 'hack',
          points: [
            [0, 0],
            [15, 0],
          ],
          widthM: 1.2,
        },
      ],
      texts: [
        {
          id: 'tx1',
          x: 50,
          y: 60,
          text: 'Soltorget',
          style: 'platsnamn',
          fontSizePt: 10,
          rotationDeg: 15,
        },
      ],
      details: [{ id: 'd1', kind: 'bank', x: 12, y: 14, rotationDeg: 90, scale: 1.1 }],
    };

    const raw = serializeStudioDocument(populated);
    const parsed = parseStudioDocument(raw);
    expect(parsed).toEqual(populated);

    // Corrupt / malformed / invalid fields
    const fromBadJson = parseStudioDocument('{broken json');
    expect(fromBadJson).toEqual(createDefaultStudioDocument());

    const fromPartial = parseStudioDocument(
      JSON.stringify({
        layoutMode: 'invalid_mode',
        studioStyleId: 'not_a_style',
        shadow: { azimuthDeg: 'nan', opacity: 5.0, lengthFactor: -3 },
        trees: [
          { id: 'ok', kind: 'unknown_kind', x: 5, y: 6, radiusM: 999 },
          { id: 'bad', x: 'nope', y: 10 },
        ],
        areas: [
          { id: 'too_small', ring: [[0, 0], [1, 1]], material: 'torgsten' },
          {
            id: 'valid_area',
            material: 'vatten',
            ring: [
              [0, 0],
              [5, 0],
              [5, 5],
            ],
            opacity: -1,
          },
        ],
        texts: [{ id: 'empty_txt', x: 1, y: 2, text: '   ' }],
      }),
    );

    expect(fromPartial.layoutMode).toBe('frameless');
    expect(fromPartial.studioStyleId).toBe('tysk_wettbewerb');
    expect(fromPartial.shadow.azimuthDeg).toBe(225);
    expect(fromPartial.shadow.opacity).toBe(1);
    expect(fromPartial.shadow.lengthFactor).toBe(0);
    expect(fromPartial.trees).toHaveLength(1);
    expect(fromPartial.trees[0].kind).toBe('lovtrad_tysk');
    expect(fromPartial.trees[0].radiusM).toBe(25);
    expect(fromPartial.areas).toHaveLength(1);
    expect(fromPartial.areas[0].hatch).toBe('water_ripples');
    expect(fromPartial.areas[0].opacity).toBe(0);
    expect(fromPartial.texts).toHaveLength(0);
  });

  it('computes compass-accurate directional shadow vectors with map +Y pointing north', () => {
    // Sun in SW (225 deg) -> shadow cast toward NE (+X, +Y)
    const [dxSw, dySw] = computeDirectionalShadowVector(225, 0.5, 10);
    expect(dxSw).toBeGreaterThan(3.5);
    expect(dySw).toBeGreaterThan(3.5);
    expect(dxSw).toBeCloseTo(5 * Math.SQRT1_2, 6);
    expect(dySw).toBeCloseTo(5 * Math.SQRT1_2, 6);

    // Sun in South (180 deg) -> shadow cast straight North (0, +Y)
    const [dxS, dyS] = computeDirectionalShadowVector(180, 1.0, 12);
    expect(dxS).toBeCloseTo(0, 6);
    expect(dyS).toBeCloseTo(12, 6);

    // Sun in SE (135 deg) -> shadow cast toward NW (-X, +Y)
    const [dxSe, dySe] = computeDirectionalShadowVector(135, 1.0, 10);
    expect(dxSe).toBeLessThan(-7);
    expect(dySe).toBeGreaterThan(7);

    // Sun in West (270 deg) -> shadow cast straight East (+X, 0)
    const [dxW, dyW] = computeDirectionalShadowVector(270, 0.8, 10);
    expect(dxW).toBeCloseTo(8, 6);
    expect(dyW).toBeCloseTo(0, 6);

    // Zero height produces zero vector
    expect(computeDirectionalShadowVector(225, 0.72, 0)).toEqual([0, 0]);
  });

  it('generates deterministic organic alley trees along a segment', () => {
    const a: readonly [number, number] = [674000, 6580000];
    const b: readonly [number, number] = [674050, 6580000];
    const run1 = generateAlleyTrees(a, b, 10, 'lovtrad_tysk', 3.2, 77);
    const run2 = generateAlleyTrees(a, b, 10, 'lovtrad_tysk', 3.2, 77);
    expect(run1).toEqual(run2);
    expect(run1).toHaveLength(6);
    expect(run1[0].x).toBeCloseTo(a[0], 3);
    expect(run1[run1.length - 1].x).toBeCloseTo(b[0], 3);
    for (const tree of run1) {
      expect(tree.kind).toBe('lovtrad_tysk');
      expect(tree.radiusM).toBeGreaterThanOrEqual(2.5);
      expect(tree.radiusM).toBeLessThanOrEqual(4.1);
      expect(Math.abs(tree.y - a[1])).toBeLessThanOrEqual(0.3);
    }
  });

  it('auto-populates greenery across streets, parks, and yards while avoiding buildings and existing trees', async () => {
    const layers = makeEmptyPlanLayers();
    layers.planomrade = [
      {
        fid: 1,
        geometry: makeRectPolygon(0, 0, 120, 80),
        properties: { plannamn: 'Testplan' },
      },
    ];
    layers.anvandningsomrade = [
      {
        fid: 1,
        geometry: makeRectPolygon(0, 0, 60, 50),
        properties: {
          objekt_uuid: 'kv-1',
          anvandningsform: 'Kvartersmark',
          primar_beteckning: 'B',
        },
      },
      {
        fid: 2,
        geometry: makeRectPolygon(60, 0, 120, 50),
        properties: {
          objekt_uuid: 'park-1',
          anvandningsform: 'Allmän plats',
          primar_beteckning: 'PARK',
        },
      },
      {
        fid: 3,
        geometry: makeRectPolygon(0, 50, 120, 80),
        properties: {
          objekt_uuid: 'gata-1',
          anvandningsform: 'Allmän plats',
          primar_beteckning: 'GATA',
        },
      },
    ];
    // Prickmark covers outer courtyard strip so building sits in center [10..50, 10..40]
    layers.egenskapsomrade = [
      {
        fid: 1,
        geometry: makeRectPolygon(0, 0, 12, 50),
        properties: { symbol_typ: 'prickmark', formulering: 'Marken får inte förses med byggnad' },
      },
    ];

    const existing = [
      { id: 'ex1', kind: 'solitar' as const, x: 90, y: 25, radiusM: 4.0, seed: 1 },
    ];

    const env = build3dEnvelope(layers);
    const buildingPolys = env.features
      .filter((f) => f.properties.part_type === 'facade' || f.properties.part_type === 'korsmark_accessory')
      .flatMap((f) => extractPolygons2D(f.geometry));

    const result = autoPopulateStudioGreenery(layers, existing);
    expect(result.trees.length).toBeGreaterThan(5);
    expect(result.lines.length).toBeGreaterThanOrEqual(1);

    for (const tr of result.trees) {
      // Must avoid all building footprints with margin
      for (const bPoly of buildingPolys) {
        expect(pointInPolygon2D(tr.x, tr.y, bPoly)).toBe(false);
        expect(pointToPolygonDistance2D(tr.x, tr.y, bPoly)).toBeGreaterThanOrEqual(1.1);
      }
      // Must avoid colliding with existing tree
      const distExisting = Math.hypot(tr.x - existing[0].x, tr.y - existing[0].y);
      expect(distExisting).toBeGreaterThanOrEqual(tr.radiusM + existing[0].radiusM + 0.6);
    }

    // Also verify on real demo_kvarter.gpkg
    const demoDoc = await loadGpkg(new Uint8Array(fs.readFileSync(DEMO_PLAN_GPKG)));
    const demoLayers = gpkgLayersToEngineLayers(demoDoc.layers);
    const demoRes = autoPopulateStudioGreenery(demoLayers);
    expect(demoRes.trees.length).toBeGreaterThan(0);
  });

  it('hit-tests all 5 studio categories (text, detail, tree, line, area) with exact geometry and precedence', () => {
    const doc = createDefaultStudioDocument('HitTest');
    doc.areas.push({
      id: 'area-1',
      material: 'gras_ang',
      ring: [
        [0, 0],
        [40, 0],
        [40, 40],
        [0, 40],
      ],
      hatch: 'meadow_dots',
      opacity: 0.9,
    });
    doc.lines.push({
      id: 'line-1',
      kind: 'gangstrak',
      points: [
        [5, 20],
        [35, 20],
      ],
      widthM: 1.5,
    });
    doc.trees.push({
      id: 'tree-1',
      kind: 'solitar',
      x: 20,
      y: 20,
      radiusM: 3.5,
      seed: 10,
    });
    doc.details.push({
      id: 'detail-1',
      kind: 'bank',
      x: 20,
      y: 20,
      rotationDeg: 0,
      scale: 1.0,
    });
    doc.texts.push({
      id: 'text-1',
      x: 20,
      y: 20,
      text: 'Kvarteret',
      style: 'rubrik',
      fontSizePt: 11,
      rotationDeg: 0,
    });

    // Stack precedence at (20, 20): text wins over detail, tree, line, area
    expect(hitTestStudioItem(doc, 20, 20, 1.0)?.kind).toBe('text');
    doc.texts = [];
    expect(hitTestStudioItem(doc, 20, 20, 1.0)?.kind).toBe('detail');
    doc.details = [];
    expect(hitTestStudioItem(doc, 20, 20, 1.0)?.kind).toBe('tree');
    // Outside tree radius (tree at 20,20 r=3.5 -> click at 10,20 hits line)
    expect(hitTestStudioItem(doc, 10, 20, 1.0)).toMatchObject({ kind: 'line', id: 'line-1' });
    // Inside area away from line & tree
    expect(hitTestStudioItem(doc, 30, 35, 1.0)).toMatchObject({ kind: 'area', id: 'area-1', distanceM: 0 });
    // Outside everything
    expect(hitTestStudioItem(doc, 100, 100, 1.0)).toBeNull();
  });

  it('keeps src/engine/illustrationStudio.ts free of DOM imports and console logging', () => {
    const src = fs.readFileSync(
      path.join(ROOT_DIR, 'src', 'engine', 'illustrationStudio.ts'),
      'utf8',
    );
    const stripped = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(stripped).not.toMatch(/\bconsole\.log\b/);
    expect(stripped).not.toMatch(/\b(window|document|navigator|HTMLCanvasElement|fetch)\b/);
  });
});
