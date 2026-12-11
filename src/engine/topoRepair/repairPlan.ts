import type { MultiPolygon as PcMultiPolygon } from 'polygon-clipping';
import { BoverketCatalog } from '../catalog';
import { applySyncedPlanbestammelser } from '../schema';
import type {
  Coord2D,
  EngineFeature,
  FeatureProperties,
  MultiLineString2D,
  PlanProject,
} from '../types';
import { clipLineSegmentsToMultiPolygon, snapVerticesAndSegments } from './clipAndSnap';
import {
  cloneFeature,
  cloneLayers,
  createUuid,
  extractLines2D,
  hasNonOverlappingVerticalBounds,
  nearestPointOnMultiPolygonBoundary,
  pcMultiPolygonArea,
  pcPolygonArea,
  pcToEngineMultiPolygon,
  pcUnionList,
  pointInOrOnMultiPolygon,
  safePcDifference,
  safePcIntersection,
  safePcUnion,
  sanitizePcMultiPolygon,
  sharedBoundaryScore,
  toPcMultiPolygon,
} from './geomHelpers';
import type { TopologyRepairOptions, TopologyRepairResult } from './types';

export function repairPlanTopology(
  project: PlanProject,
  opts?: TopologyRepairOptions,
): TopologyRepairResult {
  const snapGapTolM = Math.max(0, opts?.snapGapTolM ?? 0.05);
  const minSliverAreaM2 = Math.max(1e-6, opts?.minSliverAreaM2 ?? 0.05);
  const fillSmallGaps = opts?.fillSmallGaps !== false;

  const layers = cloneLayers(project.layers);
  const catalog = BoverketCatalog.load();

  // 1. Vertex-to-vertex & vertex-to-segment snapping (<= snapGapTolM)
  let snappedNodes = snapVerticesAndSegments(layers, snapGapTolM);
  let clippedOverlaps = 0;
  let filledGaps = 0;
  let removedSlivers = 0;

  // Sanitize planomrade polygons
  const planMps: PcMultiPolygon[] = [];
  for (let i = 0; i < layers.planomrade.length; i++) {
    const cleanMp = sanitizePcMultiPolygon(toPcMultiPolygon(layers.planomrade[i].geometry));
    if (cleanMp.length > 0) {
      planMps.push(cleanMp);
      layers.planomrade[i] = {
        ...layers.planomrade[i],
        geometry: pcToEngineMultiPolygon(cleanMp),
      };
    }
  }
  const planUnion = pcUnionList(planMps);
  const planArea = pcMultiPolygonArea(planUnion);

  if (planUnion.length === 0 || planArea <= 1e-6) {
    // Still strip slivers < minSliverAreaM2 and sync planbestammelser
    const filterSlivers = (feats: EngineFeature[]): EngineFeature[] => {
      const kept: EngineFeature[] = [];
      for (const f of feats) {
        const mp = sanitizePcMultiPolygon(toPcMultiPolygon(f.geometry));
        const big = mp.filter((p) => {
          if (pcPolygonArea(p) < minSliverAreaM2) {
            removedSlivers += 1;
            return false;
          }
          return true;
        });
        if (big.length > 0) {
          kept.push({ ...f, fid: kept.length + 1, geometry: pcToEngineMultiPolygon(big) });
        }
      }
      return kept;
    };
    layers.anvandningsomrade = filterSlivers(layers.anvandningsomrade);
    layers.egenskapsomrade = filterSlivers(layers.egenskapsomrade);
    applySyncedPlanbestammelser(layers, catalog);
    return {
      project: { crs: project.crs, metadata: project.metadata, layers },
      snappedNodes,
      clippedOverlaps,
      filledGaps,
      removedSlivers,
      summaryLines: [
        `Snappade noder/punkter: ${snappedNodes}`,
        `Borttagna smala rester (< ${minSliverAreaM2} m²): ${removedSlivers}`,
        'Varning: Planområde saknas — klippning och luckfyllnad mot plangräns hoppades över.',
      ],
    };
  }

  // 2. Clip anvandningsomrade to planUnion, remove slivers, resolve 2D overlaps (respecting vertical separation)
  const acceptedAnv: Array<{ feat: EngineFeature; mp: PcMultiPolygon }> = [];

  for (const feat of layers.anvandningsomrade) {
    let mp = sanitizePcMultiPolygon(toPcMultiPolygon(feat.geometry));
    if (mp.length === 0) continue;

    // Clip to planomrade
    const outsidePlan = safePcDifference(mp, planUnion);
    if (pcMultiPolygonArea(outsidePlan) > 1e-6) {
      clippedOverlaps += 1;
    }
    mp = sanitizePcMultiPolygon(safePcIntersection(mp, planUnion));

    // Drop slivers < minSliverAreaM2
    const sized: PcMultiPolygon = [];
    for (const p of mp) {
      if (pcPolygonArea(p) < minSliverAreaM2) {
        removedSlivers += 1;
      } else {
        sized.push(p);
      }
    }
    mp = sized;
    if (mp.length === 0) continue;

    // Clip against earlier accepted anvandningsomrade whose vertical range overlaps
    const blockers: PcMultiPolygon[] = [];
    for (const prev of acceptedAnv) {
      if (!hasNonOverlappingVerticalBounds(feat.properties, prev.feat.properties)) {
        blockers.push(prev.mp);
      }
    }
    if (blockers.length > 0) {
      const blockerUnion = pcUnionList(blockers);
      const inter = safePcIntersection(mp, blockerUnion);
      if (pcMultiPolygonArea(inter) > 1e-6) {
        clippedOverlaps += 1;
        const diff = sanitizePcMultiPolygon(safePcDifference(mp, blockerUnion));
        const keptDiff: PcMultiPolygon = [];
        for (const p of diff) {
          if (pcPolygonArea(p) < minSliverAreaM2) {
            removedSlivers += 1;
          } else {
            keptDiff.push(p);
          }
        }
        mp = keptDiff;
      }
    }

    if (mp.length > 0) {
      acceptedAnv.push({ feat: cloneFeature(feat), mp });
    }
  }

  // 3. Fill gaps inside planomrade
  if (fillSmallGaps && acceptedAnv.length > 0) {
    const anvUnion = pcUnionList(acceptedAnv.map((a) => a.mp));
    const gaps = safePcDifference(planUnion, anvUnion);
    const gapPolys = gaps.filter((p) => pcPolygonArea(p) > 1e-6);

    for (const gp of gapPolys) {
      let bestIdx = -1;
      let bestSharedLen = -1;
      let bestDist = Infinity;

      for (let i = 0; i < acceptedAnv.length; i++) {
        const { sharedLen, minDist } = sharedBoundaryScore(gp, acceptedAnv[i].mp);
        if (
          sharedLen > bestSharedLen + 1e-6 ||
          (Math.abs(sharedLen - bestSharedLen) <= 1e-6 && minDist < bestDist)
        ) {
          bestSharedLen = sharedLen;
          bestDist = minDist;
          bestIdx = i;
        }
      }

      if (bestIdx >= 0) {
        if (bestDist <= 1e-2) {
          const merged = sanitizePcMultiPolygon(
            safePcUnion(acceptedAnv[bestIdx].mp, [gp]),
          );
          acceptedAnv[bestIdx] = {
            ...acceptedAnv[bestIdx],
            mp: merged.length > 0 ? merged : [...acceptedAnv[bestIdx].mp, gp],
          };
        } else {
          const templateProps: FeatureProperties = {
            ...acceptedAnv[bestIdx].feat.properties,
            objekt_uuid: createUuid(),
          };
          acceptedAnv.push({
            feat: {
              fid: null,
              geometry: pcToEngineMultiPolygon([gp]),
              properties: templateProps,
            },
            mp: [gp],
          });
        }
        filledGaps += 1;
      }
    }
  }

  layers.anvandningsomrade = acceptedAnv.map((item, idx) => ({
    ...item.feat,
    fid: idx + 1,
    geometry: pcToEngineMultiPolygon(item.mp),
  }));

  // 4. Keep egenskapsomrade & spatial polygon administrativ_bestammelse inside planUnion
  const clipPolygonLayerToPlan = (feats: readonly EngineFeature[]): EngineFeature[] => {
    const out: EngineFeature[] = [];
    for (const feat of feats) {
      if (!feat.geometry) {
        out.push(cloneFeature(feat));
        continue;
      }
      const mp = sanitizePcMultiPolygon(toPcMultiPolygon(feat.geometry));
      if (mp.length === 0) continue;

      const outside = safePcDifference(mp, planUnion);
      if (pcMultiPolygonArea(outside) > 1e-6) {
        clippedOverlaps += 1;
      }
      const inside = sanitizePcMultiPolygon(safePcIntersection(mp, planUnion));
      const kept: PcMultiPolygon = [];
      for (const p of inside) {
        if (pcPolygonArea(p) < minSliverAreaM2) {
          removedSlivers += 1;
        } else {
          kept.push(p);
        }
      }
      if (kept.length > 0) {
        out.push({
          ...cloneFeature(feat),
          fid: out.length + 1,
          geometry: pcToEngineMultiPolygon(kept),
        });
      }
    }
    return out;
  };

  layers.egenskapsomrade = clipPolygonLayerToPlan(layers.egenskapsomrade);

  // 5. Keep egenskapslinje inside planUnion
  const clippedLines: EngineFeature[] = [];
  for (const feat of layers.egenskapslinje) {
    const lines = extractLines2D(feat.geometry);
    if (lines.length === 0) continue;
    const res = clipLineSegmentsToMultiPolygon(lines, planUnion);
    if (res.modified) clippedOverlaps += 1;
    if (res.clipped.length > 0) {
      clippedLines.push({
        ...cloneFeature(feat),
        fid: clippedLines.length + 1,
        geometry: {
          type: 'MultiLineString',
          coordinates: res.clipped as MultiLineString2D,
        },
      });
    }
  }
  layers.egenskapslinje = clippedLines;

  // 6. Keep egenskapspunkt inside planUnion
  const keptPoints: EngineFeature[] = [];
  for (const feat of layers.egenskapspunkt) {
    if (!feat.geometry) continue;
    if (feat.geometry.type === 'Point') {
      const [px, py] = feat.geometry.coordinates;
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      if (pointInOrOnMultiPolygon(px, py, planUnion, 1e-4)) {
        keptPoints.push({ ...cloneFeature(feat), fid: keptPoints.length + 1 });
      } else {
        const near = nearestPointOnMultiPolygonBoundary(px, py, planUnion);
        snappedNodes += 1;
        keptPoints.push({
          ...cloneFeature(feat),
          fid: keptPoints.length + 1,
          geometry: { type: 'Point', coordinates: [near.x, near.y] },
        });
      }
    } else if (feat.geometry.type === 'MultiPoint') {
      const pts: Coord2D[] = [];
      for (const c of feat.geometry.coordinates) {
        if (!Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
        if (pointInOrOnMultiPolygon(c[0], c[1], planUnion, 1e-4)) {
          pts.push([c[0], c[1]]);
        } else {
          const near = nearestPointOnMultiPolygonBoundary(c[0], c[1], planUnion);
          snappedNodes += 1;
          pts.push([near.x, near.y]);
        }
      }
      if (pts.length > 0) {
        keptPoints.push({
          ...cloneFeature(feat),
          fid: keptPoints.length + 1,
          geometry: { type: 'MultiPoint', coordinates: pts },
        });
      }
    }
  }
  layers.egenskapspunkt = keptPoints;

  // 7. Keep spatial administrativ_bestammelse inside planUnion (null geometry preserved)
  const keptAdmin: EngineFeature[] = [];
  for (const feat of layers.administrativ_bestammelse) {
    if (!feat.geometry) {
      keptAdmin.push({ ...cloneFeature(feat), fid: keptAdmin.length + 1 });
      continue;
    }
    if (feat.geometry.type === 'LineString' || feat.geometry.type === 'MultiLineString') {
      const lines = extractLines2D(feat.geometry);
      const res = clipLineSegmentsToMultiPolygon(lines, planUnion);
      if (res.modified) clippedOverlaps += 1;
      if (res.clipped.length > 0) {
        keptAdmin.push({
          ...cloneFeature(feat),
          fid: keptAdmin.length + 1,
          geometry: {
            type: 'MultiLineString',
            coordinates: res.clipped as MultiLineString2D,
          },
        });
      }
    } else {
      const mp = sanitizePcMultiPolygon(toPcMultiPolygon(feat.geometry));
      if (mp.length === 0) continue;
      const outside = safePcDifference(mp, planUnion);
      if (pcMultiPolygonArea(outside) > 1e-6) clippedOverlaps += 1;
      const inside = sanitizePcMultiPolygon(safePcIntersection(mp, planUnion));
      const kept = inside.filter((p) => {
        if (pcPolygonArea(p) < minSliverAreaM2) {
          removedSlivers += 1;
          return false;
        }
        return true;
      });
      if (kept.length > 0) {
        keptAdmin.push({
          ...cloneFeature(feat),
          fid: keptAdmin.length + 1,
          geometry: pcToEngineMultiPolygon(kept),
        });
      }
    }
  }
  layers.administrativ_bestammelse = keptAdmin;

  // 8. Sync planbestammelser 1-to-1
  applySyncedPlanbestammelser(layers, catalog);

  const remainingGaps = pcMultiPolygonArea(
    safePcDifference(
      planUnion,
      pcUnionList(acceptedAnv.map((a) => a.mp)),
    ),
  );

  const summaryLines: string[] = [
    `Snappade noder/punkter (≤ ${snapGapTolM.toFixed(2)} m): ${snappedNodes}`,
    `Klippta överlapp/ytterkanter: ${clippedOverlaps}`,
    `Fyllda luckor i användningsområden: ${filledGaps}`,
    `Borttagna smala rester (< ${minSliverAreaM2} m²): ${removedSlivers}`,
  ];
  if (remainingGaps > 1e-4) {
    summaryLines.push(
      `Kvarvarande ofyllda luckor inom planområdet: ${remainingGaps.toFixed(2)} m²`,
    );
  }

  return {
    project: {
      crs: project.crs,
      metadata: project.metadata,
      layers,
    },
    snappedNodes,
    clippedOverlaps,
    filledGaps,
    removedSlivers,
    summaryLines,
  };
}
