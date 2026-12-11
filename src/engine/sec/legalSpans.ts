/**
 * Legal 3D building envelope, prickmark, korsmark, under_mark, and public-space span slicing.
 */

import type { Polygon as PcPolygon } from 'polygon-clipping';
import { resolveFillColor } from '../colors';
import {
  BUILDABLE_KVARTERSMARK_CODES,
  DEFAULT_FLOOR_HEIGHT_M,
  DEFAULT_KORSMARK_HEIGHT_M,
  DEFAULT_UNDER_MARK_DEPTH_M,
  extractPolygons2D,
  type Envelope3DFeature,
  type RoofType,
} from '../envelope3d';
import { formatera } from '../tal';
import type { FeatureProperties, PlanProject } from '../types';
import {
  mergeIntervals,
  roundTo,
  sliceIntervalsForPolygon,
  sliceRoofProfile,
} from './geom';
import { formatHBadge, interpolateGroundZ } from './terrain';
import type { SectionGroundSample, SectionLegalEnvelopeSpan } from './types';

export function collectLegalSpans(
  project: PlanProject,
  envFeats: readonly Envelope3DFeature[],
  groundSamples: readonly SectionGroundSample[],
  ax: number,
  ay: number,
  dx: number,
  dy: number,
  lengthM: number,
  profileId: string,
  defaultGroundZ: number,
): SectionLegalEnvelopeSpan[] {
  const legalSpans: SectionLegalEnvelopeSpan[] = [];

  // Pre-collect h-provisions and use-zone colors for legal labels
  const hZonePolys: Array<{ polys: PcPolygon[]; props: FeatureProperties }> = [];
  const prickPolys: PcPolygon[] = [];
  for (const ef of project.layers.egenskapsomrade) {
    const polys = extractPolygons2D(ef.geometry);
    if (polys.length === 0) continue;
    const p = ef.properties;
    const sym = String(p.symbol_typ ?? '').trim().toLowerCase();
    const bet = String(p.beteckning ?? '').trim().toLowerCase();
    const kat = String(p.kategori ?? '').trim().toLowerCase();
    const formLow = String(p.formulering ?? '').toLowerCase();
    if (
      sym === 'prickmark' ||
      formLow.includes('får inte uppföras') ||
      formLow.includes('inte förses med byggnad')
    ) {
      prickPolys.push(...polys);
    }
    if (
      bet.startsWith('h') ||
      kat.includes('höjd') ||
      formLow.includes('våning') ||
      formLow.includes('nockhöjd') ||
      formLow.includes('totalhöjd') ||
      formLow.includes('byggnadshöjd')
    ) {
      hZonePolys.push({ polys, props: p });
    }
  }

  const anvZones = project.layers.anvandningsomrade.map((af) => {
    const p = af.properties;
    const prim = String(p.primar_beteckning ?? p.beteckning ?? '').trim();
    const komb = String(p.kombinerad_beteckning ?? prim).trim() || prim;
    const farg = p.farg_namn !== null && p.farg_namn !== undefined ? String(p.farg_namn) : null;
    const form = String(p.anvandningsform ?? '').trim();
    const baseCode = prim.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();
    const spec = resolveFillColor(farg, prim || baseCode, profileId);
    return {
      uuid: String(p.objekt_uuid ?? ''),
      prim,
      komb,
      form,
      baseCode,
      fillHex: spec.hexFill,
      polys: extractPolygons2D(af.geometry),
    };
  });

  const roofBySource = new Map<string, Envelope3DFeature[]>();
  for (const ef of envFeats) {
    if (ef.properties.part_type === 'roof' || ef.properties.part_type === 'gable') {
      const key = String(ef.properties.source_anvandning_uuid ?? '');
      const list = roofBySource.get(key) ?? [];
      list.push(ef);
      roofBySource.set(key, list);
    }
  }

  let spanCounter = 0;
  for (const ef of envFeats) {
    const partType = String(ef.properties.part_type ?? '');
    if (
      partType !== 'facade' &&
      partType !== 'korsmark_accessory' &&
      partType !== 'under_mark'
    ) {
      continue;
    }

    const prim = String(ef.properties.primar_beteckning ?? 'B').trim();
    const srcUuid = String(ef.properties.source_anvandning_uuid ?? '');
    const matchingAnv = anvZones.find((az) => az.uuid === srcUuid) ?? anvZones.find((az) => az.prim === prim);
    const bfsBeteckning = matchingAnv?.komb || prim || 'B';
    const fillHex = matchingAnv?.fillHex ?? resolveFillColor(null, prim || 'B', profileId).hexFill;

    const baseZ = Number(ef.properties.base_z_m ?? 0);
    const topZProp = Number(ef.properties.top_z_m ?? baseZ + 9);
    const hBasis = String(ef.properties.height_basis ?? 'default');
    const roofTypeRaw = String(ef.properties.roof_type ?? 'platt') as RoofType;
    const roofPitchDeg = Number(ef.properties.roof_pitch_deg ?? 0);
    const facadeColorHex = String(ef.properties.facade_color_hex ?? '#E5DFD3');
    const roofColorHex = String(ef.properties.roof_color_hex ?? '#C96E55');

    const matchingRoofs = roofBySource.get(srcUuid) ?? [];

    for (const poly of extractPolygons2D(ef.geometry)) {
      for (const [s0, s1] of sliceIntervalsForPolygon(poly, ax, ay, dx, dy, 0, lengthM)) {
        spanCounter += 1;
        const midS = 0.5 * (s0 + s1);
        const localGroundZ = interpolateGroundZ(groundSamples, midS);

        if (partType === 'under_mark') {
          const depthM = Number(ef.properties.extrusion_m ?? DEFAULT_UNDER_MARK_DEPTH_M);
          const uBase = localGroundZ - depthM;
          legalSpans.push({
            id: `legal_um_${spanCounter}`,
            kind: 'under_mark',
            s0: roundTo(s0, 3),
            s1: roundTo(s1, 3),
            baseZ: roundTo(uBase, 3),
            eavesZ: roundTo(localGroundZ, 3),
            topZ: roundTo(localGroundZ, 3),
            groundZ: roundTo(localGroundZ, 3),
            maxHeightM: roundTo(depthM, 2),
            floorsEst: null,
            roofType: 'platt',
            roofPitchDeg: 0,
            roofProfile: [
              { s: roundTo(s0, 3), z: roundTo(localGroundZ, 3) },
              { s: roundTo(s1, 3), z: roundTo(localGroundZ, 3) },
            ],
            primarBeteckning: prim,
            bfsBeteckning,
            label: `${bfsBeteckning} · Under mark`,
            hText: `-${formatera(depthM, 1)} m under mark`,
            fillHex: '#7A8C99',
            facadeColorHex: '#7A8C99',
            roofColorHex: '#6B7C88',
            heightBasis: 'under_mark',
          });
          continue;
        }

        if (partType === 'korsmark_accessory') {
          const accH = Number(ef.properties.extrusion_m ?? DEFAULT_KORSMARK_HEIGHT_M);
          const accTop = localGroundZ + accH;
          legalSpans.push({
            id: `legal_kors_${spanCounter}`,
            kind: 'korsmark',
            s0: roundTo(s0, 3),
            s1: roundTo(s1, 3),
            baseZ: roundTo(localGroundZ, 3),
            eavesZ: roundTo(accTop, 3),
            topZ: roundTo(accTop, 3),
            groundZ: roundTo(localGroundZ, 3),
            maxHeightM: roundTo(accH, 2),
            floorsEst: 1,
            roofType: 'platt',
            roofPitchDeg: 0,
            roofProfile: [
              { s: roundTo(s0, 3), z: roundTo(accTop, 3) },
              { s: roundTo(s1, 3), z: roundTo(accTop, 3) },
            ],
            primarBeteckning: prim,
            bfsBeteckning,
            label: `${bfsBeteckning} · Korsmark`,
            hText: `Komplement ${formatera(accH, 1)} m`,
            fillHex,
            facadeColorHex,
            roofColorHex,
            heightBasis: hBasis,
          });
          continue;
        }

        // Main legal building envelope: align baseZ to local groundZ if envelope baseZ == defaultGroundZ
        const envGroundZ = Number(ef.properties.ground_z_rh2000 ?? defaultGroundZ);
        const zShift = localGroundZ - envGroundZ;
        const shiftedBaseZ = baseZ + zShift;
        const shiftedEavesZ = topZProp + zShift;

        const rawRoofProfile = sliceRoofProfile(
          matchingRoofs,
          ax,
          ay,
          dx,
          dy,
          s0,
          s1,
          topZProp,
        );
        const roofProfile = rawRoofProfile.map((pt) => ({
          s: pt.s,
          z: roundTo(pt.z + zShift, 3),
        }));
        const peakZ = roofProfile.reduce((m, p) => Math.max(m, p.z), shiftedEavesZ);
        const actualMaxH = Math.max(0.5, peakZ - localGroundZ);

        // Collect matching h-provisions at midpoint
        const midX = ax + midS * dx;
        const midY = ay + midS * dy;
        const matchedHProps: FeatureProperties[] = [];
        for (const hz of hZonePolys) {
          for (const hp of hz.polys) {
            if (sliceIntervalsForPolygon(hp, midX - 0.1, midY - 0.1, 1, 0, -0.2, 0.2).length > 0) {
              matchedHProps.push(hz.props);
              break;
            }
          }
        }
        const floorsEst = Math.max(1, Math.round((shiftedEavesZ - shiftedBaseZ) / DEFAULT_FLOOR_HEIGHT_M));
        const hText = formatHBadge(matchedHProps, actualMaxH, hBasis, floorsEst);

        legalSpans.push({
          id: `legal_env_${spanCounter}`,
          kind: 'byggratt',
          s0: roundTo(s0, 3),
          s1: roundTo(s1, 3),
          baseZ: roundTo(shiftedBaseZ, 3),
          eavesZ: roundTo(shiftedEavesZ, 3),
          topZ: roundTo(peakZ, 3),
          groundZ: roundTo(localGroundZ, 3),
          maxHeightM: roundTo(actualMaxH, 2),
          floorsEst,
          roofType: roofTypeRaw,
          roofPitchDeg,
          roofProfile,
          primarBeteckning: prim,
          bfsBeteckning,
          label: `${bfsBeteckning} · ${hText}`,
          hText,
          fillHex,
          facadeColorHex,
          roofColorHex,
          heightBasis: hBasis,
        });
      }
    }
  }

  // Prickmark (0 m buildable) spans
  const prickIvs: Array<readonly [number, number]> = [];
  for (const pp of prickPolys) {
    prickIvs.push(...sliceIntervalsForPolygon(pp, ax, ay, dx, dy, 0, lengthM));
  }
  let prickCounter = 0;
  for (const [s0, s1] of mergeIntervals(prickIvs)) {
    prickCounter += 1;
    const gz = interpolateGroundZ(groundSamples, 0.5 * (s0 + s1));
    legalSpans.push({
      id: `legal_prick_${prickCounter}`,
      kind: 'prickmark',
      s0: roundTo(s0, 3),
      s1: roundTo(s1, 3),
      baseZ: roundTo(gz, 3),
      eavesZ: roundTo(gz, 3),
      topZ: roundTo(gz, 3),
      groundZ: roundTo(gz, 3),
      maxHeightM: 0,
      floorsEst: 0,
      roofType: 'none',
      roofPitchDeg: 0,
      roofProfile: [
        { s: roundTo(s0, 3), z: roundTo(gz, 3) },
        { s: roundTo(s1, 3), z: roundTo(gz, 3) },
      ],
      primarBeteckning: '',
      bfsBeteckning: 'Prickmark',
      label: 'Prickmark (0 m)',
      hText: '0 m (byggnad får ej uppföras)',
      fillHex: '#FFFFFF',
      facadeColorHex: '#FFFFFF',
      roofColorHex: '#FFFFFF',
      heightBasis: 'prickmark',
    });
  }

  // Allman plats & Vattenomrade spans
  let pubCounter = 0;
  for (const az of anvZones) {
    const isWater = az.form === 'Vattenområde' || az.baseCode === 'W';
    const isPublic = az.form === 'Allmän plats' || (!BUILDABLE_KVARTERSMARK_CODES.has(az.baseCode) && !isWater);
    if (!isWater && !isPublic) continue;

    for (const poly of az.polys) {
      for (const [s0, s1] of sliceIntervalsForPolygon(poly, ax, ay, dx, dy, 0, lengthM)) {
        pubCounter += 1;
        const gz = interpolateGroundZ(groundSamples, 0.5 * (s0 + s1));
        legalSpans.push({
          id: `legal_pub_${pubCounter}`,
          kind: isWater ? 'vatten' : 'allman_plats',
          s0: roundTo(s0, 3),
          s1: roundTo(s1, 3),
          baseZ: roundTo(gz, 3),
          eavesZ: roundTo(gz, 3),
          topZ: roundTo(gz, 3),
          groundZ: roundTo(gz, 3),
          maxHeightM: 0,
          floorsEst: null,
          roofType: 'none',
          roofPitchDeg: 0,
          roofProfile: [
            { s: roundTo(s0, 3), z: roundTo(gz, 3) },
            { s: roundTo(s1, 3), z: roundTo(gz, 3) },
          ],
          primarBeteckning: az.prim,
          bfsBeteckning: az.komb || az.prim,
          label: az.komb || az.prim,
          hText: isWater ? 'Vattenområde' : 'Allmän plats',
          fillHex: az.fillHex,
          facadeColorHex: az.fillHex,
          roofColorHex: az.fillHex,
          heightBasis: isWater ? 'vatten' : 'allman_plats',
        });
      }
    }
  }

  return legalSpans;
}
