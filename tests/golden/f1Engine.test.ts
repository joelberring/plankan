import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEMO_GPKG_PATH,
  GRUNDKARTA_GPKG_PATH,
  PLANVERKTYGET_ROOT,
  readFileBytes,
  readGoldenJson,
} from '../setup';
import { loadGpkg, getLayerSummary } from '../../src/io/gpkg';
import { formatera, formateraHogst, talFormat } from '../../src/engine/tal';
import {
  SWEREF99_ZONER,
  isRt90Epsg,
  isSweref99Epsg,
  rt90TillSweref,
  swerefTillRt90,
  swerefTillWgs84,
  transformCoord,
  wgs84TillSweref,
} from '../../src/engine/sweref';
import {
  DETALJPLAN_LAYER_NAMES,
  LAYER_SPECS,
  SUPPORTED_CRS,
  extractPlanMetadata,
  syncPlanbestammelserTable,
  uuidv5,
} from '../../src/engine/schema';
import { BoverketCatalog, CATALOG_ATTRIBUTION } from '../../src/engine/catalog';
import {
  blendHexOnWhite,
  getProfile,
  listProfiles,
  resolveFillColor,
} from '../../src/engine/colors';
import { formatProvisions } from '../../src/engine/provisions';
import {
  HTML_ZOOM,
  SBK_GRUNDKARTA_ROWS_LEFT,
  SBK_GRUNDKARTA_ROWS_RIGHT,
  SBK_LEAD_TEXT,
  SBK_NORTH_ARROW_SVG,
  SBK_PT,
  SBK_SECTION_HEADS,
  SKEDE_HANDLING,
  buildSbkGrundkartaLegendData,
  buildSbkProvisionBlocks,
  buildSbkTitleblockData,
  buildSbkUpplysningarData,
  fontScaleForPage,
  formatSbkCaseNumber,
  formatSbkGrundkartaLegendPlainText,
  formatSbkProvisionsPlainText,
  formatSbkTitleblockPlainText,
  formatSbkUpplysningarPlainText,
  sbkScalebarLengthM,
  splitPlanTitle,
} from '../../src/engine/sbk';
import {
  PAGE_SIZES_MM,
  chooseBestScale,
  computeSbkGeometry,
  pageDimensionsMm,
} from '../../src/engine/layout';
import {
  gpkgLayersToEngineLayers,
  validateDetaljplan,
} from '../../src/engine/validator';
import type { PageFormat, PageOrientation, PlanLayersMap } from '../../src/engine/types';

const ENGINE_DIR = path.join(PLANVERKTYGET_ROOT, 'src', 'engine');

function collectEngineTsFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectEngineTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

function collectNumbers(coords: unknown, out: number[] = []): number[] {
  if (typeof coords === 'number') {
    out.push(coords);
    return out;
  }
  if (Array.isArray(coords)) {
    for (const item of coords) collectNumbers(item, out);
  }
  return out;
}

function cloneLayers(layers: PlanLayersMap): PlanLayersMap {
  return {
    planomrade: layers.planomrade.map((f) => ({ ...f, properties: { ...f.properties } })),
    anvandningsomrade: layers.anvandningsomrade.map((f) => ({
      ...f,
      properties: { ...f.properties },
    })),
    egenskapsomrade: layers.egenskapsomrade.map((f) => ({
      ...f,
      properties: { ...f.properties },
    })),
    egenskapslinje: layers.egenskapslinje.map((f) => ({
      ...f,
      properties: { ...f.properties },
    })),
    egenskapspunkt: layers.egenskapspunkt.map((f) => ({
      ...f,
      properties: { ...f.properties },
    })),
    administrativ_bestammelse: layers.administrativ_bestammelse.map((f) => ({
      ...f,
      properties: { ...f.properties },
    })),
    planbestammelser: layers.planbestammelser.map((f) => ({
      ...f,
      properties: { ...f.properties },
    })),
    illustration_yta: layers.illustration_yta.map((f) => ({
      ...f,
      properties: { ...f.properties },
    })),
    illustration_linje: layers.illustration_linje.map((f) => ({
      ...f,
      properties: { ...f.properties },
    })),
    illustration_punkt: layers.illustration_punkt.map((f) => ({
      ...f,
      properties: { ...f.properties },
    })),
    byggratt_3d: layers.byggratt_3d.map((f) => ({
      ...f,
      properties: { ...f.properties },
    })),
  };
}

describe('F1 Pure TypeScript Engine vs Golden Fixtures', () => {
  it('enforces pure src/engine/ invariants: zero DOM/window/document/fetch imports and zero explicit any', () => {
    const files = collectEngineTsFiles(ENGINE_DIR);
    expect(files.length).toBeGreaterThanOrEqual(11);

    const forbiddenGlobals =
      /\b(window|document|navigator|localStorage|sessionStorage|indexedDB|HTMLCanvasElement|fetch|XMLHttpRequest)\b/;
    const forbiddenLayerImports = /from\s+['"]\.\.\/(ui|render|sheet|three|io)\b/;
    const explicitAny = /:\s*any\b|\bas\s+any\b|<any>/;

    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      const stripped = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      const rel = path.relative(PLANVERKTYGET_ROOT, file);
      expect(forbiddenGlobals.test(stripped), `${rel} must not reference browser DOM globals`).toBe(false);
      expect(forbiddenLayerImports.test(stripped), `${rel} must not import ui/render/sheet/three/io`).toBe(false);
      expect(explicitAny.test(stripped), `${rel} must have zero explicit any`).toBe(false);
    }
  });

  it('tal.ts formats Swedish decimals (comma, U+202F thousands, U+2212 minus)', () => {
    expect(formatera(1234.5, 1)).toBe('1\u202F234,5');
    expect(formateraHogst(2.5, 2)).toBe('2,5');
    expect(formateraHogst(3, 2)).toBe('3');
    expect(formatera(-12.3, 1)).toBe('\u221212,3');
    expect(talFormat(2).format(10.5)).toBe('10,5');
  });

  it('sweref.ts projects all EPSG:3006..3018 zones and RT90 accurately', () => {
    expect(Object.keys(SWEREF99_ZONER).length).toBe(13);
    for (let code = 3006; code <= 3018; code += 1) {
      expect(isSweref99Epsg(code)).toBe(true);
      const zon = SWEREF99_ZONER[code];
      const [e, n] = wgs84TillSweref(zon.lon0Grader + 0.35, 59.33, code);
      const [lonBack, latBack] = swerefTillWgs84(e, n, code);
      const [eBack, nBack] = wgs84TillSweref(lonBack, latBack, code);
      expect(Math.abs(eBack - e), `EPSG:${code} E roundtrip`).toBeLessThan(0.0001);
      expect(Math.abs(nBack - n), `EPSG:${code} N roundtrip`).toBeLessThan(0.0001);
    }

    expect(isRt90Epsg(3021)).toBe(true);
    const [rtE, rtN] = swerefTillRt90(142400, 6582400, 3011, 3021);
    const [swE, swN] = rt90TillSweref(rtE, rtN, 3021, 3011);
    // Bursa-Wolf 7-parameter linearized Helmert forward+inverse in proj4 has ~2.6 mm residual
    expect(Math.abs(swE - 142400)).toBeLessThan(0.01);
    expect(Math.abs(swN - 6582400)).toBeLessThan(0.01);

    const [eViaTransform, nViaTransform] = transformCoord(rtE, rtN, 'EPSG:3021', 'EPSG:3011');
    expect(Math.abs(eViaTransform - 142400)).toBeLessThan(0.01);
    expect(Math.abs(nViaTransform - 6582400)).toBeLessThan(0.01);
  });

  it('schema.ts matches fixtures/golden/schema.json exact and syncPlanbestammelserTable produces deterministic UUIDv5', async () => {
    const goldenSchema = readGoldenJson<{
      crs: string;
      layers: Record<
        string,
        {
          geometry_type: string | null;
          has_z: boolean;
          geometry_nullable: boolean;
          fields: Array<{ name: string; sql_type: string; default: unknown }>;
        }
      >;
    }>('schema.json');

    expect(goldenSchema.crs).toBe('EPSG:3011');
    expect([...DETALJPLAN_LAYER_NAMES].sort()).toEqual(Object.keys(goldenSchema.layers).sort());
    expect(Object.keys(LAYER_SPECS).sort()).toEqual(Object.keys(goldenSchema.layers).sort());

    for (const [layerName, gSpec] of Object.entries(goldenSchema.layers)) {
      const tsSpec = LAYER_SPECS[layerName as keyof typeof LAYER_SPECS];
      expect(tsSpec, `Missing LAYER_SPECS.${layerName}`).toBeDefined();
      expect(tsSpec.geometryType).toBe(gSpec.geometry_type);
      expect(tsSpec.hasZ).toBe(gSpec.has_z);
      expect(tsSpec.geometryNullable).toBe(gSpec.geometry_nullable);
      expect(tsSpec.fields.map((f) => [f.name, f.sqlType, f.defaultValue])).toEqual(
        gSpec.fields.map((f) => [f.name, f.sql_type, f.default]),
      );
    }

    for (let code = 3006; code <= 3018; code += 1) {
      expect(SUPPORTED_CRS[`EPSG:${code}`]).toBeTruthy();
    }

    const demoDoc = await loadGpkg(readFileBytes(DEMO_GPKG_PATH));
    const engineLayers = gpkgLayersToEngineLayers(demoDoc.layers);
    const goldenMeta = readGoldenJson<Record<string, unknown>>('plan_metadata.json');
    const extracted = extractPlanMetadata(engineLayers.planomrade);
    expect(extracted).toEqual(goldenMeta);

    const catalog = BoverketCatalog.load();
    const synced = syncPlanbestammelserTable(engineLayers, catalog);
    const existing = demoDoc.layers.planbestammelser.features;
    expect(synced.length).toBe(existing.length);
    for (let i = 0; i < existing.length; i += 1) {
      expect(synced[i].bestammelse_uuid).toBe(existing[i].properties.bestammelse_uuid);
      expect(synced[i].katalog_uuid).toBe(existing[i].properties.katalog_uuid);
      expect(synced[i].beteckning).toBe(existing[i].properties.beteckning);
      expect(synced[i].formulering).toBe(existing[i].properties.formulering);
      expect(synced[i].bfs_sektion).toBe(existing[i].properties.bfs_sektion);
      expect(synced[i].sorteringsordning).toBe(existing[i].properties.sorteringsordning);
      expect(synced[i].kalla_text).toBe(CATALOG_ATTRIBUTION);
    }
    expect(
      uuidv5(
        '6ba7b811-9dad-11d1-80b4-00c04fd430c8',
        'B|f9e056a6-cda8-4b92-a15d-dc70d61dfa36|Bostäder',
      ),
    ).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('catalog.ts loads synchronously via fflate.gunzipSync with 671 active provisions and Swedish decimal placeholders', () => {
    const catalog = BoverketCatalog.load();
    expect(catalog.attribution).toBe('Källa: Boverket, Planbestämmelsekatalogen');
    expect(catalog.allEntries().length).toBe(671);
    for (const entry of catalog.allEntries()) {
      expect(entry.isActiveForNewPlan).toBe(true);
      expect(entry.slutargalla).toBeNull();
      expect(entry.tolkningsbestammelse).toBe(false);
    }

    const bEntry = catalog.getByUuid('f9e056a6-cda8-4b92-a15d-dc70d61dfa36');
    expect(bEntry).not.toBeNull();
    expect(bEntry?.beteckning).toBe('B');

    const resolved = catalog.resolveProvision(
      'ee5f8de3-89b0-479a-a5cb-7439d40623e8',
      { höjd: 16.5 },
      1,
    );
    expect(resolved.beteckning).toBe('h₁');
    expect(resolved.formulering).toBe('Högsta nockhöjd är 16,5 meter.');
    expect(catalog.search({ query: 'Bostäder', anvandningsform: 'Kvartersmark' }).length).toBeGreaterThan(0);
  });

  it('colors.ts matches fixtures/golden/profile_stockholm.json exact', () => {
    const goldenProfile = readGoldenJson<{
      font_family: string;
      boundary_styles: Record<string, unknown>;
      layout_style: Record<string, unknown>;
      fill_by_code: Record<
        string,
        { boverket_name: string; hex_fill: string; rgb: number[]; opacity: number }
      >;
    }>('profile_stockholm.json');

    const profiles = listProfiles();
    expect(profiles).toContain('stockholm_stil');
    expect(profiles).toContain('boverket_standard');
    const stockholm = getProfile('stockholm_stil');
    expect(stockholm.fontFamily).toBe(goldenProfile.font_family);
    expect(stockholm.boundaryStyles).toEqual(goldenProfile.boundary_styles);
    expect(stockholm.layoutStyle).toEqual(goldenProfile.layout_style);

    for (const [code, expected] of Object.entries(goldenProfile.fill_by_code)) {
      const actual = resolveFillColor(null, code, 'stockholm_stil');
      expect(actual.boverketName, `color name for ${code}`).toBe(expected.boverket_name);
      expect(actual.hexFill.toUpperCase(), `hex for ${code}`).toBe(expected.hex_fill.toUpperCase());
      expect([...actual.rgb], `rgb for ${code}`).toEqual(expected.rgb);
      expect(actual.opacity, `opacity for ${code}`).toBeCloseTo(expected.opacity, 6);
    }

    expect(blendHexOnWhite('#000000', 0.5)).toBe('#808080');
  });

  it('provisions.ts matches fixtures/golden/provisions.json exact text and 1-to-1 consistency', async () => {
    const goldenProvisions = readGoldenJson<{
      sections: Array<{ num: number; title: string; items: Array<Record<string, unknown>> }>;
      is_1to1_consistent: boolean;
    }>('provisions.json');

    const demoDoc = await loadGpkg(readFileBytes(DEMO_GPKG_PATH));
    const engineLayers = gpkgLayersToEngineLayers(demoDoc.layers);
    const meta = extractPlanMetadata(engineLayers.planomrade);
    const formatted = formatProvisions(engineLayers, meta, 'EPSG:3011');

    expect(formatted.is1To1Consistent).toBe(goldenProvisions.is_1to1_consistent);
    expect(formatted.sections.length).toBe(goldenProvisions.sections.length);

    for (let sIdx = 0; sIdx < goldenProvisions.sections.length; sIdx += 1) {
      const expectedSec = goldenProvisions.sections[sIdx];
      const actualSec = formatted.sections[sIdx];
      expect(actualSec.num).toBe(expectedSec.num);
      expect(actualSec.title).toBe(expectedSec.title);
      expect(actualSec.items.length).toBe(expectedSec.items.length);

      for (let i = 0; i < expectedSec.items.length; i += 1) {
        const expItem = expectedSec.items[i];
        const actItem = actualSec.items[i] as unknown as Record<string, unknown>;
        for (const [k, v] of Object.entries(expItem)) {
          expect(actItem[k], `section ${expectedSec.num} item ${i} field ${k}`).toEqual(v);
        }
      }
    }
  });

  it('sbk.ts matches fixtures/golden/sbk_texts.json exact text', async () => {
    const goldenTexts = readGoldenJson<{
      lead_text: string;
      section_heads: Record<string, string>;
      skede_handling: Record<string, string>;
      font_pt_at_B2: Record<string, number>;
      html_zoom_qgis_only: number;
      split_plan_title: Record<string, [string, string]>;
      case_number: Record<string, string>;
      scalebar_m: Record<string, number>;
      provisions_text: string;
      titleblock_text: string;
      upplysningar_text: string;
      grundkarta_legend_rows: Array<[string, string]>;
      grundkarta_legend_text: string;
      north_arrow_svg: string;
    }>('sbk_texts.json');

    expect(SBK_LEAD_TEXT).toBe(goldenTexts.lead_text);
    for (const [secKey, head] of Object.entries(goldenTexts.section_heads)) {
      expect(SBK_SECTION_HEADS[Number(secKey)]).toBe(head);
    }
    expect(SKEDE_HANDLING).toEqual(goldenTexts.skede_handling);
    expect(SBK_PT).toEqual(goldenTexts.font_pt_at_B2);
    expect(HTML_ZOOM).toBeCloseTo(goldenTexts.html_zoom_qgis_only, 4);

    for (const [fullTitle, expectedSplit] of Object.entries(goldenTexts.split_plan_title)) {
      expect(splitPlanTitle(fullTitle)).toEqual(expectedSplit);
    }
    for (const [rawDnr, expectedDnr] of Object.entries(goldenTexts.case_number)) {
      expect(formatSbkCaseNumber(rawDnr, 'S-Dp')).toBe(expectedDnr);
    }
    for (const [scaleStr, expectedLen] of Object.entries(goldenTexts.scalebar_m)) {
      expect(sbkScalebarLengthM(Number(scaleStr))).toBe(expectedLen);
    }

    const demoDoc = await loadGpkg(readFileBytes(DEMO_GPKG_PATH));
    const engineLayers = gpkgLayersToEngineLayers(demoDoc.layers);
    const meta = extractPlanMetadata(engineLayers.planomrade);
    const formatted = formatProvisions(engineLayers, meta, 'EPSG:3011');

    const provBlocks = buildSbkProvisionBlocks(formatted, meta, 'stockholm_stil');
    expect(formatSbkProvisionsPlainText(provBlocks)).toBe(goldenTexts.provisions_text);

    const tbData = buildSbkTitleblockData(meta, {}, 'stockholm_stil');
    expect(formatSbkTitleblockPlainText(tbData)).toBe(goldenTexts.titleblock_text);

    const upData = buildSbkUpplysningarData({}, false);
    expect(formatSbkUpplysningarPlainText(upData)).toBe(goldenTexts.upplysningar_text);

    const allGkRows = [...SBK_GRUNDKARTA_ROWS_LEFT, ...SBK_GRUNDKARTA_ROWS_RIGHT].map((r) => [
      r[0],
      r[1],
    ]);
    expect(allGkRows).toEqual(goldenTexts.grundkarta_legend_rows);

    const gkData = buildSbkGrundkartaLegendData(meta, {}, 'stockholm_stil');
    expect(formatSbkGrundkartaLegendPlainText(gkData)).toBe(goldenTexts.grundkarta_legend_text);

    expect(SBK_NORTH_ARROW_SVG).toBe(goldenTexts.north_arrow_svg);
  });

  it('layout.ts matches all 42 entries in fixtures/golden/sbk_geometry.json within ±0.05 mm', () => {
    const goldenGeo = readGoldenJson<
      Record<
        string,
        {
          page_mm: [number, number];
          font_scale: number;
          boxes: Record<string, [number, number, number, number]>;
        }
      >
    >('sbk_geometry.json');

    const entries = Object.entries(goldenGeo);
    expect(entries.length).toBe(42);

    for (const [key, expected] of entries) {
      const [fmtStr, orientStr, colStr] = key.split('_');
      const pageFormat = fmtStr as PageFormat;
      const orientation = orientStr as PageOrientation;
      const nCols = Number(colStr.replace('col', ''));

      const pageMm = pageDimensionsMm({ pageFormat, orientation });
      expect(Math.abs(pageMm[0] - expected.page_mm[0]), `${key} page_mm[0]`).toBeLessThanOrEqual(0.05);
      expect(Math.abs(pageMm[1] - expected.page_mm[1]), `${key} page_mm[1]`).toBeLessThanOrEqual(0.05);

      const baseDims = PAGE_SIZES_MM[pageFormat];
      const fs = fontScaleForPage(baseDims[0], baseDims[1]);
      expect(Math.abs(fs - expected.font_scale), `${key} font_scale`).toBeLessThanOrEqual(0.001);

      const boxes = computeSbkGeometry({ pageFormat, orientation }, nCols);
      expect(Object.keys(boxes).sort()).toEqual(Object.keys(expected.boxes).sort());
      for (const [boxName, expRect] of Object.entries(expected.boxes)) {
        const actRect = boxes[boxName];
        for (let i = 0; i < 4; i += 1) {
          expect(
            Math.abs(actRect[i] - expRect[i]),
            `${key}.${boxName}[${i}]: ${actRect[i]} vs ${expRect[i]}`,
          ).toBeLessThanOrEqual(0.05);
        }
      }
    }

    // Also verify A4 support and chooseBestScale
    expect(pageDimensionsMm({ pageFormat: 'A4', orientation: 'landscape' })).toEqual([297, 210]);
    expect(fontScaleForPage(297, 210)).toBe(0.6);
    expect(chooseBestScale(140, 110, 500, 400)).toBe(500);
  });

  it('validator.ts matches fixtures/golden/validation.json on demo_kvarter and catches PBL/topology errors', async () => {
    const goldenVal = readGoldenJson<{
      crs: string;
      is_valid: boolean;
      error_count: number;
      warning_count: number;
      info_count: number;
      summary: Record<string, unknown>;
      issues: unknown[];
    }>('validation.json');

    const demoDoc = await loadGpkg(readFileBytes(DEMO_GPKG_PATH));
    const engineLayers = gpkgLayersToEngineLayers(demoDoc.layers);
    const catalog = BoverketCatalog.load();
    const report = validateDetaljplan(engineLayers, 'EPSG:3011', 'demo_kvarter.gpkg', catalog);

    expect(report.crs).toBe(goldenVal.crs);
    expect(report.is_valid).toBe(goldenVal.is_valid);
    expect(report.error_count).toBe(goldenVal.error_count);
    expect(report.warning_count).toBe(goldenVal.warning_count);
    expect(report.info_count).toBe(goldenVal.info_count);
    expect(report.summary).toEqual(goldenVal.summary);
    expect(report.issues).toEqual(goldenVal.issues);

    // Negative test 1: genomforandetid_ar outside 5..15 -> META_GENOMFORANDETID
    const badMeta = cloneLayers(engineLayers);
    badMeta.planomrade[0].properties.genomforandetid_ar = 3;
    const rMeta = validateDetaljplan(badMeta, 'EPSG:3011', 'bad_meta.gpkg', catalog);
    expect(rMeta.is_valid).toBe(false);
    expect(rMeta.issues.some((i) => i.code === 'META_GENOMFORANDETID')).toBe(true);

    // Negative test 2: missing anvandningsomrade -> TOPOLOGY_GAP
    const badGap = cloneLayers(engineLayers);
    badGap.anvandningsomrade = badGap.anvandningsomrade.slice(0, 4);
    const rGap = validateDetaljplan(badGap, 'EPSG:3011', 'bad_gap.gpkg', catalog);
    expect(rGap.is_valid).toBe(false);
    expect(rGap.issues.some((i) => i.code === 'TOPOLOGY_GAP')).toBe(true);

    // Negative test 3: empty planbestammelser -> PROVISIONS_1TO1_MISMATCH
    const bad1to1 = cloneLayers(engineLayers);
    bad1to1.planbestammelser = [];
    const r1to1 = validateDetaljplan(bad1to1, 'EPSG:3011', 'bad_1to1.gpkg', catalog);
    expect(r1to1.is_valid).toBe(false);
    expect(r1to1.issues.some((i) => i.code === 'PROVISIONS_1TO1_MISMATCH')).toBe(true);

    // Negative test 4: unknown/inactive catalog UUID -> CATALOG_UNKNOWN_UUID / CATALOG_INACTIVE_UUID
    const badCat = cloneLayers(engineLayers);
    badCat.anvandningsomrade[0].properties.katalog_uuid = '00000000-0000-0000-0000-000000000000';
    const rCat = validateDetaljplan(badCat, 'EPSG:3011', 'bad_cat.gpkg', catalog);
    expect(rCat.is_valid).toBe(false);
    expect(rCat.issues.some((i) => i.code === 'CATALOG_UNKNOWN_UUID')).toBe(true);
  });

  it('grundkarta_layers.json & layer_*.geojson match fixtures within ±0.001 m', async () => {
    const expectedGkLayers = readGoldenJson<string[]>('grundkarta_layers.json');
    const gkDoc = await loadGpkg(readFileBytes(GRUNDKARTA_GPKG_PATH));
    expect(getLayerSummary(gkDoc).map((l) => l.tableName).sort()).toEqual(
      expectedGkLayers.slice().sort(),
    );

    const demoDoc = await loadGpkg(readFileBytes(DEMO_GPKG_PATH));
    const goldenMeta = readGoldenJson<Record<string, unknown>>('plan_metadata.json');
    const planProps = demoDoc.layers.planomrade.features[0].properties;
    for (const [k, v] of Object.entries(goldenMeta)) {
      if (v !== null) expect(planProps[k]).toEqual(v);
    }

    for (const layerName of [
      'planomrade',
      'anvandningsomrade',
      'egenskapsomrade',
      'egenskapslinje',
      'egenskapspunkt',
    ] as const) {
      const golden = readGoldenJson<{
        features: Array<{ geometry: { coordinates: unknown } | null }>;
      }>(`layer_${layerName}.geojson`);
      const actualFeats = demoDoc.layers[layerName].features;
      expect(actualFeats.length).toBe(golden.features.length);
      golden.features.forEach((gf, idx) => {
        const aNums = collectNumbers(
          actualFeats[idx].geometry && 'coordinates' in actualFeats[idx].geometry
            ? actualFeats[idx].geometry.coordinates
            : [],
        );
        const eNums = collectNumbers(gf.geometry?.coordinates ?? []);
        expect(aNums.length).toBe(eNums.length);
        for (let i = 0; i < eNums.length; i += 1) {
          expect(Math.abs(aNums[i] - eNums[i])).toBeLessThanOrEqual(0.001);
        }
      });
    }
  });
});
