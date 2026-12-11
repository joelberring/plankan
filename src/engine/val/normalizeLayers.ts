import type {
  DetaljplanLayerName,
  EngineFeature,
  EngineGeometry,
  PlanLayersMap,
} from '../types';

export interface GenericGeometryLike {
  readonly type: string;
  readonly coordinates?: unknown;
  readonly geometries?: readonly GenericGeometryLike[];
}

function toCoord2DOr3D(raw: readonly number[]): readonly [number, number] | readonly [number, number, number] {
  if (raw.length >= 3 && Number.isFinite(raw[2])) {
    return [raw[0], raw[1], raw[2]];
  }
  return [raw[0] ?? 0, raw[1] ?? 0];
}

function toCoord2D(raw: readonly number[]): readonly [number, number] {
  return [raw[0] ?? 0, raw[1] ?? 0];
}

function normalizeGenericGeometry(geom: GenericGeometryLike | null): EngineGeometry | null {
  if (!geom) return null;
  switch (geom.type) {
    case 'Point': {
      const c = geom.coordinates as readonly number[];
      return { type: 'Point', coordinates: toCoord2DOr3D(c) };
    }
    case 'LineString': {
      const cs = geom.coordinates as readonly (readonly number[])[];
      return { type: 'LineString', coordinates: cs.map(toCoord2DOr3D) };
    }
    case 'Polygon': {
      const rings = geom.coordinates as readonly (readonly (readonly number[])[])[];
      return { type: 'Polygon', coordinates: rings.map((r) => r.map(toCoord2D)) };
    }
    case 'MultiPoint': {
      const cs = geom.coordinates as readonly (readonly number[])[];
      return { type: 'MultiPoint', coordinates: cs.map(toCoord2DOr3D) };
    }
    case 'MultiLineString': {
      const lines = geom.coordinates as readonly (readonly (readonly number[])[])[];
      return { type: 'MultiLineString', coordinates: lines.map((l) => l.map(toCoord2D)) };
    }
    case 'MultiPolygon': {
      const polys = geom.coordinates as readonly (readonly (readonly (readonly number[])[])[])[];
      const hasZ = polys.some((p) => p.some((r) => r.some((c) => c.length >= 3 && Number.isFinite(c[2]))));
      if (hasZ) {
        return {
          type: 'MultiPolygonZ',
          coordinates: polys.map((p) =>
            p.map((r) =>
              r.map((c): readonly [number, number, number] => [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0]),
            ),
          ),
        };
      }
      return {
        type: 'MultiPolygon',
        coordinates: polys.map((p) => p.map((r) => r.map(toCoord2D))),
      };
    }
    case 'MultiPolygonZ': {
      const polys = geom.coordinates as readonly (readonly (readonly (readonly number[])[])[])[];
      return {
        type: 'MultiPolygonZ',
        coordinates: polys.map((p) =>
          p.map((r) =>
            r.map((c): readonly [number, number, number] => [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0]),
          ),
        ),
      };
    }
    case 'GeometryCollection': {
      const geoms = (geom.geometries ?? [])
        .map(normalizeGenericGeometry)
        .filter((g): g is EngineGeometry => g !== null);
      return { type: 'GeometryCollection', geometries: geoms };
    }
    default:
      return null;
  }
}

export function gpkgLayersToEngineLayers(
  layers: Record<
    string,
    {
      features: ReadonlyArray<{
        fid: number | null;
        geometry: GenericGeometryLike | null;
        properties: Record<string, string | number | null>;
      }>;
    }
  >,
): PlanLayersMap {
  const get = (name: DetaljplanLayerName): EngineFeature[] => {
    const lyr = layers[name];
    if (!lyr) return [];
    return lyr.features.map((f) => ({
      fid: f.fid,
      geometry: normalizeGenericGeometry(f.geometry),
      properties: { ...f.properties },
    }));
  };

  return {
    planomrade: get('planomrade'),
    anvandningsomrade: get('anvandningsomrade'),
    egenskapsomrade: get('egenskapsomrade'),
    egenskapslinje: get('egenskapslinje'),
    egenskapspunkt: get('egenskapspunkt'),
    administrativ_bestammelse: get('administrativ_bestammelse'),
    planbestammelser: get('planbestammelser'),
    illustration_yta: get('illustration_yta'),
    illustration_linje: get('illustration_linje'),
    illustration_punkt: get('illustration_punkt'),
    byggratt_3d: get('byggratt_3d'),
  };
}
