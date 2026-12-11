import { BoverketCatalog } from '../../engine/catalog';
import { applySyncedPlanbestammelser, extractPlanMetadata } from '../../engine/schema';
import type { FeatureProperties } from '../../engine/types';
import { syncEngineLayersToGpkgDoc } from '../gpkg';
import {
  coerceEngineGeometry,
  detectSourceCrs,
  parseRawGeometry,
  reprojectGeometry,
  resolveTargetCrs,
} from './geometry';
import {
  buildPlanomradeProperties,
  classifyFeatureLayer,
  emptyLayersMap,
  mergeNestedProps,
  resolveCatalogRef,
  resolveObjektUuid,
  serializeParameterJson,
} from './props';
import {
  isRecord,
  optIntBool,
  optNum,
  optStr,
  type NgpImportOptions,
  type NgpImportResult,
} from './types';

/**
 * Imports a NGP v4.1 Detaljplan GeoJSON (`detaljplan_ngp_v4.geojson`) into a complete `GpkgDocument`,
 * reprojecting geometries to `targetCrs` (SWEREF 99), resolving catalog references, and syncing
 * the 1-to-1 `planbestammelser` table.
 */
export function importDetaljplanNgpV4(
  jsonTextOrObj: string | Record<string, unknown>,
  opts: NgpImportOptions = {},
): NgpImportResult {
  const parsed: unknown =
    typeof jsonTextOrObj === 'string' ? JSON.parse(jsonTextOrObj) : jsonTextOrObj;

  if (!isRecord(parsed) || parsed.type !== 'FeatureCollection' || !Array.isArray(parsed.features)) {
    throw new Error('Ogiltig NGP v4.1 GeoJSON: rotvärdet måste vara en GeoJSON FeatureCollection.');
  }

  const catalog = opts.catalog ?? BoverketCatalog.load();
  const planMeta = isRecord(parsed.planmetadata) ? parsed.planmetadata : null;
  const rawFeatures = parsed.features as readonly unknown[];
  const sourceCrs = detectSourceCrs(parsed, rawFeatures, planMeta);
  const targetCrs = resolveTargetCrs(opts.targetCrs, sourceCrs);

  const warnings: string[] = [];
  const unknownCodesSet = new Set<string>();
  const layers = emptyLayersMap();
  let importedCount = 0;

  for (let i = 0; i < rawFeatures.length; i += 1) {
    const rawFeat = rawFeatures[i];
    if (!isRecord(rawFeat)) continue;

    const rawProps = isRecord(rawFeat.properties) ? mergeNestedProps(rawFeat.properties) : {};
    const parsedGeom = parseRawGeometry(rawFeat.geometry);
    const layerName = classifyFeatureLayer(rawProps, parsedGeom);

    if (layerName === 'ignore') {
      warnings.push(
        `Hoppade över icke-juridiskt objekt (${optStr(rawProps.objekt_typ) ?? optStr(rawFeat.id) ?? i}).`,
      );
      continue;
    }
    if (!layerName) {
      warnings.push(
        `Okänd objekttyp vid feature ${i} (${optStr(rawProps.objekt_typ) ?? optStr(rawFeat.id) ?? 'saknas'}); hoppades över.`,
      );
      continue;
    }

    const reprojected = reprojectGeometry(parsedGeom, sourceCrs, targetCrs);
    const geom = coerceEngineGeometry(reprojected, layerName);

    if (layerName !== 'administrativ_bestammelse' && !geom) {
      warnings.push(`Objekt i '${layerName}' saknar giltig geometri och hoppades över.`);
      continue;
    }

    if (layerName === 'planomrade') {
      const props = buildPlanomradeProperties(
        rawProps,
        planMeta,
        targetCrs,
        layers.planomrade.length,
        warnings,
      );
      layers.planomrade.push({
        fid: layers.planomrade.length + 1,
        geometry: geom,
        properties: props,
      });
      importedCount += 1;
      continue;
    }

    const objUuid = resolveObjektUuid(rawProps, rawFeat.id, layerName, i);
    const preferredType =
      layerName === 'anvandningsomrade'
        ? 'Användningsbestämmelse'
        : layerName === 'administrativ_bestammelse'
          ? 'Administrativ bestämmelse'
          : 'Egenskapsbestämmelse';

    const catRef = resolveCatalogRef(rawProps, catalog, preferredType);
    if (catRef.inactiveWarning) warnings.push(catRef.inactiveWarning);
    if (catRef.unknownIdentifier) {
      unknownCodesSet.add(catRef.unknownIdentifier);
      warnings.push(
        `Okänd bestämmelse '${catRef.unknownIdentifier}' i '${layerName}' (${objUuid}).`,
      );
    }

    const entry = catRef.entry;
    const anvandningsform =
      optStr(rawProps.anvandningsform) ?? entry?.anvandningsform ?? null;
    const formulering =
      optStr(rawProps.formulering) ?? entry?.bestammelseformulering ?? '';

    if (layerName === 'anvandningsomrade') {
      const kombBet = optStr(rawProps.kombinerad_beteckning) ?? optStr(rawProps.beteckning);
      const primBet =
        optStr(rawProps.primar_beteckning) ??
        kombBet ??
        entry?.beteckning ??
        '';
      const resolvedKomb = kombBet ?? primBet;

      const secRefObj = isRecord(rawProps.sekundar_katalogreferens)
        ? rawProps.sekundar_katalogreferens
        : null;
      let secUuid =
        optStr(rawProps.sekundar_katalog_uuid) ??
        (secRefObj ? optStr(secRefObj.katalog_uuid) : null);
      if (!secUuid && secRefObj) {
        const secKod = optStr(secRefObj.bestammelsekod);
        if (secKod) {
          const secEntry = catalog.getByCode(secKod);
          if (secEntry) secUuid = secEntry.uuid;
          else unknownCodesSet.add(secKod);
        }
      }

      const props: FeatureProperties = {
        objekt_uuid: objUuid,
        anvandningsform,
        primar_beteckning: primBet,
        kombinerad_beteckning: resolvedKomb,
        katalog_uuid: catRef.katalogUuid,
        bestammelsekod: catRef.bestammelsekod,
        formulering,
        farg_namn: optStr(rawProps.farg_namn) ?? entry?.farg ?? null,
        sekundar_anvandning: optStr(rawProps.sekundar_anvandning),
        sekundar_katalog_uuid: secUuid,
        vertikal_avgransning_min: optNum(rawProps.vertikal_avgransning_min),
        vertikal_avgransning_max: optNum(rawProps.vertikal_avgransning_max),
      };

      layers.anvandningsomrade.push({
        fid: layers.anvandningsomrade.length + 1,
        geometry: geom,
        properties: props,
      });
      importedCount += 1;
      continue;
    }

    const beteckning = optStr(rawProps.beteckning) ?? entry?.beteckning ?? '';
    const kategori = optStr(rawProps.kategori) ?? entry?.kategori ?? '';
    const paramJson = serializeParameterJson(rawProps);

    if (layerName === 'egenskapsomrade') {
      const props: FeatureProperties = {
        objekt_uuid: objUuid,
        anvandningsform,
        kategori,
        beteckning,
        katalog_uuid: catRef.katalogUuid,
        bestammelsekod: catRef.bestammelsekod,
        formulering,
        symbol_typ: optStr(rawProps.symbol_typ) ?? entry?.symbol ?? null,
        sekundar_grans: optIntBool(rawProps.sekundar_grans, 0),
        parameter_json: paramJson,
      };
      layers.egenskapsomrade.push({
        fid: layers.egenskapsomrade.length + 1,
        geometry: geom,
        properties: props,
      });
      importedCount += 1;
    } else if (layerName === 'egenskapslinje') {
      const props: FeatureProperties = {
        objekt_uuid: objUuid,
        anvandningsform,
        kategori,
        beteckning,
        katalog_uuid: catRef.katalogUuid,
        bestammelsekod: catRef.bestammelsekod,
        formulering,
        symbol_typ: optStr(rawProps.symbol_typ) ?? entry?.symbol ?? null,
        parameter_json: paramJson,
      };
      layers.egenskapslinje.push({
        fid: layers.egenskapslinje.length + 1,
        geometry: geom,
        properties: props,
      });
      importedCount += 1;
    } else if (layerName === 'egenskapspunkt') {
      const props: FeatureProperties = {
        objekt_uuid: objUuid,
        anvandningsform,
        kategori,
        beteckning,
        katalog_uuid: catRef.katalogUuid,
        bestammelsekod: catRef.bestammelsekod,
        formulering,
        symbol_typ: optStr(rawProps.symbol_typ) ?? entry?.symbol ?? null,
        varde_numeriskt: optNum(rawProps.varde_numeriskt),
        parameter_json: paramJson,
      };
      layers.egenskapspunkt.push({
        fid: layers.egenskapspunkt.length + 1,
        geometry: geom,
        properties: props,
      });
      importedCount += 1;
    } else if (layerName === 'administrativ_bestammelse') {
      const props: FeatureProperties = {
        objekt_uuid: objUuid,
        anvandningsform,
        kategori,
        beteckning,
        katalog_uuid: catRef.katalogUuid,
        bestammelsekod: catRef.bestammelsekod,
        formulering,
        galler_hela_planomradet: optIntBool(rawProps.galler_hela_planomradet, geom ? 0 : 1),
        parameter_json: paramJson,
      };
      layers.administrativ_bestammelse.push({
        fid: layers.administrativ_bestammelse.length + 1,
        geometry: geom,
        properties: props,
      });
      importedCount += 1;
    }
  }

  // If planmetadata existed without a Planomrade feature, warn clearly
  if (layers.planomrade.length === 0) {
    warnings.push("NGP-filen saknade objekt i 'planomrade'.");
  }

  applySyncedPlanbestammelser(layers, catalog);
  const metadata = extractPlanMetadata(layers.planomrade);
  const doc = syncEngineLayersToGpkgDoc(null, layers, targetCrs);

  return {
    doc,
    layers,
    metadata,
    sourceCrs,
    targetCrs,
    warnings,
    importedCount,
    unknownProvisionCodes: Array.from(unknownCodesSet),
  };
}
