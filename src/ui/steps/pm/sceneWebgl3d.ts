import {
  AmbientLight,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  Line,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  PCFSoftShadowMap,
  PerspectiveCamera,
  Raycaster,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  clipPolylineToModelFrame,
  extractPolygons2D,
  type PlanProject,
  type Polygon3D,
  type TerrainMesh3D,
} from '../../../engine';
import { mountSoftware3dFallback, triangulatePoly3 } from './sceneSoftware3d';
import type { ComputedModelData, WebGl3dController } from './types';

function buildPolysBufferGeometry(
  polys: readonly Polygon3D[],
  centerZ: number,
): BufferGeometry | null {
  const positions: number[] = [];
  for (const poly of polys) {
    for (const [a, b, c] of triangulatePoly3(poly)) {
      positions.push(
        a[0],
        a[2] - centerZ,
        -a[1],
        b[0],
        b[2] - centerZ,
        -b[1],
        c[0],
        c[2] - centerZ,
        -c[1],
      );
    }
  }
  if (positions.length === 0) return null;
  const geom = new BufferGeometry();
  geom.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geom.computeVertexNormals();
  return geom;
}

function buildTerrainBufferGeometry(
  mesh: TerrainMesh3D,
  centerZ: number,
): BufferGeometry | null {
  if (mesh.triangleCount === 0 || mesh.positionsM.length === 0) return null;
  const n = mesh.positionsM.length;
  const pos = new Float32Array(n);
  const norm = new Float32Array(n);
  for (let i = 0; i + 2 < n; i += 3) {
    pos[i] = mesh.positionsM[i];
    pos[i + 1] = mesh.positionsM[i + 2] - centerZ;
    pos[i + 2] = -mesh.positionsM[i + 1];

    norm[i] = mesh.normalsM[i];
    norm[i + 1] = mesh.normalsM[i + 2];
    norm[i + 2] = -mesh.normalsM[i + 1];
  }
  const geom = new BufferGeometry();
  geom.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geom.setAttribute('normal', new Float32BufferAttribute(norm, 3));
  return geom;
}

export function mountPhysical3dScene(
  container: HTMLElement,
  project: PlanProject,
  data: ComputedModelData,
  initialPreset: 'sw' | 'ne' | 'top',
  initialSelectedId: string | null,
  onSelectBuilding: (sourceId: string) => void,
): WebGl3dController {
  const { frame, terrainMesh, terrainGrid, buildings } = data;
  const presetAngles = (p: 'sw' | 'ne' | 'top'): { h: number; pitch: number } =>
    p === 'ne'
      ? { h: 45, pitch: 32 }
      : p === 'top'
        ? { h: 180, pitch: 85 }
        : { h: 225, pitch: 32 };

  const initAngles = presetAngles(initialPreset);
  const width = Math.max(320, container.clientWidth || 720);
  const height = Math.max(240, container.clientHeight || 480);

  let renderer: WebGLRenderer | null = null;
  let controls: OrbitControls | null = null;
  let rafId: number | null = null;
  let disposed = false;
  let selectedId = initialSelectedId;

  const scene = new Scene();
  scene.background = new Color('#F4F5F7');

  const centerZ = 0.5 * (terrainMesh.minZ + terrainMesh.maxZ);
  const span = Math.max(frame.widthM, frame.heightM, 40);

  scene.add(new HemisphereLight(0xffffff, 0xd8d4cc, 0.85));
  scene.add(new AmbientLight(0xffffff, 0.35));
  const sun = new DirectionalLight(0xfffaf0, 1.05);
  sun.position.set(-span * 0.85, span * 1.35, -span * 0.7);
  sun.castShadow = true;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);

  const fillLight = new DirectionalLight(0xeef4ff, 0.32);
  fillLight.position.set(span * 0.9, span * 0.7, span * 0.8);
  scene.add(fillLight);

  // Terrain mesh
  const terrainGeom = buildTerrainBufferGeometry(terrainMesh, centerZ);
  if (terrainGeom) {
    const terrainMat = new MeshStandardMaterial({
      color: new Color('#EAE5DC'),
      roughness: 0.92,
      metalness: 0.0,
      side: DoubleSide,
    });
    const tMesh = new Mesh(terrainGeom, terrainMat);
    tMesh.receiveShadow = true;
    tMesh.castShadow = false;
    scene.add(tMesh);

    const edges = new EdgesGeometry(terrainGeom, 24);
    const edgeLines = new LineSegments(
      edges,
      new LineBasicMaterial({ color: new Color('#94A3B8'), transparent: true, opacity: 0.55 }),
    );
    scene.add(edgeLines);
  }

  // Model frame outline
  const [minX, minY, maxX, maxY] = frame.localBoundsM;
  const frameBaseY = terrainMesh.baseZ - centerZ;
  const framePts = [
    new Vector3(minX, frameBaseY, -minY),
    new Vector3(maxX, frameBaseY, -minY),
    new Vector3(maxX, frameBaseY, -maxY),
    new Vector3(minX, frameBaseY, -maxY),
    new Vector3(minX, frameBaseY, -minY),
  ];
  const frameGeom = new BufferGeometry().setFromPoints(framePts);
  scene.add(new Line(frameGeom, new LineBasicMaterial({ color: new Color('#2E6B55') })));

  // Plan boundary draped on terrain
  for (const pf of project.layers.planomrade) {
    for (const poly of extractPolygons2D(pf.geometry)) {
      for (const ring of poly) {
        for (const chain of clipPolylineToModelFrame(ring, frame, 'world')) {
          if (chain.length < 2) continue;
          const pts = chain.map(([lx, ly]) => {
            const z = terrainGrid.sampleZ(lx, ly) - centerZ + 0.25;
            return new Vector3(lx, z, -ly);
          });
          const g = new BufferGeometry().setFromPoints(pts);
          scene.add(new Line(g, new LineBasicMaterial({ color: new Color('#181A1C') })));
        }
      }
    }
  }

  // Buildings
  const clickableMeshes: Mesh[] = [];
  const surroundingGroups = new Map<
    string,
    { wallMats: MeshStandardMaterial[]; roofMats: MeshStandardMaterial[] }
  >();

  const applyBuildingHighlight = (nextId: string | null): void => {
    selectedId = nextId;
    for (const [srcId, mats] of surroundingGroups.entries()) {
      const sel = srcId === nextId;
      for (const wm of mats.wallMats) wm.color.set(sel ? '#CFE3D6' : '#F3F5F8');
      for (const rm of mats.roofMats) rm.color.set(sel ? '#2E6B55' : '#D4DCE4');
    }
  };

  for (const b of buildings) {
    const grp = new Group();
    const isProp = b.kind === 'proposal';
    const isSel = !isProp && b.sourceId === selectedId;

    const wallMat = new MeshStandardMaterial({
      color: new Color(isProp ? '#E6D9C7' : isSel ? '#CFE3D6' : '#F3F5F8'),
      roughness: 0.85,
      metalness: 0.0,
      side: DoubleSide,
    });
    const roofMat = new MeshStandardMaterial({
      color: new Color(isProp ? '#C27856' : isSel ? '#2E6B55' : '#D4DCE4'),
      roughness: 0.78,
      metalness: 0.02,
      side: DoubleSide,
    });

    if (!isProp) {
      const entry = surroundingGroups.get(b.sourceId) ?? { wallMats: [], roofMats: [] };
      entry.wallMats.push(wallMat);
      entry.roofMats.push(roofMat);
      surroundingGroups.set(b.sourceId, entry);
    }

    const wallGeom = buildPolysBufferGeometry([...b.walls3d, ...b.bottom3d], centerZ);
    if (wallGeom) {
      const wMesh = new Mesh(wallGeom, wallMat);
      wMesh.castShadow = true;
      wMesh.receiveShadow = true;
      if (!isProp) {
        wMesh.userData.buildingSourceId = b.sourceId;
        clickableMeshes.push(wMesh);
      }
      grp.add(wMesh);
      grp.add(
        new LineSegments(
          new EdgesGeometry(wallGeom, 20),
          new LineBasicMaterial({ color: new Color(isProp ? '#334155' : '#64748B') }),
        ),
      );
    }

    const roofGeom = buildPolysBufferGeometry(b.roof3d, centerZ);
    if (roofGeom) {
      const rMesh = new Mesh(roofGeom, roofMat);
      rMesh.castShadow = true;
      rMesh.receiveShadow = true;
      if (!isProp) {
        rMesh.userData.buildingSourceId = b.sourceId;
        clickableMeshes.push(rMesh);
      }
      grp.add(rMesh);
      grp.add(
        new LineSegments(
          new EdgesGeometry(roofGeom, 16),
          new LineBasicMaterial({ color: new Color(isProp ? '#334155' : '#475569') }),
        ),
      );
    }

    scene.add(grp);
  }

  const target = new Vector3(0, 3, 0);
  const camera = new PerspectiveCamera(36, width / height, 0.5, span * 15);
  const setCamAngles = (hDeg: number, pDeg: number): void => {
    const hRad = (hDeg * Math.PI) / 180;
    const pRad = (pDeg * Math.PI) / 180;
    const d = span * 1.18;
    const horiz = d * Math.cos(pRad);
    camera.position.set(
      target.x + horiz * Math.sin(hRad),
      target.y + d * Math.sin(pRad),
      target.z + horiz * Math.cos(hRad),
    );
    camera.lookAt(target);
    camera.updateProjectionMatrix();
  };
  setCamAngles(initAngles.h, initAngles.pitch);

  try {
    renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFSoftShadowMap;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.setAttribute('data-testid', 'pm-3d-canvas');
    renderer.domElement.dataset.renderer = 'webgl';
    renderer.domElement.dataset.buildingCount = String(buildings.length);
    renderer.domElement.dataset.frameWidthMm = String(Math.round(frame.widthMm));
    renderer.domElement.dataset.frameHeightMm = String(Math.round(frame.heightMm));
    renderer.domElement.dataset.selectedBuilding = selectedId ?? '';
    container.replaceChildren(renderer.domElement);

    controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(target);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.update();

    const raycaster = new Raycaster();
    let downPt: { x: number; y: number } | null = null;
    const onDown = (ev: PointerEvent): void => {
      if (ev.button === 0) downPt = { x: ev.clientX, y: ev.clientY };
    };
    const onUp = (ev: PointerEvent): void => {
      if (!downPt || ev.button !== 0 || !renderer) return;
      const moved = Math.hypot(ev.clientX - downPt.x, ev.clientY - downPt.y);
      downPt = null;
      if (moved > 5 || clickableMeshes.length === 0) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new Vector2(
        ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
        -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(clickableMeshes, false);
      if (hits.length > 0) {
        const srcId = hits[0].object.userData.buildingSourceId;
        if (typeof srcId === 'string' && srcId) {
          onSelectBuilding(srcId);
        }
      }
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);

    const animate = (): void => {
      if (disposed || !renderer) return;
      rafId = requestAnimationFrame(animate);
      controls?.update();
      renderer.render(scene, camera);
    };
    animate();

    return {
      setCameraPreset(preset): void {
        const a = presetAngles(preset);
        setCamAngles(a.h, a.pitch);
        if (controls) {
          controls.target.copy(target);
          controls.update();
        }
        renderer?.render(scene, camera);
      },
      setSelectedBuilding(sourceId): void {
        applyBuildingHighlight(sourceId);
        if (renderer) {
          renderer.domElement.dataset.selectedBuilding = sourceId ?? '';
          renderer.render(scene, camera);
        }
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
        renderer?.domElement.removeEventListener('pointerdown', onDown);
        renderer?.domElement.removeEventListener('pointerup', onUp);
        controls?.dispose();
        scene.traverse((obj) => {
          if (obj instanceof Mesh || obj instanceof Line || obj instanceof LineSegments) {
            obj.geometry.dispose();
            if (Array.isArray(obj.material)) {
              for (const m of obj.material) m.dispose();
            } else {
              obj.material.dispose();
            }
          }
        });
        renderer?.dispose();
      },
    };
  } catch {
    const sw = mountSoftware3dFallback(
      container,
      project,
      data,
      initAngles.h,
      initAngles.pitch,
      selectedId,
      (srcId) => {
        if (srcId) onSelectBuilding(srcId);
      },
    );
    return {
      setCameraPreset(preset): void {
        const a = presetAngles(preset);
        sw.setCameraPose(a.h, a.pitch);
      },
      setSelectedBuilding(sourceId): void {
        sw.setSelectedBuilding(sourceId);
      },
      resize(): void {
        sw.redraw();
      },
      dispose(): void {
        sw.dispose();
      },
    };
  }
}
