import type { Polygon as PcPolygon } from 'polygon-clipping';
import type { FeatureProperties } from '../types';
import {
  bufferPolygon2D,
  differencePolygons,
  extractPolygons2D,
  intersectPolygons,
  multiPolygonArea2D,
  polygonArea2D,
  stripZPolygon,
  unionPolygons,
} from './geom2d';
import { principalMrrFrame, shrinkToTargetArea } from './mrr';
import {
  collectGroundHeightPoints,
  getVerticalRange,
  parseEProvisionLimit,
  parseFProvisions,
  parseHProvisionHeight,
  parseSetbackM,
  resolveGroundZ,
  verticalBoundsOverlap,
  type VerticalRange,
} from './provisions';
import {
  buildCourtyardPulpettakWalls3d,
  buildFlatRoofCap3d,
  buildGableEndWalls3d,
  buildRoofFaces3d,
  resolveCourtyardRoofSpan,
} from './roof3d';
import {
  asMultiPolygonZ,
  BUILDABLE_KVARTERSMARK_CODES,
  type Build3dEnvelopeOptions,
  createUuid,
  DEFAULT_FALLBACK_HEIGHT_M,
  DEFAULT_FLOOR_HEIGHT_M,
  DEFAULT_KORSMARK_HEIGHT_M,
  DEFAULT_UNDER_MARK_DEPTH_M,
  type Envelope3DFeature,
  type Envelope3DResult,
  type EnvelopeInputLayers,
  type FProvisionStyle,
  roundDecimals,
} from './types';

function resolveZoneHeightAndRoof(
  footprint: PcPolygon,
  hProps: readonly FeatureProperties[],
  fStyle: FProvisionStyle,
  groundZ: number,
  defaultFloorHeightM: number,
  vRange?: VerticalRange,
): readonly [number, number, number, string, number, number] {
  const baseZ = vRange?.min ?? groundZ;
  const vMax = vRange?.max ?? null;

  let chosenH: number | null = null;
  let chosenBasis = 'default';
  let chosenAbs = false;

  for (const hp of hProps) {
    const [val, basis, isAbs] = parseHProvisionHeight(String(hp.formulering ?? ''));
    if (val === null) continue;
    if (chosenH === null) {
      chosenH = val;
      chosenBasis = basis;
      chosenAbs = isAbs;
    } else if (
      (basis === 'nockhojd' || basis === 'totalhojd') &&
      chosenBasis !== 'nockhojd' &&
      chosenBasis !== 'totalhojd'
    ) {
      chosenH = val;
      chosenBasis = basis;
      chosenAbs = isAbs;
    }
  }

  let pitch = fStyle.roofPitchDeg;
  if (fStyle.roofType === 'platt') pitch = 0.0;

  const spanHalfW =
    footprint.length > 1 && pitch > 0
      ? resolveCourtyardRoofSpan(footprint, fStyle.roofType)
      : principalMrrFrame(footprint).halfW;

  let rawRise = pitch > 0 ? Math.tan((pitch * Math.PI) / 180.0) * Math.max(spanHalfW, 0.5) : 0.0;
  rawRise = Math.min(rawRise, 8.0);

  let eavesZ: number;
  let ridgeZ: number;
  let basisOut = chosenBasis;

  if (chosenH === null) {
    if (vMax !== null && vMax > baseZ) {
      ridgeZ = Math.max(baseZ + 0.2, vMax);
      const span = ridgeZ - baseZ;
      const cappedRise = pitch > 0 ? Math.min(rawRise, span * 0.45) : 0.0;
      eavesZ = pitch > 0 ? Math.max(baseZ + Math.min(2.0, span * 0.5), ridgeZ - cappedRise) : ridgeZ;
      return [eavesZ, ridgeZ, Math.max(0.2, span), 'vertikal_avgransning', pitch, baseZ];
    }
    const maxHM = DEFAULT_FALLBACK_HEIGHT_M;
    ridgeZ = baseZ + maxHM;
    eavesZ = pitch > 0 ? Math.max(baseZ + 2.4, ridgeZ - rawRise) : ridgeZ;
    return [eavesZ, ridgeZ, maxHM, 'default', pitch, baseZ];
  }

  if (chosenBasis === 'vaningar') {
    const floors = Math.max(1.0, chosenH);
    const maxHM = floors * defaultFloorHeightM + (pitch > 0 ? 2.0 : 0.5);
    ridgeZ = baseZ + maxHM;
    eavesZ = baseZ + floors * defaultFloorHeightM;
  } else if (chosenBasis === 'byggnadshojd') {
    eavesZ = chosenAbs ? chosenH : baseZ + chosenH;
    if (eavesZ <= baseZ + 0.5) eavesZ = baseZ + Math.max(0.5, chosenH);
    ridgeZ = eavesZ + rawRise;
  } else {
    ridgeZ = chosenAbs ? chosenH : baseZ + chosenH;
    if (ridgeZ <= baseZ + 0.5) ridgeZ = baseZ + Math.max(0.5, chosenH);
    const rawSpan = Math.max(0.5, ridgeZ - baseZ);
    eavesZ = ridgeZ;
    if (pitch > 0) {
      const cappedRise = Math.min(rawRise, rawSpan * 0.45);
      eavesZ = Math.min(ridgeZ, Math.max(baseZ + 2.0, ridgeZ - cappedRise));
    }
  }

  if (vMax !== null && ridgeZ > vMax) {
    ridgeZ = Math.max(baseZ + 0.2, vMax);
    const span = ridgeZ - baseZ;
    if (pitch <= 0) {
      eavesZ = ridgeZ;
    } else {
      const cappedRise = Math.min(rawRise, span * 0.45);
      eavesZ = Math.min(ridgeZ, Math.max(baseZ + Math.min(2.0, span * 0.5), ridgeZ - cappedRise));
    }
    basisOut = `${chosenBasis}+vertikal_cap`;
  }

  const maxHM = Math.max(0.2, ridgeZ - baseZ);
  return [eavesZ, ridgeZ, maxHM, basisOut, pitch, baseZ];
}

function buildFSummary(fStyle: FProvisionStyle): string {
  if (fStyle.rawTexts.length > 0) {
    return fStyle.rawTexts.join(' | ');
  }
  return `${fStyle.roofType} (${Math.round(fStyle.roofPitchDeg)}°), ${fStyle.roofMaterial}, ${fStyle.facadeMaterial}`;
}

export function build3dEnvelope(
  layers: EnvelopeInputLayers,
  options: Build3dEnvelopeOptions = {},
): Envelope3DResult {
  const defaultFloorHeightM = options.defaultFloorHeightM ?? DEFAULT_FLOOR_HEIGHT_M;
  const includeGables = options.includeGables ?? true;
  const includeUnderMark = options.includeUnderMark ?? true;
  const defaultGroundZ = options.defaultGroundZ ?? 0.0;
  const makeUuid = options.idFactory ?? createUuid;

  const anvFeats = layers.anvandningsomrade ?? [];
  const egFeats = layers.egenskapsomrade ?? [];
  const heightPoints = collectGroundHeightPoints(layers);

  const prickEntries: Array<{ geom: PcPolygon[]; props: FeatureProperties }> = [];
  const korsEntries: Array<{ geom: PcPolygon[]; props: FeatureProperties; totalArea: number }> = [];
  const underEntries: Array<{ geom: PcPolygon[]; props: FeatureProperties }> = [];
  const hEntries: Array<{ geom: PcPolygon[]; props: FeatureProperties; totalArea: number }> = [];
  const eEntries: Array<{ geom: PcPolygon[]; props: FeatureProperties }> = [];
  const fEntries: Array<{ geom: PcPolygon[]; props: FeatureProperties }> = [];
  const setbackEntries: Array<{ geom: PcPolygon[]; props: FeatureProperties; distM: number }> = [];

  for (const ef of egFeats) {
    const polys = extractPolygons2D(ef.geometry);
    if (polys.length === 0) continue;
    const p = ef.properties;
    const sym = String(p.symbol_typ ?? '').trim().toLowerCase();
    const bet = String(p.beteckning ?? '').trim().toLowerCase();
    const kat = String(p.kategori ?? '').trim().toLowerCase();
    const form = String(p.formulering ?? '').trim();
    const formLow = form.toLowerCase();

    if (
      sym === 'prickmark' ||
      formLow.includes('får inte uppföras') ||
      formLow.includes('inte förses med byggnad')
    ) {
      prickEntries.push({ geom: polys, props: p });
    } else if (sym === 'korsmark' || formLow.includes('komplementbyggnad')) {
      korsEntries.push({ geom: polys, props: p, totalArea: multiPolygonArea2D(polys) });
    } else if (
      sym === 'under_mark' ||
      sym === 'undermark' ||
      sym === 'ringmark' ||
      sym === 'byggnadsverk_under_mark' ||
      formLow.includes('byggnadsverk under mark')
    ) {
      underEntries.push({ geom: polys, props: p });
    }

    if (
      bet.startsWith('e') ||
      kat.includes('utnyttjandegrad') ||
      formLow.includes('byggnadsarea') ||
      formLow.includes('bruttoarea')
    ) {
      eEntries.push({ geom: polys, props: p });
    }
    if (
      bet.startsWith('h') ||
      kat.includes('höjd') ||
      formLow.includes('våning') ||
      formLow.includes('nockhöjd') ||
      formLow.includes('totalhöjd') ||
      formLow.includes('byggnadshöjd')
    ) {
      hEntries.push({ geom: polys, props: p, totalArea: multiPolygonArea2D(polys) });
    }
    if (
      bet.startsWith('f') ||
      bet.startsWith('o') ||
      kat.includes('utformning') ||
      kat.includes('takvinkel')
    ) {
      fEntries.push({ geom: polys, props: p });
    }
    if (bet.startsWith('p') || kat.includes('placering')) {
      const sb = parseSetbackM(form);
      if (sb !== null && sb > 0) {
        setbackEntries.push({ geom: polys, props: p, distM: sb });
      }
    }
  }

  const features: Envelope3DFeature[] = [];
  let totalFootprintM2 = 0;
  let totalVolumeM3 = 0;

  for (const af of anvFeats) {
    const aprops = af.properties;
    const primarBet = String(aprops.primar_beteckning ?? aprops.beteckning ?? '').trim();
    const anvForm = String(aprops.anvandningsform ?? '').trim();
    const anvUuid = String(aprops.objekt_uuid ?? '');
    const baseCode = primarBet.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();

    if (anvForm !== 'Kvartersmark' && !BUILDABLE_KVARTERSMARK_CODES.has(baseCode)) continue;
    if (anvForm === 'Allmän plats' || anvForm === 'Vattenområde') continue;

    const anvPolys = extractPolygons2D(af.geometry);
    if (anvPolys.length === 0) continue;

    const vRange = getVerticalRange(aprops);
    const zoneSampleGroundZ = resolveGroundZ(anvPolys[0], heightPoints, defaultGroundZ);

    // Vertically delimited volume entirely at or below ground (e.g. underground garage -6..0 m):
    // emit ONLY `under_mark` so shadows.ts & sunHours.ts never treat it as an above-ground shadow-caster.
    if (vRange.max !== null && vRange.max <= zoneSampleGroundZ) {
      if (includeUnderMark) {
        for (const up of anvPolys) {
          const uArea = polygonArea2D(up);
          if (uArea <= 1e-3) continue;
          const groundZ = resolveGroundZ(up, heightPoints, defaultGroundZ);
          if (vRange.max > groundZ) continue;
          const baseZ =
            vRange.min !== null
              ? Math.min(vRange.min, vRange.max - 0.2)
              : vRange.max - DEFAULT_UNDER_MARK_DEPTH_M;
          const topZ = vRange.max;
          const extrusion = Math.max(0.2, topZ - baseZ);
          features.push({
            fid: null,
            geometry: asMultiPolygonZ([stripZPolygon(up, 0.0)]),
            properties: {
              objekt_uuid: makeUuid(),
              source_anvandning_uuid: anvUuid,
              primar_beteckning: primarBet,
              part_type: 'under_mark',
              base_z_m: roundDecimals(baseZ, 3),
              top_z_m: roundDecimals(topZ, 3),
              extrusion_m: roundDecimals(extrusion, 3),
              ground_z_rh2000: roundDecimals(groundZ, 3),
              max_height_m: roundDecimals(extrusion, 3),
              height_basis: 'under_mark',
              max_bya_m2: roundDecimals(uArea, 2),
              footprint_area_m2: roundDecimals(uArea, 2),
              roof_type: 'platt',
              roof_pitch_deg: 0.0,
              facade_color_hex: '#7A8C99',
              facade_material: 'underbyggnad / garage',
              roof_color_hex: '#6B7C88',
              roof_material: 'bjälklag',
              render_color_hex: '#7A8C99',
              opacity: 0.55,
              f_provisions_summary: `Underjordisk anläggning (${roundDecimals(baseZ, 1)}..${roundDecimals(topZ, 1)} m).`,
            },
          });
        }
      }
      continue;
    }

    const prickUnion = unionPolygons(
      prickEntries.filter((e) => verticalBoundsOverlap(aprops, e.props)).flatMap((e) => e.geom),
    );
    const matchingKorsEntries = korsEntries.filter((k) => verticalBoundsOverlap(aprops, k.props));
    const korsUnion = unionPolygons(matchingKorsEntries.flatMap((k) => k.geom));
    const underPolys = underEntries
      .filter((u) => verticalBoundsOverlap(aprops, u.props))
      .flatMap((u) => u.geom);
    const underUnion = unionPolygons(underPolys);
    const exclusionUnion = unionPolygons([...prickUnion, ...underUnion, ...korsUnion]);

    const parentArea = Math.max(multiPolygonArea2D(anvPolys), 1e-6);
    let buildableZones = differencePolygons(anvPolys, exclusionUnion);

    if (prickUnion.length === 0) {
      for (const sb of setbackEntries) {
        if (!verticalBoundsOverlap(aprops, sb.props)) continue;
        if (intersectPolygons(anvPolys, sb.geom).length > 0) {
          const inset = buildableZones.flatMap((p) => bufferPolygon2D(p, -sb.distM));
          if (inset.length > 0) buildableZones = inset;
        }
      }
    }

    const zoneELimits: Array<readonly [number, string]> = [];
    for (const ee of eEntries) {
      if (!verticalBoundsOverlap(aprops, ee.props)) continue;
      const inter = intersectPolygons(anvPolys, ee.geom);
      if (multiPolygonArea2D(inter) > 1e-3) {
        const [eVal, eKind] = parseEProvisionLimit(String(ee.props.formulering ?? ''));
        if (eVal !== null) zoneELimits.push([eVal, eKind]);
      }
    }

    const zoneHProps: FeatureProperties[] = [];
    for (const he of hEntries) {
      if (!verticalBoundsOverlap(aprops, he.props)) continue;
      if (multiPolygonArea2D(intersectPolygons(anvPolys, he.geom)) > 1e-3) {
        zoneHProps.push(he.props);
      }
    }

    const zoneFTexts: string[] = [];
    for (const fe of fEntries) {
      if (!verticalBoundsOverlap(aprops, fe.props)) continue;
      if (multiPolygonArea2D(intersectPolygons(anvPolys, fe.geom)) > 1e-3) {
        const ft = String(fe.props.formulering ?? '').trim();
        if (ft) zoneFTexts.push(ft);
      }
    }

    const fStyle = parseFProvisions(zoneFTexts, primarBet || 'B');
    const buildableTotalArea = multiPolygonArea2D(buildableZones);

    for (const bPoly of buildableZones) {
      const zoneArea = polygonArea2D(bPoly);
      if (zoneArea <= 1e-3) continue;
      const share = buildableTotalArea > 1e-6 ? zoneArea / buildableTotalArea : 1.0;

      const groundZ = resolveGroundZ(bPoly, heightPoints, defaultGroundZ);
      const [, , initialMaxHM] = resolveZoneHeightAndRoof(
        bPoly,
        zoneHProps,
        fStyle,
        groundZ,
        defaultFloorHeightM,
        vRange,
      );

      let maxByaM2: number | null = null;
      for (const [eVal, eKind] of zoneELimits) {
        let cap: number;
        if (eKind === 'bya_m2') {
          cap = eVal * share;
        } else if (eKind === 'bya_pct') {
          cap = parentArea * (eVal / 100.0) * share;
        } else if (eKind === 'bta_m2') {
          const estFloors = Math.max(1, Math.floor(initialMaxHM / defaultFloorHeightM));
          cap = (eVal / estFloors) * share;
        } else if (eKind === 'bta_pct') {
          const estFloors = Math.max(1, Math.floor(initialMaxHM / defaultFloorHeightM));
          cap = ((parentArea * (eVal / 100.0)) / estFloors) * share;
        } else {
          continue;
        }
        if (maxByaM2 === null || cap < maxByaM2) maxByaM2 = cap;
      }

      let finalPoly = bPoly;
      if (maxByaM2 !== null && polygonArea2D(finalPoly) > maxByaM2) {
        finalPoly = shrinkToTargetArea(finalPoly, maxByaM2);
      }

      const fpArea = polygonArea2D(finalPoly);
      if (fpArea <= 1e-3) continue;

      const [eavesZ, ridgeZ, maxHM, hBasis, pitch, baseZ] = resolveZoneHeightAndRoof(
        finalPoly,
        zoneHProps,
        fStyle,
        groundZ,
        defaultFloorHeightM,
        vRange,
      );

      const isFlatCap = fStyle.roofType === 'platt' || ridgeZ <= eavesZ + 1e-4;
      let capH = 0.0;
      let facadeTopZ = eavesZ;
      let facadeExtrusion = Math.max(0.2, eavesZ - baseZ);
      if (isFlatCap) {
        capH = Math.min(0.25, Math.max(0.05, (ridgeZ - baseZ) * 0.2));
        facadeTopZ = ridgeZ - capH;
        facadeExtrusion = Math.max(0.2, facadeTopZ - baseZ);
      }

      totalFootprintM2 += fpArea;
      totalVolumeM3 += fpArea * (facadeExtrusion + capH + 0.5 * Math.max(0.0, ridgeZ - eavesZ));

      const fSummary = buildFSummary(fStyle);
      const commonMeta = {
        source_anvandning_uuid: anvUuid,
        primar_beteckning: primarBet,
        ground_z_rh2000: roundDecimals(groundZ, 3),
        max_height_m: roundDecimals(maxHM, 3),
        height_basis: hBasis,
        max_bya_m2: maxByaM2 !== null ? roundDecimals(maxByaM2, 2) : roundDecimals(fpArea, 2),
        footprint_area_m2: roundDecimals(fpArea, 2),
        roof_type: fStyle.roofType,
        roof_pitch_deg: roundDecimals(pitch, 2),
        facade_color_hex: fStyle.facadeColorHex,
        facade_material: fStyle.facadeMaterial,
        roof_color_hex: fStyle.roofColorHex,
        roof_material: fStyle.roofMaterial,
        f_provisions_summary: fSummary,
      };

      // 1. Facade MultiPolygonZ (Z = 0.0 to avoid double elevation in 3D extrusion)
      const facadeGeom = asMultiPolygonZ([stripZPolygon(finalPoly, 0.0)]);
      features.push({
        fid: null,
        geometry: facadeGeom,
        properties: {
          ...commonMeta,
          objekt_uuid: makeUuid(),
          part_type: 'facade',
          base_z_m: roundDecimals(baseZ, 3),
          top_z_m: roundDecimals(facadeTopZ, 3),
          extrusion_m: roundDecimals(facadeExtrusion, 3),
          render_color_hex: fStyle.facadeColorHex,
          opacity: 1.0,
        },
      });

      // 2. Roof MultiPolygonZ
      if (isFlatCap) {
        const roofFaces = buildFlatRoofCap3d(finalPoly, facadeTopZ, ridgeZ);
        features.push({
          fid: null,
          geometry: asMultiPolygonZ(roofFaces),
          properties: {
            ...commonMeta,
            objekt_uuid: makeUuid(),
            part_type: 'roof',
            base_z_m: 0.0,
            top_z_m: roundDecimals(ridgeZ, 3),
            extrusion_m: 0.0,
            render_color_hex: fStyle.roofColorHex,
            opacity: 1.0,
          },
        });
      } else {
        const roofFaces = buildRoofFaces3d(finalPoly, fStyle.roofType, eavesZ, ridgeZ);
        features.push({
          fid: null,
          geometry: asMultiPolygonZ(roofFaces),
          properties: {
            ...commonMeta,
            objekt_uuid: makeUuid(),
            part_type: 'roof',
            base_z_m: 0.0,
            top_z_m: roundDecimals(ridgeZ, 3),
            extrusion_m: 0.0,
            render_color_hex: fStyle.roofColorHex,
            opacity: 1.0,
          },
        });

        if (
          includeGables &&
          (fStyle.roofType === 'sadeltak' ||
            (finalPoly.length > 1 && fStyle.roofType === 'pulpettak'))
        ) {
          const gableWalls =
            finalPoly.length > 1 && fStyle.roofType === 'pulpettak'
              ? buildCourtyardPulpettakWalls3d(finalPoly, eavesZ, ridgeZ)
              : buildGableEndWalls3d(finalPoly, eavesZ, ridgeZ);
          if (gableWalls.length > 0) {
            features.push({
              fid: null,
              geometry: asMultiPolygonZ(gableWalls),
              properties: {
                ...commonMeta,
                objekt_uuid: makeUuid(),
                part_type: 'gable',
                base_z_m: 0.0,
                top_z_m: roundDecimals(ridgeZ, 3),
                extrusion_m: 0.0,
                render_color_hex: fStyle.facadeColorHex,
                opacity: 1.0,
              },
            });
          }
        }
      }
    }

    // Korsmark accessory buildings (capped at DEFAULT_KORSMARK_HEIGHT_M unless explicit h-provision)
    for (const ke of matchingKorsEntries) {
      let kInter = intersectPolygons(ke.geom, anvPolys);
      if (prickUnion.length > 0) {
        kInter = differencePolygons(kInter, prickUnion);
      }
      for (const kp of kInter) {
        const kArea = polygonArea2D(kp);
        if (kArea <= 1e-3) continue;
        const groundZ = resolveGroundZ(kp, heightPoints, defaultGroundZ);
        const kBaseZ = vRange.min ?? groundZ;

        let kHeight = DEFAULT_KORSMARK_HEIGHT_M;
        let kBasis = 'default';
        for (const he of hEntries) {
          if (!verticalBoundsOverlap(aprops, he.props) || !verticalBoundsOverlap(ke.props, he.props)) {
            continue;
          }
          if (he.totalArea <= 1.2 * ke.totalArea) {
            const interArea = multiPolygonArea2D(intersectPolygons(he.geom, [kp]));
            if (interArea > 0.5 * kArea) {
              const [val, basis, isAbs] = parseHProvisionHeight(
                String(he.props.formulering ?? ''),
              );
              if (val !== null) {
                kBasis = basis;
                if (basis === 'vaningar') {
                  kHeight = Math.max(1.0, val) * defaultFloorHeightM;
                } else if (isAbs) {
                  kHeight = Math.max(0.5, val - kBaseZ);
                } else {
                  kHeight = Math.max(0.5, val);
                }
              }
              break;
            }
          }
        }
        if (vRange.max !== null && kBaseZ + kHeight > vRange.max) {
          kHeight = Math.max(0.2, vRange.max - kBaseZ);
        }

        totalFootprintM2 += kArea;
        totalVolumeM3 += kArea * kHeight;
        features.push({
          fid: null,
          geometry: asMultiPolygonZ([stripZPolygon(kp, 0.0)]),
          properties: {
            objekt_uuid: makeUuid(),
            source_anvandning_uuid: anvUuid,
            primar_beteckning: primarBet,
            part_type: 'korsmark_accessory',
            base_z_m: roundDecimals(kBaseZ, 3),
            top_z_m: roundDecimals(kBaseZ + kHeight, 3),
            extrusion_m: roundDecimals(kHeight, 3),
            ground_z_rh2000: roundDecimals(groundZ, 3),
            max_height_m: roundDecimals(kHeight, 3),
            height_basis: kBasis,
            max_bya_m2: roundDecimals(kArea, 2),
            footprint_area_m2: roundDecimals(kArea, 2),
            roof_type: 'platt',
            roof_pitch_deg: 0.0,
            facade_color_hex: '#D4CFC4',
            facade_material: 'komplementbyggnad',
            roof_color_hex: '#9FA3A7',
            roof_material: 'platt tak',
            render_color_hex: '#D4CFC4',
            opacity: 0.9,
            f_provisions_summary: 'Endast komplementbyggnad (korsmark)',
          },
        });
      }
    }

    // Under-mark volumes (garages / källarvåning)
    if (includeUnderMark && underPolys.length > 0) {
      const underZones = intersectPolygons(underPolys, anvPolys);
      for (const up of underZones) {
        const uArea = polygonArea2D(up);
        if (uArea <= 1e-3) continue;
        const groundZ = resolveGroundZ(up, heightPoints, defaultGroundZ);
        features.push({
          fid: null,
          geometry: asMultiPolygonZ([stripZPolygon(up, 0.0)]),
          properties: {
            objekt_uuid: makeUuid(),
            source_anvandning_uuid: anvUuid,
            primar_beteckning: primarBet,
            part_type: 'under_mark',
            base_z_m: roundDecimals(groundZ - DEFAULT_UNDER_MARK_DEPTH_M, 3),
            top_z_m: roundDecimals(groundZ, 3),
            extrusion_m: DEFAULT_UNDER_MARK_DEPTH_M,
            ground_z_rh2000: roundDecimals(groundZ, 3),
            max_height_m: DEFAULT_UNDER_MARK_DEPTH_M,
            height_basis: 'under_mark',
            max_bya_m2: roundDecimals(uArea, 2),
            footprint_area_m2: roundDecimals(uArea, 2),
            roof_type: 'platt',
            roof_pitch_deg: 0.0,
            facade_color_hex: '#7A8C99',
            facade_material: 'underbyggnad / garage',
            roof_color_hex: '#6B7C88',
            roof_material: 'bjälklag',
            render_color_hex: '#7A8C99',
            opacity: 0.55,
            f_provisions_summary: 'Underjordisk anläggning (4,0 m under mark).',
          },
        });
      }
    }
  }

  return {
    features,
    featureCount: features.length,
    totalFootprintM2: roundDecimals(totalFootprintM2, 2),
    totalVolumeM3: roundDecimals(totalVolumeM3, 1),
  };
}
