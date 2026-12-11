import { BoverketCatalog, CATALOG_ATTRIBUTION } from '../catalog';
import {
  type ActivePlanProvision,
  extractActivePlanProvisions,
  getBfs20208Taxonomy,
  matchProvisionsInText,
  normalizeSubscripts,
  type PlanSection,
  type ProvisionLink,
} from '../planbeskrivningTaxonomy';
import { extractPlanMetadata } from '../schema';
import type { PlanLayersMap, PlanMetadata } from '../types';
import { validateDetaljplan } from '../validator';
import {
  type CrossValidationIssue,
  type NgpReadinessReport,
  normalizeHuvudmannaskap,
  type ValidateNgpReadinessOptions,
} from './types';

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
