import type { Pair as PcPair } from 'polygon-clipping';
import type RBush from 'rbush';
import { BoverketCatalog } from '../catalog';
import { extractMapProvisionSignatures, type ProvisionSignature } from '../provisions';
import type { PropertyScalar } from '../types';
import {
  extractLines,
  extractPoints,
  multiPolygonArea,
  pcBBox,
  pcCentroid,
  pointInMultiPolygon,
  pointToMultiPolygonBoundaryDistance,
  pointToMultiPolygonDistance,
  polygonArea,
  safeXY,
  toPcPolygons,
} from './geom';
import { safePcIntersection } from './topologyChecks';
import {
  type AnvRecord,
  type BBoxItem,
  hasUnresolvedPlaceholder,
  type IssueAdder,
  normStr,
  PROVISION_LAYERS,
  type ValidationInputLayers,
} from './types';

function sigKey(sig: ProvisionSignature): string {
  return `${sig[0]}\0${sig[1]}\0${sig[2]}`;
}

export function checkCatalogAndPbl(
  layers: ValidationInputLayers,
  cat: BoverketCatalog,
  anvRecords: readonly AnvRecord[],
  anvTree: RBush<BBoxItem>,
  add: IssueAdder,
): void {
  // 9. CATALOG_UNKNOWN_UUID & 10. CATALOG_INACTIVE_UUID & 11. PBL_FORM_MISMATCH & 12. PROVISION_UNRESOLVED_PLACEHOLDER
  const checkCatalogUuid = (
    kUuid: string | null,
    layerName: string,
    objUuid: string | null,
    gx: number | null,
    gy: number | null,
    label = 'katalog_uuid',
  ): { anvandningsform: string | null } | null => {
    if (!kUuid) {
      add(
        'ERROR',
        'CATALOG_UNKNOWN_UUID',
        `Objekt i '${layerName}' saknar '${label}'.`,
        layerName,
        {
          objekt_uuid: objUuid,
          x: gx,
          y: gy,
          hint: 'Koppla en aktiv bestämmelse från Boverkets Planbestämmelsekatalog.',
        },
      );
      return null;
    }

    const entry = cat.getByUuid(kUuid);
    if (entry) {
      return entry;
    }

    const inactive = cat.getInactiveInfo(kUuid);
    if (inactive) {
      const reason =
        inactive.slutargalla !== null
          ? `utgången (slutar gälla ${inactive.slutargalla})`
          : 'tolkningsbestämmelse (endast för äldre planer)';
      add(
        'ERROR',
        'CATALOG_INACTIVE_UUID',
        `Bestämmelse '${kUuid}' (${inactive.bestammelsekod ?? inactive.beteckning ?? ''}) i '${layerName}' är ${reason}.`,
        layerName,
        {
          objekt_uuid: objUuid,
          x: gx,
          y: gy,
          hint: 'Välj en aktiv bestämmelse för nya digitala detaljplaner.',
        },
      );
      return null;
    }

    add(
      'ERROR',
      'CATALOG_UNKNOWN_UUID',
      `Okänt ${label} '${kUuid}' i '${layerName}' (finns ej i Boverkets katalog).`,
      layerName,
      {
        objekt_uuid: objUuid,
        x: gx,
        y: gy,
        hint: 'Använd giltigt UUID från Boverket Planbestämmelsekatalogen Release 7.',
      },
    );
    return null;
  };

  for (const layerName of PROVISION_LAYERS) {
    for (const feat of layers[layerName]) {
      const props = feat.properties;
      const objUuid = normStr(props.objekt_uuid);
      const geom = feat.geometry;
      const [gx, gy] = safeXY(geom);

      const kUuid = normStr(props.katalog_uuid);
      const entry = checkCatalogUuid(kUuid, layerName, objUuid, gx, gy);

      if (layerName === 'anvandningsomrade') {
        const secUuid = normStr(props.sekundar_katalog_uuid);
        if (secUuid) {
          checkCatalogUuid(
            secUuid,
            layerName,
            objUuid,
            gx,
            gy,
            'sekundar_katalog_uuid',
          );
        }
      }

      // 12. PROVISION_UNRESOLVED_PLACEHOLDER
      const textFields: Array<[string, PropertyScalar | undefined]> =
        layerName === 'anvandningsomrade'
          ? [
              ['primar_beteckning', props.primar_beteckning],
              ['kombinerad_beteckning', props.kombinerad_beteckning],
              ['formulering', props.formulering],
              ['sekundar_anvandning', props.sekundar_anvandning],
            ]
          : [
              ['beteckning', props.beteckning],
              ['formulering', props.formulering],
            ];
      for (const [fname, fval] of textFields) {
        if (hasUnresolvedPlaceholder(fval)) {
          add(
            'ERROR',
            'PROVISION_UNRESOLVED_PLACEHOLDER',
            `Oupplöst platshållare ('[...]' eller '#') i fält '${fname}' (${String(fval)}) i '${layerName}'.`,
            layerName,
            {
              objekt_uuid: objUuid,
              x: gx,
              y: gy,
              hint: 'Öppna bestämmelsen i Teckenförklaring eller Rita plan och ersätt alla [...] och # med verkliga värden eller indexsiffror.',
            },
          );
        }
      }

      // 11. PBL_FORM_MISMATCH
      const propForm = normStr(props.anvandningsform);
      const catForm = entry ? normStr(entry.anvandningsform) : null;
      if (propForm && catForm && propForm.toLowerCase() !== catForm.toLowerCase()) {
        add(
          'ERROR',
          'PBL_FORM_MISMATCH',
          `Bestämmelsens användningsform '${propForm}' i '${layerName}' strider mot katalogens '${catForm}'.`,
          layerName,
          {
            objekt_uuid: objUuid,
            x: gx,
            y: gy,
            hint: 'Välj motsvarande bestämmelse på nytt från Boverkets katalog i Teckenförklaring så användningsformen stämmer.',
          },
        );
      }

      const targetForm = catForm ?? propForm;
      if (!targetForm || !geom) continue;

      if (layerName === 'egenskapsomrade') {
        const egMp = toPcPolygons(geom);
        const egBox = pcBBox(egMp);
        if (!egBox || egMp.length === 0) continue;
        for (const cand of anvTree.search(egBox)) {
          const anvRec = anvRecords[cand.idx];
          const anvForm = normStr(anvRec.props.anvandningsform);
          if (!anvForm) continue;
          const inter = safePcIntersection(egMp, anvRec.mp);
          const interArea = multiPolygonArea(inter);
          if (interArea > 1e-4 && anvForm.toLowerCase() !== targetForm.toLowerCase()) {
            let largest = inter[0];
            let maxA = -1;
            for (const p of inter) {
              const a = polygonArea(p);
              if (a > maxA) {
                maxA = a;
                largest = p;
              }
            }
            const [ix, iy] = pcCentroid(largest);
            add(
              'ERROR',
              'PBL_FORM_MISMATCH',
              `Egenskapsområde för '${targetForm}' överlappar (${interArea.toFixed(2)} m²) användningsområde '${anvForm}' (${String(anvRec.props.primar_beteckning ?? '')}).`,
              layerName,
              {
                objekt_uuid: objUuid,
                x: ix,
                y: iy,
                hint: 'Egenskapsbestämmelser måste hålla sig inom matchande användningsform enligt PBL.',
              },
            );
          }
        }
      } else if (layerName === 'egenskapslinje' || layerName === 'egenskapspunkt') {
        const ptsToCheck: PcPair[] = [];
        if (layerName === 'egenskapspunkt') {
          ptsToCheck.push(...extractPoints(geom));
        } else {
          for (const line of extractLines(geom)) {
            for (let i = 0; i < line.length; i++) {
              ptsToCheck.push(line[i]);
              if (i >= line.length - 1) continue;
              const ax = line[i][0];
              const ay = line[i][1];
              const bx = line[i + 1][0];
              const by = line[i + 1][1];
              const rx = bx - ax;
              const ry = by - ay;
              const segLen = Math.hypot(rx, ry);
              if (segLen <= 1e-9) continue;

              const tValues: number[] = [0, 1];
              for (const anvRec of anvRecords) {
                for (const poly of anvRec.mp) {
                  for (const ring of poly) {
                    for (let k = 0; k < ring.length - 1; k++) {
                      const cx = ring[k][0];
                      const cy = ring[k][1];
                      const dx = ring[k + 1][0];
                      const dy = ring[k + 1][1];
                      const sx = dx - cx;
                      const sy = dy - cy;
                      const denom = rx * sy - ry * sx;
                      const qx = cx - ax;
                      const qy = cy - ay;
                      if (Math.abs(denom) > 1e-12) {
                        const t = (qx * sy - qy * sx) / denom;
                        const u = (qx * ry - qy * rx) / denom;
                        if (t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) {
                          tValues.push(t);
                        }
                      } else {
                        // Near-collinear: project ring endpoints onto segment AB
                        const lenSq = rx * rx + ry * ry;
                        for (const [px, py] of [[cx, cy], [dx, dy]] as const) {
                          const tProj = ((px - ax) * rx + (py - ay) * ry) / lenSq;
                          if (tProj > 1e-9 && tProj < 1 - 1e-9) {
                            const perp = Math.abs((px - ax) * ry - (py - ay) * rx) / segLen;
                            if (perp <= 1e-7) tValues.push(tProj);
                          }
                        }
                      }
                    }
                  }
                }
              }

              tValues.sort((u, v) => u - v);
              const uniqT: number[] = [tValues[0]];
              for (let ti = 1; ti < tValues.length; ti++) {
                if (tValues[ti] - uniqT[uniqT.length - 1] > 1e-9) {
                  uniqT.push(tValues[ti]);
                }
              }
              for (let ti = 0; ti < uniqT.length - 1; ti++) {
                const t0 = uniqT[ti];
                const t1 = uniqT[ti + 1];
                if (segLen * (t1 - t0) > 0.001) {
                  const tMid = 0.5 * (t0 + t1);
                  ptsToCheck.push([ax + tMid * rx, ay + tMid * ry]);
                }
              }
            }
          }
        }

        let interiorMismatch = false;
        const touchingForms: string[] = [];

        for (const anvRec of anvRecords) {
          if (anvRec.mp.length === 0) continue;
          const anvForm = normStr(anvRec.props.anvandningsform);
          if (!anvForm) continue;

          let touches = false;
          let insideInner = false;
          for (const [px, py] of ptsToCheck) {
            const dist = pointToMultiPolygonDistance(px, py, anvRec.mp);
            if (dist <= 1e-4) touches = true;
            if (
              pointInMultiPolygon(px, py, anvRec.mp) &&
              pointToMultiPolygonBoundaryDistance(px, py, anvRec.mp) > 1e-3
            ) {
              insideInner = true;
            }
          }
          if (touches) touchingForms.push(anvForm);
          if (anvForm.toLowerCase() !== targetForm.toLowerCase() && insideInner) {
            interiorMismatch = true;
          }
        }

        if (interiorMismatch) {
          add(
            'ERROR',
            'PBL_FORM_MISMATCH',
            `Objekt för '${targetForm}' i '${layerName}' ligger inne i användningsområde med annan användningsform.`,
            layerName,
            {
              objekt_uuid: objUuid,
              x: gx,
              y: gy,
              hint: 'Placera objektet inom eller på gräns mot matchande användningsform.',
            },
          );
        } else if (
          touchingForms.length > 0 &&
          !touchingForms.some((tf) => tf.toLowerCase() === targetForm.toLowerCase())
        ) {
          const uniq = Array.from(new Set(touchingForms)).sort();
          add(
            'ERROR',
            'PBL_FORM_MISMATCH',
            `Objekt för '${targetForm}' i '${layerName}' gränsar enbart till ${JSON.stringify(uniq)}.`,
            layerName,
            {
              objekt_uuid: objUuid,
              x: gx,
              y: gy,
              hint: 'Minst ett angränsande användningsområde måste ha samma användningsform.',
            },
          );
        }
      }
    }
  }
}

export function check1To1Provisions(
  layers: ValidationInputLayers,
  cat: BoverketCatalog,
  add: IssueAdder,
): {
  mapSignaturesCount: number;
  tableSignaturesCount: number;
  is1To1Consistent: boolean;
} {
  // 13. PROVISIONS_1TO1_MISMATCH (BFS sections 2-6 only)
  const mapSigs = extractMapProvisionSignatures(layers, cat);
  const mapSigByKey = new Map<string, ProvisionSignature>();
  for (const sig of mapSigs) mapSigByKey.set(sigKey(sig), sig);

  const tableSigByKey = new Map<string, ProvisionSignature>();
  for (const row of layers.planbestammelser) {
    const p = row.properties;
    const sec = p.bfs_sektion;
    if (sec !== null && sec !== undefined) {
      const secInt = Number(sec);
      if (![2, 3, 4, 5, 6].includes(secInt)) continue;
    }
    const bet = String(p.beteckning ?? '').trim();
    const kUuid = String(p.katalog_uuid ?? '').trim();
    const form = String(p.formulering ?? '').trim();
    if (bet || kUuid || form) {
      const sig: ProvisionSignature = [bet, kUuid, form];
      tableSigByKey.set(sigKey(sig), sig);
    }
  }

  const missingInTable: ProvisionSignature[] = [];
  for (const [k, sig] of mapSigByKey.entries()) {
    if (!tableSigByKey.has(k)) missingInTable.push(sig);
  }
  const orphanInTable: ProvisionSignature[] = [];
  for (const [k, sig] of tableSigByKey.entries()) {
    if (!mapSigByKey.has(k)) orphanInTable.push(sig);
  }

  for (const [bet, kUuid] of missingInTable) {
    add(
      'ERROR',
      'PROVISIONS_1TO1_MISMATCH',
      `Bestämmelse på karta (${bet || '-'}, ${kUuid}) saknas i tabellen 'planbestammelser'.`,
      'planbestammelser',
      {
        objekt_uuid: kUuid || null,
        hint: 'Kör «Auto-laga topologi» eller uppdatera i Rita plan för att synkronisera bestämmelselistan (1-till-1).',
      },
    );
  }
  for (const [bet, kUuid] of orphanInTable) {
    add(
      'ERROR',
      'PROVISIONS_1TO1_MISMATCH',
      `Bestämmelse i tabellen 'planbestammelser' (${bet || '-'}, ${kUuid}) saknas på kartan.`,
      'planbestammelser',
      {
        objekt_uuid: kUuid || null,
        hint: 'Kör «Auto-laga topologi» eller ta bort oanvänd bestämmelse i Teckenförklaring för att synkronisera bestämmelselistan (1-till-1).',
      },
    );
  }

  return {
    mapSignaturesCount: mapSigs.length,
    tableSignaturesCount: tableSigByKey.size,
    is1To1Consistent: missingInTable.length === 0 && orphanInTable.length === 0,
  };
}
