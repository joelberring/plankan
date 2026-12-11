import { matchProvisionsInText } from './matching';
import { type Bfs20208Taxonomy, getBfs20208Taxonomy } from './taxonomy';
import {
  type ActivePlanProvision,
  type AiSectionClassification,
  escapeRegExp,
  normalizeSubscripts,
  type PlanSection,
  type ProvisionLink,
} from './types';

function scorePatternsAndKeywords(
  patterns: readonly string[],
  keywords: readonly string[],
  headingLow: string,
  pathLow: string,
  textLow: string,
): { score: number; matchedHeadings: string[]; matchedKws: string[] } {
  let score = 0;
  const matchedHeadings: string[] = [];
  const matchedKws: string[] = [];

  for (const pat of patterns) {
    let rx: RegExp;
    try {
      rx = new RegExp(pat, 'i');
    } catch {
      continue;
    }
    if (headingLow && rx.test(headingLow)) {
      score += 0.55;
      matchedHeadings.push(pat);
    } else if (pathLow && rx.test(pathLow)) {
      score += 0.30;
    }
  }

  let kwHeadingHits = 0;
  let kwTextHits = 0;
  for (const kw of keywords) {
    const kwLow = kw.toLowerCase().trim();
    if (!kwLow) continue;
    let inH = false;
    let inT = false;
    if (kwLow.length <= 3) {
      const rx = new RegExp(
        `(?<![A-Za-zÅÄÖåäö0-9_])${escapeRegExp(kwLow)}(?![A-Za-zÅÄÖåäö0-9_])`,
      );
      inH = rx.test(headingLow);
      inT = rx.test(textLow);
    } else {
      inH = headingLow.includes(kwLow);
      inT = textLow.includes(kwLow);
    }
    if (inH) {
      kwHeadingHits += 1;
      if (!matchedKws.includes(kw)) matchedKws.push(kw);
    } else if (inT) {
      kwTextHits += 1;
      if (!matchedKws.includes(kw)) matchedKws.push(kw);
    }
  }

  score += Math.min(0.35, kwHeadingHits * 0.22);
  score += Math.min(0.36, kwTextHits * 0.12);
  return { score, matchedHeadings, matchedKws };
}

function mergeProvisionLinks(
  baseLinks: readonly ProvisionLink[],
  extraLinks: readonly ProvisionLink[],
): ProvisionLink[] {
  const merged: ProvisionLink[] = [];
  const seen = new Set<string>();
  for (const link of [...baseLinks, ...extraLinks]) {
    const key = `${link.beteckning}\0${link.katalogUuid}\0${link.bestammelseUuid ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(link);
  }
  return merged;
}

const EXPLICIT_LINK_REASONS = new Set<string>([
  'katalog_uuid',
  'bestammelsekod',
  'beteckning',
  'beteckning_anvandning',
  'beteckning_kontext',
  'hojd_rh2000_numerisk',
  'symbol:prickmark',
  'symbol:korsmark',
  'symbol:utfartsförbud',
]);

function attachLinksForSection(
  sec: PlanSection,
  activeProvisions: readonly ActivePlanProvision[],
): readonly ProvisionLink[] {
  if (activeProvisions.length === 0) return [...sec.provisionLinks];
  const matched = matchProvisionsInText(sec.text, sec.heading, activeProvisions);
  if (sec.temaId === 'motiv_till_reglering') {
    return mergeProvisionLinks(sec.provisionLinks, matched);
  }
  if (
    sec.temaId === 'beskrivning_av_detaljplanen' ||
    sec.temaId === 'genomforandefragor'
  ) {
    const explicit = matched.filter((m) => EXPLICIT_LINK_REASONS.has(m.matchReason));
    return mergeProvisionLinks(sec.provisionLinks, explicit);
  }
  return [...sec.provisionLinks];
}

function classifySingleOffline(
  section: PlanSection,
  taxonomy: Bfs20208Taxonomy,
  activeProvisions: readonly ActivePlanProvision[],
): PlanSection {
  const heading = section.heading ?? '';
  const headingLow = heading.toLowerCase();
  const pathLow = section.headingPath.join(' > ').toLowerCase();
  const textLow = (section.text ?? '').toLowerCase();

  let bestRankScore = 0;
  let bestConf = 0;
  let bestIds: readonly [string | null, string | null, string | null] = [null, null, null];
  let bestKws: string[] = [];
  let bestHadHeadingMatch = false;

  const provMatches =
    activeProvisions.length > 0
      ? matchProvisionsInText(section.text, heading, activeProvisions)
      : [];

  for (const theme of taxonomy.listThemes()) {
    const tRes = scorePatternsAndKeywords(
      theme.rubrikmonster,
      theme.nyckelord,
      headingLow,
      pathLow,
      textLow,
    );
    let tScore = tRes.score;

    if (theme.id === 'motiv_till_reglering' && provMatches.length > 0) {
      if (
        ['motiv', 'regleras', 'skäl', 'säkerställa', 'bestämmelse'].some(
          (w) => headingLow.includes(w) || textLow.includes(w),
        )
      ) {
        tScore += 0.22;
      }
    }

    if (tScore > 0) {
      const themeRank = tScore * 0.45;
      if (themeRank > bestRankScore) {
        bestRankScore = themeRank;
        bestConf = tScore;
        bestIds = [theme.id, null, null];
        bestKws = [...tRes.matchedKws];
        bestHadHeadingMatch = tRes.matchedHeadings.length > 0;
      }
    }

    for (const group of theme.groups) {
      const gRes = scorePatternsAndKeywords(
        group.rubrikmonster,
        group.nyckelord,
        headingLow,
        pathLow,
        textLow,
      );
      if (gRes.score > 0) {
        const combinedG = tScore * 0.45 + gRes.score;
        if (combinedG > bestRankScore) {
          bestRankScore = combinedG;
          bestConf = combinedG;
          bestIds = [theme.id, group.id, null];
          bestKws = Array.from(new Set([...gRes.matchedKws, ...tRes.matchedKws]));
          bestHadHeadingMatch =
            gRes.matchedHeadings.length > 0 || tRes.matchedHeadings.length > 0;
        }
      }

      for (const sg of group.subgroups) {
        const sRes = scorePatternsAndKeywords(
          sg.rubrikmonster,
          sg.nyckelord,
          headingLow,
          pathLow,
          textLow,
        );
        if (sRes.score <= 0) continue;
        const combinedS = tScore * 0.45 + gRes.score + sRes.score;
        if (combinedS >= bestRankScore - 0.02) {
          bestRankScore = combinedS;
          bestConf = combinedS;
          bestIds = [theme.id, group.id, sg.id];
          bestKws = Array.from(
            new Set([...sRes.matchedKws, ...gRes.matchedKws, ...tRes.matchedKws]),
          );
          bestHadHeadingMatch =
            sRes.matchedHeadings.length > 0 ||
            gRes.matchedHeadings.length > 0 ||
            tRes.matchedHeadings.length > 0;
        }
      }
    }
  }

  const clamped = Math.round(Math.min(1, Math.max(0, bestConf)) * 1000) / 1000;
  if (clamped < 0.15 || bestIds[0] === null) {
    const unclassified: PlanSection = {
      ...section,
      headingPath: [...section.headingPath],
      blockIndices: [...section.blockIndices],
      temaId: null,
      gruppId: null,
      undergruppId: null,
      confidence: 0,
      classificationSource: 'unclassified',
      explanation: 'Ingen säker BFS 2020:8-träff; klassificera avsnittet manuellt.',
      provisionLinks: [...section.provisionLinks],
    };
    return {
      ...unclassified,
      provisionLinks: attachLinksForSection(unclassified, activeProvisions),
    };
  }

  const reasonParts: string[] = [];
  if (bestHadHeadingMatch && heading) {
    reasonParts.push(`Matchade rubrik '${heading}'`);
  }
  if (bestKws.length > 0) {
    reasonParts.push(`nyckelord '${bestKws.slice(0, 4).join(', ')}'`);
  }
  if (reasonParts.length === 0) {
    const [tLbl, gLbl] = taxonomy.formatLabels(bestIds[0], bestIds[1], bestIds[2]);
    reasonParts.push(`Matchade BFS 2020:8 (${tLbl} / ${gLbl})`);
  }

  const out: PlanSection = {
    ...section,
    headingPath: [...section.headingPath],
    blockIndices: [...section.blockIndices],
    temaId: bestIds[0],
    gruppId: bestIds[1],
    undergruppId: bestIds[2],
    confidence: clamped,
    classificationSource: 'offline',
    explanation: `${reasonParts.join(' och ')}.`,
    provisionLinks: [...section.provisionLinks],
  };

  return {
    ...out,
    provisionLinks: attachLinksForSection(out, activeProvisions),
  };
}

export function classifySectionsOffline(
  sections: readonly PlanSection[],
  activeProvisions: readonly ActivePlanProvision[],
): readonly PlanSection[] {
  const taxonomy = getBfs20208Taxonomy();
  return sections.map((sec) => classifySingleOffline(sec, taxonomy, activeProvisions));
}

export function buildClassificationPromptPayload(
  sections: readonly PlanSection[],
  activeProvisions: readonly ActivePlanProvision[],
): string {
  const taxonomy = getBfs20208Taxonomy();
  const compactTax = taxonomy.listThemes().map((t) => ({
    id: t.id,
    namn: t.namn,
    groups: t.groups.map((g) => ({
      id: g.id,
      namn: g.namn,
      subgroups: g.subgroups.map((s) => ({ id: s.id, namn: s.namn })),
    })),
  }));
  const compactProvs = activeProvisions.map((p) => ({
    beteckning: p.beteckning,
    bestammelsekod: p.bestammelsekod,
    katalog_uuid: p.katalogUuid,
    formulering: p.formulering,
  }));
  const compactSections = sections.map((s) => ({
    section_id: s.sectionId,
    order_index: s.orderIndex,
    heading: s.heading,
    heading_path: [...s.headingPath],
    text: s.text,
  }));
  return JSON.stringify({
    taxonomy: compactTax,
    gpkg_provisions: compactProvs,
    sections: compactSections,
  });
}

export function scrubSecretText(text: string, secret?: string): string {
  if (!secret || !text) return text;
  const trimmed = secret.trim();
  if (!trimmed) return text;
  return text.split(trimmed).join('***');
}

function resolveAiBeteckningar(
  beteckningar: readonly string[] | undefined,
  activeProvisions: readonly ActivePlanProvision[],
): ProvisionLink[] {
  if (!beteckningar || beteckningar.length === 0 || activeProvisions.length === 0) {
    return [];
  }
  const links: ProvisionLink[] = [];
  for (const rawItem of beteckningar) {
    const token = String(rawItem ?? '').trim();
    if (!token) continue;
    const tokenNorm = normalizeSubscripts(token).toLowerCase();
    for (const prov of activeProvisions) {
      const bet = prov.beteckning.trim();
      const kod = prov.bestammelsekod.trim();
      const kUuid = prov.katalogUuid.trim();
      const sym = (prov.symbolTyp ?? '').trim().toLowerCase();
      const form = prov.formulering.trim();

      let matched = false;
      if (bet && normalizeSubscripts(bet).toLowerCase() === tokenNorm) {
        matched = true;
      } else if (kod && kod.toLowerCase() === tokenNorm) {
        matched = true;
      } else if (kUuid && kUuid.toLowerCase() === tokenNorm) {
        matched = true;
      } else if (sym && sym === tokenNorm) {
        matched = true;
      } else if (!bet && form.toLowerCase().includes(tokenNorm)) {
        matched = true;
      }

      if (matched) {
        links.push({
          beteckning: bet,
          katalogUuid: kUuid,
          bestammelsekod: kod,
          objektUuid: prov.objektUuid ?? prov.objektUuids[0] ?? null,
          bestammelseUuid: prov.bestammelseUuid,
          formulering: form,
          matchReason: 'ai_llm',
        });
      }
    }
  }
  return links;
}

export function mergeAiClassificationResults(
  sections: readonly PlanSection[],
  aiItems: readonly AiSectionClassification[],
  activeProvisions: readonly ActivePlanProvision[],
  secretToScrub?: string,
): readonly PlanSection[] {
  const taxonomy = getBfs20208Taxonomy();
  const byId = new Map<string, AiSectionClassification>();
  for (const item of aiItems) {
    if (item && item.sectionId) {
      byId.set(String(item.sectionId), item);
    }
  }

  return sections.map((sec) => {
    const aiItem = byId.get(sec.sectionId);
    if (aiItem) {
      const check = taxonomy.validateClassification(
        aiItem.temaId,
        aiItem.gruppId,
        aiItem.undergruppId,
      );
      if (check.valid && aiItem.temaId) {
        const rawConf =
          typeof aiItem.confidence === 'number' && Number.isFinite(aiItem.confidence)
            ? aiItem.confidence
            : 0.85;
        const clampedConf = Math.round(Math.min(1, Math.max(0, rawConf)) * 1000) / 1000;
        const cleanExpl = scrubSecretText(
          String(aiItem.explanation ?? '').trim(),
          secretToScrub,
        );
        const aiLinks = resolveAiBeteckningar(aiItem.beteckningar, activeProvisions);
        const base: PlanSection = {
          ...sec,
          headingPath: [...sec.headingPath],
          blockIndices: [...sec.blockIndices],
          temaId: String(aiItem.temaId).trim(),
          gruppId: aiItem.gruppId ? String(aiItem.gruppId).trim() : null,
          undergruppId: aiItem.undergruppId ? String(aiItem.undergruppId).trim() : null,
          confidence: clampedConf,
          explanation: cleanExpl || 'AI-klassificerad enligt BFS 2020:8.',
          classificationSource: 'ai_llm',
          provisionLinks: mergeProvisionLinks(sec.provisionLinks, aiLinks),
        };
        return {
          ...base,
          provisionLinks: attachLinksForSection(base, activeProvisions),
        };
      }
    }
    return classifySingleOffline(sec, taxonomy, activeProvisions);
  });
}
