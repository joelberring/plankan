import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Polygon as PcPolygon } from 'polygon-clipping';
import { describe, expect, it } from 'vitest';
import {
  computeSolarPositionStockholm,
  computeVectorShadows,
  stockholmLocalToUtc,
  type EngineFeature,
} from '../../src/engine';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const GOLDEN_SOL_PATH = path.join(ROOT_DIR, 'fixtures', 'golden', 'solposition.json');

interface GoldenSolEntry {
  readonly lokal_tid: string;
  readonly utc: string;
  readonly solhojd_grader: number;
  readonly azimut_grader: number;
  readonly skuggfaktor_m_per_m: number | null;
  readonly sol_over_horisont: boolean;
}

interface GoldenSolJson {
  readonly punkt: {
    readonly E_3011: number;
    readonly N_3011: number;
    readonly lat: number;
    readonly lon: number;
  };
  readonly tolerans: {
    readonly grader: number;
    readonly skuggfaktor_relativ: number;
  };
  readonly varden: readonly GoldenSolEntry[];
}

function allPolyVerts(polys: readonly PcPolygon[]): Array<readonly [number, number]> {
  const out: Array<readonly [number, number]> = [];
  for (const p of polys) {
    for (const r of p) {
      for (const pt of r) {
        out.push([pt[0], pt[1]]);
      }
    }
  }
  return out;
}

describe('F6S Solstudie — NOAA/Meeus Solar Position, DST & Shadow Polygons', () => {
  it('skeleton sanity: solposition.json contains 20 golden entries', () => {
    expect(fs.existsSync(GOLDEN_SOL_PATH)).toBe(true);
    const golden = JSON.parse(fs.readFileSync(GOLDEN_SOL_PATH, 'utf8')) as GoldenSolJson;
    expect(golden.varden.length).toBe(20);
    expect(golden.tolerans.grader).toBe(0.01);
  });

  it('matches all 20 golden solar positions in fixtures/golden/solposition.json within ±0.01° (altitude, azimuth, sol_over_horisont, skuggfaktor)', () => {
    const golden = JSON.parse(fs.readFileSync(GOLDEN_SOL_PATH, 'utf8')) as GoldenSolJson;
    const { E_3011, N_3011 } = golden.punkt;

    for (const entry of golden.varden) {
      const dateIso = entry.lokal_tid.slice(0, 10);
      const timeStr = entry.lokal_tid.slice(11, 16);
      const actual = computeSolarPositionStockholm(dateIso, timeStr, E_3011, N_3011, 'EPSG:3011', false);

      expect(actual.utcIso).toBe(entry.utc);
      expect(actual.localIso).toBe(entry.lokal_tid);
      expect(actual.solOverHorisont).toBe(entry.sol_over_horisont);
      expect(Math.abs(actual.solhojdGrader - entry.solhojd_grader)).toBeLessThanOrEqual(
        golden.tolerans.grader,
      );

      const rawAzDiff = Math.abs(actual.azimutGrader - entry.azimut_grader);
      const azDiff = Math.min(rawAzDiff, 360.0 - rawAzDiff);
      expect(azDiff).toBeLessThanOrEqual(golden.tolerans.grader);

      if (entry.skuggfaktor_m_per_m === null) {
        expect(actual.skuggfaktorMPerM).toBeNull();
      } else {
        expect(actual.skuggfaktorMPerM).not.toBeNull();
        const relErr =
          Math.abs((actual.skuggfaktorMPerM ?? 0) - entry.skuggfaktor_m_per_m) /
          entry.skuggfaktor_m_per_m;
        expect(relErr).toBeLessThanOrEqual(golden.tolerans.skuggfaktor_relativ);
      }
    }
  });

  it('handles Europe/Stockholm DST transition accurately (2027-03-27 CET UTC+1 vs 2027-03-28 CEST UTC+2)', () => {
    const cet = stockholmLocalToUtc('2027-03-27', '12:00');
    expect(cet.offsetMinutes).toBe(60);
    expect(cet.localIso).toBe('2027-03-27T12:00:00+01:00');
    expect(cet.utcIso).toBe('2027-03-27T11:00:00Z');

    const cest = stockholmLocalToUtc('2027-03-28', '12:00');
    expect(cest.offsetMinutes).toBe(120);
    expect(cest.localIso).toBe('2027-03-28T12:00:00+02:00');
    expect(cest.utcIso).toBe('2027-03-28T10:00:00Z');

    const solCet = computeSolarPositionStockholm('2027-03-27', '12:00', 142400, 6582400, 'EPSG:3011');
    const solCest = computeSolarPositionStockholm('2027-03-28', '12:00', 142400, 6582400, 'EPSG:3011');
    // Because 12:00 CEST is 10:00 UTC (1 hour earlier solar time), azimuth is ~15° further east
    expect(solCet.azimutGrader - solCest.azimutGrader).toBeGreaterThan(12);
    expect(solCet.azimutGrader - solCest.azimutGrader).toBeLessThan(18);
  });

  it('casts analytical flat-roof 10x10x20 m shadow on 21 June 12:00 with tip distance 20 * skuggfaktor (~15.07 m ±0.01 m) along azimuth + 180°', () => {
    const sol = computeSolarPositionStockholm('2027-06-21', '12:00', 142400, 6582400, 'EPSG:3011');
    expect(sol.solOverHorisont).toBe(true);
    expect(sol.skuggfaktorMPerM).not.toBeNull();

    const factor = sol.skuggfaktorMPerM!;
    const expectedLen = 20.0 * factor;
    expect(Math.abs(expectedLen - 15.072)).toBeLessThanOrEqual(0.02);

    const box: EngineFeature = {
      fid: 1,
      geometry: {
        type: 'MultiPolygonZ',
        coordinates: [
          [
            [
              [142395, 6582395, 0],
              [142405, 6582395, 0],
              [142405, 6582405, 0],
              [142395, 6582405, 0],
              [142395, 6582395, 0],
            ],
          ],
        ],
      },
      properties: {
        objekt_uuid: 'box-1',
        part_type: 'facade',
        base_z_m: 0,
        top_z_m: 20,
        extrusion_m: 20,
        ground_z_rh2000: 0,
      },
    };

    const res = computeVectorShadows({ byggrattFeatures: [box] }, sol);
    expect(res.aboveHorizon).toBe(true);
    expect(res.proposedOwnShadow.length).toBe(1);

    const oppAzRad = ((sol.azimutGrader + 180.0) * Math.PI) / 180.0;
    const dx = Math.sin(oppAzRad) * expectedLen;
    const dy = Math.cos(oppAzRad) * expectedLen;

    const tipX = 142395 + dx;
    const tipY = 6582405 + dy;
    const verts = allPolyVerts(res.proposedOwnShadow);
    const hasTip = verts.some(([vx, vy]) => Math.hypot(vx - tipX, vy - tipY) <= 0.01);
    expect(hasTip).toBe(true);
  });

  it('casts analytical gable-roof (sadeltak) ridge shadow to exact analytical ground coordinate', () => {
    const sol = computeSolarPositionStockholm('2027-06-21', '12:00', 142400, 6582400, 'EPSG:3011');
    const factor = sol.skuggfaktorMPerM!;

    const facade: EngineFeature = {
      fid: 1,
      geometry: {
        type: 'MultiPolygonZ',
        coordinates: [
          [
            [
              [142395, 6582395, 0],
              [142405, 6582395, 0],
              [142405, 6582405, 0],
              [142395, 6582405, 0],
              [142395, 6582395, 0],
            ],
          ],
        ],
      },
      properties: {
        objekt_uuid: 'gable-facade',
        part_type: 'facade',
        base_z_m: 0,
        top_z_m: 10,
        extrusion_m: 10,
        ground_z_rh2000: 0,
      },
    };

    // Ridge at y = 6582400, z = 16 m (roof planes rising from z = 10 eaves at y = 6582395 & 6582405)
    const roof: EngineFeature = {
      fid: 2,
      geometry: {
        type: 'MultiPolygonZ',
        coordinates: [
          [
            [
              [142395, 6582395, 10],
              [142405, 6582395, 10],
              [142405, 6582400, 16],
              [142395, 6582400, 16],
              [142395, 6582395, 10],
            ],
          ],
          [
            [
              [142395, 6582400, 16],
              [142405, 6582400, 16],
              [142405, 6582405, 10],
              [142395, 6582405, 10],
              [142395, 6582400, 16],
            ],
          ],
        ],
      },
      properties: {
        objekt_uuid: 'gable-roof',
        part_type: 'roof',
        base_z_m: 10,
        top_z_m: 16,
        extrusion_m: 0,
        ground_z_rh2000: 0,
      },
    };

    const flatOnly = computeVectorShadows({ byggrattFeatures: [facade] }, sol);
    const withGable = computeVectorShadows({ byggrattFeatures: [facade, roof] }, sol);

    const ridgeTipX = 142395 - Math.sin(sol.azimutRad) * 16.0 * factor;
    const ridgeTipY = 6582400 - Math.cos(sol.azimutRad) * 16.0 * factor;
    const verts = allPolyVerts(withGable.proposedOwnShadow);
    const hasRidgeShadow = verts.some(
      ([vx, vy]) => Math.hypot(vx - ridgeTipX, vy - ridgeTipY) <= 0.01,
    );
    expect(hasRidgeShadow).toBe(true);
    expect(withGable.proposedTotalShadowAreaM2).toBeGreaterThan(flatOnly.proposedTotalShadowAreaM2);
  });

  it('marks below-horizon solar positions with aboveHorizon === false and zero shadow', () => {
    const night = computeSolarPositionStockholm('2027-03-20', '18:00', 142400, 6582400, 'EPSG:3011');
    expect(night.solOverHorisont).toBe(false);
    expect(night.skuggfaktorMPerM).toBeNull();

    const box: EngineFeature = {
      fid: 1,
      geometry: {
        type: 'MultiPolygonZ',
        coordinates: [
          [
            [
              [142395, 6582395, 0],
              [142405, 6582395, 0],
              [142405, 6582405, 0],
              [142395, 6582405, 0],
              [142395, 6582395, 0],
            ],
          ],
        ],
      },
      properties: {
        objekt_uuid: 'box-night',
        part_type: 'facade',
        base_z_m: 0,
        top_z_m: 15,
        extrusion_m: 15,
        ground_z_rh2000: 0,
      },
    };

    const res = computeVectorShadows({ byggrattFeatures: [box] }, night);
    expect(res.aboveHorizon).toBe(false);
    expect(res.shadowFactorMPerM).toBeNull();
    expect(res.existingShadow).toEqual([]);
    expect(res.proposedTotalShadow).toEqual([]);
    expect(res.additionalShadow).toEqual([]);
    expect(res.existingShadowAreaM2).toBe(0);
    expect(res.proposedTotalShadowAreaM2).toBe(0);
    expect(res.additionalShadowAreaM2).toBe(0);
  });

  it('computes before / after / additional shadow (polygon-clipping difference) and excludes demolished existing buildings', () => {
    const sol = computeSolarPositionStockholm('2027-06-21', '09:00', 142400, 6582400, 'EPSG:3011');

    const existingA: EngineFeature = {
      fid: 1,
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [
            [
              [142360, 6582390],
              [142375, 6582390],
              [142375, 6582405],
              [142360, 6582405],
              [142360, 6582390],
            ],
          ],
        ],
      },
      properties: { objekt_uuid: 'ex-A', hojd_m: 12 },
    };

    const existingB: EngineFeature = {
      fid: 2,
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [
            [
              [142430, 6582390],
              [142445, 6582390],
              [142445, 6582405],
              [142430, 6582405],
              [142430, 6582390],
            ],
          ],
        ],
      },
      properties: { objekt_uuid: 'ex-B', hojd_m: 12 },
    };

    const proposed: EngineFeature = {
      fid: 3,
      geometry: {
        type: 'MultiPolygonZ',
        coordinates: [
          [
            [
              [142365, 6582395, 0],
              [142385, 6582395, 0],
              [142385, 6582415, 0],
              [142365, 6582415, 0],
              [142365, 6582395, 0],
            ],
          ],
        ],
      },
      properties: {
        objekt_uuid: 'prop-1',
        part_type: 'facade',
        base_z_m: 0,
        top_z_m: 18,
        extrusion_m: 18,
        ground_z_rh2000: 0,
      },
    };

    const allRes = computeVectorShadows(
      { byggrattFeatures: [proposed], existingBuildingFeatures: [existingA, existingB] },
      sol,
    );
    expect(allRes.existingShadowAreaM2).toBeGreaterThan(200);
    expect(allRes.additionalShadowAreaM2).toBeGreaterThan(100);
    expect(
      Math.abs(
        allRes.additionalShadowAreaM2 -
          (allRes.proposedTotalShadowAreaM2 - allRes.existingShadowAreaM2),
      ),
    ).toBeLessThanOrEqual(0.05);

    const demoRes = computeVectorShadows(
      {
        byggrattFeatures: [proposed],
        existingBuildingFeatures: [existingA, existingB],
        overrides: { demolishedBuildingIds: ['ex-B'] },
      },
      sol,
    );
    expect(demoRes.existingBuildings.find((b) => b.id === 'ex-B')?.demolished).toBe(true);
    expect(demoRes.existingShadowAreaM2).toBeLessThan(allRes.existingShadowAreaM2);
    expect(demoRes.proposedTotalShadowAreaM2).toBeLessThan(allRes.proposedTotalShadowAreaM2);
  });
});
