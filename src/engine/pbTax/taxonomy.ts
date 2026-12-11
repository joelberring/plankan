import rawTaxonomy from '../../assets/bfs_2020_8_taxonomy.json';
import { CATALOG_ATTRIBUTION } from '../catalog';
import type {
  CodeLookupHit,
  GroupEntry,
  SubgroupEntry,
  ThemeEntry,
  ValidationCheckResult,
} from './types';

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function parseStrList(raw: unknown): readonly string[] {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw)) {
    throw new Error('Expected list of strings in BFS 2020:8 taxonomy');
  }
  const out: string[] = [];
  for (const item of raw) {
    if (item !== null && item !== undefined) {
      const s = String(item);
      if (s !== '') out.push(s);
    }
  }
  return out;
}

function parseSubgroup(raw: unknown): SubgroupEntry {
  if (!isPlainRecord(raw) || !raw.id || !raw.namn) {
    throw new Error('Invalid subgroup entry in BFS 2020:8 taxonomy');
  }
  return {
    id: String(raw.id),
    namn: String(raw.namn),
    kod: String(raw.kod ?? ''),
    beskrivning: String(raw.beskrivning ?? ''),
    rubrikmonster: parseStrList(raw.rubrikmonster),
    nyckelord: parseStrList(raw.nyckelord),
  };
}

function parseGroup(raw: unknown): GroupEntry {
  if (!isPlainRecord(raw) || !raw.id || !raw.namn) {
    throw new Error('Invalid group entry in BFS 2020:8 taxonomy');
  }
  const rawSubs = raw.subgroups ?? [];
  if (!Array.isArray(rawSubs)) {
    throw new Error(`Invalid subgroups list for group ${String(raw.id)}`);
  }
  return {
    id: String(raw.id),
    namn: String(raw.namn),
    kod: String(raw.kod ?? ''),
    beskrivning: String(raw.beskrivning ?? ''),
    rubrikmonster: parseStrList(raw.rubrikmonster),
    nyckelord: parseStrList(raw.nyckelord),
    subgroups: rawSubs.map(parseSubgroup),
  };
}

function parseTheme(raw: unknown): ThemeEntry {
  if (!isPlainRecord(raw) || !raw.id || !raw.namn) {
    throw new Error('Invalid theme entry in BFS 2020:8 taxonomy');
  }
  const rawGroups = raw.groups ?? [];
  if (!Array.isArray(rawGroups)) {
    throw new Error(`Invalid groups list for theme ${String(raw.id)}`);
  }
  return {
    id: String(raw.id),
    namn: String(raw.namn),
    kod: String(raw.kod ?? ''),
    ordning: Number(raw.ordning ?? 0),
    obligatorisk: Boolean(raw.obligatorisk ?? false),
    lagstod: String(raw.lagstod ?? ''),
    beskrivning: String(raw.beskrivning ?? ''),
    rubrikmonster: parseStrList(raw.rubrikmonster),
    nyckelord: parseStrList(raw.nyckelord),
    groups: rawGroups.map(parseGroup),
  };
}

export class Bfs20208Taxonomy {
  public readonly version: string;
  public readonly title: string;
  public readonly attribution: string = CATALOG_ATTRIBUTION;

  private readonly themes: readonly ThemeEntry[];
  private readonly themeById: Map<string, ThemeEntry>;
  private readonly groupsByTheme: Map<string, Map<string, GroupEntry>>;
  private readonly subgroupsByKey: Map<string, Map<string, SubgroupEntry>>;
  private readonly byCode: Map<string, CodeLookupHit>;

  public constructor(data: unknown) {
    if (!isPlainRecord(data)) {
      throw new Error('BFS 2020:8 taxonomy JSON root must be an object');
    }
    const rawThemes = data.themes;
    if (!Array.isArray(rawThemes) || rawThemes.length === 0) {
      throw new Error("BFS 2020:8 taxonomy JSON must contain a non-empty 'themes' list");
    }

    this.version = String(data.version ?? 'BFS 2020:8');
    this.title = String(
      data.title ?? 'Boverkets föreskrifter och allmänna råd om planbeskrivning',
    );

    const parsed = rawThemes.map(parseTheme);
    parsed.sort((a, b) =>
      a.ordning !== b.ordning
        ? a.ordning - b.ordning
        : a.id < b.id
          ? -1
          : a.id > b.id
            ? 1
            : 0,
    );
    this.themes = parsed;
    this.themeById = new Map<string, ThemeEntry>();
    this.groupsByTheme = new Map<string, Map<string, GroupEntry>>();
    this.subgroupsByKey = new Map<string, Map<string, SubgroupEntry>>();
    this.byCode = new Map<string, CodeLookupHit>();

    for (const theme of this.themes) {
      this.themeById.set(theme.id, theme);
      if (theme.kod) {
        const hit: CodeLookupHit = { temaId: theme.id, gruppId: null, undergruppId: null };
        this.byCode.set(theme.kod, hit);
        this.byCode.set(theme.kod.toUpperCase(), hit);
      }
      const grpMap = new Map<string, GroupEntry>();
      for (const grp of theme.groups) {
        grpMap.set(grp.id, grp);
        if (grp.kod) {
          const hit: CodeLookupHit = { temaId: theme.id, gruppId: grp.id, undergruppId: null };
          this.byCode.set(grp.kod, hit);
          this.byCode.set(grp.kod.toUpperCase(), hit);
        }
        const sgMap = new Map<string, SubgroupEntry>();
        for (const sg of grp.subgroups) {
          sgMap.set(sg.id, sg);
          if (sg.kod) {
            const hit: CodeLookupHit = {
              temaId: theme.id,
              gruppId: grp.id,
              undergruppId: sg.id,
            };
            this.byCode.set(sg.kod, hit);
            this.byCode.set(sg.kod.toUpperCase(), hit);
          }
        }
        this.subgroupsByKey.set(`${theme.id}\0${grp.id}`, sgMap);
      }
      this.groupsByTheme.set(theme.id, grpMap);
    }
  }

  public listThemes(): readonly ThemeEntry[] {
    return this.themes;
  }

  public getTheme(temaId: string): ThemeEntry | null {
    const clean = String(temaId ?? '').trim();
    if (!clean) return null;
    return this.themeById.get(clean) ?? null;
  }

  public getGroup(temaId: string, gruppId: string): GroupEntry | null {
    const tClean = String(temaId ?? '').trim();
    const gClean = String(gruppId ?? '').trim();
    if (!tClean || !gClean) return null;
    return this.groupsByTheme.get(tClean)?.get(gClean) ?? null;
  }

  public getSubgroup(
    temaId: string,
    gruppId: string,
    undergruppId: string,
  ): SubgroupEntry | null {
    const tClean = String(temaId ?? '').trim();
    const gClean = String(gruppId ?? '').trim();
    const sClean = String(undergruppId ?? '').trim();
    if (!tClean || !gClean || !sClean) return null;
    return this.subgroupsByKey.get(`${tClean}\0${gClean}`)?.get(sClean) ?? null;
  }

  public findByCode(kod: string): CodeLookupHit | null {
    const clean = String(kod ?? '').trim();
    if (!clean) return null;
    return this.byCode.get(clean) ?? this.byCode.get(clean.toUpperCase()) ?? null;
  }

  public mandatoryThemeIds(): string[] {
    return this.themes.filter((t) => t.obligatorisk).map((t) => t.id);
  }

  public checkMandatoryThemes(
    taggedTemaIds: Iterable<string | null | undefined>,
  ): string[] {
    const present = new Set<string>();
    for (const tid of taggedTemaIds) {
      if (tid !== null && tid !== undefined) {
        const s = String(tid).trim();
        if (s) present.add(s);
      }
    }
    return this.mandatoryThemeIds().filter((tid) => !present.has(tid));
  }

  public validateClassification(
    temaId: string | null | undefined,
    gruppId?: string | null,
    undergruppId?: string | null,
  ): ValidationCheckResult {
    const tClean = temaId !== null && temaId !== undefined ? String(temaId).trim() : '';
    const gClean = gruppId !== null && gruppId !== undefined ? String(gruppId).trim() : '';
    const sgClean =
      undergruppId !== null && undergruppId !== undefined ? String(undergruppId).trim() : '';

    if (!tClean) {
      if (gClean || sgClean) {
        return {
          valid: false,
          error: 'Grupp eller undergrupp kan inte anges utan giltigt tema_id.',
        };
      }
      return { valid: false, error: 'Tema saknas (tema_id är tomt).' };
    }

    const theme = this.getTheme(tClean);
    if (!theme) {
      return { valid: false, error: `Okänt BFS 2020:8-tema: '${tClean}'.` };
    }

    if (sgClean && !gClean) {
      return {
        valid: false,
        error: `Undergrupp '${sgClean}' kan inte anges utan grupp_id.`,
      };
    }

    if (gClean) {
      const group = this.getGroup(tClean, gClean);
      if (!group) {
        return {
          valid: false,
          error: `Okänd grupp '${gClean}' under tema '${tClean}'.`,
        };
      }
      if (sgClean) {
        const subgroup = this.getSubgroup(tClean, gClean, sgClean);
        if (!subgroup) {
          return {
            valid: false,
            error: `Okänd undergrupp '${sgClean}' under grupp '${gClean}' (tema '${tClean}').`,
          };
        }
      }
    }

    return { valid: true, error: null };
  }

  public formatLabels(
    temaId: string | null | undefined,
    gruppId?: string | null,
    undergruppId?: string | null,
  ): readonly [string, string, string] {
    const tClean = temaId !== null && temaId !== undefined ? String(temaId).trim() : '';
    const gClean = gruppId !== null && gruppId !== undefined ? String(gruppId).trim() : '';
    const sgClean =
      undergruppId !== null && undergruppId !== undefined ? String(undergruppId).trim() : '';

    const theme = tClean ? this.getTheme(tClean) : null;
    if (!theme) return ['', '', ''];

    const group = gClean ? this.getGroup(tClean, gClean) : null;
    if (!group) return [theme.namn, '', ''];

    const subgroup = sgClean ? this.getSubgroup(tClean, gClean, sgClean) : null;
    return [theme.namn, group.namn, subgroup ? subgroup.namn : ''];
  }

  public resolveBfsCode(
    temaId: string | null | undefined,
    gruppId?: string | null,
    undergruppId?: string | null,
  ): string {
    if (temaId && gruppId && undergruppId) {
      const sg = this.getSubgroup(temaId, gruppId, undergruppId);
      if (sg?.kod) return sg.kod;
    }
    if (temaId && gruppId) {
      const grp = this.getGroup(temaId, gruppId);
      if (grp?.kod) return grp.kod;
    }
    if (temaId) {
      const thm = this.getTheme(temaId);
      if (thm?.kod) return thm.kod;
    }
    return '';
  }
}

let cachedTaxonomy: Bfs20208Taxonomy | null = null;

export function parseBfs20208Taxonomy(data: unknown): Bfs20208Taxonomy {
  return new Bfs20208Taxonomy(data);
}

export function getBfs20208Taxonomy(): Bfs20208Taxonomy {
  if (!cachedTaxonomy) {
    cachedTaxonomy = new Bfs20208Taxonomy(rawTaxonomy);
  }
  return cachedTaxonomy;
}
