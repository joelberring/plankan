import type { BoverketCatalog, ProvisionEntry } from '../../engine/catalog';
import { LAYER_SPECS, NAMESPACE_URL, uuidv5 } from '../../engine/schema';
import type {
  DetaljplanLayerName,
  EngineGeometry,
  FeatureProperties,
  PlanLayersMap,
} from '../../engine/types';
import { isRecord, optNum, optStr, type LegalSpatialLayerName } from './types';

export function classifyFeatureLayer(
  props: Record<string, unknown>,
  geom: EngineGeometry | null,
): LegalSpatialLayerName | 'ignore' | null {
  const rawType =
    optStr(props.objekt_typ) ??
    optStr(props.featureType) ??
    optStr(props.objekttyp) ??
    optStr(props.layer) ??
    '';
  const norm = rawType.replace(/[^a-zåäö0-9]/gi, '').toLowerCase();

  if (norm.includes('illustration') || norm.includes('byggratt') || norm.startsWith('gk')) {
    return 'ignore';
  }
  if (norm === 'planomrade' || norm === 'planområde') return 'planomrade';
  if (
    norm === 'anvandningsomrade' ||
    norm === 'användningsområde' ||
    norm === 'anvandningsbestammelse' ||
    norm === 'användningsbestämmelse'
  ) {
    return 'anvandningsomrade';
  }
  if (norm === 'egenskapsomrade' || norm === 'egenskapsområde') return 'egenskapsomrade';
  if (norm === 'egenskapslinje') return 'egenskapslinje';
  if (norm === 'egenskapspunkt') return 'egenskapspunkt';
  if (norm === 'administrativbestammelse' || norm === 'administrativ') {
    return 'administrativ_bestammelse';
  }
  if (norm === 'egenskapsbestammelse') {
    if (geom?.type === 'Point' || geom?.type === 'MultiPoint') return 'egenskapspunkt';
    if (geom?.type === 'LineString' || geom?.type === 'MultiLineString') return 'egenskapslinje';
    return 'egenskapsomrade';
  }

  // Fallback by nested NGP v4 property objects
  if (isRecord(props.anvandningsbestammelse)) return 'anvandningsomrade';
  if (isRecord(props.administrativBestammelse)) return 'administrativ_bestammelse';
  if (isRecord(props.egenskapsbestammelse)) {
    if (geom?.type === 'Point' || geom?.type === 'MultiPoint') return 'egenskapspunkt';
    if (geom?.type === 'LineString' || geom?.type === 'MultiLineString') return 'egenskapslinje';
    return 'egenskapsomrade';
  }
  if (!norm && optStr(props.plan_uuid) && optStr(props.plannamn)) {
    return 'planomrade';
  }
  return null;
}

export function mergeNestedProps(rawProps: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...rawProps };
  for (const nestedKey of [
    'anvandningsbestammelse',
    'egenskapsbestammelse',
    'administrativBestammelse',
    'administrativ_bestammelse',
  ]) {
    const nested = rawProps[nestedKey];
    if (isRecord(nested)) {
      for (const [k, v] of Object.entries(nested)) {
        if (merged[k] === undefined || merged[k] === null) {
          merged[k] = v;
        }
      }
    }
  }
  return merged;
}

export function resolveCatalogRef(
  props: Record<string, unknown>,
  catalog: BoverketCatalog,
  preferredType?: string,
): {
  katalogUuid: string;
  bestammelsekod: string;
  entry: ProvisionEntry | null;
  unknownIdentifier: string | null;
  inactiveWarning: string | null;
} {
  const ref = isRecord(props.planbestammelsekatalogreferens)
    ? props.planbestammelsekatalogreferens
    : isRecord(props.katalogreferens)
      ? props.katalogreferens
      : null;

  let kUuid =
    optStr(props.katalog_uuid) ??
    (ref ? optStr(ref.katalog_uuid) ?? optStr(ref.uuid) : null) ??
    '';
  let bestKod =
    optStr(props.bestammelsekod) ??
    (ref ? optStr(ref.bestammelsekod) ?? optStr(ref.kod) : null) ??
    '';

  let entry = kUuid ? catalog.getByUuid(kUuid) : null;
  let inactiveWarning: string | null = null;

  if (!entry && kUuid && catalog.isInactiveUuid(kUuid)) {
    const inactive = catalog.getInactiveInfo(kUuid);
    inactiveWarning = `Bestämmelse '${kUuid}' (${inactive?.bestammelsekod ?? inactive?.beteckning ?? ''}) är inaktiv i Boverkets katalog Release 7.`;
    if (!bestKod && inactive?.bestammelsekod) {
      bestKod = inactive.bestammelsekod;
    }
  }

  if (!entry && bestKod) {
    const byCode = catalog.getByCode(bestKod);
    if (byCode) {
      entry = byCode;
      kUuid = byCode.uuid;
    }
  }

  if (!entry && !kUuid && !bestKod) {
    const bet = optStr(props.primar_beteckning) ?? optStr(props.beteckning);
    if (bet) {
      const candidates = catalog.search({
        query: bet,
        bestammelsetyp: preferredType ?? null,
      });
      const exact = candidates.find(
        (c) => c.beteckning.trim().toLowerCase() === bet.toLowerCase(),
      );
      if (exact) {
        entry = exact;
        kUuid = exact.uuid;
        bestKod = exact.bestammelsekod;
      }
    }
  }

  const resolvedKod = bestKod || (entry?.bestammelsekod ?? '');
  const unknownIdentifier =
    !entry && (kUuid || bestKod || optStr(props.beteckning))
      ? resolvedKod || kUuid || optStr(props.beteckning) || 'okänd'
      : null;

  return {
    katalogUuid: kUuid,
    bestammelsekod: resolvedKod,
    entry,
    unknownIdentifier,
    inactiveWarning,
  };
}

export function serializeParameterJson(props: Record<string, unknown>): string | null {
  const rawStr = optStr(props.parameter_json);
  if (rawStr !== null) return rawStr;
  const param = props.parametrar;
  if (param === undefined || param === null) return null;
  if (typeof param === 'string') return param.trim() || null;
  return JSON.stringify(param);
}

export function buildPlanomradeProperties(
  props: Record<string, unknown>,
  planMeta: Record<string, unknown> | null,
  targetCrs: string,
  index: number,
  warnings: string[],
): FeatureProperties {
  const pickStr = (key: string, fallback: string | null = null): string | null =>
    optStr(props[key]) ?? (planMeta ? optStr(planMeta[key]) : null) ?? fallback;

  const plannamn = pickStr('plannamn', 'Importerad detaljplan') ?? 'Importerad detaljplan';
  let planUuid = pickStr('plan_uuid');
  if (!planUuid) {
    planUuid = uuidv5(NAMESPACE_URL, `planomrade|${plannamn}|${index}`);
    warnings.push(`Planområde saknade 'plan_uuid'; genererade deterministiskt UUID (${planUuid}).`);
  }

  const gTid =
    optNum(props.genomforandetid_ar) ??
    (planMeta ? optNum(planMeta.genomforandetid_ar) : null);

  const out: FeatureProperties = {
    plan_uuid: planUuid,
    kommunkod: pickStr('kommunkod'),
    kommunnamn: pickStr('kommunnamn'),
    plannamn,
    diarienummer: pickStr('diarienummer'),
    aktbeteckning: pickStr('aktbeteckning'),
    lagrum: pickStr('lagrum', 'PBL (2010:900)') ?? 'PBL (2010:900)',
    status: pickStr('status'),
    skede: pickStr('skede'),
    datum_paborjad: pickStr('datum_paborjad'),
    datum_beslut: pickStr('datum_beslut'),
    datum_laga_kraft: pickStr('datum_laga_kraft'),
    genomforandetid_ar: gTid !== null ? Math.trunc(gTid) : null,
    huvudmannaskap: pickStr('huvudmannaskap'),
    crs_plan: targetCrs,
    crs_hojd: pickStr('crs_hojd', 'RH 2000') ?? 'RH 2000',
    grundkarta_datum: pickStr('grundkarta_datum'),
    upprattad_av: pickStr('upprattad_av'),
    katalog_release: pickStr('katalog_release', '7 (20251201)') ?? '7 (20251201)',
    stadsdel: pickStr('stadsdel'),
    planchef: pickStr('planchef'),
    planhandlaggare: pickStr('planhandlaggare'),
    kartingenjor: pickStr('kartingenjor'),
  };

  for (const field of LAYER_SPECS.planomrade.fields) {
    if (!(field.name in out)) {
      out[field.name] = field.defaultValue;
    }
  }
  return out;
}

export function emptyLayersMap(): PlanLayersMap {
  return {
    planomrade: [],
    anvandningsomrade: [],
    egenskapsomrade: [],
    egenskapslinje: [],
    egenskapspunkt: [],
    administrativ_bestammelse: [],
    planbestammelser: [],
    illustration_yta: [],
    illustration_linje: [],
    illustration_punkt: [],
    byggratt_3d: [],
  };
}

export function resolveObjektUuid(
  props: Record<string, unknown>,
  rawId: unknown,
  layerName: DetaljplanLayerName,
  idx: number,
): string {
  const existing = optStr(props.objekt_uuid);
  if (existing) return existing;
  const idStr = optStr(rawId);
  if (idStr && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idStr)) {
    return idStr;
  }
  return uuidv5(NAMESPACE_URL, `${layerName}|${idStr ?? idx}|${optStr(props.beteckning) ?? ''}`);
}
