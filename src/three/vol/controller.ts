import {
  AmbientLight,
  DirectionalLight,
  Group,
  HemisphereLight,
  PCFSoftShadowMap,
  PerspectiveCamera,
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
} from '../../engine';
import {
  computeSceneBounds,
  dataUrlToUint8Array,
  positionCameraFromAngles,
} from './geometry';
import { buildSceneContents } from './groundAndScene';
import { renderSoftwareCanvasFallback } from './softwareFallback';
import type {
  CameraPresetId,
  VolumeSceneController,
  VolumeSceneInput,
  VolumeSnapshotOptions,
  VolumeSnapshotResult,
} from './types';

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
