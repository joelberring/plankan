/**
 * Watertight 3D terrain mesh ('stepped' | 'smooth') builder and manifold validator.
 */

import earcut from 'earcut';
import type { PhysicalModelConfig } from '../pm/types';
import type { Coord2D } from '../types';
import type {
  TerrainDemGrid,
  TerrainMesh3D,
  TerrainMeshWatertightSummary,
} from './types';

function pushTri(
  positions: number[],
  normals: number[],
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): void {
  const ux = bx - ax;
  const uy = by - ay;
  const uz = bz - az;
  const vx = cx - ax;
  const vy = cy - ay;
  const vz = cz - az;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  if (len <= 1e-12) return;
  nx /= len;
  ny /= len;
  nz /= len;
  positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
}

function emitVerticalWallStrip(
  positions: number[],
  normals: number[],
  ax: number,
  ay: number,
  bx: number,
  by: number,
  zListA: readonly number[],
  zListB: readonly number[],
): void {
  const p = zListA.length - 1;
  const q = zListB.length - 1;
  if (p < 1 || q < 1) return;
  let i = 0;
  let j = 0;
  while (i < p || j < q) {
    if (i < p && j < q) {
      if (zListA[i + 1] <= zListB[j + 1]) {
        pushTri(positions, normals, ax, ay, zListA[i], bx, by, zListB[j], ax, ay, zListA[i + 1]);
        i += 1;
      } else {
        pushTri(positions, normals, ax, ay, zListA[i], bx, by, zListB[j], bx, by, zListB[j + 1]);
        j += 1;
      }
    } else if (i < p) {
      pushTri(positions, normals, ax, ay, zListA[i], bx, by, zListB[j], ax, ay, zListA[i + 1]);
      i += 1;
    } else {
      pushTri(positions, normals, ax, ay, zListA[i], bx, by, zListB[j], bx, by, zListB[j + 1]);
      j += 1;
    }
  }
}

function triangulateFlatRing2D(
  keys: readonly string[],
  coordsByKey: ReadonlyMap<string, Coord2D>,
  z: number,
  positions: number[],
  normals: number[],
): void {
  if (keys.length < 3) return;
  const pts: Coord2D[] = [];
  const flat: number[] = [];
  for (const k of keys) {
    const c = coordsByKey.get(k);
    if (!c) return;
    pts.push(c);
    flat.push(c[0], c[1]);
  }
  const idx = earcut(flat, undefined, 2);
  for (let m = 0; m + 2 < idx.length; m += 3) {
    const a = pts[idx[m]];
    const b = pts[idx[m + 1]];
    const c = pts[idx[m + 2]];
    const crossZ = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (crossZ > 0) {
      pushTri(positions, normals, a[0], a[1], z, b[0], b[1], z, c[0], c[1], z);
    } else if (crossZ < 0) {
      pushTri(positions, normals, a[0], a[1], z, c[0], c[1], z, b[0], b[1], z);
    }
  }
}

export function buildTerrainMesh3d(
  grid: TerrainDemGrid,
  cfg: PhysicalModelConfig,
  mode: 'stepped' | 'smooth' = cfg.terrainMode,
): TerrainMesh3D {
  const sockelDepthM = Math.max(0.5, Number.isFinite(cfg.sockelDepthM) ? cfg.sockelDepthM : 2);
  const baseZ = grid.minZ - sockelDepthM;
  const positions: number[] = [];
  const normals: number[] = [];

  if (mode === 'smooth') {
    const { cols, rows, minX, minY, cellSizeXM, cellSizeYM, heights } = grid;
    const gx = (i: number): number => minX + i * cellSizeXM;
    const gy = (j: number): number => minY + j * cellSizeYM;

    // Top surface quads
    for (let j = 0; j < rows - 1; j++) {
      const y0 = gy(j);
      const y1 = gy(j + 1);
      for (let i = 0; i < cols - 1; i++) {
        const x0 = gx(i);
        const x1 = gx(i + 1);
        const z00 = heights[j * cols + i];
        const z10 = heights[j * cols + i + 1];
        const z11 = heights[(j + 1) * cols + i + 1];
        const z01 = heights[(j + 1) * cols + i];
        pushTri(positions, normals, x0, y0, z00, x1, y0, z10, x1, y1, z11);
        pushTri(positions, normals, x0, y0, z00, x1, y1, z11, x0, y1, z01);
      }
    }

    // Perimeter edges in CCW order for skirt walls + fan-triangulated watertight bottom plate
    const perimeter: Array<{ x: number; y: number; z: number }> = [];
    for (let i = 0; i < cols - 1; i++) perimeter.push({ x: gx(i), y: gy(0), z: heights[i] });
    for (let j = 0; j < rows - 1; j++) {
      perimeter.push({ x: gx(cols - 1), y: gy(j), z: heights[j * cols + (cols - 1)] });
    }
    for (let i = cols - 1; i > 0; i--) {
      perimeter.push({ x: gx(i), y: gy(rows - 1), z: heights[(rows - 1) * cols + i] });
    }
    for (let j = rows - 1; j > 0; j--) {
      perimeter.push({ x: gx(0), y: gy(j), z: heights[j * cols] });
    }

    const cx = 0.5 * (grid.minX + grid.maxX);
    const cy = 0.5 * (grid.minY + grid.maxY);

    for (let k = 0; k < perimeter.length; k++) {
      const a = perimeter[k];
      const b = perimeter[(k + 1) % perimeter.length];
      // Skirt wall facing outward
      pushTri(positions, normals, a.x, a.y, baseZ, b.x, b.y, baseZ, b.x, b.y, b.z);
      pushTri(positions, normals, a.x, a.y, baseZ, b.x, b.y, b.z, a.x, a.y, a.z);
      // Bottom fan triangle facing downward (0, 0, -1), sharing exact bottom edge
      pushTri(positions, normals, cx, cy, baseZ, b.x, b.y, baseZ, a.x, a.y, baseZ);
    }

    return {
      mode: 'smooth',
      minZ: grid.minZ,
      maxZ: grid.maxZ,
      baseZ,
      boundsLocalM: grid.frame.localBoundsM,
      positionsM: new Float32Array(positions),
      normalsM: new Float32Array(normals),
      triangleCount: Math.floor(positions.length / 9),
    };
  }

  // 'stepped' watertight 2-manifold 3D mesh on regular quantized DEM lattice with
  // checkerboard saddle disambiguation and zero-T-junction vertical wall subdivision
  const { cols, rows, minX, minY, cellSizeXM, cellSizeYM, heights } = grid;
  const nx = Math.max(1, cols - 1);
  const ny = Math.max(1, rows - 1);
  const step = Math.max(0.1, Number.isFinite(cfg.contourStepM) ? cfg.contourStepM : 1);
  const isFlat = grid.maxZ - grid.minZ < 1e-4;
  const zStart = Math.floor((grid.minZ + 1e-6) / step) * step;

  const cellZ = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      if (isFlat) {
        cellZ[j * nx + i] = Number((zStart + step).toFixed(6));
      } else {
        const zAvg =
          0.25 *
          (heights[j * cols + i] +
            heights[j * cols + i + 1] +
            heights[(j + 1) * cols + i + 1] +
            heights[(j + 1) * cols + i]);
        const levelIdx = Math.max(0, Math.floor((zAvg - zStart + 1e-6) / step));
        cellZ[j * nx + i] = Number((zStart + (levelIdx + 1) * step).toFixed(6));
      }
    }
  }

  // Classify interior corners (1..nx-1, 1..ny-1) for checkerboard saddles
  // 0 = regular, 1 = SW & NE high (diamond owned by SE), 2 = SE & NW high (diamond owned by SW)
  const saddle = new Uint8Array(cols * rows);
  for (let cj = 1; cj < ny; cj++) {
    for (let ci = 1; ci < nx; ci++) {
      const hSW = cellZ[(cj - 1) * nx + (ci - 1)];
      const hSE = cellZ[(cj - 1) * nx + ci];
      const hNE = cellZ[cj * nx + ci];
      const hNW = cellZ[cj * nx + (ci - 1)];
      if (Math.min(hSW, hNE) > Math.max(hSE, hNW) + 1e-9) {
        saddle[cj * cols + ci] = 1;
      } else if (Math.min(hSE, hNW) > Math.max(hSW, hNE) + 1e-9) {
        saddle[cj * cols + ci] = 2;
      }
    }
  }

  const gx = (i: number): number => minX + i * cellSizeXM;
  const gy = (j: number): number => minY + j * cellSizeYM;
  const dX = 0.08 * cellSizeXM;
  const dY = 0.08 * cellSizeYM;

  const coordsByKey = new Map<string, Coord2D>();
  const zSetByKey = new Map<string, Set<number>>();

  const registerVertex = (key: string, x: number, y: number, z: number): string => {
    if (!coordsByKey.has(key)) coordsByKey.set(key, [x, y]);
    let set = zSetByKey.get(key);
    if (!set) {
      set = new Set<number>();
      zSetByKey.set(key, set);
    }
    set.add(z);
    return key;
  };

  const gKey = (ci: number, cj: number, z: number): string =>
    registerVertex(`G:${ci}:${cj}`, gx(ci), gy(cj), z);
  const wKey = (ci: number, cj: number, z: number): string =>
    registerVertex(`W:${ci}:${cj}`, gx(ci) - dX, gy(cj), z);
  const sKey = (ci: number, cj: number, z: number): string =>
    registerVertex(`S:${ci}:${cj}`, gx(ci), gy(cj) - dY, z);
  const eKey = (ci: number, cj: number, z: number): string =>
    registerVertex(`E:${ci}:${cj}`, gx(ci) + dX, gy(cj), z);
  const nKey = (ci: number, cj: number, z: number): string =>
    registerVertex(`N:${ci}:${cj}`, gx(ci), gy(cj) + dY, z);

  interface CellRegion {
    readonly ringKeys: string[];
    readonly z: number;
  }
  const regions: CellRegion[] = [];
  const halfEdges = new Map<string, { readonly a: string; readonly b: string; readonly zLeft: number }>();

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const z = cellZ[j * nx + i];
      const ringKeys: string[] = [];

      // 1. BL corner (i, j): this cell is NE of (i, j)
      const sBL = saddle[j * cols + i];
      if (sBL === 0) {
        ringKeys.push(gKey(i, j, z));
      } else {
        ringKeys.push(nKey(i, j, z), eKey(i, j, z));
      }

      // 2. BR corner (i + 1, j): this cell is NW of (i + 1, j)
      const sBR = saddle[j * cols + (i + 1)];
      if (sBR === 0) {
        ringKeys.push(gKey(i + 1, j, z));
      } else {
        ringKeys.push(wKey(i + 1, j, z), nKey(i + 1, j, z));
      }

      // 3. TR corner (i + 1, j + 1): this cell is SW of (i + 1, j + 1)
      const sTR = saddle[(j + 1) * cols + (i + 1)];
      if (sTR === 0) {
        ringKeys.push(gKey(i + 1, j + 1, z));
      } else if (sTR === 1) {
        ringKeys.push(sKey(i + 1, j + 1, z), wKey(i + 1, j + 1, z));
      } else {
        ringKeys.push(
          sKey(i + 1, j + 1, z),
          eKey(i + 1, j + 1, z),
          nKey(i + 1, j + 1, z),
          wKey(i + 1, j + 1, z),
        );
      }

      // 4. TL corner (i, j + 1): this cell is SE of (i, j + 1)
      const sTL = saddle[(j + 1) * cols + i];
      if (sTL === 0) {
        ringKeys.push(gKey(i, j + 1, z));
      } else if (sTL === 1) {
        ringKeys.push(
          eKey(i, j + 1, z),
          nKey(i, j + 1, z),
          wKey(i, j + 1, z),
          sKey(i, j + 1, z),
        );
      } else {
        ringKeys.push(eKey(i, j + 1, z), sKey(i, j + 1, z));
      }

      regions.push({ ringKeys, z });
      for (let m = 0; m < ringKeys.length; m++) {
        const a = ringKeys[m];
        const b = ringKeys[(m + 1) % ringKeys.length];
        halfEdges.set(`${a}|${b}`, { a, b, zLeft: z });
      }
    }
  }

  // Register baseZ on every perimeter vertex
  for (const edge of halfEdges.values()) {
    if (!halfEdges.has(`${edge.b}|${edge.a}`)) {
      zSetByKey.get(edge.a)?.add(baseZ);
      zSetByKey.get(edge.b)?.add(baseZ);
    }
  }

  const zListByKey = new Map<string, number[]>();
  for (const [key, set] of zSetByKey.entries()) {
    zListByKey.set(key, Array.from(set).sort((a, b) => a - b));
  }

  const sliceZRange = (key: string, zLo: number, zHi: number): number[] => {
    const all = zListByKey.get(key) ?? [zLo, zHi];
    return all.filter((z) => z >= zLo - 1e-9 && z <= zHi + 1e-9);
  };

  // Emit top faces
  for (const reg of regions) {
    triangulateFlatRing2D(reg.ringKeys, coordsByKey, reg.z, positions, normals);
  }

  // Emit internal risers, perimeter skirts, and bottom cap
  const cx = 0.5 * (grid.minX + grid.maxX);
  const cy = 0.5 * (grid.minY + grid.maxY);

  for (const edge of halfEdges.values()) {
    const rev = halfEdges.get(`${edge.b}|${edge.a}`);
    const ca = coordsByKey.get(edge.a);
    const cb = coordsByKey.get(edge.b);
    if (!ca || !cb) continue;

    if (rev) {
      if (edge.zLeft > rev.zLeft + 1e-9) {
        const zLo = rev.zLeft;
        const zHi = edge.zLeft;
        emitVerticalWallStrip(
          positions,
          normals,
          ca[0],
          ca[1],
          cb[0],
          cb[1],
          sliceZRange(edge.a, zLo, zHi),
          sliceZRange(edge.b, zLo, zHi),
        );
      }
    } else {
      // Perimeter skirt edge
      const zLo = baseZ;
      const zHi = edge.zLeft;
      emitVerticalWallStrip(
        positions,
        normals,
        ca[0],
        ca[1],
        cb[0],
        cb[1],
        sliceZRange(edge.a, zLo, zHi),
        sliceZRange(edge.b, zLo, zHi),
      );
      // Bottom fan triangle facing downward (0, 0, -1), sharing exact bottom edge
      pushTri(positions, normals, cx, cy, baseZ, cb[0], cb[1], baseZ, ca[0], ca[1], baseZ);
    }
  }

  return {
    mode: 'stepped',
    minZ: grid.minZ,
    maxZ: grid.maxZ,
    baseZ,
    boundsLocalM: grid.frame.localBoundsM,
    positionsM: new Float32Array(positions),
    normalsM: new Float32Array(normals),
    triangleCount: Math.floor(positions.length / 9),
  };
}

export function validateTerrainMeshWatertight(mesh: TerrainMesh3D): TerrainMeshWatertightSummary {
  const pos = mesh.positionsM;
  const triCount = Math.min(mesh.triangleCount, Math.floor(pos.length / 9));
  const directed = new Map<string, number>();
  const undirected = new Set<string>();

  const fmtKey = (x: number, y: number, z: number): string => {
    const nx = Object.is(x, -0) ? 0 : x;
    const ny = Object.is(y, -0) ? 0 : y;
    const nz = Object.is(z, -0) ? 0 : z;
    return `${nx}|${ny}|${nz}`;
  };

  for (let t = 0; t < triCount; t++) {
    const b = t * 9;
    const k0 = fmtKey(pos[b], pos[b + 1], pos[b + 2]);
    const k1 = fmtKey(pos[b + 3], pos[b + 4], pos[b + 5]);
    const k2 = fmtKey(pos[b + 6], pos[b + 7], pos[b + 8]);
    const edges: ReadonlyArray<readonly [string, string]> = [
      [k0, k1],
      [k1, k2],
      [k2, k0],
    ];
    for (const [u, v] of edges) {
      const dk = `${u}->${v}`;
      directed.set(dk, (directed.get(dk) ?? 0) + 1);
      undirected.add(u < v ? `${u}||${v}` : `${v}||${u}`);
    }
  }

  let openEdges = 0;
  let nonManifoldEdges = 0;
  for (const uk of undirected) {
    const sep = uk.indexOf('||');
    const u = uk.slice(0, sep);
    const v = uk.slice(sep + 2);
    const fwd = directed.get(`${u}->${v}`) ?? 0;
    const rev = directed.get(`${v}->${u}`) ?? 0;
    const total = fwd + rev;
    if (total === 1) {
      openEdges += 1;
    } else if (total > 2) {
      nonManifoldEdges += 1;
    } else if (fwd !== 1 || rev !== 1) {
      openEdges += 1;
    }
  }

  return {
    triangleCount: triCount,
    openEdges,
    nonManifoldEdges,
    isWatertight: triCount > 0 && openEdges === 0 && nonManifoldEdges === 0,
  };
}
