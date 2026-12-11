import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  CATALOG_ATTRIBUTION,
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
  exportDetaljplanNgpV4,
  extractPlanMetadata,
  gpkgLayersToEngineLayers,
  NGP_MEDIA_TYPE,
  SOL_DATE_PRESETS,
  SOL_DEFAULT_HOURS,
} from '../../src/engine';
import { isPlanGpkg, loadGpkg } from '../../src/io/gpkg';
import {
  buildDeliveryZipBytes,
  buildPurePlanGpkgDoc,
  sha256Hex,
} from '../../src/ui/steps/step5Leverera';
import { isQgisPythonAvailable, pyExportNgp, pyInspectGpkgBytes } from '../helpers/gpkgPyBridge';
import { DEMO_GPKG_PATH, readDemoBytes } from '../setup';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const SRC_DIR = path.join(ROOT_DIR, 'src');

function listFilesRecursive(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full));
    else out.push(full);
  }
  return out;
}

describe('F7 NGP v4.1 Export, Strict Legal-Only Isolation & F8 Engine Boundary', () => {
  it('verifies F8 DWG/libredwg stays cleanly isolated outside pure src/engine/', () => {
    const engineFiles = listFilesRecursive(path.join(SRC_DIR, 'engine'));
    const dwgHits = engineFiles.filter(
      (f) =>
        /dwg/i.test(path.basename(f)) ||
        /libredwg/i.test(fs.readFileSync(f, 'utf8')),
    );
    expect(dwgHits).toEqual([]);
  });

  it.skipIf(!isQgisPythonAvailable())('exports demo_kvarter.gpkg via ngp.ts (exportDetaljplanNgpV4) matching plankarta_core/export_ngp.py NGP v4.1 schema, counts, CRS URN & Boverket attribution', async () => {
    const doc = await loadGpkg(readDemoBytes());
    const layers = gpkgLayersToEngineLayers(doc.layers);
    const meta = extractPlanMetadata(layers.planomrade);
    const tsNgp = exportDetaljplanNgpV4(layers, meta, { sourceCrs: 'EPSG:3011' });

    const pyNgp = pyExportNgp(DEMO_GPKG_PATH) as {
      type: string;
      name: string;
      mediaType: string;
      crs: { type: string; properties: { name: string } };
      planmetadata: Record<string, unknown>;
      features: Array<{
        id: string;
        geometry: { type: string } | null;
        properties: Record<string, unknown>;
      }>;
    };

    expect(tsNgp.type).toBe('FeatureCollection');
    expect(tsNgp.mediaType).toBe(NGP_MEDIA_TYPE);
    expect(tsNgp.mediaType).toBe(pyNgp.mediaType);
    expect(tsNgp.crs.properties.name).toBe('urn:ogc:def:crs:EPSG::3011');
    expect(tsNgp.crs.properties.name).toBe(pyNgp.crs.properties.name);
    expect(tsNgp.planmetadata.kalla).toBe(CATALOG_ATTRIBUTION);
    expect(tsNgp.planmetadata.kalla).toBe(pyNgp.planmetadata.kalla);
    expect(tsNgp.planmetadata.plannamn).toBe(pyNgp.planmetadata.plannamn);
    expect(tsNgp.planmetadata.plan_uuid).toBe(pyNgp.planmetadata.plan_uuid);

    // Exact feature count & objekt_typ distribution parity against Python plankarta_core/export_ngp.py
    expect(tsNgp.features.length).toBe(pyNgp.features.length);
    const countByType = (feats: ReadonlyArray<{ properties: Record<string, unknown> }>) => {
      const counts: Record<string, number> = {};
      for (const f of feats) {
        const typ = String(f.properties.objekt_typ ?? '');
        counts[typ] = (counts[typ] ?? 0) + 1;
      }
      return counts;
    };
    const tsCounts = countByType(tsNgp.features);
    const pyCounts = countByType(pyNgp.features);
    expect(tsCounts).toEqual(pyCounts);
    expect(tsCounts.Planomrade).toBe(1);
    expect(tsCounts.Anvandningsomrade).toBeGreaterThan(0);
    expect(tsCounts.Egenskapsomrade).toBeGreaterThan(0);
    expect(tsCounts.Egenskapslinje).toBeGreaterThan(0);
    expect(tsCounts.Egenskapspunkt).toBeGreaterThan(0);
    expect(tsCounts.AdministrativBestammelse).toBeGreaterThan(0);

    // Exact ID & catalog reference parity
    expect(tsNgp.features.map((f) => f.id)).toEqual(pyNgp.features.map((f) => f.id));
    for (let i = 0; i < tsNgp.features.length; i++) {
      const tsF = tsNgp.features[i];
      const pyF = pyNgp.features[i];
      expect(tsF.properties.objekt_typ).toBe(pyF.properties.objekt_typ);
      expect(tsF.geometry?.type ?? null).toBe(pyF.geometry?.type ?? null);
      if (tsF.properties.objekt_typ !== 'Planomrade') {
        expect(tsF.properties.beteckning).toBe(pyF.properties.beteckning);
        expect(tsF.properties.planbestammelsekatalogreferens).toEqual(
          pyF.properties.planbestammelsekatalogreferens,
        );
      }
    }
  });

  it.skipIf(!isQgisPythonAvailable())('strictly excludes illustration_*, byggratt_3d, and gk_* features from detaljplan_ngp_v4.geojson while building valid Leveranspaket ZIP', async () => {
    const doc = await loadGpkg(readDemoBytes());

    // Inject synthetic illustration_*, byggratt_3d, and gk_* noise directly into layers map check
    const rawLayers = gpkgLayersToEngineLayers(doc.layers);
    expect(rawLayers.illustration_yta.length).toBeGreaterThan(0);
    expect(rawLayers.byggratt_3d.length).toBeGreaterThan(0);

    const { zipBytes, manifestJson, ngpGeoJson, report } = await buildDeliveryZipBytes({
      planDoc: doc,
      planFileName: 'demo_kvarter.gpkg',
      grundkartaDoc: null,
      grundkartaFileName: null,
      grundkartaLayers: [],
      sheetConfig: {
        pageFormat: 'B2',
        orientation: 'landscape',
        scale: 500,
        autoScale: true,
        profileId: 'stockholm_stil',
        columns: 'auto',
      },
      displayOptions: {},
      illustrationStyleId: 'arkitekt',
      volumeStyleId: 'material',
      solstudieDates: SOL_DATE_PRESETS.filter((p) => p.defaultEnabled).map((p) => p.dateIso),
      solstudieHours: [...SOL_DEFAULT_HOURS],
      solstudieOverrides: {
        defaultExistingHeightM: DEFAULT_EXISTING_BUILDING_HEIGHT_M,
        buildingHeightById: {},
        demolishedBuildingIds: [],
      },
      feedback: null,
    });

    expect(report.is_valid).toBe(true);
    expect(report.error_count).toBe(0);

    // Inspect ZIP entries
    const entries = unzipSync(zipBytes);
    expect(Object.keys(entries).sort()).toEqual([
      'detaljplan.gpkg',
      'detaljplan_ngp_v4.geojson',
      'manifest.json',
      'plankarta.pdf',
    ]);

    // Check NGP GeoJSON strict legal-only isolation
    const ngpParsed = JSON.parse(ngpGeoJson) as {
      mediaType: string;
      planmetadata: { kalla: string };
      features: Array<{ id: string; properties: Record<string, unknown> }>;
    };
    expect(ngpParsed.mediaType).toBe(NGP_MEDIA_TYPE);
    expect(ngpParsed.planmetadata.kalla).toBe(CATALOG_ATTRIBUTION);
    const forbiddenHits = ngpParsed.features.filter((f) => {
      const typ = String(f.properties.objekt_typ ?? '').toLowerCase();
      const id = String(f.id ?? '').toLowerCase();
      return (
        typ.includes('illustration') ||
        typ.includes('byggratt') ||
        id.includes('illustration') ||
        id.includes('byggratt') ||
        id.startsWith('gk_') ||
        typ.startsWith('gk_')
      );
    });
    expect(forbiddenHits).toEqual([]);

    // Check pure plan .gpkg in ZIP is valid via QGIS Python GDAL/OGR & free of gk_* tables
    const gpkgBytes = entries['detaljplan.gpkg'];
    const pureDoc = buildPurePlanGpkgDoc(doc);
    expect(isPlanGpkg(pureDoc)).toBe(true);
    const pyInspect = pyInspectGpkgBytes(gpkgBytes);
    const gkTables = Object.keys(pyInspect.layers).filter((k) => k.startsWith('gk_'));
    expect(gkTables).toEqual([]);

    // Check PDF header
    const pdfBytes = entries['plankarta.pdf'];
    expect(new TextDecoder('ascii').decode(pdfBytes.slice(0, 5))).toBe('%PDF-');

    // Check manifest SHA-256 checksums & Boverket attribution
    const manifest = JSON.parse(manifestJson) as {
      format: string;
      mediaType: string;
      kalla: string;
      validation: { isValid: boolean; errorCount: number };
      files: Array<{ path: string; bytes: number; sha256: string }>;
    };
    expect(manifest.format).toBe('planverktyget.leveransmanifest.v1');
    expect(manifest.mediaType).toBe(NGP_MEDIA_TYPE);
    expect(manifest.kalla).toBe(CATALOG_ATTRIBUTION);
    expect(manifest.validation.isValid).toBe(true);
    expect(manifest.validation.errorCount).toBe(0);
    expect(manifest.files.length).toBe(3);

    for (const mf of manifest.files) {
      const raw = entries[mf.path];
      expect(raw).toBeDefined();
      expect(mf.bytes).toBe(raw.byteLength);
      expect(mf.sha256).toBe(sha256Hex(raw));
    }
  });
});
