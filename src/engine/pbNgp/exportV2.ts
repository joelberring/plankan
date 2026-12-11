import { CATALOG_ATTRIBUTION } from '../catalog';
import {
  getBfs20208Taxonomy,
  type PlanSection,
} from '../planbeskrivningTaxonomy';
import type { PlanMetadata } from '../types';
import {
  type ExportNgpV2Options,
  NGP_PLANBESKRIVNING_MEDIA_TYPE,
  NGP_PLANBESKRIVNING_SCHEMA_VERSION,
} from './types';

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
