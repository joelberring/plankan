import type {
  DwgArcEntity,
  DwgBlockRecordTableEntry,
  DwgCircleEntity,
  DwgEllipseEntity,
  DwgEntity,
  DwgInsertEntity,
  DwgLineEntity,
  DwgMTextEntity,
  DwgPointEntity,
  DwgTextEntity,
} from '@mlightcad/libredwg-web';
import { OCS_ENTITY_TYPES, ocsTransform, type OcsTransform } from '../../engine/ocs';
import type { Coord2D, FeatureProperties } from '../../engine/types';
import { classifyDxfLayerToGrundkarta } from '../dxf';
import { decodeDwgPolyEntityPlanar } from './polyEntities';
import {
  arcPointsRad,
  cleanCadText,
  closeRing,
  ellipsePointsRad,
  isFinitePoint2D,
  MAX_INSERT_DEPTH,
  normalizeDeg,
  openRing,
  RAD_TO_DEG,
  roundElevationM,
  sweepRadOf,
  transformGeometry,
  transformPt,
  TWO_PI,
  type DecodedItem,
  type OcsCarrier,
} from './types';

function ocsElevationOfDwg(ent: OcsCarrier): number {
  const elevVal =
    typeof ent.elevation === 'number'
      ? ent.elevation
      : ent.elevation && typeof ent.elevation === 'object'
        ? ent.elevation.z
        : undefined;
  const candidates = [
    elevVal,
    ent.center?.z,
    ent.insertionPoint?.z,
    ent.startPoint?.z,
    ent.corner1?.z,
    ent.vertices?.[0]?.z,
  ];
  for (const v of candidates) if (typeof v === 'number' && Number.isFinite(v)) return v;
  return 0;
}

function mapOcsItemDwg(item: DecodedItem, ocs: OcsTransform, z: number): DecodedItem {
  const properties = { ...item.properties };
  if (ocs.tilted) {
    if ('elevation' in properties) properties.elevation = null;
    if ('hojd' in properties) properties.hojd = null;
  } else {
    const wcsHeight = roundElevationM(ocs.wcsZ(0, 0, z));
    if ('elevation' in properties && properties.elevation !== null) properties.elevation = wcsHeight;
    if ('hojd' in properties && properties.hojd !== null) properties.hojd = String(wcsHeight);
  }
  if (ocs.flipped && typeof properties.rotation_deg === 'number') {
    properties.rotation_deg = normalizeDeg(180 - properties.rotation_deg);
  }
  return {
    ...item,
    geometry: transformGeometry(item.geometry, (pt) => ocs.toWcs(pt[0], pt[1], z)),
    properties,
  };
}

/**
 * Decodes one entity and maps OCS coordinates to WCS when the entity has a non-default
 * extrusion: mirrored (0,0,-1) or tilted planes. Geometry is built in OCS first and
 * mapped uniformly via `ocs.toWcs(x, y, z)`.
 */
export function decodeDwgEntity(
  ent: DwgEntity,
  blocks: ReadonlyMap<string, DwgBlockRecordTableEntry>,
  sagitta: number,
  inheritedLayer: string | undefined,
  onSkip: () => void,
  depth = 0,
  visitedBlocks: ReadonlySet<string> = new Set(),
): DecodedItem[] {
  const carrier = ent as unknown as OcsCarrier;
  const ocs = OCS_ENTITY_TYPES.has(ent.type) ? ocsTransform(carrier.extrusionDirection) : null;
  if (!ocs) {
    return decodeDwgEntityPlanar(
      ent,
      blocks,
      sagitta,
      inheritedLayer,
      onSkip,
      depth,
      visitedBlocks,
    );
  }
  const planar = { ...ent, extrusionDirection: undefined } as unknown as DwgEntity;
  const z = ocsElevationOfDwg(carrier);
  return decodeDwgEntityPlanar(
    planar,
    blocks,
    sagitta,
    inheritedLayer,
    onSkip,
    depth,
    visitedBlocks,
  ).map((item) => mapOcsItemDwg(item, ocs, z));
}

function decodeDwgEntityPlanar(
  ent: DwgEntity,
  blocks: ReadonlyMap<string, DwgBlockRecordTableEntry>,
  sagitta: number,
  inheritedLayer: string | undefined,
  onSkip: () => void,
  depth = 0,
  visitedBlocks: ReadonlySet<string> = new Set(),
): DecodedItem[] {
  const rawLayer = ent.layer && ent.layer.trim() !== '' ? ent.layer : '0';
  const dxfLayer = rawLayer === '0' && inheritedLayer ? inheritedLayer : rawLayer;

  switch (ent.type) {
    case 'POINT': {
      const pEnt = ent as DwgPointEntity;
      if (!isFinitePoint2D(pEnt.position)) {
        onSkip();
        return [];
      }
      const rotDeg =
        Number.isFinite(pEnt.angle) && pEnt.angle !== 0 ? pEnt.angle * RAD_TO_DEG : null;
      return [
        {
          dxfLayer,
          geometry: { type: 'Point', coordinates: [pEnt.position.x, pEnt.position.y] },
          isArea: false,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'POINT',
            rotation_deg: rotDeg,
          },
        },
      ];
    }

    case 'TEXT': {
      const tEnt = ent as DwgTextEntity;
      const hasAlign =
        (tEnt.halign !== 0 || tEnt.valign !== 0) &&
        isFinitePoint2D(tEnt.endPoint) &&
        (tEnt.endPoint.x !== 0 || tEnt.endPoint.y !== 0);
      const chosen = hasAlign ? tEnt.endPoint : tEnt.startPoint;
      if (!isFinitePoint2D(chosen)) {
        onSkip();
        return [];
      }
      const text = cleanCadText(tEnt.text ?? '');
      const heightM = Number.isFinite(tEnt.textHeight) ? tEnt.textHeight : null;
      const rotDeg = Number.isFinite(tEnt.rotation) ? normalizeDeg(tEnt.rotation * RAD_TO_DEG) : 0;
      return [
        {
          dxfLayer,
          geometry: { type: 'Point', coordinates: [chosen.x, chosen.y] },
          isArea: false,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'TEXT',
            text,
            text_height_m: heightM,
            rotation_deg: rotDeg,
          },
        },
      ];
    }

    case 'MTEXT': {
      const mEnt = ent as DwgMTextEntity;
      if (!isFinitePoint2D(mEnt.insertionPoint)) {
        onSkip();
        return [];
      }
      const text = cleanCadText(mEnt.text ?? '');
      const heightM = Number.isFinite(mEnt.textHeight) ? mEnt.textHeight : null;
      let rotDeg = 0;
      if (
        mEnt.direction &&
        Number.isFinite(mEnt.direction.x) &&
        Number.isFinite(mEnt.direction.y) &&
        Math.hypot(mEnt.direction.x, mEnt.direction.y) > 1e-9
      ) {
        rotDeg = normalizeDeg(Math.atan2(mEnt.direction.y, mEnt.direction.x) * RAD_TO_DEG);
      } else {
        if (Number.isFinite(mEnt.rotation)) {
          rotDeg = normalizeDeg(mEnt.rotation * RAD_TO_DEG);
        }
        const mtextOcs = ocsTransform((mEnt as unknown as OcsCarrier).extrusionDirection);
        if (mtextOcs?.flipped) {
          rotDeg = normalizeDeg(180 - rotDeg);
        }
      }
      return [
        {
          dxfLayer,
          geometry: {
            type: 'Point',
            coordinates: [mEnt.insertionPoint.x, mEnt.insertionPoint.y],
          },
          isArea: false,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'MTEXT',
            text,
            text_height_m: heightM,
            rotation_deg: rotDeg,
          },
        },
      ];
    }

    case 'INSERT': {
      const iEnt = ent as DwgInsertEntity;
      if (!isFinitePoint2D(iEnt.insertionPoint)) {
        onSkip();
        return [];
      }
      const insPt: Coord2D = [iEnt.insertionPoint.x, iEnt.insertionPoint.y];
      const blockName = iEnt.name ?? '';
      const blockKey = blockName.toUpperCase();
      const sx = Number.isFinite(iEnt.xScale) && iEnt.xScale !== 0 ? iEnt.xScale : 1;
      const sy = Number.isFinite(iEnt.yScale) && iEnt.yScale !== 0 ? iEnt.yScale : 1;
      const rotRad = Number.isFinite(iEnt.rotation) ? iEnt.rotation : 0;
      const rotDeg = normalizeDeg(rotRad * RAD_TO_DEG);
      const cols = Math.max(1, Math.trunc(Number.isFinite(iEnt.columnCount) ? iEnt.columnCount : 1));
      const rows = Math.max(1, Math.trunc(Number.isFinite(iEnt.rowCount) ? iEnt.rowCount : 1));
      const colSp = Number.isFinite(iEnt.columnSpacing) ? iEnt.columnSpacing : 0;
      const rowSp = Number.isFinite(iEnt.rowSpacing) ? iEnt.rowSpacing : 0;

      const block = blocks.get(blockName) ?? blocks.get(blockKey);
      if (
        !block ||
        !block.entities ||
        block.entities.length === 0 ||
        depth >= MAX_INSERT_DEPTH ||
        visitedBlocks.has(blockKey)
      ) {
        return [
          {
            dxfLayer,
            geometry: { type: 'Point', coordinates: insPt },
            isArea: false,
            properties: {
              dxf_layer: dxfLayer,
              entity_type: 'INSERT',
              block_name: blockName,
              rotation_deg: rotDeg,
            },
          },
        ];
      }

      const nextVisited = new Set(visitedBlocks);
      nextVisited.add(blockKey);

      const basePt: Coord2D = [
        Number.isFinite(block.basePoint?.x) ? block.basePoint.x : 0,
        Number.isFinite(block.basePoint?.y) ? block.basePoint.y : 0,
      ];

      const out: DecodedItem[] = [];
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const offsetX = c * colSp;
          const offsetY = r * rowSp;
          const cellIns: Coord2D = [
            insPt[0] + offsetX * Math.cos(rotRad) - offsetY * Math.sin(rotRad),
            insPt[1] + offsetX * Math.sin(rotRad) + offsetY * Math.cos(rotRad),
          ];
          const mapFn = (pt: Coord2D): Coord2D =>
            transformPt(pt, basePt, cellIns, sx, sy, rotRad);

          for (const child of block.entities) {
            const decodedChildren = decodeDwgEntity(
              child,
              blocks,
              sagitta,
              dxfLayer,
              onSkip,
              depth + 1,
              nextVisited,
            );
            for (const item of decodedChildren) {
              const xGeom = transformGeometry(item.geometry, mapFn);
              const props: FeatureProperties = {
                ...item.properties,
                dxf_layer: item.dxfLayer,
                block_name: blockName,
              };
              if (typeof props.text_height_m === 'number') {
                props.text_height_m = props.text_height_m * Math.abs(sy);
              }
              if (typeof props.rotation_deg === 'number') {
                let childRot = props.rotation_deg;
                if (sx < 0 && sy >= 0) {
                  childRot = 180 - childRot;
                } else if (sx >= 0 && sy < 0) {
                  childRot = -childRot;
                } else if (sx < 0 && sy < 0) {
                  childRot = childRot + 180;
                }
                props.rotation_deg = normalizeDeg(childRot + rotDeg);
              }
              out.push({
                ...item,
                geometry: xGeom,
                properties: props,
              });
            }
          }
        }
      }
      return out;
    }

    case 'LINE': {
      const lEnt = ent as DwgLineEntity;
      if (!isFinitePoint2D(lEnt.startPoint) || !isFinitePoint2D(lEnt.endPoint)) {
        onSkip();
        return [];
      }
      const a: Coord2D = [lEnt.startPoint.x, lEnt.startPoint.y];
      const b: Coord2D = [lEnt.endPoint.x, lEnt.endPoint.y];
      const z = lEnt.startPoint.z;
      const elev = Number.isFinite(z) && z !== 0 ? roundElevationM(z) : null;
      return [
        {
          dxfLayer,
          geometry: { type: 'MultiLineString', coordinates: [[a, b]] },
          isArea: false,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'LINE',
            elevation: elev,
          },
        },
      ];
    }

    case 'ARC': {
      const aEnt = ent as DwgArcEntity;
      const radius = aEnt.radius;
      if (
        !isFinitePoint2D(aEnt.center) ||
        !Number.isFinite(radius) ||
        radius <= 0 ||
        !Number.isFinite(aEnt.startAngle) ||
        !Number.isFinite(aEnt.endAngle)
      ) {
        onSkip();
        return [];
      }
      const sweepRad = sweepRadOf(aEnt.startAngle, aEnt.endAngle);
      const pts = arcPointsRad(
        aEnt.center.x,
        aEnt.center.y,
        radius,
        aEnt.startAngle,
        sweepRad,
        sagitta,
      );
      const center: Coord2D = [aEnt.center.x, aEnt.center.y];
      const startDeg = normalizeDeg(aEnt.startAngle * RAD_TO_DEG);
      const endDeg = normalizeDeg(aEnt.endAngle * RAD_TO_DEG);
      const arcMeta = JSON.stringify({
        center_x: center[0],
        center_y: center[1],
        radius_m: radius,
        start_deg: startDeg,
        end_deg: endDeg,
        sagitta_m: sagitta,
      });
      return [
        {
          dxfLayer,
          geometry: { type: 'MultiLineString', coordinates: [pts] },
          isArea: false,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'ARC',
            arc_center_x: center[0],
            arc_center_y: center[1],
            arc_radius_m: radius,
            arc_start_deg: startDeg,
            arc_end_deg: endDeg,
            arc_sagitta_m: sagitta,
            arc_json: arcMeta,
          },
        },
      ];
    }

    case 'CIRCLE': {
      const cEnt = ent as DwgCircleEntity;
      const radius = cEnt.radius;
      if (!isFinitePoint2D(cEnt.center) || !Number.isFinite(radius) || radius <= 0) {
        onSkip();
        return [];
      }
      const center: Coord2D = [cEnt.center.x, cEnt.center.y];
      const ring = closeRing(arcPointsRad(center[0], center[1], radius, 0, TWO_PI, sagitta));
      const circleMeta = JSON.stringify({
        center_x: center[0],
        center_y: center[1],
        radius_m: radius,
        sagitta_m: sagitta,
      });
      return [
        {
          dxfLayer,
          geometry: { type: 'MultiPolygon', coordinates: [[ring]] },
          isArea: true,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'CIRCLE',
            arc_center_x: center[0],
            arc_center_y: center[1],
            arc_radius_m: radius,
            arc_sagitta_m: sagitta,
            arc_json: circleMeta,
          },
        },
      ];
    }

    case 'ELLIPSE': {
      const eEnt = ent as DwgEllipseEntity;
      if (
        !isFinitePoint2D(eEnt.center) ||
        !isFinitePoint2D(eEnt.majorAxisEndPoint) ||
        !Number.isFinite(eEnt.axisRatio) ||
        eEnt.axisRatio <= 0
      ) {
        onSkip();
        return [];
      }
      const startRad = Number.isFinite(eEnt.startAngle) ? eEnt.startAngle : 0;
      const endRad = Number.isFinite(eEnt.endAngle) ? eEnt.endAngle : TWO_PI;
      const pts = ellipsePointsRad(
        eEnt.center.x,
        eEnt.center.y,
        eEnt.majorAxisEndPoint.x,
        eEnt.majorAxisEndPoint.y,
        eEnt.axisRatio,
        startRad,
        endRad,
        true,
        sagitta,
      );
      if (pts.length < 2) {
        onSkip();
        return [];
      }
      const sweep = sweepRadOf(startRad, endRad);
      const isFull = sweep === 0 || Math.abs(sweep - TWO_PI) < 1e-6;
      const open = openRing(pts);
      const targetGroup = classifyDxfLayerToGrundkarta(dxfLayer);
      const treatAsArea =
        isFull &&
        open.length >= 3 &&
        (targetGroup === 'gk_befintliga_byggnader' || targetGroup === 'gk_fastighetsgranser');
      return [
        {
          dxfLayer,
          geometry: treatAsArea
            ? { type: 'MultiPolygon', coordinates: [[closeRing(open)]] }
            : {
                type: 'MultiLineString',
                coordinates: [isFull ? [...open, open[0]] : pts],
              },
          isArea: treatAsArea,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'ELLIPSE',
          },
        },
      ];
    }

    default:
      return decodeDwgPolyEntityPlanar(ent, dxfLayer, sagitta, onSkip);
  }
}
