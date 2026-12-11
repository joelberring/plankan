/**
 * Terrain DEM grid construction and bilinear height sampling.
 */

import { worldToModelLocal2D } from '../pm/frame';
import type { ModelFrame } from '../pm/types';
import type { Coord2D, EngineFeature, PlanLayersMap } from '../types';
import {
  clipPolylineToLocalBounds,
  densifyPolylineToSamples,
  extractPropElevation,
  filterTerrainOutliers,
  interpolateOctantIdw,
  isContourLabelFeature,
  isExplicitElevationLayer,
  isExplicitlyNonElevationTable,
  pointToPolylineDist,
  type LocalSamplePt,
} from './demSamples';
import type { TerrainDemDiagnostics, TerrainDemGrid } from './types';

export function sampleTerrainZ(grid: TerrainDemGrid, localX: number, localY: number): number {
  if (grid.cols === 0 || grid.rows === 0) return 0;
  const fx = (localX - grid.minX) / grid.cellSizeXM;
  const fy = (localY - grid.minY) / grid.cellSizeYM;
  const cx = Math.max(0, Math.min(grid.cols - 1.000001, fx));
  const cy = Math.max(0, Math.min(grid.rows - 1.000001, fy));
  const i0 = Math.floor(cx);
  const j0 = Math.floor(cy);
  const i1 = Math.min(grid.cols - 1, i0 + 1);
  const j1 = Math.min(grid.rows - 1, j0 + 1);
  const tx = cx - i0;
  const ty = cy - j0;

  const z00 = grid.heights[j0 * grid.cols + i0];
  const z10 = grid.heights[j0 * grid.cols + i1];
  const z01 = grid.heights[j1 * grid.cols + i0];
  const z11 = grid.heights[j1 * grid.cols + i1];
  const zb = z00 + tx * (z10 - z00);
  const zt = z01 + tx * (z11 - z01);
  return zb + ty * (zt - zb);
}

export function buildTerrainDemGrid(
  planLayers: Pick<PlanLayersMap, 'egenskapspunkt'> & Partial<PlanLayersMap>,
  gkContourFeatures: readonly EngineFeature[],
  gkPointFeatures: readonly EngineFeature[],
  frame: ModelFrame,
  cellSizeM?: number,
): TerrainDemGrid {
  const maxSpan = Math.max(frame.widthM, frame.heightM, 20);
  const targetCell =
    cellSizeM !== undefined && Number.isFinite(cellSizeM) && cellSizeM > 0
      ? Math.max(0.5, cellSizeM)
      : Math.max(1.0, Math.min(4.0, maxSpan / 72));

  const cols = Math.max(8, Math.min(180, Math.round(frame.widthM / targetCell) + 1));
  const rows = Math.max(8, Math.min(180, Math.round(frame.heightM / targetCell) + 1));
  const [minX, minY, maxX, maxY] = frame.localBoundsM;
  const cellSizeXM = frame.widthM / (cols - 1);
  const cellSizeYM = frame.heightM / (rows - 1);

  const marginM = Math.min(25, Math.max(8, Math.max(frame.widthM, frame.heightM) * 0.12));
  const clipMaxX = frame.widthM * 0.5 + marginM;
  const clipMaxY = frame.heightM * 0.5 + marginM;

  interface ContourCandidate {
    pts: Coord2D[];
    zs: (number | null)[];
    propZ: number | null;
  }
  interface LabelCandidate {
    pt: Coord2D;
    z: number;
    used: boolean;
    fromContourLayer: boolean;
    fromExplicitElevationLayer: boolean;
  }

  const contours: ContourCandidate[] = [];
  const labelCandidates: LabelCandidate[] = [];
  const spotSamples: LocalSamplePt[] = [];

  const pushPointLocal = (e: number, n: number, z: number): void => {
    const [lx, ly] = worldToModelLocal2D(e, n, frame);
    if (Math.abs(lx) <= clipMaxX && Math.abs(ly) <= clipMaxY) {
      spotSamples.push({ x: lx, y: ly, z });
    }
  };

  // 1. Plan egenskapspunkt heights (hojd_rh2000 etc.)
  for (const ep of planLayers.egenskapspunkt ?? []) {
    const sym = String(ep.properties.symbol_typ ?? '').toLowerCase();
    const zProp = extractPropElevation(ep.properties, false);
    const isHeightSym =
      sym === 'hojd_rh2000' || sym === 'hojdpunkt' || sym === 'plus_hojd' || zProp !== null;
    if (!isHeightSym || !ep.geometry) continue;
    if (ep.geometry.type === 'Point') {
      const c = ep.geometry.coordinates;
      const z = c.length >= 3 && Number.isFinite(c[2]) ? c[2]! : zProp;
      if (z !== null && Number.isFinite(z)) pushPointLocal(c[0], c[1], z);
    } else if (ep.geometry.type === 'MultiPoint') {
      for (const c of ep.geometry.coordinates) {
        const z = c.length >= 3 && Number.isFinite(c[2]) ? c[2]! : zProp;
        if (z !== null && Number.isFinite(z)) pushPointLocal(c[0], c[1], z);
      }
    }
  }

  // 2. Contour features & explicit contour elevation text labels
  const collectPolylineRings = (
    feat: EngineFeature,
  ): readonly (readonly (readonly number[])[])[] => {
    const g = feat.geometry;
    if (!g) return [];
    if (g.type === 'LineString') return [g.coordinates];
    if (g.type === 'MultiLineString') return g.coordinates;
    if (g.type === 'Polygon') return g.coordinates;
    if (g.type === 'MultiPolygon' || g.type === 'MultiPolygonZ') {
      const rings: (readonly (readonly number[])[])[] = [];
      for (const poly of g.coordinates) {
        for (const r of poly) rings.push(r);
      }
      return rings;
    }
    return [];
  };

  for (const cf of gkContourFeatures) {
    if (!cf.geometry) continue;
    const isElevLayer = isExplicitElevationLayer(cf);
    if (isExplicitlyNonElevationTable(cf) && !isElevLayer) continue;

    if (cf.geometry.type === 'Point' || cf.geometry.type === 'MultiPoint') {
      const isLabel = isContourLabelFeature(cf);
      // Only parse TEXT/MTEXT/label attributes on explicit elevation/contour layers
      if (!isElevLayer && isLabel) continue;
      const zProp = extractPropElevation(cf.properties, isElevLayer);
      const pts =
        cf.geometry.type === 'Point' ? [cf.geometry.coordinates] : cf.geometry.coordinates;
      for (const c of pts) {
        const cz = c.length >= 3 && Number.isFinite(c[2]) ? c[2]! : null;
        if (!isElevLayer && cz === null) continue;
        const z = cz ?? zProp;
        if (z === null || !Number.isFinite(z)) continue;
        const local = worldToModelLocal2D(c[0], c[1], frame);
        if (Math.abs(local[0]) > clipMaxX || Math.abs(local[1]) > clipMaxY) continue;
        if (isLabel) {
          labelCandidates.push({
            pt: local,
            z,
            used: false,
            fromContourLayer: true,
            fromExplicitElevationLayer: isElevLayer,
          });
        } else {
          spotSamples.push({ x: local[0], y: local[1], z });
        }
      }
      continue;
    }

    const propZ = extractPropElevation(cf.properties, isElevLayer);
    for (const rawLine of collectPolylineRings(cf)) {
      const pts: Coord2D[] = [];
      const zs: (number | null)[] = [];
      for (const c of rawLine) {
        if (c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
        pts.push(worldToModelLocal2D(c[0], c[1], frame));
        zs.push(c.length >= 3 && Number.isFinite(c[2]) ? c[2]! : null);
      }
      const clippedChains = clipPolylineToLocalBounds(
        pts,
        zs,
        -clipMaxX,
        -clipMaxY,
        clipMaxX,
        clipMaxY,
      );
      for (const chain of clippedChains) {
        contours.push({ pts: chain.pts, zs: chain.zs, propZ });
      }
    }
  }

  // 3. Explicit point elevation features (strictly from classified height/contour layers)
  for (const pf of gkPointFeatures) {
    if (!pf.geometry) continue;
    const isElevLayer = isExplicitElevationLayer(pf);
    if (!isElevLayer) continue;

    const isLabel = isContourLabelFeature(pf);
    const zProp = extractPropElevation(pf.properties, isElevLayer);
    const pts =
      pf.geometry.type === 'Point'
        ? [pf.geometry.coordinates]
        : pf.geometry.type === 'MultiPoint'
          ? pf.geometry.coordinates
          : [];
    for (const c of pts) {
      const cz = c.length >= 3 && Number.isFinite(c[2]) ? c[2]! : null;
      const z = cz ?? zProp;
      if (z === null || !Number.isFinite(z)) continue;
      const local = worldToModelLocal2D(c[0], c[1], frame);
      if (Math.abs(local[0]) > clipMaxX || Math.abs(local[1]) > clipMaxY) continue;
      if (isLabel) {
        labelCandidates.push({
          pt: local,
          z,
          used: false,
          fromContourLayer: false,
          fromExplicitElevationLayer: true,
        });
      } else {
        spotSamples.push({ x: local[0], y: local[1], z });
      }
    }
  }

  // 4. Associate unlabeled contours with nearby contour elevation labels (<= 10 m)
  const rawSamples: LocalSamplePt[] = [...spotSamples];
  const densifyStep = Math.max(targetCell, 2.0);

  for (const c of contours) {
    let resolvedZ = c.propZ;
    const hasVertexZ = c.zs.some((z) => z !== null);
    if (resolvedZ === null && !hasVertexZ && labelCandidates.length > 0) {
      let bestDist = 10.0;
      let bestIdx = -1;
      for (let li = 0; li < labelCandidates.length; li++) {
        const d = pointToPolylineDist(labelCandidates[li].pt[0], labelCandidates[li].pt[1], c.pts);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = li;
        }
      }
      if (bestIdx >= 0) {
        resolvedZ = labelCandidates[bestIdx].z;
        labelCandidates[bestIdx].used = true;
      }
    }
    if (resolvedZ !== null || hasVertexZ) {
      const fallback = resolvedZ ?? c.zs.find((z): z is number => z !== null) ?? 0;
      densifyPolylineToSamples(c.pts, c.zs, fallback, densifyStep, clipMaxX, clipMaxY, rawSamples);
    }
  }

  // Include explicit-elevation-layer labels that weren't consumed by a contour as fallback spot heights
  for (const lbl of labelCandidates) {
    if (!lbl.used && !lbl.fromContourLayer && lbl.fromExplicitElevationLayer) {
      if (Math.abs(lbl.pt[0]) <= clipMaxX && Math.abs(lbl.pt[1]) <= clipMaxY) {
        rawSamples.push({ x: lbl.pt[0], y: lbl.pt[1], z: lbl.z });
      }
    }
  }

  // 5. Robust MAD + local spatial neighbor outlier rejection
  const { kept: filteredSamples, rejectedCount: rejectedOutliersCount } =
    filterTerrainOutliers(rawSamples);

  // Cap sample count cleanly for interactive performance if huge CAD files are loaded
  let activeSamples = filteredSamples;
  if (activeSamples.length > 1400) {
    const stride = Math.ceil(activeSamples.length / 1200);
    activeSamples = activeSamples.filter((_, idx) => idx % stride === 0);
  }

  const heights = new Float64Array(cols * rows);
  let minZ = Infinity;
  let maxZ = -Infinity;
  const hasTerrainData = activeSamples.length > 0;

  for (let j = 0; j < rows; j++) {
    const y = minY + j * cellSizeYM;
    for (let i = 0; i < cols; i++) {
      const x = minX + i * cellSizeXM;
      const z = hasTerrainData ? interpolateOctantIdw(x, y, activeSamples) : 0;
      heights[j * cols + i] = z;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }

  if (!Number.isFinite(minZ)) {
    minZ = 0;
    maxZ = 0;
  }

  const spanM = hasTerrainData ? Math.max(0, maxZ - minZ) : 0;
  const maxFrameDimM = Math.max(frame.widthM, frame.heightM, 1);
  const gradientPer300M = (spanM / maxFrameDimM) * 300;
  const unreasonableSpanWarning =
    hasTerrainData && spanM / maxFrameDimM > 40 / 300
      ? `Ovanligt stort höjdspann i terrängen (${spanM.toFixed(1)} m över ${maxFrameDimM.toFixed(0)} m, motsvarar ${gradientPer300M.toFixed(0)} m per 300 m). Kontrollera höjdkurvor och höjdpunkter.`
      : null;

  const diagnostics: TerrainDemDiagnostics = {
    minZ,
    maxZ,
    spanM,
    maxFrameDimM,
    gradientPer300M,
    unreasonableSpanWarning,
    rejectedOutliersCount,
    clippedMarginM: marginM,
  };

  const grid: TerrainDemGrid = {
    frame,
    cols,
    rows,
    cellSizeXM,
    cellSizeYM,
    minX,
    minY,
    maxX,
    maxY,
    heights,
    minZ,
    maxZ,
    spanM,
    hasTerrainData,
    sampleCount: activeSamples.length,
    rejectedOutliersCount,
    unreasonableSpanWarning,
    diagnostics,
    sampleZ(localX: number, localY: number): number {
      return sampleTerrainZ(grid, localX, localY);
    },
  };
  return grid;
}
