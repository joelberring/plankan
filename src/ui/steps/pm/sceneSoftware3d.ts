import earcut from 'earcut';
import {
  clipPolylineToModelFrame,
  extractPolygons2D,
  type Coord3D,
  type PlanProject,
  type Polygon3D,
} from '../../../engine';
import type { ComputedModelData, SoftwareSceneController } from './types';

function stripClosingPt3(ring: readonly Coord3D[]): Coord3D[] {
  if (ring.length < 2) return [...ring];
  const f = ring[0];
  const l = ring[ring.length - 1];
  if (
    Math.abs(f[0] - l[0]) <= 1e-9 &&
    Math.abs(f[1] - l[1]) <= 1e-9 &&
    Math.abs(f[2] - l[2]) <= 1e-9
  ) {
    return ring.slice(0, ring.length - 1);
  }
  return [...ring];
}

function computeNewellNormal(ring: readonly Coord3D[]): Coord3D {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const len = Math.hypot(nx, ny, nz);
  return len > 1e-9 ? [nx / len, ny / len, nz / len] : [0, 0, 1];
}

export function triangulatePoly3(poly: Polygon3D): Array<readonly [Coord3D, Coord3D, Coord3D]> {
  const outer = stripClosingPt3(poly[0] ?? []);
  if (outer.length < 3) return [];
  const holes = poly.slice(1).map((r) => stripClosingPt3(r)).filter((r) => r.length >= 3);

  const pts: Coord3D[] = [...outer];
  const holeIdx: number[] = [];
  for (const h of holes) {
    holeIdx.push(pts.length);
    pts.push(...h);
  }

  const normal = computeNewellNormal(outer);
  const flat2d: number[] = [];
  if (Math.abs(normal[2]) < 0.15) {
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
    for (const p of pts) {
      flat2d.push((p[0] - ox) * ux + (p[1] - oy) * uy, p[2]);
    }
  } else {
    for (const p of pts) {
      flat2d.push(p[0], p[1]);
    }
  }

  const idx = earcut(flat2d, holeIdx.length > 0 ? holeIdx : undefined, 2);
  const tris: Array<readonly [Coord3D, Coord3D, Coord3D]> = [];
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const a = pts[idx[i]];
    const b = pts[idx[i + 1]];
    const c = pts[idx[i + 2]];
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const acx = c[0] - a[0];
    const acy = c[1] - a[1];
    const acz = c[2] - a[2];
    const cx = aby * acz - abz * acy;
    const cy = abz * acx - abx * acz;
    const cz = abx * acy - aby * acx;
    const dot = cx * normal[0] + cy * normal[1] + cz * normal[2];
    if (dot < 0) {
      tris.push([a, c, b]);
    } else {
      tris.push([a, b, c]);
    }
  }
  return tris;
}

export function mountSoftware3dFallback(
  container: HTMLElement,
  project: PlanProject,
  data: ComputedModelData,
  initialHeadingDeg: number,
  initialPitchDeg: number,
  initialSelectedId: string | null,
  onSelectBuilding: (sourceId: string | null) => void,
): SoftwareSceneController {
  const canvas = document.createElement('canvas');
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.cursor = 'grab';
  canvas.setAttribute('data-testid', 'pm-3d-canvas');
  canvas.dataset.renderer = 'canvas2d';
  canvas.dataset.buildingCount = String(data.buildings.length);
  canvas.dataset.frameWidthMm = String(Math.round(data.frame.widthMm));
  canvas.dataset.frameHeightMm = String(Math.round(data.frame.heightMm));
  container.replaceChildren(canvas);

  let headingDeg = initialHeadingDeg;
  let pitchDeg = initialPitchDeg;
  let selectedId = initialSelectedId;
  let hitTargets: Array<{ sourceId: string; cx: number; cy: number; r: number }> = [];
  let dragStart: { x: number; y: number; h: number; p: number; moved: boolean } | null = null;

  const draw = (): void => {
    const w = Math.max(320, container.clientWidth || 720);
    const h = Math.max(240, container.clientHeight || 480);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.dataset.selectedBuilding = selectedId ?? '';
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#F4F5F7';
    ctx.fillRect(0, 0, w, h);

    const { frame, terrainMesh, terrainGrid, buildings } = data;
    const hRad = (headingDeg * Math.PI) / 180;
    const pRad = (pitchDeg * Math.PI) / 180;
    const camDir: Coord3D = [
      Math.cos(pRad) * Math.sin(hRad),
      Math.cos(pRad) * Math.cos(hRad),
      Math.sin(pRad),
    ];
    const rightVec: Coord3D = [Math.cos(hRad), -Math.sin(hRad), 0];
    const upVec: Coord3D = [
      -Math.sin(pRad) * Math.sin(hRad),
      -Math.sin(pRad) * Math.cos(hRad),
      Math.cos(pRad),
    ];

    const centerZ = 0.5 * (terrainMesh.minZ + terrainMesh.maxZ);
    const span = Math.max(frame.widthM, frame.heightM, 40);
    const dist = span * 1.65;
    const focal = Math.min(w, h) * 1.15;

    const projectPt = (x: number, y: number, z: number): readonly [number, number, number] => {
      const dz = z - centerZ;
      const vx = x * rightVec[0] + y * rightVec[1] + dz * rightVec[2];
      const vy = x * upVec[0] + y * upVec[1] + dz * upVec[2];
      const vz = x * camDir[0] + y * camDir[1] + dz * camDir[2];
      const depth = dist - vz;
      const s = focal / Math.max(8, depth);
      return [w * 0.5 + vx * s, h * 0.54 - vy * s, depth];
    };

    interface RenderTri {
      readonly pts: readonly [
        readonly [number, number],
        readonly [number, number],
        readonly [number, number],
      ];
      readonly depth: number;
      readonly fill: string;
      readonly stroke: string;
      readonly lineWidth: number;
    }
    const tris: RenderTri[] = [];
    const sunDir: Coord3D = [-0.52, -0.42, 0.74];

    const pushLitTri = (
      a: Coord3D,
      b: Coord3D,
      c: Coord3D,
      baseRgb: readonly [number, number, number],
      stroke: string,
      lineWidth: number,
      forceDouble = false,
    ): void => {
      const abx = b[0] - a[0];
      const aby = b[1] - a[1];
      const abz = b[2] - a[2];
      const acx = c[0] - a[0];
      const acy = c[1] - a[1];
      const acz = c[2] - a[2];
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen <= 1e-9) return;
      const ux = nx / nLen;
      const uy = ny / nLen;
      const uz = nz / nLen;
      const viewDot = ux * camDir[0] + uy * camDir[1] + uz * camDir[2];
      if (!forceDouble && viewDot < -0.05) return;

      const pa = projectPt(a[0], a[1], a[2]);
      const pb = projectPt(b[0], b[1], b[2]);
      const pc = projectPt(c[0], c[1], c[2]);
      const shade = Math.max(
        0.5,
        Math.min(1.08, 0.72 + 0.34 * (ux * sunDir[0] + uy * sunDir[1] + uz * sunDir[2])),
      );
      const r = Math.min(255, Math.round(baseRgb[0] * shade));
      const g = Math.min(255, Math.round(baseRgb[1] * shade));
      const bl = Math.min(255, Math.round(baseRgb[2] * shade));
      tris.push({
        pts: [
          [pa[0], pa[1]],
          [pb[0], pb[1]],
          [pc[0], pc[1]],
        ],
        depth: (pa[2] + pb[2] + pc[2]) / 3,
        fill: `rgb(${r},${g},${bl})`,
        stroke,
        lineWidth,
      });
    };

    // Terrain mesh triangles (downsample smoothly if huge)
    const tPos = terrainMesh.positionsM;
    const tCount = terrainMesh.triangleCount;
    const stride = tCount > 7000 ? 2 : 1;
    for (let t = 0; t < tCount; t += stride) {
      const i = t * 9;
      pushLitTri(
        [tPos[i], tPos[i + 1], tPos[i + 2]],
        [tPos[i + 3], tPos[i + 4], tPos[i + 5]],
        [tPos[i + 6], tPos[i + 7], tPos[i + 8]],
        [232, 227, 218],
        'rgba(148, 163, 184, 0.28)',
        0.5,
      );
    }

    // Buildings
    hitTargets = [];
    for (const b of buildings) {
      const isSelected = b.kind === 'surrounding' && b.sourceId === selectedId;
      const wallRgb: readonly [number, number, number] =
        b.kind === 'proposal'
          ? [230, 217, 199]
          : isSelected
            ? [195, 224, 206]
            : [243, 245, 248];
      const roofRgb: readonly [number, number, number] =
        b.kind === 'proposal'
          ? [194, 120, 86]
          : isSelected
            ? [46, 107, 85]
            : [212, 220, 228];
      const edgeCol =
        b.kind === 'proposal' ? '#334155' : isSelected ? '#143326' : '#64748B';

      for (const poly of b.walls3d) {
        for (const tri of triangulatePoly3(poly)) {
          pushLitTri(tri[0], tri[1], tri[2], wallRgb, edgeCol, 0.7);
        }
      }
      for (const poly of b.roof3d) {
        for (const tri of triangulatePoly3(poly)) {
          pushLitTri(tri[0], tri[1], tri[2], roofRgb, edgeCol, 0.85, true);
        }
      }

      if (b.kind === 'surrounding') {
        const ring = b.footprintLocalM[0] ?? [];
        if (ring.length > 0) {
          let sx = 0;
          let sy = 0;
          for (const pt of ring) {
            sx += pt[0];
            sy += pt[1];
          }
          const cxLocal = sx / ring.length;
          const cyLocal = sy / ring.length;
          const pr = projectPt(cxLocal, cyLocal, 0.5 * (b.eavesZ + b.ridgeZ));
          hitTargets.push({ sourceId: b.sourceId, cx: pr[0], cy: pr[1], r: 22 });
        }
      }
    }

    tris.sort((a, b) => b.depth - a.depth);
    for (const tri of tris) {
      ctx.beginPath();
      ctx.moveTo(tri.pts[0][0], tri.pts[0][1]);
      ctx.lineTo(tri.pts[1][0], tri.pts[1][1]);
      ctx.lineTo(tri.pts[2][0], tri.pts[2][1]);
      ctx.closePath();
      ctx.fillStyle = tri.fill;
      ctx.fill();
      ctx.strokeStyle = tri.stroke;
      ctx.lineWidth = tri.lineWidth;
      ctx.stroke();
    }

    // Draw model frame rectangle & planomrade boundary on terrain
    const [minX, minY, maxX, maxY] = frame.localBoundsM;
    const frameCorners: Coord3D[] = [
      [minX, minY, terrainMesh.baseZ],
      [maxX, minY, terrainMesh.baseZ],
      [maxX, maxY, terrainMesh.baseZ],
      [minX, maxY, terrainMesh.baseZ],
      [minX, minY, terrainMesh.baseZ],
    ];
    ctx.strokeStyle = '#2E6B55';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < frameCorners.length; i++) {
      const [px, py] = projectPt(frameCorners[i][0], frameCorners[i][1], frameCorners[i][2]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // Planomrade outline draped on terrain
    for (const pf of project.layers.planomrade) {
      for (const poly of extractPolygons2D(pf.geometry)) {
        for (const ring of poly) {
          for (const chain of clipPolylineToModelFrame(ring, frame, 'world')) {
            if (chain.length < 2) continue;
            ctx.save();
            ctx.strokeStyle = '#181A1C';
            ctx.lineWidth = 1.6;
            ctx.setLineDash([5, 3]);
            ctx.beginPath();
            for (let i = 0; i < chain.length; i++) {
              const z = terrainGrid.sampleZ(chain[i][0], chain[i][1]) + 0.3;
              const [px, py] = projectPt(chain[i][0], chain[i][1], z);
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.stroke();
            ctx.restore();
          }
        }
      }
    }
    // Building labels (P1..Pn / B1..Bn)
    ctx.font = '700 10.5px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const b of buildings) {
      const ring = b.footprintLocalM[0] ?? [];
      if (ring.length === 0) continue;
      let sx = 0;
      let sy = 0;
      for (const pt of ring) {
        sx += pt[0];
        sy += pt[1];
      }
      const [px, py] = projectPt(sx / ring.length, sy / ring.length, b.ridgeZ + 1.2);
      ctx.fillStyle = b.kind === 'proposal' ? '#7C2D12' : '#1E293B';
      ctx.fillText(b.label, px, py);
    }

    ctx.restore();
  };

  const onPointerDown = (ev: PointerEvent): void => {
    if (ev.button !== 0) return;
    dragStart = { x: ev.clientX, y: ev.clientY, h: headingDeg, p: pitchDeg, moved: false };
    canvas.style.cursor = 'grabbing';
  };
  const onPointerMove = (ev: PointerEvent): void => {
    if (!dragStart) return;
    const dx = ev.clientX - dragStart.x;
    const dy = ev.clientY - dragStart.y;
    if (Math.hypot(dx, dy) > 4) {
      dragStart.moved = true;
      headingDeg = (dragStart.h - dx * 0.45 + 360) % 360;
      pitchDeg = Math.max(8, Math.min(86, dragStart.p + dy * 0.35));
      draw();
    }
  };
  const onPointerUp = (ev: PointerEvent): void => {
    if (!dragStart) return;
    const wasClick = !dragStart.moved;
    dragStart = null;
    canvas.style.cursor = 'grab';
    if (wasClick) {
      const rect = canvas.getBoundingClientRect();
      const px = ev.clientX - rect.left;
      const py = ev.clientY - rect.top;
      let bestId: string | null = null;
      let bestDist = 30;
      for (const t of hitTargets) {
        const d = Math.hypot(px - t.cx, py - t.cy);
        if (d < bestDist) {
          bestDist = d;
          bestId = t.sourceId;
        }
      }
      if (bestId !== null) {
        onSelectBuilding(bestId);
      }
    }
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);

  draw();

  return {
    setCameraPose(hDeg: number, pDeg: number): void {
      headingDeg = hDeg;
      pitchDeg = pDeg;
      draw();
    },
    setSelectedBuilding(sourceId: string | null): void {
      selectedId = sourceId;
      draw();
    },
    redraw: draw,
    dispose(): void {
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    },
  };
}
