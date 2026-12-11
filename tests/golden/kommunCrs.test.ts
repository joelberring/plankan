import { describe, expect, it } from 'vitest';
import {
  BoverketCatalog,
  DEFAULT_KOMMUN_CRS,
  KOMMUNER,
  SWEREF99_ZONER,
  createPlanTemplateProject,
  defaultCrsForKommun,
  defaultOriginForCrs,
  findKommun,
  isSweref99Epsg,
  kommunCenterSweref,
  parseEpsgCode,
  swerefTillWgs84,
  transformCoord,
  wgs84TillSweref,
} from '../../src/engine';
import type { EngineMultiPolygon } from '../../src/engine/types';

const VALID_LOCAL_ZONES = new Set([
  'EPSG:3007',
  'EPSG:3008',
  'EPSG:3009',
  'EPSG:3010',
  'EPSG:3011',
  'EPSG:3012',
  'EPSG:3013',
  'EPSG:3014',
  'EPSG:3015',
  'EPSG:3016',
  'EPSG:3017',
  'EPSG:3018',
]);

describe('Kommunernas SWEREF 99-zoner', () => {
  it('alla 290 kommuner har en giltig lokal SWEREF 99-zon (EPSG:3007–3018)', () => {
    expect(KOMMUNER).toHaveLength(290);
    const seenZones = new Set<string>();
    for (const k of KOMMUNER) {
      expect(typeof k.crs).toBe('string');
      expect(k.crs).toMatch(/^EPSG:30(0[7-9]|1[0-8])$/);
      expect(VALID_LOCAL_ZONES.has(k.crs)).toBe(true);
      const code = parseEpsgCode(k.crs);
      expect(isSweref99Epsg(code)).toBe(true);
      expect(SWEREF99_ZONER[code]).toBeDefined();
      seenZones.add(k.crs);
    }
    expect(seenZones.size).toBe(12);
  });

  it('returnerar förväntad EPSG-kod för representativa kommuner i alla 12 zoner och 21 län', () => {
    const cases: readonly (readonly [string, string, string])[] = [
      ['0180', 'Stockholm', 'EPSG:3011'],
      ['0380', 'Uppsala', 'EPSG:3011'],
      ['0319', 'Älvkarleby', 'EPSG:3010'],
      ['0484', 'Eskilstuna', 'EPSG:3010'],
      ['0488', 'Trosa', 'EPSG:3011'],
      ['0580', 'Linköping', 'EPSG:3009'],
      ['0581', 'Norrköping', 'EPSG:3010'],
      ['0680', 'Jönköping', 'EPSG:3008'],
      ['0780', 'Växjö', 'EPSG:3009'],
      ['0861', 'Mönsterås', 'EPSG:3010'],
      ['0880', 'Kalmar', 'EPSG:3010'],
      ['0980', 'Gotland', 'EPSG:3015'],
      ['1080', 'Karlskrona', 'EPSG:3009'],
      ['1280', 'Malmö', 'EPSG:3008'],
      ['1281', 'Lund', 'EPSG:3008'],
      ['1380', 'Halmstad', 'EPSG:3008'],
      ['1384', 'Kungsbacka', 'EPSG:3007'],
      ['1440', 'Ale', 'EPSG:3007'],
      ['1480', 'Göteborg', 'EPSG:3007'],
      ['1490', 'Borås', 'EPSG:3008'],
      ['1780', 'Karlstad', 'EPSG:3008'],
      ['1784', 'Arvika', 'EPSG:3007'],
      ['1880', 'Örebro', 'EPSG:3009'],
      ['1980', 'Västerås', 'EPSG:3010'],
      ['2062', 'Mora', 'EPSG:3009'],
      ['2080', 'Falun', 'EPSG:3013'],
      ['2081', 'Borlänge', 'EPSG:3013'],
      ['2180', 'Gävle', 'EPSG:3010'],
      ['2281', 'Sundsvall', 'EPSG:3014'],
      ['2284', 'Örnsköldsvik', 'EPSG:3015'],
      ['2380', 'Östersund', 'EPSG:3012'],
      ['2418', 'Malå', 'EPSG:3015'],
      ['2480', 'Umeå', 'EPSG:3016'],
      ['2506', 'Arjeplog', 'EPSG:3014'],
      ['2580', 'Luleå', 'EPSG:3017'],
      ['2583', 'Haparanda', 'EPSG:3018'],
      ['2584', 'Kiruna', 'EPSG:3016'],
    ];

    const coveredLan = new Set<string>();
    const coveredZones = new Set<string>();
    for (const [kod, namn, expectedCrs] of cases) {
      const k = findKommun(kod);
      expect(k?.namn).toBe(namn);
      expect(defaultCrsForKommun(kod)).toBe(expectedCrs);
      if (k) coveredLan.add(k.lan);
      coveredZones.add(expectedCrs);
    }

    expect(coveredLan.size).toBe(21);
    expect(coveredZones.size).toBe(12);
    expect(defaultCrsForKommun('380')).toBe('EPSG:3011');
  });

  it('faller tillbaka till EPSG:3006 när kommunkod saknas eller är okänd', () => {
    expect(DEFAULT_KOMMUN_CRS).toBe('EPSG:3006');
    expect(defaultCrsForKommun(null)).toBe('EPSG:3006');
    expect(defaultCrsForKommun(undefined)).toBe('EPSG:3006');
    expect(defaultCrsForKommun('')).toBe('EPSG:3006');
    expect(defaultCrsForKommun('9999')).toBe('EPSG:3006');
  });

  it('alla 290 kommuner har giltiga WGS 84-koordinater (lon/lat) som projiceras korrekt i SWEREF 99', () => {
    for (const k of KOMMUNER) {
      expect(Number.isFinite(k.lon), `${k.kod} ${k.namn} lon`).toBe(true);
      expect(Number.isFinite(k.lat), `${k.kod} ${k.namn} lat`).toBe(true);
      expect(k.lon, `${k.kod} ${k.namn} lon >= 10.5`).toBeGreaterThanOrEqual(10.5);
      expect(k.lon, `${k.kod} ${k.namn} lon <= 24.5`).toBeLessThanOrEqual(24.5);
      expect(k.lat, `${k.kod} ${k.namn} lat >= 55.2`).toBeGreaterThanOrEqual(55.2);
      expect(k.lat, `${k.kod} ${k.namn} lat <= 69.2`).toBeLessThanOrEqual(69.2);

      const center = kommunCenterSweref(k.kod);
      expect(center, `${k.kod} ${k.namn} center`).not.toBeNull();
      if (!center) continue;
      const [e, n] = center;
      expect(Number.isFinite(e)).toBe(true);
      expect(Number.isFinite(n)).toBe(true);
      expect(e).toBeGreaterThan(50000);
      expect(e).toBeLessThan(260000);
      expect(n).toBeGreaterThan(6100000);
      expect(n).toBeLessThan(7650000);

      const epsg = parseEpsgCode(k.crs);
      const [lonBack, latBack] = swerefTillWgs84(e, n, epsg);
      expect(Math.abs(lonBack - k.lon)).toBeLessThan(1e-5);
      expect(Math.abs(latBack - k.lat)).toBeLessThan(1e-5);
    }

    expect(kommunCenterSweref('9999')).toBeNull();
    expect(kommunCenterSweref('')).toBeNull();
    const uppsalaTm = kommunCenterSweref('380', 'EPSG:3006');
    expect(uppsalaTm).not.toBeNull();
    if (uppsalaTm) {
      expect(uppsalaTm[0]).toBeGreaterThan(600000);
      expect(uppsalaTm[1]).toBeGreaterThan(6600000);
    }
  });

  it('placerar mallar i Luleå, Malmö, Göteborg och Stockholm vid respektive kommuns verkliga koordinater', () => {
    const catalog = BoverketCatalog.load();
    const cities: ReadonlyArray<{
      readonly kod: string;
      readonly namn: string;
      readonly crs: string;
      readonly refWgs84: readonly [number, number];
    }> = [
      { kod: '2580', namn: 'Luleå', crs: 'EPSG:3017', refWgs84: [22.155, 65.584] },
      { kod: '1280', namn: 'Malmö', crs: 'EPSG:3008', refWgs84: [13.0, 55.605] },
      { kod: '1480', namn: 'Göteborg', crs: 'EPSG:3007', refWgs84: [11.975, 57.709] },
      { kod: '0180', namn: 'Stockholm', crs: 'EPSG:3011', refWgs84: [18.069, 59.329] },
    ];

    const tmCenters: Array<readonly [string, readonly [number, number]]> = [];

    for (const city of cities) {
      const origin = defaultOriginForCrs(city.crs, city.kod);
      expect(origin[0] % 10).toBe(0);
      expect(origin[1] % 10).toBe(0);

      const project = createPlanTemplateProject('bostadskvarter_gata', {
        crs: city.crs,
        plannamn: `Testplan ${city.namn}`,
        kommunkod: city.kod,
        kommun: city.namn,
        katalog: catalog,
      });

      const planomrade = project.layers.planomrade[0];
      expect(planomrade).toBeDefined();
      expect(planomrade.geometry?.type).toBe('MultiPolygon');
      const coords = (planomrade.geometry as EngineMultiPolygon).coordinates[0][0];
      const [ox, oy] = coords[0];
      expect(ox).toBe(origin[0]);
      expect(oy).toBe(origin[1]);

      const epsg = parseEpsgCode(city.crs);
      const [refE, refN] = wgs84TillSweref(city.refWgs84[0], city.refWgs84[1], epsg);
      const distM = Math.hypot(ox - refE, oy - refN);
      expect(distM, `${city.namn} template distance from real city center`).toBeLessThan(15_000);

      tmCenters.push([city.namn, transformCoord(ox, oy, city.crs, 'EPSG:3006')]);
    }

    for (let i = 0; i < tmCenters.length; i++) {
      for (let j = i + 1; j < tmCenters.length; j++) {
        const [nameA, ptA] = tmCenters[i];
        const [nameB, ptB] = tmCenters[j];
        const sepM = Math.hypot(ptA[0] - ptB[0], ptA[1] - ptB[1]);
        expect(sepM, `${nameA} <-> ${nameB} separation`).toBeGreaterThan(200_000);
      }
    }

    // Fallback without kommunkod uses zone central meridian at lat 59.33
    const fallbackLuleaZone = defaultOriginForCrs('EPSG:3017');
    const [expectedFallbackE, expectedFallbackN] = wgs84TillSweref(
      SWEREF99_ZONER[3017].lon0Grader,
      59.33,
      3017,
    );
    expect(fallbackLuleaZone[0]).toBe(Math.round(expectedFallbackE / 10) * 10);
    expect(fallbackLuleaZone[1]).toBe(Math.round(expectedFallbackN / 10) * 10);

    // Explicit origin (e.g. from loaded grundkarta) takes precedence over kommunkod
    const customOrigin: readonly [number, number] = [142500, 6582500];
    const customProject = createPlanTemplateProject('tom', {
      crs: 'EPSG:3011',
      plannamn: 'Grundkarta-centrerad plan',
      kommunkod: '2580',
      kommun: 'Luleå',
      katalog: catalog,
      origin: customOrigin,
    });
    const customGeom = customProject.layers.planomrade[0].geometry as EngineMultiPolygon;
    const customCoords = customGeom.coordinates[0][0];
    expect(customCoords[0]).toEqual(customOrigin);
  });
});
