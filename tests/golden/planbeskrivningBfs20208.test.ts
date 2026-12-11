import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { BoverketCatalog, CATALOG_ATTRIBUTION } from '../../src/engine/catalog';
import {
  NGP_PLANBESKRIVNING_MEDIA_TYPE,
  NGP_PLANBESKRIVNING_SCHEMA_VERSION,
  type PlanKeyFiguresSummary,
  exportPlanbeskrivningNgpV2,
  formatCrossValidationMarkdown,
  generatePlanbeskrivningDraftSections,
  validateNgpReadiness,
} from '../../src/engine/planbeskrivningNgp';
import {
  OBLIGATORY_BFS_THEMES,
  type PlanSection,
  type ProvisionLink,
  buildClassificationPromptPayload,
  classifySectionsOffline,
  extractActivePlanProvisions,
  getBfs20208Taxonomy,
  matchProvisionsInText,
  mergeAiClassificationResults,
  normalizeSubscripts,
  parseBfs20208Taxonomy,
} from '../../src/engine/planbeskrivningTaxonomy';
import { extractPlanMetadata, syncPlanbestammelserTable } from '../../src/engine/schema';
import type { EngineFeature, PlanLayersMap, PlanMetadata } from '../../src/engine/types';
import { gpkgLayersToEngineLayers } from '../../src/engine/validator';
import {
  NGP_PB_XML_NS,
  buildPlanbeskrivningDraftDocxBytes,
  buildUntaggedDocxBytes,
  parseUntaggedDocx,
  readTaggedDocx,
  writeTaggedDocx,
} from '../../src/io/docxPlanbeskrivning';
import { loadGpkg } from '../../src/io/gpkg';
import {
  type AIClassifierConfig,
  classifySectionsWithOptionalAi,
  scrubApiKeyFromMessage,
} from '../../src/io/planbeskrivningAi';
import { readDemoBytes } from '../setup';

function buildSyntheticPlanLayers(
  catalog: BoverketCatalog,
  opts: { withGapError?: boolean } = {},
): { layers: PlanLayersMap; meta: PlanMetadata; uuids: Record<string, string> } {
  const x0 = 142400;
  const y0 = 6582400;
  const planUuid = '11111111-1111-4111-8111-111111111111';

  const meta: PlanMetadata = {
    plan_uuid: planUuid,
    kommunkod: '0180',
    kommunnamn: 'Stockholms stad',
    plannamn: 'Detaljplan för Testkvarteret NGP',
    diarienummer: '2026-00999',
    aktbeteckning: '0180K-P2026/9',
    lagrum: 'PBL (2010:900)',
    status: 'Samråd',
    skede: 'Samråd',
    datum_paborjad: '2026-02-01',
    datum_beslut: null,
    datum_laga_kraft: null,
    genomforandetid_ar: 10,
    huvudmannaskap: 'Kommunalt',
    crs_plan: 'EPSG:3011',
    crs_hojd: 'RH 2000',
    grundkarta_datum: '2026-02-01',
    upprattad_av: 'Stadsbyggnadskontoret',
    katalog_release: '7 (20251201)',
    stadsdel: null,
    planchef: null,
    planhandlaggare: null,
    kartingenjor: null,
  };

  const eB = catalog.getByCode('DP_KM_B2');
  const eGata = catalog.getByCode('DP_AP_Gata');
  const eBya = catalog.getByCode('DP_KM_Eg_Utnytt_StorstaAreaKvm_Byggnadsarea');
  const hNock = catalog.getByCode('DP_KM_Eg_Hojd_HogstaHojd_Nockhojd');
  const prick = catalog.getByCode(
    'DP_KM_Eg_BegransningAvMarkensUtnyttjande_EjByggnadsverk_Prickmark',
  );
  const kors = catalog.getByCode(
    'DP_KM_Eg_BegransningAvMarkensUtnyttjande_TypByggnadsverk_Korsmark',
  );
  const utfart = catalog.getByCode('DP_KM_Eg_StangselUtfart_Utfart_UtfartForbud');
  const hojdAp = catalog.getByCode('DP_AP_Eg_UtformAP_Mark_Plushojd');

  if (!eB || !eGata || !eBya || !hNock || !prick || !kors || !utfart || !hojdAp) {
    throw new Error('Missing expected Boverket catalog provisions');
  }

  const bRes = catalog.resolveProvision(eB.uuid);
  const gataRes = catalog.resolveProvision(eGata.uuid);
  const e1Res = catalog.resolveProvision(eBya.uuid, { exploatering: '950' }, 1);
  const h1Res = catalog.resolveProvision(hNock.uuid, { höjd: '16,5' }, 1);
  const prickRes = catalog.resolveProvision(prick.uuid);
  const korsRes = catalog.resolveProvision(kors.uuid);
  const utfartRes = catalog.resolveProvision(utfart.uuid);
  const h225Res = catalog.resolveProvision(hojdAp.uuid, { höjd: '22,5' });
  const h221Res = catalog.resolveProvision(hojdAp.uuid, { höjd: '22,1' });

  const rect = (ax: number, ay: number, bx: number, by: number): EngineFeature['geometry'] => ({
    type: 'MultiPolygon',
    coordinates: [
      [
        [
          [ax, ay],
          [bx, ay],
          [bx, by],
          [ax, by],
          [ax, ay],
        ],
      ],
    ],
  });

  const gataY0 = opts.withGapError ? y0 + 10 : y0;

  const layers: PlanLayersMap = {
    planomrade: [
      {
        fid: 1,
        geometry: rect(x0, y0, x0 + 100, y0 + 80),
        properties: { ...meta },
      },
    ],
    anvandningsomrade: [
      {
        fid: 1,
        geometry: rect(x0, y0 + 20, x0 + 100, y0 + 80),
        properties: {
          objekt_uuid: '22222222-2222-4222-8222-222222222201',
          anvandningsform: eB.anvandningsform,
          primar_beteckning: bRes.beteckning,
          kombinerad_beteckning: bRes.beteckning,
          katalog_uuid: eB.uuid,
          bestammelsekod: eB.bestammelsekod,
          formulering: bRes.formulering,
          farg_namn: eB.farg,
          sekundar_anvandning: null,
          sekundar_katalog_uuid: null,
          vertikal_avgransning_min: null,
          vertikal_avgransning_max: null,
        },
      },
      {
        fid: 2,
        geometry: rect(x0, gataY0, x0 + 100, y0 + 20),
        properties: {
          objekt_uuid: '22222222-2222-4222-8222-222222222202',
          anvandningsform: eGata.anvandningsform,
          primar_beteckning: gataRes.beteckning,
          kombinerad_beteckning: gataRes.beteckning,
          katalog_uuid: eGata.uuid,
          bestammelsekod: eGata.bestammelsekod,
          formulering: gataRes.formulering,
          farg_namn: eGata.farg,
          sekundar_anvandning: null,
          sekundar_katalog_uuid: null,
          vertikal_avgransning_min: null,
          vertikal_avgransning_max: null,
        },
      },
    ],
    egenskapsomrade: [
      {
        fid: 1,
        geometry: rect(x0, y0 + 20, x0 + 100, y0 + 80),
        properties: {
          objekt_uuid: '33333333-3333-4333-8333-333333333301',
          anvandningsform: eBya.anvandningsform,
          kategori: eBya.kategori,
          beteckning: e1Res.beteckning,
          katalog_uuid: eBya.uuid,
          bestammelsekod: eBya.bestammelsekod,
          formulering: e1Res.formulering,
          symbol_typ: 'ingen',
          sekundar_grans: 0,
          parameter_json: null,
        },
      },
      {
        fid: 2,
        geometry: rect(x0, y0 + 20, x0 + 100, y0 + 80),
        properties: {
          objekt_uuid: '33333333-3333-4333-8333-333333333302',
          anvandningsform: hNock.anvandningsform,
          kategori: hNock.kategori,
          beteckning: h1Res.beteckning,
          katalog_uuid: hNock.uuid,
          bestammelsekod: hNock.bestammelsekod,
          formulering: h1Res.formulering,
          symbol_typ: 'ingen',
          sekundar_grans: 0,
          parameter_json: null,
        },
      },
      {
        fid: 3,
        geometry: rect(x0, y0 + 20, x0 + 100, y0 + 28),
        properties: {
          objekt_uuid: '33333333-3333-4333-8333-333333333303',
          anvandningsform: prick.anvandningsform,
          kategori: prick.kategori,
          beteckning: prickRes.beteckning,
          katalog_uuid: prick.uuid,
          bestammelsekod: prick.bestammelsekod,
          formulering: prickRes.formulering,
          symbol_typ: 'prickmark',
          sekundar_grans: 0,
          parameter_json: null,
        },
      },
      {
        fid: 4,
        geometry: rect(x0 + 5, y0 + 60, x0 + 20, y0 + 75),
        properties: {
          objekt_uuid: '33333333-3333-4333-8333-333333333304',
          anvandningsform: kors.anvandningsform,
          kategori: kors.kategori,
          beteckning: korsRes.beteckning,
          katalog_uuid: kors.uuid,
          bestammelsekod: kors.bestammelsekod,
          formulering: korsRes.formulering,
          symbol_typ: 'korsmark',
          sekundar_grans: 0,
          parameter_json: null,
        },
      },
    ],
    egenskapslinje: [
      {
        fid: 1,
        geometry: {
          type: 'MultiLineString',
          coordinates: [
            [
              [x0 + 10, y0 + 20],
              [x0 + 90, y0 + 20],
            ],
          ],
        },
        properties: {
          objekt_uuid: '44444444-4444-4444-8444-444444444401',
          anvandningsform: utfart.anvandningsform,
          kategori: utfart.kategori,
          beteckning: utfartRes.beteckning,
          katalog_uuid: utfart.uuid,
          bestammelsekod: utfart.bestammelsekod,
          formulering: utfartRes.formulering,
          symbol_typ: 'utfartsforbud',
          parameter_json: null,
        },
      },
    ],
    egenskapspunkt: [
      {
        fid: 1,
        geometry: { type: 'Point', coordinates: [x0 + 25, y0 + 10] },
        properties: {
          objekt_uuid: '55555555-5555-4555-8555-555555555501',
          anvandningsform: hojdAp.anvandningsform,
          kategori: hojdAp.kategori,
          beteckning: h225Res.beteckning,
          katalog_uuid: hojdAp.uuid,
          bestammelsekod: hojdAp.bestammelsekod,
          formulering: h225Res.formulering,
          symbol_typ: 'hojd_rh2000',
          varde_numeriskt: 22.5,
          parameter_json: null,
        },
      },
      {
        fid: 2,
        geometry: { type: 'Point', coordinates: [x0 + 75, y0 + 10] },
        properties: {
          objekt_uuid: '55555555-5555-4555-8555-555555555502',
          anvandningsform: hojdAp.anvandningsform,
          kategori: hojdAp.kategori,
          beteckning: h221Res.beteckning,
          katalog_uuid: hojdAp.uuid,
          bestammelsekod: hojdAp.bestammelsekod,
          formulering: h221Res.formulering,
          symbol_typ: 'hojd_rh2000',
          varde_numeriskt: 22.1,
          parameter_json: null,
        },
      },
    ],
    administrativ_bestammelse: [],
    planbestammelser: [],
    illustration_yta: [],
    illustration_linje: [],
    illustration_punkt: [],
    byggratt_3d: [],
  };

  const synced = syncPlanbestammelserTable(layers, catalog);
  layers.planbestammelser = synced.map((row, idx) => ({
    fid: idx + 1,
    geometry: null,
    properties: { ...row },
  }));

  return {
    layers,
    meta,
    uuids: {
      b: eB.uuid,
      gata: eGata.uuid,
      e1: eBya.uuid,
      h1: hNock.uuid,
      prick: prick.uuid,
      kors: kors.uuid,
      utfart: utfart.uuid,
      hojdAp: hojdAp.uuid,
    },
  };
}

describe('R4A BFS 2020:8 Planbeskrivning, Pure-TS OOXML .docx & NGP 2.0', () => {
  it('loads BFS 2020:8 taxonomy with all 7 themes, 4 mandatory themes, unique codes, and validation rules', () => {
    const tax = getBfs20208Taxonomy();
    expect(tax.version).toBe('BFS 2020:8');
    expect(tax.attribution).toBe(CATALOG_ATTRIBUTION);

    const themes = tax.listThemes();
    expect(themes.length).toBe(7);
    expect(themes.map((t) => t.id)).toEqual([
      'detaljplanens_syfte',
      'beskrivning_av_detaljplanen',
      'motiv_till_reglering',
      'genomforandefragor',
      'planeringsunderlag',
      'planeringsforutsattningar',
      'konsekvenser',
    ]);
    expect(tax.mandatoryThemeIds()).toEqual([...OBLIGATORY_BFS_THEMES]);
    expect(tax.checkMandatoryThemes(OBLIGATORY_BFS_THEMES)).toEqual([]);
    expect(tax.checkMandatoryThemes(['detaljplanens_syfte'])).toEqual([
      'beskrivning_av_detaljplanen',
      'motiv_till_reglering',
      'genomforandefragor',
    ]);

    const seenCodes = new Set<string>();
    for (const t of themes) {
      expect(seenCodes.has(t.kod)).toBe(false);
      seenCodes.add(t.kod);
      for (const g of t.groups) {
        expect(seenCodes.has(g.kod)).toBe(false);
        seenCodes.add(g.kod);
        for (const sg of g.subgroups) {
          expect(seenCodes.has(sg.kod)).toBe(false);
          seenCodes.add(sg.kod);
        }
      }
    }

    expect(tax.findByCode('BFS2020_8_T3_G1_S2')).toEqual({
      temaId: 'motiv_till_reglering',
      gruppId: 'motiv_till_reglering',
      undergruppId: 'egenskapsbestammelser',
    });
    expect(tax.formatLabels('beskrivning_av_detaljplanen', 'kvartersmark', 'bebyggelse_och_utformning')).toEqual([
      'Beskrivning av detaljplanen',
      'Kvartersmark',
      'Bebyggelse och utformning',
    ]);

    expect(tax.validateClassification('motiv_till_reglering', 'motiv_till_reglering', 'egenskapsbestammelser')).toEqual({
      valid: true,
      error: null,
    });
    expect(tax.validateClassification('', 'syfte', null).valid).toBe(false);
    expect(tax.validateClassification('motiv_till_reglering', null, 'egenskapsbestammelser').valid).toBe(false);
    expect(() => parseBfs20208Taxonomy({ version: 'BFS 2020:8' })).toThrow();
  });

  it('classifies all 7 BFS 2020:8 themes deterministically offline and prefers positive group evidence', () => {
    const rawSections: PlanSection[] = [
      {
        sectionId: 'sec_001',
        orderIndex: 1,
        heading: '1. Detaljplanens syfte',
        headingLevel: 1,
        headingPath: ['1. Detaljplanens syfte'],
        text: 'Detaljplanens syfte är att möjliggöra ny bostadsbebyggelse och allmän gata.',
        blockIndices: [0, 1],
        hasTable: false,
        temaId: null,
        gruppId: null,
        undergruppId: null,
        confidence: 0,
        explanation: '',
        classificationSource: 'unclassified',
        provisionLinks: [],
      },
      {
        sectionId: 'sec_002',
        orderIndex: 2,
        heading: '2. Beskrivning av detaljplanen',
        headingLevel: 1,
        headingPath: ['2. Beskrivning av detaljplanen'],
        text: 'Kvartersmark för bostäder samt genomförandetid om 10 år och allmän plats.',
        blockIndices: [2, 3],
        hasTable: false,
        temaId: null,
        gruppId: null,
        undergruppId: null,
        confidence: 0,
        explanation: '',
        classificationSource: 'unclassified',
        provisionLinks: [],
      },
      {
        sectionId: 'sec_003',
        orderIndex: 3,
        heading: '3. Motiv till detaljplanens reglering',
        headingLevel: 1,
        headingPath: ['3. Motiv till detaljplanens reglering'],
        text: 'Motiv till reglering av egenskapsbestämmelser för nockhöjd och användningsbestämmelser.',
        blockIndices: [4, 5],
        hasTable: false,
        temaId: null,
        gruppId: null,
        undergruppId: null,
        confidence: 0,
        explanation: '',
        classificationSource: 'unclassified',
        provisionLinks: [],
      },
      {
        sectionId: 'sec_004',
        orderIndex: 4,
        heading: '4. Genomförandefrågor',
        headingLevel: 1,
        headingPath: ['4. Genomförandefrågor'],
        text: 'Fastighetsrättsliga frågor, tekniska frågor om VA samt ekonomiska frågor och planavgift.',
        blockIndices: [6, 7],
        hasTable: false,
        temaId: null,
        gruppId: null,
        undergruppId: null,
        confidence: 0,
        explanation: '',
        classificationSource: 'unclassified',
        provisionLinks: [],
      },
      {
        sectionId: 'sec_005',
        orderIndex: 5,
        heading: '5. Planeringsunderlag',
        headingLevel: 1,
        headingPath: ['5. Planeringsunderlag'],
        text: 'Kommunala underlag och utredningar inklusive dagvattenutredning och bullerutredning.',
        blockIndices: [8, 9],
        hasTable: false,
        temaId: null,
        gruppId: null,
        undergruppId: null,
        confidence: 0,
        explanation: '',
        classificationSource: 'unclassified',
        provisionLinks: [],
      },
      {
        sectionId: 'sec_006',
        orderIndex: 6,
        heading: '6. Planeringsförutsättningar',
        headingLevel: 1,
        headingPath: ['6. Planeringsförutsättningar'],
        text: 'Planeringsförutsättningar avseende riksintressen, miljökvalitetsnormer samt geotekniska förhållanden.',
        blockIndices: [10, 11],
        hasTable: false,
        temaId: null,
        gruppId: null,
        undergruppId: null,
        confidence: 0,
        explanation: '',
        classificationSource: 'unclassified',
        provisionLinks: [],
      },
      {
        sectionId: 'sec_007',
        orderIndex: 7,
        heading: '7. Konsekvenser',
        headingLevel: 1,
        headingPath: ['7. Konsekvenser'],
        text: 'Miljökonsekvenser, undersökning om betydande miljöpåverkan och sociala konsekvenser.',
        blockIndices: [12, 13],
        hasTable: false,
        temaId: null,
        gruppId: null,
        undergruppId: null,
        confidence: 0,
        explanation: '',
        classificationSource: 'unclassified',
        provisionLinks: [],
      },
    ];

    const classified = classifySectionsOffline(rawSections, []);
    expect(classified.map((s) => s.temaId)).toEqual([
      'detaljplanens_syfte',
      'beskrivning_av_detaljplanen',
      'motiv_till_reglering',
      'genomforandefragor',
      'planeringsunderlag',
      'planeringsforutsattningar',
      'konsekvenser',
    ]);
    for (const sec of classified) {
      expect(sec.classificationSource).toBe('offline');
      expect(sec.confidence).toBeGreaterThan(0);
      expect(sec.confidence).toBeLessThanOrEqual(1);
    }

    // Positive group evidence regression (kommunala_underlag over regionala_underlag)
    const regSec: PlanSection = {
      ...rawSections[4],
      text: 'Planeringsunderlag och utredningar omfattar kommunalt underlag såsom kommunal översiktsplan, planprogram och grönstrukturplan.',
    };
    const [regOut] = classifySectionsOffline([regSec], []);
    expect(regOut.temaId).toBe('planeringsunderlag');
    expect(regOut.gruppId).toBe('kommunala_underlag');
  });

  it('matches active provisions with subscript normalization, single-letter guard, and RH 2000 height disambiguation', () => {
    expect(normalizeSubscripts('e₁ h₂ f₃₀')).toBe('e1 h2 f30');

    const catalog = BoverketCatalog.load();
    const { layers, uuids } = buildSyntheticPlanLayers(catalog);
    const provisions = extractActivePlanProvisions(layers, catalog);
    expect(provisions.length).toBe(9);

    const textMain =
      'Befintlig bebyggelse består av bostäder och bullerskydd längs gatan. ' +
      'Inom kvartersmark B tillåts bostäder. Allmän plats GATA ansluter i söder. ' +
      'Byggnadsarea begränsas med e1 (e₁) till 950 kvm och nockhöjd h1 (h₁) till 16,5 m. ' +
      'Förgårdsmark beläggs med prickmark och får inte förses med byggnad. ' +
      'Endast komplementbyggnad får uppföras inom korsmark. ' +
      'Utfartsförbud gäller mot gatan.';

    const links = matchProvisionsInText(textMain, 'Motiv till reglering', provisions);
    const matchedUuids = new Set(links.map((l) => l.katalogUuid));
    expect(matchedUuids.has(uuids.b)).toBe(true);
    expect(matchedUuids.has(uuids.gata)).toBe(true);
    expect(matchedUuids.has(uuids.e1)).toBe(true);
    expect(matchedUuids.has(uuids.h1)).toBe(true);
    expect(matchedUuids.has(uuids.prick)).toBe(true);
    expect(matchedUuids.has(uuids.kors)).toBe(true);
    expect(matchedUuids.has(uuids.utfart)).toBe(true);
    expect(links.filter((l) => l.katalogUuid === uuids.e1).length).toBe(1);

    // Ordinary words starting with B must NOT match provision 'B'
    const falseGuard = matchProvisionsInText(
      'Befintlig bebyggelse består av bostäder, bullerskydd och breda barnvänliga gator.',
      'Befintlig situation',
      provisions,
    );
    expect(falseGuard.some((l) => l.beteckning === 'B')).toBe(false);

    // Numeric RH 2000 disambiguation: +22,5 vs +22,1
    const links225 = matchProvisionsInText(
      'Gatumarkens höjdsättning ska vara +22,5 meter i RH 2000 vid entrén.',
      'Höjdsättning',
      provisions,
    );
    const h225 = links225.filter((l) => l.katalogUuid === uuids.hojdAp);
    expect(h225.length).toBe(1);
    expect(h225[0].formulering).toContain('22,5');

    const links221 = matchProvisionsInText(
      'I östra delen sänks gatunivån till +22,1 meter över nollplanet.',
      'Höjdsättning',
      provisions,
    );
    const h221 = links221.filter((l) => l.katalogUuid === uuids.hojdAp);
    expect(h221.length).toBe(1);
    expect(h221[0].formulering).toContain('22,1');
    expect(h225[0].bestammelseUuid).not.toBe(h221[0].bestammelseUuid);
  });

  it('parses untagged .docx, preserves reading order/namespaces/customXml in writeTaggedDocx, and round-trips via readTaggedDocx (no DOMParser)', () => {
    const srcBytes = buildUntaggedDocxBytes('Originaldokument', [
      { type: 'paragraph', text: 'Inledande sammanfattning före första rubriken.' },
      { type: 'heading', level: 1, text: 'Detaljplanens syfte' },
      { type: 'paragraph', text: 'Syftet är att möjliggöra nya bostäder.' },
      { type: 'heading', level: 2, text: 'Tabellöversikt' },
      {
        type: 'table',
        rows: [
          ['Fastighet', 'Användning'],
          ['Eken 1', 'Bostäder (B)'],
        ],
      },
      { type: 'heading', level: 1, text: 'Motiv till reglering' },
      { type: 'paragraph', text: 'Kvartersmark B regleras med e₁ och h₁ samt prickmark.' },
    ]);

    // Inject non-BFS <w:sdt>, extra w14/mc namespaces, and pre-existing customXml/item1.xml
    const unzipped = unzipSync(srcBytes);
    const origDoc = strFromU8(unzipped['word/document.xml'])
      .replace(
        'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
        'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
          'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" ' +
          'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" ' +
          'mc:Ignorable="w14"',
      )
      .replace(
        '<w:body>',
        '<w:body><w:sdt><w:sdtPr><w:id w:val="12345"/><w:tag w:val="toc_control|ver=1"/></w:sdtPr>' +
          '<w:sdtContent><w:p><w:r><w:t>Innehållsförteckning</w:t></w:r></w:p></w:sdtContent></w:sdt>',
      );
    const origRels = strFromU8(unzipped['word/_rels/document.xml.rels']).replace(
      '</Relationships>',
      '<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml" Target="../customXml/item1.xml"/></Relationships>',
    );
    const origCt = strFromU8(unzipped['[Content_Types].xml']).replace(
      '</Types>',
      '<Override PartName="/customXml/itemProps1.xml" ContentType="application/vnd.openxmlformats-officedocument.customXmlProperties+xml"/></Types>',
    );

    const enhancedBytes = zipSync({
      ...unzipped,
      'word/document.xml': strToU8(origDoc),
      'word/_rels/document.xml.rels': strToU8(origRels),
      '[Content_Types].xml': strToU8(origCt),
      'customXml/item1.xml': strToU8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><customProps xmlns="http://example.com/other"><note>Behåll detta</note></customProps>',
      ),
      'customXml/itemProps1.xml': strToU8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><ds:datastoreItem ds:itemID="{11111111-1111-1111-1111-111111111111}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"/>',
      ),
    });

    const parsed = parseUntaggedDocx(enhancedBytes);
    expect(parsed.isTagged).toBe(false);
    expect(parsed.sections.length).toBe(4);
    expect(parsed.sections[0].heading).toBe('');
    expect(parsed.sections[0].text).toContain('Innehållsförteckning');
    expect(parsed.sections[2].hasTable).toBe(true);
    expect(parsed.sections[2].headingPath).toEqual(['Detaljplanens syfte', 'Tabellöversikt']);

    const catalog = BoverketCatalog.load();
    const { layers, meta } = buildSyntheticPlanLayers(catalog);
    const provisions = extractActivePlanProvisions(layers, catalog);
    const classified = [...classifySectionsOffline(parsed.sections, provisions)];

    // Test <w:tag> escaping with special delimiter chars
    classified[0] = {
      ...classified[0],
      provisionLinks: [
        ...classified[0].provisionLinks,
        {
          beteckning: 'A|B=1,2%3',
          katalogUuid: '00000000-0000-0000-0000-000000000001',
          bestammelsekod: 'TEST_ESC',
          objektUuid: null,
          bestammelseUuid: null,
          formulering: 'Escaping-test',
          matchReason: 'manual_test',
        },
      ],
    };

    const taggedBytes = writeTaggedDocx(enhancedBytes, classified, meta, {
      reorganizeToStandard: false,
    });
    const outZip = unzipSync(taggedBytes);

    // Pre-existing item1.xml preserved; NGP written to item2.xml
    expect(strFromU8(outZip['customXml/item1.xml'])).toContain('Behåll detta');
    expect(outZip['customXml/item2.xml']).toBeDefined();
    expect(outZip['customXml/itemProps2.xml']).toBeDefined();
    expect(outZip['customXml/_rels/item2.xml.rels']).toBeDefined();

    const item2Str = strFromU8(outZip['customXml/item2.xml']);
    expect(item2Str).toContain(NGP_PB_XML_NS);
    expect(item2Str).toContain(CATALOG_ATTRIBUTION);
    expect(item2Str).toContain('reorganize_to_standard="false"');

    const outDocStr = strFromU8(outZip['word/document.xml']);
    expect(outDocStr).toContain('xmlns:w14=');
    expect(outDocStr).toContain('mc:Ignorable="w14"');
    expect(outDocStr).toContain('toc_control|ver=1');
    expect(outDocStr).toContain('bfs2020_8|');
    expect(outDocStr).toContain('%7C');
    expect(outDocStr).toContain('%3D');
    expect(outDocStr).toContain('%2C');
    expect(outDocStr).toContain('%25');

    // Round-trip readTaggedDocx + simulated Word edit inside <w:sdtContent>
    const rt = readTaggedDocx(taggedBytes);
    expect(rt.isTagged).toBe(true);
    expect(rt.metadata.kalla).toBe(CATALOG_ATTRIBUTION);
    expect(rt.sections.length).toBe(classified.length);
    expect(rt.sections[0].provisionLinks.some((l) => l.beteckning === 'A|B=1,2%3')).toBe(true);

    const editedDocStr = outDocStr.replace(
      'Syftet är att möjliggöra nya bostäder.',
      'Syftet är att möjliggöra nya bostäder och parkstråk.',
    );
    const editedBytes = zipSync({ ...outZip, 'word/document.xml': strToU8(editedDocStr) });
    const rtEdited = readTaggedDocx(editedBytes);
    expect(rtEdited.sections.some((s) => s.text.includes('parkstråk'))).toBe(true);

    // Re-tagging reuses item2.xml without creating item3.xml
    const retaggedBytes = writeTaggedDocx(editedBytes, rtEdited.sections, meta);
    const retaggedZip = unzipSync(retaggedBytes);
    expect(retaggedZip['customXml/item2.xml']).toBeDefined();
    expect(retaggedZip['customXml/item3.xml']).toBeUndefined();

    // Error handling checks
    expect(() => parseUntaggedDocx(new Uint8Array())).toThrow();
    expect(() =>
      parseUntaggedDocx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0])),
    ).toThrow();
    expect(() => parseUntaggedDocx(strToU8('not a zip'))).toThrow();
    expect(() =>
      parseUntaggedDocx(zipSync({ '[Content_Types].xml': strToU8('<Types/>') })),
    ).toThrow();
    expect(() =>
      parseUntaggedDocx(zipSync({ 'word/document.xml': strToU8('<w:document><broken') })),
    ).toThrow();
  });

  it('supports reorganizeToStandard=true ordering and unclassified bucket', () => {
    const srcBytes = buildUntaggedDocxBytes('Ostrukturerat utkast', [
      { type: 'heading', level: 1, text: 'Konsekvenser av planen' },
      { type: 'paragraph', text: 'Sociala och miljömässiga konsekvenser.' },
      { type: 'heading', level: 1, text: 'Övrig arbetstext' },
      { type: 'paragraph', text: 'Anteckning som inte klassificerats.' },
      { type: 'heading', level: 1, text: 'Planens syfte' },
      { type: 'paragraph', text: 'Planen syftar till nya bostäder.' },
    ]);
    const parsed = parseUntaggedDocx(srcBytes);
    const reorgSections: PlanSection[] = [
      {
        ...parsed.sections[0],
        temaId: 'konsekvenser',
        gruppId: 'sociala_konsekvenser',
        confidence: 0.85,
        classificationSource: 'manual',
      },
      {
        ...parsed.sections[1],
        temaId: null,
        gruppId: null,
        classificationSource: 'unclassified',
      },
      {
        ...parsed.sections[2],
        temaId: 'detaljplanens_syfte',
        gruppId: 'syfte',
        confidence: 0.95,
        classificationSource: 'manual',
      },
    ];
    const reorgBytes = writeTaggedDocx(srcBytes, reorgSections, null, {
      reorganizeToStandard: true,
    });
    const rt = readTaggedDocx(reorgBytes);
    expect(rt.isTagged).toBe(true);
    expect(rt.sections.map((s) => s.temaId)).toEqual([
      'detaljplanens_syfte',
      'konsekvenser',
      null,
    ]);
    expect(rt.sections[2].text).toContain('Anteckning som inte klassificerats.');
  });

  it('generates draft sections with key figures, builds valid draft .docx, exports NGP 2.0 JSON, and validates NGP_READY on demo_kvarter.gpkg', async () => {
    const demoDoc = await loadGpkg(readDemoBytes());
    const layers = gpkgLayersToEngineLayers(demoDoc.layers);
    const meta = extractPlanMetadata(layers.planomrade);
    const catalog = BoverketCatalog.load();

    const sampleKeyFigures: PlanKeyFiguresSummary = {
      planAreaM2: 12500,
      planAreaHa: 1.25,
      kvartersmarkM2: 8500,
      allmanPlatsM2: 4000,
      vattenomradeM2: 0,
      usageBreakdown: [
        { beteckning: 'B', anvandningsform: 'Kvartersmark', areaM2: 8500, sharePct: 68 },
        { beteckning: 'GATA', anvandningsform: 'Allmän plats', areaM2: 4000, sharePct: 32 },
      ],
      allowedByaM2: 3200,
      estimatedBtaM2: 12800,
      estimatedDwellingCount: 182,
      exploateringstalBta: 1.02,
      exploateringstalBya: 0.26,
      greenSharePct: 35,
      prickmarkM2: 1200,
      korsmarkM2: 300,
    };

    const draftSections = generatePlanbeskrivningDraftSections(
      layers,
      meta,
      catalog,
      sampleKeyFigures,
    );
    expect(draftSections.length).toBeGreaterThanOrEqual(4);
    expect(draftSections.some((s) => s.hasTable)).toBe(true);

    // Round-trip through draft .docx builder -> readTaggedDocx
    const draftDocxBytes = buildPlanbeskrivningDraftDocxBytes(draftSections, meta);
    const rtDraft = readTaggedDocx(draftDocxBytes);
    expect(rtDraft.isTagged).toBe(true);
    expect(rtDraft.sections.length).toBe(draftSections.length);

    // Export NGP Planbeskrivning 2.0 JSON
    const ngpV2 = exportPlanbeskrivningNgpV2(rtDraft.sections, meta, {
      catalog,
      docMeta: rtDraft.metadata,
    });
    expect(ngpV2.schemaVersion).toBe(NGP_PLANBESKRIVNING_SCHEMA_VERSION);
    expect(ngpV2.mediaType).toBe(NGP_PLANBESKRIVNING_MEDIA_TYPE);
    expect(ngpV2.regelverk).toBe('BFS 2020:8');
    expect(ngpV2.kalla).toBe(CATALOG_ATTRIBUTION);
    const summary = ngpV2.sammanfattning as Record<string, unknown>;
    expect(summary.saknade_obligatoriska_teman).toEqual([]);
    expect(Number(summary.kopplade_bestammelser_antal)).toBeGreaterThan(0);

    // Validate NGP readiness (happy path)
    const readiness = validateNgpReadiness(layers, meta, rtDraft.sections, catalog, {
      docMeta: rtDraft.metadata,
    });
    expect(readiness.status).toBe('NGP_READY');
    expect(readiness.plankartaValid).toBe(true);
    expect(readiness.plankartaErrorCount).toBe(0);
    expect(readiness.missingMandatoryThemes).toEqual([]);
    expect(readiness.unmotivatedProvisions).toEqual([]);
    expect(readiness.unmatchedPlanbeskrivningRefs).toEqual([]);
    expect(readiness.metadataMismatches).toEqual([]);
    expect(readiness.coverageRatio).toBe(1);
    expect(readiness.attribution).toBe(CATALOG_ATTRIBUTION);

    const md = formatCrossValidationMarkdown(readiness);
    expect(md).toContain('# NGP Korsvalideringsrapport');
    expect(md).toContain('NGP_READY');
    expect(md).toContain(CATALOG_ATTRIBUTION);
  });

  it('catches cross-validation errors and warnings: gap, missing theme, unmotivated provision, unknown ref, and metadata mismatch', () => {
    const catalog = BoverketCatalog.load();

    // 1. Invalid plankarta (gap in anvandningsomrade)
    const { layers: badLayers, meta: badMeta } = buildSyntheticPlanLayers(catalog, {
      withGapError: true,
    });
    const draftBad = generatePlanbeskrivningDraftSections(badLayers, badMeta, catalog);
    const repBadPlan = validateNgpReadiness(badLayers, badMeta, draftBad, catalog);
    expect(repBadPlan.status).toBe('INCOMPLETE');
    expect(repBadPlan.plankartaValid).toBe(false);
    expect(repBadPlan.issues.some((i) => i.code === 'PLANKARTA_VALIDATION_ERROR')).toBe(true);

    // 2. Empty sections -> PLANBESKRIVNING_MISSING
    const { layers, meta } = buildSyntheticPlanLayers(catalog);
    const repEmpty = validateNgpReadiness(layers, meta, [], catalog);
    expect(repEmpty.status).toBe('INCOMPLETE');
    expect(repEmpty.issues.some((i) => i.code === 'PLANBESKRIVNING_MISSING')).toBe(true);

    // 3. Missing mandatory theme -> MISSING_MANDATORY_THEME
    const noGenomforande = generatePlanbeskrivningDraftSections(layers, meta, catalog).filter(
      (s) => s.temaId !== 'genomforandefragor',
    );
    const repMissingTheme = validateNgpReadiness(layers, meta, noGenomforande, catalog);
    expect(repMissingTheme.status).toBe('INCOMPLETE');
    expect(repMissingTheme.missingMandatoryThemes).toContain('genomforandefragor');
    expect(repMissingTheme.issues.some((i) => i.code === 'MISSING_MANDATORY_THEME')).toBe(true);

    // 4. Unmotivated provision (+22,1 and h1 omitted)
    const unmotSections: PlanSection[] = [
      {
        sectionId: 's1',
        orderIndex: 1,
        heading: 'Detaljplanens syfte',
        headingLevel: 1,
        headingPath: ['Detaljplanens syfte'],
        text: 'Syftet är nya bostäder.',
        blockIndices: [],
        hasTable: false,
        temaId: 'detaljplanens_syfte',
        gruppId: 'syfte',
        undergruppId: null,
        confidence: 1,
        explanation: '',
        classificationSource: 'offline',
        provisionLinks: [],
      },
      {
        sectionId: 's2',
        orderIndex: 2,
        heading: 'Beskrivning av detaljplanen',
        headingLevel: 1,
        headingPath: ['Beskrivning av detaljplanen'],
        text: 'Ärende med diarienummer 2024-11111. Genomförandetiden är 5 år. Allmän plats har enskilt huvudmannaskap.',
        blockIndices: [],
        hasTable: false,
        temaId: 'beskrivning_av_detaljplanen',
        gruppId: 'hela_detaljplan',
        undergruppId: null,
        confidence: 1,
        explanation: '',
        classificationSource: 'offline',
        provisionLinks: [],
      },
      {
        sectionId: 's3',
        orderIndex: 3,
        heading: 'Motiv till detaljplanens reglering',
        headingLevel: 1,
        headingPath: ['Motiv till detaljplanens reglering'],
        text: 'Kvartersmark B regleras med e₁ (950 kvm). Allmän plats GATA höjdsätts till +22,5 m i RH 2000.',
        blockIndices: [],
        hasTable: false,
        temaId: 'motiv_till_reglering',
        gruppId: 'motiv_till_reglering',
        undergruppId: 'egenskapsbestammelser',
        confidence: 1,
        explanation: '',
        classificationSource: 'offline',
        provisionLinks: [
          {
            beteckning: 'q₁',
            katalogUuid: '00000000-0000-4000-8000-000000000999',
            bestammelsekod: 'DP_KM_FAKE_Q1',
            objektUuid: null,
            bestammelseUuid: null,
            formulering: 'Påhittad bestämmelse',
            matchReason: 'manual',
          } satisfies ProvisionLink,
        ],
      },
      {
        sectionId: 's4',
        orderIndex: 4,
        heading: 'Genomförandefrågor',
        headingLevel: 1,
        headingPath: ['Genomförandefrågor'],
        text: 'Genomförande av planen.',
        blockIndices: [],
        hasTable: false,
        temaId: 'genomforandefragor',
        gruppId: 'organisatoriska_fragor',
        undergruppId: null,
        confidence: 1,
        explanation: '',
        classificationSource: 'offline',
        provisionLinks: [],
      },
    ];

    const repCross = validateNgpReadiness(layers, meta, unmotSections, catalog);
    expect(repCross.issues.some((i) => i.code === 'CROSS_MISSING_MOTIVATION')).toBe(true);
    expect(repCross.unmotivatedProvisions.some((p) => p.beteckning === 'h₁')).toBe(true);
    expect(repCross.unmotivatedProvisions.some((p) => p.vardeNumeriskt === 22.1)).toBe(true);
    expect(repCross.coverageRatio).toBeLessThan(1);

    expect(repCross.issues.some((i) => i.code === 'CROSS_UNKNOWN_PROVISION_REF')).toBe(true);
    expect(repCross.unmatchedPlanbeskrivningRefs.some((r) => r.beteckning === 'q₁')).toBe(true);

    expect(repCross.issues.some((i) => i.code === 'CROSS_METADATA_MISMATCH')).toBe(true);
    expect(repCross.metadataMismatches.length).toBeGreaterThanOrEqual(3);

    const mdCross = formatCrossValidationMarkdown(repCross);
    expect(mdCross).toContain('CROSS_UNKNOWN_PROVISION_REF');
    expect(mdCross).toContain('CROSS_METADATA_MISMATCH');
  });

  it('handles optional AI classification, per-section fallback, network fallback, and strict apiKey scrubbing', async () => {
    const catalog = BoverketCatalog.load();
    const { layers, uuids } = buildSyntheticPlanLayers(catalog);
    const activeProvs = extractActivePlanProvisions(layers, catalog);

    const sections: PlanSection[] = [
      {
        sectionId: 'sec_001',
        orderIndex: 1,
        heading: 'Planens ändamål',
        headingLevel: 1,
        headingPath: ['Planens ändamål'],
        text: 'Syftet är att möjliggöra bostäder.',
        blockIndices: [0, 1],
        hasTable: false,
        temaId: null,
        gruppId: null,
        undergruppId: null,
        confidence: 0,
        explanation: '',
        classificationSource: 'unclassified',
        provisionLinks: [],
      },
      {
        sectionId: 'sec_002',
        orderIndex: 2,
        heading: 'Reglering av höjd och byggnadsarea',
        headingLevel: 1,
        headingPath: ['Reglering av höjd och byggnadsarea'],
        text: 'Kvartersmark B får bebyggas med e₁ och nockhöjd h₁.',
        blockIndices: [2, 3],
        hasTable: false,
        temaId: null,
        gruppId: null,
        undergruppId: null,
        confidence: 0,
        explanation: '',
        classificationSource: 'unclassified',
        provisionLinks: [],
      },
      {
        sectionId: 'sec_003',
        orderIndex: 3,
        heading: 'Genomförandefrågor och ekonomi',
        headingLevel: 1,
        headingPath: ['Genomförandefrågor och ekonomi'],
        text: 'Planavgift tas ut enligt kommunal taxa vid bygglov.',
        blockIndices: [4, 5],
        hasTable: false,
        temaId: null,
        gruppId: null,
        undergruppId: null,
        confidence: 0,
        explanation: '',
        classificationSource: 'unclassified',
        provisionLinks: [],
      },
    ];

    const payloadJson = buildClassificationPromptPayload(sections, activeProvs);
    expect(payloadJson).toContain('detaljplanens_syfte');

    const secretKey = 'sk-secret-test-key-99999';
    let capturedAuth = '';
    const mockFetch: typeof fetch = async (_input, init) => {
      const hdrs = init?.headers as Record<string, string> | undefined;
      capturedAuth = hdrs?.Authorization ?? '';
      const aiPayload = {
        sections: [
          {
            section_id: 'sec_001',
            tema_id: 'detaljplanens_syfte',
            grupp_id: 'syfte',
            undergrupp_id: null,
            confidence: 0.94,
            explanation: `Avsnittet beskriver syftet (debug ${secretKey}).`,
            beteckningar: [],
          },
          {
            section_id: 'sec_002',
            tema_id: 'motiv_till_reglering',
            grupp_id: 'motiv_till_reglering',
            undergrupp_id: 'egenskapsbestammelser',
            confidence: 1.5,
            explanation: 'Motiverar e₁ och h₁.',
            beteckningar: ['e₁', 'h₁'],
          },
          {
            section_id: 'sec_003',
            tema_id: 'ogiltigt_tema_fran_ai',
            grupp_id: 'okand_grupp',
            confidence: 0.8,
            explanation: 'Ogiltig',
          },
        ],
      };
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '```json\n' + JSON.stringify(aiPayload) + '\n```' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const cfg: AIClassifierConfig = {
      enabled: true,
      endpoint: 'https://example.invalid/v1/chat/completions',
      model: 'gpt-4o-mini',
      apiKey: secretKey,
      timeoutMs: 5000,
    };

    const res = await classifySectionsWithOptionalAi(sections, activeProvs, cfg, {
      fetchFn: mockFetch,
    });
    expect(capturedAuth).toBe(`Bearer ${secretKey}`);
    expect(res[0].temaId).toBe('detaljplanens_syfte');
    expect(res[0].classificationSource).toBe('ai_llm');
    expect(res[0].explanation).not.toContain(secretKey);
    expect(res[0].explanation).toContain('***');

    expect(res[1].temaId).toBe('motiv_till_reglering');
    expect(res[1].confidence).toBe(1);
    expect(res[1].provisionLinks.some((l) => l.katalogUuid === uuids.e1)).toBe(true);
    expect(res[1].provisionLinks.some((l) => l.katalogUuid === uuids.h1)).toBe(true);

    // Invalid AI item triggers per-section deterministic offline fallback
    expect(res[2].temaId).toBe('genomforandefragor');
    expect(res[2].classificationSource).toBe('offline');

    // Network failure / HTTP 503 / disabled config all fall back cleanly without throwing
    const failingFetch: typeof fetch = async () => {
      throw new Error(`Connection failed using ${secretKey}`);
    };
    const resNetErr = await classifySectionsWithOptionalAi(sections, activeProvs, cfg, {
      fetchFn: failingFetch,
    });
    expect(resNetErr.every((s) => s.classificationSource === 'offline')).toBe(true);
    expect(JSON.stringify(resNetErr)).not.toContain(secretKey);

    const httpErrFetch: typeof fetch = async () =>
      new Response('Service Unavailable', { status: 503 });
    const resHttpErr = await classifySectionsWithOptionalAi(sections, activeProvs, cfg, {
      fetchFn: httpErrFetch,
    });
    expect(resHttpErr.every((s) => s.classificationSource === 'offline')).toBe(true);

    const mergedDirect = mergeAiClassificationResults(
      sections,
      [{ sectionId: 'sec_001', temaId: 'detaljplanens_syfte', gruppId: 'syfte', explanation: `leak ${secretKey}` }],
      activeProvs,
      secretKey,
    );
    expect(mergedDirect[0].explanation).not.toContain(secretKey);
    expect(scrubApiKeyFromMessage(`Bearer ${secretKey} failed`, secretKey)).toBe('Bearer *** failed');
  });
});
