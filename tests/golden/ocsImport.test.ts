import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ocsTransform } from '../../src/engine/ocs';
import { classifyDxfLayerToGrundkarta, parseDxfToGrundkarta } from '../../src/io/dxf';
import { convertDwgDatabaseToGrundkarta } from '../../src/io/dwg';
import type { EngineFeature, EngineGeometry } from '../../src/engine/types';

type DwgDatabase = Parameters<typeof convertDwgDatabaseToGrundkarta>[0];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEMO = path.resolve(__dirname, '..', '..', 'fixtures', 'demo');

interface OcsCase {
  readonly namn: string;
  readonly lager: string;
  readonly extrusion: readonly [number, number, number];
  readonly elevation: number;
  readonly ocs_xy: readonly (readonly [number, number])[];
  readonly forvantat_wcs_xy: readonly (readonly [number, number])[];
}

const expected = JSON.parse(
  fs.readFileSync(path.join(DEMO, 'ocs_test_forvantat.json'), 'utf8'),
) as { fall: OcsCase[] };

function coordsOf(geom: EngineGeometry | null): [number, number][] {
  if (!geom) return [];
  switch (geom.type) {
    case 'Point':
      return [[geom.coordinates[0], geom.coordinates[1]]];
    case 'MultiLineString':
      return geom.coordinates.flatMap((l) => l.map((c) => [c[0], c[1]] as [number, number]));
    case 'MultiPolygon':
      return geom.coordinates.flatMap((p) =>
        p.flatMap((r) => r.map((c) => [c[0], c[1]] as [number, number])),
      );
    default:
      return [];
  }
}

function allFeatures(layers: Readonly<Record<string, readonly EngineFeature[]>>): {
  table: string;
  f: EngineFeature;
}[] {
  return Object.entries(layers).flatMap(([table, fs_]) => fs_.map((f) => ({ table, f })));
}

/** Largest distance from an expected point to the nearest vertex of the feature. */
function maxDeviation(f: EngineFeature, pts: readonly (readonly [number, number])[]): number {
  const got = coordsOf(f.geometry);
  return Math.max(
    ...pts.map((q) => Math.min(...got.map((p) => Math.hypot(p[0] - q[0], p[1] - q[1])))),
  );
}

describe('OCS (extrusion) handling in CAD import', () => {
  it('ocsTransform: default and zero extrusion are identity, (0,0,-1) mirrors X', () => {
    expect(ocsTransform({ x: 0, y: 0, z: 1 })).toBeNull();
    expect(ocsTransform({ x: 0, y: 0, z: 0 })).toBeNull();
    expect(ocsTransform(undefined)).toBeNull();
    const flip = ocsTransform({ x: 0, y: 0, z: -1 });
    expect(flip?.flipped).toBe(true);
    expect(flip?.tilted).toBe(false);
    const [x, y] = flip!.toWcs(150000, 6580000, 0);
    expect(x).toBeCloseTo(-150000, 9);
    expect(y).toBeCloseTo(6580000, 9);
  });

  it('DXF: every LWPOLYLINE lands on its WCS position within 1 mm', () => {
    const dxf = fs.readFileSync(path.join(DEMO, 'ocs_test.dxf'));
    const result = parseDxfToGrundkarta(new Uint8Array(dxf), { sourceCrs: 'EPSG:3011' });
    const feats = allFeatures(result.layers);
    for (const c of expected.fall) {
      const cands = feats.filter(
        ({ f }) => f.properties.dxf_layer === c.lager && f.properties.entity_type === 'LWPOLYLINE',
      );
      expect(cands.length, c.namn).toBeGreaterThan(0);
      const best = Math.min(...cands.map(({ f }) => maxDeviation(f, c.forvantat_wcs_xy)));
      expect(best, c.namn).toBeLessThan(0.001);
    }
  });

  it('DWG: tilted and mirrored LWPOLYLINEs land on their WCS position within 1 mm', () => {
    const entities = expected.fall.map((c) => ({
      type: 'LWPOLYLINE',
      layer: c.lager,
      flag: 0,
      elevation: c.elevation,
      extrusionDirection: { x: c.extrusion[0], y: c.extrusion[1], z: c.extrusion[2] },
      vertices: c.ocs_xy.map(([x, y]) => ({ x, y, bulge: 0 })),
    }));
    const db = { entities, tables: { BLOCK_RECORD: { entries: [] } } } as unknown as DwgDatabase;
    const result = convertDwgDatabaseToGrundkarta(db, { sourceCrs: 'EPSG:3011' });
    const feats = allFeatures(result.layers);
    for (const c of expected.fall) {
      const cands = feats.filter(({ f }) => f.properties.dxf_layer === c.lager);
      expect(cands.length, c.namn).toBeGreaterThan(0);
      const best = Math.min(...cands.map(({ f }) => maxDeviation(f, c.forvantat_wcs_xy)));
      expect(best, c.namn).toBeLessThan(0.001);
    }
  });

  it('tilted polylines get no height from their OCS elevation', () => {
    const tilted = expected.fall.filter((c) => Math.abs(c.extrusion[2]) < 0.9999);
    const entities = tilted.map((c) => ({
      type: 'LWPOLYLINE',
      layer: c.lager,
      flag: 0x008,
      elevation: c.elevation,
      extrusionDirection: { x: c.extrusion[0], y: c.extrusion[1], z: c.extrusion[2] },
      vertices: c.ocs_xy.map(([x, y]) => ({ x, y, bulge: 0 })),
    }));
    const db = { entities, tables: { BLOCK_RECORD: { entries: [] } } } as unknown as DwgDatabase;
    const result = convertDwgDatabaseToGrundkarta(db, {});
    for (const { f } of allFeatures(result.layers)) {
      expect(f.properties.hojd ?? null).toBeNull();
    }
  });

  it('classifies spaced Stockholm layer names for contours and their labels', () => {
    expect(classifyDxfLayerToGrundkarta('10 m - glhB')).toBe('gk_hojdkurvor');
    expect(classifyDxfLayerToGrundkarta('5 m - glhB')).toBe('gk_hojdkurvor');
    expect(classifyDxfLayerToGrundkarta('Jämn - glhB')).toBe('gk_hojdkurvor');
    expect(classifyDxfLayerToGrundkarta('Udda - glhB')).toBe('gk_hojdkurvor');
    expect(classifyDxfLayerToGrundkarta('5 m - thB')).toBe('gk_hojdkurvor');
    expect(classifyDxfLayerToGrundkarta('Jämn - thB')).toBe('gk_hojdkurvor');
    expect(classifyDxfLayerToGrundkarta('Markhöjd - thB')).not.toBe('gk_hojdkurvor');
    expect(classifyDxfLayerToGrundkarta('Slänt - glB')).not.toBe('gk_hojdkurvor');
  });
});
