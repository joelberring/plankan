import { describe, expect, it } from 'vitest';
import { isQgisPythonAvailable, pyInspectGpkgBytes } from '../helpers/gpkgPyBridge';
import {
  DETALJPLAN_LAYER_ORDER,
  exportGpkg,
  loadGpkg,
  type GpkgDocument,
  type GpkgLayer,
} from '../../src/io/gpkg';
import type { WkbGeometry } from '../../src/io/wkb';
import {
  BoverketCatalog,
  DETALJPLAN_LAYER_NAMES,
  LAYER_SPECS,
  PlanarGraph,
  buildSnapIndex,
  commitMagicFill,
  computeSmartGuideSnap,
  dist2D,
  findBestSnap,
  parallelOffsetPolyline,
  parseCadNumericInput,
  pointToSegmentDist,
  previewMagicFill,
  resolveCrsInfo,
  validateDetaljplan,
  type Coord2D,
  type PlanMetadata,
  type PlanProject,
} from '../../src/engine';
import { DrawController } from '../../src/ui/tools/drawController';

function planProjectToGpkgDoc(project: PlanProject): GpkgDocument {
  const crsInfo = resolveCrsInfo(project.crs);
  const layers: Record<string, GpkgLayer> = {};

  for (const layerName of DETALJPLAN_LAYER_NAMES) {
    const spec = LAYER_SPECS[layerName];
    const isSpatial = spec.geometryType !== null;
    layers[layerName] = {
      tableName: layerName,
      dataType: isSpatial ? 'features' : 'attributes',
      identifier: layerName,
      description: `Plankarta layer ${layerName}`,
      srsId: isSpatial ? crsInfo.epsgCode : null,
      geometryColumn: isSpatial ? 'geom' : null,
      geometryTypeName: spec.geometryType,
      hasZ: spec.hasZ,
      hasM: false,
      minX: null,
      minY: null,
      maxX: null,
      maxY: null,
      pkColumn: 'fid',
      columns: spec.fields.map((f) => ({
        name: f.name,
        sqlType: f.sqlType,
        notNull: false,
        defaultValue: f.defaultValue as string | number | null,
        primaryKey: false,
      })),
      features: project.layers[layerName].map((f, idx) => ({
        fid: f.fid ?? idx + 1,
        geometry: f.geometry as WkbGeometry | null,
        properties: Object.fromEntries(
          Object.entries(f.properties).map(([k, v]) => [
            k,
            typeof v === 'boolean' ? (v ? 1 : 0) : v,
          ]),
        ),
      })),
    };
  }

  return {
    applicationId: 1196444487,
    userVersion: 10300,
    srsList: [
      {
        srsName: crsInfo.name,
        srsId: crsInfo.epsgCode,
        organization: 'EPSG',
        organizationCoordsysId: crsInfo.epsgCode,
        definition: crsInfo.wkt,
        description: null,
      },
    ],
    layers,
    layerOrder: [...DETALJPLAN_LAYER_ORDER],
  };
}

describe('F4 CAD Precision, 9 Snap Modes & Planar Topology', () => {
  it('draws 23.47 m x 15.03 m rectangle from typed SWEREF coord within ±0.0001 m', () => {
    const ctrl = new DrawController();
    ctrl.setTool('rect_3click');
    ctrl.setRectTargetLayer('planomrade');

    expect(ctrl.submitNumericInput('N 6582378,91 E 142345,67').ok).toBe(true);
    expect(ctrl.submitNumericInput('23,47 < 0').ok).toBe(true);
    expect(ctrl.submitNumericInput('15,03 < 90').ok).toBe(true);

    const faces = Array.from(ctrl.graph.faces.values());
    expect(faces.length).toBe(1);
    const outer = faces[0].outer;
    const xs = outer.map((p) => p[0]);
    const ys = outer.map((p) => p[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);

    expect(Math.abs(minX - 142345.67)).toBeLessThanOrEqual(0.0001);
    expect(Math.abs(minY - 6582378.91)).toBeLessThanOrEqual(0.0001);
    expect(Math.abs(maxX - (142345.67 + 23.47))).toBeLessThanOrEqual(0.0001);
    expect(Math.abs(maxY - (6582378.91 + 15.03))).toBeLessThanOrEqual(0.0001);

    // Also verify @dx;dy and gon numeric input parsing
    const rel = parseCadNumericInput('@23,47;-15,03', [142345.67, 6582378.91]);
    expect(rel.ok).toBe(true);
    if (rel.ok) {
      expect(Math.abs(rel.point[0] - 142369.14)).toBeLessThanOrEqual(0.0001);
      expect(Math.abs(rel.point[1] - 6582363.88)).toBeLessThanOrEqual(0.0001);
    }
    const gon = parseCadNumericInput('15,03 < 100g', [142345.67, 6582378.91], 0, 'gon');
    expect(gon.ok).toBe(true);
    if (gon.ok) {
      expect(Math.abs(gon.point[0] - 142345.67)).toBeLessThanOrEqual(0.0001);
      expect(Math.abs(gon.point[1] - (6582378.91 + 15.03))).toBeLessThanOrEqual(0.0001);
    }
  });

  it('offsets polyline parallel by 4.50 m within ±0.0001 m', () => {
    const src: Coord2D[] = [
      [142350.0, 6582400.0],
      [142380.0, 6582440.0],
      [142420.0, 6582440.0],
    ];
    const leftOffset = parallelOffsetPolyline(src, 4.5, 'left');
    const rightOffset = parallelOffsetPolyline(src, 4.5, [142390.0, 6582420.0]);

    expect(leftOffset.length).toBe(3);
    expect(rightOffset.length).toBe(3);

    for (let i = 0; i < src.length - 1; i += 1) {
      const midLeft: Coord2D = [
        0.5 * (leftOffset[i][0] + leftOffset[i + 1][0]),
        0.5 * (leftOffset[i][1] + leftOffset[i + 1][1]),
      ];
      const dLeft = pointToSegmentDist(
        midLeft[0],
        midLeft[1],
        src[i][0],
        src[i][1],
        src[i + 1][0],
        src[i + 1][1],
      ).dist;
      expect(Math.abs(dLeft - 4.5)).toBeLessThanOrEqual(0.0001);

      const midRight: Coord2D = [
        0.5 * (rightOffset[i][0] + rightOffset[i + 1][0]),
        0.5 * (rightOffset[i][1] + rightOffset[i + 1][1]),
      ];
      const dRight = pointToSegmentDist(
        midRight[0],
        midRight[1],
        src[i][0],
        src[i][1],
        src[i + 1][0],
        src[i + 1][1],
      ).dist;
      expect(Math.abs(dRight - 4.5)).toBeLessThanOrEqual(0.0001);
    }
  });

  it('supports all 9 snap modes individually + smart guides and exact float64 vertex copy', () => {
    const graph = new PlanarGraph();
    // Open L-shape edge: endpoints (100, 100) and (130, 110), interior vertex (120, 100)
    graph.addEdge(
      [
        [100.0, 100.0],
        [120.0, 100.0],
        [130.0, 110.0],
      ],
      ['egenskapslinje'],
    );
    // Crossing edge for intersection snap: (110, 90) -> (110, 120) intersects y=100 at (110, 100)
    graph.addEdge(
      [
        [110.0, 90.0],
        [110.0, 120.0],
      ],
      ['anvandningsgrans'],
    );
    // Exact sub-millimeter float64 vertex for exact copy assertion
    const exactPt: Coord2D = [142345.123456789, 6582389.987654321];
    graph.addEdge([exactPt, [142360.0, 6582389.987654321]], ['egenskapsgrans']);

    const idx = buildSnapIndex(graph);

    // 1. vertex + exact float64 identity
    const vHit = findBestSnap(idx, {
      cursor: [142345.128, 6582389.982],
      pickToleranceM: 0.5,
      enabledModes: ['vertex'],
    });
    expect(vHit?.mode).toBe('vertex');
    expect(vHit?.at[0]).toBe(exactPt[0]);
    expect(vHit?.at[1]).toBe(exactPt[1]);

    // 2. endpoint (open end at (130, 110))
    const epHit = findBestSnap(idx, {
      cursor: [130.1, 110.1],
      pickToleranceM: 0.5,
      enabledModes: ['endpoint'],
    });
    expect(epHit?.mode).toBe('endpoint');
    expect(epHit?.at).toEqual([130, 110]);

    // 3. midpoint (midpoint of (120, 100)->(130, 110) is (125, 105))
    const midHit = findBestSnap(idx, {
      cursor: [125.05, 104.95],
      pickToleranceM: 0.5,
      enabledModes: ['midpoint'],
    });
    expect(midHit?.mode).toBe('midpoint');
    expect(midHit?.at).toEqual([125, 105]);

    // 4. intersection ((110, 100))
    const intHit = findBestSnap(idx, {
      cursor: [110.08, 100.06],
      pickToleranceM: 0.5,
      enabledModes: ['intersection'],
    });
    expect(intHit?.mode).toBe('intersection');
    expect(Math.abs((intHit?.at[0] ?? 0) - 110)).toBeLessThan(1e-9);
    expect(Math.abs((intHit?.at[1] ?? 0) - 100)).toBeLessThan(1e-9);

    // 5. nearest (along segment (100,100)->(110,100))
    const nearHit = findBestSnap(idx, {
      cursor: [104.25, 100.2],
      pickToleranceM: 0.5,
      enabledModes: ['nearest'],
    });
    expect(nearHit?.mode).toBe('nearest');
    expect(Math.abs((nearHit?.at[0] ?? 0) - 104.25)).toBeLessThan(1e-9);
    expect(Math.abs((nearHit?.at[1] ?? 0) - 100.0)).toBeLessThan(1e-9);

    // 6. perpendicular (from anchor (105, 120) perpendicular to y=100 at (105, 100))
    const perpHit = findBestSnap(idx, {
      cursor: [105.1, 100.1],
      pickToleranceM: 0.5,
      enabledModes: ['perpendicular'],
      anchor: [105, 120],
    });
    expect(perpHit?.mode).toBe('perpendicular');
    expect(Math.abs((perpHit?.at[0] ?? 0) - 105)).toBeLessThan(1e-9);
    expect(Math.abs((perpHit?.at[1] ?? 0) - 100)).toBeLessThan(1e-9);
    expect(perpHit?.guideLine).toBeDefined();

    // 7. parallel (from anchor (100, 120), cursor moving roughly horizontal parallel to (100,100)->(120,100))
    const parHit = findBestSnap(idx, {
      cursor: [118.0, 120.2],
      pickToleranceM: 0.5,
      enabledModes: ['parallel'],
      anchor: [100, 120],
    });
    expect(parHit?.mode).toBe('parallel');
    expect(Math.abs((parHit?.at[1] ?? 0) - 120)).toBeLessThan(1e-9);
    expect(parHit?.guideLine).toBeDefined();

    // 8. extension (along open endpoint (130, 110) extending 45° ray toward (135, 115))
    const extHit = findBestSnap(idx, {
      cursor: [134.9, 115.1],
      pickToleranceM: 0.5,
      enabledModes: ['extension'],
    });
    expect(extHit?.mode).toBe('extension');
    expect(Math.abs((extHit?.at[0] ?? 0) - 135)).toBeLessThan(1e-6);
    expect(Math.abs((extHit?.at[1] ?? 0) - 135 + 20)).toBeLessThan(1e-6);
    expect(extHit?.guideLine).toBeDefined();

    // 9. grid (1.0 m grid near (102.1, 107.9))
    const gridHit = findBestSnap(idx, {
      cursor: [102.1, 107.9],
      pickToleranceM: 0.5,
      enabledModes: ['grid'],
      gridStepM: 1.0,
    });
    expect(gridHit?.mode).toBe('grid');
    expect(gridHit?.at).toEqual([102, 108]);

    // Smart guides (parallel & align_vertex)
    const sg = computeSmartGuideSnap({
      anchorXy: [100, 120],
      cursorXy: [119.9, 120.2],
      referenceSegments: [[[100, 100], [120, 100]]],
      referenceVertices: [[120, 100]],
      alignToleranceM: 0.5,
    });
    expect(sg.kind).toBe('align_vertex');
    expect(sg.snappedXy).toEqual([120, 120]);
    expect(sg.guideLines.length).toBeGreaterThan(0);
    expect(sg.alignLines.length).toBe(1);
  });

  it('splits existing shared edge on nearest snap, shares edge via Fyll yta, and moves shared vertex for both neighbors simultaneously', () => {
    const graph = new PlanarGraph();

    // Planomrade 140m x 110m (SWEREF 99 18 00 coordinates)
    const x0 = 142330.0;
    const y0 = 6582345.0;
    const x1 = 142470.0;
    const y1 = 6582455.0;
    const xMid = 142400.0;

    graph.addEdge(
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
        [x0, y0],
      ],
      ['planomradesgrans'],
    );

    const planFill = commitMagicFill(
      graph,
      [142400, 6582400],
      'planomrade',
      { plan_uuid: '11111111-1111-4111-8111-111111111111' },
      0.01,
    );
    expect(planFill.ok).toBe(true);

    // Dividing line across planomrade at x = xMid
    graph.addEdge(
      [
        [xMid, y0],
        [xMid, y1],
      ],
      ['anvandningsgrans'],
    );

    // Fyll yta on west (B) and east (GATA)
    const westRes = commitMagicFill(
      graph,
      [142365, 6582400],
      'anvandningsomrade',
      {
        objekt_uuid: '22222222-2222-4222-8222-222222222222',
        anvandningsform: 'Kvartersmark',
        primar_beteckning: 'B',
        kombinerad_beteckning: 'B',
        katalog_uuid: 'f9e056a6-cda8-4b92-a15d-dc70d61dfa36',
        bestammelsekod: 'DP_KM_B2',
        formulering: 'Bostäder',
        farg_namn: 'Gul',
      },
      0.01,
    );
    const eastRes = commitMagicFill(
      graph,
      [142435, 6582400],
      'anvandningsomrade',
      {
        objekt_uuid: '33333333-3333-4333-8333-333333333333',
        anvandningsform: 'Allmän plats',
        primar_beteckning: 'GATA',
        kombinerad_beteckning: 'GATA',
        katalog_uuid: '7f46c19a-343d-433e-9ff8-59679eed36d8',
        bestammelsekod: 'DP_AP_Gata',
        formulering: 'Gata',
        farg_namn: 'Ljusgrå',
      },
      0.01,
    );
    expect(westRes.ok).toBe(true);
    expect(eastRes.ok).toBe(true);
    if (!westRes.ok || !eastRes.ok) return;

    const westFace = graph.faces.get(westRes.faceId)!;
    const eastFace = graph.faces.get(eastRes.faceId)!;
    const sharedEdges = westFace.edgeIds.filter((id) => eastFace.edgeIds.includes(id));
    expect(sharedEdges.length).toBeGreaterThanOrEqual(1);

    // Nearest snap onto the shared edge at (xMid, 6582400): add a line ending on the shared edge
    const idxBefore = buildSnapIndex(graph);
    const near = findBestSnap(idxBefore, {
      cursor: [xMid + 0.02, 6582400.0],
      pickToleranceM: 0.2,
      enabledModes: ['nearest'],
    });
    expect(near?.mode).toBe('nearest');
    expect(near?.at[0]).toBe(xMid);
    expect(near?.at[1]).toBe(6582400.0);

    graph.addEdge([[142360, 6582400], near!.at], ['egenskapsgrans']);

    // Verify both adjacent faces now contain the split vertex (xMid, 6582400) — zero T-junction
    const hasSplitPt = (ring: readonly Coord2D[]): boolean =>
      ring.some((p) => dist2D(p[0], p[1], xMid, 6582400) < 1e-9);
    expect(hasSplitPt(westFace.outer)).toBe(true);
    expect(hasSplitPt(eastFace.outer)).toBe(true);

    // Move the newly created shared node by (+7.25, -3.50) and verify both neighbor faces update together
    const splitNode = graph.findNodeNear(xMid, 6582400, 1e-6);
    expect(splitNode).not.toBeNull();
    const movedX = xMid + 7.25;
    const movedY = 6582400.0 - 3.5;
    expect(graph.moveNode(splitNode!.id, movedX, movedY)).toBe(true);

    const hasMovedPt = (ring: readonly Coord2D[]): boolean =>
      ring.some((p) => p[0] === movedX && p[1] === movedY);
    expect(hasMovedPt(westFace.outer)).toBe(true);
    expect(hasMovedPt(eastFace.outer)).toBe(true);

    // Preview magic fill on a boundary with > 0.01 m open gap rejects with openGaps diagnostic
    const gapGraph = new PlanarGraph();
    gapGraph.addEdge(
      [
        [0, 0],
        [20, 0],
        [20, 20],
        [0, 20],
        [0, 0.25],
      ],
      ['planomradesgrans'],
    );
    const badPreview = previewMagicFill(gapGraph, [10, 10], 'planomrade', 0.01);
    expect(badPreview.ok).toBe(false);
    if (!badPreview.ok) {
      expect(badPreview.looseEnds.length).toBeGreaterThanOrEqual(2);
    }
  });

  it.skipIf(!isQgisPythonAvailable())('exports drawn plan to .gpkg and validates lossless float64 coordinates + is_valid=true in python-qgis-ltr.bat', async () => {
    const ctrl = new DrawController();
    const x0 = 142330.125;
    const y0 = 6582345.375;
    const x1 = 142470.625;
    const y1 = 6582455.875;
    const xMid = 142400.25;

    // 1. Draw planomradesgrans & Fyll yta planomrade
    ctrl.setTool('planomradesgrans');
    ctrl.graph.addEdge(
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
        [x0, y0],
      ],
      ['planomradesgrans'],
    );

    const meta: PlanMetadata = {
      plan_uuid: '99999999-9999-4999-8999-999999999999',
      kommunkod: '0180',
      kommunnamn: 'Stockholms stad',
      plannamn: 'Detaljplan för Testkvarteret CAD',
      diarienummer: '2026-99901',
      aktbeteckning: '0180K-P2026/99',
      lagrum: 'PBL (2010:900)',
      status: 'Pågående',
      skede: 'Samråd',
      datum_paborjad: '2026-03-01',
      datum_beslut: '2026-05-01',
      datum_laga_kraft: null,
      genomforandetid_ar: 10,
      huvudmannaskap: 'Kommunalt',
      crs_plan: 'EPSG:3011',
      crs_hojd: 'RH 2000',
      grundkarta_datum: '2026-02-15',
      upprattad_av: 'Stadsbyggnadskontoret',
      katalog_release: '7 (20251201)',
      stadsdel: null,
      planchef: null,
      planhandlaggare: null,
      kartingenjor: null,
    };

    ctrl.setTargetFillLayer('planomrade');
    expect(ctrl.commitMagicFillAt([142400, 6582400], { ...meta }).ok).toBe(true);

    // 2. Dividing line + two anvandningsomrade (B + GATA)
    ctrl.graph.addEdge(
      [
        [xMid, y0],
        [xMid, y1],
      ],
      ['anvandningsgrans'],
    );
    ctrl.setTargetFillLayer('anvandningsomrade');
    expect(
      ctrl.commitMagicFillAt([142365, 6582400], {
        objekt_uuid: 'aaaa1111-1111-4111-8111-111111111111',
        anvandningsform: 'Kvartersmark',
        primar_beteckning: 'B',
        kombinerad_beteckning: 'B',
        katalog_uuid: 'f9e056a6-cda8-4b92-a15d-dc70d61dfa36',
        bestammelsekod: 'DP_KM_B2',
        formulering: 'Bostäder',
        farg_namn: 'Gul',
      }).ok,
    ).toBe(true);
    expect(
      ctrl.commitMagicFillAt([142435, 6582400], {
        objekt_uuid: 'bbbb2222-2222-4222-8222-222222222222',
        anvandningsform: 'Allmän plats',
        primar_beteckning: 'GATA',
        kombinerad_beteckning: 'GATA',
        katalog_uuid: '7f46c19a-343d-433e-9ff8-59679eed36d8',
        bestammelsekod: 'DP_AP_Gata',
        formulering: 'Gata',
        farg_namn: 'Ljusgrå',
      }).ok,
    ).toBe(true);

    // 3. Egenskapsomrade (h₁) inside B + geometry-less administrativ_bestammelse (a₁)
    const egOuter: Coord2D[] = [
      [142340.1234, 6582360.5678],
      [142390.1234, 6582360.5678],
      [142390.1234, 6582430.5678],
      [142340.1234, 6582430.5678],
      [142340.1234, 6582360.5678],
    ];
    ctrl.graph.addFace(
      'egenskapsomrade',
      egOuter,
      [],
      {
        objekt_uuid: 'cccc3333-3333-4333-8333-333333333333',
        anvandningsform: 'Kvartersmark',
        kategori: 'Höjd på byggnadsverk',
        beteckning: 'h₁',
        katalog_uuid: 'ee5f8de3-89b0-479a-a5cb-7439d40623e8',
        bestammelsekod: 'DP_KM_Eg_Hojd_HogstaHojd_Nockhojd',
        formulering: 'Högsta nockhöjd är 16,5 meter.',
        symbol_typ: 'ingen',
        sekundar_grans: 0,
        parameter_json: null,
      },
      'egenskapsgrans',
    );

    ctrl.graph.addAdminFeature(
      {
        objekt_uuid: 'dddd4444-4444-4444-8444-444444444444',
        anvandningsform: 'Kvartersmark',
        kategori: 'Utökad bygglovsplikt',
        beteckning: 'a₁',
        katalog_uuid: '832d702d-e110-4b8d-ab87-07478a2de018',
        bestammelsekod: 'DP_KM_Eg_UtokadLovplikt_UtokadeKrav_Bygglov',
        formulering: 'Bygglov krävs även för plank och mur högre än 1,2 meter mot gata.',
        galler_hela_planomradet: 1,
        parameter_json: null,
      },
      null,
    );

    const project = ctrl.graph.exportToPlanProject(meta, 'EPSG:3011');
    const catalog = BoverketCatalog.load();
    const tsReport = validateDetaljplan(project.layers, 'EPSG:3011', 'f4_cad.gpkg', catalog);
    expect(tsReport.error_count, JSON.stringify(tsReport.issues)).toBe(0);
    expect(tsReport.is_valid).toBe(true);

    const gpkgBytes = await exportGpkg(planProjectToGpkgDoc(project));
    const reloaded = await loadGpkg(gpkgBytes);
    expect(reloaded.layers.anvandningsomrade.features.length).toBe(2);
    expect(reloaded.layers.egenskapsomrade.features.length).toBe(1);
    expect(reloaded.layers.administrativ_bestammelse.features.length).toBe(1);

    // Verify in QGIS Python (read_features + validate_detaljplan) & exact float64 coords
    const pyCheck = pyInspectGpkgBytes(gpkgBytes);
    expect(pyCheck.validation.error_count, JSON.stringify(pyCheck.validation.issues)).toBe(0);
    expect(pyCheck.validation.is_valid).toBe(true);
    expect(pyCheck.layerCounts.planomrade).toBe(1);
    expect(pyCheck.layerCounts.anvandningsomrade).toBe(2);
    expect(pyCheck.layerCounts.egenskapsomrade).toBe(1);
    expect(pyCheck.layerCounts.administrativ_bestammelse).toBe(1);
    expect(pyCheck.layerCounts.planbestammelser).toBe(4);

    // Confirm exact sub-millimeter float64 coordinates survived TS -> GPKG -> Python Shapely
    const pyEgGeom = pyCheck.layers.egenskapsomrade[0].geometry;
    expect(pyEgGeom?.type).toBe('MultiPolygon');
    if (pyEgGeom?.type === 'MultiPolygon') {
      const pyRing: Coord2D[] = pyEgGeom.coordinates[0][0].map((c) => [c[0], c[1]]);
      for (const [ex, ey] of egOuter) {
        const matched = pyRing.some(
          ([px, py]) => Math.abs(px - ex) <= 1e-12 && Math.abs(py - ey) <= 1e-12,
        );
        expect(matched, `Exact float64 coord [${ex}, ${ey}] preserved`).toBe(true);
      }
    }
  });
});
