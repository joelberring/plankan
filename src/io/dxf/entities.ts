import { OCS_ENTITY_TYPES, ocsTransform } from '../../engine/ocs';
import type { Coord2D, FeatureProperties } from '../../engine/types';
import { classifyDxfLayerToGrundkarta } from './classify';
import {
  arcPoints,
  bulgedPoints,
  DEG_TO_RAD,
  parseArcEntity,
  parseSplineEntity,
} from './curves';
import { parseHatchAreas } from './hatch';
import {
  cleanDxfText,
  closeRing,
  coordsFromBody,
  elevationOfBodies,
  flagsOfBody,
  layerOfBody,
  MAX_INSERT_DEPTH,
  numProp,
  openRing,
  roundElevationM,
  transformGeometry,
  transformPt,
  type DecodedItem,
  type DxfPair,
  type RawBlock,
  type RawEntity,
} from './types';

function mapOcsItem(
  item: DecodedItem,
  toWcs: (pt: Coord2D) => Coord2D,
  wcsHeight: number | null,
  flipped: boolean,
): DecodedItem {
  const properties = { ...item.properties };
  if ('elevation' in properties && properties.elevation !== null) properties.elevation = wcsHeight;
  if ('hojd' in properties && properties.hojd !== null) {
    properties.hojd = wcsHeight !== null ? String(wcsHeight) : null;
  }
  if (flipped && typeof properties.rotation_deg === 'number') {
    const rot = Math.round((180 - properties.rotation_deg) * 1e9) / 1e9;
    properties.rotation_deg = Object.is(rot, -0) ? 0 : rot;
  }
  return { ...item, geometry: transformGeometry(item.geometry, toWcs), properties };
}

/**
 * Decodes one entity and maps OCS coordinates to WCS when the entity has a non-default
 * extrusion (group codes 210/220/230): mirrored (0,0,-1) or tilted planes. Geometry,
 * bulge arcs included, is built in OCS first and transformed afterwards.
 */
export function decodeRawEntity(
  ent: RawEntity,
  blocks: ReadonlyMap<string, RawBlock>,
  sagitta: number,
  inheritedLayer: string | undefined,
  onSkip: () => void,
  depth = 0,
  visitedBlocks: ReadonlySet<string> = new Set(),
): DecodedItem[] {
  const items = decodeRawEntityPlanar(
    ent,
    blocks,
    sagitta,
    inheritedLayer,
    onSkip,
    depth,
    visitedBlocks,
  );
  if (!OCS_ENTITY_TYPES.has(ent.type)) return items;
  // 3D polylines and meshes are stored in WCS.
  if (ent.type === 'POLYLINE' && (flagsOfBody(ent.body) & (8 | 16 | 64)) !== 0) return items;
  const ocs = ocsTransform({
    x: numProp(ent.body, 210) ?? 0,
    y: numProp(ent.body, 220) ?? 0,
    z: numProp(ent.body, 230) ?? 1,
  });
  if (!ocs) return items;
  const elevBody =
    ent.type === 'HATCH'
      ? (() => {
          const idx91 = ent.body.findIndex(([c]) => c === 91);
          return idx91 >= 0 ? ent.body.slice(0, idx91) : ent.body;
        })()
      : ent.body;
  const z = elevationOfBodies(elevBody) ?? 0;
  const rawWcsHeight = ocs.tilted ? null : ocs.wcsZ(0, 0, z);
  const wcsHeight = rawWcsHeight !== null ? roundElevationM(rawWcsHeight) : null;
  return items.map((item) =>
    mapOcsItem(
      item,
      (pt) => ocs.toWcs(pt[0], pt[1], z),
      wcsHeight,
      ocs.flipped,
    ),
  );
}

function decodeRawEntityPlanar(
  ent: RawEntity,
  blocks: ReadonlyMap<string, RawBlock>,
  sagitta: number,
  inheritedLayer: string | undefined,
  onSkip: () => void,
  depth = 0,
  visitedBlocks: ReadonlySet<string> = new Set(),
): DecodedItem[] {
  const rawLayer = layerOfBody(ent.body);
  const dxfLayer = rawLayer === '0' && inheritedLayer ? inheritedLayer : rawLayer;
  const { type, body } = ent;

  if (type === 'POINT') {
    const at = coordsFromBody(body, 10, 20)[0];
    if (!at) {
      onSkip();
      return [];
    }
    const deg = numProp(body, 50);
    return [
      {
        dxfLayer,
        geometry: { type: 'Point', coordinates: at },
        isArea: false,
        properties: {
          dxf_layer: dxfLayer,
          entity_type: 'POINT',
          rotation_deg: deg ?? null,
        },
      },
    ];
  }

  if (type === 'TEXT' || type === 'MTEXT') {
    const p10 = coordsFromBody(body, 10, 20)[0];
    const p11 = coordsFromBody(body, 11, 21)[0];
    let at = p10;
    if (type === 'TEXT' && p11) {
      const hJust = numProp(body, 72) ?? 0;
      const vJust = numProp(body, 73) ?? 0;
      if ((hJust !== 0 || vJust !== 0) && (p11[0] !== 0 || p11[1] !== 0)) {
        at = p11;
      }
    }
    if (!at) {
      onSkip();
      return [];
    }
    const rawText =
      type === 'MTEXT'
        ? body
            .filter(([c]) => c === 3 || c === 1)
            .map(([, v]) => v)
            .join('')
        : (body.find(([c]) => c === 1)?.[1] ?? '');
    const text = cleanDxfText(rawText);
    const heightM = numProp(body, 40) ?? null;
    const rawRot50 = numProp(body, 50);
    let rotDeg = rawRot50;
    let rotFromWcsDir = false;
    if (rotDeg === undefined && type === 'MTEXT' && p11) {
      if (Math.hypot(p11[0], p11[1]) > 1e-9) {
        rotDeg = (Math.atan2(p11[1], p11[0]) * 180) / Math.PI;
        rotFromWcsDir = true;
      }
    }
    if (type === 'MTEXT' && !rotFromWcsDir) {
      const mtextOcs = ocsTransform({
        x: numProp(body, 210) ?? 0,
        y: numProp(body, 220) ?? 0,
        z: numProp(body, 230) ?? 1,
      });
      if (mtextOcs?.flipped) {
        const flippedRot = Math.round((180 - (rotDeg ?? 0)) * 1e9) / 1e9;
        rotDeg = Object.is(flippedRot, -0) ? 0 : flippedRot;
      }
    }
    return [
      {
        dxfLayer,
        geometry: { type: 'Point', coordinates: at },
        isArea: false,
        properties: {
          dxf_layer: dxfLayer,
          entity_type: type,
          text,
          text_height_m: heightM,
          rotation_deg: rotDeg ?? 0,
        },
      },
    ];
  }

  if (type === 'INSERT') {
    const insPt = coordsFromBody(body, 10, 20)[0];
    if (!insPt) {
      onSkip();
      return [];
    }
    const blockName = body.find(([c]) => c === 2)?.[1] ?? '';
    const blockKey = blockName.toUpperCase();
    const sx = numProp(body, 41) ?? 1;
    const sy = numProp(body, 42) ?? 1;
    const rotDeg = numProp(body, 50) ?? 0;
    const rotRad = rotDeg * DEG_TO_RAD;
    const cols = Math.max(1, Math.trunc(numProp(body, 70) ?? 1));
    const rows = Math.max(1, Math.trunc(numProp(body, 71) ?? 1));
    const colSp = numProp(body, 44) ?? 0;
    const rowSp = numProp(body, 45) ?? 0;

    const block = blocks.get(blockName) ?? blocks.get(blockKey);
    if (
      !block ||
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
          transformPt(pt, block.basePt, cellIns, sx, sy, rotRad);

        for (const child of block.entities) {
          const decodedChildren = decodeRawEntity(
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
              const combinedRot = Math.round((childRot + rotDeg) * 1e9) / 1e9;
              props.rotation_deg = Object.is(combinedRot, -0) ? 0 : combinedRot;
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

  if (type === 'LINE') {
    const a = coordsFromBody(body, 10, 20)[0];
    const b = coordsFromBody(body, 11, 21)[0];
    if (!a || !b) {
      onSkip();
      return [];
    }
    return [
      {
        dxfLayer,
        geometry: { type: 'MultiLineString', coordinates: [[a, b]] },
        isArea: false,
        properties: {
          dxf_layer: dxfLayer,
          entity_type: 'LINE',
          elevation: (() => {
            const rawElev = elevationOfBodies(body);
            return rawElev !== undefined ? roundElevationM(rawElev) : null;
          })(),
        },
      },
    ];
  }

  if (type === 'ARC') {
    const arc = parseArcEntity(body, sagitta);
    if (!arc) {
      onSkip();
      return [];
    }
    const arcMeta = JSON.stringify({
      center_x: arc.center[0],
      center_y: arc.center[1],
      radius_m: arc.radius,
      start_deg: arc.startDeg,
      end_deg: arc.endDeg,
      sagitta_m: sagitta,
    });
    return [
      {
        dxfLayer,
        geometry: { type: 'MultiLineString', coordinates: [arc.points] },
        isArea: false,
        properties: {
          dxf_layer: dxfLayer,
          entity_type: 'ARC',
          arc_center_x: arc.center[0],
          arc_center_y: arc.center[1],
          arc_radius_m: arc.radius,
          arc_start_deg: arc.startDeg,
          arc_end_deg: arc.endDeg,
          arc_sagitta_m: sagitta,
          arc_json: arcMeta,
        },
      },
    ];
  }

  if (type === 'CIRCLE') {
    const center = coordsFromBody(body, 10, 20)[0];
    const radius = numProp(body, 40) ?? 0;
    if (!center || radius <= 0 || !Number.isFinite(radius)) {
      onSkip();
      return [];
    }
    const ring = closeRing(arcPoints(center[0], center[1], radius, 0, Math.PI * 2, sagitta));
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

  if (type === 'HATCH') {
    const areas = parseHatchAreas(body, sagitta);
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

  if (type === 'LWPOLYLINE') {
    const closedFlag = (flagsOfBody(body) & 1) === 1;
    const hasBulge = body.some(([c, v]) => c === 42 && Number(v) !== 0);
    let points: Coord2D[];
    if (hasBulge) {
      const verts: { at: Coord2D; bulge: number }[] = [];
      let x: number | undefined;
      for (const [code, value] of body) {
        if (code === 10) x = Number(value);
        else if (code === 20 && x !== undefined) {
          const y = Number(value);
          if (Number.isFinite(x) && Number.isFinite(y)) verts.push({ at: [x, y], bulge: 0 });
          x = undefined;
        } else if (code === 42 && verts.length > 0) {
          verts[verts.length - 1].bulge = Number(value) || 0;
        }
      }
      points = bulgedPoints(verts, closedFlag, sagitta);
    } else {
      points = coordsFromBody(body, 10, 20);
    }
    if (points.length < 2) {
      onSkip();
      return [];
    }
    const open = openRing(points);
    const isClosed = closedFlag || open.length < points.length;
    const rawElev = elevationOfBodies(body);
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
          entity_type: 'LWPOLYLINE',
          elevation: elev,
          hojd: elev !== null ? String(elev) : null,
        },
      },
    ];
  }

  if (type === 'SPLINE') {
    const points = parseSplineEntity(body, sagitta);
    if (points.length < 2) {
      onSkip();
      return [];
    }
    const closed = (flagsOfBody(body) & 1) === 1;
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

  if (type === 'POLYLINE') {
    const closedFlag = (flagsOfBody(body) & 1) === 1;
    const vList = ent.vertices ?? [];
    const verts: { at: Coord2D; bulge: number }[] = [];
    let firstVertBody: readonly DxfPair[] | undefined;
    for (const vBody of vList) {
      firstVertBody ??= vBody;
      const at = coordsFromBody(vBody, 10, 20)[0];
      if (at) {
        verts.push({ at, bulge: numProp(vBody, 42) ?? 0 });
      }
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
    const rawElev = elevationOfBodies(body, firstVertBody);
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
          entity_type: 'POLYLINE',
          elevation: elev,
          hojd: elev !== null ? String(elev) : null,
        },
      },
    ];
  }

  onSkip();
  return [];
}
