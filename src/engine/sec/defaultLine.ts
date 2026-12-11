/**
 * Automatic section line selection across the plan area centroid.
 */

import type { Polygon as PcPolygon } from 'polygon-clipping';
import {
  BUILDABLE_KVARTERSMARK_CODES,
  build3dEnvelope,
  extractPolygons2D,
  polygonArea2D,
  polygonCentroid2D,
  principalMrrFrame,
} from '../envelope3d';
import { computePlanRawBounds } from '../layout';
import type { Coord2D, PlanProject } from '../types';
import { roundTo, sliceIntervalsForPolygon } from './geom';
import type { SectionLineDef } from './types';

/**
 * Automatically selects a clean section line A–A' across the plan area centroid,
 * preferring cuts that intersect multiple use zones (e.g. buildable block + street/park).
 */
export function computeDefaultSectionLine(project: PlanProject): SectionLineDef {
  const planPolys = project.layers.planomrade.flatMap((f) => extractPolygons2D(f.geometry));
  const fallbackPolys =
    planPolys.length > 0
      ? planPolys
      : project.layers.anvandningsomrade.flatMap((f) => extractPolygons2D(f.geometry));
  const targetPolys =
    fallbackPolys.length > 0
      ? fallbackPolys
      : project.layers.egenskapsomrade.flatMap((f) => extractPolygons2D(f.geometry));

  if (targetPolys.length === 0) {
    const bounds = computePlanRawBounds(project.layers) ?? [142350, 6582350, 142450, 6582450];
    const cy = 0.5 * (bounds[1] + bounds[3]);
    return {
      id: 'sec_a',
      label: "A–A'",
      a: [roundTo(bounds[0] - 10, 2), roundTo(cy, 2)],
      b: [roundTo(bounds[2] + 10, 2), roundTo(cy, 2)],
      flip: false,
      mode: 'combined',
      verticalScale: 1,
      enabled: true,
    };
  }

  let totalArea = 0;
  let sumCx = 0;
  let sumCy = 0;
  let largestPoly = targetPolys[0];
  let largestArea = -1;
  for (const p of targetPolys) {
    const a = polygonArea2D(p);
    const [pcx, pcy] = polygonCentroid2D(p);
    totalArea += a;
    sumCx += pcx * a;
    sumCy += pcy * a;
    if (a > largestArea) {
      largestArea = a;
      largestPoly = p;
    }
  }
  const cx = totalArea > 1e-6 ? sumCx / totalArea : polygonCentroid2D(largestPoly)[0];
  const cy = totalArea > 1e-6 ? sumCy / totalArea : polygonCentroid2D(largestPoly)[1];

  const mrr = principalMrrFrame(largestPoly);
  const diagA: Coord2D = [
    (mrr.uDir[0] + mrr.vDir[0]) / Math.SQRT2,
    (mrr.uDir[1] + mrr.vDir[1]) / Math.SQRT2,
  ];
  const diagB: Coord2D = [
    (mrr.uDir[0] - mrr.vDir[0]) / Math.SQRT2,
    (mrr.uDir[1] - mrr.vDir[1]) / Math.SQRT2,
  ];

  const candidateDirs: Coord2D[] = [
    mrr.vDir,
    diagA,
    diagB,
    mrr.uDir,
    [1, 0],
    [0, 1],
  ];

  const anvPrepared = project.layers.anvandningsomrade.map((af) => {
    const prim = String(af.properties.primar_beteckning ?? af.properties.beteckning ?? '').trim();
    const form = String(af.properties.anvandningsform ?? '').trim();
    const baseCode = prim.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();
    const isBuildable =
      form === 'Kvartersmark' || BUILDABLE_KVARTERSMARK_CODES.has(baseCode);
    return {
      polys: extractPolygons2D(af.geometry),
      isBuildable,
      isPublic: form === 'Allmän plats' || !isBuildable,
    };
  });

  const envFacadePolys: PcPolygon[] = [];
  const envFeatsForLine =
    project.layers.byggratt_3d.length > 0
      ? project.layers.byggratt_3d
      : build3dEnvelope(project.layers).features;
  for (const ef of envFeatsForLine) {
    if (ef.properties.part_type === 'facade') {
      envFacadePolys.push(...extractPolygons2D(ef.geometry));
    }
  }

  const candidateCenters: Coord2D[] = [[cx, cy]];
  if (envFacadePolys.length > 0) {
    let bestEnvPoly = envFacadePolys[0];
    let bestEnvArea = -1;
    for (const ep of envFacadePolys) {
      const a = polygonArea2D(ep);
      if (a > bestEnvArea) {
        bestEnvArea = a;
        bestEnvPoly = ep;
      }
    }
    candidateCenters.push(polygonCentroid2D(bestEnvPoly));
  }

  let bestScore = -Infinity;
  let bestA: [number, number] = [cx - 50, cy];
  let bestB: [number, number] = [cx + 50, cy];

  for (const [candCx, candCy] of candidateCenters) {
    const isPlanCentroid = Math.hypot(candCx - cx, candCy - cy) < 1.0;
    for (const rawDir of candidateDirs) {
      const norm = Math.hypot(rawDir[0], rawDir[1]);
      if (norm < 1e-9) continue;
      let dx = rawDir[0] / norm;
      let dy = rawDir[1] / norm;
      if (dx < -0.05 || (Math.abs(dx) <= 0.05 && dy > 0)) {
        dx = -dx;
        dy = -dy;
      }

      let minT = Infinity;
      let maxT = -Infinity;
      for (const p of targetPolys) {
        for (const [t0, t1] of sliceIntervalsForPolygon(p, candCx, candCy, dx, dy, -1e5, 1e5)) {
          if (t0 < minT) minT = t0;
          if (t1 > maxT) maxT = t1;
        }
      }
      if (!Number.isFinite(minT) || !Number.isFinite(maxT) || maxT - minT < 2.0) continue;

      let zonesHit = 0;
      let buildableLen = 0;
      let publicHit = 0;
      for (const az of anvPrepared) {
        let hit = false;
        for (const p of az.polys) {
          for (const [s0, s1] of sliceIntervalsForPolygon(p, candCx, candCy, dx, dy, minT, maxT)) {
            hit = true;
            if (az.isBuildable) buildableLen += s1 - s0;
            if (az.isPublic) publicHit = 1;
          }
        }
        if (hit) zonesHit += 1;
      }

      let envHitLen = 0;
      for (const ep of envFacadePolys) {
        for (const [s0, s1] of sliceIntervalsForPolygon(ep, candCx, candCy, dx, dy, minT, maxT)) {
          envHitLen += s1 - s0;
        }
      }

      const span = maxT - minT;
      const score =
        (envHitLen > 2.0 ? 500 : 0) +
        Math.min(envHitLen, 80) * 3.0 +
        zonesHit * 100 +
        (buildableLen > 1 && publicHit ? 120 : 0) +
        (isPlanCentroid ? 40 : 0) +
        Math.min(buildableLen, span * 0.8) +
        Math.min(span, 400) * 0.15;

      if (score > bestScore) {
        bestScore = score;
        const margin = Math.max(10.0, Math.min(24.0, span * 0.15));
        bestA = [
          roundTo(candCx + (minT - margin) * dx, 2),
          roundTo(candCy + (minT - margin) * dy, 2),
        ];
        bestB = [
          roundTo(candCx + (maxT + margin) * dx, 2),
          roundTo(candCy + (maxT + margin) * dy, 2),
        ];
      }
    }
  }

  return {
    id: 'sec_a',
    label: "A–A'",
    a: bestA,
    b: bestB,
    flip: false,
    mode: 'combined',
    verticalScale: 1,
    enabled: true,
  };
}
