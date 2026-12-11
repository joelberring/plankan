/**
 * Interactive Three.js 3D Volume Study scene & offscreen PNG snapshot renderer.
 *
 * Adapted from Floden (`github.com/joelberring/floden @ 4c4778ebe97e4e0052ade31077d1f537d281d73a`, GPL-3.0):
 * `webb/src/vy3d/{koord,tak,geometri,planyta,scen}.ts`.
 *
 * Coordinates use local scene offset `(E - originE, Z, -(N - originN))` in float64->float32
 * to eliminate WebGL jitter on SWEREF 99 coordinates.
 */

import earcut from 'earcut';
import {
  AmbientLight,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  NEUTRAL_PROFILE_ID,
  build3dEnvelope,
  computeVolumeSceneCameras,
  getVolumeStyle,
  restyleVolumeFeatures,
  type EngineFeature,
  type EngineGeometry,
  type PlanLayersMap,
  type VolumeStyle,
} from '../engine';
import { CanvasBackend } from '../render/canvasBackend';
import {
  computePlanBounds,
  renderIllustrationsplanToPainter,
  renderMapToPainter,
  type GrundkartaLayerRenderItem,
  type MapViewport,
} from '../render/mapView';

export type CameraPresetId = 'sw' | 'ne' | 'top';

export interface VolumeSceneInput {
  readonly planLayers: PlanLayersMap;
  readonly grundkartaLayers: readonly GrundkartaLayerRenderItem[];
  readonly byggrattFeatures?: readonly EngineFeature[];
  readonly profileId?: string;
  readonly styleId?: string;
}

export interface VolumeSnapshotOptions {
  readonly widthPx?: number;
  readonly heightPx?: number;
  readonly styleId?: string;
  readonly profileId?: string;
  readonly preset?: CameraPresetId;
  readonly headingDeg?: number;
  readonly pitchDeg?: number;
  readonly distanceM?: number;
  readonly lookAt?: readonly [number, number, number];
}

export interface VolumeSnapshotResult {
  readonly dataUrl: string;
  readonly pngBytes: Uint8Array;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly rendererKind: 'webgl' | 'canvas2d';
}

export interface VolumeSceneController {
  setStyle(styleId: string): void;
  setCameraPreset(preset: CameraPresetId): void;
  setCameraPose(headingDeg: number, pitchDeg: number, distanceM?: number): void;
  renderSnapshot(opts?: VolumeSnapshotOptions): VolumeSnapshotResult;
  resize(): void;
  dispose(): void;
}

type Pt3 = readonly [number, number, number];
type Poly3 = readonly (readonly Pt3[])[];

function extractPoly3(geom: EngineGeometry | null | undefined): Poly3[] {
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

function stripClosing(ring: readonly Pt3[]): Pt3[] {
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
function toSceneVec(e: number, n: number, z: number, ox: number, oy: number, oz: number): [number, number, number] {
  return [e - ox, z - oz, -(n - oy)];
}

function triangulateRing3D(poly: Poly3): Array<readonly [Pt3, Pt3, Pt3]> {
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

function buildFeatureBufferGeometry(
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

function createGroundTextureCanvas(
  input: VolumeSceneInput,
  style: VolumeStyle,
  originE: number,
  originN: number,
  planeSpanM: number,
  pxSize = 1024,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = pxSize;
  canvas.height = pxSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const sizeMm = 200.0;
  const pxPerMm = pxSize / sizeMm;
  const scale = (planeSpanM * 1000.0) / sizeMm;
  const backend = new CanvasBackend(ctx, pxPerMm);
  const vp: MapViewport = {
    boxMm: [0, 0, sizeMm, sizeMm],
    centerE: originE,
    centerN: originN,
    scale,
    originE,
    originN,
    fs: 0.7,
  };

  if (style.ground === 'plan') {
    renderMapToPainter(
      backend,
      {
        planLayers: input.planLayers,
        grundkartaLayers: input.grundkartaLayers,
        profileId: input.profileId ?? NEUTRAL_PROFILE_ID,
        showGrid: false,
        showGridLabels: false,
        showPlanLabels: false,
        showGrundkartaLabels: false,
      },
      vp,
    );
  } else if (style.ground === 'illustration') {
    renderIllustrationsplanToPainter(
      backend,
      {
        planLayers: input.planLayers,
        grundkartaLayers: input.grundkartaLayers,
        profileId: input.profileId ?? NEUTRAL_PROFILE_ID,
      },
      vp,
      style.ground_style,
      { showGrid: false, showGrundkartaLabels: false },
    );
  } else {
    // Muted grundkarta only
    renderIllustrationsplanToPainter(
      backend,
      {
        planLayers: {
          ...input.planLayers,
          illustration_yta: [],
          illustration_linje: [],
          illustration_punkt: [],
          anvandningsomrade: [],
        },
        grundkartaLayers: input.grundkartaLayers,
        profileId: input.profileId ?? NEUTRAL_PROFILE_ID,
      },
      vp,
      style.ground_style,
      { showGrid: false, showGrundkartaLabels: false },
    );
  }
  return canvas;
}

function computeSceneBounds(
  input: VolumeSceneInput,
  byggrattFeats: readonly EngineFeature[],
): {
  originE: number;
  originN: number;
  groundZ: number;
  spanM: number;
  maxHeightM: number;
} {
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

function positionCameraFromAngles(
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

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Software 2D oblique/axonometric projection fallback if WebGL is unavailable in headless mode.
 */
function renderSoftwareCanvasFallback(
  features: readonly EngineFeature[],
  style: VolumeStyle,
  originE: number,
  originN: number,
  groundZ: number,
  headingDeg: number,
  pitchDeg: number,
  distanceM: number,
  widthPx: number,
  heightPx: number,
): VolumeSnapshotResult {
  const canvas = document.createElement('canvas');
  canvas.width = widthPx;
  canvas.height = heightPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      dataUrl: 'data:image/png;base64,',
      pngBytes: new Uint8Array(0),
      widthPx,
      heightPx,
      rendererKind: 'canvas2d',
    };
  }

  ctx.fillStyle = style.background;
  ctx.fillRect(0, 0, widthPx, heightPx);

  const hRad = (headingDeg * Math.PI) / 180.0;
  const pRad = (Math.max(5.0, Math.min(85.0, pitchDeg)) * Math.PI) / 180.0;
  const sinH = Math.sin(hRad);
  const cosH = Math.cos(hRad);
  const cosP = Math.cos(pRad);
  const sinP = Math.sin(pRad);
  const scalePx = Math.min(widthPx, heightPx) / Math.max(40.0, distanceM * 0.72);

  const project = (e: number, n: number, z: number): readonly [number, number, number] => {
    const x = e - originE;
    const y = z - groundZ - 4.0;
    const zc = -(n - originN);
    // Rotate around Y by -heading, then tilt by pitch
    const xr = x * cosH + zc * sinH;
    const zr = -x * sinH + zc * cosH;
    const yr = y * sinP - zr * cosP;
    const depth = y * cosP + zr * sinP;
    return [widthPx * 0.5 + xr * scalePx, heightPx * 0.54 - yr * scalePx, depth];
  };

  interface DrawQuad {
    pts: Array<readonly [number, number]>;
    holes?: Array<Array<readonly [number, number]>>;
    depth: number;
    fill: string;
    alpha: number;
    stroke: string;
  }
  const quads: DrawQuad[] = [];
  const edgeCol = style.edges[0] ? style.edges[1] : '#2E2B28';

  for (const f of features) {
    const col = String(f.properties.render_color_hex ?? style.facade);
    const pt = String(f.properties.part_type ?? 'facade');
    const rawAlpha = Number(f.properties.opacity ?? 1.0);
    const alpha = style.style_id === 'material' && pt === 'korsmark_accessory' ? 1.0 : rawAlpha;
    const baseZ = Number(f.properties.base_z_m ?? groundZ);
    const ext = Number(f.properties.extrusion_m ?? 0.0);
    for (const poly of extractPoly3(f.geometry)) {
      const rings = poly.map((r) => stripClosing(r)).filter((r) => r.length >= 3);
      const ring = rings[0];
      if (!ring) continue;
      if (ext > 0.0) {
        const topZ = baseZ + ext;
        const projTop = ring.map(([e, n]) => project(e, n, topZ));
        const projHoles = rings.slice(1).map((hr) =>
          hr.map(([e, n]): readonly [number, number] => {
            const p = project(e, n, topZ);
            return [p[0], p[1]];
          }),
        );
        quads.push({
          pts: projTop.map(([px, py]) => [px, py]),
          holes: projHoles.length > 0 ? projHoles : undefined,
          depth: projTop.reduce((s, p) => s + p[2], 0) / projTop.length,
          fill: col,
          alpha,
          stroke: edgeCol,
        });
        for (const wallRing of rings) {
          for (let i = 0; i < wallRing.length; i++) {
            const a = wallRing[i];
            const b = wallRing[(i + 1) % wallRing.length];
            const p0 = project(a[0], a[1], baseZ);
            const p1 = project(b[0], b[1], baseZ);
            const p2 = project(b[0], b[1], topZ);
            const p3 = project(a[0], a[1], topZ);
            quads.push({
              pts: [
                [p0[0], p0[1]],
                [p1[0], p1[1]],
                [p2[0], p2[1]],
                [p3[0], p3[1]],
              ],
              depth: 0.25 * (p0[2] + p1[2] + p2[2] + p3[2]),
              fill: col,
              alpha,
              stroke: edgeCol,
            });
          }
        }
      } else {
        const proj = ring.map(([e, n, z]) => project(e, n, z));
        const projHoles = rings.slice(1).map((hr) =>
          hr.map(([e, n, z]): readonly [number, number] => {
            const p = project(e, n, z);
            return [p[0], p[1]];
          }),
        );
        quads.push({
          pts: proj.map(([px, py]) => [px, py]),
          holes: projHoles.length > 0 ? projHoles : undefined,
          depth: proj.reduce((s, p) => s + p[2], 0) / proj.length,
          fill: col,
          alpha,
          stroke: edgeCol,
        });
      }
    }
  }

  quads.sort((a, b) => a.depth - b.depth);
  for (const q of quads) {
    ctx.save();
    ctx.globalAlpha = q.alpha;
    ctx.fillStyle = q.fill;
    ctx.strokeStyle = q.stroke;
    ctx.lineWidth = Math.max(0.8, style.edges[2]);
    ctx.beginPath();
    ctx.moveTo(q.pts[0][0], q.pts[0][1]);
    for (let i = 1; i < q.pts.length; i++) ctx.lineTo(q.pts[i][0], q.pts[i][1]);
    ctx.closePath();
    if (q.holes) {
      for (const hr of q.holes) {
        if (hr.length < 3) continue;
        ctx.moveTo(hr[0][0], hr[0][1]);
        for (let i = 1; i < hr.length; i++) ctx.lineTo(hr[i][0], hr[i][1]);
        ctx.closePath();
      }
    }
    ctx.fill(q.holes ? 'evenodd' : 'nonzero');
    if (style.edges[0]) ctx.stroke();
    ctx.restore();
  }

  const dataUrl = canvas.toDataURL('image/png');
  return {
    dataUrl,
    pngBytes: dataUrlToUint8Array(dataUrl),
    widthPx,
    heightPx,
    rendererKind: 'canvas2d',
  };
}

function buildSceneContents(
  scene: Scene,
  volumeGroup: Group,
  groundGroup: Group,
  input: VolumeSceneInput,
  byggrattFeats: readonly EngineFeature[],
  style: VolumeStyle,
  originE: number,
  originN: number,
  groundZ: number,
  spanM: number,
): void {
  const disposeGroup = (grp: Group): void => {
    while (grp.children.length > 0) {
      const child = grp.children[0];
      grp.remove(child);
      if (child instanceof Mesh || child instanceof LineSegments) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          for (const m of child.material) m.dispose();
        } else {
          child.material.dispose();
        }
      }
    }
  };

  disposeGroup(volumeGroup);
  disposeGroup(groundGroup);

  scene.background = new Color(style.background);

  // 1. Textured flat terrain plane (Grundkarta + Illustrationsplan / Plankarta)
  const planeSpan = spanM * 2.8;
  const texCanvas = createGroundTextureCanvas(input, style, originE, originN, planeSpan, 1024);
  const planeGeom = new PlaneGeometry(planeSpan, planeSpan);
  planeGeom.rotateX(-Math.PI * 0.5);
  let groundMat: MeshLambertMaterial;
  if (texCanvas) {
    const tex = new CanvasTexture(texCanvas);
    tex.colorSpace = SRGBColorSpace;
    groundMat = new MeshLambertMaterial({ map: tex, side: DoubleSide });
  } else {
    groundMat = new MeshLambertMaterial({ color: new Color(style.background), side: DoubleSide });
  }
  const planeMesh = new Mesh(planeGeom, groundMat);
  planeMesh.position.set(0, -0.04, 0);
  planeMesh.receiveShadow = true;
  groundGroup.add(planeMesh);

  // 2. Existing Grundkarta context buildings (muted)
  const gkBuildLayers = input.grundkartaLayers.filter(
    (l) => l.visible && l.tableName === 'gk_befintliga_byggnader',
  );
  if (gkBuildLayers.length > 0) {
    const ctxMat = new MeshLambertMaterial({
      color: new Color('#DFDDD7'),
      transparent: true,
      opacity: 0.72,
    });
    const ctxEdgeMat = new LineBasicMaterial({ color: new Color('#ACA9A2') });
    for (const gk of gkBuildLayers) {
      for (const feat of gk.features) {
        const polys = extractPoly3(feat.geometry);
        if (polys.length === 0) continue;
        const g = buildFeatureBufferGeometry(polys, groundZ, 7.5, originE, originN, groundZ);
        if (!g) continue;
        const m = new Mesh(g, ctxMat.clone());
        m.receiveShadow = true;
        groundGroup.add(m);
        if (style.edges[0]) {
          groundGroup.add(new LineSegments(new EdgesGeometry(g, 25), ctxEdgeMat.clone()));
        }
      }
    }
    ctxMat.dispose();
    ctxEdgeMat.dispose();
  }

  // 3. Restyled byggratt_3d volumes + crisp edge lines
  const styledFeats = restyleVolumeFeatures(
    byggrattFeats,
    style.style_id,
    input.profileId ?? NEUTRAL_PROFILE_ID,
  );
  const [drawEdges, edgeHex] = style.edges;

  for (const feat of styledFeats) {
    const polys = extractPoly3(feat.geometry);
    if (polys.length === 0) continue;
    const p = feat.properties;
    const baseZ = Number(p.base_z_m ?? groundZ);
    const ext = Number(p.extrusion_m ?? 0.0);
    const hex = String(p.render_color_hex ?? style.facade);
    const pt = String(p.part_type ?? 'facade');
    const rawOp = p.opacity;
    const baseOp = rawOp !== null && rawOp !== undefined ? Number(rawOp) : 1.0;
    const op = style.style_id === 'material' && pt === 'korsmark_accessory' ? 1.0 : baseOp;

    const geom = buildFeatureBufferGeometry(polys, baseZ, ext, originE, originN, groundZ);
    if (!geom) continue;

    const mat = new MeshStandardMaterial({
      color: new Color(hex),
      roughness: style.style_id === 'byggratt' ? 0.25 : 0.78,
      metalness: 0.04,
      transparent: op < 0.999,
      opacity: op,
      depthWrite: op >= 0.999,
      side: DoubleSide,
    });
    const mesh = new Mesh(geom, mat);
    mesh.castShadow = op >= 0.95;
    mesh.receiveShadow = true;
    volumeGroup.add(mesh);

    if (drawEdges) {
      const edges = new EdgesGeometry(geom, 24);
      const edgeMat = new LineBasicMaterial({
        color: new Color(edgeHex),
        transparent: op < 0.999,
        opacity: op < 0.999 ? 0.75 : 0.9,
      });
      volumeGroup.add(new LineSegments(edges, edgeMat));
    }
  }
}

export function mountVolumeScene(
  container: HTMLElement,
  input: VolumeSceneInput,
): VolumeSceneController {
  const byggrattFeats =
    input.byggrattFeatures && input.byggrattFeatures.length > 0
      ? input.byggrattFeatures
      : input.planLayers.byggratt_3d.length > 0
        ? input.planLayers.byggratt_3d
        : build3dEnvelope(input.planLayers).features;

  const bounds = computeSceneBounds(input, byggrattFeats);
  const cameras = computeVolumeSceneCameras(byggrattFeats);
  let activeStyle = getVolumeStyle(input.styleId ?? 'material');

  const scene = new Scene();
  const groundGroup = new Group();
  const volumeGroup = new Group();
  scene.add(groundGroup, volumeGroup);

  const hemi = new HemisphereLight(0xffffff, 0xd8d4cc, 0.75);
  scene.add(hemi);
  const ambient = new AmbientLight(0xffffff, activeStyle.ambient);
  scene.add(ambient);

  const sun = new DirectionalLight(0xfffaf0, 1.05);
  sun.position.set(-bounds.spanM * 0.9, bounds.spanM * 1.35, -bounds.spanM * 0.75);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  const sCam = sun.shadow.camera;
  const sBound = bounds.spanM * 1.1;
  sCam.left = -sBound;
  sCam.right = sBound;
  sCam.top = sBound;
  sCam.bottom = -sBound;
  sCam.near = 1;
  sCam.far = bounds.spanM * 4.5;
  scene.add(sun);

  buildSceneContents(
    scene,
    volumeGroup,
    groundGroup,
    input,
    byggrattFeats,
    activeStyle,
    bounds.originE,
    bounds.originN,
    bounds.groundZ,
    bounds.spanM,
  );

  const width = Math.max(320, container.clientWidth || 720);
  const height = Math.max(240, container.clientHeight || 480);

  const target = new Vector3(0, Math.max(4.0, bounds.maxHeightM * 0.35), 0);
  const camera = new PerspectiveCamera(35, width / height, 0.5, bounds.spanM * 15);
  positionCameraFromAngles(
    camera,
    target,
    cameras.sw.headingDeg,
    cameras.sw.pitchDeg,
    cameras.sw.distanceM * 1.18,
  );

  let renderer: WebGLRenderer | null = null;
  let controls: OrbitControls | null = null;
  let rafId: number | null = null;
  let disposed = false;

  try {
    renderer = new WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFSoftShadowMap;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.replaceChildren(renderer.domElement);

    controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(target);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.update();

    const animate = (): void => {
      if (disposed || !renderer) return;
      rafId = requestAnimationFrame(animate);
      controls?.update();
      renderer.render(scene, camera);
    };
    animate();
  } catch {
    // Headless / WebGL-disabled environment fallback
    const fallback = renderSoftwareCanvasFallback(
      restyleVolumeFeatures(byggrattFeats, activeStyle.style_id, input.profileId ?? NEUTRAL_PROFILE_ID),
      activeStyle,
      bounds.originE,
      bounds.originN,
      bounds.groundZ,
      cameras.sw.headingDeg,
      cameras.sw.pitchDeg,
      cameras.sw.distanceM * 1.18,
      width,
      height,
    );
    const img = document.createElement('img');
    img.src = fallback.dataUrl;
    img.alt = '3D Volymstudie';
    img.style.width = '100%';
    img.style.height = '100%';
    img.style.objectFit = 'contain';
    container.replaceChildren(img);
  }

  return {
    setStyle(styleId: string): void {
      activeStyle = getVolumeStyle(styleId);
      ambient.intensity = activeStyle.ambient;
      buildSceneContents(
        scene,
        volumeGroup,
        groundGroup,
        input,
        byggrattFeats,
        activeStyle,
        bounds.originE,
        bounds.originN,
        bounds.groundZ,
        bounds.spanM,
      );
      if (renderer) renderer.render(scene, camera);
    },
    setCameraPreset(preset: CameraPresetId): void {
      const pose = cameras[preset];
      const presetTarget = new Vector3(
        0,
        preset === 'top' ? 0 : Math.max(4.0, bounds.maxHeightM * 0.35),
        0,
      );
      positionCameraFromAngles(
        camera,
        presetTarget,
        pose.headingDeg,
        pose.pitchDeg,
        pose.distanceM * 1.18,
      );
      if (controls) {
        controls.target.copy(presetTarget);
        controls.update();
      }
      if (renderer) renderer.render(scene, camera);
    },
    setCameraPose(headingDeg: number, pitchDeg: number, distanceM?: number): void {
      const dist = distanceM ?? camera.position.distanceTo(controls?.target ?? target);
      const t = controls?.target ?? target;
      positionCameraFromAngles(camera, t, headingDeg, pitchDeg, dist);
      controls?.update();
      if (renderer) renderer.render(scene, camera);
    },
    renderSnapshot(opts: VolumeSnapshotOptions = {}): VolumeSnapshotResult {
      const w = opts.widthPx ?? 1200;
      const h = opts.heightPx ?? 800;
      const snapStyle = opts.styleId ? getVolumeStyle(opts.styleId) : activeStyle;
      if (opts.styleId && opts.styleId !== activeStyle.style_id) {
        this.setStyle(snapStyle.style_id);
      }
      const preset = opts.preset ? cameras[opts.preset] : cameras.sw;
      const hDeg = opts.headingDeg ?? preset.headingDeg;
      const pDeg = opts.pitchDeg ?? preset.pitchDeg;
      const dist = opts.distanceM ?? preset.distanceM * 1.18;
      const t = opts.lookAt
        ? new Vector3(opts.lookAt[0] - bounds.originE, opts.lookAt[2] - bounds.groundZ, -(opts.lookAt[1] - bounds.originN))
        : new Vector3(0, opts.preset === 'top' ? 0 : Math.max(4.0, bounds.maxHeightM * 0.35), 0);

      if (renderer) {
        const prevW = renderer.domElement.width;
        const prevH = renderer.domElement.height;
        const prevRatio = renderer.getPixelRatio();
        const prevPos = camera.position.clone();
        const prevAspect = camera.aspect;

        renderer.setPixelRatio(1);
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        positionCameraFromAngles(camera, t, hDeg, pDeg, dist);
        renderer.render(scene, camera);
        const dataUrl = renderer.domElement.toDataURL('image/png');

        renderer.setPixelRatio(prevRatio);
        renderer.setSize(prevW / prevRatio, prevH / prevRatio, false);
        camera.aspect = prevAspect;
        camera.position.copy(prevPos);
        camera.lookAt(controls?.target ?? target);
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);

        return {
          dataUrl,
          pngBytes: dataUrlToUint8Array(dataUrl),
          widthPx: w,
          heightPx: h,
          rendererKind: 'webgl',
        };
      }

      return renderSoftwareCanvasFallback(
        restyleVolumeFeatures(byggrattFeats, snapStyle.style_id, opts.profileId ?? input.profileId ?? NEUTRAL_PROFILE_ID),
        snapStyle,
        bounds.originE,
        bounds.originN,
        bounds.groundZ,
        hDeg,
        pDeg,
        dist,
        w,
        h,
      );
    },
    resize(): void {
      if (!renderer) return;
      const nw = Math.max(240, container.clientWidth || 720);
      const nh = Math.max(180, container.clientHeight || 480);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    },
    dispose(): void {
      disposed = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      controls?.dispose();
      renderer?.dispose();
    },
  };
}

export function renderVolumeSnapshot(
  input: VolumeSceneInput,
  opts: VolumeSnapshotOptions = {},
): VolumeSnapshotResult {
  const byggrattFeats =
    input.byggrattFeatures && input.byggrattFeatures.length > 0
      ? input.byggrattFeatures
      : input.planLayers.byggratt_3d.length > 0
        ? input.planLayers.byggratt_3d
        : build3dEnvelope(input.planLayers).features;

  const bounds = computeSceneBounds(input, byggrattFeats);
  const cameras = computeVolumeSceneCameras(byggrattFeats);
  const style = getVolumeStyle(opts.styleId ?? input.styleId ?? 'material');
  const w = opts.widthPx ?? 1200;
  const h = opts.heightPx ?? 800;
  const preset = opts.preset ? cameras[opts.preset] : cameras.sw;
  const hDeg = opts.headingDeg ?? preset.headingDeg;
  const pDeg = opts.pitchDeg ?? preset.pitchDeg;
  const dist = opts.distanceM ?? preset.distanceM * 1.18;

  if (typeof document !== 'undefined') {
    try {
      const scene = new Scene();
      const groundGroup = new Group();
      const volumeGroup = new Group();
      scene.add(groundGroup, volumeGroup);

      scene.add(new HemisphereLight(0xffffff, 0xd8d4cc, 0.75));
      scene.add(new AmbientLight(0xffffff, style.ambient));
      const sun = new DirectionalLight(0xfffaf0, 1.05);
      sun.position.set(-bounds.spanM * 0.9, bounds.spanM * 1.35, -bounds.spanM * 0.75);
      sun.castShadow = true;
      sun.shadow.bias = -0.0005;
      sun.shadow.normalBias = 0.02;
      scene.add(sun);

      buildSceneContents(
        scene,
        volumeGroup,
        groundGroup,
        input,
        byggrattFeats,
        style,
        bounds.originE,
        bounds.originN,
        bounds.groundZ,
        bounds.spanM,
      );

      const renderer = new WebGLRenderer({
        antialias: true,
        preserveDrawingBuffer: true,
      });
      renderer.setPixelRatio(1);
      renderer.setSize(w, h, false);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = PCFSoftShadowMap;
      renderer.outputColorSpace = SRGBColorSpace;

      const camera = new PerspectiveCamera(35, w / h, 0.5, bounds.spanM * 15);
      const t = opts.lookAt
        ? new Vector3(opts.lookAt[0] - bounds.originE, opts.lookAt[2] - bounds.groundZ, -(opts.lookAt[1] - bounds.originN))
        : new Vector3(0, opts.preset === 'top' ? 0 : Math.max(4.0, bounds.maxHeightM * 0.35), 0);
      positionCameraFromAngles(camera, t, hDeg, pDeg, dist);
      renderer.render(scene, camera);
      const dataUrl = renderer.domElement.toDataURL('image/png');
      renderer.dispose();

      return {
        dataUrl,
        pngBytes: dataUrlToUint8Array(dataUrl),
        widthPx: w,
        heightPx: h,
        rendererKind: 'webgl',
      };
    } catch {
      // Fallback below
    }
  }

  return renderSoftwareCanvasFallback(
    restyleVolumeFeatures(byggrattFeats, style.style_id, opts.profileId ?? input.profileId ?? NEUTRAL_PROFILE_ID),
    style,
    bounds.originE,
    bounds.originN,
    bounds.groundZ,
    hDeg,
    pDeg,
    dist,
    w,
    h,
  );
}
