/**
 * Terrain elevation sampling, height-badge formatting, and grundkarta building extraction.
 */

import { parseHProvisionHeight, type Envelope3DFeature } from '../envelope3d';
import {
  extractExistingBuildings,
  inferGroundZ,
  type ExistingBuildingSpec,
  type ShadowOverrides,
} from '../shadows';
import { formatera } from '../tal';
import type { EngineFeature, FeatureProperties, PlanProject } from '../types';
import {
  asEngineFeature,
  extractPoints2D,
  parseElevationProp,
  roundTo,
} from './geom';
import type { SectionGroundSample, SectionGrundkartaInput } from './types';

export function sampleTerrainAlongLine(
  project: PlanProject,
  grundkarta: SectionGrundkartaInput | undefined,
  envFeats: readonly Envelope3DFeature[],
  ax: number,
  ay: number,
  dx: number,
  dy: number,
  lengthM: number,
  stepM: number,
  fallbackGroundZ: number,
): SectionGroundSample[] {
  const heightSamples: Array<{ s: number; z: number; weight: number }> = [];
  const lineElevSources: EngineFeature[] = [];
  const pointElevSources: EngineFeature[] = [];

  for (const ep of project.layers.egenskapspunkt) {
    const sym = String(ep.properties.symbol_typ ?? '').toLowerCase();
    if (
      sym === 'hojd_rh2000' ||
      sym === 'hojdpunkt' ||
      sym === 'plus_hojd' ||
      parseElevationProp(ep.properties) !== null
    ) {
      pointElevSources.push(ep);
    }
  }

  for (const gf of grundkarta?.groundFeatures ?? []) {
    if (gf.geometry?.type === 'Point' || gf.geometry?.type === 'MultiPoint') {
      pointElevSources.push(gf);
    } else {
      lineElevSources.push(gf);
    }
  }

  for (const layer of grundkarta?.layers ?? []) {
    const kind = `${layer.kind ?? ''} ${layer.role ?? ''} ${layer.tableName ?? ''}`.toLowerCase();
    const isHeightLayer =
      kind.includes('hojd') ||
      kind.includes('contour') ||
      kind.includes('kurv') ||
      kind.includes('elev') ||
      kind.includes('terrain') ||
      kind.includes('mark');
    if (!isHeightLayer) continue;

    if (Array.isArray(layer.features)) {
      for (const raw of layer.features) {
        const f = asEngineFeature(raw, layer.heightM);
        if (!f || !f.geometry) continue;
        if (f.geometry.type === 'Point' || f.geometry.type === 'MultiPoint') {
          pointElevSources.push(f);
        } else {
          lineElevSources.push(f);
        }
      }
    } else if (layer.geometry) {
      const f = asEngineFeature(
        { geometry: layer.geometry, properties: layer.properties ?? {} },
        layer.heightM,
      );
      if (f && f.geometry) {
        if (f.geometry.type === 'Point' || f.geometry.type === 'MultiPoint') {
          pointElevSources.push(f);
        } else {
          lineElevSources.push(f);
        }
      }
    }
  }

  // Intersect contour lines with the section line
  const nx = -dy;
  const ny = dx;
  for (const lf of lineElevSources) {
    const propZ = parseElevationProp(lf.properties);
    if (!lf.geometry) continue;
    const lines =
      lf.geometry.type === 'LineString'
        ? [lf.geometry.coordinates]
        : lf.geometry.type === 'MultiLineString'
          ? lf.geometry.coordinates
          : [];
    for (const line of lines) {
      for (let i = 0; i < line.length - 1; i++) {
        const p0 = line[i];
        const p1 = line[i + 1];
        const v0 = (p0[0] - ax) * nx + (p0[1] - ay) * ny;
        const v1 = (p1[0] - ax) * nx + (p1[1] - ay) * ny;
        if ((v0 <= 0 && v1 > 0) || (v1 <= 0 && v0 > 0) || Math.abs(v0) < 1e-6) {
          const denom = v1 - v0;
          const t = Math.abs(denom) > 1e-9 ? (0 - v0) / denom : 0;
          if (t >= -1e-6 && t <= 1 + 1e-6) {
            const u0 = (p0[0] - ax) * dx + (p0[1] - ay) * dy;
            const u1 = (p1[0] - ax) * dx + (p1[1] - ay) * dy;
            const s = u0 + t * (u1 - u0);
            if (s >= -5 && s <= lengthM + 5) {
              const p0z = p0[2];
              const p1z = p1[2];
              const z0 = typeof p0z === 'number' && Number.isFinite(p0z) ? p0z : propZ;
              const z1 = typeof p1z === 'number' && Number.isFinite(p1z) ? p1z : propZ;
              if (z0 !== null && z1 !== null) {
                heightSamples.push({ s, z: z0 + t * (z1 - z0), weight: 4.0 });
              }
            }
          }
        }
      }
    }
  }

  // Nearby point elevations (within 25 m corridor)
  for (const pf of pointElevSources) {
    const propZ = parseElevationProp(pf.properties);
    for (const [px, py, pz] of extractPoints2D(pf.geometry)) {
      const z = pz ?? propZ;
      if (z === null || !Number.isFinite(z)) continue;
      const u = (px - ax) * dx + (py - ay) * dy;
      const perp = Math.abs((px - ax) * nx + (py - ay) * ny);
      if (u >= -15 && u <= lengthM + 15 && perp <= 25) {
        heightSamples.push({ s: u, z, weight: 1.0 / (1.0 + perp * 0.25) });
      }
    }
  }

  // If no terrain elevation samples from contours/points, use envelope ground_z_rh2000
  const envBaseZ = inferGroundZ(envFeats, fallbackGroundZ);
  const evalZAt = (s: number): number => {
    if (heightSamples.length === 0) return envBaseZ;
    let num = 0;
    let den = 0;
    for (const hs of heightSamples) {
      const dist = Math.abs(s - hs.s);
      if (dist < 0.05) return hs.z;
      const w = hs.weight / (dist * dist + 0.5);
      num += w * hs.z;
      den += w;
    }
    return den > 0 ? num / den : envBaseZ;
  };

  const samples: SectionGroundSample[] = [];
  const nSteps = Math.max(2, Math.ceil(lengthM / Math.max(0.5, stepM)));
  for (let i = 0; i <= nSteps; i++) {
    const s = i === nSteps ? lengthM : (lengthM * i) / nSteps;
    samples.push({
      s: roundTo(s, 3),
      e: roundTo(ax + s * dx, 3),
      n: roundTo(ay + s * dy, 3),
      z: roundTo(evalZAt(s), 3),
    });
  }
  return samples;
}

export function interpolateGroundZ(samples: readonly SectionGroundSample[], s: number): number {
  if (samples.length === 0) return 0;
  if (s <= samples[0].s) return samples[0].z;
  if (s >= samples[samples.length - 1].s) return samples[samples.length - 1].z;
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    if (s >= a.s && s <= b.s) {
      const span = b.s - a.s;
      if (span <= 1e-9) return a.z;
      const t = (s - a.s) / span;
      return a.z + t * (b.z - a.z);
    }
  }
  return samples[0].z;
}

export function formatHBadge(
  hProps: readonly FeatureProperties[],
  maxHeightM: number,
  heightBasis: string,
  floorsEst: number | null,
): string {
  for (const hp of hProps) {
    const bet = String(hp.beteckning ?? '').trim();
    const [val, basis] = parseHProvisionHeight(String(hp.formulering ?? ''));
    if (val !== null) {
      const numStr = formatera(val, Number.isInteger(val) ? 0 : 1);
      if (basis === 'vaningar') {
        return `${bet || 'v'} ${numStr} vån`;
      }
      return `${bet || 'h'} ${numStr} m`;
    }
  }
  if (heightBasis === 'vaningar' && floorsEst !== null) {
    return `${floorsEst} vån (${formatera(maxHeightM, 1)} m)`;
  }
  return `h ${formatera(maxHeightM, 1)} m`;
}

export function collectGrundkartaBuildings(
  grundkarta: SectionGrundkartaInput | undefined,
  overrides: ShadowOverrides,
): ExistingBuildingSpec[] {
  if (!grundkarta) return [];
  const rawFeatures: EngineFeature[] = [...(grundkarta.existingBuildings ?? [])];

  for (const layer of grundkarta.layers ?? []) {
    const kind = `${layer.kind ?? ''} ${layer.role ?? ''} ${layer.tableName ?? ''}`.toLowerCase();
    const looksLikeBuilding =
      kind.includes('byggnad') ||
      kind.includes('building') ||
      kind.includes('existing') ||
      (layer.heightM !== undefined && !kind.includes('hojd') && !kind.includes('kurv'));
    if (!looksLikeBuilding) continue;

    if (Array.isArray(layer.features)) {
      for (const item of layer.features) {
        const f = asEngineFeature(item, layer.heightM);
        if (f) rawFeatures.push(f);
      }
    } else if (layer.geometry) {
      const f = asEngineFeature(
        { geometry: layer.geometry, properties: layer.properties ?? {} },
        layer.heightM,
      );
      if (f) rawFeatures.push(f);
    }
  }

  return extractExistingBuildings(rawFeatures, overrides);
}
