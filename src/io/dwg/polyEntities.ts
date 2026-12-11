import type {
  Dwg3dFaceEntity,
  DwgEntity,
  DwgHatchEntity,
  DwgLWPolylineEntity,
  DwgPolyline2dEntity,
  DwgPolyline3dEntity,
  DwgSolidEntity,
  DwgSplineEntity,
} from '@mlightcad/libredwg-web';
import type { Coord2D } from '../../engine/types';
import { bulgedPoints, classifyDxfLayerToGrundkarta, evaluateBSpline } from '../dxf';
import { extractHatchAreas } from './hatch';
import {
  closeRing,
  dedupeSequential,
  isFinitePoint2D,
  LWPOLYLINE_FLAG_CLOSED,
  LWPOLYLINE_FLAG_HAS_ELEVATION,
  openRing,
  POLYLINE_FLAG_CLOSED,
  POLYLINE_FLAG_POLYFACE_MESH,
  POLYLINE_FLAG_POLYGON_MESH,
  roundElevationM,
  type DecodedItem,
} from './types';

export function decodeDwgPolyEntityPlanar(
  ent: DwgEntity,
  dxfLayer: string,
  sagitta: number,
  onSkip: () => void,
): DecodedItem[] {
  switch (ent.type) {
    case 'LWPOLYLINE': {
      const lwEnt = ent as DwgLWPolylineEntity;
      const closedFlag = (lwEnt.flag & LWPOLYLINE_FLAG_CLOSED) !== 0;
      const verts: { at: Coord2D; bulge: number }[] = [];
      for (const v of lwEnt.vertices ?? []) {
        if (!isFinitePoint2D(v)) continue;
        verts.push({
          at: [v.x, v.y],
          bulge: Number.isFinite(v.bulge) ? v.bulge : 0,
        });
      }
      const points = verts.some((v) => v.bulge !== 0)
        ? bulgedPoints(verts, closedFlag, sagitta)
        : verts.map((v) => v.at);
      if (points.length < 2) {
        onSkip();
        return [];
      }
      const open = openRing(points);
      const isClosed = closedFlag || open.length < points.length;
      const hasElevFlag = (lwEnt.flag & LWPOLYLINE_FLAG_HAS_ELEVATION) !== 0;
      const elev =
        Number.isFinite(lwEnt.elevation) && (hasElevFlag || lwEnt.elevation !== 0)
          ? roundElevationM(lwEnt.elevation)
          : null;
      const targetGroup = classifyDxfLayerToGrundkarta(dxfLayer);
      const treatAsArea =
        isClosed &&
        open.length >= 3 &&
        (targetGroup === 'gk_befintliga_byggnader' || targetGroup === 'gk_fastighetsgranser');
      return [
        {
          dxfLayer,
          geometry: treatAsArea
            ? { type: 'MultiPolygon', coordinates: [[closeRing(open)]] }
            : {
                type: 'MultiLineString',
                coordinates: [isClosed ? [...open, open[0]] : open],
              },
          isArea: treatAsArea,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'LWPOLYLINE',
            elevation: elev,
            hojd: elev !== null ? String(elev) : null,
          },
        },
      ];
    }

    case 'POLYLINE2D': {
      const p2Ent = ent as DwgPolyline2dEntity;
      if ((p2Ent.flag & (POLYLINE_FLAG_POLYGON_MESH | POLYLINE_FLAG_POLYFACE_MESH)) !== 0) {
        onSkip();
        return [];
      }
      const closedFlag = (p2Ent.flag & POLYLINE_FLAG_CLOSED) !== 0;
      const verts: { at: Coord2D; bulge: number }[] = [];
      let firstZ: number | undefined;
      for (const v of p2Ent.vertices ?? []) {
        if (!isFinitePoint2D(v)) continue;
        if (firstZ === undefined && Number.isFinite(v.z) && v.z !== 0) {
          firstZ = v.z;
        }
        verts.push({
          at: [v.x, v.y],
          bulge: Number.isFinite(v.bulge) ? v.bulge : 0,
        });
      }
      const points = verts.some((v) => v.bulge !== 0)
        ? bulgedPoints(verts, closedFlag, sagitta)
        : verts.map((v) => v.at);
      if (points.length < 2) {
        onSkip();
        return [];
      }
      const open = openRing(points);
      const isClosed = closedFlag || open.length < points.length;
      const rawElev =
        Number.isFinite(p2Ent.elevation) && p2Ent.elevation !== 0
          ? p2Ent.elevation
          : firstZ;
      const elev = rawElev !== undefined ? roundElevationM(rawElev) : null;
      const targetGroup = classifyDxfLayerToGrundkarta(dxfLayer);
      const treatAsArea =
        isClosed &&
        open.length >= 3 &&
        (targetGroup === 'gk_befintliga_byggnader' || targetGroup === 'gk_fastighetsgranser');
      return [
        {
          dxfLayer,
          geometry: treatAsArea
            ? { type: 'MultiPolygon', coordinates: [[closeRing(open)]] }
            : {
                type: 'MultiLineString',
                coordinates: [isClosed ? [...open, open[0]] : open],
              },
          isArea: treatAsArea,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'POLYLINE2D',
            elevation: elev,
            hojd: elev !== null ? String(elev) : null,
          },
        },
      ];
    }

    case 'POLYLINE3D': {
      const p3Ent = ent as DwgPolyline3dEntity;
      const closedFlag = (p3Ent.flag & POLYLINE_FLAG_CLOSED) !== 0;
      const pts: Coord2D[] = [];
      let firstZ: number | undefined;
      for (const v of p3Ent.vertices ?? []) {
        if (!isFinitePoint2D(v)) continue;
        if (firstZ === undefined && Number.isFinite(v.z) && v.z !== 0) {
          firstZ = v.z;
        }
        pts.push([v.x, v.y]);
      }
      if (pts.length < 2) {
        onSkip();
        return [];
      }
      const open = openRing(pts);
      const isClosed = closedFlag || open.length < pts.length;
      const elev = firstZ !== undefined ? roundElevationM(firstZ) : null;
      const targetGroup = classifyDxfLayerToGrundkarta(dxfLayer);
      const treatAsArea =
        isClosed &&
        open.length >= 3 &&
        (targetGroup === 'gk_befintliga_byggnader' || targetGroup === 'gk_fastighetsgranser');
      return [
        {
          dxfLayer,
          geometry: treatAsArea
            ? { type: 'MultiPolygon', coordinates: [[closeRing(open)]] }
            : {
                type: 'MultiLineString',
                coordinates: [isClosed ? [...open, open[0]] : open],
              },
          isArea: treatAsArea,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'POLYLINE3D',
            elevation: elev,
            hojd: elev !== null ? String(elev) : null,
          },
        },
      ];
    }

    case 'SPLINE': {
      const sEnt = ent as DwgSplineEntity;
      const fitPts = (sEnt.fitPoints ?? [])
        .filter(isFinitePoint2D)
        .map((p): Coord2D => [p.x, p.y]);
      let points: Coord2D[];
      if (fitPts.length >= 2) {
        points = fitPts;
      } else {
        const ctrlPts = (sEnt.controlPoints ?? [])
          .filter(isFinitePoint2D)
          .map((p): Coord2D => [p.x, p.y]);
        const knots = (sEnt.knots ?? []).filter(Number.isFinite);
        const weights =
          sEnt.weights && sEnt.weights.length === ctrlPts.length ? sEnt.weights : undefined;
        points = evaluateBSpline(ctrlPts, sEnt.degree || 3, knots, weights, sagitta);
      }
      if (points.length < 2) {
        onSkip();
        return [];
      }
      const closed = (sEnt.flag & 1) === 1;
      const line = closed ? [...openRing(points), points[0]] : points;
      return [
        {
          dxfLayer,
          geometry: { type: 'MultiLineString', coordinates: [line] },
          isArea: false,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'SPLINE',
          },
        },
      ];
    }

    case 'SOLID': {
      const solEnt = ent as DwgSolidEntity;
      // AutoCAD SOLID corners are stored in bow-tie order: 1, 2, 4, 3
      const rawCorners = [solEnt.corner1, solEnt.corner2, solEnt.corner4, solEnt.corner3].filter(
        isFinitePoint2D,
      );
      const pts = dedupeSequential(rawCorners.map((c): Coord2D => [c.x, c.y]));
      const open = openRing(pts);
      if (open.length < 3) {
        onSkip();
        return [];
      }
      return [
        {
          dxfLayer,
          geometry: { type: 'MultiPolygon', coordinates: [[closeRing(open)]] },
          isArea: true,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'SOLID',
          },
        },
      ];
    }

    case '3DFACE': {
      const fEnt = ent as Dwg3dFaceEntity;
      const rawCorners = [fEnt.corner1, fEnt.corner2, fEnt.corner3, fEnt.corner4].filter(
        isFinitePoint2D,
      );
      const pts = dedupeSequential(rawCorners.map((c): Coord2D => [c.x, c.y]));
      const open = openRing(pts);
      if (open.length < 3) {
        onSkip();
        return [];
      }
      return [
        {
          dxfLayer,
          geometry: { type: 'MultiPolygon', coordinates: [[closeRing(open)]] },
          isArea: true,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: '3DFACE',
          },
        },
      ];
    }

    case 'HATCH': {
      const hEnt = ent as DwgHatchEntity;
      const areas = extractHatchAreas(hEnt, sagitta);
      if (areas.length === 0) {
        onSkip();
        return [];
      }
      return areas.map((rings) => ({
        dxfLayer,
        geometry: {
          type: 'MultiPolygon',
          coordinates: [rings.map((r) => closeRing(r))],
        },
        isArea: true,
        properties: {
          dxf_layer: dxfLayer,
          entity_type: 'HATCH',
        },
      }));
    }

    default:
      onSkip();
      return [];
  }
}
