import { describe, expect, it } from 'vitest';
import { BoverketCatalog, CATALOG_ATTRIBUTION } from '../../src/engine/catalog';
import { build3dEnvelope } from '../../src/engine/envelope3d';
import { computeSectionProfile } from '../../src/engine/section';
import { computeSunHoursGrid } from '../../src/engine/sunHours';
import type { EngineFeature, PlanLayersMap, PlanMetadata, PlanProject } from '../../src/engine/types';
import { buildSamradsvyHtml } from '../../src/io/samradsvyExport';

function makeEmptyLayers(): PlanLayersMap {
  return {
    planomrade: [],
    anvandningsomrade: [],
    egenskapsomrade: [],
    egenskapslinje: [],
    egenskapspunkt: [],
    administrativ_bestammelse: [],
    planbestammelser: [],
    illustration_yta: [],
    illustration_linje: [],
    illustration_punkt: [],
    byggratt_3d: [],
  };
}

function rectPoly(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  props: Record<string, string | number | boolean | null>,
): EngineFeature {
  return {
    fid: null,
    geometry: {
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [minX, minY],
            [maxX, minY],
            [maxX, maxY],
            [minX, maxY],
            [minX, minY],
          ],
        ],
      ],
    },
    properties: props,
  };
}

describe('R4B.1 Samrådsvy standalone offline HTML export (samradsvyExport.ts)', () => {
  const catalog = BoverketCatalog.load();

  function buildSampleProject(): PlanProject {
    const layers = makeEmptyLayers();
    const bEntry = catalog.getByCode('DP_KM_B2')!;
    const gataEntry = catalog.getByCode('DP_AP_Gata')!;

    const meta: PlanMetadata = {
      plan_uuid: 'plan-samrad-1',
      kommunkod: '0180',
      kommunnamn: 'Testkommun',
      plannamn: 'Kvarteret Solgläntan',
      diarienummer: '2026-420',
      aktbeteckning: null,
      lagrum: 'PBL (2010:900)',
      status: 'Samråd',
      skede: 'Samråd',
      datum_paborjad: '2026-01-15',
      datum_beslut: null,
      datum_laga_kraft: null,
      genomforandetid_ar: 10,
      huvudmannaskap: 'Kommunalt',
      crs_plan: 'EPSG:3011',
      crs_hojd: 'RH 2000',
      grundkarta_datum: null,
      upprattad_av: 'Stadsbyggnadskontoret',
      katalog_release: '7',
      stadsdel: null,
      planchef: null,
      planhandlaggare: null,
      kartingenjor: null,
    };

    layers.planomrade = [
      rectPoly(142370, 6582370, 142430, 6582430, { ...meta }),
    ];
    layers.anvandningsomrade = [
      rectPoly(142370, 6582370, 142415, 6582430, {
        objekt_uuid: 'anv-b',
        anvandningsform: bEntry.anvandningsform,
        primar_beteckning: bEntry.beteckning,
        kombinerad_beteckning: bEntry.beteckning,
        katalog_uuid: bEntry.uuid,
        bestammelsekod: bEntry.bestammelsekod,
        formulering: bEntry.bestammelseformulering,
        farg_namn: 'Gul',
      }),
      rectPoly(142415, 6582370, 142430, 6582430, {
        objekt_uuid: 'anv-gata',
        anvandningsform: gataEntry.anvandningsform,
        primar_beteckning: gataEntry.beteckning,
        kombinerad_beteckning: gataEntry.beteckning,
        katalog_uuid: gataEntry.uuid,
        bestammelsekod: gataEntry.bestammelsekod,
        formulering: gataEntry.bestammelseformulering,
        farg_namn: 'Ljusgrå',
      }),
    ];
    layers.egenskapsomrade = [
      rectPoly(142375, 6582375, 142405, 6582405, {
        objekt_uuid: 'eg-h1',
        anvandningsform: 'Kvartersmark',
        kategori: 'Höjd',
        beteckning: 'h₁',
        katalog_uuid: 'cat-h1',
        bestammelsekod: 'DP_KM_Eg_Hojd',
        formulering: 'Högsta nockhöjd är 16 meter',
      }),
    ];
    layers.planbestammelser = [
      {
        fid: null,
        geometry: null,
        properties: {
          bestammelse_uuid: 'bu-1',
          katalog_uuid: bEntry.uuid,
          bestammelsekod: bEntry.bestammelsekod,
          beteckning: bEntry.beteckning,
          formulering: bEntry.bestammelseformulering,
          kategori: 'Användning',
        },
      },
      {
        fid: null,
        geometry: null,
        properties: {
          bestammelse_uuid: 'bu-2',
          katalog_uuid: 'cat-h1',
          bestammelsekod: 'DP_KM_Eg_Hojd',
          beteckning: 'h₁',
          formulering: 'Högsta nockhöjd är 16 meter',
          kategori: 'Höjd',
        },
      },
    ];

    return { crs: 'EPSG:3011', metadata: meta, layers };
  }

  it('generates zero-external-link offline HTML with Nordisk Arkitektstudio tokens, Boverket attribution, and all 4 consultation modules', () => {
    const project = buildSampleProject();
    const envelope = build3dEnvelope(project.layers);
    const sectionA = computeSectionProfile(
      project,
      {
        id: 'sec-a',
        label: "Sektion A–A'",
        a: [142365, 6582400],
        b: [142435, 6582400],
        mode: 'combined',
      },
      {},
    );
    const sunGrid = computeSunHoursGrid(project.layers, envelope, 59.3293, 18.0686, {
      dateIso: '2027-06-21',
    });

    const html = buildSamradsvyHtml({
      project,
      profileId: 'stockholm_stil',
      envelope,
      sectionProfiles: [sectionA],
      sunHoursGrid: sunGrid,
      planbeskrivningSections: [
        {
          sectionId: 'pb-1',
          orderIndex: 1,
          heading: 'Motiv till höjdbestämmelse h₁',
          text: 'Högsta nockhöjd 16 meter säkerställer goda solförhållanden på gården.',
          temaId: 'motiv_till_reglering',
          provisionLinks: [
            {
              beteckning: 'h₁',
              katalogUuid: 'cat-h1',
              bestammelsekod: 'DP_KM_Eg_Hojd',
              objektUuid: 'eg-h1',
              bestammelseUuid: 'bu-2',
              formulering: 'Högsta nockhöjd är 16 meter',
              matchReason: 'exakt beteckning',
            },
          ],
        },
      ],
    });

    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<html lang="sv">');

    // Offline check: zero external network requests / CDNs + privacy & console hygiene
    expect(html).not.toMatch(/<link[^>]+href=["']https?:/i);
    expect(html).not.toMatch(/<script[^>]+src=["']https?:/i);
    expect(html).not.toMatch(/<img[^>]+src=["']https?:/i);
    expect(html).not.toMatch(/@import\s+url\(/i);
    expect(html).not.toMatch(/https:\/\//i);
    expect(html).not.toContain('console.log');
    expect(html).not.toMatch(/solberga|älvsjö|alvsjo/i);

    // Nordisk Arkitektstudio — Alternativ 2 styling invariants
    expect(html).not.toContain('border-radius: 0px');
    expect(html).not.toContain('#2b1a12');
    expect(html).not.toContain('#fff8ee');
    expect(html).not.toContain('#f9e9d2');
    expect(html).toContain('--radius-card: 12px;');
    expect(html).toContain('--radius-control: 8px;');
    expect(html).toContain('--radius-pill: 9999px;');
    expect(html).toContain('#F8F9FA');
    expect(html).toContain('#EEF0F2');
    expect(html).toContain('#181A1C');
    expect(html).toContain('#525C65');
    expect(html).toContain('#1F2933');
    expect(html).toContain('#DCE6DF');
    expect(html).toContain('#2E6B55');
    expect(html).toContain('#6B8E78');
    expect(html).toContain('rgba(20, 24, 26, 0.09)');
    expect(html).toContain('0 6px 24px rgba(18, 24, 30, 0.06)');

    // Attribution & consultation disclaimer
    expect(html).toContain(CATALOG_ATTRIBUTION);
    expect(html).toContain('SAMRÅDSUNDERLAG');

    // All 4 interactive modules & canonical element IDs present
    expect(html).toContain('Vad gäller här?');
    for (const id of [
      'tab-btn-karta',
      'tab-btn-sektioner',
      'tab-btn-sol',
      'tab-btn-nyckeltal',
      'panel-karta',
      'panel-sektioner',
      'panel-sol',
      'panel-nyckeltal',
      'compare-slider',
      'compare-pct',
      'btn-cmp-0',
      'btn-cmp-50',
      'btn-cmp-100',
      'btn-3d-iso',
      'btn-zoom-in',
      'btn-zoom-out',
      'btn-zoom-reset',
      'map-stage',
      'samrad-map-svg',
      'compare-divider',
      'illu-badge',
      'inspect-panel',
      'section-controls',
      'section-svg-host',
      'sun-date-select',
      'sun-hour-slider',
      'sun-time-readout',
      'sun-info-line',
      'sun-shadow-svg',
      'sun-hours-svg',
      'sun-hours-readout',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('Boverket');

    // Embedded JSON payload parses cleanly and keeps sectionProfiles & motives distinct
    const match = /<script id="samradsvy-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
    expect(match).not.toBeNull();
    const embedded = JSON.parse(match![1]) as {
      sections: Array<{ label: string; legalSpans: unknown[] }>;
      motives: Array<{ heading: string }>;
      sunHours: { openAreaM2: number; shareGe5hPct: number };
      sunSnapshots: Array<{ slots: unknown[] }>;
      illuData: {
        colors: Record<string, unknown>;
        ytor: Array<{ typ: string; fargHex?: string }>;
      };
    };
    expect(embedded.sections).toHaveLength(1);
    expect(embedded.sections[0].label).toBe("Sektion A–A'");
    expect(embedded.sections[0].legalSpans.length).toBeGreaterThan(0);
    expect(embedded.motives).toHaveLength(1);
    expect(embedded.motives[0].heading).toContain('h₁');
    expect(embedded.sunHours.openAreaM2).toBeGreaterThan(0);
    expect(embedded.sunSnapshots.length).toBeGreaterThanOrEqual(3);

    // Regression: SVG user-space clipPath for Plankarta <-> Illustrationsplan slider & viewport sync
    expect(html).toContain('<clipPath id="cmp-clip" clipPathUnits="userSpaceOnUse">');
    expect(html).toContain('<rect id="cmp-clip-rect"');
    expect(html).toContain('url(#cmp-clip)');
    expect(html).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(html).not.toContain('inset(0');
    expect(html).toContain("window.addEventListener('resize', syncCompareClip)");

    // Regression: illustration_yta color mappings cover all generated typ keys
    for (const key of [
      'park_yta',
      'gata_yta',
      'trottoar_yta',
      'torg_yta',
      'vatten_illustration',
      'gard',
      'komplementbyggnad',
      'byggnad_illustration',
      'tak_parapet',
      'takfall_sol',
      'takfall_skugga',
    ]) {
      expect(Array.isArray(embedded.illuData.colors[key])).toBe(true);
    }
    expect(embedded.illuData.ytor.some((y) => y.typ === 'gata_yta' || y.typ === 'trottoar_yta')).toBe(true);
    expect(html).toContain('Array.isArray(rawPair)');
  });

  it('maps park_yta, torg_yta, gata_yta, trottoar_yta and vatten_illustration in generated illuData', () => {
    const project = buildSampleProject();
    const parkEntry = catalog.getByCode('DP_AP_Park')!;
    const torgEntry = catalog.search({ query: 'Torg' }).find((e) => e.beteckning === 'TORG');
    const waterEntry = catalog.search({ query: 'Vatten' }).find((e) => e.beteckning === 'W');

    project.layers.planomrade = [
      rectPoly(142370, 6582370, 142460, 6582430, { ...project.metadata! }),
    ];
    project.layers.anvandningsomrade.push(
      rectPoly(142430, 6582370, 142445, 6582400, {
        objekt_uuid: 'anv-park',
        anvandningsform: parkEntry.anvandningsform,
        primar_beteckning: parkEntry.beteckning,
        kombinerad_beteckning: parkEntry.beteckning,
        katalog_uuid: parkEntry.uuid,
        bestammelsekod: parkEntry.bestammelsekod,
        formulering: parkEntry.bestammelseformulering,
      }),
      rectPoly(142430, 6582400, 142445, 6582430, {
        objekt_uuid: 'anv-torg',
        anvandningsform: torgEntry?.anvandningsform ?? 'Allmän plats',
        primar_beteckning: 'TORG',
        kombinerad_beteckning: 'TORG',
        katalog_uuid: torgEntry?.uuid ?? '',
        bestammelsekod: torgEntry?.bestammelsekod ?? '',
        formulering: torgEntry?.bestammelseformulering ?? 'Torg',
      }),
      rectPoly(142445, 6582370, 142460, 6582430, {
        objekt_uuid: 'anv-w',
        anvandningsform: 'Vattenområde',
        primar_beteckning: waterEntry?.beteckning ?? 'W',
        kombinerad_beteckning: waterEntry?.beteckning ?? 'W',
        katalog_uuid: waterEntry?.uuid ?? '',
        bestammelsekod: waterEntry?.bestammelsekod ?? '',
        formulering: waterEntry?.bestammelseformulering ?? 'Vattenområde',
      }),
    );

    const html = buildSamradsvyHtml({ project });
    const match = /<script id="samradsvy-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
    expect(match).not.toBeNull();
    const embedded = JSON.parse(match![1]) as {
      illuData: {
        colors: Record<string, unknown>;
        ytor: Array<{ typ: string }>;
      };
    };
    const emittedTypes = new Set(embedded.illuData.ytor.map((y) => y.typ));
    expect(emittedTypes.has('park_yta')).toBe(true);
    expect(emittedTypes.has('torg_yta')).toBe(true);
    expect(emittedTypes.has('gata_yta')).toBe(true);
    expect(emittedTypes.has('trottoar_yta')).toBe(true);
    expect(emittedTypes.has('vatten_illustration')).toBe(true);
    for (const t of emittedTypes) {
      expect(Array.isArray(embedded.illuData.colors[t])).toBe(true);
    }
  });

  it('escapes HTML and embedded JSON safely against </script> injection', () => {
    const project = buildSampleProject();
    project.metadata!.plannamn = 'Plan </script><script>alert(1)</script>';
    const html = buildSamradsvyHtml({ project });

    expect(html).not.toContain('</script><script>alert(1)');
    expect(html).toContain('&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});
