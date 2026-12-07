import { describe, expect, it } from 'vitest';
import {
  KOMMUNER,
  NEUTRAL_PROFILE_ID,
  buildSbkTitleblockData,
  defaultProfileForKommun,
  findKommun,
  formatSbkTitleblockPlainText,
  kommunOrt,
} from '../../src/engine';

describe('Kommunval', () => {
  it('innehåller alla 290 kommuner med unika fyrsiffriga koder', () => {
    expect(KOMMUNER).toHaveLength(290);
    expect(new Set(KOMMUNER.map((k) => k.kod)).size).toBe(290);
    for (const k of KOMMUNER) expect(k.kod).toMatch(/^\d{4}$/);
    expect(findKommun('0380')?.namn).toBe('Uppsala');
    expect(findKommun('2584')?.lan).toBe('Norrbottens län');
    expect(findKommun('9999')).toBeNull();
  });

  it('föreslår kommunens egen kartstil, annars den neutrala', () => {
    expect(defaultProfileForKommun('0180')).toBe('stockholm_stil');
    expect(defaultProfileForKommun('1480')).toBe('goteborg_stil');
    expect(defaultProfileForKommun('0380')).toBe(NEUTRAL_PROFILE_ID);
    expect(defaultProfileForKommun(null)).toBe(NEUTRAL_PROFILE_ID);
  });

  it('tar ortnamnet ur kommunkoden eller kommunnamnet', () => {
    expect(kommunOrt({ kommunkod: '0380', kommunnamn: null })).toBe('Uppsala');
    expect(kommunOrt({ kommunkod: null, kommunnamn: 'Stockholms stad' })).toBe('Stockholm');
    expect(kommunOrt({ kommunkod: null, kommunnamn: 'Borås Stad' })).toBe('Borås');
    expect(kommunOrt({ kommunkod: null, kommunnamn: 'Kiruna kommun' })).toBe('Kiruna');
    expect(kommunOrt({ kommunkod: null, kommunnamn: null })).toBeNull();
  });

  it('titelrutan använder planens kommun och ingen fast ort', () => {
    const data = buildSbkTitleblockData(
      {
        kommunkod: '0380',
        kommunnamn: 'Uppsala',
        plannamn: 'Detaljplan för kvarteret Linnea',
        diarienummer: '2026-00017',
        skede: 'Samråd',
      },
      {},
      NEUTRAL_PROFILE_ID,
    );
    expect(data.where).toBe('i Uppsala');
    const text = formatSbkTitleblockPlainText(data);
    expect(text).not.toMatch(/Stockholm|S-Dp|SBN/);
  });

  it('utan kommun skrivs ingen ort ut', () => {
    const data = buildSbkTitleblockData({ plannamn: 'Detaljplan för X' }, {}, NEUTRAL_PROFILE_ID);
    expect(data.where).toBe('');
  });
});
