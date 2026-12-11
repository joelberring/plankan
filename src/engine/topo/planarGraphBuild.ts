import { BoverketCatalog } from '../catalog';
import { applySyncedPlanbestammelser } from '../schema';
import type {
  Coord2D,
  EngineFeature,
  EngineGeometry,
  FeatureProperties,
  MultiPolygon2D,
  PlanLayersMap,
  PlanMetadata,
  PlanProject,
  Polygon2D,
  PropertyScalar,
  Ring2D,
} from '../types';
import { cloneProps, ensureCCWRing, ensureCWRing } from './geom2d';
import {
  type BoundaryRole,
  type FaceLayerName,
  GEOM_TOL_M,
  type PlanarGraphHost,
} from './types';

export function buildPlanarGraphFromProject<T extends PlanarGraphHost>(
  graph: T,
  project: PlanProject,
  nodeTolM = GEOM_TOL_M,
): T {
  const extractPolys = (geom: EngineGeometry | null): Polygon2D[] => {
    if (!geom) return [];
    if (geom.type === 'Polygon') {
      return [geom.coordinates.map((ring) => ring.map(([x, y]): Coord2D => [x, y]))];
    }
    if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
      return geom.coordinates.map((poly) =>
        poly.map((ring) => ring.map(([x, y]): Coord2D => [x, y])),
      );
    }
    return [];
  };

  const extractLines = (geom: EngineGeometry | null): Coord2D[][] => {
    if (!geom) return [];
    if (geom.type === 'LineString') {
      return [geom.coordinates.map(([x, y]): Coord2D => [x, y])];
    }
    if (geom.type === 'MultiLineString') {
      return geom.coordinates.map((line) => line.map(([x, y]): Coord2D => [x, y]));
    }
    return [];
  };

  const ingestFaceLayer = (
    layerName: FaceLayerName,
    defaultRole: BoundaryRole,
  ): void => {
    for (const feat of project.layers[layerName]) {
      const polys = extractPolys(feat.geometry);
      const role: BoundaryRole =
        layerName === 'egenskapsomrade' && Number(feat.properties['sekundar_grans'] ?? 0) === 1
          ? 'sekundar_egenskapsgrans'
          : defaultRole;
      for (const poly of polys) {
        if (poly.length === 0 || poly[0].length < 3) continue;
        const outer = ensureCCWRing(poly[0]);
        const holes = poly.slice(1).map(ensureCWRing).filter((h) => h.length >= 4);
        const outerEdges = graph.addEdge(outer, [role], {}, {
          snapTolM: nodeTolM,
          autoNodeIntersections: false,
        });
        const holeEdges = holes.map((h) =>
          graph.addEdge(h, [role], {}, { snapTolM: nodeTolM, autoNodeIntersections: false }),
        );
        graph.addFace(
          layerName,
          outer,
          holes,
          feat.properties,
          role,
          outerEdges,
          holeEdges,
        );
      }
    }
  };

  // Ingest planomrade first so anvandningsomrade & egenskapsomrade snap onto its outer border cleanly
  ingestFaceLayer('planomrade', 'planomradesgrans');
  ingestFaceLayer('anvandningsomrade', 'anvandningsgrans');
  ingestFaceLayer('egenskapsomrade', 'egenskapsgrans');
  ingestFaceLayer('illustration_yta', 'illustration');

  for (const feat of project.layers.egenskapslinje) {
    for (const line of extractLines(feat.geometry)) {
      graph.addEdge(line, ['egenskapslinje'], feat.properties, {
        snapTolM: nodeTolM,
        autoNodeIntersections: false,
      });
    }
  }

  for (const ptLayer of ['egenskapspunkt', 'illustration_punkt'] as const) {
    for (const feat of project.layers[ptLayer]) {
      if (feat.geometry && feat.geometry.type === 'Point') {
        graph.addPointFeature(
          ptLayer,
          feat.geometry.coordinates[0],
          feat.geometry.coordinates[1],
          feat.properties,
        );
      }
    }
  }

  for (const feat of project.layers.administrativ_bestammelse) {
    if (
      feat.geometry &&
      (feat.geometry.type === 'LineString' || feat.geometry.type === 'MultiLineString')
    ) {
      for (const line of extractLines(feat.geometry)) {
        graph.addEdge(line, ['administrativ_grans'], feat.properties, {
          snapTolM: nodeTolM,
          autoNodeIntersections: false,
        });
      }
    } else {
      graph.addAdminFeature(feat.properties, feat.geometry);
    }
  }

  graph.extraLayers = {
    illustration_linje: [...project.layers.illustration_linje],
    illustration_punkt: [...project.layers.illustration_punkt],
    byggratt_3d: [...project.layers.byggratt_3d],
  };

  return graph;
}

export function exportPlanarGraphToProject(
  host: PlanarGraphHost,
  metadata: PlanMetadata | null,
  crs = 'EPSG:3011',
): PlanProject {
  const faceLayers: Record<FaceLayerName, EngineFeature[]> = {
    planomrade: [],
    anvandningsomrade: [],
    egenskapsomrade: [],
    illustration_yta: [],
  };

  const planomradePolys: Polygon2D[] = [];
  let planomradeProps: FeatureProperties | null = null;

  for (const face of host.faces.values()) {
    host.syncFaceRingsFromEdges(face);
    const outer = ensureCCWRing(face.outer);
    if (outer.length < 4) continue;
    const holes = face.holes.map(ensureCWRing).filter((h) => h.length >= 4);
    const poly: Polygon2D = [outer as Ring2D, ...holes.map((h) => h as Ring2D)];
    if (face.layer === 'planomrade') {
      planomradePolys.push(poly);
      if (!planomradeProps) {
        const props = cloneProps(face.properties);
        if (metadata) {
          const metaRec = metadata as unknown as Record<string, PropertyScalar>;
          for (const [k, v] of Object.entries(metaRec)) {
            if (v !== undefined) props[k] = v;
          }
        }
        planomradeProps = props;
      }
      continue;
    }
    const geom: EngineGeometry = {
      type: 'MultiPolygon',
      coordinates: [poly] as MultiPolygon2D,
    };
    faceLayers[face.layer].push({
      fid: faceLayers[face.layer].length + 1,
      geometry: geom,
      properties: cloneProps(face.properties),
    });
  }

  if (planomradePolys.length > 0 && planomradeProps) {
    faceLayers.planomrade.push({
      fid: 1,
      geometry: {
        type: 'MultiPolygon',
        coordinates: planomradePolys as MultiPolygon2D,
      },
      properties: planomradeProps,
    });
  }

  const egenskapslinje: EngineFeature[] = [];
  for (const edge of host.edges.values()) {
    if (!edge.roles.includes('egenskapslinje')) continue;
    const poly = host.getEdgePolyline(edge.id);
    if (poly.length < 2) continue;
    const provisions = host.getEdgeLineProvisions(edge.id);
    for (const provProps of provisions) {
      egenskapslinje.push({
        fid: egenskapslinje.length + 1,
        geometry: {
          type: 'MultiLineString',
          coordinates: [poly],
        },
        properties: cloneProps(provProps),
      });
    }
  }

  const egenskapspunkt: EngineFeature[] = [];
  const illPunkt: EngineFeature[] = [];
  for (const pt of host.points.values()) {
    const feat: EngineFeature = {
      fid: (pt.layer === 'egenskapspunkt' ? egenskapspunkt.length : illPunkt.length) + 1,
      geometry: { type: 'Point', coordinates: [pt.x, pt.y] },
      properties: cloneProps(pt.properties),
    };
    if (pt.layer === 'egenskapspunkt') egenskapspunkt.push(feat);
    else illPunkt.push(feat);
  }

  const administrativ_bestammelse: EngineFeature[] = [];
  for (const af of host.adminFeatures.values()) {
    administrativ_bestammelse.push({
      fid: administrativ_bestammelse.length + 1,
      geometry: af.geometry,
      properties: cloneProps(af.properties),
    });
  }
  for (const edge of host.edges.values()) {
    if (!edge.roles.includes('administrativ_grans')) continue;
    if (!String(edge.properties['katalog_uuid'] ?? '').trim()) continue;
    const poly = host.getEdgePolyline(edge.id);
    if (poly.length < 2) continue;
    const props = cloneProps(edge.properties);
    if (props['galler_hela_planomradet'] === undefined) {
      props['galler_hela_planomradet'] = 0;
    }
    administrativ_bestammelse.push({
      fid: administrativ_bestammelse.length + 1,
      geometry: {
        type: 'MultiLineString',
        coordinates: [poly],
      },
      properties: props,
    });
  }

  const layers: PlanLayersMap = {
    planomrade: faceLayers.planomrade,
    anvandningsomrade: faceLayers.anvandningsomrade,
    egenskapsomrade: faceLayers.egenskapsomrade,
    egenskapslinje,
    egenskapspunkt,
    administrativ_bestammelse,
    planbestammelser: [],
    illustration_yta: faceLayers.illustration_yta,
    illustration_linje: [...host.extraLayers.illustration_linje],
    illustration_punkt:
      illPunkt.length > 0 ? illPunkt : [...host.extraLayers.illustration_punkt],
    byggratt_3d: [...host.extraLayers.byggratt_3d],
  };

  applySyncedPlanbestammelser(layers, BoverketCatalog.load());

  return {
    crs,
    metadata,
    layers,
  };
}
