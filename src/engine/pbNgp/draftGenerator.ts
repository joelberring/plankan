import { BoverketCatalog, CATALOG_ATTRIBUTION } from '../catalog';
import {
  type ActivePlanProvision,
  extractActivePlanProvisions,
  type PlanSection,
  type ProvisionLink,
} from '../planbeskrivningTaxonomy';
import { extractPlanMetadata } from '../schema';
import { formatera, formateraHogst } from '../tal';
import type { PlanLayersMap, PlanMetadata } from '../types';
import { normalizeHuvudmannaskap, type PlanKeyFiguresSummary } from './types';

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
