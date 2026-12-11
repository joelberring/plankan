import { describe, expect, it } from 'vitest';
import {
  BoverketCatalog,
  build3dEnvelope,
  exportDetaljplanNgpV4,
  extractPlanMetadata,
  gpkgLayersToEngineLayers,
  validateDetaljplan,
} from '../../src/engine';
import { parseDxfToGrundkarta } from '../../src/io/dxf';
import {
  DXF_LAYER_ADMINISTRATIV,
  DXF_LAYER_ANVANDNING,
  DXF_LAYER_BYGGRATT_3D,
  DXF_LAYER_EGENSKAP_LINJE,
  DXF_LAYER_EGENSKAP_OMRADE,
  DXF_LAYER_EGENSKAP_PUNKT,
  DXF_LAYER_ILLUSTRATION_LINJE,
  DXF_LAYER_ILLUSTRATION_PUNKT,
  DXF_LAYER_ILLUSTRATION_YTA,
  DXF_LAYER_PLANOMRADE,
  DXF_LAYER_TEXT,
  exportPlanToDxfString,
} from '../../src/io/dxfExport';
import { exportGpkg, getDocumentCrsString, isPlanGpkg, loadGpkg } from '../../src/io/gpkg';
import { importDetaljplanNgpV4 } from '../../src/io/ngpImport';
import type { EngineFeature, PlanLayersMap } from '../../src/engine/types';
import { readDemoBytes } from '../setup';

function parseDxfPairs(dxfText: string): Array<readonly [number, string]> {
  const lines = dxfText.replace(/\r\n/g, '\n').split('\n');
  const pairs: Array<readonly [number, string]> = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (!Number.isInteger(code)) {
      throw new Error(`Invalid DXF group code at line ${i + 1}: ${lines[i]}`);
    }
    pairs.push([code, lines[i + 1].trim()]);
  }
  return pairs;
}

describe('M3: NGP v4.1 GeoJSON Import (R3.1) & Layered ASCII DXF Export (R3.2)', () => {
  it('round-trips demo_kvarter.gpkg through NGP v4.1 WGS84 export and importDetaljplanNgpV4 with 0 validation errors', async () => {
    const catalog = BoverketCatalog.load();
    const origDoc = await loadGpkg(readDemoBytes());
    const origLayers = gpkgLayersToEngineLayers(origDoc.layers);
    const origMeta = extractPlanMetadata(origLayers.planomrade);

    // Export to WGS 84 (EPSG:4326) to exercise full CRS reprojection on import
    const ngpWgs84 = exportDetaljplanNgpV4(origLayers, origMeta, {
      sourceCrs: 'EPSG:3011',
      targetCrs: 'EPSG:4326',
      catalog,
    });
    const jsonText = JSON.stringify(ngpWgs84);

    const imported = importDetaljplanNgpV4(jsonText, {
      targetCrs: 'EPSG:3011',
      catalog,
    });

    expect(imported.sourceCrs).toBe('EPSG:4326');
    expect(imported.targetCrs).toBe('EPSG:3011');
    expect(imported.unknownProvisionCodes).toEqual([]);
    expect(imported.importedCount).toBe(ngpWgs84.features.length);
    expect(isPlanGpkg(imported.doc)).toBe(true);
    expect(getDocumentCrsString(imported.doc)).toBe('EPSG:3011');

    // Legal layers match original counts; illustration_* & byggratt_3d are empty on NGP import
    expect(imported.layers.planomrade.length).toBe(origLayers.planomrade.length);
    expect(imported.layers.anvandningsomrade.length).toBe(origLayers.anvandningsomrade.length);
    expect(imported.layers.egenskapsomrade.length).toBe(origLayers.egenskapsomrade.length);
    expect(imported.layers.egenskapslinje.length).toBe(origLayers.egenskapslinje.length);
    expect(imported.layers.egenskapspunkt.length).toBe(origLayers.egenskapspunkt.length);
    expect(imported.layers.administrativ_bestammelse.length).toBe(
      origLayers.administrativ_bestammelse.length,
    );
    expect(imported.layers.planbestammelser.length).toBe(origLayers.planbestammelser.length);
    expect(imported.layers.illustration_yta.length).toBe(0);
    expect(imported.layers.byggratt_3d.length).toBe(0);

    // Coordinates match original SWEREF 99 coordinates within 1e-4 m
    const origPt = origLayers.egenskapspunkt[0].geometry;
    const impPt = imported.layers.egenskapspunkt[0].geometry;
    expect(origPt?.type).toBe('Point');
    expect(impPt?.type).toBe('Point');
    if (origPt?.type === 'Point' && impPt?.type === 'Point') {
      expect(Math.abs(origPt.coordinates[0] - impPt.coordinates[0])).toBeLessThan(1e-4);
      expect(Math.abs(origPt.coordinates[1] - impPt.coordinates[1])).toBeLessThan(1e-4);
    }

    // Passes validateDetaljplan cleanly (0 errors, 1-to-1 planbestammelser consistent)
    const report = validateDetaljplan(imported.layers, 'EPSG:3011', 'imported.gpkg', catalog);
    expect(report.is_valid).toBe(true);
    expect(report.error_count).toBe(0);
    expect(report.summary.is_1to1_consistent).toBe(true);

    // GpkgDocument can be serialized to SQLite GPKG bytes and reloaded cleanly
    const gpkgBytes = await exportGpkg(imported.doc);
    const reloadedDoc = await loadGpkg(gpkgBytes);
    expect(isPlanGpkg(reloadedDoc)).toBe(true);
    expect(reloadedDoc.layers.anvandningsomrade.features.length).toBe(
      origLayers.anvandningsomrade.length,
    );
  });

  it('imports compatible NGP v4.1 GeoJSON using featureType/objekttyp aliases, restores katalog_uuid by code, and flags unknown codes', () => {
    const catalog = BoverketCatalog.load();
    const bEntry = catalog
      .search({ query: 'Bostäder', bestammelsetyp: 'Användningsbestämmelse' })
      .find((e) => e.beteckning === 'B');
    const prickEntry = catalog
      .search({ query: 'prickmark' })
      .find((e) => e.anvandningsform === 'Kvartersmark');
    const lineEntry = catalog
      .allEntries()
      .find((e) => e.anvandningsform === 'Kvartersmark' && e.geometrityp.toLowerCase().includes('linje'));
    const admEntry = catalog.getByCode('DP_KM_Eg_UtokadLovplikt_UtokadeKrav_Bygglov');

    expect(bEntry).toBeDefined();
    expect(prickEntry).toBeDefined();
    expect(lineEntry).toBeDefined();
    expect(admEntry).toBeDefined();

    // Sample SWEREF 99 18 00 rectangle around [150000, 6580000]
    const ring: [number, number][] = [
      [150000, 6580000],
      [150040, 6580000],
      [150040, 6580030],
      [150000, 6580030],
      [150000, 6580000],
    ];
    const subRing: [number, number][] = [
      [150005, 6580005],
      [150035, 6580005],
      [150035, 6580025],
      [150005, 6580025],
      [150005, 6580005],
    ];

    const compatGeoJson: Record<string, unknown> = {
      type: 'FeatureCollection',
      crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::3011' } },
      planmetadata: {
        plan_uuid: '11111111-1111-4111-8111-111111111111',
        kommunkod: '0180',
        kommunnamn: 'Teststad',
        plannamn: 'Kompatibilitetsplan',
        diarienummer: 'Dnr 2026-100',
        genomforandetid_ar: 10,
        huvudmannaskap: 'Kommunalt',
      },
      features: [
        {
          type: 'Feature',
          id: 'plan-1',
          geometry: { type: 'Polygon', coordinates: [ring] },
          properties: {
            featureType: 'Planomrade',
          },
        },
        {
          type: 'Feature',
          id: 'anv-1',
          geometry: { type: 'Polygon', coordinates: [ring] },
          properties: {
            objekttyp: 'anvandningsbestammelse',
            anvandningsbestammelse: {
              bestammelsekod: bEntry!.bestammelsekod,
              beteckning: 'B',
              formulering: bEntry!.bestammelseformulering,
            },
          },
        },
        {
          type: 'Feature',
          id: 'eg-1',
          geometry: { type: 'Polygon', coordinates: [subRing] },
          properties: {
            featureType: 'egenskapsbestammelse',
            egenskapsbestammelse: {
              bestammelsekod: prickEntry!.bestammelsekod,
              beteckning: prickEntry!.beteckning,
              formulering: prickEntry!.bestammelseformulering,
              parametrar: { note: 'Förgård' },
            },
          },
        },
        {
          type: 'Feature',
          id: 'eg-line-1',
          geometry: {
            type: 'LineString',
            coordinates: [
              [150000, 6580000],
              [150040, 6580000],
            ],
          },
          properties: {
            featureType: 'egenskapsbestammelse',
            bestammelsekod: lineEntry!.bestammelsekod,
            beteckning: lineEntry!.beteckning,
            formulering: lineEntry!.bestammelseformulering,
          },
        },
        {
          type: 'Feature',
          id: 'adm-1',
          geometry: null,
          properties: {
            featureType: 'administrativBestammelse',
            bestammelsekod: admEntry!.bestammelsekod,
            beteckning: admEntry!.beteckning,
            formulering: admEntry!.bestammelseformulering,
          },
        },
        {
          type: 'Feature',
          id: 'unknown-1',
          geometry: { type: 'Point', coordinates: [150020, 6580015] },
          properties: {
            featureType: 'egenskapsbestammelse',
            bestammelsekod: 'NON_EXISTENT_CODE_999',
            beteckning: 'x99',
            formulering: 'Okänd bestämmelse',
          },
        },
        {
          type: 'Feature',
          id: 'illust-ignored',
          geometry: { type: 'Point', coordinates: [150010, 6580010] },
          properties: {
            objekt_typ: 'IllustrationPunkt',
          },
        },
      ],
    };

    const res = importDetaljplanNgpV4(compatGeoJson, { targetCrs: 'EPSG:3011', catalog });
    expect(res.unknownProvisionCodes).toEqual(['NON_EXISTENT_CODE_999']);
    expect(res.warnings.some((w) => w.includes('NON_EXISTENT_CODE_999'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('IllustrationPunkt'))).toBe(true);
    expect(res.layers.anvandningsomrade[0].properties.katalog_uuid).toBe(bEntry!.uuid);
    expect(res.layers.egenskapsomrade[0].properties.katalog_uuid).toBe(prickEntry!.uuid);
    expect(res.layers.egenskapsomrade[0].properties.parameter_json).toBe('{"note":"Förgård"}');
    expect(res.layers.egenskapslinje[0].properties.katalog_uuid).toBe(lineEntry!.uuid);
    expect(res.layers.administrativ_bestammelse[0].properties.katalog_uuid).toBe(admEntry!.uuid);
    expect(res.layers.planbestammelser.length).toBeGreaterThanOrEqual(3);
  });

  it('exports demo_kvarter.gpkg + Envelope3DResult to clean layered AC1015 DXF with unique handles, polygon holes, 3D geometry, and round-trips through parseDxfToGrundkarta', async () => {
    const doc = await loadGpkg(readDemoBytes());
    const layers = gpkgLayersToEngineLayers(doc.layers);
    const meta = extractPlanMetadata(layers.planomrade);
    const envelope = build3dEnvelope(layers);

    // Inject a synthetic hole into a cloned planomrade feature to verify hole-ring emission
    const clonedLayers: PlanLayersMap = {
      ...layers,
      anvandningsomrade: layers.anvandningsomrade.map((f, idx): EngineFeature => {
        if (idx !== 0 || f.geometry?.type !== 'MultiPolygon') return f;
        const firstPoly = f.geometry.coordinates[0];
        if (!firstPoly || firstPoly.length === 0) return f;
        const outer = firstPoly[0];
        let sx = 0;
        let sy = 0;
        const n = outer.length - 1;
        for (let i = 0; i < n; i += 1) {
          sx += outer[i][0];
          sy += outer[i][1];
        }
        const cx = sx / n;
        const cy = sy / n;
        const hole: [number, number][] = [
          [cx - 1, cy - 1],
          [cx + 1, cy - 1],
          [cx + 1, cy + 1],
          [cx - 1, cy + 1],
          [cx - 1, cy - 1],
        ];
        return {
          ...f,
          geometry: {
            type: 'MultiPolygon',
            coordinates: [[outer, hole], ...f.geometry.coordinates.slice(1)],
          },
        };
      }),
    };

    const dxf = exportPlanToDxfString(clonedLayers, meta, {
      profileId: 'stockholm_stil',
      envelope,
      include3dEnvelope: true,
      includeIllustrations: false,
    });

    // Header checks: AC1015, INSUNITS=6 (meters), EXTMIN/EXTMAX
    expect(dxf).toContain('$ACADVER\n1\nAC1015\n');
    expect(dxf).toContain('$INSUNITS\n70\n6\n');
    expect(dxf).toContain('$EXTMIN\n');
    expect(dxf).toContain('$EXTMAX\n');

    // All canonical layers declared in LAYER table and used
    for (const lyr of [
      DXF_LAYER_PLANOMRADE,
      DXF_LAYER_ANVANDNING,
      DXF_LAYER_EGENSKAP_OMRADE,
      DXF_LAYER_EGENSKAP_LINJE,
      DXF_LAYER_EGENSKAP_PUNKT,
      DXF_LAYER_ADMINISTRATIV,
      DXF_LAYER_TEXT,
      DXF_LAYER_BYGGRATT_3D,
    ]) {
      expect(dxf).toContain(`\n${lyr}\n`);
    }
    expect(dxf).not.toContain(DXF_LAYER_ILLUSTRATION_YTA);

    // Verify 3DFACE and 3D POLYLINE on DP_BYGGRATT_3D
    expect(dxf).toContain('\n0\n3DFACE\n');
    expect(dxf).toContain('\n0\nPOLYLINE\n');
    expect(dxf).toContain('\n0\nVERTEX\n');
    expect(dxf).toContain('\n0\nSEQEND\n');

    // Verify strictly valid DXF pairs & unique entity/table handles (group code 5, excluding $HANDSEED)
    const pairs = parseDxfPairs(dxf);
    const handles = new Set<string>();
    let inHeader = false;
    let lwClosedCount = 0;
    let textCount = 0;
    let pointCount = 0;
    let face3dCount = 0;

    for (let i = 0; i < pairs.length; i += 1) {
      const [code, val] = pairs[i];
      if (code === 0 && val === 'SECTION' && pairs[i + 1]?.[0] === 2) {
        inHeader = pairs[i + 1][1] === 'HEADER';
      } else if (code === 0 && val === 'ENDSEC') {
        inHeader = false;
      }
      if (code === 5 && !inHeader) {
        expect(handles.has(val), `Duplicate DXF handle ${val}`).toBe(false);
        handles.add(val);
      }
      if (code === 0 && val === 'LWPOLYLINE') {
        // Check closed flag 70=1 exists before next entity
        for (let j = i + 1; j < pairs.length && pairs[j][0] !== 0; j += 1) {
          if (pairs[j][0] === 70 && pairs[j][1] === '1') {
            lwClosedCount += 1;
            break;
          }
        }
      }
      if (code === 0 && val === 'TEXT') textCount += 1;
      if (code === 0 && val === 'POINT') pointCount += 1;
      if (code === 0 && val === '3DFACE') face3dCount += 1;
    }

    // Hole ring adds an extra closed LWPOLYLINE on DP_ANVANDNING
    expect(lwClosedCount).toBeGreaterThanOrEqual(
      layers.planomrade.length + layers.anvandningsomrade.length + 1,
    );
    expect(textCount).toBeGreaterThan(0);
    expect(pointCount).toBe(layers.egenskapspunkt.length);
    expect(face3dCount).toBeGreaterThan(0);

    // Round-trip parseability with parseDxfToGrundkarta in src/io/dxf.ts
    const parsed = parseDxfToGrundkarta(dxf, { sourceCrs: 'EPSG:3011', targetCrs: 'EPSG:3011' });
    expect(parsed.totalFeatures).toBeGreaterThan(0);
    expect(parsed.dxfLayerCount).toBeGreaterThanOrEqual(7);

    const allParsed = Object.values(parsed.layers).flat();
    const dxfLayersSeen = new Set(allParsed.map((f) => String(f.properties.dxf_layer ?? '')));
    expect(dxfLayersSeen.has(DXF_LAYER_PLANOMRADE)).toBe(true);
    expect(dxfLayersSeen.has(DXF_LAYER_ANVANDNING)).toBe(true);
    expect(dxfLayersSeen.has(DXF_LAYER_EGENSKAP_OMRADE)).toBe(true);
    expect(dxfLayersSeen.has(DXF_LAYER_EGENSKAP_LINJE)).toBe(true);
    expect(dxfLayersSeen.has(DXF_LAYER_EGENSKAP_PUNKT)).toBe(true);
    expect(dxfLayersSeen.has(DXF_LAYER_TEXT)).toBe(true);
    expect(dxfLayersSeen.has(DXF_LAYER_BYGGRATT_3D)).toBe(true);

    // Verify parsed TEXT coordinates lie in SWEREF 99 18 00 range
    const textFeats = allParsed.filter((f) => f.properties.dxf_layer === DXF_LAYER_TEXT);
    expect(textFeats.length).toBe(textCount);
    for (const tf of textFeats) {
      expect(tf.geometry?.type).toBe('Point');
      if (tf.geometry?.type === 'Point') {
        expect(tf.geometry.coordinates[0]).toBeGreaterThan(100000);
        expect(tf.geometry.coordinates[1]).toBeGreaterThan(6000000);
      }
    }

    // Optional include3dEnvelope=false & includeIllustrations=true check
    const dxfNo3dWithIllust = exportPlanToDxfString(layers, meta, {
      include3dEnvelope: false,
      includeIllustrations: true,
    });
    expect(dxfNo3dWithIllust).not.toContain(DXF_LAYER_BYGGRATT_3D);
    expect(dxfNo3dWithIllust).toContain(DXF_LAYER_ILLUSTRATION_YTA);
    expect(dxfNo3dWithIllust).toContain(DXF_LAYER_ILLUSTRATION_LINJE);
    expect(dxfNo3dWithIllust).toContain(DXF_LAYER_ILLUSTRATION_PUNKT);
  });
});
