import { Clipper, EndType, JoinType, Path64, Paths64, Point64 } from 'clipper2-js';
import polygonClipping, { type MultiPolygon as PcMultiPolygon, type Polygon as PcPolygon } from 'polygon-clipping';
import RBush from 'rbush';
import type { FeatureProperties } from '../types';
import {
  extractLines,
  extractPoints,
  lineToMultiPolygonMaxOutsideDist,
  multiPolygonArea,
  multiPolygonsDistanceAndPair,
  pcBBox,
  pcCentroid,
  pointToMultiPolygonDistance,
  polygonArea,
  safeXY,
  toPcPolygons,
  validateGeometry,
} from './geom';
import {
  type AnvRecord,
  type BBoxItem,
  COMMUN_CODE_RE,
  type IssueAdder,
  LEGAL_SPATIAL_LAYERS,
  normStr,
  PROVISION_LAYERS,
  type ValidationInputLayers,
} from './types';

function isSliverPolygon(poly: PcPolygon): boolean {
  if (poly.length === 0 || poly[0].length < 4) return true;
  const x0 = poly[0][0][0];
  const y0 = poly[0][0][1];
  const SCALE = 1_000_000;
  const paths = new Paths64();
  for (const ring of poly) {
    const path = new Path64();
    for (let i = 0; i < ring.length - 1; i++) {
      path.push(
        new Point64(
          Math.round((ring[i][0] - x0) * SCALE),
          Math.round((ring[i][1] - y0) * SCALE),
        ),
      );
    }
    paths.push(path);
  }
  const shrunk = Clipper.InflatePaths(
    paths,
    -0.25 * SCALE,
    JoinType.Round,
    EndType.Polygon,
  );
  if (shrunk.length === 0) return true;
  return Math.abs(Clipper.areaPaths(shrunk)) <= 0;
}

function hasNonOverlappingVerticalBounds(
  propsA: FeatureProperties,
  propsB: FeatureProperties,
): boolean {
  const minA = propsA.vertikal_avgransning_min;
  const maxA = propsA.vertikal_avgransning_max;
  const minB = propsB.vertikal_avgransning_min;
  const maxB = propsB.vertikal_avgransning_max;

  const hasA =
    (minA !== null && minA !== undefined) || (maxA !== null && maxA !== undefined);
  const hasB =
    (minB !== null && minB !== undefined) || (maxB !== null && maxB !== undefined);
  if (!hasA || !hasB) return false;

  const loA = minA !== null && minA !== undefined ? Number(minA) : -Infinity;
  const hiA = maxA !== null && maxA !== undefined ? Number(maxA) : Infinity;
  const loB = minB !== null && minB !== undefined ? Number(minB) : -Infinity;
  const hiB = maxB !== null && maxB !== undefined ? Number(maxB) : Infinity;

  if (loA > hiA || loB > hiB) return false;
  return hiA <= loB || hiB <= loA;
}

function pcUnionList(mps: readonly PcMultiPolygon[]): PcMultiPolygon {
  const valid = mps.filter((m) => m.length > 0);
  if (valid.length === 0) return [];
  if (valid.length === 1) return valid[0];
  try {
    return polygonClipping.union(valid[0], ...valid.slice(1));
  } catch {
    return valid.flat();
  }
}

function safePcDifference(a: PcMultiPolygon, b: PcMultiPolygon): PcMultiPolygon {
  if (a.length === 0) return [];
  if (b.length === 0) return a;
  try {
    return polygonClipping.difference(a, b);
  } catch {
    return [];
  }
}

export function safePcIntersection(a: PcMultiPolygon, b: PcMultiPolygon): PcMultiPolygon {
  if (a.length === 0 || b.length === 0) return [];
  try {
    return polygonClipping.intersection(a, b);
  } catch {
    return [];
  }
}

export function checkMetadataAndGeometry(
  layers: ValidationInputLayers,
  add: IssueAdder,
): void {
  const planFeats = layers.planomrade;

  // 1. META_MISSING_PLANOMRADE
  if (planFeats.length === 0) {
    add(
      'ERROR',
      'META_MISSING_PLANOMRADE',
      "Lagret 'planomrade' saknar plangeometri (måste innehålla exakt 1 planområde).",
      'planomrade',
      { hint: "Lägg till exakt en polygon i 'planomrade' med giltigt plan_uuid." },
    );
  } else if (planFeats.length > 1) {
    const [x0, y0] = safeXY(planFeats[0].geometry);
    add(
      'ERROR',
      'META_MISSING_PLANOMRADE',
      `Lagret 'planomrade' innehåller ${planFeats.length} objekt; exakt 1 krävs.`,
      'planomrade',
      {
        objekt_uuid: normStr(planFeats[0].properties.plan_uuid),
        x: x0,
        y: y0,
        hint: 'Behåll endast ett planområde per detaljplane-GeoPackage.',
      },
    );
  }

  for (const pf of planFeats) {
    const props = pf.properties;
    const [px, py] = safeXY(pf.geometry);
    const planUuid = normStr(props.plan_uuid);
    if (!planUuid) {
      add(
        'ERROR',
        'META_MISSING_PLANOMRADE',
        "Planområde saknar obligatoriskt 'plan_uuid'.",
        'planomrade',
        {
          x: px,
          y: py,
          hint: 'Ge planområdet ett giltigt plan_uuid under Underlag eller Teckenförklaring.',
        },
      );
    }

    // 2. META_REQUIRED_FIELD
    const kommunkod = normStr(props.kommunkod);
    if (!kommunkod || !COMMUN_CODE_RE.test(kommunkod)) {
      add(
        'ERROR',
        'META_REQUIRED_FIELD',
        `Obligatoriskt fält 'kommunkod' saknas eller har ogiltigt format (${String(kommunkod)}); 4 siffror krävs.`,
        'planomrade',
        {
          objekt_uuid: planUuid,
          x: px,
          y: py,
          hint: "Ange 4-siffrig kommunkod enligt SCB (t.ex. '0180') direkt nedan eller i Teckenförklaring.",
        },
      );
    }
    const reqHints: Record<'kommunnamn' | 'plannamn' | 'diarienummer' | 'huvudmannaskap', string> = {
      kommunnamn: 'Ange kommunens namn direkt nedan eller under Teckenförklaring → Planuppgifter.',
      plannamn: 'Ange planens namn direkt nedan eller under Teckenförklaring → Planuppgifter.',
      diarienummer: 'Ange kommunens diarienummer direkt nedan eller under Teckenförklaring → Planuppgifter.',
      huvudmannaskap: 'Välj Kommunalt eller Enskilt huvudmannaskap direkt nedan eller under Teckenförklaring.',
    };
    for (const reqField of ['kommunnamn', 'plannamn', 'diarienummer', 'huvudmannaskap'] as const) {
      if (normStr(props[reqField]) === null) {
        add(
          'ERROR',
          'META_REQUIRED_FIELD',
          `Obligatoriskt metadatafält '${reqField}' saknas i planområde.`,
          'planomrade',
          { objekt_uuid: planUuid, x: px, y: py, hint: reqHints[reqField] },
        );
      }
    }

    // 3. META_GENOMFORANDETID (5–15 år)
    const gTid = props.genomforandetid_ar;
    let validGtid = false;
    if (gTid !== null && gTid !== undefined && typeof gTid !== 'boolean' && gTid !== '') {
      const gFloat = Number(gTid);
      if (Number.isFinite(gFloat) && Number.isInteger(gFloat) && gFloat >= 5 && gFloat <= 15) {
        validGtid = true;
      }
    }
    if (!validGtid) {
      add(
        'ERROR',
        'META_GENOMFORANDETID',
        `Genomförandetid (${String(gTid)}) måste vara mellan 5 och 15 år (PBL 4 kap. 21 §).`,
        'planomrade',
        {
          objekt_uuid: planUuid,
          x: px,
          y: py,
          hint: 'Ange genomförandetid som ett heltal mellan 5 och 15 år direkt nedan eller i Teckenförklaring.',
        },
      );
    }
  }

  // 4. GEOM_INVALID across all legal spatial layers
  for (const layerName of LEGAL_SPATIAL_LAYERS) {
    for (const feat of layers[layerName]) {
      const props = feat.properties;
      const uuidVal = normStr(
        layerName === 'planomrade' ? props.plan_uuid : props.objekt_uuid,
      );
      const geom = feat.geometry;
      if (!geom) {
        if (layerName !== 'administrativ_bestammelse') {
          add(
            'ERROR',
            'GEOM_INVALID',
            `Objekt i '${layerName}' saknar geometri.`,
            layerName,
            {
              objekt_uuid: uuidVal,
              hint: 'Ta bort det tomma objektet i Rita plan eller rita om geometrin.',
            },
          );
        }
        continue;
      }
      const [gx, gy] = safeXY(geom);
      const errReason = validateGeometry(geom);
      if (errReason) {
        add(
          'ERROR',
          'GEOM_INVALID',
          `Ogiltig geometri i '${layerName}': ${errReason}.`,
          layerName,
          {
            objekt_uuid: uuidVal,
            x: gx,
            y: gy,
            hint: 'Justera hörnpunkter i Rita plan eller kör «Auto-laga topologi» för att rensa självkorsande ringar och dubblettpunkter.',
          },
        );
      }
    }
  }
}

export function checkHierarchyAndTopology(
  layers: ValidationInputLayers,
  add: IssueAdder,
): { anvRecords: AnvRecord[]; anvTree: RBush<BBoxItem> } {
  const planFeats = layers.planomrade;
  const anvFeats = layers.anvandningsomrade;
  const egAreaFeats = layers.egenskapsomrade;

  // Build planUnion
  const planUnion = pcUnionList(planFeats.map((f) => toPcPolygons(f.geometry)));
  const planArea = multiPolygonArea(planUnion);

  // 5. HIERARCHY_OUTSIDE_PLANOMRADE (tolerance 1e-4 m)
  if (planUnion.length > 0 && planArea > 0) {
    for (const layerName of PROVISION_LAYERS) {
      for (const feat of layers[layerName]) {
        const geom = feat.geometry;
        if (!geom) continue;
        const objUuid = normStr(feat.properties.objekt_uuid);
        let outsideDist = 0;
        let ox: number | null = null;
        let oy: number | null = null;

        const polys = toPcPolygons(geom);
        if (polys.length > 0) {
          const diff = safePcDifference(polys, planUnion);
          const diffArea = multiPolygonArea(diff);
          if (diffArea > 1e-6) {
            for (const dp of diff) {
              for (const ring of dp) {
                const d = lineToMultiPolygonMaxOutsideDist(ring, planUnion);
                if (d > outsideDist) outsideDist = d;
              }
            }
            if (outsideDist > 1e-4 && diff.length > 0) {
              [ox, oy] = pcCentroid(diff[0]);
            }
          }
        } else {
          const lines = extractLines(geom);
          if (lines.length > 0) {
            for (const line of lines) {
              const d = lineToMultiPolygonMaxOutsideDist(line, planUnion);
              if (d > outsideDist) outsideDist = d;
            }
            [ox, oy] = safeXY(geom);
          } else {
            const pts = extractPoints(geom);
            for (const [px, py] of pts) {
              const d = pointToMultiPolygonDistance(px, py, planUnion);
              if (d > outsideDist) {
                outsideDist = d;
                ox = px;
                oy = py;
              }
            }
          }
        }

        if (outsideDist > 1e-4) {
          add(
            'ERROR',
            'HIERARCHY_OUTSIDE_PLANOMRADE',
            `Objekt i '${layerName}' sträcker sig utanför planområdesgränsen (> 1e-4 m).`,
            layerName,
            {
              objekt_uuid: objUuid,
              x: ox,
              y: oy,
              hint: 'Kör «Auto-laga topologi» för att klippa mot plangränsen, eller flytta geometrin i Rita plan.',
            },
          );
        }
      }
    }
  }

  // Prepare anvandningsomrade records & RBush index
  const anvRecords: AnvRecord[] = [];
  const anvTree = new RBush<BBoxItem>();
  const anvPolysList: PcMultiPolygon[] = [];

  for (let i = 0; i < anvFeats.length; i++) {
    const feat = anvFeats[i];
    const mp = toPcPolygons(feat.geometry);
    const bbox = pcBBox(mp);
    anvRecords.push({ props: feat.properties, mp, bbox });
    if (mp.length > 0) anvPolysList.push(mp);
    if (bbox) {
      anvTree.insert({ ...bbox, idx: i });
    }
  }

  // 6. TOPOLOGY_GAP (area > 1e-6 m²)
  if (planUnion.length > 0 && planArea > 0) {
    if (anvPolysList.length === 0) {
      if (planArea > 1e-6) {
        const [gx, gy] = pcCentroid(planUnion[0]);
        add(
          'ERROR',
          'TOPOLOGY_GAP',
          `Hela planområdet (${planArea.toFixed(4)} m²) saknar användningsområden (lucka).`,
          'anvandningsomrade',
          {
            x: gx,
            y: gy,
            hint: 'Öppna Rita plan och rita eller fyll yta med användningsbestämmelse (t.ex. B eller GATA) inom plangränsen.',
          },
        );
      }
    } else {
      const anvUnion = pcUnionList(anvPolysList);
      const diff = safePcDifference(planUnion, anvUnion);
      const gapPolys = diff.filter((p) => polygonArea(p) > 1e-6);
      if (gapPolys.length > 0) {
        for (const gp of gapPolys) {
          const area = polygonArea(gp);
          const [gx, gy] = pcCentroid(gp);
          add(
            'ERROR',
            'TOPOLOGY_GAP',
            `Glapp/lucka mellan användningsområden inom planområdet (area ${area.toFixed(6)} m²).`,
            'anvandningsomrade',
            {
              x: gx,
              y: gy,
              hint: 'Kör «Auto-laga topologi» eller justera användningsgränserna i Rita plan så att ytorna möts exakt utan glapp.',
            },
          );
        }
      } else {
        const totalDiffArea = multiPolygonArea(diff);
        if (totalDiffArea > 1e-6) {
          const [gx, gy] = diff.length > 0 ? pcCentroid(diff[0]) : [null, null];
          add(
            'ERROR',
            'TOPOLOGY_GAP',
            `Summa glapp mellan användningsområden överstiger 1e-6 m² (${totalDiffArea.toFixed(6)} m²).`,
            'anvandningsomrade',
            {
              x: gx,
              y: gy,
              hint: 'Kör «Auto-laga topologi» eller justera användningsgränserna i Rita plan så att glappet försvinner.',
            },
          );
        }
      }
    }
  }

  // 7. TOPOLOGY_OVERLAP (area > 1e-6 m² without distinct non-overlapping vertical delimitations)
  for (let i = 0; i < anvRecords.length; i++) {
    const recI = anvRecords[i];
    if (!recI.bbox || recI.mp.length === 0) continue;
    const candidates = anvTree.search(recI.bbox);
    for (const item of candidates) {
      const j = item.idx;
      if (j <= i) continue;
      const recJ = anvRecords[j];
      if (recJ.mp.length === 0) continue;
      const inter = safePcIntersection(recI.mp, recJ.mp);
      const overlapArea = multiPolygonArea(inter);
      if (overlapArea > 1e-6 && !hasNonOverlappingVerticalBounds(recI.props, recJ.props)) {
        let largest = inter[0];
        let maxA = -1;
        for (const p of inter) {
          const a = polygonArea(p);
          if (a > maxA) {
            maxA = a;
            largest = p;
          }
        }
        const [ox, oy] = pcCentroid(largest);
        const uuidI = normStr(recI.props.objekt_uuid) ?? '?';
        const uuidJ = normStr(recJ.props.objekt_uuid) ?? '?';
        add(
          'ERROR',
          'TOPOLOGY_OVERLAP',
          `Överlapp (${overlapArea.toFixed(6)} m²) mellan användningsområden '${uuidI}' och '${uuidJ}' utan åtskild vertikal avgränsning.`,
          'anvandningsomrade',
          {
            objekt_uuid: uuidI,
            x: ox,
            y: oy,
            hint: 'Kör «Auto-laga topologi» för att klippa överlapp i 2D, eller ange åtskilda höjdskikt (Min Z / Max Z) i Rita plan.',
          },
        );
      }
    }
  }

  // 8. TOPOLOGY_SLIVER_WARNING
  for (const rec of anvRecords) {
    const uuidVal = normStr(rec.props.objekt_uuid);
    for (const poly of rec.mp) {
      if (isSliverPolygon(poly)) {
        const [sx, sy] = pcCentroid(poly);
        add(
          'WARNING',
          'TOPOLOGY_SLIVER_WARNING',
          `Smal remsa (< 0,5 m bred) i 'anvandningsomrade' (area ${polygonArea(poly).toFixed(3)} m²).`,
          'anvandningsomrade',
          {
            objekt_uuid: uuidVal,
            x: sx,
            y: sy,
            hint: 'Kontrollera om geometrirest/sliver uppstått vid digitalisering.',
          },
        );
      }
    }
  }

  interface EgAreaRecord {
    props: FeatureProperties;
    mp: PcMultiPolygon;
    bbox: { minX: number; minY: number; maxX: number; maxY: number } | null;
    coveredAnv: Set<number>;
  }
  const egAreaRecords: EgAreaRecord[] = [];
  const egAreaTree = new RBush<BBoxItem>();

  for (let i = 0; i < egAreaFeats.length; i++) {
    const feat = egAreaFeats[i];
    const props = feat.properties;
    const uuidVal = normStr(props.objekt_uuid);
    const mp = toPcPolygons(feat.geometry);
    const bbox = pcBBox(mp);
    for (const poly of mp) {
      if (isSliverPolygon(poly)) {
        const [sx, sy] = pcCentroid(poly);
        add(
          'WARNING',
          'TOPOLOGY_SLIVER_WARNING',
          `Smal remsa (< 0,5 m bred) i 'egenskapsomrade' (area ${polygonArea(poly).toFixed(3)} m²).`,
          'egenskapsomrade',
          {
            objekt_uuid: uuidVal,
            x: sx,
            y: sy,
            hint: 'Kontrollera om geometrirest/sliver uppstått vid digitalisering.',
          },
        );
      }
    }

    const coveredAnv = new Set<number>();
    if (bbox && mp.length > 0) {
      for (const cand of anvTree.search(bbox)) {
        const anvRec = anvRecords[cand.idx];
        const inter = safePcIntersection(mp, anvRec.mp);
        if (multiPolygonArea(inter) > 1e-4) {
          coveredAnv.add(cand.idx);
        }
      }
      egAreaTree.insert({ ...bbox, idx: i });
    }
    egAreaRecords.push({ props, mp, bbox, coveredAnv });
  }

  // Micro-gap < 0.5 m between disjoint egenskapsomrade polygons in same kategori & anvandningsomrade
  for (let i = 0; i < egAreaRecords.length; i++) {
    const recI = egAreaRecords[i];
    const katI = (normStr(recI.props.kategori) ?? '').toLowerCase();
    if (!recI.bbox || recI.mp.length === 0 || !katI || recI.coveredAnv.size === 0) continue;

    const searchBox = {
      minX: recI.bbox.minX - 0.5,
      minY: recI.bbox.minY - 0.5,
      maxX: recI.bbox.maxX + 0.5,
      maxY: recI.bbox.maxY + 0.5,
    };
    for (const cand of egAreaTree.search(searchBox)) {
      const j = cand.idx;
      if (j <= i) continue;
      const recJ = egAreaRecords[j];
      const katJ = (normStr(recJ.props.kategori) ?? '').toLowerCase();
      if (recJ.mp.length === 0 || katI !== katJ) continue;

      let sharesAnv = false;
      for (const idx of recI.coveredAnv) {
        if (recJ.coveredAnv.has(idx)) {
          sharesAnv = true;
          break;
        }
      }
      if (!sharesAnv) continue;

      const { dist, mx, my } = multiPolygonsDistanceAndPair(recI.mp, recJ.mp);
      if (dist > 1e-6 && dist < 0.5) {
        const uuidI = normStr(recI.props.objekt_uuid) ?? '?';
        const uuidJ = normStr(recJ.props.objekt_uuid) ?? '?';
        add(
          'WARNING',
          'TOPOLOGY_SLIVER_WARNING',
          `Mikroglapp (${dist.toFixed(3)} m < 0,5 m) mellan egenskapsområden '${uuidI}' och '${uuidJ}' i kategori '${String(recI.props.kategori ?? '')}'.`,
          'egenskapsomrade',
          {
            objekt_uuid: uuidI,
            x: mx,
            y: my,
            hint: 'Snappa närliggande egenskapsgränser om ingen avsiktlig spalt avses.',
          },
        );
      }
    }
  }

  return { anvRecords, anvTree };
}
