/**
 * Payload builder, fallback key-figures computation, and HTML/JSON/geometry helpers
 * for Samrådsvy HTML export.
 */

import type { Polygon as PcPolygon } from 'polygon-clipping';
import { CATALOG_ATTRIBUTION } from '../../engine/catalog';
import { getProfile, resolveFillColor } from '../../engine/colors';
import {
  build3dEnvelope,
  extractPolygons2D,
  polygonArea2D,
  representativePoint2D,
  type Envelope3DResult,
} from '../../engine/envelope3d';
import {
  generateIllustrationsplan,
  ILLUSTRATION_STYLES,
  NON_BINDING_BANNER,
  type IllustrationStyleId,
} from '../../engine/illustration';
import { computePlanRawBounds } from '../../engine/layout';
import { computeVectorShadows, extractGkBuildingFeatures } from '../../engine/shadows';
import {
  computePlanCentroid,
  computeSolarPositionStockholm,
  SOL_DATE_PRESETS,
  SOL_DEFAULT_HOURS,
} from '../../engine/sol';
import { computeSunHoursGrid, type SunHoursGridResult } from '../../engine/sunHours';
import { formatera } from '../../engine/tal';
import type { EngineFeature, EngineGeometry, PlanProject } from '../../engine/types';
import type {
  SamradsvyExportOptions,
  SamradsvyKeyFigures,
  SamradsvyUsageBreakdown,
} from './types';

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeJsonEmbed(data: unknown): string {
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

export interface SamradsvyBuiltModel {
  readonly crs: string;
  readonly plannamn: string;
  readonly kommun: string;
  readonly dnr: string;
  readonly skede: string;
  readonly keyFigures: SamradsvyKeyFigures;
  readonly sunHoursGrid: SunHoursGridResult;
  readonly sectionCount: number;
  readonly usageRowsHtml: string;
  readonly affectedRowsHtml: string;
  readonly provRowsHtml: string;
  readonly jsonString: string;
}

export function buildSamradsvyModel(opts: SamradsvyExportOptions): SamradsvyBuiltModel {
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

  return {
    crs,
    plannamn,
    kommun,
    dnr,
    skede,
    keyFigures,
    sunHoursGrid,
    sectionCount: sectionProfiles.length,
    usageRowsHtml,
    affectedRowsHtml,
    provRowsHtml,
    jsonString: safeJsonEmbed(payload),
  };
}
