/**
 * NGP Planbeskrivning 2.0 export, Plankarta <-> Planbeskrivning cross-validation,
 * markdown cross-validation report, and BFS 2020:8 draft generator.
 *
 * Pure TypeScript — zero DOM/browser/fetch/io/any/console imports.
 * Källa: Boverket, Planbestämmelsekatalogen
 */

import { BoverketCatalog, CATALOG_ATTRIBUTION } from './catalog';
import {
  type ActivePlanProvision,
  type Bfs20208Taxonomy,
  type PlanSection,
  type ProvisionLink,
  extractActivePlanProvisions,
  getBfs20208Taxonomy,
  matchProvisionsInText,
  normalizeSubscripts,
} from './planbeskrivningTaxonomy';
import { extractPlanMetadata } from './schema';
import { formatera, formateraHogst } from './tal';
import type { PlanLayersMap, PlanMetadata } from './types';
import { validateDetaljplan } from './validator';

export const NGP_PLANBESKRIVNING_SCHEMA_VERSION = '2.0';
export const NGP_PLANBESKRIVNING_MEDIA_TYPE = 'application/vnd.lm.planbeskrivning.v2+json';

export interface CrossValidationIssue {
  readonly severity: 'ERROR' | 'WARNING' | 'INFO';
  readonly code: string;
  readonly message: string;
  readonly source: 'plankarta' | 'planbeskrivning' | 'cross';
  readonly beteckning?: string | null;
  readonly katalogUuid?: string | null;
  readonly hint?: string | null;
}

export interface NgpReadinessReport {
  readonly status: 'NGP_READY' | 'INCOMPLETE';
  readonly plankartaValid: boolean;
  readonly plankartaErrorCount: number;
  readonly missingMandatoryThemes: readonly string[];
  readonly unmotivatedProvisions: readonly ActivePlanProvision[];
  readonly unmatchedPlanbeskrivningRefs: readonly ProvisionLink[];
  readonly metadataMismatches: readonly string[];
  readonly coverageRatio: number;
  readonly issues: readonly CrossValidationIssue[];
  readonly attribution: typeof CATALOG_ATTRIBUTION;
}

/** Structural subset of key figures report so M4 has zero coupling to sibling files. */
export interface PlanKeyFiguresSummary {
  readonly planAreaM2: number;
  readonly planAreaHa: number;
  readonly kvartersmarkM2: number;
  readonly allmanPlatsM2: number;
  readonly vattenomradeM2: number;
  readonly usageBreakdown: readonly {
    readonly beteckning: string;
    readonly anvandningsform: string;
    readonly areaM2: number;
    readonly sharePct: number;
  }[];
  readonly allowedByaM2: number;
  readonly estimatedBtaM2: number;
  readonly estimatedDwellingCount: number;
  readonly exploateringstalBta: number | null;
  readonly exploateringstalBya: number | null;
  readonly greenSharePct: number;
  readonly prickmarkM2: number;
  readonly korsmarkM2: number;
}

const RANGE_YEAR_RE =
  /(?:mellan\s+\d{1,2}\s+och\s+\d{1,2}|\d{1,2}\s*[–-]\s*\d{1,2})\s*[åa]r\b/gi;

const GENOMFORANDETID_PATTERNS: readonly RegExp[] = [
  /\bgenomf[oö]randetid(?:en)?\s*(?:är|ska\s+vara|bestäms\s+till|föreslås\s+(?:vara|bli)|uppgår\s+till|om|på|:|=)\s*(\d{1,2})\s*[åa]r\b/gi,
  /\bgenomf[oö]randetid(?:en)?\s*[:=]\s*(\d{1,2})\b/gi,
  /\bgenomf[oö]randetid(?:en)?\b[^\n.;:]{0,35}?\b(\d{1,2})\s*[åa]r\b/gi,
];

const HUVUDMANNASKAP_EXPLICIT_RE =
  /\bhuvudmannaskap(?:et)?\s*(?:är|ska\s+vara|föreslås\s+(?:vara|bli)|blir|:|=)\s*(kommunalt|enskilt|delat)\b/gi;
const HUVUDMANNASKAP_ADJ_RE =
  /\b(kommunalt|enskilt|delat)\s+huvudmannaskap\b/gi;
const HUVUDMANNASKAP_KOMMUN_RE =
  /\bkommunen\s+(?:är|blir|ska\s+vara)\s+huvudman\b/gi;
const HUVUDMANNASKAP_ENSKILD_RE = /\benskild\s+huvudman\b/gi;

const NEGATION_PREFIX_RE =
  /(?:\binte|\bej|\bicke|\bi\s+stället\s+för|\bistället\s+för|\butöver)\s*$/i;

const DIARIENUMMER_RE =
  /\b(?:diarienummer|dnr)\s*(?:är\s+|[:=]\s*|\s+)([A-ZÅÄÖ0-9][A-ZÅÄÖ0-9/_.-]{1,35})/gi;

const PLANNAMN_LABEL_RE =
  /\b(?:plannamn|planens\s+namn)\s*(?:är\s+|[:=]\s*)([^\n.;|]{3,100})/gi;

const PLANNAMN_HEADING_RE =
  /(?:^|[:—–-]\s*)(Detaljplan\s+för\s+[^\n|]{3,80})$/i;

function cleanPlanMetadata(
  docMeta: Record<string, unknown> | null | undefined,
  planMeta: PlanMetadata | Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const src of [docMeta ?? {}, planMeta ?? {}]) {
    for (const [k, v] of Object.entries(src)) {
      if (k === 'reorganize_to_standard' || k === 'reorganizeToStandard' || k === 'title') {
        continue;
      }
      if (v !== null && v !== undefined && v !== '') {
        out[k] = v;
      }
    }
  }
  out.kalla = CATALOG_ATTRIBUTION;
  return out;
}

export interface ExportNgpV2Options {
  readonly catalog?: BoverketCatalog;
  readonly taxonomy?: Bfs20208Taxonomy;
  readonly docMeta?: Record<string, unknown>;
}

export function exportPlanbeskrivningNgpV2(
  sections: readonly PlanSection[],
  meta: PlanMetadata | Record<string, unknown> | null | undefined,
  opts: ExportNgpV2Options = {},
): Record<string, unknown> {
  const tax = opts.taxonomy ?? getBfs20208Taxonomy();
  const cat = opts.catalog ?? null;

  const planmetadata = cleanPlanMetadata(opts.docMeta, meta ?? undefined);

  const ordered = sections
    .map((sec, idx) => ({ sec, idx }))
    .sort((a, b) =>
      a.sec.orderIndex !== b.sec.orderIndex
        ? a.sec.orderIndex - b.sec.orderIndex
        : a.idx - b.idx,
    )
    .map((p) => p.sec);

  const textavsnitt: Array<Record<string, unknown>> = [];
  const taggedThemesSeen: string[] = [];
  const taggedThemesSet = new Set<string>();
  let totalLinks = 0;

  for (const sec of ordered) {
    const [tLbl, gLbl, sgLbl] = tax.formatLabels(
      sec.temaId,
      sec.gruppId,
      sec.undergruppId,
    );
    const bfsKod = tax.resolveBfsCode(sec.temaId, sec.gruppId, sec.undergruppId);
    if (sec.temaId && !taggedThemesSet.has(sec.temaId)) {
      taggedThemesSet.add(sec.temaId);
      taggedThemesSeen.push(sec.temaId);
    }

    const linksOut = sec.provisionLinks.map((pl) => {
      let bestammelsekod = pl.bestammelsekod;
      if (cat && !bestammelsekod && pl.katalogUuid) {
        const entry = cat.getByUuid(pl.katalogUuid);
        if (entry) bestammelsekod = entry.bestammelsekod;
      }
      return {
        beteckning: pl.beteckning,
        katalog_uuid: pl.katalogUuid,
        bestammelsekod,
        objekt_uuid: pl.objektUuid,
        bestammelse_uuid: pl.bestammelseUuid,
        formulering: pl.formulering,
        match_reason: pl.matchReason,
      };
    });
    totalLinks += linksOut.length;

    textavsnitt.push({
      avsnitt_id: sec.sectionId,
      ordning: sec.orderIndex,
      rubrik: sec.heading,
      rubrik_niva: sec.headingLevel,
      rubrik_stig: [...sec.headingPath],
      tema_id: sec.temaId,
      tema_namn: tLbl,
      grupp_id: sec.gruppId,
      grupp_namn: gLbl,
      undergrupp_id: sec.undergruppId,
      undergrupp_namn: sgLbl,
      bfs_kod: bfsKod,
      text: sec.text,
      konfidens: sec.confidence,
      klassificeringskalla: sec.classificationSource,
      forklaring: sec.explanation,
      bestammelsekopplingar: linksOut,
    });
  }

  const missingMandatory = tax.checkMandatoryThemes(taggedThemesSeen);

  return {
    schemaVersion: NGP_PLANBESKRIVNING_SCHEMA_VERSION,
    mediaType: NGP_PLANBESKRIVNING_MEDIA_TYPE,
    regelverk: 'BFS 2020:8',
    kalla: CATALOG_ATTRIBUTION,
    planmetadata,
    textavsnitt,
    sammanfattning: {
      antal_avsnitt: textavsnitt.length,
      taggade_teman: taggedThemesSeen,
      saknade_obligatoriska_teman: missingMandatory,
      kopplade_bestammelser_antal: totalLinks,
    },
  };
}

// ---------------------------------------------------------------------------
// Cross-Validation: Plankarta <-> Planbeskrivning
// ---------------------------------------------------------------------------

function provisionIsMotivated(
  prov: ActivePlanProvision,
  motivSections: readonly PlanSection[],
): boolean {
  const pBet = prov.beteckning.trim();
  const pBetNorm = normalizeSubscripts(pBet);
  const pKuuid = prov.katalogUuid.trim();
  const pBuuid = prov.bestammelseUuid.trim();
  const pForm = prov.formulering.trim();

  for (const sec of motivSections) {
    for (const lnk of sec.provisionLinks) {
      const lBuuid = (lnk.bestammelseUuid ?? '').trim();
      const lKuuid = lnk.katalogUuid.trim();
      const lBetNorm = normalizeSubscripts(lnk.beteckning.trim());

      if (pBuuid && lBuuid) {
        if (lBuuid === pBuuid) return true;
        continue;
      }

      if (pBetNorm) {
        if (lKuuid && pKuuid) {
          if (lKuuid === pKuuid && lBetNorm === pBetNorm) return true;
        } else if (lBetNorm === pBetNorm) {
          return true;
        }
      } else if (lKuuid === pKuuid && pForm && lnk.formulering.trim() === pForm) {
        return true;
      }
    }

    const textMatches = matchProvisionsInText(sec.text, sec.heading, [prov]);
    if (textMatches.length > 0) return true;
  }

  return false;
}

function normalizeHuvudmannaskap(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const low = String(val).trim().toLowerCase();
  if (!low) return null;
  if (low.includes('delat') || low.includes('delad')) return 'delat';
  if (low.includes('kommun')) return 'kommunalt';
  if (low.includes('enskilt') || low.includes('enskild')) return 'enskilt';
  return low;
}

interface ExtractedTextMeta {
  readonly genomforandetider: readonly number[];
  readonly huvudmannaskapExplicit: readonly string[];
  readonly huvudmannaskapMentions: ReadonlySet<string>;
  readonly diarienummer: readonly string[];
  readonly plannamn: readonly string[];
}

function extractTextMetadata(sections: readonly PlanSection[]): ExtractedTextMeta {
  const genomforandetider: number[] = [];
  const huvudmannaskapExplicit: string[] = [];
  const huvudmannaskapMentions = new Set<string>();
  const diarienummerVals: string[] = [];
  const plannamnVals: string[] = [];

  for (const sec of sections) {
    const heading = (sec.heading ?? '').trim();
    const text = (sec.text ?? '').trim();
    const combined = `${heading}\n${text}`.trim();
    if (!combined) continue;

    // 1. genomforandetid_ar (ignore ranges such as "5–15 år" or "mellan 5 och 15 år")
    const cleanedForYears = combined.replace(RANGE_YEAR_RE, ' ');
    let matchedYearsInSec = false;
    for (const pat of GENOMFORANDETID_PATTERNS) {
      pat.lastIndex = 0;
      for (const m of cleanedForYears.matchAll(pat)) {
        const yr = Number.parseInt(m[1], 10);
        if (Number.isFinite(yr) && yr >= 1 && yr <= 99) {
          if (!genomforandetider.includes(yr)) genomforandetider.push(yr);
          matchedYearsInSec = true;
        }
      }
      if (matchedYearsInSec) break;
    }

    // 2. huvudmannaskap
    const hasNegationBefore = (index: number): boolean => {
      const prefix = combined.slice(Math.max(0, index - 25), index);
      return NEGATION_PREFIX_RE.test(prefix);
    };

    HUVUDMANNASKAP_EXPLICIT_RE.lastIndex = 0;
    for (const m of combined.matchAll(HUVUDMANNASKAP_EXPLICIT_RE)) {
      if (m.index !== undefined && hasNegationBefore(m.index)) continue;
      const val = m[1].toLowerCase();
      if (!huvudmannaskapExplicit.includes(val)) huvudmannaskapExplicit.push(val);
      huvudmannaskapMentions.add(val);
    }

    HUVUDMANNASKAP_ADJ_RE.lastIndex = 0;
    for (const m of combined.matchAll(HUVUDMANNASKAP_ADJ_RE)) {
      if (m.index !== undefined && hasNegationBefore(m.index)) continue;
      huvudmannaskapMentions.add(m[1].toLowerCase());
    }

    HUVUDMANNASKAP_KOMMUN_RE.lastIndex = 0;
    for (const m of combined.matchAll(HUVUDMANNASKAP_KOMMUN_RE)) {
      if (m.index !== undefined && hasNegationBefore(m.index)) continue;
      huvudmannaskapMentions.add('kommunalt');
    }

    HUVUDMANNASKAP_ENSKILD_RE.lastIndex = 0;
    for (const m of combined.matchAll(HUVUDMANNASKAP_ENSKILD_RE)) {
      if (m.index !== undefined && hasNegationBefore(m.index)) continue;
      huvudmannaskapMentions.add('enskilt');
    }

    // 3. diarienummer
    DIARIENUMMER_RE.lastIndex = 0;
    for (const m of combined.matchAll(DIARIENUMMER_RE)) {
      const cand = m[1].trim().replace(/[.,;:]+$/, '');
      if (/\d/.test(cand) && !diarienummerVals.includes(cand)) {
        diarienummerVals.push(cand);
      }
    }

    // 4. plannamn
    PLANNAMN_LABEL_RE.lastIndex = 0;
    for (const m of combined.matchAll(PLANNAMN_LABEL_RE)) {
      const cand = m[1].trim().replace(/^["'«».,]+|["'«».,]+$/g, '');
      if (cand.length >= 3 && !plannamnVals.includes(cand)) {
        plannamnVals.push(cand);
      }
    }
    if (heading) {
      const mh = PLANNAMN_HEADING_RE.exec(heading);
      if (mh) {
        const cand = mh[1].trim().replace(/^["'«».,]+|["'«».,]+$/g, '');
        if (cand.length >= 15 && !plannamnVals.includes(cand)) {
          plannamnVals.push(cand);
        }
      }
    }
  }

  return {
    genomforandetider,
    huvudmannaskapExplicit,
    huvudmannaskapMentions,
    diarienummer: diarienummerVals,
    plannamn: plannamnVals,
  };
}

function namesCompatible(a: string, b: string): boolean {
  const na = a.trim().toLowerCase().split(/\s+/).join(' ');
  const nb = b.trim().toLowerCase().split(/\s+/).join(' ');
  if (!na || !nb) return true;
  if (na === nb) return true;
  if ((na.includes(nb) || nb.includes(na)) && Math.min(na.length, nb.length) >= 6) {
    return true;
  }
  return false;
}

function checkMetadataConsistency(
  planMeta: Record<string, unknown>,
  docMeta: Record<string, unknown>,
  sections: readonly PlanSection[],
): { mismatches: string[]; issues: CrossValidationIssue[] } {
  const mismatches: string[] = [];
  const issues: CrossValidationIssue[] = [];

  const record = (msg: string, fieldName: string): void => {
    mismatches.push(msg);
    issues.push({
      severity: 'WARNING',
      code: 'CROSS_METADATA_MISMATCH',
      message: msg,
      source: 'cross',
      hint: `Synkronisera '${fieldName}' mellan plankartans planområde och planbeskrivningen.`,
    });
  };

  const gPlannamn = String(planMeta.plannamn ?? '').trim();
  const dPlannamn = String(docMeta.plannamn ?? '').trim();
  if (gPlannamn && dPlannamn && !namesCompatible(gPlannamn, dPlannamn)) {
    record(
      `Metadata 'plannamn' avviker: planbeskrivning ('${dPlannamn}') mot plankarta ('${gPlannamn}').`,
      'plannamn',
    );
  }

  const gDnr = String(planMeta.diarienummer ?? '').trim();
  const dDnr = String(docMeta.diarienummer ?? '').trim();
  if (gDnr && dDnr && gDnr.toLowerCase() !== dDnr.toLowerCase()) {
    record(
      `Metadata 'diarienummer' avviker: planbeskrivning ('${dDnr}') mot plankarta ('${gDnr}').`,
      'diarienummer',
    );
  }

  const gGtid = planMeta.genomforandetid_ar;
  const dGtid = docMeta.genomforandetid_ar;
  const hasGGtid =
    gGtid !== null &&
    gGtid !== undefined &&
    typeof gGtid !== 'boolean' &&
    String(gGtid).trim() !== '';
  const hasDGtid =
    dGtid !== null &&
    dGtid !== undefined &&
    typeof dGtid !== 'boolean' &&
    String(dGtid).trim() !== '';
  if (hasGGtid && hasDGtid) {
    const gYr = Math.trunc(Number(gGtid));
    const dYr = Math.trunc(Number(dGtid));
    if (Number.isFinite(gYr) && Number.isFinite(dYr)) {
      if (gYr !== dYr) {
        record(
          `Metadata 'genomforandetid_ar' avviker: planbeskrivning (${dYr} år) mot plankarta (${gYr} år).`,
          'genomforandetid_ar',
        );
      }
    } else if (String(gGtid).trim() !== String(dGtid).trim()) {
      record(
        `Metadata 'genomforandetid_ar' avviker: planbeskrivning ('${String(dGtid)}') mot plankarta ('${String(gGtid)}').`,
        'genomforandetid_ar',
      );
    }
  }

  const gHuvudRaw = String(planMeta.huvudmannaskap ?? '').trim();
  const dHuvudRaw = String(docMeta.huvudmannaskap ?? '').trim();
  if (gHuvudRaw && dHuvudRaw) {
    const gH = normalizeHuvudmannaskap(gHuvudRaw);
    const dH = normalizeHuvudmannaskap(dHuvudRaw);
    if (gH !== dH) {
      record(
        `Metadata 'huvudmannaskap' avviker: planbeskrivning ('${dHuvudRaw}') mot plankarta ('${gHuvudRaw}').`,
        'huvudmannaskap',
      );
    }
  }

  // 2. Check text-extracted metadata from planbeskrivning sections
  const textMeta = extractTextMetadata(sections);

  if (hasGGtid) {
    const gYrInt = Math.trunc(Number(gGtid));
    if (Number.isFinite(gYrInt)) {
      const badYears = textMeta.genomforandetider.filter((y) => y !== gYrInt);
      if (badYears.length > 0) {
        record(
          `Text i planbeskrivningen anger genomförandetid ${badYears[0]} år mot plankartans ${gYrInt} år.`,
          'genomforandetid_ar',
        );
      }
    }
  }

  if (gHuvudRaw) {
    const gHNorm = normalizeHuvudmannaskap(gHuvudRaw);
    const explicitH = textMeta.huvudmannaskapExplicit;
    const mentionsH = textMeta.huvudmannaskapMentions;
    if (gHNorm === 'kommunalt' || gHNorm === 'enskilt') {
      const wrongExplicit = explicitH.filter((h) => h !== gHNorm);
      if (wrongExplicit.length > 0) {
        record(
          `Text i planbeskrivningen anger '${wrongExplicit[0]}' huvudmannaskap mot plankartans '${gHuvudRaw}'.`,
          'huvudmannaskap',
        );
      } else if (mentionsH.size > 0 && !mentionsH.has(gHNorm)) {
        const other = Array.from(mentionsH).sort()[0];
        record(
          `Text i planbeskrivningen anger '${other}' huvudmannaskap mot plankartans '${gHuvudRaw}'.`,
          'huvudmannaskap',
        );
      }
    } else if (gHNorm === 'delat') {
      const wrongExplicit = explicitH.filter((h) => h !== 'delat');
      if (wrongExplicit.length > 0 && mentionsH.size === 1) {
        record(
          `Text i planbeskrivningen anger '${wrongExplicit[0]}' huvudmannaskap mot plankartans '${gHuvudRaw}'.`,
          'huvudmannaskap',
        );
      }
    }
  }

  if (gDnr) {
    const badDnr = textMeta.diarienummer.filter(
      (d) => d.toLowerCase() !== gDnr.toLowerCase(),
    );
    if (badDnr.length > 0) {
      record(
        `Text i planbeskrivningen anger diarienummer '${badDnr[0]}' mot plankartans '${gDnr}'.`,
        'diarienummer',
      );
    }
  }

  if (gPlannamn) {
    const badNames = textMeta.plannamn.filter((n) => !namesCompatible(n, gPlannamn));
    if (badNames.length > 0) {
      record(
        `Text i planbeskrivningen anger plannamn '${badNames[0]}' mot plankartans '${gPlannamn}'.`,
        'plannamn',
      );
    }
  }

  return { mismatches, issues };
}

export interface ValidateNgpReadinessOptions {
  readonly textExtractedMeta?: Partial<PlanMetadata>;
  readonly docMeta?: Record<string, unknown>;
  readonly crs?: string;
  readonly taxonomy?: Bfs20208Taxonomy;
}

export function validateNgpReadiness(
  layers: PlanLayersMap,
  meta: PlanMetadata | null | undefined,
  sections: readonly PlanSection[],
  catalog: BoverketCatalog,
  opts: ValidateNgpReadinessOptions = {},
): NgpReadinessReport {
  const cat = catalog ?? BoverketCatalog.load();
  const tax = opts.taxonomy ?? getBfs20208Taxonomy();
  const extractedMeta = meta ?? extractPlanMetadata(layers.planomrade);
  const crs = opts.crs ?? extractedMeta?.crs_plan ?? 'EPSG:3011';

  const issues: CrossValidationIssue[] = [];

  // 1. Validate plankarta
  const valReport = validateDetaljplan(layers, crs, 'detaljplan.gpkg', cat);
  for (const pIss of valReport.issues) {
    if (pIss.severity === 'ERROR') {
      issues.push({
        severity: 'ERROR',
        code: 'PLANKARTA_VALIDATION_ERROR',
        message: `[${pIss.code}] ${pIss.message}`,
        source: 'plankarta',
        hint: pIss.hint,
      });
    }
  }

  // 2. Planbeskrivning presence
  if (sections.length === 0) {
    issues.push({
      severity: 'ERROR',
      code: 'PLANBESKRIVNING_MISSING',
      message: 'Ingen taggad planbeskrivning har angetts för NGP-kontroll.',
      source: 'planbeskrivning',
      hint: 'Ladda upp eller generera en planbeskrivning och tagga den enligt BFS 2020:8.',
    });
    return {
      status: 'INCOMPLETE',
      plankartaValid: valReport.is_valid,
      plankartaErrorCount: valReport.error_count,
      missingMandatoryThemes: tax.mandatoryThemeIds(),
      unmotivatedProvisions: [],
      unmatchedPlanbeskrivningRefs: [],
      metadataMismatches: [],
      coverageRatio: 0,
      issues,
      attribution: CATALOG_ATTRIBUTION,
    };
  }

  // 3. Mandatory BFS 2020:8 themes
  const taggedTemaIds = sections.map((s) => s.temaId).filter((t): t is string => Boolean(t));
  const missingMandatory = tax.checkMandatoryThemes(taggedTemaIds);
  for (const tid of missingMandatory) {
    const tEntry = tax.getTheme(tid);
    const tLabel = tEntry ? tEntry.namn : tid;
    issues.push({
      severity: 'ERROR',
      code: 'MISSING_MANDATORY_THEME',
      message: `Obligatoriskt BFS 2020:8-tema saknas i planbeskrivningen: '${tLabel}' (${tid}).`,
      source: 'planbeskrivning',
      hint: 'Klassificera minst ett avsnitt till detta obligatoriska tema.',
    });
  }

  // 4. Cross-check plankarta provisions <-> motiv_till_reglering
  const activeProvs = extractActivePlanProvisions(layers, cat);
  const motivSections = sections.filter((s) => s.temaId === 'motiv_till_reglering');

  const unmotivated: ActivePlanProvision[] = [];
  const seenProvKeys = new Set<string>();
  const planPairSet = new Set<string>();
  const planBetSet = new Set<string>();
  let uniqueProvCount = 0;

  for (const prov of activeProvs) {
    const bet = prov.beteckning.trim();
    const kUuid = prov.katalogUuid.trim();
    const bUuid = prov.bestammelseUuid.trim();
    const betNorm = normalizeSubscripts(bet);
    planPairSet.add(`${kUuid}\0${betNorm}`);
    if (betNorm) planBetSet.add(betNorm);

    const provKey = `${bet}\0${kUuid}\0${bUuid}`;
    if (seenProvKeys.has(provKey)) continue;
    seenProvKeys.add(provKey);
    uniqueProvCount += 1;

    if (!provisionIsMotivated(prov, motivSections)) {
      unmotivated.push(prov);
      const labelDesc =
        bet || prov.bestammelsekod || prov.formulering.slice(0, 48) || kUuid;
      issues.push({
        severity: 'WARNING',
        code: 'CROSS_MISSING_MOTIVATION',
        message:
          `Bestämmelse på plankartan (${labelDesc}) saknar motiv i ` +
          "planbeskrivningens tema 'Motiv till detaljplanens reglering'.",
        source: 'cross',
        beteckning: bet || null,
        katalogUuid: kUuid || null,
        hint: "Lägg till eller koppla bestämmelsen i ett avsnitt under temat 'motiv_till_reglering'.",
      });
    }
  }

  const coverageRatio =
    uniqueProvCount === 0
      ? 1
      : Math.max(0, Math.min(1, (uniqueProvCount - unmotivated.length) / uniqueProvCount));

  // 5. Reverse check: provisionLinks in planbeskrivning against plankarta
  const unmatchedRefs: ProvisionLink[] = [];
  const seenUnmatched = new Set<string>();
  for (const sec of sections) {
    for (const lnk of sec.provisionLinks) {
      const lBet = lnk.beteckning.trim();
      const lBetNorm = normalizeSubscripts(lBet);
      const lKuuid = lnk.katalogUuid.trim();
      let existsInPlan = false;
      if (lKuuid) {
        existsInPlan = planPairSet.has(`${lKuuid}\0${lBetNorm}`);
      } else if (lBetNorm) {
        existsInPlan = planBetSet.has(lBetNorm);
      }

      if (!existsInPlan) {
        const uKey = `${lBet}\0${lKuuid}`;
        if (seenUnmatched.has(uKey)) continue;
        seenUnmatched.add(uKey);
        unmatchedRefs.push(lnk);
        issues.push({
          severity: 'WARNING',
          code: 'CROSS_UNKNOWN_PROVISION_REF',
          message:
            `Bestämmelsereferens i planbeskrivningen (${lBet || '-'}, ` +
            `${lKuuid || 'utan UUID'}) saknas i plankartan.`,
          source: 'cross',
          beteckning: lBet || null,
          katalogUuid: lKuuid || null,
          hint: 'Ta bort inaktuell referens eller lägg till bestämmelsen på plankartan.',
        });
      }
    }
  }

  // 6. Metadata consistency
  const planMetaRecord: Record<string, unknown> = extractedMeta
    ? { ...extractedMeta }
    : {};
  const mergedDocMeta: Record<string, unknown> = {
    ...(opts.docMeta ?? {}),
    ...(opts.textExtractedMeta ?? {}),
  };
  const { mismatches: metadataMismatches, issues: metaIssues } = checkMetadataConsistency(
    planMetaRecord,
    mergedDocMeta,
    sections,
  );
  issues.push(...metaIssues);

  const hasErrors = issues.some((i) => i.severity === 'ERROR');
  const status: 'NGP_READY' | 'INCOMPLETE' =
    valReport.is_valid && missingMandatory.length === 0 && !hasErrors
      ? 'NGP_READY'
      : 'INCOMPLETE';

  return {
    status,
    plankartaValid: valReport.is_valid,
    plankartaErrorCount: valReport.error_count,
    missingMandatoryThemes: missingMandatory,
    unmotivatedProvisions: unmotivated,
    unmatchedPlanbeskrivningRefs: unmatchedRefs,
    metadataMismatches,
    coverageRatio,
    issues,
    attribution: CATALOG_ATTRIBUTION,
  };
}

// ---------------------------------------------------------------------------
// Markdown Cross-Validation Report
// ---------------------------------------------------------------------------

export function formatCrossValidationMarkdown(report: NgpReadinessReport): string {
  const errorCount = report.issues.filter((i) => i.severity === 'ERROR').length;
  const warningCount = report.issues.filter((i) => i.severity === 'WARNING').length;
  const coveragePct = formateraHogst(report.coverageRatio * 100, 1);

  const lines: string[] = [
    '# NGP Korsvalideringsrapport (Plankarta ↔ Planbeskrivning)',
    '',
    `- **Status:** \`${report.status}\``,
    `- **Plankarta godkänd:** ${report.plankartaValid ? 'Ja' : 'Nej'} (${report.plankartaErrorCount} fel)`,
    `- **Täckningsgrad motiv (1-till-1):** ${coveragePct} %`,
    `- **Fel (ERROR):** ${errorCount}`,
    `- **Varningar (WARNING):** ${warningCount}`,
    `- **Källa:** ${report.attribution}`,
    '',
    '## Obligatoriska teman (BFS 2020:8)',
    '',
  ];

  if (report.missingMandatoryThemes.length > 0) {
    for (const tid of report.missingMandatoryThemes) {
      lines.push(`- Saknas: \`${tid}\``);
    }
  } else {
    lines.push('Samtliga obligatoriska teman är taggade.');
  }
  lines.push('');

  lines.push('## Korskontroll mot plankartans bestämmelser');
  lines.push('');

  if (report.unmotivatedProvisions.length > 0) {
    lines.push('### Bestämmelser utan motiv i planbeskrivningen');
    for (const item of report.unmotivatedProvisions) {
      const bet = item.beteckning || '—';
      lines.push(`- **${bet}** (\`${item.katalogUuid}\`): ${item.formulering}`);
    }
    lines.push('');
  }

  if (report.unmatchedPlanbeskrivningRefs.length > 0) {
    lines.push('### Okända bestämmelsereferenser i planbeskrivningen');
    for (const item of report.unmatchedPlanbeskrivningRefs) {
      const bet = item.beteckning || '—';
      lines.push(`- **${bet}** (\`${item.katalogUuid}\`)`);
    }
    lines.push('');
  }

  if (report.metadataMismatches.length > 0) {
    lines.push('### Metadataavvikelser (Plankarta ↔ Planbeskrivning)');
    for (const mm of report.metadataMismatches) {
      lines.push(`- ${mm}`);
    }
    lines.push('');
  }

  lines.push('## Samtliga avvikelser');
  lines.push('');

  if (report.issues.length === 0) {
    lines.push('Inga avvikelser hittades.');
    lines.push('');
    return lines.join('\n');
  }

  lines.push('| Allvarlighet | Kod | Källa | Beteckning | Meddelande |');
  lines.push('| :--- | :--- | :--- | :--- | :--- |');
  for (const iss of report.issues) {
    let msg = iss.message.replace(/\|/g, '\\|').replace(/\n/g, ' ');
    if (iss.hint) {
      const hintClean = iss.hint.replace(/\|/g, '\\|').replace(/\n/g, ' ');
      msg = `${msg} *(Tips: ${hintClean})*`;
    }
    const bet = iss.beteckning || '—';
    lines.push(`| ${iss.severity} | \`${iss.code}\` | \`${iss.source}\` | \`${bet}\` | ${msg} |`);
  }
  lines.push('');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Draft Generator (Populated with Plankarta Provisions & Key Figures)
// ---------------------------------------------------------------------------

function toProvisionLink(prov: ActivePlanProvision): ProvisionLink {
  return {
    beteckning: prov.beteckning,
    katalogUuid: prov.katalogUuid,
    bestammelsekod: prov.bestammelsekod,
    objektUuid: prov.objektUuid ?? prov.objektUuids[0] ?? null,
    bestammelseUuid: prov.bestammelseUuid,
    formulering: prov.formulering,
    matchReason: 'draft_generator',
  };
}

function formatHuvudmannaskapSentence(raw: string | null | undefined): string {
  const norm = normalizeHuvudmannaskap(raw);
  if (!norm) {
    return 'Huvudmannaskap för allmän plats framgår av plankartan.';
  }
  if (norm === 'kommunalt' || norm === 'enskilt' || norm === 'delat') {
    return `Huvudmannaskapet för allmän plats är ${norm} huvudmannaskap.`;
  }
  return `Huvudmannaskapet för allmän plats är ${String(raw)}.`;
}

function formatProvisionLine(prov: ActivePlanProvision): string {
  const label = prov.beteckning
    ? prov.beteckning
    : prov.vardeNumeriskt !== null
      ? `+${formateraHogst(prov.vardeNumeriskt, 2)} m (RH 2000)`
      : prov.symbolTyp || prov.kategori || 'Bestämmelse';
  return `${label}: ${prov.formulering} Regleras för att säkerställa planens syfte och god bebyggd miljö.`;
}

export function generatePlanbeskrivningDraftSections(
  layers: PlanLayersMap,
  meta: PlanMetadata | null | undefined,
  catalog: BoverketCatalog,
  keyFigures?: PlanKeyFiguresSummary,
): readonly PlanSection[] {
  const cat = catalog ?? BoverketCatalog.load();
  const planMeta = meta ?? extractPlanMetadata(layers.planomrade);
  const activeProvs = extractActivePlanProvisions(layers, cat);

  const plannamn = (planMeta?.plannamn ?? '').trim() || 'Detaljplan';
  const kommun = (planMeta?.kommunnamn ?? '').trim() || 'Kommunen';
  const dnr = (planMeta?.diarienummer ?? '').trim();
  const gtidRaw = planMeta?.genomforandetid_ar;
  const gtid =
    gtidRaw !== null &&
    gtidRaw !== undefined &&
    typeof gtidRaw !== 'boolean' &&
    String(gtidRaw).trim() !== '' &&
    Number.isFinite(Number(gtidRaw))
      ? Math.trunc(Number(gtidRaw))
      : null;
  const huvud = planMeta?.huvudmannaskap;
  const crsPlan = planMeta?.crs_plan ?? 'EPSG:3011';
  const crsHojd = planMeta?.crs_hojd ?? 'RH 2000';

  const sections: PlanSection[] = [];
  let order = 0;

  const pushSection = (args: {
    heading: string;
    headingLevel: number;
    headingPath: readonly string[];
    text: string;
    hasTable?: boolean;
    temaId: string;
    gruppId: string;
    undergruppId: string | null;
    explanation: string;
    provisionLinks?: readonly ProvisionLink[];
  }): void => {
    order += 1;
    const padded = String(order).padStart(3, '0');
    sections.push({
      sectionId: `sec_${padded}`,
      orderIndex: order,
      heading: args.heading,
      headingLevel: args.headingLevel,
      headingPath: [...args.headingPath],
      text: args.text,
      blockIndices: [],
      hasTable: Boolean(args.hasTable),
      temaId: args.temaId,
      gruppId: args.gruppId,
      undergruppId: args.undergruppId,
      confidence: 1,
      explanation: args.explanation,
      classificationSource: 'offline',
      provisionLinks: [...(args.provisionLinks ?? [])],
    });
  };

  // 1. Detaljplanens syfte
  const anvProvs = activeProvs.filter((p) => p.bfsSektion === 2);
  const usageLabels = Array.from(
    new Set(
      anvProvs
        .map((p) => p.formulering || p.beteckning)
        .filter(Boolean),
    ),
  );
  const syfteUsageText =
    usageLabels.length > 0
      ? ` Planen möjliggör användning för ${usageLabels.join(', ').toLowerCase()}.`
      : '';
  pushSection({
    heading: '1. Detaljplanens syfte',
    headingLevel: 1,
    headingPath: ['1. Detaljplanens syfte'],
    text:
      `Syftet med ${plannamn} i ${kommun} är att pröva och reglera mark- och vattenanvändning ` +
      `samt bebyggelsens utformning enligt plan- och bygglagen (PBL 4 kap.).${syfteUsageText}`,
    temaId: 'detaljplanens_syfte',
    gruppId: 'syfte',
    undergruppId: null,
    explanation: 'Genererat utkast för obligatoriskt tema Detaljplanens syfte (BFS 2020:8).',
  });

  // 2. Beskrivning av detaljplanen (hela detaljplan + ev. nyckeltal)
  const metaParts: string[] = [`Plannamn: ${plannamn}.`];
  if (dnr) metaParts.push(`Ärende med diarienummer ${dnr}.`);
  metaParts.push(`Koordinatsystem i plan: ${crsPlan}, i höjd: ${crsHojd}.`);
  if (gtid !== null) {
    metaParts.push(`Genomförandetiden är ${gtid} år.`);
  }
  metaParts.push(formatHuvudmannaskapSentence(huvud));

  const descLines: string[] = [metaParts.join(' ')];
  let hasTable = false;
  if (keyFigures) {
    hasTable = true;
    descLines.push(
      `Planområdets totala areal är ${formateraHogst(keyFigures.planAreaM2, 0)} m² ` +
        `(${formatera(keyFigures.planAreaHa, 2)} ha), varav kvartersmark ` +
        `${formateraHogst(keyFigures.kvartersmarkM2, 0)} m², allmän plats ` +
        `${formateraHogst(keyFigures.allmanPlatsM2, 0)} m² och vattenområde ` +
        `${formateraHogst(keyFigures.vattenomradeM2, 0)} m².`,
    );
    descLines.push(
      `Tillåten byggnadsarea (BYA) uppskattas till ${formateraHogst(keyFigures.allowedByaM2, 0)} m² ` +
        `och bruttoarea (BTA) till ${formateraHogst(keyFigures.estimatedBtaM2, 0)} m² ` +
        `(cirka ${formateraHogst(keyFigures.estimatedDwellingCount, 0)} lägenheter; ` +
        `friyta/grönyteandel ${formateraHogst(keyFigures.greenSharePct, 1)} %).`,
    );
    if (keyFigures.usageBreakdown.length > 0) {
      descLines.push('Användning | Marktyp | Areal (m²) | Andel (%)');
      for (const row of keyFigures.usageBreakdown) {
        descLines.push(
          `${row.beteckning} | ${row.anvandningsform} | ${formateraHogst(row.areaM2, 0)} | ${formatera(row.sharePct, 1)}`,
        );
      }
    }
  }

  pushSection({
    heading: '2. Beskrivning av detaljplanen',
    headingLevel: 1,
    headingPath: ['2. Beskrivning av detaljplanen'],
    text: descLines.join('\n'),
    hasTable,
    temaId: 'beskrivning_av_detaljplanen',
    gruppId: 'hela_detaljplan',
    undergruppId: null,
    explanation: 'Genererat utkast för obligatoriskt tema Beskrivning av detaljplanen (BFS 2020:8).',
  });

  if (gtid !== null) {
    pushSection({
      heading: '2.1 Genomförandetid',
      headingLevel: 2,
      headingPath: ['2. Beskrivning av detaljplanen', '2.1 Genomförandetid'],
      text: `Detaljplanens genomförandetid är ${gtid} år från den dag planen vinner laga kraft (PBL 4 kap. 21 §).`,
      temaId: 'beskrivning_av_detaljplanen',
      gruppId: 'genomforandetid',
      undergruppId: null,
      explanation: 'Genererat utkast för genomförandetid (BFS 2020:8).',
    });
  }

  // 3. Motiv till detaljplanens reglering (1-to-1 med samtliga aktiva bestämmelser)
  const egProvs = activeProvs.filter(
    (p) => p.bfsSektion === 3 || p.bfsSektion === 4 || p.bfsSektion === 5 || (p.bfsSektion === null && p.bestammelsetyp.toLowerCase().includes('egenskap')),
  );
  const admProvs = activeProvs.filter(
    (p) => p.bfsSektion === 6 || p.bestammelsetyp.toLowerCase().includes('administrativ'),
  );
  const assignedKeys = new Set([
    ...anvProvs.map((p) => p.bestammelseUuid),
    ...egProvs.map((p) => p.bestammelseUuid),
    ...admProvs.map((p) => p.bestammelseUuid),
  ]);
  const otherProvs = activeProvs.filter((p) => !assignedKeys.has(p.bestammelseUuid));

  const motivBuckets: Array<{
    subId: string;
    heading: string;
    provs: ActivePlanProvision[];
  }> = [];

  if (anvProvs.length > 0) {
    motivBuckets.push({
      subId: 'anvandningsbestammelser',
      heading: '3.1 Motiv till användningsbestämmelser',
      provs: anvProvs,
    });
  }
  if (egProvs.length > 0 || otherProvs.length > 0) {
    motivBuckets.push({
      subId: 'egenskapsbestammelser',
      heading: '3.2 Motiv till egenskapsbestämmelser',
      provs: [...egProvs, ...otherProvs],
    });
  }
  if (admProvs.length > 0) {
    motivBuckets.push({
      subId: 'administrativa_bestammelser',
      heading: '3.3 Motiv till administrativa bestämmelser',
      provs: admProvs,
    });
  }

  if (motivBuckets.length === 0) {
    pushSection({
      heading: '3. Motiv till detaljplanens reglering',
      headingLevel: 1,
      headingPath: ['3. Motiv till detaljplanens reglering'],
      text: `Detaljplanens reglering utgår från platsens förutsättningar och behovet av tydliga planbestämmelser. ${CATALOG_ATTRIBUTION}.`,
      temaId: 'motiv_till_reglering',
      gruppId: 'motiv_till_reglering',
      undergruppId: 'allmant_motiv',
      explanation: 'Genererat utkast för obligatoriskt tema Motiv till detaljplanens reglering (BFS 2020:8).',
    });
  } else {
    pushSection({
      heading: '3. Motiv till detaljplanens reglering',
      headingLevel: 1,
      headingPath: ['3. Motiv till detaljplanens reglering'],
      text: `Nedan redovisas motiv till plankartans bestämmelser enligt 4 kap. 33 § PBL. ${CATALOG_ATTRIBUTION}.`,
      temaId: 'motiv_till_reglering',
      gruppId: 'motiv_till_reglering',
      undergruppId: 'allmant_motiv',
      explanation: 'Övergripande motivavsnitt enligt BFS 2020:8.',
    });
    for (const bucket of motivBuckets) {
      pushSection({
        heading: bucket.heading,
        headingLevel: 2,
        headingPath: ['3. Motiv till detaljplanens reglering', bucket.heading],
        text: bucket.provs.map(formatProvisionLine).join('\n'),
        temaId: 'motiv_till_reglering',
        gruppId: 'motiv_till_reglering',
        undergruppId: bucket.subId,
        explanation: `1-till-1-motivkoppling för ${bucket.provs.length} bestämmelse(r).`,
        provisionLinks: bucket.provs.map(toProvisionLink),
      });
    }
  }

  // 4. Genomförandefrågor
  pushSection({
    heading: '4. Genomförandefrågor',
    headingLevel: 1,
    headingPath: ['4. Genomförandefrågor'],
    text:
      `${formatHuvudmannaskapSentence(huvud)} Organisatoriska, fastighetsrättsliga, tekniska och ekonomiska ` +
      'genomförandefrågor inklusive fastighetsbildning, VA-anslutning, utbyggnad av allmän plats och ' +
      'planavgift eller plankostnadsavtal regleras i samband med planens genomförande.',
    temaId: 'genomforandefragor',
    gruppId: 'organisatoriska_fragor',
    undergruppId: null,
    explanation: 'Genererat utkast för obligatoriskt tema Genomförandefrågor (BFS 2020:8).',
  });

  return sections;
}
