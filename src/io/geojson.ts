import type { EngineFeature, EngineGeometry, FeatureProperties, PropertyScalar } from '../engine';

export interface GeoJsonFeature {
  type: 'Feature';
  id?: number | string;
  geometry: EngineGeometry | null;
  properties: Record<string, PropertyScalar>;
}

export interface GeoJsonFeatureCollection {
  type: 'FeatureCollection';
  name?: string;
  crs?: {
    type: 'name';
    properties: { name: string };
  };
  features: GeoJsonFeature[];
}

export function featuresToGeoJson(
  features: readonly EngineFeature[],
  opts?: { name?: string; crs?: string },
): GeoJsonFeatureCollection {
  const fc: GeoJsonFeatureCollection = {
    type: 'FeatureCollection',
    features: features.map((f) => ({
      type: 'Feature',
      ...(f.fid !== null ? { id: f.fid } : {}),
      geometry: f.geometry,
      properties: { ...f.properties },
    })),
  };
  if (opts?.name) fc.name = opts.name;
  if (opts?.crs) {
    fc.crs = {
      type: 'name',
      properties: { name: opts.crs },
    };
  }
  return fc;
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function toPropertyScalar(val: unknown): PropertyScalar {
  if (val === null || val === undefined) return null;
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return val;
  }
  return JSON.stringify(val);
}

export function geoJsonToFeatures(jsonText: string): {
  crs: string | null;
  features: EngineFeature[];
} {
  const parsed: unknown = JSON.parse(jsonText);
  if (!isRecord(parsed)) {
    throw new Error('Ogiltig GeoJSON: rotvärdet måste vara ett JSON-objekt');
  }

  let crs: string | null = null;
  if (isRecord(parsed.crs) && isRecord(parsed.crs.properties) && typeof parsed.crs.properties.name === 'string') {
    crs = parsed.crs.properties.name;
  }

  const rawFeatures =
    parsed.type === 'FeatureCollection' && Array.isArray(parsed.features)
      ? parsed.features
      : parsed.type === 'Feature'
        ? [parsed]
        : [];

  const features: EngineFeature[] = [];
  for (let i = 0; i < rawFeatures.length; i++) {
    const item = rawFeatures[i];
    if (!isRecord(item)) continue;
    const rawGeom = item.geometry;
    const geometry = isRecord(rawGeom) ? (rawGeom as unknown as EngineGeometry) : null;
    const rawProps = isRecord(item.properties) ? item.properties : {};
    const properties: FeatureProperties = {};
    for (const [k, v] of Object.entries(rawProps)) {
      properties[k] = toPropertyScalar(v);
    }
    const fid = typeof item.id === 'number' && Number.isInteger(item.id) ? item.id : null;
    features.push({ fid, geometry, properties });
  }

  return { crs, features };
}
