import { kommunOrt, NEUTRAL_PROFILE_ID } from './kommuner';
import { blendHexOnWhite, getProfile, resolveFillColor } from './colors';
import {
  CRS_FRIENDLY_NAMES,
  inferEgenskapSymbol,
  type FormattedProvisions,
  type ProvisionItem,
} from './provisions';
import type { PlanMetadata, SheetDisplayOptions } from './types';

export const SBK_FONT = 'Arial, Helvetica, sans-serif';

/** Canonical SBK line dash patterns in paper millimeters shared by map rendering and legend swatches. */
export const SBK_DASH_MM: Readonly<Record<string, readonly number[]>> = {
  dash: [3.2, 1.6],
  dashdot: [4.5, 1.2, 0.35, 1.2],
  dashdotdot: [4.5, 1.0, 0.35, 1.0, 0.35, 1.0],
};

export const SBK_LEAD_TEXT =
  'Följande gäller inom områden med nedanstående beteckningar. ' +
  'Bestämmelse utan beteckning gäller inom hela planområdet. ' +
  'Endast angiven användning och utformning är tillåten. ' +
  'I plankartan redovisas färgen för det huvudsakliga ändamålet inom respektive område.';

export const SKEDE_HANDLING: Readonly<Record<string, string>> = {
  samråd: 'SAMRÅDSHANDLING',
  granskning: 'GRANSKNINGSHANDLING',
  utställning: 'UTSTÄLLNINGSHANDLING',
  antagande: 'ANTAGANDEHANDLING',
  'laga kraft': 'ANTAGANDEHANDLING',
};

export const SBK_SECTION_HEADS: Readonly<Record<number, string>> = {
  1: 'GRÄNSBETECKNINGAR',
  2: 'ANVÄNDNING AV MARK OCH VATTEN',
  3: 'EGENSKAPSBESTÄMMELSER FÖR ALLMÄN PLATS',
  4: 'EGENSKAPSBESTÄMMELSER FÖR KVARTERSMARK',
  5: 'EGENSKAPSBESTÄMMELSER FÖR VATTENOMRÅDE',
  6: 'ADMINISTRATIVA BESTÄMMELSER',
};

export const HTML_ZOOM = 1.1025;

export const SBK_PT: Readonly<Record<string, number>> = {
  body: 11.5,
  h1: 18.0,
  h2: 15.0,
  h3: 11.5,
  h4: 12.5,
  code: 11.5,
  swatch: 10.0,
  tb_handling: 16.0,
  tb_lead: 15.0,
  tb_name: 35.0,
  tb_where: 15.0,
  tb_small: 10.0,
  tb_dnr: 36.0,
  gk_head: 20.0,
  gk_row: 9.5,
  gk_info: 10.5,
  up_head: 15.0,
  up_body: 10.0,
};

export const SBK_GRUNDKARTA_ROWS_LEFT: ReadonlyArray<readonly [string, string]> = [
  ['stadsdel', 'Stadsdelsgräns'],
  ['kvarter', 'Kvarter enligt detaljplan, Allmän plats-gräns'],
  [
    'fastighet',
    'Fastighetsgräns<br/><span class="sm">(Kvartersstraktgräns, Traktgräns, Fastighetsområdesgräns)</span>',
  ],
  ['fastbet', 'Fastighetsbeteckning'],
  ['ga', 'Gemensamhetsanläggning'],
  ['servitut', 'Servitutsområde'],
  ['ledning', 'Ledningsrättsområde'],
  ['byggnad', 'Byggnad'],
  ['vag', 'Väg/gångbanekant'],
];

export const SBK_GRUNDKARTA_ROWS_RIGHT: ReadonlyArray<readonly [string, string]> = [
  ['staket', 'Staket'],
  ['mur', 'Mur'],
  ['trad', 'Träd'],
  ['kurva', 'Nivåkurvor'],
  ['trafo', 'Transformatorbyggnad'],
];

export const SBK_NORTH_ARROW_SVG =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 400" width="120" height="400">\n' +
  '  <line x1="96" y1="6" x2="96" y2="396" stroke="#000" stroke-width="3.2"/>\n' +
  '  <polyline points="80,44 96,6 112,44" fill="none" stroke="#000" stroke-width="3.2" stroke-linejoin="miter"/>\n' +
  '  <text x="2" y="132" font-family="Arial, Helvetica, sans-serif" font-size="30" fill="#000">NORR</text>\n' +
  '</svg>\n';

export function fontScaleForPage(pageWMm: number, pageHMm: number): number {
  const short = Math.min(pageWMm, pageHMm);
  return Math.max(0.6, Math.min(1.5, short / 500.0));
}

const PLAN_LEAD_RE =
  /^\s*(detaljplan\s+för(?:\s+del\s+av)?(?:\s+(?:fastigheten|fastigheterna|området|kvarteret|kvarteren))?)\s+(.+)$/i;

export function splitPlanTitle(plannamn: string): [string, string] {
  const name = (plannamn || '').trim();
  const m = PLAN_LEAD_RE.exec(name);
  if (m) {
    const lead = m[1].trim().replace(/\s+/g, ' ').toLowerCase();
    return ['D' + lead.slice(1), m[2].trim()];
  }
  return ['Detaljplan för', name || '–'];
}

export function formatSbkCaseNumber(dnr: string, prefix = 'Dnr'): string {
  const raw = (dnr || '').trim().replace(/^(s-?dp|dp)\s*/i, '');
  return raw ? `${prefix} ${raw}`.trim() : prefix;
}

export function sbkScalebarLengthM(scale: number): number {
  const s = Math.max(100, Math.trunc(scale));
  for (const cand of [5.0, 10.0, 20.0, 25.0, 50.0, 100.0, 200.0, 250.0, 500.0]) {
    if ((cand * 1000.0) / s >= 45.0) {
      return cand;
    }
  }
  return 500.0;
}

export type SbkProvisionRowKind =
  | 'boundary'
  | 'use'
  | 'pattern'
  | 'code'
  | 'free'
  | 'height_point';

export interface SbkProvisionRow {
  readonly kind: SbkProvisionRowKind;
  readonly symbolKind?: string;
  readonly code?: string;
  readonly fillHex?: string;
  readonly text: string;
}

export interface SbkProvisionSubgroup {
  readonly category: string | null;
  readonly rows: SbkProvisionRow[];
}

export interface SbkProvisionBlock {
  readonly estimatedLines: number;
  readonly sectionNum: number;
  readonly sectionHead: string | null;
  readonly category: string | null;
  readonly h4Heading: string | null;
  readonly subgroups: readonly SbkProvisionSubgroup[];
}

function extraLines(text: string, charsPerLine = 50): number {
  return Math.max(0.0, (text.length - charsPerLine) / charsPerLine) * 1.05;
}

function splitHeightPointRows(
  items: readonly ProvisionItem[],
): { rest: ProvisionItem[]; hasHeight: boolean } {
  const rest: ProvisionItem[] = [];
  let hasHeight = false;
  for (const it of items) {
    const sym = inferEgenskapSymbol(it);
    if (
      (sym === 'hojd_rh2000' || sym === 'hojdpunkt' || sym === 'plus_hojd') &&
      !it.beteckning.trim()
    ) {
      hasHeight = true;
    } else {
      rest.push(it);
    }
  }
  return { rest, hasHeight };
}

const PATTERN_SYMS = new Set([
  'prickmark',
  'korsmark',
  'ringmark',
  'undermark',
  'under_mark',
  'byggnadsverk_under_mark',
  'utfartsforbud',
  'stangsel',
]);

export function buildSbkProvisionBlocks(
  formatted: FormattedProvisions,
  meta: Partial<PlanMetadata> | null,
  profileId = NEUTRAL_PROFILE_ID,
  displayOpts: SheetDisplayOptions = {},
): SbkProvisionBlock[] {
  const blocks: SbkProvisionBlock[] = [];
  let first = true;
  const customGenomfText = String(displayOpts.genomforandetid_text ?? '').trim();

  for (const sec of formatted.sections) {
    const secNum = sec.num;
    const items = sec.items;
    if (secNum === 7) continue;
    if (items.length === 0 && !(secNum === 6 && (meta?.genomforandetid_ar || customGenomfText))) {
      continue;
    }

    const sectionHead = SBK_SECTION_HEADS[secNum] ?? '';
    const useHead = first ? sectionHead : sectionHead;

    if (secNum === 1) {
      const rows: SbkProvisionRow[] = items.map((it) => ({
        kind: 'boundary',
        symbolKind: it.swatch_kind ?? '',
        text: it.formulering,
      }));
      blocks.push({
        estimatedLines: 2.5 + items.length * 1.25,
        sectionNum: 1,
        sectionHead: useHead,
        category: null,
        h4Heading: null,
        subgroups: [{ category: null, rows }],
      });
      first = false;
      continue;
    }

    if (secNum === 2) {
      let lines = 2.5;
      const subgroups: SbkProvisionSubgroup[] = [];
      let curForm: string | null = null;
      let currentRows: SbkProvisionRow[] = [];

      for (const it of items) {
        const uform = (it.anvandningsform ?? '').trim();
        if (uform && uform !== curForm) {
          if (currentRows.length > 0 || curForm !== null) {
            subgroups.push({ category: curForm, rows: currentRows });
          }
          curForm = uform;
          currentRows = [];
          lines += 1.4;
        }
        const code = (it.beteckning || it.primar_beteckning || '').trim();
        const spec = resolveFillColor(
          it.farg_namn,
          it.primar_beteckning || code,
          profileId,
        );
        const fillHex =
          spec.opacity >= 0.99
            ? spec.hexFill
            : blendHexOnWhite(spec.hexFill, spec.opacity);
        currentRows.push({
          kind: 'use',
          code,
          fillHex,
          text: it.formulering,
        });
        lines += 1.35 + extraLines(it.formulering);
      }
      if (currentRows.length > 0 || curForm !== null) {
        subgroups.push({ category: curForm, rows: currentRows });
      }
      blocks.push({
        estimatedLines: lines,
        sectionNum: 2,
        sectionHead: useHead,
        category: null,
        h4Heading: null,
        subgroups,
      });
      first = false;
      continue;
    }

    if (secNum === 3 || secNum === 4 || secNum === 5) {
      const { rest, hasHeight } = splitHeightPointRows(items);
      const groups: Array<{ cname: string; items: Array<ProvisionItem | { _heightPoint: true }> }> = [];
      for (const it of rest) {
        let cname = it.kategori.trim() || 'Övrigt';
        if (secNum === 3 && cname.toLowerCase() === 'utformning av allmän plats') {
          cname = 'Allmänna platsers anordnande';
        }
        const last = groups[groups.length - 1];
        if (!last || last.cname !== cname) {
          groups.push({ cname, items: [it] });
        } else {
          last.items.push(it);
        }
      }
      if (hasHeight) {
        const cname =
          secNum === 4
            ? 'Markens anordnande och vegetation'
            : 'Allmänna platsers anordnande';
        const existing = groups.find((g) => g.cname === cname);
        if (existing) {
          existing.items.push({ _heightPoint: true });
        } else {
          groups.push({ cname, items: [{ _heightPoint: true }] });
        }
      }

      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi];
        let lines = (gi === 0 ? 2.5 : 0.0) + 1.5;
        const rows: SbkProvisionRow[] = [];
        for (const entry of g.items) {
          if ('_heightPoint' in entry) {
            rows.push({
              kind: 'height_point',
              code: '+0.0',
              text: 'Föreskriven höjd över nollplanet.',
            });
            lines += 1.3;
            continue;
          }
          const code = entry.beteckning.trim();
          const sym = inferEgenskapSymbol(entry);
          const hasPattern = PATTERN_SYMS.has(sym);
          if (hasPattern && !code) {
            rows.push({ kind: 'pattern', symbolKind: sym, text: entry.formulering });
          } else if (hasPattern && code) {
            rows.push({
              kind: 'pattern',
              symbolKind: sym,
              code,
              text: entry.formulering,
            });
          } else if (code) {
            rows.push({ kind: 'code', code, text: entry.formulering });
          } else {
            rows.push({ kind: 'free', text: entry.formulering });
          }
          lines += 1.3 + extraLines(entry.formulering);
        }
        blocks.push({
          estimatedLines: lines,
          sectionNum: secNum,
          sectionHead: gi === 0 ? useHead : null,
          category: g.cname,
          h4Heading: null,
          subgroups: [{ category: g.cname, rows }],
        });
      }
      if (groups.length > 0) first = false;
      continue;
    }

    if (secNum === 6) {
      let lines = 0;
      const subgroups: SbkProvisionSubgroup[] = [];
      const adminItems = items.filter(
        (it) => !it.kategori.toLowerCase().includes('genomförandetid'),
      );
      let hasHead = false;
      if (adminItems.length > 0) {
        hasHead = true;
        lines += 2.5;
        let curCat: string | null = null;
        let curRows: SbkProvisionRow[] = [];
        for (const it of adminItems) {
          const cname = it.kategori.trim();
          if (cname && cname !== curCat) {
            if (curCat !== null) {
              subgroups.push({ category: curCat, rows: curRows });
            }
            curCat = cname;
            curRows = [];
            lines += 1.5;
          } else if (curCat === null) {
            curCat = '';
          }
          curRows.push({
            kind: 'code',
            code: it.beteckning.trim(),
            text: it.formulering,
          });
          lines += 1.3 + extraLines(it.formulering);
        }
        if (curCat !== null) {
          subgroups.push({ category: curCat || null, rows: curRows });
        }
      }

      const huvud = String(meta?.huvudmannaskap ?? '').trim().toLowerCase();
      let h4Heading: string | null = null;
      if (huvud.startsWith('ensk')) {
        subgroups.push({
          category: null,
          rows: [{ kind: 'free', text: 'Huvudmannaskapet är enskilt.' }],
        });
        h4Heading = 'Huvudmannaskap';
        lines += 2.6;
      }

      const genomf = meta?.genomforandetid_ar;
      const gItem = items.find((it) =>
        it.kategori.toLowerCase().includes('genomförandetid'),
      );
      if (customGenomfText || gItem || genomf) {
        const txt = customGenomfText
          ? customGenomfText
          : gItem && gItem.formulering
            ? gItem.formulering
            : `Genomförandetiden är ${Math.trunc(Number(genomf))} år och börjar gälla från den dag planen vinner laga kraft.`;
        subgroups.push({
          category: 'Genomförandetid',
          rows: [{ kind: 'free', text: txt }],
        });
        h4Heading = h4Heading ?? 'Genomförandetid';
        lines += 3.0;
      }

      if (subgroups.length > 0) {
        blocks.push({
          estimatedLines: lines,
          sectionNum: 6,
          sectionHead: hasHead ? useHead : null,
          category: null,
          h4Heading,
          subgroups,
        });
        first = false;
      }
    }
  }

  return blocks;
}

export function estimateProvisionsHeightMm(
  blocks: readonly SbkProvisionBlock[],
  fs: number,
  colWMm: number,
): number {
  const lineMm = fs * ((SBK_PT.body ?? 11.5) * 0.3528 * 1.2 + 1.0);
  const widthFactor = Math.max(0.8, Math.min(1.6, (140.0 * fs) / Math.max(60.0, colWMm)));
  const totalLines = blocks.reduce((acc, b) => acc + b.estimatedLines, 0);
  const body = totalLines * lineMm * (0.8 + 0.2 * widthFactor);
  const head =
    fs * ((SBK_PT.h1 ?? 18.0) * 0.3528 * 1.3 + 1.5) +
    4.0 * lineMm * widthFactor +
    3.0 * fs;
  return head + body;
}

export function formatSbkProvisionsPlainText(
  blocks: readonly SbkProvisionBlock[],
  leadText = SBK_LEAD_TEXT,
): string {
  const lines: string[] = ['PLANBESTÄMMELSER', leadText];
  for (const blk of blocks) {
    if (blk.sectionHead) lines.push(blk.sectionHead);
    for (const sg of blk.subgroups) {
      if (sg.category) lines.push(sg.category);
      for (const row of sg.rows) {
        if (row.kind === 'use') {
          lines.push(row.text);
        } else if (row.kind === 'height_point') {
          lines.push(`${row.code ?? '+0.0'} ${row.text}`);
        } else if (row.code) {
          lines.push(`${row.code} ${row.text}`);
        } else {
          lines.push(row.text);
        }
      }
    }
  }
  return lines.join('\n');
}

export interface SbkTitleblockData {
  readonly handling: string;
  readonly lead: string;
  readonly name: string;
  readonly where: string;
  readonly kontor: string;
  readonly datum: string;
  readonly planchef: string;
  readonly handlaggare: string;
  readonly beslutLines: readonly string[];
  readonly dnr: string;
}

export function buildSbkTitleblockData(
  meta: Partial<PlanMetadata> | null,
  displayOpts: SheetDisplayOptions = {},
  profileId = NEUTRAL_PROFILE_ID,
  fallbackDateIso = '2026-01-01',
): SbkTitleblockData {
  const profile = getProfile(profileId);
  const ls = profile.layoutStyle;
  const skede = String(meta?.skede ?? 'Samråd').trim();
  const handling =
    SKEDE_HANDLING[skede.toLowerCase()] ?? `${skede.toUpperCase()}SHANDLING`;
  const [lead, name] = splitPlanTitle(String(meta?.plannamn ?? ''));
  const stadsdel = String(meta?.stadsdel ?? '').trim();
  const ort = kommunOrt(meta);
  const where = ort
    ? stadsdel
      ? `i stadsdelen ${stadsdel} i ${ort}`
      : `i ${ort}`
    : stadsdel
      ? `i stadsdelen ${stadsdel}`
      : '';
  const kontor = String(
    ls['department_label'] ?? ls['department_name'] ?? meta?.upprattad_av ?? '',
  );
  const datum = String(
    displayOpts.datum_handling || meta?.datum_beslut || fallbackDateIso,
  ).trim();
  const planchef = String(meta?.planchef ?? '').trim();
  const handlaggare = String(
    meta?.planhandlaggare || displayOpts.stadsplanerare || '',
  ).trim();
  const body = String(ls['decision_body'] ?? 'BN');
  const dnr = formatSbkCaseNumber(
    String(meta?.diarienummer ?? ''),
    String(ls['case_prefix'] ?? 'Dnr'),
  );

  const dated = (label: string, val: string | null | undefined): string => {
    const clean = String(val ?? '').trim();
    return clean ? `${label} ${clean}` : label;
  };

  const beslutLines = [
    dated(`Påbörjad av ${body}`, meta?.datum_paborjad),
    dated(`Godkänd av ${body}`, displayOpts.datum_godkannande),
    dated('Antagen av', displayOpts.datum_antagande),
    dated('Laga kraft', meta?.datum_laga_kraft),
  ];

  return {
    handling,
    lead,
    name,
    where,
    kontor,
    datum,
    planchef,
    handlaggare,
    beslutLines,
    dnr,
  };
}

export function formatSbkTitleblockPlainText(data: SbkTitleblockData): string {
  const lines = [
    data.handling,
    data.lead,
    data.name,
    data.where,
    data.kontor,
    data.datum,
  ].filter((l) => l !== '');
  if (data.planchef) lines.push(`${data.planchef} planchef`);
  if (data.handlaggare) lines.push(`${data.handlaggare} stadsplanerare`);
  lines.push(...data.beslutLines, data.dnr);
  return lines.join('\n');
}

export interface SbkUpplysningarData {
  readonly heading: string;
  readonly consistsOf: readonly string[];
  readonly attached: readonly string[];
  readonly pblLine: string;
  readonly extraParagraph: string | null;
}

function parseNonEmptyLines(raw: string | undefined): string[] | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '');
  return lines.length > 0 ? lines : null;
}

export function buildSbkUpplysningarData(
  displayOpts: SheetDisplayOptions = {},
  hasIllustrationsplan = false,
): SbkUpplysningarData {
  const forfarande = String(displayOpts.forfarande || 'standardförfarande').trim();
  const consistsOf = parseNonEmptyLines(displayOpts.planen_bestar_av) ?? [
    '- plankarta med bestämmelser',
  ];
  const defaultAttached = ['- planbeskrivning'];
  if (hasIllustrationsplan || displayOpts.has_illustrationsplan) {
    defaultAttached.push('- illustrationsplan');
  }
  const attached = parseNonEmptyLines(displayOpts.till_planen_hor) ?? defaultAttached;
  const customPbl = String(displayOpts.pbl_text ?? '').trim();
  const pblLine =
    customPbl ||
    `Planen är upprättad enligt plan- och bygglagen (PBL 2010:900), ${forfarande}.`;
  const extra = String(displayOpts.upplysningar ?? '').trim() || null;
  return {
    heading: 'UPPLYSNINGAR',
    consistsOf,
    attached,
    pblLine,
    extraParagraph: extra,
  };
}

export function formatSbkUpplysningarPlainText(data: SbkUpplysningarData): string {
  const lines = [
    data.heading,
    'Planen består av:',
    ...data.consistsOf,
    'Till planen hör:',
    ...data.attached,
    data.pblLine,
  ];
  if (data.extraParagraph) lines.push(data.extraParagraph);
  return lines.join('\n');
}

export interface SbkGrundkartaLegendData {
  readonly heading: string;
  readonly leftRows: ReadonlyArray<readonly [string, string]>;
  readonly rightRows: ReadonlyArray<readonly [string, string]>;
  readonly infoLines: readonly string[];
  readonly kartingenjor: string;
}

export function buildSbkGrundkartaLegendData(
  meta: Partial<PlanMetadata> | null,
  displayOpts: SheetDisplayOptions = {},
  profileId = NEUTRAL_PROFILE_ID,
): SbkGrundkartaLegendData {
  const profile = getProfile(profileId);
  const ls = profile.layoutStyle;
  const gkBy = String(
    displayOpts.grundkarta_upprattad_av || ls['grundkarta_upprattad_av'] || '',
  ).trim();
  const gkDatum = String(meta?.grundkarta_datum ?? '').trim();
  const kartingenjor = String(meta?.kartingenjor ?? '').trim();
  const crs = String(meta?.crs_plan ?? '').toUpperCase();
  const crsTxt = (CRS_FRIENDLY_NAMES[crs] ?? crs).replace(/^SWEREF 99/, 'Sweref 99');
  const hojd = String(meta?.crs_hojd ?? 'RH 2000').replace(/\s+/g, '');

  const infoLines = [
    crsTxt
      ? `Koordinatsystem: ${crsTxt} i plan och ${hojd} i höjd.`
      : `Höjdsystem: ${hojd}.`,
    ...(gkBy ? [`Upprättad av ${gkBy}`] : []),
  ];
  if (gkDatum) {
    infoLines.push(`Aktualitetsdatum ${gkDatum}`);
  }

  return {
    heading: 'GRUNDKARTA',
    leftRows: SBK_GRUNDKARTA_ROWS_LEFT,
    rightRows: SBK_GRUNDKARTA_ROWS_RIGHT,
    infoLines,
    kartingenjor,
  };
}

export function formatSbkGrundkartaLegendPlainText(data: SbkGrundkartaLegendData): string {
  const stripHtml = (s: string): string =>
    s
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .trim();

  const lines = [data.heading];
  for (const [, lbl] of data.leftRows) {
    lines.push(stripHtml(lbl));
  }
  for (const [, lbl] of data.rightRows) {
    lines.push(stripHtml(lbl));
  }
  lines.push(...data.infoLines);
  if (data.kartingenjor) {
    lines.push(data.kartingenjor, 'kartingenjör');
  }
  return lines.join('\n');
}
