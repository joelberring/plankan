/**
 * Existing grundkarta building cuts, illustrative site/volume cuts, trees, and scale figures.
 */

import {
  DEFAULT_KORSMARK_HEIGHT_M,
  extractPolygons2D,
  type Envelope3DFeature,
  type RoofType,
} from '../envelope3d';
import { generateIllustrationsplan } from '../illustration';
import {
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
  type ShadowOverrides,
} from '../shadows';
import { formatera } from '../tal';
import type { PlanProject } from '../types';
import {
  extractPoints2D,
  roundTo,
  sliceIntervalsForPolygon,
  sliceRoofProfile,
} from './geom';
import { collectGrundkartaBuildings, interpolateGroundZ } from './terrain';
import type {
  SectionBuildingCut,
  SectionGroundSample,
  SectionGrundkartaInput,
} from './types';

export function collectBuildingCuts(
  project: PlanProject,
  grundkarta: SectionGrundkartaInput | undefined,
  envFeats: readonly Envelope3DFeature[],
  groundSamples: readonly SectionGroundSample[],
  ax: number,
  ay: number,
  dx: number,
  dy: number,
  lengthM: number,
  defaultGroundZ: number,
  shadowOverrides?: ShadowOverrides,
): SectionBuildingCut[] {
  const buildingCuts: SectionBuildingCut[] = [];

  // 1. Existing buildings from grundkarta
  const existingSpecs = collectGrundkartaBuildings(grundkarta, shadowOverrides ?? {});
  let exCounter = 0;
  for (const bldg of existingSpecs) {
    if (bldg.demolished) continue;
    for (const poly of bldg.polygons) {
      for (const [s0, s1] of sliceIntervalsForPolygon(poly, ax, ay, dx, dy, 0, lengthM)) {
        exCounter += 1;
        const gz = interpolateGroundZ(groundSamples, 0.5 * (s0 + s1));
        const topZ = gz + bldg.heightM;
        buildingCuts.push({
          id: `cut_ex_${exCounter}`,
          kind: 'existing_building',
          s0: roundTo(s0, 3),
          s1: roundTo(s1, 3),
          baseZ: roundTo(gz, 3),
          eavesZ: roundTo(topZ, 3),
          topZ: roundTo(topZ, 3),
          heightM: roundTo(bldg.heightM, 2),
          roofType: 'platt',
          roofProfile: [
            { s: roundTo(s0, 3), z: roundTo(topZ, 3) },
            { s: roundTo(s1, 3), z: roundTo(topZ, 3) },
          ],
          label: bldg.isDefaultHeight
            ? `Bef. byggnad (~${formatera(bldg.heightM, 0)} m)`
            : `Bef. byggnad (${formatera(bldg.heightM, 1)} m)`,
          fillHex: '#DDD9D0',
          strokeHex: '#6E7378',
          isExisting: true,
        });
      }
    }
  }

  // 2. Illustrative volumes & site elements (from project.layers.illustration_* or synthesized)
  const hasManualIll =
    project.layers.illustration_yta.length > 0 ||
    project.layers.illustration_punkt.length > 0;
  const illData = hasManualIll
    ? {
        illustration_yta: project.layers.illustration_yta,
        illustration_punkt: project.layers.illustration_punkt,
      }
    : generateIllustrationsplan(
        {
          planomrade: project.layers.planomrade,
          anvandningsomrade: project.layers.anvandningsomrade,
          egenskapsomrade: project.layers.egenskapsomrade,
          egenskapslinje: project.layers.egenskapslinje,
          egenskapspunkt: project.layers.egenskapspunkt,
          byggratt_3d: envFeats,
        },
        { force: true },
      );

  const facadeEnvs = envFeats.filter((f) => {
    const pt = String(f.properties.part_type ?? '');
    return pt === 'facade' || pt === 'korsmark_accessory';
  });
  const roofBySourceIll = new Map<string, Envelope3DFeature[]>();
  for (const ef of envFeats) {
    if (ef.properties.part_type === 'roof') {
      const key = String(ef.properties.source_anvandning_uuid ?? '');
      const list = roofBySourceIll.get(key) ?? [];
      list.push(ef);
      roofBySourceIll.set(key, list);
    }
  }

  let illCutCounter = 0;
  const roadMidpoints: number[] = [];
  const parkMidpoints: number[] = [];

  for (const iy of illData.illustration_yta) {
    const typ = String(iy.properties.typ ?? '').toLowerCase();
    const label = String(iy.properties.label ?? '').trim();
    const fillHex = String(iy.properties.farg_hex ?? '#D8D3C8');
    for (const poly of extractPolygons2D(iy.geometry)) {
      for (const [s0, s1] of sliceIntervalsForPolygon(poly, ax, ay, dx, dy, 0, lengthM)) {
        illCutCounter += 1;
        const midS = 0.5 * (s0 + s1);
        const gz = interpolateGroundZ(groundSamples, midS);

        if (typ.includes('byggnad') || typ === 'komplement' || typ === 'accessory') {
          const isAcc = typ.includes('komplement') || typ === 'accessory';
          let matchedEnv: Envelope3DFeature | undefined;
          const midX = ax + midS * dx;
          const midY = ay + midS * dy;
          for (const fe of facadeEnvs) {
            for (const fp of extractPolygons2D(fe.geometry)) {
              if (sliceIntervalsForPolygon(fp, midX - 0.1, midY - 0.1, 1, 0, -0.2, 0.2).length > 0) {
                matchedEnv = fe;
                break;
              }
            }
            if (matchedEnv) break;
          }
          const hM = matchedEnv
            ? Number(matchedEnv.properties.max_height_m ?? (isAcc ? DEFAULT_KORSMARK_HEIGHT_M : 9.0))
            : isAcc
              ? DEFAULT_KORSMARK_HEIGHT_M
              : DEFAULT_EXISTING_BUILDING_HEIGHT_M;
          const eavesZ = matchedEnv
            ? gz + Number(matchedEnv.properties.extrusion_m ?? hM)
            : gz + hM;
          const roofType = (matchedEnv?.properties.roof_type ?? 'platt') as RoofType;
          const srcUuid = String(matchedEnv?.properties.source_anvandning_uuid ?? '');
          const envGroundZ = Number(matchedEnv?.properties.ground_z_rh2000 ?? defaultGroundZ);
          const zShift = gz - envGroundZ;
          const rawRoof = matchedEnv
            ? sliceRoofProfile(
                roofBySourceIll.get(srcUuid) ?? [],
                ax,
                ay,
                dx,
                dy,
                s0,
                s1,
                Number(matchedEnv.properties.top_z_m ?? eavesZ - zShift),
              ).map((pt) => ({ s: pt.s, z: roundTo(pt.z + zShift, 3) }))
            : [
                { s: roundTo(s0, 3), z: roundTo(gz + hM, 3) },
                { s: roundTo(s1, 3), z: roundTo(gz + hM, 3) },
              ];
          const topZ = rawRoof.reduce((m, p) => Math.max(m, p.z), eavesZ);

          buildingCuts.push({
            id: `cut_ill_bldg_${illCutCounter}`,
            kind: isAcc ? 'illustrative_accessory' : 'illustrative_building',
            s0: roundTo(s0, 3),
            s1: roundTo(s1, 3),
            baseZ: roundTo(gz, 3),
            eavesZ: roundTo(eavesZ, 3),
            topZ: roundTo(topZ, 3),
            heightM: roundTo(topZ - gz, 2),
            roofType,
            roofProfile: rawRoof,
            label: label || (isAcc ? 'Komplement' : 'Föreslagen volym'),
            fillHex: isAcc ? '#E5E0D6' : '#F3EDE2',
            strokeHex: '#1E2429',
            isExisting: false,
          });
        } else if (typ === 'gata' || typ === 'vagbana' || typ === 'trottoar' || typ === 'torg') {
          const isSidewalk = typ === 'trottoar' || typ === 'torg';
          if (!isSidewalk && s1 - s0 >= 3.0) roadMidpoints.push(midS);
          if (isSidewalk && s1 - s0 >= 1.5) parkMidpoints.push(midS);
          buildingCuts.push({
            id: `cut_ill_road_${illCutCounter}`,
            kind: isSidewalk ? 'sidewalk' : 'road',
            s0: roundTo(s0, 3),
            s1: roundTo(s1, 3),
            baseZ: roundTo(gz - 0.25, 3),
            eavesZ: roundTo(gz, 3),
            topZ: roundTo(gz, 3),
            heightM: 0.25,
            roofType: 'none',
            roofProfile: [
              { s: roundTo(s0, 3), z: roundTo(gz, 3) },
              { s: roundTo(s1, 3), z: roundTo(gz, 3) },
            ],
            label: label || (isSidewalk ? 'Trottoar / torg' : 'Körbana'),
            fillHex: isSidewalk ? '#D8D4CB' : '#737980',
            strokeHex: '#4B5563',
            isExisting: false,
          });
        } else if (typ === 'park' || typ === 'gard' || typ === 'natur') {
          if (s1 - s0 >= 3.0) parkMidpoints.push(midS);
          buildingCuts.push({
            id: `cut_ill_park_${illCutCounter}`,
            kind: 'park',
            s0: roundTo(s0, 3),
            s1: roundTo(s1, 3),
            baseZ: roundTo(gz - 0.2, 3),
            eavesZ: roundTo(gz, 3),
            topZ: roundTo(gz, 3),
            heightM: 0.2,
            roofType: 'none',
            roofProfile: [
              { s: roundTo(s0, 3), z: roundTo(gz, 3) },
              { s: roundTo(s1, 3), z: roundTo(gz, 3) },
            ],
            label: label || 'Grönyta / park',
            fillHex: fillHex || '#B7CFA3',
            strokeHex: '#5A7A49',
            isExisting: false,
          });
        } else if (typ === 'vatten') {
          buildingCuts.push({
            id: `cut_ill_water_${illCutCounter}`,
            kind: 'water',
            s0: roundTo(s0, 3),
            s1: roundTo(s1, 3),
            baseZ: roundTo(gz - 0.8, 3),
            eavesZ: roundTo(gz, 3),
            topZ: roundTo(gz, 3),
            heightM: 0.8,
            roofType: 'none',
            roofProfile: [
              { s: roundTo(s0, 3), z: roundTo(gz, 3) },
              { s: roundTo(s1, 3), z: roundTo(gz, 3) },
            ],
            label: label || 'Vatten',
            fillHex: '#9AC4DC',
            strokeHex: '#5084A3',
            isExisting: false,
          });
        }
      }
    }
  }

  // Fallback: if no illustrative building cuts came from illustration_yta, project facadeEnvs directly
  const hasProposedCut = buildingCuts.some((c) => c.kind === 'illustrative_building');
  if (!hasProposedCut) {
    for (const fe of facadeEnvs) {
      const isAcc = fe.properties.part_type === 'korsmark_accessory';
      const srcUuid = String(fe.properties.source_anvandning_uuid ?? '');
      const roofs = roofBySourceIll.get(srcUuid) ?? [];
      const envGroundZ = Number(fe.properties.ground_z_rh2000 ?? defaultGroundZ);
      for (const poly of extractPolygons2D(fe.geometry)) {
        for (const [s0, s1] of sliceIntervalsForPolygon(poly, ax, ay, dx, dy, 0, lengthM)) {
          illCutCounter += 1;
          const gz = interpolateGroundZ(groundSamples, 0.5 * (s0 + s1));
          const zShift = gz - envGroundZ;
          const eavesZ = Number(fe.properties.top_z_m ?? gz + 9) + zShift;
          const roofProfile = sliceRoofProfile(
            roofs,
            ax,
            ay,
            dx,
            dy,
            s0,
            s1,
            Number(fe.properties.top_z_m ?? 9),
          ).map((pt) => ({ s: pt.s, z: roundTo(pt.z + zShift, 3) }));
          const topZ = roofProfile.reduce((m, p) => Math.max(m, p.z), eavesZ);
          buildingCuts.push({
            id: `cut_env_bldg_${illCutCounter}`,
            kind: isAcc ? 'illustrative_accessory' : 'illustrative_building',
            s0: roundTo(s0, 3),
            s1: roundTo(s1, 3),
            baseZ: roundTo(gz, 3),
            eavesZ: roundTo(eavesZ, 3),
            topZ: roundTo(topZ, 3),
            heightM: roundTo(topZ - gz, 2),
            roofType: (fe.properties.roof_type ?? 'platt') as RoofType,
            roofProfile,
            label: isAcc ? 'Komplement' : String(fe.properties.primar_beteckning ?? 'Byggnad'),
            fillHex: isAcc ? '#E5E0D6' : '#F3EDE2',
            strokeHex: '#1E2429',
            isExisting: false,
          });
        }
      }
    }
  }

  // 3. Trees within corridor of section line
  const nx = -dy;
  const ny = dx;
  let treeCounter = 0;
  for (const ip of illData.illustration_punkt) {
    const typ = String(ip.properties.typ ?? '').toLowerCase();
    if (!typ.includes('trad') && !typ.includes('tree')) continue;
    const radiusM = Math.max(2.0, Math.min(5.0, Number(ip.properties.radius_m ?? 2.8)));
    for (const [px, py] of extractPoints2D(ip.geometry)) {
      const s = (px - ax) * dx + (py - ay) * dy;
      const perp = Math.abs((px - ax) * nx + (py - ay) * ny);
      if (s >= 0 && s <= lengthM && perp <= Math.max(4.0, radiusM * 1.4)) {
        treeCounter += 1;
        const gz = interpolateGroundZ(groundSamples, s);
        const treeH = Math.max(5.5, radiusM * 2.5);
        buildingCuts.push({
          id: `cut_tree_${treeCounter}`,
          kind: 'tree',
          s0: roundTo(Math.max(0, s - radiusM), 3),
          s1: roundTo(Math.min(lengthM, s + radiusM), 3),
          baseZ: roundTo(gz, 3),
          eavesZ: roundTo(gz + treeH * 0.35, 3),
          topZ: roundTo(gz + treeH, 3),
          heightM: roundTo(treeH, 2),
          roofType: 'none',
          roofProfile: [{ s: roundTo(s, 3), z: roundTo(gz + treeH, 3) }],
          label: 'Träd',
          fillHex: '#83A86B',
          strokeHex: '#455E37',
          isExisting: false,
        });
      }
    }
  }

  // 4. Subtle architectural human scale figures (1.75 m) on sidewalks / parks / streets
  const figPositions = [...parkMidpoints.slice(0, 2), ...roadMidpoints.slice(0, 1)];
  if (figPositions.length === 0 && lengthM >= 15) {
    figPositions.push(roundTo(lengthM * 0.12, 2));
  }
  figPositions.forEach((fsPos, idx) => {
    const gz = interpolateGroundZ(groundSamples, fsPos);
    buildingCuts.push({
      id: `cut_ped_${idx + 1}`,
      kind: 'pedestrian',
      s0: roundTo(Math.max(0, fsPos - 0.3), 3),
      s1: roundTo(Math.min(lengthM, fsPos + 0.3), 3),
      baseZ: roundTo(gz, 3),
      eavesZ: roundTo(gz + 1.75, 3),
      topZ: roundTo(gz + 1.75, 3),
      heightM: 1.75,
      roofType: 'none',
      roofProfile: [{ s: roundTo(fsPos, 3), z: roundTo(gz + 1.75, 3) }],
      label: 'Skalfigur',
      fillHex: '#2C343A',
      strokeHex: '#2C343A',
      isExisting: false,
    });
  });

  return buildingCuts;
}
