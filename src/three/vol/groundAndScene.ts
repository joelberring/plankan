import {
  CanvasTexture,
  Color,
  DoubleSide,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Scene,
  SRGBColorSpace,
} from 'three';
import {
  NEUTRAL_PROFILE_ID,
  restyleVolumeFeatures,
  type EngineFeature,
  type VolumeStyle,
} from '../../engine';
import { CanvasBackend } from '../../render/canvasBackend';
import {
  renderIllustrationsplanToPainter,
  renderMapToPainter,
  type MapViewport,
} from '../../render/mapView';
import { buildFeatureBufferGeometry, extractPoly3 } from './geometry';
import type { VolumeSceneInput } from './types';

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

export function buildSceneContents(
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
