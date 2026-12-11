/**
 * Main non-binding Illustrationsplan site synthesis entry point.
 */

import type { Polygon as PcPolygon } from 'polygon-clipping';
import {
  build3dEnvelope,
  differencePolygons,
  extractPolygons2D,
  multiPolygonArea2D,
  polygonArea2D,
  principalMrrFrame,
  representativePoint2D,
  unionPolygons,
} from '../envelope3d';
import type { Coord2D, EngineFeature, EnginePoint } from '../types';
import {
  BUILDABLE_CODES_SET,
  COURTYARD_TREE_RADII,
  PARK_TREE_RADII,
  STREET_TREE_RADII,
  adjustHexLuminance,
  bufferPolygonRound,
  clipPolylineToPolygon,
  createUuid,
  extractLines2D,
  samplePointsAlongLine,
  toMultiLineGeom,
  toMultiPolygonGeom,
  uvXy,
  type GenerateIllustrationsplanOptions,
  type IllustrationInputLayers,
  type IllustrationLinjeProperties,
  type IllustrationPunktProperties,
  type IllustrationYtaProperties,
  type IllustrationsplanResult,
} from './geom';
import {
  chooseFacadeEntrancePoint,
  computeInwardEntranceAzimuth,
  fitTreeInsideBounds,
  splitPitchedRoofPlanes,
} from './siteHelpers';

export function generateIllustrationsplan(
  layers: IllustrationInputLayers,
  options: GenerateIllustrationsplanOptions = {},
): IllustrationsplanResult {
  const makeUuid = options.idFactory ?? createUuid;
  const force = options.force ?? true;

  const existingYta = layers.illustration_yta ?? [];
  const manualYta: EngineFeature<IllustrationYtaProperties>[] = [];
  for (const feat of existingYta) {
    if (Number(feat.properties.manuell ?? 0) === 1 && feat.geometry) {
      const polys = extractPolygons2D(feat.geometry);
      const mp = toMultiPolygonGeom(polys);
      if (mp) {
        manualYta.push({
          fid: null,
          geometry: mp,
          properties: {
            objekt_uuid: String(feat.properties.objekt_uuid ?? makeUuid()),
            typ: String(feat.properties.typ ?? 'illustration'),
            label: String(feat.properties.label ?? ''),
            beskrivning: String(feat.properties.beskrivning ?? ''),
            farg_hex: String(feat.properties.farg_hex ?? '#DFE8D6'),
          },
        });
      }
    }
  }

  if (!force && existingYta.length > 0 && manualYta.length === existingYta.length) {
    return {
      illustration_yta: manualYta,
      illustration_linje: [],
      illustration_punkt: [],
      rotationByUuid: {},
      ytaCount: existingYta.length,
      linjeCount: 0,
      punktCount: 0,
      synthesized: false,
    };
  }

  const anvFeats = layers.anvandningsomrade ?? [];
  const egFeats = layers.egenskapsomrade ?? [];
  const linFeats = layers.egenskapslinje ?? [];
  const planFeats = layers.planomrade ?? [];

  const envFeats =
    layers.byggratt_3d && layers.byggratt_3d.length > 0
      ? layers.byggratt_3d
      : build3dEnvelope(layers, { idFactory: makeUuid }).features;

  const planPolys = planFeats.flatMap((f) => extractPolygons2D(f.geometry));
  const planUnion = unionPolygons(planPolys);

  const prickPolys: PcPolygon[] = [];
  for (const ef of egFeats) {
    const sym = String(ef.properties.symbol_typ ?? '').toLowerCase();
    const form = String(ef.properties.formulering ?? '').toLowerCase();
    if (
      sym === 'prickmark' ||
      form.includes('får inte uppföras') ||
      form.includes('inte förses med byggnad')
    ) {
      prickPolys.push(...extractPolygons2D(ef.geometry));
    }
  }
  const prickUnion = unionPolygons(prickPolys);

  const utfartLines: Coord2D[][] = [];
  for (const lf of linFeats) {
    if (String(lf.properties.symbol_typ ?? '').toLowerCase() === 'utfartsforbud') {
      utfartLines.push(...extractLines2D(lf.geometry));
    }
  }

  const groundYta: EngineFeature<IllustrationYtaProperties>[] = [];
  const accessoryYta: EngineFeature<IllustrationYtaProperties>[] = [];
  const buildingYta: EngineFeature<IllustrationYtaProperties>[] = [];
  const roofYta: EngineFeature<IllustrationYtaProperties>[] = [];
  const linjeRecords: EngineFeature<IllustrationLinjeProperties>[] = [];
  const punktRecords: EngineFeature<IllustrationPunktProperties>[] = [];
  const rotationByUuid: Record<string, number> = {};
  const buildingPolys: PcPolygon[] = [];

  const facadeEnv = envFeats.filter((f) => {
    const pt = String(f.properties.part_type ?? '');
    return f.geometry !== null && (pt === 'facade' || pt === 'korsmark_accessory');
  });

  if (facadeEnv.length > 0) {
    for (const feat of facadeEnv) {
      const props = feat.properties;
      const partType = String(props.part_type ?? 'facade');
      const roofType = String(props.roof_type ?? 'sadeltak').trim();
      const roofColor = String(props.roof_color_hex ?? '#C96E55').trim();
      const bet = String(props.primar_beteckning ?? '').trim();

      for (const poly2d of extractPolygons2D(feat.geometry)) {
        let targetPolys: PcPolygon[];
        if (partType === 'facade' && polygonArea2D(poly2d) > 60.0) {
          const candList = bufferPolygonRound(poly2d, -0.6);
          if (candList.length > 0 && multiPolygonArea2D(candList) > 0.65 * polygonArea2D(poly2d)) {
            targetPolys = candList;
          } else {
            targetPolys = [poly2d];
          }
        } else {
          targetPolys = [poly2d];
        }

        for (const bPoly of targetPolys) {
          buildingPolys.push(bPoly);
          const mp = toMultiPolygonGeom([bPoly]);
          if (!mp) continue;

          if (partType === 'korsmark_accessory') {
            accessoryYta.push({
              fid: null,
              geometry: mp,
              properties: {
                objekt_uuid: makeUuid(),
                typ: 'komplementbyggnad',
                label: 'Komplementbyggnad (illustration)',
                beskrivning: 'M\u00f6jlig komplementbyggnad inom korsmark',
                farg_hex: '#C4BEB4',
              },
            });
            continue;
          }

          const rtLower = roofType.toLowerCase();
          const isFlat = rtLower === 'platt';
          let effColor = roofColor;
          if (
            isFlat &&
            (effColor.toUpperCase() === '#B54A35' ||
              effColor.toUpperCase() === '#C96E55' ||
              effColor === '')
          ) {
            effColor = '#CFCBC2';
          }

          buildingYta.push({
            fid: null,
            geometry: mp,
            properties: {
              objekt_uuid: makeUuid(),
              typ: 'byggnad_illustration',
              label: `Byggnad ${bet} (illustration)`.trim(),
              beskrivning: `M\u00f6jlig byggnadsvolym (${roofType})`,
              farg_hex: effColor,
            },
          });

          if (isFlat) {
            const parapetPolys = bufferPolygonRound(bPoly, -0.65);
            if (
              parapetPolys.length > 0 &&
              multiPolygonArea2D(parapetPolys) > 0.4 * polygonArea2D(bPoly)
            ) {
              const pMp = toMultiPolygonGeom(parapetPolys);
              if (pMp) {
                roofYta.push({
                  fid: null,
                  geometry: pMp,
                  properties: {
                    objekt_uuid: makeUuid(),
                    typ: 'tak_parapet',
                    label: `Platt tak ${bet}`.trim(),
                    beskrivning: 'Illustrativ takyta innanf\u00f6r takkr\u00f6n/sarg',
                    farg_hex: adjustHexLuminance(effColor, +0.06),
                  },
                });
              }
              for (const pSub of parapetPolys) {
                const ring = pSub[0]?.map(([x, y]): Coord2D => [x, y]) ?? [];
                const pMls = toMultiLineGeom([ring]);
                if (pMls) {
                  linjeRecords.push({
                    fid: null,
                    geometry: pMls,
                    properties: {
                      objekt_uuid: makeUuid(),
                      typ: 'tak_parapet_linje',
                      label: 'Takkr\u00f6n (illustration)',
                      beskrivning: 'Illustrativ taksarg p\u00e5 platt tak',
                    },
                  });
                }
              }
            }
          } else {
            const { roofYtor, roofLinjer } = splitPitchedRoofPlanes(
              bPoly,
              effColor,
              roofType,
              bet,
              makeUuid,
            );
            roofYta.push(...roofYtor);
            linjeRecords.push(...roofLinjer);
          }
        }
      }
    }
  } else {
    for (const anv of anvFeats) {
      const polys = extractPolygons2D(anv.geometry);
      if (polys.length === 0) continue;
      const props = anv.properties;
      const bet = String(props.primar_beteckning ?? '').trim();
      const baseCode = bet.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();
      if (
        props.anvandningsform !== 'Kvartersmark' &&
        !BUILDABLE_CODES_SET.has(baseCode)
      ) {
        continue;
      }
      const buildable = prickUnion.length > 0 ? differencePolygons(polys, prickUnion) : polys;
      for (const bPoly of buildable) {
        const inset = bufferPolygonRound(bPoly, -1.0);
        const chosen = inset.length > 0 ? inset : [bPoly];
        for (const cPoly of chosen) {
          buildingPolys.push(cPoly);
          const mp = toMultiPolygonGeom([cPoly]);
          if (mp) {
            buildingYta.push({
              fid: null,
              geometry: mp,
              properties: {
                objekt_uuid: makeUuid(),
                typ: 'byggnad_illustration',
                label: `Byggnad ${bet} (illustration)`.trim(),
                beskrivning: 'M\u00f6jlig byggnadsvolym',
                farg_hex: '#C96E55',
              },
            });
          }
          const { roofYtor, roofLinjer } = splitPitchedRoofPlanes(
            cPoly,
            '#C96E55',
            'sadeltak',
            bet,
            makeUuid,
          );
          roofYta.push(...roofYtor);
          linjeRecords.push(...roofLinjer);
        }
      }
    }
  }

  const bldgUnion = unionPolygons(buildingPolys);
  const gataPolys: PcPolygon[] = [];
  let parkTreeIdx = 0;
  let streetTreeIdx = 0;
  let courtyardTreeIdx = 0;

  for (const anv of anvFeats) {
    const polys = extractPolygons2D(anv.geometry);
    if (polys.length === 0) continue;
    const props = anv.properties;
    const anvForm = String(props.anvandningsform ?? '');
    const bet = String(props.primar_beteckning ?? '');
    const baseCode = bet.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();

    if (anvForm === 'Kvartersmark' || BUILDABLE_CODES_SET.has(baseCode)) {
      const yard = bldgUnion.length > 0 ? differencePolygons(polys, bldgUnion) : polys;
      for (const yPoly of yard) {
        if (polygonArea2D(yPoly) < 4.0) continue;
        const mp = toMultiPolygonGeom([yPoly]);
        if (mp) {
          groundYta.push({
            fid: null,
            geometry: mp,
            properties: {
              objekt_uuid: makeUuid(),
              typ: 'gard',
              label: 'G\u00e5rd / gr\u00f6nyta',
              beskrivning: 'Illustrativ g\u00e5rds- och vistelseyta',
              farg_hex: '#DFE8D6',
            },
          });
        }
        const innerYard = bufferPolygonRound(yPoly, -4.0);
        for (const iy of innerYard) {
          if (polygonArea2D(iy) >= 35.0) {
            const tPt = representativePoint2D(iy);
            const desiredR = COURTYARD_TREE_RADII[courtyardTreeIdx % COURTYARD_TREE_RADII.length];
            const fitted = fitTreeInsideBounds(tPt, desiredR, yPoly, planUnion, 1.6);
            if (fitted) {
              const [safePt, rM] = fitted;
              const tUid = makeUuid();
              courtyardTreeIdx++;
              punktRecords.push({
                fid: null,
                geometry: { type: 'Point', coordinates: safePt } satisfies EnginePoint,
                properties: {
                  objekt_uuid: tUid,
                  typ: 'trad',
                  label: 'G\u00e5rdstr\u00e4d',
                  radius_m: rM,
                },
              });
              rotationByUuid[tUid] = 0.0;
            }
          }
        }
      }
    } else if (baseCode === 'PARK' || baseCode === 'NATUR' || baseCode === 'SKYDD') {
      for (const pPoly of polys) {
        const mp = toMultiPolygonGeom([pPoly]);
        if (mp) {
          groundYta.push({
            fid: null,
            geometry: mp,
            properties: {
              objekt_uuid: makeUuid(),
              typ: 'park_yta',
              label: `Gr\u00f6nyta (${bet || 'PARK'})`,
              beskrivning: 'Illustrativ park- och vegetationsyta',
              farg_hex: '#CDE0BC',
            },
          });
        }
        const frame = principalMrrFrame(pPoly);
        const pathRaw: Coord2D[] = [
          uvXy(-frame.halfL * 0.9, -frame.halfW * 0.14, frame),
          uvXy(-frame.halfL * 0.3, frame.halfW * 0.1, frame),
          uvXy(frame.halfL * 0.3, -frame.halfW * 0.08, frame),
          uvXy(frame.halfL * 0.9, frame.halfW * 0.12, frame),
        ];
        const clippedPath = clipPolylineToPolygon(pathRaw, pPoly);
        const mls = toMultiLineGeom(clippedPath);
        if (mls) {
          linjeRecords.push({
            fid: null,
            geometry: mls,
            properties: {
              objekt_uuid: makeUuid(),
              typ: 'gangvag',
              label: 'G\u00e5ngstr\u00e5k',
              beskrivning: 'Illustrativ g\u00e5ng- och cykelv\u00e4g',
            },
          });
          for (const ls of mls.coordinates) {
            const line2d = ls.map(([x, y]): Coord2D => [x, y]);
            for (const tPt of samplePointsAlongLine(line2d, 16.0, 5.0)) {
              const side = parkTreeIdx % 2 === 0 ? 1.0 : -1.0;
              const offsetDist = Math.min(
                3.6 + (parkTreeIdx % 3) * 1.1,
                Math.max(0.0, frame.halfW * 0.42),
              );
              const desiredR = PARK_TREE_RADII[parkTreeIdx % PARK_TREE_RADII.length];
              const candPts: Coord2D[] = [
                [tPt[0] + frame.vDir[0] * offsetDist * side, tPt[1] + frame.vDir[1] * offsetDist * side],
                [tPt[0] - frame.vDir[0] * offsetDist * side, tPt[1] - frame.vDir[1] * offsetDist * side],
                tPt,
              ];
              let fitted: readonly [Coord2D, number] | null = null;
              for (const cand of candPts) {
                fitted = fitTreeInsideBounds(cand, desiredR, pPoly, planUnion, 1.7);
                if (fitted) break;
              }
              if (fitted) {
                const [safePt, rM] = fitted;
                const tUid = makeUuid();
                parkTreeIdx++;
                punktRecords.push({
                  fid: null,
                  geometry: { type: 'Point', coordinates: safePt } satisfies EnginePoint,
                  properties: {
                    objekt_uuid: tUid,
                    typ: 'trad',
                    label: 'Tr\u00e4d',
                    radius_m: rM,
                  },
                });
                rotationByUuid[tUid] = 0.0;
              }
            }
          }
        }
      }
    } else if (baseCode === 'TORG') {
      const mp = toMultiPolygonGeom(polys);
      if (mp) {
        groundYta.push({
          fid: null,
          geometry: mp,
          properties: {
            objekt_uuid: makeUuid(),
            typ: 'torg_yta',
            label: 'Torgyta',
            beskrivning: 'Illustrativ h\u00e5rdgjord torgyta',
            farg_hex: '#DED9CE',
          },
        });
      }
    } else if (baseCode === 'GATA' || baseCode === 'V\u00c4G' || baseCode === 'GCV\u00c4G') {
      for (const gPoly of polys) {
        gataPolys.push(gPoly);
        const curbSubpolys = bufferPolygonRound(gPoly, -1.5);
        if (curbSubpolys.length > 0) {
          const fullMp = toMultiPolygonGeom([gPoly]);
          if (fullMp) {
            groundYta.push({
              fid: null,
              geometry: fullMp,
              properties: {
                objekt_uuid: makeUuid(),
                typ: 'trottoar_yta',
                label: 'Trottoar / gatukant',
                beskrivning: 'Illustrativ g\u00e5ngbana l\u00e4ngs gata',
                farg_hex: '#F1EEE7',
              },
            });
          }
          const roadUnion = unionPolygons(curbSubpolys);
          const roadMp = toMultiPolygonGeom(roadUnion);
          if (roadMp) {
            groundYta.push({
              fid: null,
              geometry: roadMp,
              properties: {
                objekt_uuid: makeUuid(),
                typ: 'gata_yta',
                label: 'K\u00f6rbana / gata',
                beskrivning: 'Illustrativ gatusektion',
                farg_hex: '#E7E3DA',
              },
            });
          }
          for (const cPoly of curbSubpolys) {
            const ring = cPoly[0]?.map(([x, y]): Coord2D => [x, y]) ?? [];
            const mls = toMultiLineGeom([ring]);
            if (mls) {
              linjeRecords.push({
                fid: null,
                geometry: mls,
                properties: {
                  objekt_uuid: makeUuid(),
                  typ: 'kantsten',
                  label: 'Kantsten / k\u00f6rbana',
                  beskrivning: 'Illustrativ gatusektion',
                },
              });
            }
          }
        } else {
          const fullMp = toMultiPolygonGeom([gPoly]);
          if (fullMp) {
            groundYta.push({
              fid: null,
              geometry: fullMp,
              properties: {
                objekt_uuid: makeUuid(),
                typ: 'gata_yta',
                label: 'Gata / g\u00e5ng- och cykelv\u00e4g',
                beskrivning: 'Illustrativ gatuyta',
                farg_hex: '#E7E3DA',
              },
            });
          }
        }

        const frame = principalMrrFrame(gPoly);
        if (frame.halfW >= 3.0) {
          const treeRaw: Coord2D[] = [
            uvXy(-frame.halfL * 0.85, frame.halfW * 0.68, frame),
            uvXy(frame.halfL * 0.85, frame.halfW * 0.68, frame),
          ];
          const clippedTrees = clipPolylineToPolygon(treeRaw, gPoly);
          const mlsT = toMultiLineGeom(clippedTrees);
          if (mlsT) {
            for (const ls of mlsT.coordinates) {
              const line2d = ls.map(([x, y]): Coord2D => [x, y]);
              for (const tPt of samplePointsAlongLine(line2d, 18.0, 6.0)) {
                const desiredR = STREET_TREE_RADII[streetTreeIdx % STREET_TREE_RADII.length];
                const fitted = fitTreeInsideBounds(tPt, desiredR, gPoly, planUnion, 1.6);
                if (fitted) {
                  const [safePt, rM] = fitted;
                  const tUid = makeUuid();
                  streetTreeIdx++;
                  punktRecords.push({
                    fid: null,
                    geometry: { type: 'Point', coordinates: safePt } satisfies EnginePoint,
                    properties: {
                      objekt_uuid: tUid,
                      typ: 'trad',
                      label: 'Gatutr\u00e4d',
                      radius_m: rM,
                    },
                  });
                  rotationByUuid[tUid] = 0.0;
                }
              }
            }
          }
        }
      }
    } else if (anvForm === 'Vattenomr\u00e5de' || baseCode === 'W') {
      const mp = toMultiPolygonGeom(polys);
      if (mp) {
        groundYta.push({
          fid: null,
          geometry: mp,
          properties: {
            objekt_uuid: makeUuid(),
            typ: 'vatten_illustration',
            label: 'Vattenyta',
            beskrivning: 'Illustrativt vattenomr\u00e5de',
            farg_hex: '#C4DCEB',
          },
        });
      }
    }
  }

  if (gataPolys.length > 0) {
    for (const bPoly of buildingPolys) {
      if (polygonArea2D(bPoly) < 40.0) continue;
      const pBldg = chooseFacadeEntrancePoint(bPoly, gataPolys, utfartLines);
      const azDeg = computeInwardEntranceAzimuth(bPoly, pBldg);
      const eUid = makeUuid();
      punktRecords.push({
        fid: null,
        geometry: { type: 'Point', coordinates: pBldg } satisfies EnginePoint,
        properties: {
          objekt_uuid: eUid,
          typ: 'entre',
          label: 'Entr\u00e9',
          radius_m: 1.5,
        },
      });
      rotationByUuid[eUid] = azDeg;
    }
  }

  const synthesizedYta = [...groundYta, ...accessoryYta, ...buildingYta, ...roofYta];
  const allYta = [...synthesizedYta, ...manualYta];

  return {
    illustration_yta: allYta,
    illustration_linje: linjeRecords,
    illustration_punkt: punktRecords,
    rotationByUuid,
    ytaCount: allYta.length,
    linjeCount: linjeRecords.length,
    punktCount: punktRecords.length,
    synthesized: true,
  };
}
