import { gunzipSync } from 'fflate';
import type { SqlJsStatic } from 'sql.js';
import sqlWasmGzBase64 from '../assets/sql-wasm.wasm.gz?base64';
import {
  DETALJPLAN_LAYER_NAMES,
  LAYER_SPECS,
  resolveCrsInfo,
  WGS84_WKT,
} from '../engine/schema';
import type { EngineGeometry, PlanLayersMap } from '../engine/types';
import {
  BASELINE_SRS,
  exportGpkgWithWasm,
  GPKG_APPLICATION_ID,
  GPKG_USER_VERSION,
  initSqlJsWithWasm,
  loadGpkgWithWasm,
  type GpkgDocument,
  type GpkgFeature,
  type GpkgLayer,
  type GpkgSrs,
} from './gpkgCore';
import { coerceGeometryType, geometryBounds, type WkbGeometry } from './wkb';

export * from './gpkgCore';

let cachedWasmBinary: Uint8Array | null = null;

function decodeBase64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function getUnpackedSqlWasm(): Uint8Array {
  if (!cachedWasmBinary) {
    const gzBytes = decodeBase64ToBytes(sqlWasmGzBase64);
    cachedWasmBinary = gunzipSync(gzBytes);
  }
  return cachedWasmBinary;
}

export function initGpkgEngine(): Promise<SqlJsStatic> {
  return initSqlJsWithWasm(getUnpackedSqlWasm());
}

export function loadGpkg(bytes: Uint8Array): Promise<GpkgDocument> {
  return loadGpkgWithWasm(bytes, getUnpackedSqlWasm());
}

export function exportGpkg(doc: GpkgDocument): Promise<Uint8Array> {
  return exportGpkgWithWasm(doc, getUnpackedSqlWasm());
}

function engineGeomToWkb(geom: EngineGeometry | null): WkbGeometry | null {
  if (!geom) return null;
  if (geom.type === 'MultiPolygonZ') {
    return { type: 'MultiPolygon', coordinates: geom.coordinates };
  }
  if (geom.type === 'GeometryCollection') {
    return {
      type: 'GeometryCollection',
      geometries: geom.geometries
        .map((sub) => engineGeomToWkb(sub))
        .filter((g): g is WkbGeometry => g !== null),
    };
  }
  return geom as WkbGeometry;
}

export function createEmptyPlanGpkg(crs = 'EPSG:3011'): GpkgDocument {
  const crsInfo = resolveCrsInfo(crs);
  const srsList: GpkgSrs[] = [
    ...BASELINE_SRS,
    {
      srsName: crsInfo.name,
      srsId: crsInfo.epsgCode,
      organization: 'EPSG',
      organizationCoordsysId: crsInfo.epsgCode,
      definition: crsInfo.wkt,
      description: crsInfo.name,
    },
    {
      srsName: 'WGS 84 geodetic',
      srsId: 4326,
      organization: 'EPSG',
      organizationCoordsysId: 4326,
      definition: WGS84_WKT,
      description: 'WGS 84',
    },
  ];
  const dedupSrs = Array.from(new Map(srsList.map((s) => [s.srsId, s])).values());

  const layers: Record<string, GpkgLayer> = {};
  const layerOrder: string[] = [];

  for (const tableName of DETALJPLAN_LAYER_NAMES) {
    const spec = LAYER_SPECS[tableName];
    const isSpatial = spec.geometryType !== null;
    layers[tableName] = {
      tableName,
      dataType: isSpatial ? 'features' : 'attributes',
      identifier: tableName,
      description: '',
      srsId: isSpatial ? crsInfo.epsgCode : null,
      geometryColumn: isSpatial ? 'geom' : null,
      geometryTypeName: spec.geometryType,
      hasZ: spec.hasZ,
      hasM: false,
      minX: null,
      minY: null,
      maxX: null,
      maxY: null,
      pkColumn: 'fid',
      columns: spec.fields.map((f) => ({
        name: f.name,
        sqlType: f.sqlType,
        notNull: false,
        defaultValue:
          typeof f.defaultValue === 'boolean' ? (f.defaultValue ? 1 : 0) : f.defaultValue,
        primaryKey: false,
      })),
      features: [],
    };
    layerOrder.push(tableName);
  }

  return {
    applicationId: GPKG_APPLICATION_ID,
    userVersion: GPKG_USER_VERSION,
    srsList: dedupSrs,
    layers,
    layerOrder,
  };
}

export function syncEngineLayersToGpkgDoc(
  existingDoc: GpkgDocument | null,
  engineLayers: PlanLayersMap,
  crs = 'EPSG:3011',
): GpkgDocument {
  const base = existingDoc ?? createEmptyPlanGpkg(crs);
  const crsInfo = resolveCrsInfo(crs);
  const emptyRef = createEmptyPlanGpkg(crs);

  const nextSrsList = base.srsList.some((s) => s.srsId === crsInfo.epsgCode)
    ? base.srsList
    : [
        ...base.srsList,
        {
          srsName: crsInfo.name,
          srsId: crsInfo.epsgCode,
          organization: 'EPSG',
          organizationCoordsysId: crsInfo.epsgCode,
          definition: crsInfo.wkt,
          description: crsInfo.name,
        },
      ];

  const nextLayers: Record<string, GpkgLayer> = { ...base.layers };
  const nextOrder = [...base.layerOrder];

  for (const tableName of DETALJPLAN_LAYER_NAMES) {
    const template = nextLayers[tableName] ?? emptyRef.layers[tableName];
    if (!nextOrder.includes(tableName)) {
      nextOrder.push(tableName);
    }
    const isSpatial = template.geometryColumn !== null && template.dataType === 'features';
    const rawFeatures = engineLayers[tableName];
    let minX: number | null = null;
    let minY: number | null = null;
    let maxX: number | null = null;
    let maxY: number | null = null;

    const features: GpkgFeature[] = rawFeatures.map((feat, idx) => {
      let wkb = isSpatial ? engineGeomToWkb(feat.geometry) : null;
      if (wkb && template.geometryTypeName) {
        wkb = coerceGeometryType(wkb, template.geometryTypeName);
        const b = geometryBounds(wkb);
        if (b) {
          minX = minX === null ? b.minX : Math.min(minX, b.minX);
          minY = minY === null ? b.minY : Math.min(minY, b.minY);
          maxX = maxX === null ? b.maxX : Math.max(maxX, b.maxX);
          maxY = maxY === null ? b.maxY : Math.max(maxY, b.maxY);
        }
      }
      const props: Record<string, string | number | null> = {};
      const toSqlScalar = (v: unknown): string | number | null => {
        if (v === undefined || v === null) return null;
        if (typeof v === 'boolean') return v ? 1 : 0;
        if (typeof v === 'number' || typeof v === 'string') return v;
        return String(v);
      };
      for (const col of template.columns) {
        const val = feat.properties[col.name];
        props[col.name] = val === undefined ? col.defaultValue : toSqlScalar(val);
      }
      for (const [k, v] of Object.entries(feat.properties)) {
        if (!(k in props)) props[k] = toSqlScalar(v);
      }
      return {
        fid: feat.fid ?? idx + 1,
        geometry: wkb,
        properties: props,
      };
    });

    nextLayers[tableName] = {
      ...template,
      srsId: isSpatial ? crsInfo.epsgCode : template.srsId,
      minX,
      minY,
      maxX,
      maxY,
      features,
    };
  }

  return {
    applicationId: base.applicationId || GPKG_APPLICATION_ID,
    userVersion: base.userVersion || GPKG_USER_VERSION,
    srsList: nextSrsList,
    layers: nextLayers,
    layerOrder: nextOrder,
  };
}
