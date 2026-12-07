import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  applyProvisionToCell,
  BoverketCatalog,
  build3dEnvelope,
  findInteriorPointInFace,
  findNearestCadFeature,
  getOverlappingFacesAtPoint,
  getOverlappingFacesForFace,
  inferEgenskapSymbol,
  inspectCellProvisions,
  PlanarGraph,
  validateDetaljplan,
  type Coord2D,
  type EngineFeature,
} from '../../src/engine';
import { parseDxfToGrundkarta } from '../../src/io/dxf';
import {
  buildFeaturePropsFromLegendItem,
  createDefaultStarterLegend,
  createLegendItemFromEntry,
  legendItemDisplayTitle,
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
});
