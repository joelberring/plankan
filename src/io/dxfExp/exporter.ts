import { getProfile, resolveFillColor } from '../../engine/colors';
import { build3dEnvelope } from '../../engine/envelope3d';
import { extractHeightDiamondText } from '../../engine/provisions';
import type { EngineFeature, PlanLayersMap, PlanMetadata } from '../../engine/types';
import {
  DXF_LAYER_ADMINISTRATIV,
  DXF_LAYER_ANVANDNING,
  DXF_LAYER_BYGGRATT_3D,
  DXF_LAYER_EGENSKAP_LINJE,
  DXF_LAYER_EGENSKAP_OMRADE,
  DXF_LAYER_EGENSKAP_PUNKT,
  DXF_LAYER_ILLUSTRATION_LINJE,
  DXF_LAYER_ILLUSTRATION_PUNKT,
  DXF_LAYER_ILLUSTRATION_YTA,
  DXF_LAYER_PLANOMRADE,
  DXF_LAYER_TEXT,
  hexToAci,
  type DxfExportOptions,
  type LayerDef,
} from './constants';
import {
  emitEnvelopeFeature3D,
  emitLineFeature,
  emitPolygonFeature,
  extractPointCoordsList,
  lineMidpointCoord,
  polygonLabelCoord,
} from './geom3d';
import {
  buildBlocksSection,
  buildHeaderSection,
  buildTablesSection,
  DxfWriter,
  emitPoint,
  emitText,
} from './writer';

/**
 * Exports a Detaljplan project (`layers` and `meta`) as a clean layered ASCII DXF (`AC1015`),
 * in SWEREF 99 meters (`$INSUNITS = 6`), round-trip parseable by `parseDxfToGrundkarta`.
 */
export function exportPlanToDxfString(
  layers: Partial<PlanLayersMap>,
  meta: PlanMetadata | null | undefined,
  opts: DxfExportOptions = {},
): string {
  const decimals = Math.max(1, Math.min(8, Math.trunc(opts.precisionDecimals ?? 4)));
  const profileId = opts.profileId ?? 'boverket_standard';
  // Validate profileId early if provided
  getProfile(profileId);

  const include3d = opts.include3dEnvelope !== false;
  const includeIllust = opts.includeIllustrations === true;

  const entityWriter = new DxfWriter(decimals);

  // Reserve low handles cleanly by writing entities first into entityWriter
  entityWriter.pair(0, 'SECTION');
  entityWriter.pair(2, 'ENTITIES');

  // 1. DP_PLANOMRADE
  for (const feat of layers.planomrade ?? []) {
    emitPolygonFeature(entityWriter, DXF_LAYER_PLANOMRADE, feat.geometry, 7);
  }

  // 2. DP_ANVANDNING + DP_TEXT
  for (const feat of layers.anvandningsomrade ?? []) {
    const p = feat.properties ?? {};
    const primBet = String(p.primar_beteckning ?? '').trim();
    const kombBet = String(p.kombinerad_beteckning ?? primBet).trim();
    const fargNamn = typeof p.farg_namn === 'string' ? p.farg_namn : null;
    const fillSpec = resolveFillColor(fargNamn, primBet || kombBet, profileId);
    const aci = hexToAci(fillSpec.hexFill, 2);

    emitPolygonFeature(entityWriter, DXF_LAYER_ANVANDNING, feat.geometry, aci);

    if (kombBet) {
      const pt = polygonLabelCoord(feat.geometry);
      if (pt) {
        emitText(entityWriter, DXF_LAYER_TEXT, kombBet, pt[0], pt[1], 3.0, 0, 7);
      }
    }
  }

  // 3. DP_EGENSKAP_OMRADE + DP_TEXT
  for (const feat of layers.egenskapsomrade ?? []) {
    const p = feat.properties ?? {};
    emitPolygonFeature(entityWriter, DXF_LAYER_EGENSKAP_OMRADE, feat.geometry, 3);
    const bet = String(p.beteckning ?? '').trim();
    if (bet) {
      const pt = polygonLabelCoord(feat.geometry);
      if (pt) {
        emitText(entityWriter, DXF_LAYER_TEXT, bet, pt[0], pt[1], 2.0, 0, 3);
      }
    }
  }

  // 4. DP_EGENSKAP_LINJE + DP_TEXT
  for (const feat of layers.egenskapslinje ?? []) {
    const p = feat.properties ?? {};
    emitLineFeature(entityWriter, DXF_LAYER_EGENSKAP_LINJE, feat.geometry, 4);
    const bet = String(p.beteckning ?? '').trim();
    if (bet) {
      const pt = lineMidpointCoord(feat.geometry);
      if (pt) {
        emitText(entityWriter, DXF_LAYER_TEXT, bet, pt[0], pt[1], 2.0, 0, 4);
      }
    }
  }

  // 5. DP_EGENSKAP_PUNKT + DP_TEXT
  for (const feat of layers.egenskapspunkt ?? []) {
    const p = feat.properties ?? {};
    const pts = extractPointCoordsList(feat.geometry);
    const bet = String(p.beteckning ?? '').trim();
    const labelText =
      bet ||
      (p.varde_numeriskt !== null && p.varde_numeriskt !== undefined
        ? extractHeightDiamondText({
            formulering: p.formulering,
            varde_numeriskt: p.varde_numeriskt,
          })
        : '');
    for (const c of pts) {
      const z = c.length >= 3 && Number.isFinite(c[2]) ? c[2] : 0;
      emitPoint(entityWriter, DXF_LAYER_EGENSKAP_PUNKT, c[0], c[1], z, 1);
      if (labelText) {
        emitText(entityWriter, DXF_LAYER_TEXT, labelText, c[0], c[1], 2.0, 0, 1);
      }
    }
  }

  // 6. DP_ADMINISTRATIV + DP_TEXT
  for (const feat of layers.administrativ_bestammelse ?? []) {
    if (!feat.geometry) continue;
    const p = feat.properties ?? {};
    const bet = String(p.beteckning ?? '').trim();

    emitPolygonFeature(entityWriter, DXF_LAYER_ADMINISTRATIV, feat.geometry, 5);
    emitLineFeature(entityWriter, DXF_LAYER_ADMINISTRATIV, feat.geometry, 5);
    const admPts = extractPointCoordsList(feat.geometry);
    for (const c of admPts) {
      const z = c.length >= 3 && Number.isFinite(c[2]) ? c[2] : 0;
      emitPoint(entityWriter, DXF_LAYER_ADMINISTRATIV, c[0], c[1], z, 5);
    }

    if (bet) {
      const polyPt = polygonLabelCoord(feat.geometry);
      const linePt = polyPt ? null : lineMidpointCoord(feat.geometry);
      if (polyPt) {
        emitText(entityWriter, DXF_LAYER_TEXT, bet, polyPt[0], polyPt[1], 2.0, 0, 5);
      } else if (linePt) {
        emitText(entityWriter, DXF_LAYER_TEXT, bet, linePt[0], linePt[1], 2.0, 0, 5);
      } else {
        for (const c of admPts) {
          emitText(entityWriter, DXF_LAYER_TEXT, bet, c[0], c[1], 2.0, 0, 5);
        }
      }
    }
  }

  // 7. DP_BYGGRATT_3D
  let envelopeFeats: readonly EngineFeature[] = [];
  if (include3d) {
    if (opts.envelope) {
      envelopeFeats = opts.envelope.features;
    } else if ((layers.byggratt_3d?.length ?? 0) > 0) {
      envelopeFeats = layers.byggratt_3d ?? [];
    } else if ((layers.anvandningsomrade?.length ?? 0) > 0) {
      envelopeFeats = build3dEnvelope({
        planomrade: layers.planomrade ?? [],
        anvandningsomrade: layers.anvandningsomrade ?? [],
        egenskapsomrade: layers.egenskapsomrade ?? [],
        egenskapspunkt: layers.egenskapspunkt ?? [],
      }).features;
    }
    for (const envFeat of envelopeFeats) {
      emitEnvelopeFeature3D(entityWriter, envFeat);
    }
  }

  // 8. Optional DP_ILLUSTRATION_*
  if (includeIllust) {
    for (const feat of layers.illustration_yta ?? []) {
      emitPolygonFeature(entityWriter, DXF_LAYER_ILLUSTRATION_YTA, feat.geometry, 8);
      const lbl = String(feat.properties?.label ?? '').trim();
      if (lbl) {
        const pt = polygonLabelCoord(feat.geometry);
        if (pt) emitText(entityWriter, DXF_LAYER_TEXT, lbl, pt[0], pt[1], 1.8, 0, 8);
      }
    }
    for (const feat of layers.illustration_linje ?? []) {
      emitLineFeature(entityWriter, DXF_LAYER_ILLUSTRATION_LINJE, feat.geometry, 8);
    }
    for (const feat of layers.illustration_punkt ?? []) {
      for (const c of extractPointCoordsList(feat.geometry)) {
        emitPoint(entityWriter, DXF_LAYER_ILLUSTRATION_PUNKT, c[0], c[1], 0, 8);
      }
    }
  }

  entityWriter.pair(0, 'ENDSEC');

  const layerDefs: LayerDef[] = [
    { name: '0', aciColor: 7, linetype: 'CONTINUOUS' },
    { name: DXF_LAYER_PLANOMRADE, aciColor: 7, linetype: 'DASHDOT' },
    { name: DXF_LAYER_ANVANDNING, aciColor: 2, linetype: 'CONTINUOUS' },
    { name: DXF_LAYER_EGENSKAP_OMRADE, aciColor: 3, linetype: 'DASHED' },
    { name: DXF_LAYER_EGENSKAP_LINJE, aciColor: 4, linetype: 'CONTINUOUS' },
    { name: DXF_LAYER_EGENSKAP_PUNKT, aciColor: 1, linetype: 'CONTINUOUS' },
    { name: DXF_LAYER_ADMINISTRATIV, aciColor: 5, linetype: 'DASHDOT' },
    { name: DXF_LAYER_TEXT, aciColor: 7, linetype: 'CONTINUOUS' },
  ];
  if (include3d) {
    layerDefs.push({ name: DXF_LAYER_BYGGRATT_3D, aciColor: 30, linetype: 'CONTINUOUS' });
  }
  if (includeIllust) {
    layerDefs.push(
      { name: DXF_LAYER_ILLUSTRATION_YTA, aciColor: 8, linetype: 'CONTINUOUS' },
      { name: DXF_LAYER_ILLUSTRATION_LINJE, aciColor: 8, linetype: 'CONTINUOUS' },
      { name: DXF_LAYER_ILLUSTRATION_PUNKT, aciColor: 8, linetype: 'CONTINUOUS' },
    );
  }

  const bounds = entityWriter.getBounds();
  // Allocate table & block handles on entityWriter so every handle in the file is strictly unique
  const tablesLines = buildTablesSection(entityWriter, layerDefs, bounds);
  const blocksLines = buildBlocksSection(entityWriter);
  const handSeed = entityWriter.peekNextHandle();

  const comments: string[] = [
    `Detaljplan DXF-export: ${meta?.plannamn ?? 'Detaljplan'} (${meta?.crs_plan ?? 'EPSG:3011'})`,
    'Källa: Boverket, Planbestämmelsekatalogen',
  ];
  const headerLines = buildHeaderSection(bounds, handSeed, decimals, comments);

  const allLines = [
    ...headerLines,
    ...tablesLines,
    ...blocksLines,
    ...entityWriter.toLines(),
    '0',
    'EOF',
  ];

  return `${allLines.join('\n')}\n`;
}
