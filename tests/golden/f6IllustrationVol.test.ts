import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  build3dEnvelope,
  computeVolumeKeyFigures,
  generateIllustrationsplan,
  getIllustrationStyle,
  getVolumeStyle,
  gpkgLayersToEngineLayers,
  HEIGHT_CLASSES,
  ILLUSTRATION_STYLES,
  legendSwatches,
  listIllustrationStyles,
  listVolumeStyles,
  VOLUME_STYLES,
  volumeColor,
  volumeLegend,
  type EngineFeature,
  type EngineGeometry,
  type IllustrationStyle,
  type VolumeStyle,
} from '../../src/engine';
import { loadGpkg } from '../../src/io/gpkg';
import { buildVolumeObjMtl } from '../../src/three/objExport';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const GOLDEN_DIR = path.join(ROOT_DIR, 'fixtures', 'golden');
const DEMO_PLAN_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');
const DEMO_GK_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'grundkarta.gpkg');
const REF_VARIANTER_DIR = path.join(ROOT_DIR, 'reference', 'varianter');

interface GeoJsonFeature {
  readonly type: 'Feature';
  readonly geometry: {
    readonly type: string;
    readonly coordinates: unknown;
  };
  readonly properties: Record<string, string | number | boolean | null>;
}

interface GeoJsonCollection {
  readonly type: 'FeatureCollection';
  readonly features: readonly GeoJsonFeature[];
}

interface GoldenVolumeStyles {
  readonly summary: {
    readonly feature_count: number;
    readonly total_footprint_m2: number;
    readonly total_volume_m3: number;
  };
  readonly height_classes: ReadonlyArray<readonly [number, number, string, string]>;
  readonly styles: Readonly<Record<string, VolumeStyle>>;
  readonly colors_per_feature: Readonly<
    Record<
      string,
      ReadonlyArray<{
        readonly objekt_uuid: string;
        readonly part_type: string;
        readonly color: readonly [string | null, number];
      }>
    >
  >;
  readonly legend: Readonly<Record<string, ReadonlyArray<readonly [string, string, number]>>>;
  readonly key_figures: ReadonlyArray<{
    readonly beteckning: string;
    readonly del: string;
    readonly byggnadsarea_m2: number;
    readonly hojd_m: number;
    readonly volym_m3: number;
    readonly takform: string;
  }>;
}

interface GoldenIllustrationStyleEntry {
  readonly style: IllustrationStyle;
  readonly legend_swatches_svg: Readonly<Record<string, string>>;
}

function collectCoords(geom: {
  readonly type: string;
  readonly coordinates?: unknown;
  readonly geometries?: ReadonlyArray<{ readonly type: string; readonly coordinates?: unknown }>;
}): number[][] {
  const pts: number[][] = [];
  if (geom.type === 'GeometryCollection' && geom.geometries) {
    for (const sub of geom.geometries) pts.push(...collectCoords(sub));
    return pts;
  }
  if (geom.type === 'Point') {
    pts.push([...(geom.coordinates as number[])]);
  } else if (geom.type === 'LineString' || geom.type === 'MultiPoint') {
    for (const c of geom.coordinates as number[][]) pts.push([...c]);
  } else if (geom.type === 'Polygon' || geom.type === 'MultiLineString') {
    for (const ring of geom.coordinates as number[][][]) {
      for (const c of ring) pts.push([...c]);
    }
  } else if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    for (const poly of geom.coordinates as number[][][][]) {
      for (const ring of poly) {
        for (const c of ring) pts.push([...c]);
      }
    }
  }
  return pts;
}

async function loadDemoLayers() {
  const planDoc = await loadGpkg(new Uint8Array(fs.readFileSync(DEMO_PLAN_GPKG)));
  const gkDoc = await loadGpkg(new Uint8Array(fs.readFileSync(DEMO_GK_GPKG)));
  const planLayers = gpkgLayersToEngineLayers(planDoc.layers);
  const gkHojd = gkDoc.layers.gk_hojdkurvor
    ? gpkgLayersToEngineLayers({ planomrade: gkDoc.layers.gk_hojdkurvor }).planomrade
    : [];
  const gkLinje = gkDoc.layers.gk_vagmittlinjer
    ? gpkgLayersToEngineLayers({ planomrade: gkDoc.layers.gk_vagmittlinjer }).planomrade
    : [];
  return { planLayers, gkHojd, gkLinje };
}

function featureBBox(geom: {
  readonly type: string;
  readonly coordinates?: unknown;
  readonly geometries?: ReadonlyArray<{ readonly type: string; readonly coordinates?: unknown }>;
}): [number, number, number, number] {
  const pts = collectCoords(geom);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  return [minX, minY, maxX, maxY];
}

function expectCoordsMatch2D(
  actGeom: EngineGeometry | null,
  expGeom: { readonly type: string; readonly coordinates: unknown },
  tolM: number,
): void {
  expect(actGeom).not.toBeNull();
  if (!actGeom) return;
  const actPts = collectCoords(actGeom);
  const expPts = collectCoords(expGeom);
  expect(actPts.length).toBe(expPts.length);

  // Winding/start-vertex order may differ (ensureCCW vs Shapely ring order); verify exact bbox + bidirectional vertex parity
  const ab = featureBBox(actGeom);
  const eb = featureBBox(expGeom);
  for (let k = 0; k < 4; k++) {
    expect(Math.abs(ab[k] - eb[k])).toBeLessThanOrEqual(tolM);
  }

  const ptsClose = (a: readonly number[], b: readonly number[]): boolean => {
    if (Math.abs(a[0] - b[0]) > tolM || Math.abs(a[1] - b[1]) > tolM) return false;
    if (a.length >= 3 && b.length >= 3 && Math.abs(a[2] - b[2]) > tolM) return false;
    return true;
  };

  for (const ap of actPts) {
    expect(expPts.some((ep) => ptsClose(ap, ep))).toBe(true);
  }
  for (const ep of expPts) {
    expect(actPts.some((ap) => ptsClose(ap, ep))).toBe(true);
  }
}

describe('F6 3D Maximal Byggrätt, Illustrationsplan, Styles & OBJ/MTL Export', () => {
  it('skeleton sanity: F6 golden fixtures and reference OBJ/MTL exist', () => {
    for (const f of [
      'byggratt_3d.geojson',
      'volume_styles.json',
      'illustration_yta.geojson',
      'illustration_linje.geojson',
      'illustration_punkt.geojson',
      'illustration_styles.json',
    ]) {
      expect(fs.existsSync(path.join(GOLDEN_DIR, f)), f).toBe(true);
    }
    expect(fs.existsSync(path.join(REF_VARIANTER_DIR, 'volymer_material.obj'))).toBe(true);
    expect(fs.existsSync(path.join(REF_VARIANTER_DIR, 'volymer_material.mtl'))).toBe(true);
  });

  it('builds 3D Maximal Byggrätt via envelope3d.ts (build3dEnvelope) matching byggratt_3d.geojson within ±0.01 m + all attributes', async () => {
    const { planLayers, gkHojd, gkLinje } = await loadDemoLayers();
    const expected = JSON.parse(
      fs.readFileSync(path.join(GOLDEN_DIR, 'byggratt_3d.geojson'), 'utf8'),
    ) as GeoJsonCollection;

    const envRes = build3dEnvelope({
      anvandningsomrade: planLayers.anvandningsomrade,
      egenskapsomrade: planLayers.egenskapsomrade,
      planomrade: planLayers.planomrade,
      egenskapspunkt: planLayers.egenskapspunkt,
      grundkarta_hojd: gkHojd,
      grundkarta_linje: gkLinje,
    });

    expect(envRes.featureCount).toBe(expected.features.length);
    expect(envRes.features.length).toBe(expected.features.length);

    for (let i = 0; i < expected.features.length; i++) {
      const exp = expected.features[i];
      const act = envRes.features[i];
      expect(act.properties.source_anvandning_uuid).toBe(exp.properties.source_anvandning_uuid);
      expect(act.properties.primar_beteckning).toBe(exp.properties.primar_beteckning);
      expect(act.properties.part_type).toBe(exp.properties.part_type);
      expect(act.properties.roof_type).toBe(exp.properties.roof_type);
      expect(act.properties.height_basis).toBe(exp.properties.height_basis);
      expect(act.properties.facade_color_hex).toBe(exp.properties.facade_color_hex);
      expect(act.properties.facade_material).toBe(exp.properties.facade_material);
      expect(act.properties.roof_color_hex).toBe(exp.properties.roof_color_hex);
      expect(act.properties.roof_material).toBe(exp.properties.roof_material);
      expect(act.properties.render_color_hex).toBe(exp.properties.render_color_hex);
      expect(act.properties.f_provisions_summary).toBe(exp.properties.f_provisions_summary);

      for (const numKey of [
        'base_z_m',
        'top_z_m',
        'extrusion_m',
        'ground_z_rh2000',
        'max_height_m',
        'max_bya_m2',
        'footprint_area_m2',
        'roof_pitch_deg',
        'opacity',
      ] as const) {
        expect(Math.abs(Number(act.properties[numKey]) - Number(exp.properties[numKey]))).toBeLessThanOrEqual(
          0.01,
        );
      }

      expectCoordsMatch2D(act.geometry, exp.geometry, 0.01);
    }
  });

  it('computes all 5 volume styles (material, vit_modell, hojd, anvandning, byggratt) matching volume_styles.json colors, legend & key figures ±0.1', async () => {
    const { planLayers, gkHojd, gkLinje } = await loadDemoLayers();
    const golden = JSON.parse(
      fs.readFileSync(path.join(GOLDEN_DIR, 'volume_styles.json'), 'utf8'),
    ) as GoldenVolumeStyles;

    const envRes = build3dEnvelope({
      anvandningsomrade: planLayers.anvandningsomrade,
      egenskapsomrade: planLayers.egenskapsomrade,
      planomrade: planLayers.planomrade,
      egenskapspunkt: planLayers.egenskapspunkt,
      grundkarta_hojd: gkHojd,
      grundkarta_linje: gkLinje,
    });

    expect(envRes.featureCount).toBe(golden.summary.feature_count);
    expect(Math.abs(envRes.totalFootprintM2 - golden.summary.total_footprint_m2)).toBeLessThanOrEqual(
      0.1,
    );
    expect(Math.abs(envRes.totalVolumeM3 - golden.summary.total_volume_m3)).toBeLessThanOrEqual(0.1);
    expect(HEIGHT_CLASSES).toEqual(golden.height_classes);
    expect(listVolumeStyles()).toEqual(Object.keys(golden.styles));

    for (const [styleId, expStyle] of Object.entries(golden.styles)) {
      expect(getVolumeStyle(styleId)).toEqual(expStyle);
      expect(VOLUME_STYLES[styleId as keyof typeof VOLUME_STYLES]).toEqual(expStyle);

      const expColors = golden.colors_per_feature[styleId];
      expect(expColors.length).toBe(envRes.features.length);
      for (let i = 0; i < envRes.features.length; i++) {
        const actCol = volumeColor(envRes.features[i].properties, styleId, 'stockholm_stil');
        expect(actCol[0]).toBe(expColors[i].color[0]);
        expect(Math.abs(actCol[1] - expColors[i].color[1])).toBeLessThanOrEqual(1e-6);
      }

      const actLegend = volumeLegend(envRes.features, styleId, 'stockholm_stil');
      expect(actLegend).toEqual(golden.legend[styleId]);
    }

    const actFigures = computeVolumeKeyFigures(envRes.features);
    expect(actFigures.length).toBe(golden.key_figures.length);
    for (let i = 0; i < golden.key_figures.length; i++) {
      expect(actFigures[i].beteckning).toBe(golden.key_figures[i].beteckning);
      expect(actFigures[i].del).toBe(golden.key_figures[i].del);
      expect(actFigures[i].takform).toBe(golden.key_figures[i].takform);
      expect(
        Math.abs(actFigures[i].byggnadsarea_m2 - golden.key_figures[i].byggnadsarea_m2),
      ).toBeLessThanOrEqual(0.1);
      expect(Math.abs(actFigures[i].hojd_m - golden.key_figures[i].hojd_m)).toBeLessThanOrEqual(
        0.1,
      );
      expect(
        Math.abs(actFigures[i].volym_m3 - golden.key_figures[i].volym_m3),
      ).toBeLessThanOrEqual(0.1);
    }
  });

  it('generates Illustrationsplan via illustration.ts matching illustration_{yta,linje,punkt}.geojson (±0.01 m) and illustration_styles.json', async () => {
    const { planLayers, gkHojd, gkLinje } = await loadDemoLayers();
    const expYta = JSON.parse(
      fs.readFileSync(path.join(GOLDEN_DIR, 'illustration_yta.geojson'), 'utf8'),
    ) as GeoJsonCollection;
    const expLinje = JSON.parse(
      fs.readFileSync(path.join(GOLDEN_DIR, 'illustration_linje.geojson'), 'utf8'),
    ) as GeoJsonCollection;
    const expPunkt = JSON.parse(
      fs.readFileSync(path.join(GOLDEN_DIR, 'illustration_punkt.geojson'), 'utf8'),
    ) as GeoJsonCollection;
    const expStyles = JSON.parse(
      fs.readFileSync(path.join(GOLDEN_DIR, 'illustration_styles.json'), 'utf8'),
    ) as Readonly<Record<string, GoldenIllustrationStyleEntry>>;

    const ill = generateIllustrationsplan({
      anvandningsomrade: planLayers.anvandningsomrade,
      egenskapsomrade: planLayers.egenskapsomrade,
      egenskapslinje: planLayers.egenskapslinje,
      planomrade: planLayers.planomrade,
      egenskapspunkt: planLayers.egenskapspunkt,
      grundkarta_hojd: gkHojd,
      grundkarta_linje: gkLinje,
    });

    expect(ill.synthesized).toBe(true);
    expect(ill.ytaCount).toBe(expYta.features.length);
    expect(ill.linjeCount).toBe(expLinje.features.length);
    expect(ill.punktCount).toBe(expPunkt.features.length);

    const compareFeatureSet = (
      actual: ReadonlyArray<EngineFeature>,
      expected: readonly GeoJsonFeature[],
    ): void => {
      expect(actual.length).toBe(expected.length);
      for (let i = 0; i < expected.length; i++) {
        const exp = expected[i];
        const act = actual[i];
        expect(act.properties.typ).toBe(exp.properties.typ);
        expect(act.properties.label).toBe(exp.properties.label);
        if (exp.properties.farg_hex !== undefined) {
          expect(act.properties.farg_hex).toBe(exp.properties.farg_hex);
        }
        if (exp.properties.radius_m !== undefined) {
          expect(
            Math.abs(Number(act.properties.radius_m) - Number(exp.properties.radius_m)),
          ).toBeLessThanOrEqual(0.01);
        }
        expect(act.geometry).not.toBeNull();
        if (act.geometry) {
          const ab = featureBBox(act.geometry);
          const eb = featureBBox(exp.geometry);
          for (let k = 0; k < 4; k++) {
            expect(Math.abs(ab[k] - eb[k])).toBeLessThanOrEqual(0.01);
          }
          expectCoordsMatch2D(act.geometry, exp.geometry, 0.01);
        }
      }
    };

    compareFeatureSet(ill.illustration_yta, expYta.features);
    compareFeatureSet(ill.illustration_linje, expLinje.features);
    compareFeatureSet(ill.illustration_punkt, expPunkt.features);

    expect(listIllustrationStyles().sort()).toEqual(Object.keys(expStyles).sort());
    for (const [styleId, expEntry] of Object.entries(expStyles)) {
      expect(getIllustrationStyle(styleId)).toEqual(expEntry.style);
      expect(ILLUSTRATION_STYLES[styleId as keyof typeof ILLUSTRATION_STYLES]).toEqual(
        expEntry.style,
      );
      expect(legendSwatches(styleId)).toEqual(expEntry.legend_swatches_svg);
    }
  });

  it('exports OBJ/MTL via objExport.ts (buildVolumeObjMtl) matching reference/varianter/volymer_material.obj/.mtl (local meters, materials, faces & vertices)', async () => {
    const { planLayers, gkHojd, gkLinje } = await loadDemoLayers();
    const envRes = build3dEnvelope({
      anvandningsomrade: planLayers.anvandningsomrade,
      egenskapsomrade: planLayers.egenskapsomrade,
      planomrade: planLayers.planomrade,
      egenskapspunkt: planLayers.egenskapspunkt,
      grundkarta_hojd: gkHojd,
      grundkarta_linje: gkLinje,
    });

    const refObj = fs.readFileSync(path.join(REF_VARIANTER_DIR, 'volymer_material.obj'), 'utf8');
    const refMtl = fs.readFileSync(path.join(REF_VARIANTER_DIR, 'volymer_material.mtl'), 'utf8');

    const res = buildVolumeObjMtl(envRes.features, {
      styleId: 'material',
      profileId: 'stockholm_stil',
    });

    expect(res.objFilename).toBe('volymer_material.obj');
    expect(res.mtlFilename).toBe('volymer_material.mtl');
    expect(res.vertexCount).toBeGreaterThan(50);
    expect(res.faceCount).toBeGreaterThan(20);
    expect(res.materialCount).toBe(6);

    // Exact MTL parity with reference/varianter/volymer_material.mtl
    expect(res.mtl.trim()).toBe(refMtl.trim());

    // Local origin in meter coordinates (~142385.3, ~6582427.1)
    const parseOrigin = (txt: string): [number, number] => {
      const m = txt.match(/dx=([\d.-]+),\s*dy=([\d.-]+)/);
      expect(m).not.toBeNull();
      return [Number(m![1]), Number(m![2])];
    };
    const [actDx, actDy] = parseOrigin(res.obj);
    const [refDx, refDy] = parseOrigin(refObj);
    expect(Math.abs(actDx - refDx)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(actDy - refDy)).toBeLessThanOrEqual(0.01);

    // Parse object names, material uses, vertices, and validate face indices
    const parseObj = (txt: string) => {
      const objs: string[] = [];
      const mats: string[] = [];
      const verts: Array<[number, number, number]> = [];
      const faces: number[][] = [];
      for (const rawLine of txt.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (line.startsWith('o ')) objs.push(line.slice(2));
        else if (line.startsWith('usemtl ')) mats.push(line.slice(7));
        else if (line.startsWith('v ')) {
          const [, xs, ys, zs] = line.split(/\s+/);
          verts.push([Number(xs), Number(ys), Number(zs)]);
        } else if (line.startsWith('f ')) {
          faces.push(line.slice(2).split(/\s+/).map(Number));
        }
      }
      return { objs, mats, verts, faces };
    };

    const actParsed = parseObj(res.obj);
    const refParsed = parseObj(refObj);
    expect(res.obj).toContain('mtllib volymer_material.mtl');
    expect(actParsed.objs).toEqual(refParsed.objs);
    expect(actParsed.mats).toEqual(refParsed.mats);
    expect(actParsed.verts.length).toBe(res.vertexCount);
    expect(actParsed.faces.length).toBe(res.faceCount);

    for (const f of actParsed.faces) {
      expect(f.length).toBeGreaterThanOrEqual(3);
      for (const idx of f) {
        expect(idx).toBeGreaterThanOrEqual(1);
        expect(idx).toBeLessThanOrEqual(actParsed.verts.length);
      }
    }

    // Check local meter coordinates (no CRS jitter) and matching 3D bounding box
    const bboxOfVerts = (vs: ReadonlyArray<readonly [number, number, number]>) => {
      let minX = Infinity;
      let minY = Infinity;
      let minZ = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let maxZ = -Infinity;
      for (const [x, y, z] of vs) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      return [minX, minY, minZ, maxX, maxY, maxZ];
    };
    const actB = bboxOfVerts(actParsed.verts);
    const refB = bboxOfVerts(refParsed.verts);
    for (let k = 0; k < 6; k++) {
      expect(Math.abs(actB[k] - refB[k])).toBeLessThanOrEqual(0.01);
    }
    expect(Math.abs(actB[0])).toBeLessThan(100);
    expect(Math.abs(actB[3])).toBeLessThan(100);
  });
});
