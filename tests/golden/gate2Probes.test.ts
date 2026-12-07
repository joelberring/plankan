import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'fflate';
import polygonClipping from 'polygon-clipping';
import { describe, expect, it } from 'vitest';
import {
  BoverketCatalog,
  CATALOG_ATTRIBUTION,
  PlanarGraph,
  bufferPolygon2D,
  build3dEnvelope,
  commitMagicFill,
  computeSolarPositionStockholm,
  computeVectorShadows,
  computeVolumeKeyFigures,
  computeVolumeSceneCameras,
  computeVolumeSheetLayout,
  dist2D,
  exportDetaljplanNgpV4,
  extractPlanMetadata,
  gpkgLayersToEngineLayers,
  listVolumeStyles,
  parallelOffsetPolyline,
  previewMagicFill,
  restyleVolumeFeatures,
  signedRingArea,
  splitAreaWithLine,
  stockholmLocalToUtc,
  syncPlanbestammelserTable,
  validateDetaljplan,
  volumeLegend,
  type Coord2D,
  type EngineFeature,
  type MultiPolygon2D,
  type PlanLayersMap,
  type PlanMetadata,
} from '../../src/engine';
import { LAYER_SPECS, resolveCrsInfo } from '../../src/engine/schema';
import { DETALJPLAN_LAYER_ORDER, exportGpkg, loadGpkg, type GpkgLayer } from '../../src/io/gpkg';
import type { WkbGeometry } from '../../src/io/wkb';
import { isQgisPythonAvailable, pyInspectGpkgBytes } from '../helpers/gpkgPyBridge';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DEMO_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');
const CATALOG_GZ = path.join(ROOT_DIR, 'src', 'assets', 'catalog.slim.json.gz');

function hasSelfIntersection(ring: readonly Coord2D[]): boolean {
  const n = ring.length - 1;
  if (n < 3) return false;
  const segsIntersect = (a: Coord2D, b: Coord2D, c: Coord2D, d: Coord2D): boolean => {
    const rx = b[0] - a[0];
    const ry = b[1] - a[1];
    const sx = d[0] - c[0];
    const sy = d[1] - c[1];
    const cross = rx * sy - ry * sx;
    if (Math.abs(cross) <= 1e-12) return false;
    const qx = c[0] - a[0];
    const qy = c[1] - a[1];
    const t = (qx * sy - qy * sx) / cross;
    const u = (qx * ry - qy * rx) / cross;
    return t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9;
  };
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segsIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) return true;
    }
  }
  return false;
}

function makeBaseMeta(): PlanMetadata {
  return {
    plan_uuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    kommunkod: '0180',
    kommunnamn: 'Stockholms stad',
    plannamn: 'Testplan Probe',
    diarienummer: '2026-0001',
    aktbeteckning: '0180K-P1',
    lagrum: 'PBL (2010:900)',
    status: 'Pågående',
    skede: 'Samråd',
    datum_paborjad: '2026-01-10',
    datum_beslut: null,
    datum_laga_kraft: null,
    genomforandetid_ar: 10,
    huvudmannaskap: 'Kommunalt',
    crs_plan: 'EPSG:3011',
    crs_hojd: 'RH 2000',
    grundkarta_datum: '2026-01-01',
    upprattad_av: 'SBK',
    katalog_release: '7 (20251201)',
    stadsdel: null,
    planchef: null,
    planhandlaggare: null,
    kartingenjor: null,
  };
}

function rectPoly(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): { readonly type: 'MultiPolygon'; readonly coordinates: MultiPolygon2D } {
  return {
    type: 'MultiPolygon',
    coordinates: [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]],
  };
}

describe('Gate 2 Challenger Probes & Regression Tests', () => {
  // =========================================================================
  // 1. Topology & Magic Fill edge cases
  // =========================================================================
  describe('1. Topology & Magic Fill edge cases', () => {
    it('handles polygon with hole: Fyll yta inside ring & hole, and splitAreaWithLine below & through hole', () => {
      const g = new PlanarGraph();
      g.addEdge([[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]], ['anvandningsgrans']);
      g.addEdge([[40, 40], [60, 40], [60, 60], [40, 60], [40, 40]], ['anvandningsgrans']);

      const ringFill = commitMagicFill(g, [10, 10], 'anvandningsomrade', { objekt_uuid: 'outer-ring' });
      expect(ringFill.ok).toBe(true);
      if (ringFill.ok) {
        expect(Math.abs(ringFill.areaM2 - 9600)).toBeLessThan(1e-6);
        expect(g.faces.get(ringFill.faceId)!.holes.length).toBe(1);
      }

      const holeFill = commitMagicFill(g, [50, 50], 'anvandningsomrade', { objekt_uuid: 'inner-hole' });
      expect(holeFill.ok).toBe(true);
      if (holeFill.ok) {
        expect(Math.abs(holeFill.areaM2 - 400)).toBeLessThan(1e-6);
        expect(g.faces.get(holeFill.faceId)!.holes.length).toBe(0);
      }

      // Split below hole preserves hole on upper subface
      const g2 = g.clone();
      const ringId2 = Array.from(g2.faces.values()).find((f) => f.properties.objekt_uuid === 'outer-ring')!.id;
      const splitBelow = splitAreaWithLine(g2, ringId2, [[0, 20], [100, 20]]);
      expect(splitBelow.ok).toBe(true);
      if (splitBelow.ok && splitBelow.newFaceIds) {
        const areas = splitBelow.newFaceIds
          .map((id) => {
            const f = g2.faces.get(id)!;
            const a =
              Math.abs(signedRingArea(f.outer)) -
              f.holes.reduce((s, h) => s + Math.abs(signedRingArea(h)), 0);
            return { a, holeCount: f.holes.length };
          })
          .sort((x, y) => x.a - y.a);
        expect(Math.abs(areas[0].a - 2000)).toBeLessThan(1e-6);
        expect(areas[0].holeCount).toBe(0);
        expect(Math.abs(areas[1].a - 7600)).toBeLessThan(1e-6);
        expect(areas[1].holeCount).toBe(1);
      }

      // Split through hole preserves total area 9600
      const g3 = g.clone();
      const ringId3 = Array.from(g3.faces.values()).find((f) => f.properties.objekt_uuid === 'outer-ring')!.id;
      const splitThrough = splitAreaWithLine(g3, ringId3, [[0, 50], [100, 50]]);
      expect(splitThrough.ok).toBe(true);
      if (splitThrough.ok && splitThrough.newFaceIds) {
        const total = splitThrough.newFaceIds.reduce((sum, id) => {
          const f = g3.faces.get(id)!;
          return (
            sum +
            Math.abs(signedRingArea(f.outer)) -
            f.holes.reduce((s, h) => s + Math.abs(signedRingArea(h)), 0)
          );
        }, 0);
        expect(Math.abs(total - 9600)).toBeLessThan(1e-6);
      }
    });

    it('handles L-shaped concave polygon Fyll yta + splitAreaWithLine', () => {
      const g = new PlanarGraph();
      const lOuter: Coord2D[] = [[0, 0], [60, 0], [60, 20], [20, 20], [20, 60], [0, 60], [0, 0]];
      g.addEdge(lOuter, ['anvandningsgrans']);

      expect(previewMagicFill(g, [40, 40], 'anvandningsomrade').ok).toBe(false);
      const fill = commitMagicFill(g, [10, 50], 'anvandningsomrade', { objekt_uuid: 'L-face' });
      expect(fill.ok).toBe(true);
      if (fill.ok) expect(Math.abs(fill.areaM2 - 2000)).toBeLessThan(1e-6);

      const fid = Array.from(g.faces.keys())[0];
      const sp = splitAreaWithLine(g, fid, [[0, 20], [20, 20]]);
      expect(sp.ok).toBe(true);
      if (sp.ok && sp.newFaceIds) {
        const areas = sp.newFaceIds
          .map((id) => Math.abs(signedRingArea(g.faces.get(id)!.outer)))
          .sort((a, b) => a - b);
        expect(Math.abs(areas[0] - 800)).toBeLessThan(1e-6);
        expect(Math.abs(areas[1] - 1200)).toBeLessThan(1e-6);
      }
    });

    it('updates all 3 adjacent areas simultaneously on moveNode at a 3-way shared vertex', () => {
      const g = new PlanarGraph();
      g.addEdge([[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]], ['planomradesgrans']);
      const planRes = commitMagicFill(g, [50, 25], 'planomrade', { plan_uuid: 'plan-1' });
      expect(planRes.ok).toBe(true);

      g.addEdge([[0, 50], [100, 50]], ['anvandningsgrans']);
      const fSouth = commitMagicFill(g, [50, 25], 'anvandningsomrade', { objekt_uuid: 'south' });
      g.addEdge([[50, 50], [50, 100]], ['anvandningsgrans']);
      const fNW = commitMagicFill(g, [25, 75], 'anvandningsomrade', { objekt_uuid: 'nw' });
      const fNE = commitMagicFill(g, [75, 75], 'anvandningsomrade', { objekt_uuid: 'ne' });
      expect(fSouth.ok && fNW.ok && fNE.ok).toBe(true);
      if (!fSouth.ok || !fNW.ok || !fNE.ok || !planRes.ok) return;

      const sharedNode = g.findNodeNear(50, 50, 1e-6);
      expect(sharedNode).not.toBeNull();
      expect(g.moveNode(sharedNode!.id, 65, 35)).toBe(true);

      const sFace = g.faces.get(fSouth.faceId)!;
      const nwFace = g.faces.get(fNW.faceId)!;
      const neFace = g.faces.get(fNE.faceId)!;
      const hasPt = (ring: readonly Coord2D[], x: number, y: number) =>
        ring.some((p) => dist2D(p[0], p[1], x, y) < 1e-9);

      expect(hasPt(sFace.outer, 65, 35)).toBe(true);
      expect(hasPt(nwFace.outer, 65, 35)).toBe(true);
      expect(hasPt(neFace.outer, 65, 35)).toBe(true);

      const toPc = (ring: readonly Coord2D[]) => [ring.map(([x, y]): [number, number] => [x, y])];
      const u = polygonClipping.union(toPc(sFace.outer), toPc(nwFace.outer), toPc(neFace.outer));
      const planPc = toPc(g.faces.get(planRes.faceId)!.outer);
      const gap = polygonClipping.difference(planPc, u);
      const gapArea = gap.reduce((s, p) => s + Math.abs(signedRingArea(p[0] as Coord2D[])), 0);
      expect(gapArea).toBeLessThan(1e-6);
    });

    it('Fyll yta bridges 0.008 m gap only when requested, and rejects 0.05 m gap with red openGaps and zero mutation', () => {
      const gSmall = new PlanarGraph();
      gSmall.addEdge([[0, 0], [20, 0], [20, 20], [0, 20], [0, 0.008]], ['planomradesgrans']);

      const snapBefore = JSON.stringify(gSmall.snapshot());
      const rejected = commitMagicFill(gSmall, [10, 10], 'planomrade', { plan_uuid: 'p' }, 0.01, false);
      expect(rejected.ok).toBe(false);
      expect(JSON.stringify(gSmall.snapshot())).toBe(snapBefore);

      const bridged = commitMagicFill(gSmall, [10, 10], 'planomrade', { plan_uuid: 'p' }, 0.01, true);
      expect(bridged.ok).toBe(true);
      if (bridged.ok) expect(bridged.bridgedGaps.length).toBe(1);

      const gLarge = new PlanarGraph();
      gLarge.addEdge([[0, 0], [20, 0], [20, 20], [0, 20], [0, 0.05]], ['planomradesgrans']);
      const snapLarge = JSON.stringify(gLarge.snapshot());
      const prevLarge = previewMagicFill(gLarge, [10, 10], 'planomrade', 0.01);
      expect(prevLarge.ok).toBe(false);
      if (!prevLarge.ok) {
        expect(prevLarge.openGaps.length).toBeGreaterThanOrEqual(1);
        expect(prevLarge.looseEnds.length).toBeGreaterThanOrEqual(2);
        expect(Math.abs(prevLarge.openGaps[0].distanceM - 0.05)).toBeLessThan(1e-6);
      }
      const commitLarge = commitMagicFill(gLarge, [10, 10], 'planomrade', { plan_uuid: 'p' }, 0.01, true);
      expect(commitLarge.ok).toBe(false);
      expect(JSON.stringify(gLarge.snapshot())).toBe(snapLarge);
    });

    it('REGRESSION: parallelOffsetPolyline must not self-intersect on acute inward corners or invert collapsed reflex polygons', () => {
      // 1. Acute closed triangle (9.9° corner, inradius = 1.598 m) offset inward by 0.5 m
      const acuteClosed: Coord2D[] = [[0, 0], [20, 0], [0, 3.5], [0, 0]];
      const acuteClosedIn = parallelOffsetPolyline(acuteClosed, 0.5, 'left', 5.0);
      expect(hasSelfIntersection(acuteClosedIn)).toBe(false);
      expect(Math.abs(signedRingArea(acuteClosedIn))).toBeGreaterThan(0);

      // 2. Reflex L-shape (10 m wide arms) offset inward by 6.0 m (> 5.0 m half-width): true offset is empty, never inside-out 76 m²!
      const lRing: Coord2D[] = [[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30], [0, 0]];
      const inCollapsed = parallelOffsetPolyline(lRing, 6.0, 'left', 5.0);
      expect(hasSelfIntersection(inCollapsed)).toBe(false);
      // Should not invert orientation into a phantom positive-area polygon when offset > half-width
      expect(signedRingArea(inCollapsed)).toBeLessThanOrEqual(0);
    });
  });

  // =========================================================================
  // 2. Validator adversarial cases
  // =========================================================================
  describe('2. Validator adversarial cases', () => {
    function makeValidBase(): { layers: PlanLayersMap; cat: BoverketCatalog } {
      const cat = BoverketCatalog.load();
      const bEntry = cat.getByCode('DP_KM_B2')!;
      const meta = makeBaseMeta();
      const layers: PlanLayersMap = {
        planomrade: [{ fid: 1, geometry: rectPoly(0, 0, 100, 100), properties: { ...meta } }],
        anvandningsomrade: [{
          fid: 1,
          geometry: rectPoly(0, 0, 100, 100),
          properties: {
            objekt_uuid: 'anv-1',
            anvandningsform: 'Kvartersmark',
            primar_beteckning: 'B',
            kombinerad_beteckning: 'B',
            katalog_uuid: bEntry.uuid,
            bestammelsekod: bEntry.bestammelsekod,
            formulering: bEntry.bestammelseformulering,
            farg_namn: 'Gul',
          },
        }],
        egenskapsomrade: [],
        egenskapslinje: [],
        egenskapspunkt: [],
        administrativ_bestammelse: [],
        planbestammelser: [{
          fid: 1,
          geometry: null,
          properties: {
            beteckning: 'B',
            katalog_uuid: bEntry.uuid,
            formulering: bEntry.bestammelseformulering,
            bfs_sektion: 2,
          },
        }],
        illustration_yta: [],
        illustration_linje: [],
        illustration_punkt: [],
        byggratt_3d: [],
      };
      return { layers, cat };
    }

    it('detects overlap (> 0.001 m), outside egenskapsomrade, invalid genomforandetid_ar, inactive/unknown UUID, and GATA-on-B mismatch', () => {
      const { layers, cat } = makeValidBase();

      // Overlap > 0.001 m
      const anv1 = layers.anvandningsomrade[0];
      layers.anvandningsomrade = [
        { ...anv1, geometry: rectPoly(0, 0, 50.005, 100) },
        { ...anv1, fid: 2, geometry: rectPoly(50, 0, 100, 100), properties: { ...anv1.properties, objekt_uuid: 'anv-2' } },
      ];
      expect(validateDetaljplan(layers, 'EPSG:3011', 't.gpkg', cat).issues.some((i) => i.code === 'TOPOLOGY_OVERLAP')).toBe(true);

      // egenskapsomrade outside planomrade
      const { layers: lOut } = makeValidBase();
      const hEntry = cat.getByUuid('ee5f8de3-89b0-479a-a5cb-7439d40623e8')!;
      lOut.egenskapsomrade = [{
        fid: 1,
        geometry: rectPoly(90, 10, 100.01, 90),
        properties: { objekt_uuid: 'eg-out', anvandningsform: 'Kvartersmark', beteckning: 'h₁', katalog_uuid: hEntry.uuid, formulering: 'Högsta nockhöjd är 16,5 meter.' },
      }];
      expect(validateDetaljplan(lOut, 'EPSG:3011', 't.gpkg', cat).issues.some((i) => i.code === 'HIERARCHY_OUTSIDE_PLANOMRADE')).toBe(true);

      // genomforandetid_ar 4 and 16
      for (const bad of [4, 16]) {
        const { layers: lG } = makeValidBase();
        lG.planomrade[0].properties.genomforandetid_ar = bad;
        expect(validateDetaljplan(lG, 'EPSG:3011', 't.gpkg', cat).issues.some((i) => i.code === 'META_GENOMFORANDETID')).toBe(true);
      }

      // Inactive vs Unknown UUID
      const gz = fs.readFileSync(CATALOG_GZ);
      const raw = JSON.parse(Buffer.from(gunzipSync(gz)).toString('utf8')) as { inactiveIds: Record<string, unknown> };
      const inactiveUuid = Object.keys(raw.inactiveIds)[0];
      const { layers: lInact } = makeValidBase();
      lInact.anvandningsomrade[0].properties.katalog_uuid = inactiveUuid;
      const repInact = validateDetaljplan(lInact, 'EPSG:3011', 't.gpkg', cat);
      expect(repInact.issues.some((i) => i.code === 'CATALOG_INACTIVE_UUID')).toBe(true);
      expect(repInact.issues.some((i) => i.code === 'CATALOG_UNKNOWN_UUID')).toBe(false);

      const { layers: lUnk } = makeValidBase();
      lUnk.anvandningsomrade[0].properties.katalog_uuid = 'deadbeef-dead-4ead-8ead-deadbeef0000';
      const repUnk = validateDetaljplan(lUnk, 'EPSG:3011', 't.gpkg', cat);
      expect(repUnk.issues.some((i) => i.code === 'CATALOG_UNKNOWN_UUID')).toBe(true);
      expect(repUnk.issues.some((i) => i.code === 'CATALOG_INACTIVE_UUID')).toBe(false);

      // GATA provision on B kvartersmark
      const { layers: lPbl } = makeValidBase();
      const gataEntry = cat.getByUuid('7f46c19a-343d-433e-9ff8-59679eed36d8')!;
      lPbl.anvandningsomrade[0].properties.katalog_uuid = gataEntry.uuid;
      expect(validateDetaljplan(lPbl, 'EPSG:3011', 't.gpkg', cat).issues.some((i) => i.code === 'PBL_FORM_MISMATCH')).toBe(true);
    });

    it.skipIf(!isQgisPythonAvailable())('REGRESSION: egenskapslinje crossing mismatched anvandningsform between vertices/midpoint must trigger PBL_FORM_MISMATCH matching plankarta_core/validator.py', async () => {
      const cat = BoverketCatalog.load();
      const bEntry = cat.getByCode('DP_KM_B2')!;
      const gataEntry = cat.getByUuid('7f46c19a-343d-433e-9ff8-59679eed36d8')!;
      const kmLine = cat.getByUuid('9ac9a458-7ec7-4efc-b4a1-0e61de0af8bc')!;
      const meta = makeBaseMeta();

      const layers: PlanLayersMap = {
        planomrade: [{ fid: 1, geometry: rectPoly(0, 0, 100, 100), properties: { ...meta } }],
        anvandningsomrade: [
          {
            fid: 1,
            geometry: rectPoly(0, 0, 40, 100),
            properties: { objekt_uuid: 'b1', anvandningsform: 'Kvartersmark', primar_beteckning: 'B', kombinerad_beteckning: 'B', katalog_uuid: bEntry.uuid, bestammelsekod: bEntry.bestammelsekod, formulering: bEntry.bestammelseformulering, farg_namn: 'Gul' },
          },
          {
            fid: 2,
            geometry: rectPoly(40, 0, 50, 100),
            properties: { objekt_uuid: 'g1', anvandningsform: 'Allmän plats', primar_beteckning: 'GATA', kombinerad_beteckning: 'GATA', katalog_uuid: gataEntry.uuid, bestammelsekod: gataEntry.bestammelsekod, formulering: gataEntry.bestammelseformulering, farg_namn: 'Ljusgrå' },
          },
          {
            fid: 3,
            geometry: rectPoly(50, 0, 100, 100),
            properties: { objekt_uuid: 'b2', anvandningsform: 'Kvartersmark', primar_beteckning: 'B', kombinerad_beteckning: 'B', katalog_uuid: bEntry.uuid, bestammelsekod: bEntry.bestammelsekod, formulering: bEntry.bestammelseformulering, farg_namn: 'Gul' },
          },
        ],
        egenskapsomrade: [],
        egenskapslinje: [
          {
            fid: 1,
            geometry: { type: 'MultiLineString', coordinates: [[[0, 50], [100, 50]]] },
            properties: { objekt_uuid: 'line-cross-gata', anvandningsform: 'Kvartersmark', kategori: kmLine.kategori, beteckning: 'u₁', katalog_uuid: kmLine.uuid, bestammelsekod: kmLine.bestammelsekod, formulering: 'Utfart får inte finnas.', symbol_typ: 'linje' },
          },
        ],
        egenskapspunkt: [],
        administrativ_bestammelse: [],
        planbestammelser: [],
        illustration_yta: [],
        illustration_linje: [],
        illustration_punkt: [],
        byggratt_3d: [],
      };
      layers.planbestammelser = syncPlanbestammelserTable(layers, cat).map((r, i) => ({
        fid: i + 1,
        geometry: null,
        properties: { ...r },
      }));

      // Verify Python oracle flags PBL_FORM_MISMATCH
      const crsInfo = resolveCrsInfo('EPSG:3011');
      const gpkgLayers: Record<string, GpkgLayer> = {};
      for (const lname of DETALJPLAN_LAYER_ORDER) {
        const spec = LAYER_SPECS[lname];
        const isSp = spec.geometryType !== null;
        gpkgLayers[lname] = {
          tableName: lname,
          dataType: isSp ? 'features' : 'attributes',
          identifier: lname,
          description: lname,
          srsId: isSp ? crsInfo.epsgCode : null,
          geometryColumn: isSp ? 'geom' : null,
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
          features: layers[lname].map((f, idx) => ({
            fid: f.fid ?? idx + 1,
            geometry: f.geometry as WkbGeometry | null,
            properties: { ...f.properties } as Record<string, string | number | null>,
          })),
        };
      }
      const gpkgBytes = await exportGpkg({
        applicationId: 1196444487,
        userVersion: 10300,
        srsList: [{ srsName: crsInfo.name, srsId: crsInfo.epsgCode, organization: 'EPSG', organizationCoordsysId: crsInfo.epsgCode, definition: crsInfo.wkt, description: null }],
        layers: gpkgLayers,
        layerOrder: [...DETALJPLAN_LAYER_ORDER],
      });
      const pyRes = pyInspectGpkgBytes(gpkgBytes);
      expect(pyRes.validation.issues.some((i) => i.code === 'PBL_FORM_MISMATCH')).toBe(true);

      const tsRep = validateDetaljplan(layers, 'EPSG:3011', 'diff.gpkg', cat);
      expect(tsRep.issues.some((i) => i.code === 'PBL_FORM_MISMATCH')).toBe(true);
    });
  });

  // =========================================================================
  // 3. Solar & Vector Shadows & Volumes / Envelope3D edge cases
  // =========================================================================
  describe('3. Solar & Vector Shadows & Volumes edge cases', () => {
    it('handles winter solstice below horizon, Kiruna polar night, L-shape shadow, multi-building additionalShadow, and empty/minimal volumes', () => {
      const decEvening = computeSolarPositionStockholm('2027-12-21', '18:00', 142400, 6582400, 'EPSG:3011');
      expect(decEvening.solOverHorisont).toBe(false);
      expect(decEvening.skuggfaktorMPerM).toBeNull();

      const kirunaNoon = computeSolarPositionStockholm('2027-12-21', '12:00', 150000, 7530000, 'EPSG:3016');
      expect(kirunaNoon.solOverHorisont).toBe(false);

      const sol = computeSolarPositionStockholm('2027-06-21', '12:00', 142400, 6582400, 'EPSG:3011');
      const lBuilding: EngineFeature = {
        fid: 1,
        geometry: {
          type: 'MultiPolygonZ',
          coordinates: [[[[0, 0, 0], [30, 0, 0], [30, 10, 0], [10, 10, 0], [10, 30, 0], [0, 30, 0], [0, 0, 0]]]],
        },
        properties: { objekt_uuid: 'L-bldg', part_type: 'facade', base_z_m: 0, top_z_m: 12, extrusion_m: 12, ground_z_rh2000: 0 },
      };
      const resL = computeVectorShadows({ byggrattFeatures: [lBuilding] }, sol);
      expect(resL.proposedOwnShadow.length).toBe(1);
      expect(resL.proposedTotalShadowAreaM2).toBeGreaterThan(500);
      expect(hasSelfIntersection(resL.proposedOwnShadow[0][0].map(([x, y]): Coord2D => [x, y]))).toBe(false);

      // Identical proposed & existing -> zero additionalShadow slivers
      const ex: EngineFeature = { fid: 1, geometry: rectPoly(100, 100, 120, 120), properties: { objekt_uuid: 'ex', hojd_m: 12 } };
      const pr: EngineFeature = { fid: 2, geometry: rectPoly(100, 100, 120, 120), properties: { objekt_uuid: 'pr', part_type: 'facade', base_z_m: 0, extrusion_m: 12, ground_z_rh2000: 0 } };
      const sameRes = computeVectorShadows({ byggrattFeatures: [pr], existingBuildingFeatures: [ex] }, sol);
      expect(sameRes.additionalShadowAreaM2).toBe(0);
      expect(sameRes.additionalShadow.length).toBe(0);

      // Empty & minimal volumes
      const emptyEnv = build3dEnvelope({ planomrade: [], anvandningsomrade: [], egenskapsomrade: [] });
      expect(emptyEnv.featureCount).toBe(0);
      expect(computeVolumeKeyFigures(emptyEnv.features)).toEqual([]);
      for (const sid of listVolumeStyles()) {
        expect(restyleVolumeFeatures(emptyEnv.features, sid)).toEqual([]);
        expect(Array.isArray(volumeLegend(emptyEnv.features, sid))).toBe(true);
      }
      expect(Number.isFinite(computeVolumeSceneCameras(emptyEnv.features).sw.distanceM)).toBe(true);
      expect(computeVolumeSheetLayout(emptyEnv.features, 'A3', 'landscape').pageWidthMm).toBe(420);

      // DST transition check
      const fall = stockholmLocalToUtc('2027-10-31', '02:30');
      expect(Number.isFinite(fall.utcDate.getTime())).toBe(true);
    });

    it('REGRESSION: bufferPolygon2D and build3dEnvelope with negative buffer / e-provision shrink must not crash polygon-clipping SweepLine', () => {
      // 1. Direct negative buffer on plain axis-aligned 40x20 rectangle
      const rect: [number, number][][] = [[[0, 0], [40, 0], [40, 20], [0, 20], [0, 0]]];
      const shrunk = bufferPolygon2D(rect, -2.0);
      expect(shrunk.length).toBe(1);

      // 2. build3dEnvelope on L-shaped B area with e-provision cap (500 m² < 975 m²)
      const env = build3dEnvelope({
        planomrade: [{ fid: 1, geometry: rectPoly(0, 0, 50, 50), properties: {} }],
        anvandningsomrade: [{
          fid: 1,
          geometry: {
            type: 'MultiPolygon',
            coordinates: [[[[0, 0], [40, 0], [40, 15], [15, 15], [15, 40], [0, 40], [0, 0]]]],
          },
          properties: { objekt_uuid: 'b-l', anvandningsform: 'Kvartersmark', primar_beteckning: 'B' },
        }],
        egenskapsomrade: [
          { fid: 1, geometry: rectPoly(0, 0, 50, 50), properties: { beteckning: 'e₁', formulering: 'Största byggnadsarea är 500 m².' } },
          { fid: 2, geometry: rectPoly(0, 0, 50, 50), properties: { beteckning: 'h₁', formulering: 'Högsta nockhöjd är 14,0 meter.' } },
          { fid: 3, geometry: rectPoly(0, 0, 50, 50), properties: { beteckning: 'f₁', formulering: 'Sadeltak med takvinkel 30 grader.' } },
        ],
      });
      expect(env.totalFootprintM2).toBeLessThanOrEqual(500.5);
    });
  });

  // =========================================================================
  // 4. NGP v4.1 Export isolation
  // =========================================================================
  describe('4. NGP v4.1 Export strict legal-only isolation', () => {
    it('never leaks illustration_*, byggratt_3d, or gk_* features', async () => {
      const doc = await loadGpkg(new Uint8Array(fs.readFileSync(DEMO_GPKG)));
      const layers = gpkgLayersToEngineLayers(doc.layers);
      const meta = extractPlanMetadata(layers.planomrade);
      const noisyLayers = {
        ...layers,
        illustration_yta: [...layers.illustration_yta, { fid: 99, geometry: rectPoly(142350, 6582350, 142360, 6582360), properties: { objekt_uuid: 'ill-leak-probe' } }],
        illustration_linje: [...layers.illustration_linje, { fid: 99, geometry: { type: 'MultiLineString' as const, coordinates: [[[142350, 6582350], [142360, 6582360]]] }, properties: { objekt_uuid: 'ill-line-leak' } }],
        illustration_punkt: [...layers.illustration_punkt, { fid: 99, geometry: { type: 'Point' as const, coordinates: [142355, 6582355] as const }, properties: { objekt_uuid: 'ill-pt-leak' } }],
        byggratt_3d: [...layers.byggratt_3d, { fid: 99, geometry: rectPoly(142350, 6582350, 142360, 6582360), properties: { objekt_uuid: 'byggratt-leak' } }],
        gk_fastighetsgranser: [{ fid: 99, geometry: rectPoly(142350, 6582350, 142360, 6582360), properties: { objekt_uuid: 'gk-leak-1' } }],
      } as unknown as PlanLayersMap;

      const ngp = exportDetaljplanNgpV4(noisyLayers, meta, { sourceCrs: 'EPSG:3011' });
      const serialized = JSON.stringify(ngp);
      expect(ngp.planmetadata.kalla).toBe(CATALOG_ATTRIBUTION);
      for (const token of ['ill-leak-probe', 'ill-line-leak', 'ill-pt-leak', 'byggratt-leak', 'gk-leak-1']) {
        expect(serialized).not.toContain(token);
      }
    });
  });
});
