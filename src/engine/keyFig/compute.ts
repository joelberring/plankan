import { type Polygon as PcPolygon } from 'polygon-clipping';
import { CATALOG_ATTRIBUTION } from '../catalog';
import {
  BUILDABLE_KVARTERSMARK_CODES,
  build3dEnvelope,
  differencePolygons,
  extractPolygons2D,
  intersectPolygons,
  multiPolygonArea2D,
  parseEProvisionLimit,
  representativePoint2D,
  unionPolygons,
} from '../envelope3d';
import type { FeatureProperties } from '../types';
import { computeAffectedProperties } from './affectedProperties';
import { pointInPolygons } from './geom2d';
import {
  finiteOrZero,
  inferAnvandningsform,
  isGreenUsage,
  type KeyFiguresInputLayers,
  type KeyFiguresOptions,
  type PlanKeyFiguresReport,
  propStr,
  roundDecimals,
  type UsageAreaBreakdown,
} from './types';

export function computePlanKeyFigures(
  layers: KeyFiguresInputLayers,
  opts?: KeyFiguresOptions,
): PlanKeyFiguresReport {
  const floorHeightM =
    opts?.floorHeightM !== undefined && Number.isFinite(opts.floorHeightM) && opts.floorHeightM > 0
      ? opts.floorHeightM
      : 3.0;
  const apartmentSizeM2 =
    opts?.apartmentSizeM2 !== undefined &&
    Number.isFinite(opts.apartmentSizeM2) &&
    opts.apartmentSizeM2 > 0
      ? opts.apartmentSizeM2
      : 70;
  const adjacentBufferM =
    opts?.adjacentBufferM !== undefined && Number.isFinite(opts.adjacentBufferM)
      ? Math.max(0, opts.adjacentBufferM)
      : 25;

  const planPolys = unionPolygons(
    layers.planomrade.flatMap((f) => extractPolygons2D(f.geometry)),
  );
  const allAnvPolys = layers.anvandningsomrade.flatMap((f) => extractPolygons2D(f.geometry));
  const rawPlanAreaM2 = finiteOrZero(multiPolygonArea2D(planPolys));
  const effectivePlanPolys = planPolys.length > 0 ? planPolys : unionPolygons(allAnvPolys);
  const planAreaM2 =
    rawPlanAreaM2 > 0 ? rawPlanAreaM2 : finiteOrZero(multiPolygonArea2D(effectivePlanPolys));
  const planAreaHa = planAreaM2 > 0 ? planAreaM2 / 10000 : 0;

  let kvartersmarkM2 = 0;
  let allmanPlatsM2 = 0;
  let vattenomradeM2 = 0;
  let greenAreaM2 = 0;

  const anvItems: Array<{
    readonly uuid: string;
    readonly beteckning: string;
    readonly primar: string;
    readonly form: string;
    readonly polys: PcPolygon[];
    readonly props: FeatureProperties;
  }> = [];

  const usageMap = new Map<string, { beteckning: string; anvandningsform: string; areaM2: number }>();

  for (const feat of layers.anvandningsomrade) {
    const polys = extractPolygons2D(feat.geometry);
    if (polys.length === 0) continue;
    const area = finiteOrZero(multiPolygonArea2D(polys));
    if (area <= 0) continue;
    const primar = propStr(feat.properties, 'primar_beteckning') || propStr(feat.properties, 'beteckning');
    const beteckning = propStr(feat.properties, 'kombinerad_beteckning') || primar || '?';
    const form = inferAnvandningsform(feat.properties, primar || beteckning);
    const uuid = propStr(feat.properties, 'objekt_uuid');

    anvItems.push({ uuid, beteckning, primar: primar || beteckning, form, polys, props: feat.properties });

    if (form === 'Allmän plats') allmanPlatsM2 += area;
    else if (form === 'Vattenområde') vattenomradeM2 += area;
    else kvartersmarkM2 += area;

    if (isGreenUsage(beteckning, form)) {
      greenAreaM2 += area;
    }

    const key = `${beteckning}\0${form}`;
    const prev = usageMap.get(key);
    if (prev) {
      prev.areaM2 += area;
    } else {
      usageMap.set(key, { beteckning, anvandningsform: form, areaM2: area });
    }
  }

  const denomArea = planAreaM2 > 0 ? planAreaM2 : kvartersmarkM2 + allmanPlatsM2 + vattenomradeM2;
  const usageBreakdown: UsageAreaBreakdown[] = Array.from(usageMap.values())
    .map((u) => ({
      beteckning: u.beteckning,
      anvandningsform: u.anvandningsform,
      areaM2: roundDecimals(u.areaM2, 1),
      areaHa: roundDecimals(u.areaM2 / 10000, 4),
      sharePct: denomArea > 0 ? roundDecimals((u.areaM2 / denomArea) * 100, 1) : 0,
    }))
    .sort((a, b) => b.areaM2 - a.areaM2 || a.beteckning.localeCompare(b.beteckning, 'sv'));

  // Extract prickmark, korsmark, under_mark, and e-BTA caps
  const prickEntries: Array<{ polys: PcPolygon[]; props: FeatureProperties }> = [];
  const korsEntries: Array<{ polys: PcPolygon[]; props: FeatureProperties }> = [];
  const underEntries: Array<{ polys: PcPolygon[]; props: FeatureProperties }> = [];
  const eBtaCaps: Array<{ polys: PcPolygon[]; val: number; kind: string }> = [];

  for (const ef of layers.egenskapsomrade) {
    const polys = extractPolygons2D(ef.geometry);
    if (polys.length === 0) continue;
    const p = ef.properties;
    const sym = propStr(p, 'symbol_typ').toLowerCase();
    const bet = propStr(p, 'beteckning').toLowerCase();
    const kat = propStr(p, 'kategori').toLowerCase();
    const formLow = propStr(p, 'formulering').toLowerCase();

    if (
      sym === 'prickmark' ||
      formLow.includes('får inte uppföras') ||
      formLow.includes('inte förses med byggnad')
    ) {
      prickEntries.push({ polys, props: p });
    } else if (sym === 'korsmark' || formLow.includes('komplementbyggnad')) {
      korsEntries.push({ polys, props: p });
    } else if (
      sym === 'under_mark' ||
      sym === 'undermark' ||
      sym === 'ringmark' ||
      sym === 'byggnadsverk_under_mark' ||
      formLow.includes('byggnadsverk under mark')
    ) {
      underEntries.push({ polys, props: p });
    }

    if (bet.startsWith('e') || kat.includes('utnyttjandegrad') || formLow.includes('bruttoarea')) {
      const [val, kind] = parseEProvisionLimit(propStr(p, 'formulering'));
      if (val !== null && (kind === 'bta_m2' || kind === 'bta_pct')) {
        eBtaCaps.push({ polys, val, kind });
      }
    }
  }

  const prickUnion = unionPolygons(prickEntries.flatMap((e) => e.polys));
  const korsUnion = unionPolygons(korsEntries.flatMap((e) => e.polys));

  const prickmarkM2 = finiteOrZero(
    effectivePlanPolys.length > 0
      ? multiPolygonArea2D(intersectPolygons(prickUnion, effectivePlanPolys))
      : multiPolygonArea2D(prickUnion),
  );
  const korsmarkM2 = finiteOrZero(
    effectivePlanPolys.length > 0
      ? multiPolygonArea2D(intersectPolygons(korsUnion, effectivePlanPolys))
      : multiPolygonArea2D(korsUnion),
  );

  // Collect ground height points (same logic as envelope3d) to exclude underground layers
  const groundHeightPts: Array<{ x: number; y: number; z: number }> = [];
  for (const ptFeat of layers.egenskapspunkt ?? []) {
    if (propStr(ptFeat.properties, 'symbol_typ').toLowerCase() !== 'hojd_rh2000') continue;
    const rawVal = ptFeat.properties.varde_numeriskt;
    const numVal = rawVal !== null && rawVal !== undefined ? Number(rawVal) : NaN;
    if (!Number.isFinite(numVal) || ptFeat.geometry?.type !== 'Point') continue;
    groundHeightPts.push({
      x: ptFeat.geometry.coordinates[0],
      y: ptFeat.geometry.coordinates[1],
      z: numVal,
    });
  }
  if (groundHeightPts.length === 0) {
    for (const hFeat of opts?.gkHojdkurvor ?? []) {
      const rawZ =
        hFeat.properties.hojd_m ??
        hFeat.properties.z ??
        hFeat.properties.elevation ??
        hFeat.properties.HOJD ??
        hFeat.properties.hojd;
      const numZ = rawZ !== null && rawZ !== undefined ? Number(rawZ) : NaN;
      const g = hFeat.geometry;
      if (!g) continue;
      if (g.type === 'Point') {
        const c: readonly number[] = g.coordinates;
        const z = c.length >= 3 && Number.isFinite(c[2]) ? c[2] : numZ;
        if (Number.isFinite(z)) groundHeightPts.push({ x: c[0], y: c[1], z });
      } else if (g.type === 'LineString' && g.coordinates.length > 0) {
        const mid: readonly number[] = g.coordinates[Math.floor(g.coordinates.length / 2)];
        const z = mid.length >= 3 && Number.isFinite(mid[2]) ? mid[2] : numZ;
        if (Number.isFinite(z)) groundHeightPts.push({ x: mid[0], y: mid[1], z });
      } else if (g.type === 'MultiLineString') {
        for (const line of g.coordinates) {
          if (line.length === 0) continue;
          const mid: readonly number[] = line[Math.floor(line.length / 2)];
          const z = mid.length >= 3 && Number.isFinite(mid[2]) ? mid[2] : numZ;
          if (Number.isFinite(z)) groundHeightPts.push({ x: mid[0], y: mid[1], z });
        }
      }
    }
  }

  const resolveZoneGroundZ = (poly: PcPolygon): number => {
    if (groundHeightPts.length === 0) return 0.0;
    const insideVals = groundHeightPts
      .filter((hp) => pointInPolygons(hp.x, hp.y, [poly]))
      .map((hp) => hp.z);
    if (insideVals.length > 0) {
      return insideVals.reduce((s, v) => s + v, 0) / insideVals.length;
    }
    const [cx, cy] = representativePoint2D(poly);
    let bestZ = groundHeightPts[0].z;
    let bestD = Infinity;
    for (const hp of groundHeightPts) {
      const d = Math.hypot(hp.x - cx, hp.y - cy);
      if (d < bestD) {
        bestD = d;
        bestZ = hp.z;
      }
    }
    return bestZ;
  };

  const parseOptVert = (val: unknown): number | null => {
    if (val === null || val === undefined || typeof val === 'boolean') return null;
    if (typeof val === 'string' && val.trim() === '') return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  };

  const vertRangesOverlap = (propsA: FeatureProperties, propsB: FeatureProperties): boolean => {
    const minA = parseOptVert(propsA.vertikal_avgransning_min);
    const maxA = parseOptVert(propsA.vertikal_avgransning_max);
    const minB = parseOptVert(propsB.vertikal_avgransning_min);
    const maxB = parseOptVert(propsB.vertikal_avgransning_max);
    if ((minA === null && maxA === null) || (minB === null && maxB === null)) return true;
    const loA = minA ?? -Infinity;
    const hiA = maxA ?? Infinity;
    const loB = minB ?? -Infinity;
    const hiB = maxB ?? Infinity;
    if (loA > hiA || loB > hiB) return true;
    return !(hiA <= loB || hiB <= loA);
  };

  const buildableZonePolys: PcPolygon[] = [];
  for (const anv of anvItems) {
    const baseCode = anv.primar.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();
    if (anv.form === 'Allmän plats' || anv.form === 'Vattenområde') continue;
    if (anv.form !== 'Kvartersmark' && !BUILDABLE_KVARTERSMARK_CODES.has(baseCode)) continue;

    // Exclude underground anvandningsomrade layers (vertikal_avgransning_max <= groundZ, matching envelope3d)
    const vMax = parseOptVert(anv.props.vertikal_avgransning_max);
    const zoneGroundZ = resolveZoneGroundZ(anv.polys[0]);
    if (vMax !== null && vMax <= zoneGroundZ) continue;

    const zoneExclusions = unionPolygons([
      ...prickEntries.filter((e) => vertRangesOverlap(anv.props, e.props)).flatMap((e) => e.polys),
      ...korsEntries.filter((e) => vertRangesOverlap(anv.props, e.props)).flatMap((e) => e.polys),
      ...underEntries.filter((e) => vertRangesOverlap(anv.props, e.props)).flatMap((e) => e.polys),
    ]);
    const bZones = differencePolygons(anv.polys, zoneExclusions);
    buildableZonePolys.push(...bZones);
  }
  const buildableAreaM2 = finiteOrZero(multiPolygonArea2D(unionPolygons(buildableZonePolys)));

  // Run 3D envelope to obtain BYA, height, and volume
  const envelope = build3dEnvelope(
    {
      planomrade: layers.planomrade,
      anvandningsomrade: layers.anvandningsomrade,
      egenskapsomrade: layers.egenskapsomrade,
      egenskapspunkt: layers.egenskapspunkt,
      grundkarta_hojd: opts?.gkHojdkurvor,
    },
    {
      defaultFloorHeightM: floorHeightM,
      includeGables: true,
      includeUnderMark: false,
    },
  );

  let estimatedBtaM2 = 0;
  let residentialBtaM2 = 0;
  const anvByUuid = new Map<string, { beteckning: string; primar: string; areaM2: number; polys: PcPolygon[] }>();
  for (const item of anvItems) {
    if (item.uuid) {
      anvByUuid.set(item.uuid, {
        beteckning: item.beteckning,
        primar: item.primar,
        areaM2: multiPolygonArea2D(item.polys),
        polys: item.polys,
      });
    }
  }

  for (const feat of envelope.features) {
    if (feat.properties.part_type !== 'facade') continue;
    const fpArea = Number(feat.properties.footprint_area_m2 ?? 0);
    if (!Number.isFinite(fpArea) || fpArea <= 0) continue;

    const hBasis = String(feat.properties.height_basis ?? '');
    const topZ = Number(feat.properties.top_z_m ?? 0);
    const baseZ = Number(feat.properties.base_z_m ?? 0);
    const rawH = Number.isFinite(topZ) && Number.isFinite(baseZ) ? topZ - baseZ : 0;
    const facadeH = Math.max(floorHeightM, rawH);
    const floors =
      hBasis === 'vaningar'
        ? Math.max(1, Math.round(facadeH / floorHeightM))
        : Math.max(1, Math.floor((facadeH + 0.1) / floorHeightM));

    let zoneBta = fpArea * floors;
    const srcAnv = anvByUuid.get(String(feat.properties.source_anvandning_uuid ?? ''));
    if (srcAnv) {
      for (const cap of eBtaCaps) {
        if (multiPolygonArea2D(intersectPolygons(srcAnv.polys, cap.polys)) > 1e-2) {
          const capVal =
            cap.kind === 'bta_pct' ? srcAnv.areaM2 * (cap.val / 100.0) : cap.val;
          if (Number.isFinite(capVal) && capVal > 0 && capVal < zoneBta) {
            zoneBta = capVal;
          }
        }
      }
    }

    if (!Number.isFinite(zoneBta) || zoneBta < 0) continue;
    estimatedBtaM2 += zoneBta;

    const bet = String(feat.properties.primar_beteckning ?? '').trim().toUpperCase();
    const fullBet = (srcAnv?.beteckning ?? bet).toUpperCase();
    const baseLetters = fullBet.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#\s]+/g, '');
    if (baseLetters.includes('B')) {
      if (baseLetters === 'B') {
        residentialBtaM2 += zoneBta;
      } else {
        // Mixed use (e.g. BC): assume ground floor non-residential when > 1 floor
        const resShare = floors > 1 ? (floors - 1) / floors : 0.5;
        residentialBtaM2 += zoneBta * resShare;
      }
    }
  }

  const allowedByaM2 = roundDecimals(finiteOrZero(envelope.totalFootprintM2), 1);
  const roundedBtaM2 = roundDecimals(finiteOrZero(estimatedBtaM2), 1);
  const estimatedVolumeM3 = roundDecimals(finiteOrZero(envelope.totalVolumeM3), 1);
  const estimatedDwellingCount =
    Number.isFinite(residentialBtaM2) && residentialBtaM2 > 0
      ? Math.max(1, Math.round(residentialBtaM2 / apartmentSizeM2))
      : 0;

  const exploateringstalBta =
    planAreaM2 > 0 && kvartersmarkM2 > 0 ? roundDecimals(roundedBtaM2 / planAreaM2, 3) : null;
  const exploateringstalBya =
    planAreaM2 > 0 && kvartersmarkM2 > 0 ? roundDecimals(allowedByaM2 / planAreaM2, 3) : null;
  const greenSharePct =
    denomArea > 0 ? roundDecimals(Math.min(100, (greenAreaM2 / denomArea) * 100), 1) : 0;

  const affectedProperties = computeAffectedProperties(
    effectivePlanPolys,
    planAreaM2,
    anvItems,
    adjacentBufferM,
    opts,
  );

  return {
    planAreaM2: roundDecimals(planAreaM2, 1),
    planAreaHa: roundDecimals(planAreaHa, 4),
    kvartersmarkM2: roundDecimals(kvartersmarkM2, 1),
    allmanPlatsM2: roundDecimals(allmanPlatsM2, 1),
    vattenomradeM2: roundDecimals(vattenomradeM2, 1),
    usageBreakdown,
    buildableAreaM2: roundDecimals(buildableAreaM2, 1),
    allowedByaM2,
    estimatedBtaM2: roundedBtaM2,
    estimatedVolumeM3,
    estimatedDwellingCount,
    floorHeightM,
    apartmentSizeM2,
    exploateringstalBta,
    exploateringstalBya,
    greenSharePct,
    prickmarkM2: roundDecimals(prickmarkM2, 1),
    korsmarkM2: roundDecimals(korsmarkM2, 1),
    affectedProperties,
    attribution: CATALOG_ATTRIBUTION,
  };
}
