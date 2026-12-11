import earcut from 'earcut';
import {
  BufferGeometry,
  Float32BufferAttribute,
  PerspectiveCamera,
  Vector3,
} from 'three';
import {
  type EngineFeature,
  type EngineGeometry,
} from '../../engine';
import { computePlanBounds } from '../../render/mapView';
import type { Poly3, Pt3, SceneBounds, VolumeSceneInput } from './types';

export function extractPoly3(geom: EngineGeometry | null | undefined): Poly3[] {
  if (!geom) return [];
  const toRing = (coords: readonly (readonly number[])[]): Pt3[] =>
    coords.map((c): Pt3 => [c[0], c[1], c.length >= 3 && Number.isFinite(c[2]) ? c[2] : 0.0]);
  if (geom.type === 'Polygon') {
    const r = geom.coordinates.map(toRing).filter((ring) => ring.length >= 4);
    return r.length > 0 ? [r] : [];
  }
  if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    const out: Poly3[] = [];
    for (const p of geom.coordinates) {
      const r = p.map(toRing).filter((ring) => ring.length >= 4);
      if (r.length > 0) out.push(r);
    }
    return out;
  }
  if (geom.type === 'GeometryCollection') {
    const out: Poly3[] = [];
    for (const sub of geom.geometries) out.push(...extractPoly3(sub));
    return out;
  }
  return [];
}

export function stripClosing(ring: readonly Pt3[]): Pt3[] {
  if (ring.length < 2) return [...ring];
  const f = ring[0];
  const l = ring[ring.length - 1];
  if (
    Math.abs(f[0] - l[0]) <= 1e-12 &&
    Math.abs(f[1] - l[1]) <= 1e-12 &&
    Math.abs(f[2] - l[2]) <= 1e-12
  ) {
    return ring.slice(0, ring.length - 1);
  }
  return [...ring];
}

/** Map SWEREF (E, N, Z) -> Three.js local coordinates (x = E-dx, y = Z-dz, z = -(N-dy)). */
export function toSceneVec(e: number, n: number, z: number, ox: number, oy: number, oz: number): [number, number, number] {
  return [e - ox, z - oz, -(n - oy)];
}

export function triangulateRing3D(poly: Poly3): Array<readonly [Pt3, Pt3, Pt3]> {
  const outer = stripClosing(poly[0] ?? []);
  if (outer.length < 3) return [];
  const holes = poly.slice(1).map((r) => stripClosing(r)).filter((r) => r.length >= 3);

  const pts: Pt3[] = [...outer];
  const holeIdx: number[] = [];
  for (const h of holes) {
    holeIdx.push(pts.length);
    pts.push(...h);
  }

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
    const ox = outer[0][0];
    const oy = outer[0][1];
    let ux = 1;
    let uy = 0;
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
    for (const p of pts) flat2d.push((p[0] - ox) * ux + (p[1] - oy) * uy, p[2]);
  } else {
    for (const p of pts) flat2d.push(p[0], p[1]);
  }

  const idx = earcut(flat2d, holeIdx.length > 0 ? holeIdx : undefined, 2);
  const tris: Array<readonly [Pt3, Pt3, Pt3]> = [];
  for (let i = 0; i + 2 < idx.length; i += 3) {
    tris.push([pts[idx[i]], pts[idx[i + 1]], pts[idx[i + 2]]]);
  }
  return tris;
}

export function buildFeatureBufferGeometry(
  polys: readonly Poly3[],
  baseZ: number,
  extrusion: number,
  ox: number,
  oy: number,
  oz: number,
): BufferGeometry | null {
  const positions: number[] = [];
  const pushTri = (a: Pt3, b: Pt3, c: Pt3): void => {
    const [ax, ay, az] = toSceneVec(a[0], a[1], a[2], ox, oy, oz);
    const [bx, by, bz] = toSceneVec(b[0], b[1], b[2], ox, oy, oz);
    const [cx, cy, cz] = toSceneVec(c[0], c[1], c[2], ox, oy, oz);
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  };

  for (const poly of polys) {
    if (extrusion > 0.0) {
      const topZ = baseZ + extrusion;
      const rings2d = poly.map((r) => stripClosing(r));
      const ext = rings2d[0];
      if (!ext || ext.length < 3) continue;

      const topPoly: Poly3 = rings2d.map((r) => r.map(([x, y]): Pt3 => [x, y, topZ]));
      const botPoly: Poly3 = rings2d.map((r) => r.map(([x, y]): Pt3 => [x, y, baseZ]));
      for (const tri of triangulateRing3D(topPoly)) pushTri(tri[0], tri[1], tri[2]);
      for (const tri of triangulateRing3D(botPoly)) pushTri(tri[0], tri[2], tri[1]);

      for (const ringPts of rings2d) {
        const n = ringPts.length;
        if (n < 3) continue;
        for (let k = 0; k < n; k++) {
          const [x0, y0] = ringPts[k];
          const [x1, y1] = ringPts[(k + 1) % n];
          const b0: Pt3 = [x0, y0, baseZ];
          const b1: Pt3 = [x1, y1, baseZ];
          const t1: Pt3 = [x1, y1, topZ];
          const t0: Pt3 = [x0, y0, topZ];
          pushTri(b0, b1, t1);
          pushTri(b0, t1, t0);
        }
      }
    } else {
      for (const tri of triangulateRing3D(poly)) {
        pushTri(tri[0], tri[1], tri[2]);
      }
    }
  }

  if (positions.length === 0) return null;
  const geom = new BufferGeometry();
  geom.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geom.computeVertexNormals();
  return geom;
}

export function computeSceneBounds(
  input: VolumeSceneInput,
  byggrattFeats: readonly EngineFeature[],
): SceneBounds {
  const planBounds = computePlanBounds(input.planLayers);
  let minE = planBounds ? planBounds[0] : Infinity;
  let minN = planBounds ? planBounds[1] : Infinity;
  let maxE = planBounds ? planBounds[2] : -Infinity;
  let maxN = planBounds ? planBounds[3] : -Infinity;
  const gzs: number[] = [];
  let maxRelTop = 10.0;

  for (const f of byggrattFeats) {
    const gz = Number(f.properties.ground_z_rh2000 ?? NaN);
    if (Number.isFinite(gz)) gzs.push(gz);
    const top = Number(f.properties.top_z_m ?? NaN);
    if (Number.isFinite(top) && Number.isFinite(gz)) {
      maxRelTop = Math.max(maxRelTop, top - gz);
    }
    if (!planBounds) {
      for (const poly of extractPoly3(f.geometry)) {
        for (const ring of poly) {
          for (const [e, n] of ring) {
            if (e < minE) minE = e;
            if (e > maxE) maxE = e;
            if (n < minN) minN = n;
            if (n > maxN) maxN = n;
          }
        }
      }
    }
  }

  if (!Number.isFinite(minE) || !Number.isFinite(maxE)) {
    minE = 142330;
    maxE = 142470;
    minN = 6582345;
    maxN = 6582455;
  }

  const groundZ = gzs.length > 0 ? gzs.reduce((s, v) => s + v, 0) / gzs.length : 0.0;
  return {
    originE: 0.5 * (minE + maxE),
    originN: 0.5 * (minN + maxN),
    groundZ,
    spanM: Math.max(maxE - minE, maxN - minN, 60.0),
    maxHeightM: maxRelTop,
  };
}

export function positionCameraFromAngles(
  camera: PerspectiveCamera,
  target: Vector3,
  headingDeg: number,
  pitchDeg: number,
  distanceM: number,
): void {
  const l = (Math.max(1.0, Math.min(89.0, pitchDeg)) * Math.PI) / 180.0;
  const a = (headingDeg * Math.PI) / 180.0;
  const horiz = distanceM * Math.sin(l);
  camera.position.set(
    target.x - horiz * Math.sin(a),
    target.y + distanceM * Math.cos(l),
    target.z + horiz * Math.cos(a),
  );
  camera.lookAt(target);
  camera.updateProjectionMatrix();
}

export function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
