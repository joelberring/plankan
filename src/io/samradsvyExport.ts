/**
 * Standalone, zero-dependency offline Consultation View ("Samrådsvy") HTML exporter.
 *
 * Produces a single self-contained `samradsvy.html` file that opens directly via `file://`
 * with 0 external CDN/network requests, styled strictly per the **Nordisk Arkitektstudio — Alternativ 2**
 * design system (`#F8F9FA` paper, `#EEF0F2` backdrop, pearl-glass cards, `#1F2933` slate & `#DCE6DF`/`#2E6B55`
 * sage accents, WCAG AA contrast, 100% Swedish UI).
 *
 * Embeds all 4 consultation capabilities:
 *  1. "Vad gäller här?" click-to-inspect provisions + planbeskrivning motives
 *  2. Plankarta <-> Illustrationsplan comparison slider (+ 3D isometric byggrätt)
 *  3. Elevation cross-sections (`sectionProfiles`)
 *  4. Interactive Sun study & Soltimmeskarta (>= 5 h guideline)
 */

import type { Polygon as PcPolygon } from 'polygon-clipping';
import { CATALOG_ATTRIBUTION } from '../engine/catalog';
import { getProfile, resolveFillColor } from '../engine/colors';
import {
  build3dEnvelope,
  extractPolygons2D,
  polygonArea2D,
  representativePoint2D,
  type Envelope3DResult,
} from '../engine/envelope3d';
import {
  generateIllustrationsplan,
  ILLUSTRATION_STYLES,
  NON_BINDING_BANNER,
  type IllustrationStyleId,
} from '../engine/illustration';
import type { IllustrationStudioDocument } from '../engine/illustrationStudio';
import { computePlanRawBounds } from '../engine/layout';
import type { SectionProfile } from '../engine/section';
import { computeVectorShadows, extractGkBuildingFeatures } from '../engine/shadows';
import { computePlanCentroid, computeSolarPositionStockholm, SOL_DATE_PRESETS, SOL_DEFAULT_HOURS } from '../engine/sol';
import { computeSunHoursGrid, type SunHoursGridResult } from '../engine/sunHours';
import { formatera } from '../engine/tal';
import type { EngineFeature, EngineGeometry, PlanProject } from '../engine/types';

export interface SamradsvyUsageBreakdown {
  readonly beteckning: string;
  readonly anvandningsform: string;
  readonly areaM2: number;
  readonly sharePct: number;
}

export interface SamradsvyAffectedProperty {
  readonly fastighetsbeteckning: string;
  readonly relation: string;
  readonly minDistanceM: number;
  readonly affectedAreaM2: number;
  readonly shareOfPlanPct: number;
  readonly usageCodes: readonly string[];
}

export interface SamradsvyKeyFigures {
  readonly planAreaM2: number;
  readonly planAreaHa: number;
  readonly kvartersmarkM2: number;
  readonly allmanPlatsM2: number;
  readonly vattenomradeM2: number;
  readonly usageBreakdown: readonly SamradsvyUsageBreakdown[];
  readonly allowedByaM2: number;
  readonly estimatedBtaM2: number;
  readonly estimatedVolumeM3: number;
  readonly estimatedDwellingCount: number;
  readonly floorHeightM: number;
  readonly apartmentSizeM2: number;
  readonly exploateringstalBta: number | null;
  readonly exploateringstalBya: number | null;
  readonly greenSharePct: number;
  readonly prickmarkM2: number;
  readonly korsmarkM2: number;
  readonly affectedProperties?: readonly SamradsvyAffectedProperty[];
  readonly attribution?: string;
}

export interface SamradsvyProvisionLink {
  readonly beteckning: string;
  readonly katalogUuid: string;
  readonly bestammelsekod: string;
  readonly objektUuid: string | null;
  readonly bestammelseUuid: string | null;
  readonly formulering: string;
  readonly matchReason: string;
}

export interface SamradsvyPlanSection {
  readonly sectionId: string;
  readonly orderIndex: number;
  readonly heading: string;
  readonly text: string;
  readonly temaId: string | null;
  readonly provisionLinks: readonly SamradsvyProvisionLink[];
}

export interface SamradsvyExportOptions {
  readonly project: PlanProject;
  readonly profileId?: string;
  readonly keyFigures?: SamradsvyKeyFigures;
  readonly envelope?: Envelope3DResult;
  readonly illustrationStyleId?: IllustrationStyleId | string;
  readonly studioDoc?: IllustrationStudioDocument;
  readonly sectionProfiles?: readonly SectionProfile[];
  readonly sunHoursGrid?: SunHoursGridResult;
  readonly planbeskrivningSections?: readonly SamradsvyPlanSection[];
  readonly existingBuildings?: readonly EngineFeature[];
}

export const SAMRADSVY_PROTOTYPE_NOTICE =
  'SAMRÅDSUNDERLAG / PROTOTYP — KONTROLLERA ALLTID MOT BESLUTAD PLANKARTA';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonEmbed(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}

function r2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const out = Math.round(n * 100) / 100;
  return Object.is(out, -0) ? 0 : out;
}

function roundPoly(poly: PcPolygon): number[][][] {
  return poly.map((ring) => ring.map(([x, y]) => [r2(x), r2(y)]));
}

function extractLines2D(geom: EngineGeometry | null | undefined): number[][][] {
  if (!geom) return [];
  if (geom.type === 'LineString') {
    return [geom.coordinates.map(([x, y]) => [r2(x), r2(y)])];
  }
  if (geom.type === 'MultiLineString') {
    return geom.coordinates.map((line) => line.map(([x, y]) => [r2(x), r2(y)]));
  }
  if (geom.type === 'GeometryCollection') {
    return geom.geometries.flatMap((g) => extractLines2D(g));
  }
  return [];
}

function extractPoint2D(geom: EngineGeometry | null | undefined): readonly [number, number] | null {
  if (!geom) return null;
  if (geom.type === 'Point') return [r2(geom.coordinates[0]), r2(geom.coordinates[1])];
  if (geom.type === 'MultiPoint' && geom.coordinates.length > 0) {
    return [r2(geom.coordinates[0][0]), r2(geom.coordinates[0][1])];
  }
  return null;
}

function computeFallbackKeyFigures(
  project: PlanProject,
  envelope: Envelope3DResult,
): SamradsvyKeyFigures {
  let planAreaM2 = 0;
  for (const pf of project.layers.planomrade) {
    for (const poly of extractPolygons2D(pf.geometry)) {
      planAreaM2 += polygonArea2D(poly);
    }
  }
  let kvartersmarkM2 = 0;
  let allmanPlatsM2 = 0;
  let vattenomradeM2 = 0;
  const byCode = new Map<string, { form: string; area: number }>();

  for (const af of project.layers.anvandningsomrade) {
    const bet = String(af.properties.kombinerad_beteckning ?? af.properties.primar_beteckning ?? '?').trim();
    const form = String(af.properties.anvandningsform ?? 'Kvartersmark').trim();
    let area = 0;
    for (const poly of extractPolygons2D(af.geometry)) area += polygonArea2D(poly);
    if (form === 'Allmän plats') allmanPlatsM2 += area;
    else if (form === 'Vattenområde') vattenomradeM2 += area;
    else kvartersmarkM2 += area;
    const prev = byCode.get(bet);
    if (prev) prev.area += area;
    else byCode.set(bet, { form, area });
  }

  if (planAreaM2 <= 0) planAreaM2 = kvartersmarkM2 + allmanPlatsM2 + vattenomradeM2;
  const usageBreakdown: SamradsvyUsageBreakdown[] = Array.from(byCode.entries()).map(([beteckning, v]) => ({
    beteckning,
    anvandningsform: v.form,
    areaM2: r2(v.area),
    sharePct: planAreaM2 > 0 ? Math.round((v.area / planAreaM2) * 1000) / 10 : 0,
  }));

  const floorHeightM = 3.0;
  const apartmentSizeM2 = 70;
  const estimatedBtaM2 = Math.round(envelope.totalVolumeM3 / floorHeightM);

  return {
    planAreaM2: r2(planAreaM2),
    planAreaHa: Math.round((planAreaM2 / 10000) * 100) / 100,
    kvartersmarkM2: r2(kvartersmarkM2),
    allmanPlatsM2: r2(allmanPlatsM2),
    vattenomradeM2: r2(vattenomradeM2),
    usageBreakdown,
    allowedByaM2: r2(envelope.totalFootprintM2),
    estimatedBtaM2,
    estimatedVolumeM3: r2(envelope.totalVolumeM3),
    estimatedDwellingCount: Math.max(0, Math.round(estimatedBtaM2 / apartmentSizeM2)),
    floorHeightM,
    apartmentSizeM2,
    exploateringstalBta: planAreaM2 > 0 ? Math.round((estimatedBtaM2 / planAreaM2) * 100) / 100 : null,
    exploateringstalBya: planAreaM2 > 0 ? Math.round((envelope.totalFootprintM2 / planAreaM2) * 100) / 100 : null,
    greenSharePct: 0,
    prickmarkM2: 0,
    korsmarkM2: 0,
    attribution: CATALOG_ATTRIBUTION,
  };
}

function strProp(f: EngineFeature, key: string): string {
  const v = f.properties[key];
  return v === null || v === undefined ? '' : String(v).trim();
}

function numProp(f: EngineFeature, key: string): number | null {
  const v = f.properties[key];
  if (v === null || v === undefined || typeof v === 'boolean') return null;
  if (typeof v === 'string' && v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function buildSamradsvyHtml(opts: SamradsvyExportOptions): string {
  const { project } = opts;
  const meta = project.metadata;
  const profileId = opts.profileId || 'boverket_standard';
  const profile = getProfile(profileId);
  const crs = meta?.crs_plan || project.crs || 'EPSG:3011';
  const plannamn = meta?.plannamn || 'Detaljplan';
  const kommun = meta?.kommunnamn || profile.authorityName || 'Kommun';
  const dnr = meta?.diarienummer || '—';
  const skede = meta?.skede || 'Samråd';

  const envelope: Envelope3DResult =
    opts.envelope ??
    (project.layers.byggratt_3d.length > 0
      ? (() => {
          const feats = project.layers.byggratt_3d as Envelope3DResult['features'];
          let fp = 0;
          let vol = 0;
          for (const f of feats) {
            const pt = String(f.properties.part_type ?? 'facade');
            if (pt !== 'facade' && pt !== 'korsmark_accessory') continue;
            const area = Number(f.properties.footprint_area_m2 ?? 0);
            const ext = Number(f.properties.extrusion_m ?? 0);
            if (Number.isFinite(area) && area > 0) {
              fp += area;
              if (Number.isFinite(ext) && ext > 0) vol += area * ext;
            }
          }
          return {
            features: feats,
            featureCount: feats.length,
            totalFootprintM2: r2(fp),
            totalVolumeM3: r2(vol),
          };
        })()
      : build3dEnvelope(project.layers));

  const keyFigures = opts.keyFigures ?? computeFallbackKeyFigures(project, envelope);
  const rawBounds = computePlanRawBounds(project.layers) ?? [142330, 6582345, 142470, 6582455];
  const padM = Math.max(10, Math.max(rawBounds[2] - rawBounds[0], rawBounds[3] - rawBounds[1]) * 0.14);
  const bounds: readonly [number, number, number, number] = [
    r2(rawBounds[0] - padM),
    r2(rawBounds[1] - padM),
    r2(rawBounds[2] + padM),
    r2(rawBounds[3] + padM),
  ];

  // Style & illustration data
  const styleKey = (opts.illustrationStyleId ?? 'arkitekt') as IllustrationStyleId;
  const illuStyle = ILLUSTRATION_STYLES[styleKey] ?? ILLUSTRATION_STYLES.arkitekt;
  const hasExistingIllu =
    project.layers.illustration_yta.length > 0 ||
    project.layers.illustration_linje.length > 0 ||
    project.layers.illustration_punkt.length > 0;
  const illuLayers = hasExistingIllu
    ? {
        illustration_yta: project.layers.illustration_yta,
        illustration_linje: project.layers.illustration_linje,
        illustration_punkt: project.layers.illustration_punkt,
      }
    : generateIllustrationsplan(project.layers);

  // Legal layers serialized for interactive SVG + point-in-polygon "Vad gäller här?"
  const planPolys = project.layers.planomrade.flatMap((f) => extractPolygons2D(f.geometry).map(roundPoly));

  const anvItems = project.layers.anvandningsomrade.map((f, idx) => {
    const polys = extractPolygons2D(f.geometry);
    const primar = strProp(f, 'primar_beteckning') || strProp(f, 'beteckning');
    const komb = strProp(f, 'kombinerad_beteckning') || primar;
    const fargNamn = strProp(f, 'farg_namn');
    const fill = resolveFillColor(fargNamn || null, primar || komb || 'B', profileId);
    const rep = polys.length > 0 ? representativePoint2D(polys[0]) : [0, 0];
    return {
      id: strProp(f, 'objekt_uuid') || `anv_${idx}`,
      beteckning: komb || '?',
      primar: primar || '?',
      anvandningsform: strProp(f, 'anvandningsform'),
      formulering: strProp(f, 'formulering'),
      katalogUuid: strProp(f, 'katalog_uuid'),
      bestammelsekod: strProp(f, 'bestammelsekod'),
      vMin: numProp(f, 'vertikal_avgransning_min'),
      vMax: numProp(f, 'vertikal_avgransning_max'),
      fillHex: fill.hexFill,
      fillOpacity: fill.opacity,
      polys: polys.map(roundPoly),
      labelPt: [r2(rep[0]), r2(rep[1])],
    };
  });

  const egYtaItems = project.layers.egenskapsomrade.map((f, idx) => ({
    id: strProp(f, 'objekt_uuid') || `egy_${idx}`,
    beteckning: strProp(f, 'beteckning'),
    formulering: strProp(f, 'formulering'),
    kategori: strProp(f, 'kategori'),
    symbolTyp: strProp(f, 'symbol_typ'),
    katalogUuid: strProp(f, 'katalog_uuid'),
    bestammelsekod: strProp(f, 'bestammelsekod'),
    polys: extractPolygons2D(f.geometry).map(roundPoly),
  }));

  const egLinjeItems = project.layers.egenskapslinje.map((f, idx) => ({
    id: strProp(f, 'objekt_uuid') || `egl_${idx}`,
    beteckning: strProp(f, 'beteckning'),
    formulering: strProp(f, 'formulering'),
    symbolTyp: strProp(f, 'symbol_typ'),
    katalogUuid: strProp(f, 'katalog_uuid'),
    bestammelsekod: strProp(f, 'bestammelsekod'),
    lines: extractLines2D(f.geometry),
  }));

  const egPunktItems = project.layers.egenskapspunkt
    .map((f, idx) => {
      const pt = extractPoint2D(f.geometry);
      if (!pt) return null;
      return {
        id: strProp(f, 'objekt_uuid') || `egp_${idx}`,
        beteckning: strProp(f, 'beteckning'),
        formulering: strProp(f, 'formulering'),
        symbolTyp: strProp(f, 'symbol_typ'),
        varde: numProp(f, 'varde_numeriskt'),
        katalogUuid: strProp(f, 'katalog_uuid'),
        bestammelsekod: strProp(f, 'bestammelsekod'),
        pt,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const admItems = project.layers.administrativ_bestammelse.map((f, idx) => ({
    id: strProp(f, 'objekt_uuid') || `adm_${idx}`,
    beteckning: strProp(f, 'beteckning'),
    formulering: strProp(f, 'formulering'),
    gallerHela: Boolean(f.properties.galler_hela_planomradet),
    katalogUuid: strProp(f, 'katalog_uuid'),
    bestammelsekod: strProp(f, 'bestammelsekod'),
    polys: extractPolygons2D(f.geometry).map(roundPoly),
  }));

  // 3D volumes for isometric SVG view & illustration buildings
  const volumes3d = envelope.features.map((f) => ({
    partType: strProp(f, 'part_type') || 'facade',
    beteckning: strProp(f, 'primar_beteckning'),
    baseZ: Number(f.properties.base_z_m ?? 0),
    topZ: Number(f.properties.top_z_m ?? 0),
    extrusion: Number(f.properties.extrusion_m ?? 0),
    facadeHex: strProp(f, 'facade_color_hex') || illuStyle.building,
    roofHex: strProp(f, 'roof_color_hex') || illuStyle.roof_sun,
    polys: extractPolygons2D(f.geometry).map(roundPoly),
  }));

  // Illustration geometries
  const illuData = {
    banner: NON_BINDING_BANNER,
    paper: illuStyle.paper,
    usePlanColors: illuStyle.use_plan_colors,
    colors: {
      gata: illuStyle.gata,
      gata_yta: illuStyle.gata,
      trottoar: illuStyle.trottoar,
      trottoar_yta: illuStyle.trottoar,
      gard: illuStyle.gard,
      park: illuStyle.park,
      park_yta: illuStyle.park,
      torg: illuStyle.torg,
      torg_yta: illuStyle.torg,
      vatten: illuStyle.vatten,
      vatten_illustration: illuStyle.vatten,
      komplementbyggnad: [illuStyle.accessory, illuStyle.building_outline[0]] as const,
      byggnad_illustration: [illuStyle.building, illuStyle.building_outline[0]] as const,
      tak_parapet: [illuStyle.roof_flat, illuStyle.parapet] as const,
      takfall_sol: [illuStyle.roof_sun, illuStyle.building_outline[0]] as const,
      takfall_skugga: [illuStyle.roof_shade, illuStyle.building_outline[0]] as const,
      tak_solsida: [illuStyle.roof_sun, illuStyle.building_outline[0]] as const,
      tak_skuggsida: [illuStyle.roof_shade, illuStyle.building_outline[0]] as const,
      tak_valm: [illuStyle.roof_sun, illuStyle.building_outline[0]] as const,
      illustration: illuStyle.other,
      other: illuStyle.other,
      building: illuStyle.building,
      roofSun: illuStyle.roof_sun,
      treeCanopy: illuStyle.tree_canopy[0],
      treeOpacity: illuStyle.tree_canopy[1],
      treeTrunk: illuStyle.tree_trunk,
      gangvag: illuStyle.gangvag[1],
      accent: illuStyle.accent,
    },
    ytor: illuLayers.illustration_yta.map((f) => ({
      typ: strProp(f, 'typ') || strProp(f, 'kategori') || 'other',
      fargHex: strProp(f, 'farg_hex'),
      polys: extractPolygons2D(f.geometry).map(roundPoly),
    })),
    linjer: illuLayers.illustration_linje.map((f) => ({
      typ: strProp(f, 'typ') || 'gangvag',
      lines: extractLines2D(f.geometry),
    })),
    punkter: illuLayers.illustration_punkt
      .map((f) => {
        const pt = extractPoint2D(f.geometry);
        if (!pt) return null;
        return {
          typ: strProp(f, 'typ') || 'trad',
          radie: numProp(f, 'radie_m') ?? 3.2,
          pt,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null),
  };

  // Motives from planbeskrivningSections
  const motives = (opts.planbeskrivningSections ?? []).map((sec) => ({
    sectionId: sec.sectionId,
    heading: sec.heading,
    text: sec.text,
    temaId: sec.temaId,
    links: sec.provisionLinks.map((l) => ({
      beteckning: l.beteckning,
      katalogUuid: l.katalogUuid,
      bestammelsekod: l.bestammelsekod,
      formulering: l.formulering,
    })),
  }));

  // Precomputed interactive Sun Study (dates x hours) + SunHoursGrid
  const centroid = computePlanCentroid(project.layers, crs);
  const existingBuildFeats = opts.existingBuildings ?? extractGkBuildingFeatures([], project.layers);
  const sunPresets = SOL_DATE_PRESETS.filter((p) =>
    p.id === 'vardagjamning' || p.id === 'sommarsolstand' || p.id === 'hostdagjamning',
  );
  const sunSnapshots = sunPresets.map((preset) => {
    const slots = SOL_DEFAULT_HOURS.map((hr) => {
      const pos = computeSolarPositionStockholm(preset.dateIso, hr, centroid.easting, centroid.northing, crs, false);
      const shad = computeVectorShadows(
        {
          byggrattFeatures: envelope.features,
          existingBuildingFeatures: existingBuildFeats,
        },
        pos,
      );
      return {
        hourLabel: pos.localTimeLabel,
        aboveHorizon: shad.aboveHorizon,
        solhojd: formatera(pos.solhojdGrader, 1),
        azimut: formatera(pos.azimutGrader, 1),
        existingShadow: shad.existingShadow.map(roundPoly),
        additionalShadow: shad.additionalShadow.map(roundPoly),
      };
    });
    return {
      dateIso: preset.dateIso,
      label: preset.label,
      slots,
    };
  });

  const sunHoursGrid =
    opts.sunHoursGrid ??
    computeSunHoursGrid(project.layers, envelope, centroid.latDeg, centroid.lonDeg, {
      dateIso: '2027-06-21',
      startHour: 7,
      endHour: 19,
      stepMinutes: 30,
      thresholdHours: 5.0,
      existingBuildingFeatures: existingBuildFeats,
    });

  const sunHoursPayload = {
    bbox: sunHoursGrid.bbox.map(r2),
    cols: sunHoursGrid.cols,
    rows: sunHoursGrid.rows,
    stepM: sunHoursGrid.stepM,
    maxHours: sunHoursGrid.maxHours,
    openAreaM2: sunHoursGrid.openAreaM2,
    areaGe5hM2: sunHoursGrid.areaGe5hM2,
    shareGe5hPct: sunHoursGrid.shareGe5hPct,
    thresholdHours: sunHoursGrid.thresholdHours,
    dateIso: sunHoursGrid.dateIso,
    cells: Array.from(sunHoursGrid.cells, (v) => (v < 0 ? -1 : Math.round(v * 10) / 10)),
  };

  const sectionProfiles = (opts.sectionProfiles ?? []).map((sp) => ({
    id: sp.line.id,
    label: sp.line.label,
    labelA: sp.labelA,
    labelB: sp.labelB,
    lengthM: r2(sp.lengthM),
    minZ: r2(sp.minZ),
    maxZ: r2(sp.maxZ),
    hojdSystem: sp.hojdSystem,
    groundSamples: sp.groundSamples.map((g) => ({ s: r2(g.s), z: r2(g.z) })),
    legalSpans: sp.legalSpans.map((ls) => ({
      kind: ls.kind,
      s0: r2(ls.s0),
      s1: r2(ls.s1),
      baseZ: r2(ls.baseZ),
      eavesZ: r2(ls.eavesZ),
      topZ: r2(ls.topZ),
      beteckning: ls.bfsBeteckning || ls.primarBeteckning,
      hText: ls.hText,
      fillHex: ls.fillHex,
      roofHex: ls.roofColorHex,
      facadeHex: ls.facadeColorHex,
      roofProfile: ls.roofProfile.map((p) => ({ s: r2(p.s), z: r2(p.z) })),
    })),
    buildingCuts: sp.buildingCuts.map((bc) => ({
      kind: bc.kind,
      s0: r2(bc.s0),
      s1: r2(bc.s1),
      baseZ: r2(bc.baseZ),
      topZ: r2(bc.topZ),
      label: bc.label,
      fillHex: bc.fillHex,
      strokeHex: bc.strokeHex,
      isExisting: bc.isExisting,
      roofProfile: bc.roofProfile.map((p) => ({ s: r2(p.s), z: r2(p.z) })),
    })),
  }));

  const payload = {
    bounds,
    crs,
    plannamn,
    planPolys,
    anvItems,
    egYtaItems,
    egLinjeItems,
    egPunktItems,
    admItems,
    volumes3d,
    illuData,
    motives,
    sections: sectionProfiles,
    sunSnapshots,
    sunHours: sunHoursPayload,
    studioNote: opts.studioDoc?.layoutMode ? `Illustrationsläge: ${opts.studioDoc.layoutMode}` : '',
  };

  // Build static HTML KPI & provision rows (also works without JS!)
  const usageRowsHtml = keyFigures.usageBreakdown
    .map(
      (u) =>
        `<tr><td><strong>${escapeHtml(u.beteckning)}</strong></td><td>${escapeHtml(u.anvandningsform)}</td><td class="mono">${escapeHtml(formatera(u.areaM2, 0))} m\u00b2</td><td class="mono">${escapeHtml(formatera(u.sharePct, 1))} %</td></tr>`,
    )
    .join('');

  const affectedRowsHtml = (keyFigures.affectedProperties ?? [])
    .map(
      (ap) =>
        `<tr><td>${escapeHtml(ap.fastighetsbeteckning)}</td><td>${ap.relation === 'inom_planomrade' ? 'Inom planområde' : 'Granne (25 m)'}</td><td class="mono">${escapeHtml(formatera(ap.affectedAreaM2, 0))} m\u00b2</td><td>${escapeHtml(ap.usageCodes.join(', '))}</td></tr>`,
    )
    .join('');

  const provRowsHtml = project.layers.planbestammelser
    .map((pb) => {
      const bet = String(pb.properties.beteckning ?? '');
      const form = String(pb.properties.formulering ?? '');
      const kat = String(pb.properties.kategori ?? '');
      return `<tr><td class="mono"><strong>${escapeHtml(bet)}</strong></td><td>${escapeHtml(kat)}</td><td>${escapeHtml(form)}</td></tr>`;
    })
    .join('');

  const jsonString = safeJsonEmbed(payload);

  return `<!DOCTYPE html>
<html lang="sv">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(plannamn)} — Samrådsvy</title>
  <style>
    :root {
      --bg-paper: #F8F9FA;
      --bg-sheet-backdrop: #EEF0F2;
      --bg-surface-solid: #FFFFFF;
      --bg-muted: #F1F3F5;
      --glass-bg: rgba(255, 255, 255, 0.88);
      --glass-bg-strong: rgba(255, 255, 255, 0.94);
      --glass-border: 1px solid rgba(20, 24, 26, 0.09);
      --glass-shadow: 0 6px 24px rgba(18, 24, 30, 0.06), 0 1px 3px rgba(18, 24, 30, 0.04);
      --text-primary: #181A1C;
      --text-secondary: #525C65;
      --text-inverse: #FFFFFF;
      --accent-slate: #1F2933;
      --accent-slate-hover: #111827;
      --accent-sage-bg: #DCE6DF;
      --accent-sage-fg: #2E6B55;
      --accent-sage-border: #6B8E78;
      --status-ok-bg: #DCE6DF;
      --status-ok-fg: #21533F;
      --status-warn-bg: #FFFBEB;
      --status-warn-fg: #92400E;
      --status-warn-border: #F59E0B;
      --radius-card: 12px;
      --radius-control: 8px;
      --radius-pill: 9999px;
      --pk-font-display: 'Newsreader', Georgia, 'Times New Roman', serif;
      --pk-font-sans: 'Public Sans', 'Arimo', system-ui, -apple-system, 'Segoe UI', sans-serif;
      --pk-font-mono: 'IBM Plex Mono', ui-monospace, Consolas, monospace;
    }
    *, *::before, *::after {
      box-sizing: border-box;
    }
    body {
      margin: 0;
      background: var(--bg-sheet-backdrop);
      color: var(--text-primary);
      font-family: var(--pk-font-sans);
      font-size: 14px;
      line-height: 1.5;
    }
    button:focus-visible, input:focus-visible, select:focus-visible {
      outline: 2px solid var(--accent-slate);
      outline-offset: 2px;
    }
    .sv-topbar {
      background: var(--glass-bg-strong);
      backdrop-filter: blur(18px) saturate(135%);
      -webkit-backdrop-filter: blur(18px) saturate(135%);
      color: var(--text-primary);
      padding: 14px 24px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      border-top: 3px solid var(--accent-slate);
      border-bottom: var(--glass-border);
      box-shadow: var(--glass-shadow);
    }
    .sv-brand {
      font-family: var(--pk-font-display);
      font-size: 22px;
      font-weight: 600;
      margin: 0;
      letter-spacing: -0.01em;
      color: var(--text-primary);
    }
    .sv-meta {
      font-size: 13px;
      color: var(--text-secondary);
    }
    .sv-notice-bar {
      background: var(--status-warn-bg);
      color: var(--status-warn-fg);
      padding: 8px 24px;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.04em;
      border-bottom: var(--glass-border);
      border-left: 4px solid var(--status-warn-border);
    }
    .sv-nav {
      margin: 16px auto 0 auto;
      padding: 5px;
      width: fit-content;
      max-width: calc(100% - 32px);
      background: var(--glass-bg);
      backdrop-filter: blur(18px) saturate(135%);
      -webkit-backdrop-filter: blur(18px) saturate(135%);
      border: var(--glass-border);
      border-radius: var(--radius-pill);
      box-shadow: var(--glass-shadow);
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 4px;
    }
    .sv-tab {
      background: transparent;
      color: var(--text-secondary);
      border: 1px solid transparent;
      border-radius: var(--radius-pill);
      padding: 8px 16px;
      font-family: var(--pk-font-sans);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .sv-tab:hover {
      background: var(--bg-muted);
      color: var(--text-primary);
    }
    .sv-tab.active {
      background: var(--accent-sage-bg);
      color: var(--accent-sage-fg);
      border: 1px solid var(--accent-sage-border);
    }
    .sv-main {
      padding: 18px 24px 28px 24px;
      max-width: 1440px;
      margin: 0 auto;
    }
    .sv-panel[hidden] {
      display: none;
    }
    .sv-kpi-strip {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 12px;
      margin-bottom: 18px;
    }
    .sv-kpi {
      background: var(--glass-bg);
      backdrop-filter: blur(18px) saturate(135%);
      -webkit-backdrop-filter: blur(18px) saturate(135%);
      border: var(--glass-border);
      border-radius: var(--radius-card);
      box-shadow: var(--glass-shadow);
      padding: 12px 16px;
    }
    .sv-kpi-label {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-secondary);
    }
    .sv-kpi-val {
      font-family: var(--pk-font-mono);
      font-size: 18px;
      font-weight: 700;
      margin-top: 3px;
      color: var(--text-primary);
    }
    .sv-grid-map {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 360px;
      gap: 18px;
      align-items: start;
    }
    @media (max-width: 960px) {
      .sv-grid-map {
        grid-template-columns: 1fr;
      }
      .sv-nav {
        border-radius: var(--radius-card);
      }
    }
    .sv-toolbar {
      background: var(--glass-bg);
      backdrop-filter: blur(18px) saturate(135%);
      -webkit-backdrop-filter: blur(18px) saturate(135%);
      border: var(--glass-border);
      border-radius: var(--radius-card);
      box-shadow: var(--glass-shadow);
      padding: 10px 14px;
      margin-bottom: 12px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .sv-toolbar input[type="range"] {
      accent-color: var(--accent-sage-fg);
      cursor: pointer;
    }
    .sv-btn {
      background: var(--bg-surface-solid);
      color: var(--text-primary);
      border: var(--glass-border);
      border-radius: var(--radius-control);
      padding: 7px 12px;
      font-family: var(--pk-font-sans);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .sv-btn:hover {
      background: var(--bg-muted);
      border-color: rgba(20, 24, 26, 0.18);
    }
    .sv-btn-primary,
    .sv-btn-active {
      background: var(--accent-slate);
      color: var(--text-inverse);
      border-color: var(--accent-slate);
    }
    .sv-btn-primary:hover,
    .sv-btn-active:hover {
      background: var(--accent-slate-hover);
      border-color: var(--accent-slate-hover);
    }
    .sv-map-stage {
      background: var(--bg-paper);
      border: var(--glass-border);
      border-radius: var(--radius-card);
      box-shadow: var(--glass-shadow);
      position: relative;
      height: 560px;
      overflow: hidden;
      cursor: crosshair;
    }
    .sv-map-stage svg {
      width: 100%;
      height: 100%;
      display: block;
      user-select: none;
    }
    .sv-side {
      background: var(--glass-bg);
      backdrop-filter: blur(18px) saturate(135%);
      -webkit-backdrop-filter: blur(18px) saturate(135%);
      border: var(--glass-border);
      border-radius: var(--radius-card);
      box-shadow: var(--glass-shadow);
      padding: 18px;
    }
    .sv-sec-head {
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-primary);
      margin: 0 0 12px 0;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .sv-sec-head::before {
      content: '';
      display: inline-block;
      width: 8px;
      height: 8px;
      border-radius: var(--radius-pill);
      background: var(--accent-sage-fg);
      flex-shrink: 0;
    }
    .sv-card {
      background: var(--bg-paper);
      border: var(--glass-border);
      border-radius: var(--radius-control);
      padding: 12px;
      margin-bottom: 10px;
      color: var(--text-primary);
    }
    .sv-card-oliv {
      background: var(--accent-sage-bg);
      border: 1px solid var(--accent-sage-border);
      color: var(--text-primary);
    }
    .sv-card-tegel {
      border: var(--glass-border);
    }
    .sv-slider-wrap {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: 1 1 260px;
    }
    .sv-slider-wrap input[type="range"] {
      flex: 1;
      accent-color: var(--accent-sage-fg);
      cursor: pointer;
    }
    .sv-pill {
      display: inline-block;
      background: var(--accent-slate);
      color: var(--text-inverse);
      font-family: var(--pk-font-mono);
      font-size: 12px;
      font-weight: 700;
      padding: 2px 9px;
      border-radius: var(--radius-pill);
      margin-right: 6px;
    }
    .sv-illu-badge {
      position: absolute;
      top: 12px;
      right: 12px;
      background: var(--accent-sage-bg);
      color: var(--accent-sage-fg);
      border: 1px solid var(--accent-sage-border);
      border-radius: var(--radius-pill);
      box-shadow: var(--glass-shadow);
      padding: 5px 12px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.04em;
      pointer-events: none;
    }
    .sv-divider-line {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 2px;
      background: var(--accent-sage-fg);
      box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.75);
      pointer-events: none;
    }
    table.sv-table {
      width: 100%;
      border-collapse: separate;
      border-spacing: 0;
      background: var(--bg-surface-solid);
      border: var(--glass-border);
      border-radius: var(--radius-card);
      overflow: hidden;
      margin-bottom: 18px;
    }
    table.sv-table th {
      background: var(--accent-slate);
      color: var(--text-inverse);
      text-align: left;
      padding: 10px 14px;
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    table.sv-table td {
      padding: 9px 14px;
      vertical-align: top;
      border-bottom: 1px solid rgba(20, 24, 26, 0.06);
    }
    table.sv-table tbody tr:last-child td {
      border-bottom: 0;
    }
    table.sv-table tbody tr:nth-child(even) {
      background: var(--bg-paper);
    }
    .mono {
      font-family: var(--pk-font-mono);
    }
    .sv-surface {
      background: var(--glass-bg);
      backdrop-filter: blur(18px) saturate(135%);
      -webkit-backdrop-filter: blur(18px) saturate(135%);
      border: var(--glass-border);
      border-radius: var(--radius-card);
      box-shadow: var(--glass-shadow);
      padding: 20px;
      margin-bottom: 18px;
    }
    .sv-sun-grid-wrap {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
      gap: 18px;
    }
    .sv-footer {
      background: var(--glass-bg-strong);
      color: var(--text-secondary);
      border-top: var(--glass-border);
      padding: 14px 24px;
      font-size: 12px;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 10px;
      margin-top: 28px;
    }
  </style>
</head>
<body>
  <header class="sv-topbar">
    <div>
      <h1 class="sv-brand">Plankan \u2014 ${escapeHtml(plannamn)}</h1>
      <div class="sv-meta">${escapeHtml(kommun)} \u00b7 ${escapeHtml(skede)} \u00b7 Dnr ${escapeHtml(dnr)} \u00b7 <span class="mono">${escapeHtml(crs)}</span></div>
    </div>
    <div class="sv-meta">${escapeHtml(CATALOG_ATTRIBUTION)}</div>
  </header>

  <div class="sv-notice-bar">${escapeHtml(SAMRADSVY_PROTOTYPE_NOTICE)}</div>

  <nav class="sv-nav" aria-label="Samrådsvyer">
    <button type="button" class="sv-tab active" data-tab="karta" id="tab-btn-karta">1. Karta &amp; Jämförelse</button>
    <button type="button" class="sv-tab" data-tab="sektioner" id="tab-btn-sektioner">2. Sektioner (${sectionProfiles.length})</button>
    <button type="button" class="sv-tab" data-tab="sol" id="tab-btn-sol">3. Solstudie &amp; Soltimmar</button>
    <button type="button" class="sv-tab" data-tab="nyckeltal" id="tab-btn-nyckeltal">4. Nyckeltal &amp; Bestämmelser</button>
  </nav>

  <main class="sv-main">
    <section class="sv-kpi-strip" aria-label="Sammanfattande nyckeltal">
      <div class="sv-kpi">
        <div class="sv-kpi-label">Planområde</div>
        <div class="sv-kpi-val">${escapeHtml(formatera(keyFigures.planAreaM2, 0))} m\u00b2</div>
      </div>
      <div class="sv-kpi">
        <div class="sv-kpi-label">Kvartersmark / Allmän plats</div>
        <div class="sv-kpi-val">${escapeHtml(formatera(keyFigures.kvartersmarkM2, 0))} / ${escapeHtml(formatera(keyFigures.allmanPlatsM2, 0))} m\u00b2</div>
      </div>
      <div class="sv-kpi">
        <div class="sv-kpi-label">Uppskattad BTA</div>
        <div class="sv-kpi-val">${escapeHtml(formatera(keyFigures.estimatedBtaM2, 0))} m\u00b2</div>
      </div>
      <div class="sv-kpi">
        <div class="sv-kpi-label">Lägenheter (ca)</div>
        <div class="sv-kpi-val">${escapeHtml(formatera(keyFigures.estimatedDwellingCount, 0))} st</div>
      </div>
      <div class="sv-kpi">
        <div class="sv-kpi-label">Friyta \u2265 5 h sol (21 juni)</div>
        <div class="sv-kpi-val">${escapeHtml(formatera(sunHoursGrid.shareGe5hPct, 1))} %</div>
      </div>
    </section>

    <!-- TAB 1: Karta & Jämförelse + Vad gäller här? -->
    <section class="sv-panel" id="panel-karta" data-panel="karta">
      <div class="sv-grid-map">
        <div>
          <div class="sv-toolbar">
            <div class="sv-slider-wrap">
              <label for="compare-slider"><strong>Plankarta \u2194 Illustrationsplan:</strong></label>
              <input type="range" id="compare-slider" min="0" max="100" value="0" />
              <span id="compare-pct" class="mono">0 %</span>
            </div>
            <button type="button" class="sv-btn" id="btn-cmp-0">Plankarta</button>
            <button type="button" class="sv-btn" id="btn-cmp-50">50 / 50</button>
            <button type="button" class="sv-btn" id="btn-cmp-100">Illustrationsplan</button>
            <button type="button" class="sv-btn" id="btn-3d-iso">3D Byggrätt</button>
            <button type="button" class="sv-btn" id="btn-zoom-in" title="Zooma in">+</button>
            <button type="button" class="sv-btn" id="btn-zoom-out" title="Zooma ut">\u2212</button>
            <button type="button" class="sv-btn" id="btn-zoom-reset">Återställ</button>
          </div>
          <div class="sv-map-stage" id="map-stage">
            <svg id="samrad-map-svg" preserveAspectRatio="xMidYMid meet" aria-label="Interaktiv plankarta och illustrationsplan">
              <defs id="samrad-map-defs">
                <clipPath id="cmp-clip" clipPathUnits="userSpaceOnUse">
                  <rect id="cmp-clip-rect" x="0" y="0" width="0" height="0" />
                </clipPath>
              </defs>
              <g id="layer-plankarta"></g>
              <g id="layer-illustration"></g>
              <g id="layer-3d-iso" style="display:none"></g>
              <g id="layer-click-marker"></g>
            </svg>
            <div class="sv-divider-line" id="compare-divider" style="display:none"></div>
            <div class="sv-illu-badge" id="illu-badge" style="display:none">${escapeHtml(NON_BINDING_BANNER)}</div>
          </div>
        </div>

        <aside class="sv-side" aria-label="Vad gäller här?">
          <h2 class="sv-sec-head">Vad gäller här?</h2>
          <div id="inspect-panel">
            <div class="sv-card">
              <strong>Klicka på plankartan</strong>
              <p style="margin:6px 0 0 0">Klicka på valfri yta, linje eller punkt i kartan för att se gällande planbestämmelser, vertikal avgränsning (3D) och motiv ur planbeskrivningen.</p>
            </div>
          </div>
        </aside>
      </div>
    </section>

    <!-- TAB 2: Sektioner -->
    <section class="sv-panel" id="panel-sektioner" data-panel="sektioner" hidden>
      <div class="sv-surface">
        <h2 class="sv-sec-head">Höjdsektioner (RH 2000)</h2>
        <div class="sv-toolbar" style="margin-bottom:14px" id="section-controls"></div>
        <div id="section-svg-host" style="background:var(--bg-paper);border:var(--glass-border);border-radius:var(--radius-control);overflow:hidden;min-height:320px"></div>
      </div>
    </section>

    <!-- TAB 3: Solstudie & Soltimmar -->
    <section class="sv-panel" id="panel-sol" data-panel="sol" hidden>
      <div class="sv-sun-grid-wrap">
        <div class="sv-surface">
          <h2 class="sv-sec-head">Skuggstudie (svensk tid)</h2>
          <div class="sv-toolbar" style="margin-bottom:12px">
            <label for="sun-date-select"><strong>Datum:</strong></label>
            <select id="sun-date-select" class="sv-btn"></select>
            <label for="sun-hour-slider"><strong>Tid:</strong></label>
            <input type="range" id="sun-hour-slider" min="0" max="3" value="1" />
            <span id="sun-time-readout" class="mono">12:00</span>
          </div>
          <div id="sun-info-line" class="mono" style="font-size:12px;margin-bottom:8px"></div>
          <svg id="sun-shadow-svg" style="width:100%;height:380px;background:var(--bg-paper);border:var(--glass-border);border-radius:var(--radius-control);display:block"></svg>
          <p style="font-size:12px;margin:8px 0 0 0;color:var(--text-secondary)">
            Grå: befintlig skugga \u00b7 Lila: tillkommande skugga av ny byggrätt (underjordiska delar exkluderade).
          </p>
        </div>

        <div class="sv-surface">
          <h2 class="sv-sec-head">Soltimmeskarta (Boverket \u2265 5 h)</h2>
          <div class="sv-card sv-card-oliv" style="margin-bottom:12px">
            <strong>Friyta inom planområde (${escapeHtml(sunHoursGrid.dateIso)}, kl 07\u201319):</strong>
            <div class="mono" style="margin-top:4px">
              Totalt ${escapeHtml(formatera(sunHoursGrid.openAreaM2, 0))} m\u00b2 \u00b7
              \u2265 5 h sol: ${escapeHtml(formatera(sunHoursGrid.areaGe5hM2, 0))} m\u00b2 (${escapeHtml(formatera(sunHoursGrid.shareGe5hPct, 1))} %)
            </div>
          </div>
          <svg id="sun-hours-svg" style="width:100%;height:380px;background:var(--bg-paper);border:var(--glass-border);border-radius:var(--radius-control);display:block"></svg>
          <div id="sun-hours-readout" class="mono" style="font-size:12px;margin-top:8px;color:var(--text-secondary)">Klicka i soltimmeskartan för exakt antal soltimmar per punkt.</div>
        </div>
      </div>
    </section>

    <!-- TAB 4: Nyckeltal & Bestämmelser -->
    <section class="sv-panel" id="panel-nyckeltal" data-panel="nyckeltal" hidden>
      <div class="sv-surface">
        <h2 class="sv-sec-head">Arealsammanställning &amp; Nyckeltal</h2>
        <table class="sv-table">
          <thead><tr><th>Beteckning</th><th>Användningsform</th><th>Area</th><th>Andel</th></tr></thead>
          <tbody>${usageRowsHtml || '<tr><td colspan="4">Inga användningsområden.</td></tr>'}</tbody>
        </table>
        ${
          affectedRowsHtml
            ? `<h2 class="sv-sec-head">Berörda fastigheter (5 kap. 9 \u00a7 PBL)</h2>
               <table class="sv-table">
                 <thead><tr><th>Fastighet</th><th>Relation</th><th>Berörd area</th><th>Användning</th></tr></thead>
                 <tbody>${affectedRowsHtml}</tbody>
               </table>`
            : ''
        }
        <h2 class="sv-sec-head">Planbestämmelser (1-till-1)</h2>
        <table class="sv-table">
          <thead><tr><th>Beteckning</th><th>Kategori</th><th>Bestämmelseformulering</th></tr></thead>
          <tbody>${provRowsHtml || '<tr><td colspan="3">Inga synkroniserade planbestämmelser.</td></tr>'}</tbody>
        </table>
      </div>
    </section>
  </main>

  <footer class="sv-footer">
    <span>${escapeHtml(CATALOG_ATTRIBUTION)}</span>
    <span>${escapeHtml(SAMRADSVY_PROTOTYPE_NOTICE)}</span>
  </footer>

  <script id="samradsvy-data" type="application/json">${jsonString}</script>
  <script>
  (function() {
    var rawEl = document.getElementById('samradsvy-data');
    if (!rawEl) return;
    var DATA = JSON.parse(rawEl.textContent || '{}');

    function esc(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function svgEl(tag, attrs) {
      var el = document.createElementNS('http://www.w3.org/2000/svg', tag);
      if (attrs) {
        for (var k in attrs) {
          if (Object.prototype.hasOwnProperty.call(attrs, k)) {
            el.setAttribute(k, String(attrs[k]));
          }
        }
      }
      return el;
    }

    // Flip Y for SVG (SWEREF N increases upward, SVG Y increases downward)
    function polyToPath(poly) {
      var d = '';
      for (var r = 0; r < poly.length; r++) {
        var ring = poly[r];
        if (!ring || ring.length < 2) continue;
        for (var i = 0; i < ring.length; i++) {
          d += (i === 0 ? 'M' : 'L') + ring[i][0] + ' ' + (-ring[i][1]) + ' ';
        }
        d += 'Z ';
      }
      return d;
    }

    function lineToPath(line) {
      var d = '';
      for (var i = 0; i < line.length; i++) {
        d += (i === 0 ? 'M' : 'L') + line[i][0] + ' ' + (-line[i][1]) + ' ';
      }
      return d;
    }

    function ptInRing(px, py, ring) {
      var inside = false;
      for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        var xi = ring[i][0], yi = ring[i][1];
        var xj = ring[j][0], yj = ring[j][1];
        if ((yi > py) !== (yj > py)) {
          var xInt = ((xj - xi) * (py - yi)) / (yj - yi) + xi;
          if (px < xInt) inside = !inside;
        }
      }
      return inside;
    }

    function ptInPoly(px, py, poly) {
      if (!poly || !poly.length || !ptInRing(px, py, poly[0])) return false;
      for (var i = 1; i < poly.length; i++) {
        if (ptInRing(px, py, poly[i])) return false;
      }
      return true;
    }

    function ptSegDist(px, py, ax, ay, bx, by) {
      var dx = bx - ax, dy = by - ay;
      var lenSq = dx * dx + dy * dy;
      var t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
      return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    }

    // Tab switching
    var tabBtns = document.querySelectorAll('.sv-tab');
    var panels = document.querySelectorAll('.sv-panel');
    for (var ti = 0; ti < tabBtns.length; ti++) {
      (function(btn) {
        btn.addEventListener('click', function() {
          var target = btn.getAttribute('data-tab');
          for (var a = 0; a < tabBtns.length; a++) {
            tabBtns[a].classList.toggle('active', tabBtns[a] === btn);
          }
          for (var p = 0; p < panels.length; p++) {
            var isMatch = panels[p].getAttribute('data-panel') === target;
            if (isMatch) panels[p].removeAttribute('hidden');
            else panels[p].setAttribute('hidden', '');
          }
          if (target === 'karta' && typeof syncCompareClip === 'function') {
            syncCompareClip();
          }
        });
      })(tabBtns[ti]);
    }

    // Main map rendering + pan/zoom
    var b = DATA.bounds;
    var baseVB = { x: b[0], y: -b[3], w: Math.max(10, b[2] - b[0]), h: Math.max(10, b[3] - b[1]) };
    var vb = { x: baseVB.x, y: baseVB.y, w: baseVB.w, h: baseVB.h };
    var mapSvg = document.getElementById('samrad-map-svg');
    var cmpClipRect = document.getElementById('cmp-clip-rect');
    var currentComparePct = 0;

    function syncCompareClip() {
      if (!gIllu) return;
      var v = Math.max(0, Math.min(100, Number(currentComparePct) || 0));
      if (v <= 0) {
        gIllu.style.display = 'none';
        gIllu.removeAttribute('clip-path');
        return;
      }
      gIllu.style.display = '';
      if (v >= 100) {
        gIllu.removeAttribute('clip-path');
        return;
      }
      if (cmpClipRect && mapSvg) {
        var frac = v / 100;
        var rect = mapSvg.getBoundingClientRect ? mapSvg.getBoundingClientRect() : null;
        var clipRightX;
        if (rect && rect.width > 0 && rect.height > 0 && vb.w > 0 && vb.h > 0) {
          var scale = Math.min(rect.width / vb.w, rect.height / vb.h);
          var offsetX = (rect.width - vb.w * scale) * 0.5;
          clipRightX = vb.x + (frac * rect.width - offsetX) / scale;
        } else {
          clipRightX = vb.x + frac * vb.w;
        }
        var clipLeftX = Math.min(baseVB.x - 1000, vb.x - vb.w);
        var clipTopY = Math.min(baseVB.y - 1000, vb.y - vb.h);
        var clipBottomY = Math.max(baseVB.y + baseVB.h + 1000, vb.y + vb.h * 2);
        cmpClipRect.setAttribute('x', String(clipLeftX));
        cmpClipRect.setAttribute('y', String(clipTopY));
        cmpClipRect.setAttribute('width', String(Math.max(0, clipRightX - clipLeftX)));
        cmpClipRect.setAttribute('height', String(Math.max(0, clipBottomY - clipTopY)));
      }
      gIllu.setAttribute('clip-path', 'url(#cmp-clip)');
    }

    function applyViewBox() {
      if (mapSvg) mapSvg.setAttribute('viewBox', vb.x + ' ' + vb.y + ' ' + vb.w + ' ' + vb.h);
      syncCompareClip();
    }

    var defs = document.getElementById('samrad-map-defs') || svgEl('defs', { id: 'samrad-map-defs' });
    var prickPat = svgEl('pattern', { id: 'pat-prick', width: 2.2, height: 2.2, patternUnits: 'userSpaceOnUse' });
    prickPat.appendChild(svgEl('circle', { cx: 1.1, cy: 1.1, r: 0.35, fill: '#181A1C' }));
    defs.appendChild(prickPat);
    var korsPat = svgEl('pattern', { id: 'pat-kors', width: 3.2, height: 3.2, patternUnits: 'userSpaceOnUse' });
    korsPat.appendChild(svgEl('path', { d: 'M0.6 1.6 L2.6 1.6 M1.6 0.6 L1.6 2.6', stroke: '#181A1C', 'stroke-width': 0.25 }));
    defs.appendChild(korsPat);
    if (mapSvg && !defs.parentNode) mapSvg.insertBefore(defs, mapSvg.firstChild);

    // 1. Render Plankarta layer
    var gPlan = document.getElementById('layer-plankarta');
    if (gPlan) {
      gPlan.appendChild(svgEl('rect', { x: baseVB.x - 500, y: baseVB.y - 500, width: baseVB.w + 1000, height: baseVB.h + 1000, fill: '#F8F9FA' }));
      for (var ai = 0; ai < DATA.anvItems.length; ai++) {
        var anv = DATA.anvItems[ai];
        for (var pi = 0; pi < anv.polys.length; pi++) {
          gPlan.appendChild(svgEl('path', {
            d: polyToPath(anv.polys[pi]),
            fill: anv.fillHex,
            'fill-opacity': anv.fillOpacity,
            'fill-rule': 'evenodd',
            stroke: '#181A1C',
            'stroke-width': Math.max(0.18, baseVB.w * 0.002)
          }));
        }
        var lbl = svgEl('text', {
          x: anv.labelPt[0],
          y: -anv.labelPt[1],
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
          fill: '#181A1C',
          'font-size': Math.max(2.6, Math.min(7, baseVB.w * 0.032)),
          'font-weight': '700',
          'font-family': 'IBM Plex Mono, monospace'
        });
        lbl.textContent = anv.beteckning;
        gPlan.appendChild(lbl);
      }

      for (var ei = 0; ei < DATA.egYtaItems.length; ei++) {
        var eg = DATA.egYtaItems[ei];
        var sym = (eg.symbolTyp || '').toLowerCase();
        var egFill = sym === 'prickmark' ? 'url(#pat-prick)' : (sym === 'korsmark' ? 'url(#pat-kors)' : 'none');
        for (var epi = 0; epi < eg.polys.length; epi++) {
          gPlan.appendChild(svgEl('path', {
            d: polyToPath(eg.polys[epi]),
            fill: egFill,
            'fill-rule': 'evenodd',
            stroke: sym === 'under_mark' || sym === 'ringmark' ? '#525C65' : '#181A1C',
            'stroke-width': Math.max(0.15, baseVB.w * 0.0016),
            'stroke-dasharray': sym === 'under_mark' || sym === 'ringmark' ? '1.6,1.0' : '0.9,0.7'
          }));
        }
      }

      for (var li = 0; li < DATA.egLinjeItems.length; li++) {
        var egl = DATA.egLinjeItems[li];
        for (var lpi = 0; lpi < egl.lines.length; lpi++) {
          gPlan.appendChild(svgEl('path', {
            d: lineToPath(egl.lines[lpi]),
            fill: 'none',
            stroke: '#1F2933',
            'stroke-width': Math.max(0.28, baseVB.w * 0.003)
          }));
        }
      }

      for (var pti = 0; pti < DATA.egPunktItems.length; pti++) {
        var egp = DATA.egPunktItems[pti];
        gPlan.appendChild(svgEl('circle', {
          cx: egp.pt[0],
          cy: -egp.pt[1],
          r: Math.max(0.9, baseVB.w * 0.009),
          fill: '#2E6B55',
          stroke: '#181A1C',
          'stroke-width': Math.max(0.2, baseVB.w * 0.002)
        }));
      }

      for (var pli = 0; pli < DATA.planPolys.length; pli++) {
        gPlan.appendChild(svgEl('path', {
          d: polyToPath(DATA.planPolys[pli]),
          fill: 'none',
          stroke: '#181A1C',
          'stroke-width': Math.max(0.45, baseVB.w * 0.0055),
          'stroke-dasharray': '3.5,1.2'
        }));
      }
    }

    // 2. Render Illustrationsplan layer
    var gIllu = document.getElementById('layer-illustration');
    if (gIllu && DATA.illuData) {
      var ic = DATA.illuData.colors;
      gIllu.appendChild(svgEl('rect', { x: baseVB.x - 500, y: baseVB.y - 500, width: baseVB.w + 1000, height: baseVB.h + 1000, fill: DATA.illuData.paper }));
      for (var yi = 0; yi < DATA.illuData.ytor.length; yi++) {
        var yta = DATA.illuData.ytor[yi];
        var rawPair = Object.prototype.hasOwnProperty.call(ic, yta.typ) ? ic[yta.typ] : null;
        var fallbackPair = Array.isArray(ic.other) && ic.other.length >= 2 ? ic.other : ['#f6f4ee', '#c9c4b9'];
        var pair = Array.isArray(rawPair) && rawPair.length >= 2 ? rawPair : fallbackPair;
        var isBuildingRoof = yta.typ === 'byggnad_illustration' || yta.typ.indexOf('tak') === 0;
        var fillCol = (!Array.isArray(rawPair) || (DATA.illuData.usePlanColors && isBuildingRoof)) && yta.fargHex
          ? yta.fargHex
          : pair[0];
        for (var ypi = 0; ypi < yta.polys.length; ypi++) {
          gIllu.appendChild(svgEl('path', {
            d: polyToPath(yta.polys[ypi]),
            fill: fillCol,
            'fill-rule': 'evenodd',
            stroke: pair[1],
            'stroke-width': Math.max(0.12, baseVB.w * 0.0014)
          }));
        }
      }
      for (var vi = 0; vi < DATA.volumes3d.length; vi++) {
        var vol = DATA.volumes3d[vi];
        if (vol.partType !== 'facade' && vol.partType !== 'korsmark_accessory') continue;
        for (var vpi = 0; vpi < vol.polys.length; vpi++) {
          gIllu.appendChild(svgEl('path', {
            d: polyToPath(vol.polys[vpi]),
            fill: vol.partType === 'korsmark_accessory' ? '#CBD2D9' : (vol.roofHex || ic.building),
            'fill-rule': 'evenodd',
            stroke: '#181A1C',
            'stroke-width': Math.max(0.2, baseVB.w * 0.002)
          }));
        }
      }
      for (var ili = 0; ili < DATA.illuData.linjer.length; ili++) {
        var il = DATA.illuData.linjer[ili];
        for (var ilp = 0; ilp < il.lines.length; ilp++) {
          gIllu.appendChild(svgEl('path', {
            d: lineToPath(il.lines[ilp]),
            fill: 'none',
            stroke: ic.gangvag,
            'stroke-width': Math.max(0.2, baseVB.w * 0.002),
            'stroke-dasharray': '1.2,0.8'
          }));
        }
      }
      for (var ipi = 0; ipi < DATA.illuData.punkter.length; ipi++) {
        var ip = DATA.illuData.punkter[ipi];
        gIllu.appendChild(svgEl('circle', {
          cx: ip.pt[0],
          cy: -ip.pt[1],
          r: Math.max(1.2, ip.radie || 2.8),
          fill: ic.treeCanopy,
          'fill-opacity': ic.treeOpacity,
          stroke: ic.treeTrunk,
          'stroke-width': Math.max(0.15, baseVB.w * 0.0015)
        }));
      }
      for (var pl2 = 0; pl2 < DATA.planPolys.length; pl2++) {
        gIllu.appendChild(svgEl('path', {
          d: polyToPath(DATA.planPolys[pl2]),
          fill: 'none',
          stroke: '#181A1C',
          'stroke-width': Math.max(0.35, baseVB.w * 0.004),
          'stroke-dasharray': '3,1.2'
        }));
      }
    }

    // 3. Isometric 3D Byggrätt overlay
    var gIso = document.getElementById('layer-3d-iso');
    if (gIso) {
      var isoLift = 0.65;
      var isoSkewX = 0.38;
      var sortedVols = DATA.volumes3d.slice().sort(function(a, c) { return (a.baseZ || 0) - (c.baseZ || 0); });
      for (var si = 0; si < sortedVols.length; si++) {
        var sv = sortedVols[si];
        if (sv.partType !== 'facade' && sv.partType !== 'korsmark_accessory' && sv.partType !== 'under_mark') continue;
        var bz = sv.baseZ || 0;
        var tz = sv.topZ || (bz + (sv.extrusion || 0));
        for (var spi = 0; spi < sv.polys.length; spi++) {
          var ring = sv.polys[spi][0];
          if (!ring || ring.length < 4) continue;
          if (sv.partType === 'under_mark') {
            gIso.appendChild(svgEl('path', {
              d: polyToPath(sv.polys[spi]),
              fill: '#7a8c99',
              'fill-opacity': 0.3,
              stroke: '#181A1C',
              'stroke-width': Math.max(0.15, baseVB.w * 0.0016),
              'stroke-dasharray': '1.5,1.0'
            }));
            continue;
          }
          for (var ei2 = 0; ei2 < ring.length - 1; ei2++) {
            var x0 = ring[ei2][0] + bz * isoSkewX, y0 = -(ring[ei2][1] + bz * isoLift);
            var x1 = ring[ei2 + 1][0] + bz * isoSkewX, y1 = -(ring[ei2 + 1][1] + bz * isoLift);
            var tx0 = ring[ei2][0] + tz * isoSkewX, ty0 = -(ring[ei2][1] + tz * isoLift);
            var tx1 = ring[ei2 + 1][0] + tz * isoSkewX, ty1 = -(ring[ei2 + 1][1] + tz * isoLift);
            gIso.appendChild(svgEl('path', {
              d: 'M' + x0 + ' ' + y0 + ' L' + x1 + ' ' + y1 + ' L' + tx1 + ' ' + ty1 + ' L' + tx0 + ' ' + ty0 + ' Z',
              fill: sv.facadeHex || '#F1F3F5',
              'fill-opacity': 0.78,
              stroke: '#181A1C',
              'stroke-width': Math.max(0.1, baseVB.w * 0.0012)
            }));
          }
          var topRing = ring.map(function(p) { return [p[0] + tz * isoSkewX, p[1] + tz * isoLift]; });
          gIso.appendChild(svgEl('path', {
            d: polyToPath([topRing]),
            fill: sv.roofHex || '#6B8E78',
            'fill-opacity': 0.9,
            stroke: '#181A1C',
            'stroke-width': Math.max(0.16, baseVB.w * 0.0018)
          }));
        }
      }
    }

    // Comparison slider logic
    var cmpSlider = document.getElementById('compare-slider');
    var cmpPct = document.getElementById('compare-pct');
    var cmpDivider = document.getElementById('compare-divider');
    var illuBadge = document.getElementById('illu-badge');

    function setComparePct(pct) {
      var v = Math.max(0, Math.min(100, Number(pct) || 0));
      currentComparePct = v;
      if (cmpSlider) cmpSlider.value = String(v);
      if (cmpPct) cmpPct.textContent = v + ' %';
      syncCompareClip();
      if (cmpDivider) {
        if (v > 0 && v < 100) {
          cmpDivider.style.display = '';
          cmpDivider.style.left = v + '%';
        } else {
          cmpDivider.style.display = 'none';
        }
      }
      if (illuBadge) {
        illuBadge.style.display = v > 0 ? '' : 'none';
      }
    }
    applyViewBox();
    setComparePct(0);
    window.addEventListener('resize', syncCompareClip);

    if (cmpSlider) {
      cmpSlider.addEventListener('input', function() { setComparePct(cmpSlider.value); });
    }
    var b0 = document.getElementById('btn-cmp-0');
    var b50 = document.getElementById('btn-cmp-50');
    var b100 = document.getElementById('btn-cmp-100');
    if (b0) b0.addEventListener('click', function() { setComparePct(0); });
    if (b50) b50.addEventListener('click', function() { setComparePct(50); });
    if (b100) b100.addEventListener('click', function() { setComparePct(100); });

    var b3d = document.getElementById('btn-3d-iso');
    var show3d = false;
    if (b3d && gIso) {
      b3d.addEventListener('click', function() {
        show3d = !show3d;
        gIso.style.display = show3d ? '' : 'none';
        b3d.classList.toggle('sv-btn-active', show3d);
      });
    }

    // Pan & zoom controls
    function zoomBy(factor) {
      var cx = vb.x + vb.w * 0.5;
      var cy = vb.y + vb.h * 0.5;
      vb.w *= factor;
      vb.h *= factor;
      vb.x = cx - vb.w * 0.5;
      vb.y = cy - vb.h * 0.5;
      applyViewBox();
    }
    var bIn = document.getElementById('btn-zoom-in');
    var bOut = document.getElementById('btn-zoom-out');
    var bRes = document.getElementById('btn-zoom-reset');
    if (bIn) bIn.addEventListener('click', function() { zoomBy(0.75); });
    if (bOut) bOut.addEventListener('click', function() { zoomBy(1.33); });
    if (bRes) bRes.addEventListener('click', function() {
      vb = { x: baseVB.x, y: baseVB.y, w: baseVB.w, h: baseVB.h };
      applyViewBox();
    });

    // "Vad gäller här?" click-to-inspect
    function findMotivesFor(items) {
      if (!DATA.motives || !DATA.motives.length) return [];
      var seen = {};
      var matched = [];
      for (var mi = 0; mi < DATA.motives.length; mi++) {
        var sec = DATA.motives[mi];
        var hit = false;
        for (var li = 0; li < (sec.links || []).length; li++) {
          var lnk = sec.links[li];
          for (var ii = 0; ii < items.length; ii++) {
            var it = items[ii];
            if ((it.katalogUuid && lnk.katalogUuid === it.katalogUuid) ||
                (it.bestammelsekod && lnk.bestammelsekod === it.bestammelsekod) ||
                (it.beteckning && lnk.beteckning === it.beteckning)) {
              hit = true;
              break;
            }
          }
          if (hit) break;
        }
        if (hit && !seen[sec.sectionId]) {
          seen[sec.sectionId] = true;
          matched.push(sec);
        }
      }
      return matched;
    }

    function inspectWorldPoint(wx, wy) {
      var markerG = document.getElementById('layer-click-marker');
      if (markerG) {
        markerG.innerHTML = '';
        markerG.appendChild(svgEl('circle', {
          cx: wx,
          cy: -wy,
          r: Math.max(1.2, baseVB.w * 0.012),
          fill: 'none',
          stroke: '#2E6B55',
          'stroke-width': Math.max(0.35, baseVB.w * 0.004)
        }));
      }

      var hitAnv = DATA.anvItems.filter(function(a) {
        return a.polys.some(function(p) { return ptInPoly(wx, wy, p); });
      });
      var hitEg = DATA.egYtaItems.filter(function(e) {
        return e.polys.some(function(p) { return ptInPoly(wx, wy, p); });
      });
      var tol = Math.max(2.0, baseVB.w * 0.025);
      var hitLin = DATA.egLinjeItems.filter(function(l) {
        return l.lines.some(function(ln) {
          for (var i = 0; i < ln.length - 1; i++) {
            if (ptSegDist(wx, wy, ln[i][0], ln[i][1], ln[i + 1][0], ln[i + 1][1]) <= tol) return true;
          }
          return false;
        });
      });
      var hitPt = DATA.egPunktItems.filter(function(p) {
        return Math.hypot(wx - p.pt[0], wy - p.pt[1]) <= tol;
      });
      var hitAdm = DATA.admItems.filter(function(a) {
        return a.gallerHela || a.polys.some(function(p) { return ptInPoly(wx, wy, p); });
      });

      var allMatched = [].concat(hitAnv, hitEg, hitLin, hitPt, hitAdm);
      var motives = findMotivesFor(allMatched);
      var panel = document.getElementById('inspect-panel');
      if (!panel) return;

      var html = '<div class="mono" style="font-size:12px;margin-bottom:10px">Koordinat: E ' + Math.round(wx) + ' \u00b7 N ' + Math.round(wy) + '</div>';
      if (allMatched.length === 0) {
        html += '<div class="sv-card"><strong>Utanför bestämmelse</strong><p style="margin:4px 0 0 0">Inga planbestämmelser träffade denna punkt.</p></div>';
      } else {
        for (var i = 0; i < hitAnv.length; i++) {
          var a = hitAnv[i];
          var vLabel = (a.vMin != null || a.vMax != null)
            ? ' \u00b7 Nivå ' + (a.vMin != null ? a.vMin : '-\u221e') + '..' + (a.vMax != null ? a.vMax : '+\u221e') + ' m'
            : '';
          html += '<div class="sv-card sv-card-tegel"><span class="sv-pill">' + esc(a.beteckning) + '</span><strong>' + esc(a.anvandningsform || 'Användning') + esc(vLabel) + '</strong><p style="margin:6px 0 0 0">' + esc(a.formulering) + '</p></div>';
        }
        for (var j = 0; j < hitEg.length; j++) {
          var e = hitEg[j];
          html += '<div class="sv-card"><span class="sv-pill">' + esc(e.beteckning || e.symbolTyp || 'Eg') + '</span><strong>' + esc(e.kategori || 'Egenskapsbestämmelse') + '</strong><p style="margin:6px 0 0 0">' + esc(e.formulering) + '</p></div>';
        }
        for (var k = 0; k < hitLin.length; k++) {
          var l = hitLin[k];
          html += '<div class="sv-card"><span class="sv-pill">' + esc(l.beteckning || 'Linje') + '</span><strong>Egenskapslinje</strong><p style="margin:6px 0 0 0">' + esc(l.formulering) + '</p></div>';
        }
        for (var m = 0; m < hitPt.length; m++) {
          var pt = hitPt[m];
          html += '<div class="sv-card"><span class="sv-pill">' + esc(pt.beteckning || 'Punkt') + '</span><strong>Egenskapspunkt</strong><p style="margin:6px 0 0 0">' + esc(pt.formulering) + '</p></div>';
        }
        for (var n = 0; n < hitAdm.length; n++) {
          var adm = hitAdm[n];
          html += '<div class="sv-card sv-card-oliv"><span class="sv-pill">' + esc(adm.beteckning || 'Adm') + '</span><strong>Administrativ bestämmelse</strong><p style="margin:6px 0 0 0">' + esc(adm.formulering) + '</p></div>';
        }
        if (motives.length > 0) {
          html += '<h3 class="sv-sec-head" style="margin-top:14px">Motiv ur planbeskrivningen</h3>';
          for (var mi = 0; mi < motives.length; mi++) {
            var mv = motives[mi];
            html += '<div class="sv-card sv-card-oliv"><strong>' + esc(mv.heading) + '</strong><p style="margin:6px 0 0 0;font-size:13px">' + esc(mv.text.slice(0, 360)) + (mv.text.length > 360 ? '\u2026' : '') + '</p></div>';
          }
        }
      }
      panel.innerHTML = html;
    }

    if (mapSvg) {
      mapSvg.addEventListener('click', function(ev) {
        var rect = mapSvg.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) return;
        var sx = (ev.clientX - rect.left) / rect.width;
        var sy = (ev.clientY - rect.top) / rect.height;
        var wx = vb.x + sx * vb.w;
        var wy = -(vb.y + sy * vb.h);
        inspectWorldPoint(wx, wy);
      });
    }

    // 4. Render Cross-Sections
    var secCtrl = document.getElementById('section-controls');
    var secHost = document.getElementById('section-svg-host');
    function renderSection(idx) {
      if (!secHost) return;
      if (!DATA.sections || !DATA.sections.length) {
        secHost.innerHTML = '<div class="sv-card">Inga höjdsektioner definierade i denna export.</div>';
        return;
      }
      var sp = DATA.sections[idx] || DATA.sections[0];
      var w = 880, h = 320, padL = 48, padR = 24, padT = 26, padB = 34;
      var lenM = Math.max(1, sp.lengthM);
      var minZ = Math.floor(sp.minZ - 2);
      var maxZ = Math.ceil(sp.maxZ + 4);
      var spanZ = Math.max(4, maxZ - minZ);
      var sx = function(s) { return padL + (s / lenM) * (w - padL - padR); };
      var sy = function(z) { return h - padB - ((z - minZ) / spanZ) * (h - padT - padB); };

      var out = '<svg viewBox="0 0 ' + w + ' ' + h + '" style="width:100%;height:340px;display:block">';
      out += '<rect x="0" y="0" width="' + w + '" height="' + h + '" fill="#F8F9FA"/>';
      for (var gz = minZ; gz <= maxZ; gz += 5) {
        var yG = sy(gz);
        out += '<line x1="' + padL + '" y1="' + yG + '" x2="' + (w - padR) + '" y2="' + yG + '" stroke="#E2E6EA" stroke-width="1"/>';
        out += '<text x="' + (padL - 6) + '" y="' + yG + '" text-anchor="end" dominant-baseline="central" font-size="11" font-family="IBM Plex Mono, monospace" fill="#525C65">+' + gz + ' m</text>';
      }
      if (sp.groundSamples && sp.groundSamples.length > 1) {
        var gd = 'M ' + sx(sp.groundSamples[0].s) + ' ' + (h - padB);
        for (var gi = 0; gi < sp.groundSamples.length; gi++) {
          gd += ' L ' + sx(sp.groundSamples[gi].s) + ' ' + sy(sp.groundSamples[gi].z);
        }
        gd += ' L ' + sx(sp.groundSamples[sp.groundSamples.length - 1].s) + ' ' + (h - padB) + ' Z';
        out += '<path d="' + gd + '" fill="#EEF0F2" stroke="#525C65" stroke-width="1.5"/>';
      }
      for (var lsi = 0; lsi < sp.legalSpans.length; lsi++) {
        var ls = sp.legalSpans[lsi];
        var x0 = sx(ls.s0), x1 = sx(ls.s1);
        var yBot = sy(ls.baseZ), yTop = sy(ls.topZ);
        var rectTop = Math.min(yBot, yTop);
        var rectH = Math.max(2, Math.abs(yBot - yTop));
        if (ls.kind === 'byggratt' || ls.kind === 'korsmark' || ls.kind === 'under_mark') {
          var dash = ls.kind === 'under_mark' ? 'stroke-dasharray="4 3"' : '';
          out += '<rect x="' + x0 + '" y="' + rectTop + '" width="' + Math.max(2, x1 - x0) + '" height="' + rectH + '" fill="' + esc(ls.facadeHex || '#DCE6DF') + '" fill-opacity="0.72" stroke="#181A1C" stroke-width="1.5" ' + dash + '/>';
          out += '<text x="' + ((x0 + x1) * 0.5) + '" y="' + Math.max(14, rectTop - 6) + '" text-anchor="middle" font-size="11" font-weight="700" font-family="IBM Plex Mono, monospace" fill="#181A1C">' + esc(ls.beteckning) + (ls.hText ? ' (' + esc(ls.hText) + ')' : '') + '</text>';
        }
      }
      for (var bci = 0; bci < sp.buildingCuts.length; bci++) {
        var bc = sp.buildingCuts[bci];
        if (!bc.isExisting) continue;
        var bx0 = sx(bc.s0), bx1 = sx(bc.s1);
        var byBot = sy(bc.baseZ), byTop = sy(bc.topZ);
        out += '<rect x="' + bx0 + '" y="' + Math.min(byBot, byTop) + '" width="' + Math.max(2, bx1 - bx0) + '" height="' + Math.max(2, Math.abs(byBot - byTop)) + '" fill="#E2E6EA" fill-opacity="0.85" stroke="#525C65" stroke-width="1"/>';
      }
      out += '<text x="' + padL + '" y="' + (h - 10) + '" font-size="13" font-weight="700" fill="#181A1C">' + esc(sp.labelA) + '</text>';
      out += '<text x="' + (w - padR) + '" y="' + (h - 10) + '" text-anchor="end" font-size="13" font-weight="700" fill="#181A1C">' + esc(sp.labelB) + ' (' + esc(sp.lengthM) + ' m \u00b7 ' + esc(sp.hojdSystem) + ')</text>';
      out += '</svg>';
      secHost.innerHTML = out;
    }
    if (secCtrl && DATA.sections && DATA.sections.length) {
      for (var si2 = 0; si2 < DATA.sections.length; si2++) {
        (function(idx, lbl) {
          var bSec = document.createElement('button');
          bSec.type = 'button';
          bSec.className = 'sv-btn' + (idx === 0 ? ' sv-btn-active' : '');
          bSec.textContent = lbl;
          bSec.addEventListener('click', function() {
            var all = secCtrl.querySelectorAll('.sv-btn');
            for (var k = 0; k < all.length; k++) all[k].classList.toggle('sv-btn-active', all[k] === bSec);
            renderSection(idx);
          });
          secCtrl.appendChild(bSec);
        })(si2, DATA.sections[si2].label || ('Sektion ' + (si2 + 1)));
      }
    }
    renderSection(0);

    // 5. Render Sun Study Shadows + Soltimmeskarta
    var dateSel = document.getElementById('sun-date-select');
    var hrSlider = document.getElementById('sun-hour-slider');
    var hrReadout = document.getElementById('sun-time-readout');
    var sunInfo = document.getElementById('sun-info-line');
    var sunSvg = document.getElementById('sun-shadow-svg');

    if (dateSel && DATA.sunSnapshots) {
      for (var dsi = 0; dsi < DATA.sunSnapshots.length; dsi++) {
        var opt = document.createElement('option');
        opt.value = String(dsi);
        opt.textContent = DATA.sunSnapshots[dsi].label;
        if (DATA.sunSnapshots[dsi].dateIso.indexOf('-06-21') !== -1) opt.selected = true;
        dateSel.appendChild(opt);
      }
    }

    function renderSunSnapshot() {
      if (!sunSvg || !DATA.sunSnapshots || !DATA.sunSnapshots.length) return;
      var dIdx = dateSel ? Number(dateSel.value || 0) : 0;
      var hIdx = hrSlider ? Number(hrSlider.value || 1) : 1;
      var snap = DATA.sunSnapshots[dIdx] || DATA.sunSnapshots[0];
      var slot = snap.slots[hIdx] || snap.slots[0];
      if (hrReadout) hrReadout.textContent = slot.hourLabel;
      if (sunInfo) {
        sunInfo.textContent = slot.aboveHorizon
          ? ('Kl ' + slot.hourLabel + ' \u00b7 Solhöjd ' + slot.solhojd + '\u00b0 \u00b7 Azimut ' + slot.azimut + '\u00b0')
          : ('Kl ' + slot.hourLabel + ' \u00b7 Sol under horisonten');
      }
      sunSvg.setAttribute('viewBox', baseVB.x + ' ' + baseVB.y + ' ' + baseVB.w + ' ' + baseVB.h);
      sunSvg.innerHTML = '';
      sunSvg.appendChild(svgEl('rect', { x: baseVB.x - 500, y: baseVB.y - 500, width: baseVB.w + 1000, height: baseVB.h + 1000, fill: '#F8F9FA' }));
      for (var i = 0; i < (slot.existingShadow || []).length; i++) {
        sunSvg.appendChild(svgEl('path', { d: polyToPath(slot.existingShadow[i]), fill: '#9ca3af', 'fill-opacity': 0.5, 'fill-rule': 'evenodd' }));
      }
      for (var j = 0; j < (slot.additionalShadow || []).length; j++) {
        sunSvg.appendChild(svgEl('path', { d: polyToPath(slot.additionalShadow[j]), fill: '#7c3aed', 'fill-opacity': 0.5, 'fill-rule': 'evenodd' }));
      }
      for (var vi = 0; vi < DATA.volumes3d.length; vi++) {
        var v = DATA.volumes3d[vi];
        if (v.partType !== 'facade' && v.partType !== 'korsmark_accessory') continue;
        for (var pi = 0; pi < v.polys.length; pi++) {
          sunSvg.appendChild(svgEl('path', {
            d: polyToPath(v.polys[pi]),
            fill: '#DCE6DF',
            stroke: '#181A1C',
            'stroke-width': Math.max(0.18, baseVB.w * 0.002)
          }));
        }
      }
      for (var pl = 0; pl < DATA.planPolys.length; pl++) {
        sunSvg.appendChild(svgEl('path', {
          d: polyToPath(DATA.planPolys[pl]),
          fill: 'none',
          stroke: '#181A1C',
          'stroke-width': Math.max(0.35, baseVB.w * 0.004),
          'stroke-dasharray': '3,1.2'
        }));
      }
    }
    if (dateSel) dateSel.addEventListener('change', renderSunSnapshot);
    if (hrSlider) hrSlider.addEventListener('input', renderSunSnapshot);
    renderSunSnapshot();

    // Soltimmeskarta SVG
    var shSvg = document.getElementById('sun-hours-svg');
    var shReadout = document.getElementById('sun-hours-readout');
    if (shSvg && DATA.sunHours && DATA.sunHours.cols > 0) {
      var sh = DATA.sunHours;
      shSvg.setAttribute('viewBox', baseVB.x + ' ' + baseVB.y + ' ' + baseVB.w + ' ' + baseVB.h);
      var colorForH = function(h) {
        if (h < 2) return '#3b5882';
        if (h < 3.5) return '#658cae';
        if (h < 5) return '#a5aa8c';
        if (h < 6.5) return '#e3b748';
        if (h < 8) return '#f0ca54';
        return '#fbe57a';
      };
      for (var r = 0; r < sh.rows; r++) {
        var wyTop = sh.bbox[1] + (r + 1) * sh.stepM;
        for (var c = 0; c < sh.cols; c++) {
          var hVal = sh.cells[r * sh.cols + c];
          if (hVal < 0) continue;
          var wxLeft = sh.bbox[0] + c * sh.stepM;
          var rect = svgEl('rect', {
            x: wxLeft,
            y: -wyTop,
            width: sh.stepM + 0.05,
            height: sh.stepM + 0.05,
            fill: colorForH(hVal),
            'data-hours': String(hVal)
          });
          shSvg.appendChild(rect);
        }
      }
      for (var vi2 = 0; vi2 < DATA.volumes3d.length; vi2++) {
        var v2 = DATA.volumes3d[vi2];
        if (v2.partType !== 'facade' && v2.partType !== 'korsmark_accessory') continue;
        for (var pi2 = 0; pi2 < v2.polys.length; pi2++) {
          shSvg.appendChild(svgEl('path', {
            d: polyToPath(v2.polys[pi2]),
            fill: '#EEF0F2',
            stroke: '#181A1C',
            'stroke-width': Math.max(0.2, baseVB.w * 0.0022)
          }));
        }
      }
      for (var pl3 = 0; pl3 < DATA.planPolys.length; pl3++) {
        shSvg.appendChild(svgEl('path', {
          d: polyToPath(DATA.planPolys[pl3]),
          fill: 'none',
          stroke: '#181A1C',
          'stroke-width': Math.max(0.35, baseVB.w * 0.004),
          'stroke-dasharray': '3,1.2'
        }));
      }
      shSvg.addEventListener('click', function(ev) {
        var target = ev.target;
        var hrs = target && target.getAttribute ? target.getAttribute('data-hours') : null;
        if (shReadout && hrs !== null) {
          shReadout.textContent = 'Vald punkt: ' + hrs.replace('.', ',') + ' h direkt solljus (' + (Number(hrs) >= 5 ? 'uppfyller Boverkets \u2265 5 h riktvärde' : 'under 5 h riktvärde') + ').';
        }
      });
    } else if (shReadout) {
      shReadout.textContent = 'Ingen friyta inom planområdet att beräkna soltimmeskarta för.';
    }
  })();
  </script>
</body>
</html>`;
}
