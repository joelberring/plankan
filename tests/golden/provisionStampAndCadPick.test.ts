import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  applyProvisionToCell,
  BoverketCatalog,
  build3dEnvelope,
  buildPlanBoundaryFromUseAreas,
  buildSbkProvisionBlocks,
  buildSbkUpplysningarData,
  buildSheetModel,
  exportDetaljplanNgpV4,
  findInteriorPointInFace,
  findNearestCadFeature,
  formatProvisions,
  getOverlappingFacesAtPoint,
  getOverlappingFacesForFace,
  inferEgenskapSymbol,
  inspectCellProvisions,
  PlanarGraph,
  previewMagicFill,
  SBK_LEAD_TEXT,
  validateDetaljplan,
  type Coord2D,
  type EngineFeature,
} from '../../src/engine';
import { computePlacedPlanLabels, type MapViewport } from '../../src/render/mapView';
import { parseDxfToGrundkarta } from '../../src/io/dxf';
import {
  buildFeaturePropsFromLegendItem,
  createDefaultStarterLegend,
  createLegendItemFromEntry,
  extractInitialParamsFromFormulering,
  extractSubscriptIndexFromBeteckning,
  legendItemDisplayTitle,
  updateLegendItemFromEdit,
} from '../../src/ui/legend/planLegend';
import { DrawController } from '../../src/ui/tools/drawController';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');

describe('Boverket Release 7 symbol normalization & Stockholm raster patterns', () => {
  it('normalizes all 8 raw Boverket Release 7 Swedish catalog symbol strings to canonical rendering keys', () => {
    const catalog = BoverketCatalog.load();

    const prick = catalog.getByCode(
      'DP_KM_Eg_BegransningAvMarkensUtnyttjande_EjByggnadsverk_Prickmark',
    );
    const kors = catalog.getByCode(
      'DP_KM_Eg_BegransningAvMarkensUtnyttjande_TypByggnadsverk_Korsmark',
    );
    const ring = catalog.getByCode(
      'DP_KM_Eg_BegransningAvMarkensUtnyttjande_ByggnadsverkUnderMark_Ringmark',
    );
    const utfart = catalog.getByCode('DP_KM_Eg_StangselUtfart_Utfart_UtfartForbud');
    const stangsel = catalog.getByCode('DP_KM_Eg_StangselUtfart_Stangsel_Stangsel');
    const hojdPt = catalog.getByCode(
      'DP_KM_Eg_MarkensAnordOchVeg_Markforhallanden_MarkhojdNollplan',
    );

    expect(prick).not.toBeNull();
    expect(kors).not.toBeNull();
    expect(ring).not.toBeNull();
    expect(utfart).not.toBeNull();
    expect(stangsel).not.toBeNull();
    expect(hojdPt).not.toBeNull();

    expect(
      inferEgenskapSymbol({
        symbol_typ: prick!.symbol,
        bestammelsekod: prick!.bestammelsekod,
        formulering: prick!.bestammelseformulering,
        kategori: prick!.kategori,
        beteckning: prick!.beteckning,
      }),
    ).toBe('prickmark');

    expect(
      inferEgenskapSymbol({
        symbol_typ: kors!.symbol,
        bestammelsekod: kors!.bestammelsekod,
        formulering: kors!.bestammelseformulering,
        kategori: kors!.kategori,
        beteckning: kors!.beteckning,
      }),
    ).toBe('korsmark');

    expect(
      inferEgenskapSymbol({
        symbol_typ: ring!.symbol,
        bestammelsekod: ring!.bestammelsekod,
        formulering: ring!.bestammelseformulering,
        kategori: ring!.kategori,
        beteckning: ring!.beteckning,
      }),
    ).toBe('ringmark');

    expect(
      inferEgenskapSymbol({
        symbol_typ: utfart!.symbol,
        bestammelsekod: utfart!.bestammelsekod,
        formulering: utfart!.bestammelseformulering,
        kategori: utfart!.kategori,
        beteckning: utfart!.beteckning,
      }),
    ).toBe('utfartsforbud');

    expect(
      inferEgenskapSymbol({
        symbol_typ: stangsel!.symbol,
        bestammelsekod: stangsel!.bestammelsekod,
        formulering: stangsel!.bestammelseformulering,
        kategori: stangsel!.kategori,
        beteckning: stangsel!.beteckning,
      }),
    ).toBe('stangsel');

    expect(
      inferEgenskapSymbol({
        symbol_typ: hojdPt!.symbol,
        bestammelsekod: hojdPt!.bestammelsekod,
        formulering: hojdPt!.bestammelseformulering,
        kategori: hojdPt!.kategori,
        beteckning: hojdPt!.beteckning,
      }),
    ).toBe('hojd_rh2000');
  });

  it('creates starter legend containing B, C, GATA, PARK, NATUR, Prickmark, and Korsmark with canonical symbols & friendly titles', () => {
    const catalog = BoverketCatalog.load();
    const starters = createDefaultStarterLegend(catalog);
    const titles = starters.map((s) => legendItemDisplayTitle(s));

    expect(titles).toContain('B');
    expect(titles).toContain('C');
    expect(titles).toContain('GATA');
    expect(titles).toContain('PARK');
    expect(titles).toContain('NATUR');
    expect(titles).toContain('Prickmark');
    expect(titles).toContain('Korsmark');

    const prickItem = starters.find((s) => s.symbolTyp === 'prickmark');
    const korsItem = starters.find((s) => s.symbolTyp === 'korsmark');
    expect(prickItem).toBeDefined();
    expect(korsItem).toBeDefined();
  });
});

describe('Intuitive "Välj bestämmelse -> Klicka på ytor" workflow (DrawController & applyProvisionToCell)', () => {
  const catalog = BoverketCatalog.load();

  function makeLegendProps(
    code: string,
    params: Record<string, string | number | null> = {},
    subIdx: number | null = null,
  ) {
    const entry = catalog.getByCode(code);
    if (!entry) throw new Error(`Missing catalog entry: ${code}`);
    const item = createLegendItemFromEntry(entry, catalog, params, subIdx);
    return { item, props: buildFeaturePropsFromLegendItem(item) };
  }

  it('stamps B and GATA without overlaps, stacks multiple egenskapsbestämmelser (h₁, f₁, prickmark), toggles off, and punches out holes cleanly', () => {
    const graph = new PlanarGraph();
    const ctrl = new DrawController(graph);

    // 1. Draw 60x40 m Planområde (0..60, 0..40)
    ctrl.setTool('planomradesgrans');
    for (const pt of [
      [0, 0],
      [60, 0],
      [60, 40],
      [0, 40],
    ] as Coord2D[]) {
      ctrl.pointerDown(pt, 0.1);
    }
    expect(ctrl.confirmDraft()).toBe(true);
    expect(Array.from(graph.faces.values()).filter((f) => f.layer === 'planomrade')).toHaveLength(1);

    // 2. Activate B (Bostäder) -> defaults to stamp mode since enclosed cell exists!
    const bSpec = makeLegendProps('DP_KM_B2');
    ctrl.activateLegendPlacement(
      {
        id: bSpec.item.id,
        title: legendItemDisplayTitle(bSpec.item),
        formulering: bSpec.item.formulering,
        targetLayer: 'anvandningsomrade',
        anvandningsform: bSpec.item.anvandningsform,
      },
      bSpec.props,
    );
    expect(ctrl.getLegendAreaMode()).toBe('stamp');
    expect(ctrl.getTool()).toBe('magic_fill');

    // Click inside planområde -> entire 60x40 becomes B
    ctrl.pointerDown([30, 20], 0.1);
    let anvFaces = Array.from(graph.faces.values()).filter((f) => f.layer === 'anvandningsomrade');
    expect(anvFaces).toHaveLength(1);
    expect(anvFaces[0].properties.primar_beteckning).toBe('B');

    // 3. Draw an Användningsgräns line at x=40 dividing the plan into West (40x40) and East (20x40)
    ctrl.setTool('anvandningsgrans');
    ctrl.pointerDown([40, 0], 0.1);
    ctrl.pointerDown([40, 40], 0.1);
    expect(ctrl.confirmDraft()).toBe(true);

    // 4. Activate GATA and click East half -> automatically splits/clips B cleanly (ZERO overlap!)
    const gataSpec = makeLegendProps('DP_AP_Gata');
    ctrl.activateLegendPlacement(
      {
        id: gataSpec.item.id,
        title: legendItemDisplayTitle(gataSpec.item),
        formulering: gataSpec.item.formulering,
        targetLayer: 'anvandningsomrade',
        anvandningsform: gataSpec.item.anvandningsform,
      },
      gataSpec.props,
    );
    ctrl.pointerDown([50, 20], 0.1);

    anvFaces = Array.from(graph.faces.values()).filter((f) => f.layer === 'anvandningsomrade');
    expect(anvFaces).toHaveLength(2);
    expect(anvFaces.map((f) => String(f.properties.primar_beteckning)).sort()).toEqual(['B', 'GATA']);

    // 5. Draw inner Egenskapsgräns rectangle inside B (5..35, 5..35)
    ctrl.setTool('egenskapsgrans');
    for (const pt of [
      [5, 5],
      [35, 5],
      [35, 35],
      [5, 35],
      [5, 5],
    ] as Coord2D[]) {
      ctrl.pointerDown(pt, 0.1);
    }
    // Loop closed automatically on 5th point or confirmDraft
    if (ctrl.getDraftState().draftPoints.length > 0) ctrl.confirmDraft();

    // 6. Stamp Prickmark on outer courtyard strip (x=2, y=20)
    const prickSpec = makeLegendProps(
      'DP_KM_Eg_BegransningAvMarkensUtnyttjande_EjByggnadsverk_Prickmark',
    );
    ctrl.activateLegendPlacement(
      {
        id: prickSpec.item.id,
        title: 'Prickmark',
        formulering: prickSpec.item.formulering,
        targetLayer: 'egenskapsomrade',
        anvandningsform: prickSpec.item.anvandningsform,
      },
      prickSpec.props,
    );
    ctrl.pointerDown([2, 20], 0.1);

    // 7. Stamp h₁ (16,5 m) on inner building box (20, 20)
    const hSpec = makeLegendProps(
      'DP_KM_Eg_Hojd_HogstaHojd_Nockhojd',
      { 'höjd': '16,5' },
      1,
    );
    ctrl.activateLegendPlacement(
      {
        id: hSpec.item.id,
        title: 'h₁',
        formulering: hSpec.item.formulering,
        targetLayer: 'egenskapsomrade',
        anvandningsform: hSpec.item.anvandningsform,
      },
      hSpec.props,
    );
    ctrl.pointerDown([20, 20], 0.1);

    // 8. Stamp a SECOND egenskapsbestämmelse (f₁) on the EXACT SAME inner building box -> must STACK, never overwrite!
    const fSpec = makeLegendProps(
      'DP_KM_Eg_Utform_Flerbostad_Friliggande',
      { 'typ av hus': 'flerbostadshus' },
      1,
    );
    ctrl.activateLegendPlacement(
      {
        id: fSpec.item.id,
        title: legendItemDisplayTitle(fSpec.item),
        formulering: fSpec.item.formulering,
        targetLayer: 'egenskapsomrade',
        anvandningsform: fSpec.item.anvandningsform,
      },
      fSpec.props,
    );
    ctrl.pointerDown([20, 20], 0.1);

    const stackedAtCenter = getOverlappingFacesAtPoint(graph, [20, 20]);
    const egAtCenter = stackedAtCenter.filter((f) => f.layer === 'egenskapsomrade');
    expect(egAtCenter).toHaveLength(2);
    expect(egAtCenter.some((f) => f.beteckning === 'h₁')).toBe(true);

    // 9. Clicking f₁ AGAIN on the same inner box toggles it OFF while keeping h₁!
    ctrl.pointerDown([20, 20], 0.1);
    const afterToggle = getOverlappingFacesAtPoint(graph, [20, 20]).filter(
      (f) => f.layer === 'egenskapsomrade',
    );
    expect(afterToggle).toHaveLength(1);
    expect(afterToggle[0].beteckning).toBe('h₁');

    // Undo brings f₁ right back
    expect(ctrl.undo()).toBe(true);
    expect(
      getOverlappingFacesAtPoint(graph, [20, 20]).filter((f) => f.layer === 'egenskapsomrade'),
    ).toHaveLength(2);

    // 10. Hovering Kvartersmark provision over Allmän plats (GATA) detects formMismatchWarning
    const mismatchInspect = inspectCellProvisions(
      graph,
      [
        [40, 0],
        [60, 0],
        [60, 40],
        [40, 40],
        [40, 0],
      ],
      [],
      'egenskapsomrade',
      hSpec.props,
    );
    expect(mismatchInspect.formMismatchWarning).toContain('Kvartersmark');
    expect(mismatchInspect.formMismatchWarning).toContain('GATA');

    // 11. Export & validate with full PBL / NGP v4.1 validator -> 0 errors!
    const project = graph.exportToPlanProject(
      {
        plan_uuid: '11111111-1111-4111-8111-111111111111',
        kommunkod: '0180',
        kommunnamn: 'Stockholm',
        plannamn: 'Kv. Test',
        diarienummer: 'S-Dp 2026-00001',
        aktbeteckning: null,
        lagrum: 'PBL (2010:900)',
        status: 'Påbörjad',
        skede: 'Samråd',
        datum_paborjad: null,
        datum_beslut: null,
        datum_laga_kraft: null,
        genomforandetid_ar: 10,
        huvudmannaskap: 'Kommunalt',
        crs_plan: 'EPSG:3011',
        crs_hojd: 'RH 2000',
        grundkarta_datum: null,
        upprattad_av: null,
        katalog_release: '7 (20251201)',
        stadsdel: null,
        planchef: null,
        planhandlaggare: null,
        kartingenjor: null,
      },
      'EPSG:3011',
    );
    const report = validateDetaljplan(project.layers, 'EPSG:3011', 'test.gpkg', catalog);
    expect(report.error_count, JSON.stringify(report.issues)).toBe(0);
    expect(report.is_valid).toBe(true);
  });

  it('punches a hole cleanly when toggling off a provision inside a larger superset face, and never clips other egenskapsomrade in polygon mode', () => {
    const graph = new PlanarGraph();
    const ctrl = new DrawController(graph);

    const korsSpec = makeLegendProps(
      'DP_KM_Eg_BegransningAvMarkensUtnyttjande_TypByggnadsverk_Korsmark',
    );
    const hSpec = makeLegendProps(
      'DP_KM_Eg_Hojd_HogstaHojd_Nockhojd',
      { 'höjd': '12,0' },
      1,
    );

    const outerBox: Coord2D[] = [
      [0, 0],
      [40, 0],
      [40, 40],
      [0, 40],
      [0, 0],
    ];
    const innerBox: Coord2D[] = [
      [10, 10],
      [30, 10],
      [30, 30],
      [10, 30],
      [10, 10],
    ];

    // Add Korsmark covering entire 40x40
    const added = applyProvisionToCell(graph, 'egenskapsomrade', outerBox, [], korsSpec.props);
    expect(added.action).toBe('add');

    // Toggle Korsmark on inner 20x20 -> punches out a hole!
    const punched = applyProvisionToCell(graph, 'egenskapsomrade', innerBox, [], korsSpec.props, {
      toggleIfSame: true,
    });
    expect(punched.action).toBe('punch_out');
    const korsFaces = Array.from(graph.faces.values()).filter(
      (f) => f.layer === 'egenskapsomrade' && f.properties.symbol_typ === 'korsmark',
    );
    expect(korsFaces).toHaveLength(1);
    expect(korsFaces[0].holes.length).toBe(1);

    // Regression test: drawing an egenskapsomrade in 'polygon' mode NEVER clips existing egenskapsomrade!
    ctrl.activateLegendPlacement(
      {
        id: hSpec.item.id,
        title: 'h₁',
        formulering: hSpec.item.formulering,
        targetLayer: 'egenskapsomrade',
        anvandningsform: hSpec.item.anvandningsform,
      },
      hSpec.props,
      'polygon',
    );
    expect(ctrl.getTool()).toBe('fill_over');
    for (const pt of [
      [0, 0],
      [20, 0],
      [20, 20],
      [0, 20],
    ] as Coord2D[]) {
      ctrl.pointerDown(pt, 0.1);
    }
    expect(ctrl.confirmDraft()).toBe(true);

    const allEg = Array.from(graph.faces.values()).filter((f) => f.layer === 'egenskapsomrade');
    expect(allEg).toHaveLength(2);
    expect(allEg.some((f) => f.properties.symbol_typ === 'korsmark')).toBe(true);
    expect(allEg.some((f) => f.properties.beteckning === 'h₁')).toBe(true);
  });

  it('attaches and toggles egenskapslinje (utfartsförbud) on an existing boundary edge in 1 click', () => {
    const graph = new PlanarGraph();
    const ctrl = new DrawController(graph);
    graph.addEdge(
      [
        [0, 0],
        [40, 0],
      ],
      ['anvandningsgrans'],
      {},
    );

    const utfartSpec = makeLegendProps('DP_KM_Eg_StangselUtfart_Utfart_UtfartForbud');
    ctrl.activateLegendPlacement(
      {
        id: utfartSpec.item.id,
        title: 'Utfartsförbud',
        formulering: utfartSpec.item.formulering,
        targetLayer: 'egenskapslinje',
        anvandningsform: utfartSpec.item.anvandningsform,
      },
      utfartSpec.props,
    );
    expect(ctrl.getLegendLineMode()).toBe('edge');

    // Click on edge -> attaches utfartsforbud
    ctrl.pointerDown([20, 0.2], 0.1);
    const edges = Array.from(graph.edges.values());
    expect(edges[0].roles).toContain('egenskapslinje');
    expect(edges[0].properties.symbol_typ).toBe('utfartsforbud');

    // Click again -> removes utfartsforbud cleanly
    ctrl.pointerDown([20, 0.2], 0.1);
    expect(edges[0].roles).not.toContain('egenskapslinje');

    // Regression: standalone egenskapslinje (only role 'egenskapslinje') must be deleted on toggle-off, never left as empty-role zombie
    ctrl.setLegendLineMode('draw');
    ctrl.pointerDown([0, 20], 0.1);
    ctrl.pointerDown([30, 20], 0.1);
    expect(ctrl.confirmDraft()).toBe(true);
    expect(graph.edges.size).toBe(2);

    ctrl.setLegendLineMode('edge');
    ctrl.pointerDown([15, 20.1], 0.1);
    expect(graph.edges.size).toBe(1);
    expect(Array.from(graph.edges.values()).every((e) => e.roles.length > 0)).toBe(true);
  });

  it('stamps a narrow 3 m strip accurately at 1:2000 with OSNAP enabled (never hijacked onto adjacent cell)', () => {
    const graph = new PlanarGraph();
    const ctrl = new DrawController(graph);
    expect(ctrl.isSnapEnabled()).toBe(true);

    // 100x80 planområde + 3 m narrow strip on left (0..3, 0..80)
    ctrl.setTool('planomradesgrans');
    for (const pt of [
      [0, 0],
      [100, 0],
      [100, 80],
      [0, 80],
    ] as Coord2D[]) {
      ctrl.pointerDown(pt, 0.1);
    }
    expect(ctrl.confirmDraft()).toBe(true);

    ctrl.setTool('egenskapsgrans');
    ctrl.pointerDown([3, 0], 0.1);
    ctrl.pointerDown([3, 80], 0.1);
    expect(ctrl.confirmDraft()).toBe(true);

    const bSpec = makeLegendProps('DP_KM_B2');
    ctrl.activateLegendPlacement(
      {
        id: bSpec.item.id,
        title: 'B',
        formulering: bSpec.item.formulering,
        targetLayer: 'anvandningsomrade',
        anvandningsform: bSpec.item.anvandningsform,
      },
      bSpec.props,
    );
    ctrl.pointerDown([50, 40], 0.5);

    const prickSpec = makeLegendProps(
      'DP_KM_Eg_BegransningAvMarkensUtnyttjande_EjByggnadsverk_Prickmark',
    );
    ctrl.activateLegendPlacement(
      {
        id: prickSpec.item.id,
        title: 'Prickmark',
        formulering: prickSpec.item.formulering,
        targetLayer: 'egenskapsomrade',
        anvandningsform: prickSpec.item.anvandningsform,
      },
      prickSpec.props,
    );

    // At meterPerPx = 0.5 (pickTolM = 5 m > 3 m strip width!), hover & click center of narrow strip (1.5, 40)
    ctrl.pointerMove([1.5, 40], 0.5);
    const preview = ctrl.getDraftState().magicFillPreview;
    expect(preview?.ok).toBe(true);
    if (preview?.ok) {
      expect(preview.areaM2).toBeCloseTo(240, 0);
    }
    ctrl.pointerDown([1.5, 40], 0.5);

    const egFaces = Array.from(graph.faces.values()).filter((f) => f.layer === 'egenskapsomrade');
    expect(egFaces).toHaveLength(1);
    // Must be inside narrow strip (1.5, 40), NOT inside main lot (50, 40)!
    expect(getOverlappingFacesAtPoint(graph, [1.5, 40]).some((f) => f.layer === 'egenskapsomrade')).toBe(true);
    expect(getOverlappingFacesAtPoint(graph, [50, 40]).some((f) => f.layer === 'egenskapsomrade')).toBe(false);
  });

  it('clips overlapping anvandningsomrade cleanly in Rektangel mode, rejects degenerate polygons, and deduplicates partial same-provision overlaps', () => {
    const graph = new PlanarGraph();
    const ctrl = new DrawController(graph);

    ctrl.setTool('planomradesgrans');
    for (const pt of [
      [0, 0],
      [100, 0],
      [100, 80],
      [0, 80],
    ] as Coord2D[]) {
      ctrl.pointerDown(pt, 0.1);
    }
    expect(ctrl.confirmDraft()).toBe(true);

    const bSpec = makeLegendProps('DP_KM_B2');
    ctrl.activateLegendPlacement(
      {
        id: bSpec.item.id,
        title: 'B',
        formulering: bSpec.item.formulering,
        targetLayer: 'anvandningsomrade',
        anvandningsform: bSpec.item.anvandningsform,
      },
      bSpec.props,
    );
    ctrl.pointerDown([50, 40], 0.1);

    // Draw PARK rectangle directly over right portion of B
    const parkSpec = makeLegendProps('DP_AP_Park');
    ctrl.activateLegendPlacement(
      {
        id: parkSpec.item.id,
        title: 'PARK',
        formulering: parkSpec.item.formulering,
        targetLayer: 'anvandningsomrade',
        anvandningsform: parkSpec.item.anvandningsform,
      },
      parkSpec.props,
      'rect',
    );
    ctrl.pointerDown([60, 0], 0.1);
    ctrl.pointerDown([100, 0], 0.1);
    ctrl.pointerDown([100, 80], 0.1);

    const project = graph.exportToPlanProject(
      {
        plan_uuid: '22222222-2222-4222-8222-222222222222',
        kommunkod: '0180',
        kommunnamn: 'Stockholm',
        plannamn: 'Kv. Rektangel',
        diarienummer: 'S-Dp 2026-00002',
        aktbeteckning: null,
        lagrum: 'PBL (2010:900)',
        status: 'Påbörjad',
        skede: 'Samråd',
        datum_paborjad: null,
        datum_beslut: null,
        datum_laga_kraft: null,
        genomforandetid_ar: 10,
        huvudmannaskap: 'Kommunalt',
        crs_plan: 'EPSG:3011',
        crs_hojd: 'RH 2000',
        grundkarta_datum: null,
        upprattad_av: null,
        katalog_release: '7 (20251201)',
        stadsdel: null,
        planchef: null,
        planhandlaggare: null,
        kartingenjor: null,
      },
      'EPSG:3011',
    );
    const report = validateDetaljplan(project.layers, 'EPSG:3011', 'rect.gpkg', catalog);
    expect(report.issues.filter((i) => i.code === 'TOPOLOGY_OVERLAP')).toHaveLength(0);
    expect(report.error_count, JSON.stringify(report.issues)).toBe(0);

    // Degenerate collinear polygon in fill_over must be rejected cleanly
    const prickSpec = makeLegendProps(
      'DP_KM_Eg_BegransningAvMarkensUtnyttjande_EjByggnadsverk_Prickmark',
    );
    ctrl.activateLegendPlacement(
      {
        id: prickSpec.item.id,
        title: 'Prickmark',
        formulering: prickSpec.item.formulering,
        targetLayer: 'egenskapsomrade',
        anvandningsform: prickSpec.item.anvandningsform,
      },
      prickSpec.props,
      'polygon',
    );
    ctrl.pointerDown([10, 10], 0.1);
    ctrl.pointerDown([20, 10], 0.1);
    ctrl.pointerDown([30, 10], 0.1);
    expect(ctrl.confirmDraft()).toBe(false);
    expect(Array.from(graph.faces.values()).filter((f) => f.layer === 'egenskapsomrade')).toHaveLength(0);

    // Partial same-provision overlap deduplication: drawing two overlapping Prickmark boxes never leaves double coverage at (20, 20)
    applyProvisionToCell(
      graph,
      'egenskapsomrade',
      [
        [5, 5],
        [25, 5],
        [25, 25],
        [5, 25],
        [5, 5],
      ],
      [],
      prickSpec.props,
      { toggleIfSame: false },
    );
    applyProvisionToCell(
      graph,
      'egenskapsomrade',
      [
        [15, 15],
        [35, 15],
        [35, 35],
        [15, 35],
        [15, 15],
      ],
      [],
      prickSpec.props,
      { toggleIfSame: false },
    );
    const pricksAtOverlap = getOverlappingFacesAtPoint(graph, [20, 20]).filter(
      (f) => f.layer === 'egenskapsomrade',
    );
    expect(pricksAtOverlap).toHaveLength(1);
  });

  it('finds stacked provisions accurately for a Prickmark ring with hole (never leaking adjacent PARK) and excludes Ringmark from 3D above-ground volume', () => {
    const graph = new PlanarGraph();
    const bSpec = makeLegendProps('DP_KM_B2');
    const parkSpec = makeLegendProps('DP_AP_Park');
    const prickSpec = makeLegendProps(
      'DP_KM_Eg_BegransningAvMarkensUtnyttjande_EjByggnadsverk_Prickmark',
    );
    const ringSpec = makeLegendProps(
      'DP_KM_Eg_BegransningAvMarkensUtnyttjande_ByggnadsverkUnderMark_Ringmark',
    );

    graph.addFace(
      'planomrade',
      [
        [0, 0],
        [80, 0],
        [80, 40],
        [0, 40],
        [0, 0],
      ],
      [],
      {},
      'planomradesgrans',
    );
    graph.addFace(
      'anvandningsomrade',
      [
        [0, 0],
        [40, 0],
        [40, 40],
        [0, 40],
        [0, 0],
      ],
      [],
      parkSpec.props,
      'anvandningsgrans',
    );
    graph.addFace(
      'anvandningsomrade',
      [
        [40, 0],
        [80, 0],
        [80, 40],
        [40, 40],
        [40, 0],
      ],
      [],
      bSpec.props,
      'anvandningsgrans',
    );

    // Prickmark ring on B with hole in center (centroid falls inside the hole, corner (40,0) touches PARK!)
    const ringOuter: Coord2D[] = [
      [40, 0],
      [80, 0],
      [80, 40],
      [40, 40],
      [40, 0],
    ];
    const ringHole: Coord2D[] = [
      [50, 10],
      [70, 10],
      [70, 30],
      [50, 30],
      [50, 10],
    ];
    const prickFaceId = graph.addFace(
      'egenskapsomrade',
      ringOuter,
      [ringHole],
      prickSpec.props,
      'egenskapsgrans',
    );

    const interior = findInteriorPointInFace(ringOuter, [ringHole]);
    expect(interior).not.toBeNull();

    const stacked = getOverlappingFacesForFace(graph, prickFaceId);
    expect(stacked).toHaveLength(2);
    expect(stacked.some((f) => f.symbolTyp === 'prickmark')).toBe(true);
    expect(stacked.some((f) => f.beteckning === 'B')).toBe(true);
    expect(stacked.some((f) => f.beteckning === 'PARK')).toBe(false);

    // Stamp Ringmark (under mark) on the central hole (50..70, 10..30) -> 3D envelope must produce ZERO above-ground facade!
    graph.addFace('egenskapsomrade', ringHole, [], ringSpec.props, 'egenskapsgrans');
    const proj = graph.exportToPlanProject(
      {
        plan_uuid: '33333333-3333-4333-8333-333333333333',
        kommunkod: '0180',
        kommunnamn: 'Stockholm',
        plannamn: 'Kv. Ringmark',
        diarienummer: 'S-Dp 2026-00003',
        aktbeteckning: null,
        lagrum: 'PBL (2010:900)',
        status: 'Påbörjad',
        skede: 'Samråd',
        datum_paborjad: null,
        datum_beslut: null,
        datum_laga_kraft: null,
        genomforandetid_ar: 10,
        huvudmannaskap: 'Kommunalt',
        crs_plan: 'EPSG:3011',
        crs_hojd: 'RH 2000',
        grundkarta_datum: null,
        upprattad_av: null,
        katalog_release: '7 (20251201)',
        stadsdel: null,
        planchef: null,
        planhandlaggare: null,
        kartingenjor: null,
      },
      'EPSG:3011',
    );
    const env = build3dEnvelope(proj.layers);
    expect(env.features.filter((f) => f.properties.part_type === 'facade')).toHaveLength(0);
    expect(env.features.filter((f) => f.properties.part_type === 'under_mark').length).toBeGreaterThan(0);
  });
});

describe('CAD Geometry Pick (Hämta från CAD) & CAD Layer Import', () => {
  it('picks a building/parcel polygon from test_stockholm.dxf into planomrade and imports a whole CAD layer with Undo', () => {
    const dxfPath = path.join(ROOT_DIR, 'fixtures', 'demo', 'test_stockholm.dxf');
    const dxfBytes = fs.readFileSync(dxfPath);
    const parsed = parseDxfToGrundkarta(dxfBytes, {
      sourceCrs: 'EPSG:3011',
      targetCrs: 'EPSG:3011',
    });
    const allCadFeats = Object.values(parsed.layers).flat();
    expect(allCadFeats.length).toBeGreaterThan(0);

    // Find a closed polygon (Polygon, MultiPolygon, or closed LineString) feature in the DXF
    const closedFeat = allCadFeats.find((f) => {
      if (f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon') return true;
      if (f.geometry?.type === 'LineString') {
        const c = f.geometry.coordinates;
        if (c.length >= 4) {
          const d = Math.hypot(c[0][0] - c[c.length - 1][0], c[0][1] - c[c.length - 1][1]);
          return d < 0.05;
        }
      }
      return false;
    });
    expect(closedFeat).toBeDefined();
    const ring =
      closedFeat!.geometry?.type === 'Polygon'
        ? closedFeat!.geometry.coordinates[0]
        : closedFeat!.geometry?.type === 'MultiPolygon'
          ? closedFeat!.geometry.coordinates[0][0]
          : closedFeat!.geometry?.type === 'LineString'
            ? closedFeat!.geometry.coordinates
            : [];
    const pickPt: Coord2D = [ring[0][0], ring[0][1]];

    const hit = findNearestCadFeature(allCadFeats, pickPt, 2.0);
    expect(hit).not.toBeNull();
    expect(hit!.kind).toBe('polygon');
    expect(hit!.areaM2).toBeGreaterThan(1);

    const graph = new PlanarGraph();
    const ctrl = new DrawController(graph, allCadFeats);
    ctrl.setTool('pick_cad');
    expect(ctrl.getPickCadTargetRole()).toBe('planomradesgrans');

    // Click on the CAD polygon -> creates planomrade face directly!
    ctrl.pointerDown(pickPt, 0.1);
    const planFaces = Array.from(graph.faces.values()).filter((f) => f.layer === 'planomrade');
    expect(planFaces).toHaveLength(1);

    // Switch target to egenskapsgrans and import an entire CAD layer
    const dxfLayerName = String(closedFeat!.properties.dxf_layer ?? '');
    expect(dxfLayerName.length).toBeGreaterThan(0);
    ctrl.setPickCadTargetRole('egenskapsgrans');
    const imp = ctrl.importCadLayer(dxfLayerName, 'egenskapsgrans');
    expect(imp.ok).toBe(true);
    expect(imp.count).toBeGreaterThan(0);

    // Undo reverts the whole layer import cleanly
    expect(ctrl.undo()).toBe(true);
  });

  it('handles empty CAD list gracefully, preserves polygon holes & tie-breaks to smaller feature, and warns when layer exceeds 400 entities', () => {
    const ctrl = new DrawController(new PlanarGraph(), []);
    ctrl.setTool('pick_cad');
    ctrl.pointerDown([100, 100], 0.2);
    expect(ctrl.getDraftState().statusMessage?.kind).toBe('err');
    const imp = ctrl.importCadLayer('NONEXISTENT', 'egenskapsgrans');
    expect(imp.ok).toBe(false);
    expect(imp.count).toBe(0);

    // Polygon with interior courtyard hole + giant enclosing parcel sharing an edge
    const giantParcel: EngineFeature = {
      fid: 1,
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [200, 0],
            [200, 200],
            [0, 200],
            [0, 0],
          ],
        ],
      },
      properties: { dxf_layer: 'FASTIGHET' },
    };
    const buildingWithCourtyard: EngineFeature = {
      fid: 2,
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [40, 0],
            [40, 40],
            [0, 40],
            [0, 0],
          ],
          [
            [10, 10],
            [30, 10],
            [30, 30],
            [10, 30],
            [10, 10],
          ],
        ],
      },
      properties: { dxf_layer: 'A_BYGGNAD' },
    };

    // Clicking shared edge (20, 0) must prefer the smaller building over the giant parcel and preserve its hole!
    const hit = findNearestCadFeature([giantParcel, buildingWithCourtyard], [20, 0], 1.0);
    expect(hit).not.toBeNull();
    expect(hit!.dxfLayer).toBe('A_BYGGNAD');
    expect(hit!.holes).toHaveLength(1);

    const g2 = new PlanarGraph();
    const ctrl2 = new DrawController(g2, [giantParcel, buildingWithCourtyard]);
    ctrl2.setTool('pick_cad');
    ctrl2.pointerDown([20, 0], 0.1);
    const planFaces = Array.from(g2.faces.values()).filter((f) => f.layer === 'planomrade');
    expect(planFaces).toHaveLength(1);
    expect(planFaces[0].holes).toHaveLength(1);

    // Layer truncation warning (> 400 lines)
    const manyLines: EngineFeature[] = Array.from({ length: 425 }, (_, i) => ({
      fid: i + 10,
      geometry: {
        type: 'LineString',
        coordinates: [
          [i * 2, 0],
          [i * 2, 10],
        ],
      },
      properties: { dxf_layer: 'HATCH_LINES' },
    }));
    const impMany = ctrl2.importCadFeatures(manyLines, 'HATCH_LINES', 'egenskapsgrans');
    expect(impMany.ok).toBe(true);
    expect(impMany.count).toBe(400);
    expect(impMany.truncated).toBe(true);
    expect(impMany.message).toContain('begränsat från 425');
  });

  it('pick_cad bypasses OSNAP snapping during pointerMove even directly over a CAD/graph vertex', () => {
    const graph = new PlanarGraph();
    graph.addEdge(
      [
        [0, 0],
        [40, 0],
      ],
      ['anvandningsgrans'],
    );
    const cadPoly: EngineFeature = {
      fid: 1,
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [40, 0],
            [40, 30],
            [0, 30],
            [0, 0],
          ],
        ],
      },
      properties: { dxf_layer: 'A_FASAD' },
    };

    const ctrl = new DrawController(graph, [cadPoly]);
    ctrl.setSnapEnabled(true);
    ctrl.setTool('pick_cad');

    // Hover directly on corner (0, 0) where OSNAP would normally snap to vertex/endpoint
    ctrl.pointerMove([0.05, 0.05], 0.2);
    const draft = ctrl.getDraftState();
    expect(draft.snapHit).toBeNull();
    expect(draft.cadPickPreview).not.toBeNull();
    expect(draft.cadPickPreview?.dxfLayer).toBe('A_FASAD');
    expect(draft.liveHud?.snapLabel).toBeNull();
    expect(draft.liveHud?.extraLabel).toContain('CAD: A_FASAD');

    // clearHoverPreview clears CAD preview and HUD while keeping tool active
    ctrl.clearHoverPreview();
    const afterClear = ctrl.getDraftState();
    expect(afterClear.cadPickPreview).toBeNull();
    expect(afterClear.liveHud).toBeNull();
    expect(afterClear.tool).toBe('pick_cad');
  });
});

describe('Round 2 UX & Topology: buildPlanBoundaryFromUseAreas, instant HUD refresh & point label collision', () => {
  it('buildPlanBoundaryFromUseAreas unions single, multi-area, and disjoint uses and supports Undo', () => {
    const emptyGraph = new PlanarGraph();
    expect(buildPlanBoundaryFromUseAreas(emptyGraph).ok).toBe(false);

    const graph = new PlanarGraph();
    const ctrl = new DrawController(graph);
    const catalog = BoverketCatalog.load();
    const bEntry = catalog.getByCode('DP_KM_B2')!;
    const parkEntry = catalog.getByCode('DP_AP_Park')!;
    const bProps = buildFeaturePropsFromLegendItem(createLegendItemFromEntry(bEntry, catalog));
    const parkProps = buildFeaturePropsFromLegendItem(createLegendItemFromEntry(parkEntry, catalog));

    // Single area B (0..40 x 0..30 = 1200 m²)
    graph.addFace(
      'anvandningsomrade',
      [
        [0, 0],
        [40, 0],
        [40, 30],
        [0, 30],
        [0, 0],
      ],
      [],
      bProps,
      'anvandningsgrans',
    );

    const r1 = ctrl.createPlanBoundaryFromUseAreas();
    expect(r1.ok).toBe(true);
    expect(r1.faceIds).toHaveLength(1);
    expect(r1.totalAreaM2).toBeCloseTo(1200, 1);
    expect(Array.from(graph.faces.values()).filter((f) => f.layer === 'planomrade')).toHaveLength(1);

    // Undo removes the auto-created planomrade cleanly
    expect(ctrl.undo()).toBe(true);
    expect(Array.from(graph.faces.values()).filter((f) => f.layer === 'planomrade')).toHaveLength(0);

    // Add adjacent PARK (40..70 x 0..30 = 900 m²) -> union must produce 1 single outer planomrade of 2100 m²
    graph.addFace(
      'anvandningsomrade',
      [
        [40, 0],
        [70, 0],
        [70, 30],
        [40, 30],
        [40, 0],
      ],
      [],
      parkProps,
      'anvandningsgrans',
    );
    const r2 = ctrl.createPlanBoundaryFromUseAreas();
    expect(r2.ok).toBe(true);
    expect(r2.faceIds).toHaveLength(1);
    expect(r2.totalAreaM2).toBeCloseTo(2100, 1);

    // Validate 0 topology gap/overlap errors between planomrade and anvandningsomrade
    const proj = graph.exportToPlanProject(
      {
        plan_uuid: '44444444-4444-4444-8444-444444444444',
        kommunkod: '0180',
        kommunnamn: 'Stockholm',
        plannamn: 'Auto Plangräns',
        diarienummer: 'S-Dp 2026-00004',
        aktbeteckning: null,
        lagrum: 'PBL (2010:900)',
        status: 'Påbörjad',
        skede: 'Samråd',
        datum_paborjad: null,
        datum_beslut: null,
        datum_laga_kraft: null,
        genomforandetid_ar: 10,
        huvudmannaskap: 'Kommunalt',
        crs_plan: 'EPSG:3011',
        crs_hojd: 'RH 2000',
        grundkarta_datum: null,
        upprattad_av: null,
        katalog_release: '7 (20251201)',
        stadsdel: null,
        planchef: null,
        planhandlaggare: null,
        kartingenjor: null,
      },
      'EPSG:3011',
    );
    const val = validateDetaljplan(proj.layers);
    expect(val.error_count).toBe(0);

    // Add disjoint island (100..120 x 0..20 = 400 m²) -> union produces 2 clean planomrade faces totaling 2500 m²
    graph.addFace(
      'anvandningsomrade',
      [
        [100, 0],
        [120, 0],
        [120, 20],
        [100, 20],
        [100, 0],
      ],
      [],
      bProps,
      'anvandningsgrans',
    );
    const r3 = ctrl.createPlanBoundaryFromUseAreas();
    expect(r3.ok).toBe(true);
    expect(r3.faceIds).toHaveLength(2);
    expect(r3.totalAreaM2).toBeCloseTo(2500, 1);
    expect(r3.message).toContain('2 delområden');
    expect(r3.message).toContain(',0 m²');

    // Disjoint 2-part planomrade must export as ONE MultiPolygon feature -> 0 validation errors & valid NGP v4.1!
    const multiMeta = {
      plan_uuid: '44444444-4444-4444-8444-444444444444',
      kommunkod: '0180',
      kommunnamn: 'Stockholm',
      plannamn: 'Auto Plangräns Delområden',
      diarienummer: 'S-Dp 2026-00004',
      aktbeteckning: null,
      lagrum: 'PBL (2010:900)',
      status: 'Påbörjad',
      skede: 'Samråd',
      datum_paborjad: null,
      datum_beslut: null,
      datum_laga_kraft: null,
      genomforandetid_ar: 10,
      huvudmannaskap: 'Kommunalt',
      crs_plan: 'EPSG:3011',
      crs_hojd: 'RH 2000',
      grundkarta_datum: null,
      upprattad_av: null,
      katalog_release: '7 (20251201)',
      stadsdel: null,
      planchef: null,
      planhandlaggare: null,
      kartingenjor: null,
    };
    const proj3 = graph.exportToPlanProject(multiMeta, 'EPSG:3011');
    expect(proj3.layers.planomrade).toHaveLength(1);
    expect(proj3.layers.planomrade[0].geometry?.type).toBe('MultiPolygon');
    if (proj3.layers.planomrade[0].geometry?.type === 'MultiPolygon') {
      expect(proj3.layers.planomrade[0].geometry.coordinates).toHaveLength(2);
    }
    const val3 = validateDetaljplan(proj3.layers);
    expect(val3.error_count).toBe(0);
    const ngp3 = exportDetaljplanNgpV4(proj3.layers, multiMeta);
    const ngpPlans = ngp3.features.filter((f) => f.properties['objekt_typ'] === 'Planomrade');
    expect(ngpPlans).toHaveLength(1);

    // Roundtrip MultiPolygon planomrade through buildFromPlanProject preserves both delområden
    const rebuilt = PlanarGraph.buildFromPlanProject(proj3);
    expect(Array.from(rebuilt.faces.values()).filter((f) => f.layer === 'planomrade')).toHaveLength(2);
  });

  it('immediately refreshes Live HUD after stamping & toggling off Prickmark (with capitalized symbol label) and clears on clearHoverPreview()', () => {
    const catalog = BoverketCatalog.load();
    const bItem = createLegendItemFromEntry(catalog.getByCode('DP_KM_B2')!, catalog);
    const prickItem = createLegendItemFromEntry(
      catalog.getByCode('DP_KM_Eg_BegransningAvMarkensUtnyttjande_EjByggnadsverk_Prickmark')!,
      catalog,
    );

    const graph = new PlanarGraph();
    graph.addFace(
      'planomrade',
      [
        [0, 0],
        [50, 0],
        [50, 40],
        [0, 40],
        [0, 0],
      ],
      [],
      {},
      'planomradesgrans',
    );
    graph.addFace(
      'anvandningsomrade',
      [
        [0, 0],
        [50, 0],
        [50, 40],
        [0, 40],
        [0, 0],
      ],
      [],
      buildFeaturePropsFromLegendItem(bItem),
      'anvandningsgrans',
    );

    const ctrl = new DrawController(graph);
    ctrl.activateLegendPlacement(
      {
        id: prickItem.id,
        title: legendItemDisplayTitle(prickItem),
        formulering: prickItem.formulering,
        targetLayer: 'egenskapsomrade',
        anvandningsform: prickItem.anvandningsform,
      },
      buildFeaturePropsFromLegendItem(prickItem),
      'stamp',
    );

    const center: Coord2D = [25, 20];
    // Hover before clicking -> HUD says "Lägg till Prickmark"
    ctrl.pointerMove(center, 0.25);
    expect(ctrl.getDraftState().liveHud?.extraLabel).toContain('Lägg till Prickmark');

    // Click to ADD Prickmark -> HUD must IMMEDIATELY flip to "Ta bort Prickmark" with capitalized "Prickmark" (never lowercase "prickmark")
    ctrl.pointerDown(center, 0.25);
    const hudAfterAdd = ctrl.getDraftState().liveHud?.extraLabel ?? '';
    expect(hudAfterAdd).toContain('Ta bort Prickmark');
    expect(hudAfterAdd).toContain('har: Prickmark');
    expect(hudAfterAdd).not.toContain('har: prickmark');

    // Undo without moving mouse -> HUD must IMMEDIATELY flip back to "Lägg till Prickmark"!
    expect(ctrl.undo()).toBe(true);
    const hudAfterUndo = ctrl.getDraftState().liveHud?.extraLabel ?? '';
    expect(hudAfterUndo).toContain('Lägg till Prickmark');
    expect(hudAfterUndo).not.toContain('Ta bort Prickmark');

    // Redo without moving mouse -> HUD must flip back to "Ta bort Prickmark"!
    expect(ctrl.redo()).toBe(true);
    expect(ctrl.getDraftState().liveHud?.extraLabel).toContain('Ta bort Prickmark');

    // Click again WITHOUT moving mouse -> toggles Prickmark OFF, clears dangling selection, and HUD flips back to "Lägg till Prickmark"!
    ctrl.pointerDown(center, 0.25);
    expect(ctrl.getSelection()).toBeNull();
    const hudAfterRemove = ctrl.getDraftState().liveHud?.extraLabel ?? '';
    expect(hudAfterRemove).toContain('Lägg till Prickmark');
    expect(hudAfterRemove).not.toContain('Ta bort Prickmark');
    expect(hudAfterRemove).not.toContain('har: Prickmark');

    // Punch-out test: add Prickmark across whole cell, split with an egenskapsgrans edge, then punch out left half
    ctrl.pointerDown(center, 0.25);
    graph.addEdge(
      [
        [25, 0],
        [25, 40],
      ],
      ['egenskapsgrans'],
    );
    const leftHalf: Coord2D = [12, 20];
    ctrl.pointerMove(leftHalf, 0.25);
    expect(ctrl.getDraftState().liveHud?.extraLabel).toContain('Ta bort Prickmark här');
    ctrl.pointerDown(leftHalf, 0.25);
    expect(ctrl.getDraftState().liveHud?.extraLabel).toContain('Lägg till Prickmark');

    // Leaving canvas/step via clearHoverPreview clears both HUD and preview polygon while keeping legend active
    ctrl.clearHoverPreview();
    const cleared = ctrl.getDraftState();
    expect(cleared.liveHud).toBeNull();
    expect(cleared.magicFillPreview).toBeNull();
    expect(cleared.stampInspection).toBeNull();
    expect(cleared.activeLegendMeta?.id).toBe(prickItem.id);

    // Same-tool setTool('magic_fill') without keepLegend must clear stale HUD & preview
    ctrl.pointerMove(leftHalf, 0.25);
    expect(ctrl.getDraftState().liveHud).not.toBeNull();
    ctrl.setTool('magic_fill');
    expect(ctrl.getDraftState().activeLegendMeta).toBeNull();
    expect(ctrl.getDraftState().liveHud).toBeNull();
    expect(ctrl.getDraftState().magicFillPreview).toBeNull();

    // Selecting a face in select mode after a prior statusMessage (e.g. undo) must clear statusMessage
    ctrl.setTool('select');
    ctrl.undo();
    expect(ctrl.getDraftState().statusMessage).not.toBeNull();
    ctrl.pointerDown(leftHalf, 0.25);
    expect(ctrl.getDraftState().statusMessage).toBeNull();
    expect(ctrl.getSelection()?.kind).toBe('face');
  });

  it('computePlacedPlanLabels shifts colliding egenskapspunkt height label away from PARK label', () => {
    const vp: MapViewport = {
      boxMm: [0, 0, 200, 150],
      centerE: 50,
      centerN: 50,
      scale: 500,
      originE: 0,
      originN: 0,
      fs: 1.0,
    };
    const labels = computePlacedPlanLabels(
      {
        planLayers: {
          planomrade: [],
          anvandningsomrade: [
            {
              fid: 1,
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [20, 20],
                    [80, 20],
                    [80, 80],
                    [20, 80],
                    [20, 20],
                  ],
                ],
              },
              properties: { objekt_uuid: 'park-1', primar_beteckning: 'PARK' },
            },
          ],
          egenskapsomrade: [],
          egenskapslinje: [],
          egenskapspunkt: [
            {
              fid: 2,
              geometry: { type: 'Point', coordinates: [50, 50] },
              properties: {
                objekt_uuid: 'pt-1',
                symbol_typ: 'hojd_rh2000',
                varde_numeriskt: 22.1,
                beteckning: '+22,1',
              },
            },
          ],
          administrativ_bestammelse: [],
          planbestammelser: [],
          illustration_yta: [],
          illustration_linje: [],
          illustration_punkt: [],
          byggratt_3d: [],
        },
        profileId: 'boverket_standard',
      },
      vp,
    );

    const parkLbl = labels.find((l) => l.text === 'PARK');
    const ptLbl = labels.find((l) => l.text === '+22,1');
    expect(parkLbl).toBeDefined();
    expect(ptLbl).toBeDefined();

    // Bounding boxes of PARK and +22,1 must NOT overlap
    const a = parkLbl!.box;
    const b = ptLbl!.box;
    const overlaps = a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
    expect(overlaps).toBe(false);
  });

  it('extracts subscript index, params, and updates a legend item + formulering cleanly', () => {
    const catalog = BoverketCatalog.load();
    const entry = catalog.getByCode('DP_KM_Eg_Hojd_HogstaHojd_Nockhojd')!;
    expect(entry).toBeDefined();

    const item = createLegendItemFromEntry(entry, catalog, { '[höjd:decimaltal]': '12' }, 1);
    expect(item.beteckning).toBe('h₁');
    expect(item.vardeNumeriskt).toBe(12);
    expect(extractSubscriptIndexFromBeteckning(item.beteckning, entry.beteckning)).toBe(1);

    const extracted = extractInitialParamsFromFormulering(entry, item.formulering, catalog);
    expect(extracted['[höjd:decimaltal]']).toBe('12');

    // Update numeric parameter + subscript index (from 12 -> 16,5 and index 2)
    const updatedParam = updateLegendItemFromEdit(item, catalog, {
      params: { '[höjd:decimaltal]': '16,5' },
      subscriptIndex: 2,
      formuleringOverride: null,
      sekundarGrans: true,
    });
    expect(updatedParam.beteckning).toBe('h₂');
    expect(updatedParam.vardeNumeriskt).toBe(16.5);
    expect(updatedParam.formulering).toContain('16,5');
    expect(updatedParam.sekundarGrans).toBe(true);
    expect(updatedParam.params['[höjd:decimaltal]']).toBe('16,5');

    // Custom free-text typo correction preserves explicit formuleringOverride
    const fixedTypo = updateLegendItemFromEdit(updatedParam, catalog, {
      params: { '[höjd:decimaltal]': '16,5' },
      subscriptIndex: 1,
      formuleringOverride: 'Högsta nockhöjd är 16,5 meter över angivet nollplan.',
      sekundarGrans: false,
    });
    expect(fixedTypo.beteckning).toBe('h₁');
    expect(fixedTypo.formulering).toBe('Högsta nockhöjd är 16,5 meter över angivet nollplan.');
    expect(fixedTypo.sekundarGrans).toBe(false);
    expect(fixedTypo.vardeNumeriskt).toBe(16.5);
    const props = buildFeaturePropsFromLegendItem(fixedTypo);
    expect(props.formulering).toBe('Högsta nockhöjd är 16,5 meter över angivet nollplan.');
    expect(props.beteckning).toBe('h₁');
    expect(JSON.parse(String(props.parameter_json))).toEqual({ '[höjd:decimaltal]': '16,5' });
  });

  it('populates liveHud.extraLabel with stacked provisions when hovering in select mode', () => {
    const graph = new PlanarGraph();
    const ring: Coord2D[] = [
      [0, 0],
      [20, 0],
      [20, 20],
      [0, 20],
      [0, 0],
    ];
    graph.addFace(
      'anvandningsomrade',
      ring,
      [],
      {
        anvandningsform: 'Kvartersmark',
        primar_beteckning: 'B',
        kombinerad_beteckning: 'B',
        formulering: 'Bostäder',
      },
      'anvandningsgrans',
    );
    graph.addFace(
      'egenskapsomrade',
      ring,
      [],
      {
        beteckning: 'h₁',
        formulering: 'Högsta nockhöjd är 16,5 meter',
        symbol_typ: 'hojd_nock',
      },
      'egenskapsgrans',
    );

    const ctrl = new DrawController(graph, []);
    ctrl.setTool('select');

    ctrl.pointerMove([10, 10], 0.25);
    const insideHud = ctrl.getDraftState().liveHud?.extraLabel ?? '';
    expect(insideHud).toContain('B');
    expect(insideHud).toContain('h₁');
    expect(insideHud).toContain('16,5');

    ctrl.pointerMove([50, 50], 0.25);
    expect(ctrl.getDraftState().liveHud?.extraLabel ?? null).toBeNull();

    ctrl.pointerMove([10, 10], 0.25);
    ctrl.clearHoverPreview();
    expect(ctrl.getDraftState().liveHud).toBeNull();
  });

  it('supports overriding SBK standard texts (lead_text, genomforandetid_text, upplysningar, pbl_text) while keeping defaults intact', () => {
    const emptyLayers = {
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
    const meta = {
      plan_uuid: 'p-1',
      kommunkod: '0180',
      kommunnamn: 'Stockholm',
      plannamn: 'Testplan',
      diarienummer: '2026-0001',
      aktbeteckning: null,
      lagrum: 'PBL (2010:900)',
      status: 'Påbörjad',
      skede: 'Samråd',
      datum_paborjad: null,
      datum_beslut: '2026-03-15',
      datum_laga_kraft: null,
      genomforandetid_ar: 10,
      huvudmannaskap: 'Kommunalt',
      crs_plan: 'EPSG:3011',
      crs_hojd: 'RH 2000',
      grundkarta_datum: null,
      upprattad_av: null,
      katalog_release: '7 (20251201)',
      stadsdel: null,
      planchef: null,
      planhandlaggare: null,
      kartingenjor: null,
    };

    const defaultUpp = buildSbkUpplysningarData({}, false);
    expect(defaultUpp.consistsOf).toEqual(['- plankarta med bestämmelser']);
    expect(defaultUpp.attached).toEqual(['- planbeskrivning']);
    expect(defaultUpp.pblLine).toContain('standardförfarande');

    const customOpts = {
      lead_text: 'Anpassad ingress för denna detaljplan.',
      genomforandetid_text: 'Genomförandetiden är 5 år efter antagande.',
      planen_bestar_av: '- plankarta med bestämmelser\n- plankarta blad 2',
      till_planen_hor: '- planbeskrivning\n- gestaltningsprogram',
      forfarande: 'utökat förfarande',
      pbl_text: 'Upprättad med utökat förfarande enligt PBL.',
      upplysningar: 'Särskild upplysning om dagvatten.',
    };

    const customUpp = buildSbkUpplysningarData(customOpts, false);
    expect(customUpp.consistsOf).toEqual(['- plankarta med bestämmelser', '- plankarta blad 2']);
    expect(customUpp.attached).toEqual(['- planbeskrivning', '- gestaltningsprogram']);
    expect(customUpp.pblLine).toBe('Upprättad med utökat förfarande enligt PBL.');
    expect(customUpp.extraParagraph).toBe('Särskild upplysning om dagvatten.');

    const formatted = formatProvisions(emptyLayers, meta, 'EPSG:3011');
    const customBlocks = buildSbkProvisionBlocks(formatted, meta, 'boverket_standard', customOpts);
    const sec6Rows = customBlocks.flatMap((b) => b.subgroups).flatMap((sg) => sg.rows);
    expect(sec6Rows.some((r) => r.text === 'Genomförandetiden är 5 år efter antagande.')).toBe(true);

    const stubMeasurer = {
      measureWidthMm: (text: string, sizePt: number) => text.length * sizePt * 0.2,
    };
    const modelDefault = buildSheetModel(
      { layers: emptyLayers, metadata: meta, crs: 'EPSG:3011' },
      false,
      { pageFormat: 'B2', orientation: 'landscape', scale: 500, profileId: 'boverket_standard' },
      {},
      stubMeasurer,
    );
    expect(modelDefault.provisionsLeadLines.join(' ')).toContain(SBK_LEAD_TEXT.slice(0, 30));

    const modelCustom = buildSheetModel(
      { layers: emptyLayers, metadata: meta, crs: 'EPSG:3011' },
      false,
      { pageFormat: 'B2', orientation: 'landscape', scale: 500, profileId: 'boverket_standard' },
      customOpts,
      stubMeasurer,
    );
    expect(modelCustom.provisionsLeadLines.join(' ')).toBe('Anpassad ingress för denna detaljplan.');
    expect(modelCustom.upplysningar.pblLine).toBe('Upprättad med utökat förfarande enligt PBL.');
  });

  it('combines uses in 1 click (B + C -> BC), rejects cross-form combine, toggles secondary off, and passes validator with 0 errors', () => {
    const catalog = BoverketCatalog.load();
    const bItem = createLegendItemFromEntry(catalog.getByCode('DP_KM_B2')!, catalog);
    const cItem = createLegendItemFromEntry(catalog.getByCode('DP_KM_C2')!, catalog);
    const gataItem = createLegendItemFromEntry(catalog.getByCode('DP_AP_Gata')!, catalog);

    const bProps = buildFeaturePropsFromLegendItem(bItem);
    const cProps = buildFeaturePropsFromLegendItem(cItem);
    const gataProps = buildFeaturePropsFromLegendItem(gataItem);

    const graph = new PlanarGraph();
    const ring: Coord2D[] = [
      [0, 0],
      [40, 0],
      [40, 30],
      [0, 30],
      [0, 0],
    ];
    graph.addFace('planomrade', ring, [], {
      plan_uuid: 'plan-1',
      plannamn: 'Kombitest',
      crs_plan: 'EPSG:3011',
      crs_hojd: 'RH 2000',
      genomforandetid_ar: 10,
      huvudmannaskap: 'Kommunalt',
      katalog_release: '7 (20251201)',
    }, 'planomradesgrans');
    graph.addFace('anvandningsomrade', ring, [], bProps, 'anvandningsgrans');

    const ctrl = new DrawController(graph, []);
    ctrl.activateLegendPlacement(
      {
        id: cItem.id,
        title: cItem.beteckning,
        formulering: cItem.formulering,
        targetLayer: 'anvandningsomrade',
        anvandningsform: cItem.anvandningsform,
      },
      cProps,
      'stamp',
    );
    ctrl.setCombineUseMode(true);
    ctrl.pointerMove([20, 15], 0.25);
    expect(ctrl.getDraftState().liveHud?.extraLabel).toContain('Kombinera B + C');

    ctrl.pointerDown([20, 15], 0.25);
    const afterCombine = Array.from(graph.faces.values()).filter((f) => f.layer === 'anvandningsomrade');
    expect(afterCombine).toHaveLength(1);
    expect(afterCombine[0].properties.primar_beteckning).toBe('B');
    expect(afterCombine[0].properties.sekundar_anvandning).toBe('C');
    expect(afterCombine[0].properties.kombinerad_beteckning).toBe('BC');

    const project = graph.exportToPlanProject(
      {
        plan_uuid: '11111111-1111-4111-8111-111111111111',
        kommunkod: '0180',
        kommunnamn: 'Stockholm',
        plannamn: 'Kombitest',
        diarienummer: 'S-Dp 2026-00001',
        aktbeteckning: null,
        lagrum: 'PBL (2010:900)',
        status: 'Påbörjad',
        skede: 'Samråd',
        datum_paborjad: null,
        datum_beslut: null,
        datum_laga_kraft: null,
        genomforandetid_ar: 10,
        huvudmannaskap: 'Kommunalt',
        crs_plan: 'EPSG:3011',
        crs_hojd: 'RH 2000',
        grundkarta_datum: null,
        upprattad_av: null,
        katalog_release: '7 (20251201)',
        stadsdel: null,
        planchef: null,
        planhandlaggare: null,
        kartingenjor: null,
      },
      'EPSG:3011',
    );
    const report = validateDetaljplan(project.layers, 'EPSG:3011', 'test.gpkg', catalog);
    expect(report.error_count, JSON.stringify(report.issues)).toBe(0);
    expect(report.is_valid).toBe(true);

    // Trying to combine Kvartersmark (BC) with Allmän plats (GATA) fails safely without altering BC
    ctrl.activateLegendPlacement(
      {
        id: gataItem.id,
        title: gataItem.beteckning,
        formulering: gataItem.formulering,
        targetLayer: 'anvandningsomrade',
        anvandningsform: gataItem.anvandningsform,
      },
      gataProps,
      'stamp',
    );
    expect(ctrl.getCombineUseMode()).toBe(true);
    ctrl.pointerDown([20, 15], 0.25);
    expect(afterCombine[0].properties.kombinerad_beteckning).toBe('BC');
    expect(ctrl.getDraftState().statusMessage?.kind).toBe('err');

    // Re-select C and click again in combine mode -> uncombines back to B, Undo restores BC
    ctrl.activateLegendPlacement(
      {
        id: cItem.id,
        title: cItem.beteckning,
        formulering: cItem.formulering,
        targetLayer: 'anvandningsomrade',
        anvandningsform: cItem.anvandningsform,
      },
      cProps,
      'stamp',
    );
    ctrl.pointerDown([20, 15], 0.25);
    const afterUncombine = Array.from(graph.faces.values()).filter((f) => f.layer === 'anvandningsomrade');
    expect(afterUncombine[0].properties.kombinerad_beteckning).toBe('B');
    expect(afterUncombine[0].properties.sekundar_anvandning).toBeNull();

    ctrl.undo();
    const afterUndo = Array.from(graph.faces.values()).filter((f) => f.layer === 'anvandningsomrade');
    expect(afterUndo[0].properties.kombinerad_beteckning).toBe('BC');
  });
});

describe('AutoCAD box selection, Mac Backspace/Delete + orphan cleanup, stacked egenskapslinje & extra layers', () => {
  const catalog = BoverketCatalog.load();

  it('supports window vs crossing box selection, Shift+click, Ctrl/Cmd+A, and selection summary', () => {
    const graph = new PlanarGraph();
    const ctrl = new DrawController(graph);

    // Outer planomrade (0..100, 0..100)
    graph.addFace(
      'planomrade',
      [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]],
      [],
      { plan_uuid: 'p1', plannamn: 'Test' },
      'planomradesgrans',
    );
    // Inner face A completely inside [10..30, 10..30]
    const faceA = graph.addFace(
      'egenskapsomrade',
      [[10, 10], [30, 10], [30, 30], [10, 30], [10, 10]],
      [],
      { beteckning: 'h₁', symbol_typ: 'prickmark' },
      'egenskapsgrans',
    );
    // Inner face B at [50..80, 10..30] (partially crossed by box x<=60)
    const faceB = graph.addFace(
      'egenskapsomrade',
      [[50, 10], [80, 10], [80, 30], [50, 30], [50, 10]],
      [],
      { beteckning: 'h₂' },
      'egenskapsgrans',
    );
    const ptInside = graph.addPointFeature('egenskapspunkt', 20, 20, { beteckning: '+10,0' });

    // Window box [5..60, 5..35]: completely encloses faceA + ptInside, but NOT faceB (extends to x=80)
    ctrl.selectInBox([5, 5], [60, 35], 'window');
    expect(ctrl.getSelectedIds()).toContain(faceA);
    expect(ctrl.getSelectedIds()).toContain(ptInside);
    expect(ctrl.getSelectedIds()).not.toContain(faceB);

    // Crossing box [5..60, 5..35]: touches/crosses faceB too
    ctrl.selectInBox([5, 5], [60, 35], 'crossing');
    expect(ctrl.getSelectedIds()).toContain(faceA);
    expect(ctrl.getSelectedIds()).toContain(faceB);
    expect(ctrl.getSelectedIds()).toContain(ptInside);

    const summary = ctrl.getSelectionSummary();
    expect(summary.faces).toBe(2);
    expect(summary.points).toBe(1);
    expect(summary.count).toBeGreaterThanOrEqual(3);

    // Shift+click toggles ptInside OFF while preserving rest
    ctrl.setTool('select');
    ctrl.pointerDown([20, 20], 0.25, { shift: true });
    expect(ctrl.getSelectedIds()).not.toContain(ptInside);
    expect(ctrl.getSelectedIds()).toContain(faceA);

    // Cmd+A / Ctrl+A selects all objects on the drawing plan
    expect(ctrl.handleKey({ key: 'a', metaKey: true })).toBe(true);
    expect(ctrl.getSelectedIds()).toContain(faceA);
    expect(ctrl.getSelectedIds()).toContain(faceB);
    expect(ctrl.getSelectedIds()).toContain(ptInside);
  });

  it('deletes selection via Backspace/Delete with orphan-edge cleanup in 1 Undo step, and keeps Backspace vertex undo while drafting', () => {
    const graph = new PlanarGraph();
    const ctrl = new DrawController(graph);

    // Planomrade 0..100
    graph.addFace(
      'planomrade',
      [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]],
      [],
      { plan_uuid: 'p1', plannamn: 'Städtest' },
      'planomradesgrans',
    );
    // Standalone inner egenskapsomrade (10..30, 10..30) whose edges have standalone roles
    const innerFaceId = graph.addFace(
      'egenskapsomrade',
      [[10, 10], [30, 10], [30, 30], [10, 30], [10, 10]],
      [],
      { symbol_typ: 'prickmark' },
      'egenskapsgrans',
    );
    const innerFace = graph.faces.get(innerFaceId)!;
    const keepLineEdgeId = innerFace.edgeIds[0];
    const keepAdminEdgeId = innerFace.edgeIds[1];
    graph.addEdgeLineProvision(keepLineEdgeId, {
      katalog_uuid: 'u-utfart',
      formulering: 'Utfartsförbud',
      symbol_typ: 'utfartsforbud',
    });
    graph.edges.get(keepAdminEdgeId)!.roles.push('administrativ_grans');

    // Second inner egenskapsomrade (60..80, 60..80) with plain egenskapsgrans edges -> must be auto-cleaned!
    const cleanFaceId = graph.addFace(
      'egenskapsomrade',
      [[60, 60], [80, 60], [80, 80], [60, 80], [60, 60]],
      [],
      { symbol_typ: 'korsmark' },
      'egenskapsgrans',
    );
    const cleanFaceEdgeIds = [...graph.faces.get(cleanFaceId)!.edgeIds];
    const totalEdgesBefore = graph.edges.size;
    const totalNodesBefore = graph.nodes.size;

    // While actively drafting, Backspace removes last drafted point instead of deleting selection
    ctrl.setSelection({ kind: 'face', id: cleanFaceId });
    ctrl.setTool('anvandningsgrans');
    ctrl.pointerDown([40, 40], 0.1);
    ctrl.pointerDown([50, 40], 0.1);
    expect(ctrl.getDraftState().draftPoints).toHaveLength(2);
    expect(ctrl.handleKey({ key: 'Backspace' })).toBe(true);
    expect(ctrl.getDraftState().draftPoints).toHaveLength(1);
    expect(graph.faces.has(cleanFaceId)).toBe(true);

    // Switch back to select (no active draft) -> Backspace deletes both faces; plain edges & nodes are cleaned,
    // while keepLineEdgeId (egenskapslinje) & keepAdminEdgeId (administrativ_grans) remain — all in 1 Undo step!
    ctrl.setTool('select');
    ctrl.setSelectedItems([
      { kind: 'face', id: innerFaceId },
      { kind: 'face', id: cleanFaceId },
    ]);
    expect(ctrl.handleKey({ key: 'Backspace' })).toBe(true);
    expect(graph.faces.has(innerFaceId)).toBe(false);
    expect(graph.faces.has(cleanFaceId)).toBe(false);
    expect(graph.edges.has(keepLineEdgeId)).toBe(true);
    expect(graph.edges.has(keepAdminEdgeId)).toBe(true);
    for (const ceid of cleanFaceEdgeIds) {
      expect(graph.edges.has(ceid)).toBe(false);
    }
    expect(graph.edges.size).toBe(totalEdgesBefore - cleanFaceEdgeIds.length);
    expect(graph.nodes.size).toBeLessThan(totalNodesBefore);

    // Single Undo restores both faces AND all cleaned edges/nodes
    expect(ctrl.undo()).toBe(true);
    expect(graph.faces.has(innerFaceId)).toBe(true);
    expect(graph.faces.has(cleanFaceId)).toBe(true);
    expect(graph.edges.size).toBe(totalEdgesBefore);
    expect(graph.nodes.size).toBe(totalNodesBefore);

    // Delete-tool hover shows red target + live HUD label, and sweep-delete deletes in 1 Undo step
    ctrl.setTool('delete');
    ctrl.pointerMove([20, 20], 0.25);
    const hover = ctrl.getDraftState().hoveredDeleteTarget;
    expect(hover).not.toBeNull();
    expect(hover?.label).toBe('Ta bort: Prickmark');
    expect(ctrl.getDraftState().liveHud?.extraLabel).toBe('Ta bort: Prickmark');

    const swept = ctrl.deleteInBox([58, 58], [82, 82]);
    expect(swept).toBeGreaterThanOrEqual(1);
    expect(graph.faces.has(cleanFaceId)).toBe(false);
    expect(ctrl.undo()).toBe(true);
    expect(graph.faces.has(cleanFaceId)).toBe(true);
  });

  it('stacks multiple egenskapslinje provisions on the same edge, toggles individually, and roundtrips cleanly', () => {
    const graph = new PlanarGraph();
    const ctrl = new DrawController(graph);

    const edgeIds = graph.addEdge([[0, 0], [40, 0]], ['egenskapsgrans']);
    const edgeId = edgeIds[0];

    const utfart = catalog.getByCode('DP_KM_Eg_StangselUtfart_Utfart_UtfartForbud')!;
    const stangsel = catalog.getByCode('DP_KM_Eg_StangselUtfart_Stangsel_Stangsel')!;
    const utfItem = createLegendItemFromEntry(utfart, catalog);
    const stgItem = createLegendItemFromEntry(stangsel, catalog);

    ctrl.activateLegendPlacement(
      {
        id: utfItem.id,
        title: 'Utfartsförbud',
        formulering: utfItem.formulering,
        targetLayer: 'egenskapslinje',
        anvandningsform: utfItem.anvandningsform,
      },
      buildFeaturePropsFromLegendItem(utfItem),
    );
    ctrl.pointerDown([20, 0], 0.25);
    expect(graph.getEdgeLineProvisions(edgeId)).toHaveLength(1);

    ctrl.activateLegendPlacement(
      {
        id: stgItem.id,
        title: 'Stängsel',
        formulering: stgItem.formulering,
        targetLayer: 'egenskapslinje',
        anvandningsform: stgItem.anvandningsform,
      },
      buildFeaturePropsFromLegendItem(stgItem),
    );
    ctrl.pointerDown([20, 0], 0.25);

    const stacked = graph.getEdgeLineProvisions(edgeId);
    expect(stacked).toHaveLength(2);
    expect(stacked.map((s) => s.symbol_typ)).toEqual(['utfartsforbud', 'stangsel']);

    // Export outputs 2 egenskapslinje features and rebuild preserves both stacked on 1 edge
    const proj = graph.exportToPlanProject(null, 'EPSG:3011');
    expect(proj.layers.egenskapslinje).toHaveLength(2);
    const rebuilt = PlanarGraph.buildFromPlanProject(proj);
    const rebuiltEdge = Array.from(rebuilt.edges.values())[0];
    expect(rebuilt.getEdgeLineProvisions(rebuiltEdge.id)).toHaveLength(2);

    // Clicking Stängsel again toggles ONLY Stängsel off while keeping Utfartsförbud!
    ctrl.pointerDown([20, 0], 0.25);
    const remaining = graph.getEdgeLineProvisions(edgeId);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].symbol_typ).toBe('utfartsforbud');
  });

  it('supports administrativ_grans, sekundar_egenskapsgrans, illustration_linje, and illustration_text while excluding illustration_* from NGP export', () => {
    const graph = new PlanarGraph();
    const ctrl = new DrawController(graph);

    // Base valid planomrade + B
    const bItem = createLegendItemFromEntry(catalog.getByCode('DP_KM_B2')!, catalog);
    graph.addFace(
      'planomrade',
      [[0, 0], [50, 0], [50, 40], [0, 40], [0, 0]],
      [],
      {
        plan_uuid: '11111111-1111-4111-8111-111111111111',
        plannamn: 'Extralager',
        crs_plan: 'EPSG:3011',
        crs_hojd: 'RH 2000',
        katalog_release: '7 (20251201)',
      },
      'planomradesgrans',
    );
    graph.addFace(
      'anvandningsomrade',
      [[0, 0], [50, 0], [50, 40], [0, 40], [0, 0]],
      [],
      buildFeaturePropsFromLegendItem(bItem),
      'anvandningsgrans',
    );

    // 1. Sekundär egenskapsgräns
    ctrl.setTool('sekundar_egenskapsgrans');
    ctrl.pointerDown([10, 5], 0.1);
    ctrl.pointerDown([10, 35], 0.1);
    expect(ctrl.confirmDraft()).toBe(true);
    expect(Array.from(graph.edges.values()).some((e) => e.roles.includes('sekundar_egenskapsgrans'))).toBe(true);

    // 2. Administrativ gräns with note
    ctrl.setTool('administrativ_grans');
    ctrl.setDefaultAdminLineProps({ anteckning: 'Genomförandetid 5 år' });
    ctrl.pointerDown([25, 0], 0.1);
    ctrl.pointerDown([25, 40], 0.1);
    expect(ctrl.confirmDraft()).toBe(true);
    const admEdge = Array.from(graph.edges.values()).find((e) => e.roles.includes('administrativ_grans'));
    expect(admEdge).toBeDefined();
    expect(admEdge?.properties.anteckning).toBe('Genomförandetid 5 år');

    // 3. Free illustration_linje
    ctrl.setTool('illustration_linje');
    ctrl.pointerDown([5, 20], 0.1);
    ctrl.pointerDown([45, 20], 0.1);
    expect(ctrl.confirmDraft()).toBe(true);
    expect(graph.getIllustrationLines()).toHaveLength(1);

    // 4. Illustration_text with configurable size & rotation, movable & deletable
    ctrl.setTool('illustration_text');
    ctrl.setIllustrationTextConfig({ text: 'Befintlig gångväg', fontSizePt: 14, rotationDeg: 30 });
    ctrl.pointerDown([25, 22], 0.1);
    const illPt = Array.from(graph.points.values()).find((p) => p.layer === 'illustration_punkt');
    expect(illPt).toBeDefined();
    expect(illPt?.properties.label).toBe('Befintlig gångväg');
    expect(illPt?.properties.font_size_pt).toBe(14);
    expect(illPt?.properties.rotation_deg).toBe(30);

    // Move illustration text
    expect(ctrl.movePointInHistory(illPt!.id, 28, 25)).toBe(true);
    expect(graph.points.get(illPt!.id)?.x).toBe(28);

    // Export to PlanProject & NGP: illustration_* MUST be excluded from NGP v4.1!
    const project = graph.exportToPlanProject(
      {
        plan_uuid: '11111111-1111-4111-8111-111111111111',
        kommunkod: '0180',
        kommunnamn: 'Stockholm',
        plannamn: 'Extralager',
        diarienummer: 'S-Dp 2026-00099',
        aktbeteckning: null,
        lagrum: 'PBL (2010:900)',
        status: 'Påbörjad',
        skede: 'Samråd',
        datum_paborjad: null,
        datum_beslut: null,
        datum_laga_kraft: null,
        genomforandetid_ar: 10,
        huvudmannaskap: 'Kommunalt',
        crs_plan: 'EPSG:3011',
        crs_hojd: 'RH 2000',
        grundkarta_datum: null,
        upprattad_av: null,
        katalog_release: '7 (20251201)',
        stadsdel: null,
        planchef: null,
        planhandlaggare: null,
        kartingenjor: null,
      },
      'EPSG:3011',
    );
    expect(project.layers.illustration_linje).toHaveLength(1);
    expect(project.layers.illustration_punkt).toHaveLength(1);

    const ngp = exportDetaljplanNgpV4(project.layers, project.metadata, {
      sourceCrs: 'EPSG:3011',
      targetCrs: 'EPSG:3011',
      catalog,
    });
    const serialized = JSON.stringify(ngp);
    expect(serialized).not.toContain('Befintlig gångväg');
    expect(serialized).not.toContain('illustration_linje');
    expect(serialized).not.toContain('illustration_text');

    // Delete illustration_text via Delete key
    ctrl.setTool('select');
    ctrl.setSelection({ kind: 'point', id: illPt!.id });
    expect(ctrl.handleKey({ key: 'Delete' })).toBe(true);
    expect(Array.from(graph.points.values()).filter((p) => p.layer === 'illustration_punkt')).toHaveLength(0);
  });

  it('previewMagicFill bridges small interior gaps inside a closed use polygon and flags wider interior loose ends', () => {
    const graph = new PlanarGraph();
    graph.addFace(
      'anvandningsomrade',
      [
        [0, 0],
        [40, 0],
        [40, 20],
        [0, 20],
        [0, 0],
      ],
      [],
      { beteckning: 'B', objekt_uuid: 'u-b' },
      'anvandningsgrans',
    );

    // Interior divider at x=15 with a 0.12 m gap at top (y=19.88 instead of 20)
    graph.addEdge([[15, 0], [15, 19.88]], ['egenskapsgrans'], {}, { snapTolM: 0.001 });
    const bridged = previewMagicFill(graph, [8, 10], 'egenskapsomrade', 0.01);
    expect(bridged.ok).toBe(true);
    if (bridged.ok) {
      expect(bridged.areaM2).toBeCloseTo(300, 0);
      expect(bridged.bridgedGaps.length).toBeGreaterThan(0);
    }

    // Add a wider unbridgeable 2 m dangling divider at x=30 inside the right cell
    graph.addEdge([[30, 0], [30, 18]], ['egenskapsgrans'], {}, { snapTolM: 0.001 });
    const withLoose = previewMagicFill(graph, [35, 10], 'egenskapsomrade', 0.01);
    expect(withLoose.ok).toBe(true);
    if (withLoose.ok) {
      expect(withLoose.areaM2).toBeCloseTo(500, 0);
      expect(withLoose.interiorLooseEnds?.length ?? 0).toBeGreaterThan(0);
    }
  });

  it('supports EgenskapsBoundaryFilter (all / primary / secondary) in Magic Fill and DrawController', () => {
    const graph = new PlanarGraph();
    graph.addFace(
      'anvandningsomrade',
      [
        [0, 0],
        [30, 0],
        [30, 10],
        [0, 10],
        [0, 0],
      ],
      [],
      { beteckning: 'BC', objekt_uuid: 'u-bc' },
      'anvandningsgrans',
    );
    graph.addEdge([[10, 0], [10, 10]], ['egenskapsgrans'], {}, { snapTolM: 0.001 });
    graph.addEdge([[20, 0], [20, 10]], ['sekundar_egenskapsgrans'], {}, { snapTolM: 0.001 });

    // 'all' stops at both x=10 and x=20 => center strip [10..20] = 100 m²
    const pAll = previewMagicFill(graph, [15, 5], 'egenskapsomrade', 0.01, { boundaryFilter: 'all' });
    expect(pAll.ok).toBe(true);
    if (pAll.ok) expect(pAll.areaM2).toBeCloseTo(100, 1);

    // 'primary' ignores x=20 (+) => [10..30] = 200 m²
    const pPrimary = previewMagicFill(graph, [15, 5], 'egenskapsomrade', 0.01, {
      boundaryFilter: 'primary',
    });
    expect(pPrimary.ok).toBe(true);
    if (pPrimary.ok) expect(pPrimary.areaM2).toBeCloseTo(200, 1);

    // 'secondary' ignores x=10 (- - -) => [0..20] = 200 m²
    const pSec = previewMagicFill(graph, [15, 5], 'egenskapsomrade', 0.01, {
      boundaryFilter: 'secondary',
    });
    expect(pSec.ok).toBe(true);
    if (pSec.ok) expect(pSec.areaM2).toBeCloseTo(200, 1);

    // DrawController state & live HUD reflects boundary filter
    const ctrl = new DrawController(graph);
    ctrl.activateLegendPlacement(
      {
        id: 'eg-prick',
        title: 'Prickmark',
        formulering: 'Marken får inte förses med byggnad.',
        targetLayer: 'egenskapsomrade',
        anvandningsform: 'Kvartersmark',
      },
      { symbol_typ: 'prickmark', formulering: 'Marken får inte förses med byggnad.' },
      'stamp',
    );
    ctrl.setEgenskapsBoundaryFilter('primary');
    expect(ctrl.getEgenskapsBoundaryFilter()).toBe('primary');
    ctrl.pointerMove([15, 5], 0.25);
    const hoverPreview = ctrl.getDraftState().magicFillPreview;
    expect(hoverPreview?.ok).toBe(true);
    if (hoverPreview?.ok) {
      expect(hoverPreview.areaM2).toBeCloseTo(200, 1);
    }
  });
});
