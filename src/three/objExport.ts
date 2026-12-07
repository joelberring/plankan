/**
 * Wavefront OBJ + MTL exporter for 3D Maximum Building Envelopes ("Maximal byggrätt").
 *
 * Exact port of `plankarta_core/building_envelope_3d.py:export_envelope_obj` using `earcut`
 * in local meter coordinates `(E - dx, N - dy, Z)` so Blender, SketchUp, and Rhino open
 * volumes without float32 jitter.
 */

import earcut from 'earcut';
import {
  restyleVolumeFeatures,
  type EngineFeature,
  type EngineGeometry,
} from '../engine';

export interface ObjMtlOptions {
  readonly styleId?: string;
  readonly profileId?: string;
  readonly origin?: readonly [number, number, number];
  readonly mtlFilename?: string;
}

export interface ObjMtlResult {
  readonly obj: string;
  readonly mtl: string;
  readonly objFilename: string;
  readonly mtlFilename: string;
  readonly origin: readonly [number, number, number];
  readonly vertexCount: number;
  readonly faceCount: number;
  readonly materialCount: number;
}

type Pt3 = readonly [number, number, number];
type Ring3 = readonly Pt3[];
type Poly3 = readonly Ring3[];

function extractPoly3List(geom: EngineGeometry | null | undefined): Poly3[] {
  if (!geom) return [];
  const toRing3 = (coords: readonly (readonly number[])[]): Pt3[] =>
    coords.map((c): Pt3 => [c[0], c[1], c.length >= 3 && Number.isFinite(c[2]) ? c[2] : 0.0]);

  if (geom.type === 'Polygon') {
    const rings = geom.coordinates.map(toRing3).filter((r) => r.length >= 4);
    return rings.length > 0 ? [rings] : [];
  }
  if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    const out: Poly3[] = [];
    for (const poly of geom.coordinates) {
      const rings = poly.map(toRing3).filter((r) => r.length >= 4);
      if (rings.length > 0) out.push(rings);
    }
    return out;
  }
  if (geom.type === 'GeometryCollection') {
    const out: Poly3[] = [];
    for (const sub of geom.geometries) out.push(...extractPoly3List(sub));
    return out;
  }
  return [];
}

function stripClosingPt(ring: Ring3): Pt3[] {
  if (ring.length < 2) return [...ring];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (
    Math.abs(first[0] - last[0]) <= 1e-12 &&
    Math.abs(first[1] - last[1]) <= 1e-12 &&
    Math.abs(first[2] - last[2]) <= 1e-12
  ) {
    return ring.slice(0, ring.length - 1);
  }
  return [...ring];
}

function triangulatePoly3(poly: Poly3): Array<readonly [Pt3, Pt3, Pt3]> {
  const outer = stripClosingPt(poly[0] ?? []);
  if (outer.length < 3) return [];

  const holes = poly
    .slice(1)
    .map((r) => stripClosingPt(r))
    .filter((r) => r.length >= 3);

  // Project onto dominant plane (horizontal XY or best-fit local UV for vertical/sloped faces)
  const pts: Pt3[] = [...outer];
  const holeIndices: number[] = [];
  for (const h of holes) {
    holeIndices.push(pts.length);
    pts.push(...h);
  }

  // Compute Newell normal of outer ring to detect near-vertical faces (e.g. gable end-walls)
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i];
    const b = outer[(i + 1) % outer.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const nLen = Math.hypot(nx, ny, nz);

  const flat2d: number[] = [];
  if (nLen > 1e-9 && Math.abs(nz) / nLen < 0.15) {
    // Vertical / steeply inclined polygon: project onto horizontal edge direction x Z
    const ox = outer[0][0];
    const oy = outer[0][1];
    let ux = 1.0;
    let uy = 0.0;
    for (let i = 1; i < outer.length; i++) {
      const dx = outer[i][0] - ox;
      const dy = outer[i][1] - oy;
      const d = Math.hypot(dx, dy);
      if (d > 1e-6) {
        ux = dx / d;
        uy = dy / d;
        break;
      }
    }
    for (const p of pts) {
      flat2d.push((p[0] - ox) * ux + (p[1] - oy) * uy, p[2]);
    }
  } else {
    for (const p of pts) {
      flat2d.push(p[0], p[1]);
    }
  }

  const indices = earcut(flat2d, holeIndices.length > 0 ? holeIndices : undefined, 2);
  const tris: Array<readonly [Pt3, Pt3, Pt3]> = [];
  for (let i = 0; i + 2 < indices.length; i += 3) {
    tris.push([pts[indices[i]], pts[indices[i + 1]], pts[indices[i + 2]]]);
  }
  return tris;
}

export function buildVolumeObjMtl(
  features: readonly EngineFeature[],
  styleIdOrOptions?: string | ObjMtlOptions,
  originOrOptions?: readonly [number, number, number] | ObjMtlOptions,
): ObjMtlResult {
  let opts: ObjMtlOptions;
  if (typeof styleIdOrOptions === 'object' && styleIdOrOptions !== null) {
    opts = styleIdOrOptions;
  } else if (Array.isArray(originOrOptions)) {
    opts = {
      styleId: styleIdOrOptions,
      origin: originOrOptions as readonly [number, number, number],
    };
  } else if (typeof originOrOptions === 'object' && originOrOptions !== null) {
    opts = { ...(originOrOptions as ObjMtlOptions), styleId: styleIdOrOptions };
  } else {
    opts = { styleId: styleIdOrOptions };
  }

  const styleId = opts.styleId ?? 'material';
  const profileId = opts.profileId ?? 'boverket_standard';
  const styledFeatures = restyleVolumeFeatures(features, styleId, profileId);

  let dx = opts.origin?.[0] ?? 0.0;
  let dy = opts.origin?.[1] ?? 0.0;
  const dz = opts.origin?.[2] ?? 0.0;

  if (!opts.origin) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const feat of styledFeatures) {
      for (const poly of extractPoly3List(feat.geometry)) {
        for (const ring of poly) {
          for (const [x, y] of ring) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
    }
    if (Number.isFinite(minX) && Number.isFinite(maxX)) {
      dx = 0.5 * (minX + maxX);
      dy = 0.5 * (minY + maxY);
    }
  }

  const objFilename = `volymer_${styleId}.obj`;
  const mtlFilename = opts.mtlFilename ?? `volymer_${styleId}.mtl`;

  const materials = new Map<string, readonly [string, number]>();
  const objLines: string[] = [
    '# Swedish Detaljplan 3D Maximum Building Envelope (Maximal byggratt)',
    `# Origin offset (CRS): dx=${dx.toFixed(4)}, dy=${dy.toFixed(4)}`,
    `mtllib ${mtlFilename}`,
  ];

  let vertexIndex = 1;
  let faceCount = 0;

  const addVertex = (x: number, y: number, z: number): number => {
    objLines.push(`v ${(x - dx).toFixed(4)} ${(y - dy).toFixed(4)} ${(z - dz).toFixed(4)}`);
    const idx = vertexIndex;
    vertexIndex += 1;
    return idx;
  };

  const matName = (hexColor: string, opacity: number, partType: string): string => {
    const cleanHex = hexColor.trim().replace(/^#/, '').toUpperCase() || 'CCCCCC';
    const opTag = Math.round(Math.max(0.0, Math.min(1.0, opacity)) * 100);
    const name = `mat_${partType}_${cleanHex}_${opTag}`;
    materials.set(name, [`#${cleanHex}`, opacity]);
    return name;
  };

  for (let featIdx = 1; featIdx <= styledFeatures.length; featIdx++) {
    const feat = styledFeatures[featIdx - 1];
    const polys = extractPoly3List(feat.geometry);
    if (polys.length === 0) continue;

    const props = feat.properties;
    const partType = String(props.part_type ?? 'facade');
    const baseZ = Number(props.base_z_m ?? 0.0);
    const extrusion = Number(props.extrusion_m ?? 0.0);
    const colorHex = String(props.render_color_hex ?? '#E6DFD1');
    const rawOp = props.opacity;
    const opacity = rawOp !== null && rawOp !== undefined ? Number(rawOp) : 1.0;
    const bet = String(props.primar_beteckning ?? 'zone');

    const mat = matName(colorHex, opacity, partType);
    objLines.push(`o ${partType}_${bet}_${featIdx}`);
    objLines.push(`usemtl ${mat}`);

    for (const poly of polys) {
      if (extrusion > 0.0) {
        const topZ = baseZ + extrusion;
        const rings2d = poly.map((r) => stripClosingPt(r));
        const ext = rings2d[0];
        if (!ext || ext.length < 3) continue;

        const topPoly: Poly3 = rings2d.map((r) => r.map(([x, y]): Pt3 => [x, y, topZ]));
        const botPoly: Poly3 = rings2d.map((r) => r.map(([x, y]): Pt3 => [x, y, baseZ]));

        for (const tri of triangulatePoly3(topPoly)) {
          const i0 = addVertex(tri[0][0], tri[0][1], tri[0][2]);
          const i1 = addVertex(tri[1][0], tri[1][1], tri[1][2]);
          const i2 = addVertex(tri[2][0], tri[2][1], tri[2][2]);
          objLines.push(`f ${i0} ${i1} ${i2}`);
          faceCount += 1;
        }
        for (const tri of triangulatePoly3(botPoly)) {
          const i0 = addVertex(tri[0][0], tri[0][1], tri[0][2]);
          const i1 = addVertex(tri[1][0], tri[1][1], tri[1][2]);
          const i2 = addVertex(tri[2][0], tri[2][1], tri[2][2]);
          objLines.push(`f ${i0} ${i2} ${i1}`);
          faceCount += 1;
        }

        for (const ringPts of rings2d) {
          const n = ringPts.length;
          if (n < 3) continue;
          for (let k = 0; k < n; k++) {
            const [x0, y0] = ringPts[k];
            const [x1, y1] = ringPts[(k + 1) % n];
            const b0 = addVertex(x0, y0, baseZ);
            const b1 = addVertex(x1, y1, baseZ);
            const t1 = addVertex(x1, y1, topZ);
            const t0 = addVertex(x0, y0, topZ);
            objLines.push(`f ${b0} ${b1} ${t1} ${t0}`);
            faceCount += 1;
          }
        }
      } else {
        for (const tri of triangulatePoly3(poly)) {
          const i0 = addVertex(tri[0][0], tri[0][1], tri[0][2]);
          const i1 = addVertex(tri[1][0], tri[1][1], tri[1][2]);
          const i2 = addVertex(tri[2][0], tri[2][1], tri[2][2]);
          objLines.push(`f ${i0} ${i1} ${i2}`);
          faceCount += 1;
        }
      }
    }
  }

  const mtlLines: string[] = ['# Material library for 3D Maximal Byggratt'];
  for (const [name, [hexCol, op]] of [...materials.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    const c = hexCol.replace(/^#/, '');
    const r = Number.parseInt(c.slice(0, 2), 16) / 255.0;
    const g = Number.parseInt(c.slice(2, 4), 16) / 255.0;
    const b = Number.parseInt(c.slice(4, 6), 16) / 255.0;
    mtlLines.push(
      `newmtl ${name}`,
      `Ka ${(r * 0.25).toFixed(4)} ${(g * 0.25).toFixed(4)} ${(b * 0.25).toFixed(4)}`,
      `Kd ${r.toFixed(4)} ${g.toFixed(4)} ${b.toFixed(4)}`,
      'Ks 0.1200 0.1200 0.1200',
      'Ns 16.0',
      `d ${op.toFixed(4)}`,
      'illum 2',
      '',
    );
  }

  return {
    obj: `${objLines.join('\n')}\n`,
    mtl: `${mtlLines.join('\n')}\n`,
    objFilename,
    mtlFilename,
    origin: [dx, dy, dz],
    vertexCount: vertexIndex - 1,
    faceCount,
    materialCount: materials.size,
  };
}

export const buildObjMtl = buildVolumeObjMtl;
