import { BoverketCatalog } from '../catalog';
import { NAMESPACE_URL, uuidv5 } from '../schema';
import type { FeatureProperties, PlanLayersMap, PropertyScalar } from '../types';
import type { ActivePlanProvision } from './types';

function propStr(p: FeatureProperties, key: string): string {
  const val: PropertyScalar | undefined = p[key];
  return val === null || val === undefined ? '' : String(val);
}

function propOptStr(p: FeatureProperties, key: string): string | null {
  const val: PropertyScalar | undefined = p[key];
  if (val === null || val === undefined) return null;
  const s = String(val);
  return s === '' ? null : s;
}

function propOptNum(p: FeatureProperties, key: string): number | null {
  const val: PropertyScalar | undefined = p[key];
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function extractActivePlanProvisions(
  layers: Partial<PlanLayersMap>,
  catalog?: BoverketCatalog,
): readonly ActivePlanProvision[] {
  const cat = catalog ?? BoverketCatalog.load();

  const objektMap = new Map<string, string[]>();
  const symbolMap = new Map<string, string>();
  const numMap = new Map<string, number>();
  const fallbackRows = new Map<string, ActivePlanProvision>();

  const recordSpatial = (args: {
    bet: string;
    kUuid: string;
    form: string;
    objUuid: string;
    kod?: string;
    anvForm?: string | null;
    typ?: string;
    kat?: string;
    bfsSec?: number | null;
    sym?: string | null;
    numVal?: number | null;
  }): void => {
    const b = args.bet.trim();
    const k = args.kUuid.trim();
    const f = args.form.trim();
    if (!b && !k && !f) return;
    const key = `${b}\0${k}\0${f}`;

    if (args.objUuid) {
      let arr = objektMap.get(key);
      if (!arr) {
        arr = [];
        objektMap.set(key, arr);
      }
      if (!arr.includes(args.objUuid)) {
        arr.push(args.objUuid);
      }
    }
    if (args.sym && !symbolMap.has(key)) {
      symbolMap.set(key, args.sym);
    }
    if (args.numVal !== null && args.numVal !== undefined && !numMap.has(key)) {
      numMap.set(key, Number(args.numVal));
    }
    if (!fallbackRows.has(key)) {
      const objs = objektMap.get(key) ?? [];
      fallbackRows.set(key, {
        bestammelseUuid: uuidv5(NAMESPACE_URL, `${b}|${k}|${f}`),
        katalogUuid: k,
        bestammelsekod: args.kod ?? '',
        beteckning: b,
        formulering: f,
        anvandningsform: args.anvForm ?? null,
        bestammelsetyp: args.typ ?? '',
        bfsSektion: args.bfsSec ?? null,
        kategori: args.kat ?? '',
        objektUuids: objs,
        objektUuid: objs[0] ?? null,
        symbolTyp: symbolMap.get(key) ?? null,
        vardeNumeriskt: numMap.get(key) ?? null,
      });
    }
  };

  for (const feat of layers.anvandningsomrade ?? []) {
    const p = feat.properties ?? {};
    const bet = propStr(p, 'kombinerad_beteckning') || propStr(p, 'primar_beteckning');
    const kUuid = propStr(p, 'katalog_uuid');
    const form = propStr(p, 'formulering');
    const objUuid = propStr(p, 'objekt_uuid');
    recordSpatial({
      bet,
      kUuid,
      form,
      objUuid,
      kod: propStr(p, 'bestammelsekod'),
      anvForm: propOptStr(p, 'anvandningsform'),
      typ: 'Användningsbestämmelse',
      bfsSec: 2,
    });

    const secUuid = propStr(p, 'sekundar_katalog_uuid').trim();
    if (secUuid) {
      const secEntry = cat.getByUuid(secUuid);
      const secBet =
        propStr(p, 'sekundar_anvandning') || (secEntry ? secEntry.beteckning : '');
      const secForm =
        (secEntry ? secEntry.bestammelseformulering : '') ||
        propStr(p, 'sekundar_anvandning');
      recordSpatial({
        bet: secBet,
        kUuid: secUuid,
        form: secForm,
        objUuid,
        kod: secEntry ? secEntry.bestammelsekod : '',
        anvForm: (secEntry ? secEntry.anvandningsform : null) ?? propOptStr(p, 'anvandningsform'),
        typ: 'Användningsbestämmelse',
        bfsSec: 2,
      });
    }
  }

  const egLayers = [
    ...(layers.egenskapsomrade ?? []),
    ...(layers.egenskapslinje ?? []),
    ...(layers.egenskapspunkt ?? []),
  ];
  for (const feat of egLayers) {
    const p = feat.properties ?? {};
    const anvForm = propOptStr(p, 'anvandningsform');
    const anvLow = (anvForm ?? '').toLowerCase();
    const bfsSec = anvLow === 'allmän plats' ? 3 : anvLow === 'vattenområde' ? 5 : 4;
    recordSpatial({
      bet: propStr(p, 'beteckning'),
      kUuid: propStr(p, 'katalog_uuid'),
      form: propStr(p, 'formulering'),
      objUuid: propStr(p, 'objekt_uuid'),
      kod: propStr(p, 'bestammelsekod'),
      anvForm,
      typ: 'Egenskapsbestämmelse',
      kat: propStr(p, 'kategori'),
      bfsSec,
      sym: propOptStr(p, 'symbol_typ'),
      numVal: propOptNum(p, 'varde_numeriskt'),
    });
  }

  for (const feat of layers.administrativ_bestammelse ?? []) {
    const p = feat.properties ?? {};
    recordSpatial({
      bet: propStr(p, 'beteckning'),
      kUuid: propStr(p, 'katalog_uuid'),
      form: propStr(p, 'formulering'),
      objUuid: propStr(p, 'objekt_uuid'),
      kod: propStr(p, 'bestammelsekod'),
      anvForm: propOptStr(p, 'anvandningsform'),
      typ: 'Administrativ bestämmelse',
      kat: propStr(p, 'kategori'),
      bfsSec: 6,
    });
  }

  const pbFeats = layers.planbestammelser ?? [];
  const results: ActivePlanProvision[] = [];

  if (pbFeats.length > 0) {
    for (const feat of pbFeats) {
      const props = feat.properties ?? {};
      const bet = propStr(props, 'beteckning').trim();
      const kUuid = propStr(props, 'katalog_uuid').trim();
      const form = propStr(props, 'formulering').trim();
      const key = `${bet}\0${kUuid}\0${form}`;
      const objs = [...(objektMap.get(key) ?? [])];
      const entry = kUuid ? cat.getByUuid(kUuid) : null;
      const bestUuid =
        propStr(props, 'bestammelse_uuid').trim() ||
        uuidv5(NAMESPACE_URL, `${bet}|${kUuid}|${form}`);

      results.push({
        bestammelseUuid: bestUuid,
        katalogUuid: kUuid,
        bestammelsekod:
          propStr(props, 'bestammelsekod') || (entry ? entry.bestammelsekod : ''),
        beteckning: bet,
        formulering: form,
        anvandningsform:
          propOptStr(props, 'anvandningsform') ?? (entry ? entry.anvandningsform : null),
        bestammelsetyp:
          propStr(props, 'bestammelsetyp') || (entry ? entry.bestammelsetyp : ''),
        bfsSektion: propOptNum(props, 'bfs_sektion'),
        kategori: propStr(props, 'kategori') || (entry ? entry.kategori : ''),
        objektUuids: objs,
        objektUuid: objs[0] ?? null,
        symbolTyp: symbolMap.get(key) ?? null,
        vardeNumeriskt: numMap.get(key) ?? null,
      });
    }
    return results;
  }

  for (const [key, row] of fallbackRows.entries()) {
    const objs = [...(objektMap.get(key) ?? [])];
    const entry = row.katalogUuid ? cat.getByUuid(row.katalogUuid) : null;
    results.push({
      ...row,
      bestammelsekod: row.bestammelsekod || (entry ? entry.bestammelsekod : ''),
      anvandningsform: row.anvandningsform ?? (entry ? entry.anvandningsform : null),
      bestammelsetyp: row.bestammelsetyp || (entry ? entry.bestammelsetyp : ''),
      kategori: row.kategori || (entry ? entry.kategori : ''),
      objektUuids: objs,
      objektUuid: objs[0] ?? null,
      symbolTyp: symbolMap.get(key) ?? null,
      vardeNumeriskt: numMap.get(key) ?? null,
    });
  }
  return results;
}
