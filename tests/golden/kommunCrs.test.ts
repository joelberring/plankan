import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KOMMUN_CRS,
  KOMMUNER,
  SWEREF99_ZONER,
  defaultCrsForKommun,
  findKommun,
  isSweref99Epsg,
  parseEpsgCode,
} from '../../src/engine';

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
});
