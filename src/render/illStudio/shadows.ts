import {
  build3dEnvelope,
  unionPolygons,
  type EngineFeature,
  type EngineGeometry,
  type Envelope3DFeature,
  type PlanLayersMap,
} from '../../engine';
import type { MapPainter } from '../mapPainter';
import { computeGeometryWorldBBox, type MapViewport, type WorldBBox } from '../mapView';
import { tracePolygonRings, type PaperPoint } from '../symbols';
import { bboxesOverlap, toPaperPolygons } from './geometry';

export interface EnvelopeHeightEntry {
  readonly bbox: WorldBBox;
  readonly heightM: number;
  readonly partType: string;
}

const envelopeHeightCache = new WeakMap<
  readonly EngineFeature[],
  {
    readonly egenskapsRef: readonly EngineFeature[];
    readonly planRef: readonly EngineFeature[];
    readonly entries: readonly EnvelopeHeightEntry[];
  }
>();

export function getBuildingHeightEntries(planLayers: PlanLayersMap): readonly EnvelopeHeightEntry[] {
  if (planLayers.anvandningsomrade.length === 0) return [];
  const cached = envelopeHeightCache.get(planLayers.anvandningsomrade);
  if (
    cached &&
    cached.egenskapsRef === planLayers.egenskapsomrade &&
    cached.planRef === planLayers.planomrade
  ) {
    return cached.entries;
  }
  const env = build3dEnvelope({
    anvandningsomrade: planLayers.anvandningsomrade,
    egenskapsomrade: planLayers.egenskapsomrade,
    planomrade: planLayers.planomrade,
    egenskapspunkt: planLayers.egenskapspunkt,
  });
  const entries: EnvelopeHeightEntry[] = [];
  for (const feat of env.features as readonly Envelope3DFeature[]) {
    const pt = feat.properties.part_type;
    if (pt !== 'facade' && pt !== 'korsmark_accessory' && pt !== 'roof') continue;
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb) continue;
    const hRaw = Number(feat.properties.max_height_m ?? feat.properties.extrusion_m ?? 9.0);
    const heightM = Number.isFinite(hRaw) && hRaw > 0.5 ? hRaw : 9.0;
    entries.push({ bbox: wb, heightM, partType: pt });
  }
  envelopeHeightCache.set(planLayers.anvandningsomrade, {
    egenskapsRef: planLayers.egenskapsomrade,
    planRef: planLayers.planomrade,
    entries,
  });
  return entries;
}

export function resolveBuildingHeightM(
  wb: WorldBBox,
  typ: string,
  entries: readonly EnvelopeHeightEntry[],
): number {
  const fallback = typ === 'komplementbyggnad' ? 3.5 : 9.0;
  if (entries.length === 0) return fallback;
  const cx = 0.5 * (wb[0] + wb[2]);
  const cy = 0.5 * (wb[1] + wb[3]);
  let bestHeight = 0;
  let found = false;
  for (const entry of entries) {
    const eb = entry.bbox;
    if (cx >= eb[0] - 0.5 && cx <= eb[2] + 0.5 && cy >= eb[1] - 0.5 && cy <= eb[3] + 0.5) {
      if (typ === 'komplementbyggnad' && entry.partType === 'korsmark_accessory') {
        return entry.heightM;
      }
      if (entry.heightM > bestHeight) {
        bestHeight = entry.heightM;
        found = true;
      }
    }
  }
  if (found) return bestHeight;
  for (const entry of entries) {
    if (bboxesOverlap(wb, entry.bbox)) {
      if (entry.heightM > bestHeight) {
        bestHeight = entry.heightM;
        found = true;
      }
    }
  }
  return found ? bestHeight : fallback;
}

export function drawSweptShadowForPolygon(
  painter: MapPainter,
  geom: EngineGeometry | null,
  dxM: number,
  dyM: number,
  vp: MapViewport,
  colorHex: string,
  opacity: number,
): void {
  if (!geom || Math.hypot(dxM, dyM) < 0.05) return;
  const polys = toPaperPolygons(geom, vp);
  if (polys.length === 0) return;

  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const sxMm = dxM * mmPerM;
  const syMm = -dyM * mmPerM;
  if (Math.hypot(sxMm, syMm) < 0.08) return;

  painter.save();
  painter.setFill(colorHex, Math.max(0, Math.min(1, opacity)));

  for (const poly of polys) {
    const outer = poly[0];
    if (!outer || outer.length < 3) continue;

    // Build unified swept shadow polygon using polygon-clipping in paper mm when manageable
    if (outer.length <= 48) {
      const baseRing = outer.map(([x, y]): [number, number] => [x, y]);
      const shiftedRing = outer.map(([x, y]): [number, number] => [x + sxMm, y + syMm]);
      const toMerge: Array<[[number, number][]]> = [[baseRing], [shiftedRing]];
      for (let i = 0; i < outer.length - 1; i++) {
        const ax = outer[i][0];
        const ay = outer[i][1];
        const bx = outer[i + 1][0];
        const by = outer[i + 1][1];
        if (Math.hypot(bx - ax, by - ay) < 0.05) continue;
        toMerge.push([
          [
            [ax, ay],
            [bx, by],
            [bx + sxMm, by + syMm],
            [ax + sxMm, ay + syMm],
            [ax, ay],
          ],
        ]);
      }
      const unified = unionPolygons(toMerge);
      if (unified.length > 0) {
        for (const uPoly of unified) {
          tracePolygonRings(
            painter,
            uPoly.map((r) => r.map(([x, y]): PaperPoint => [x, y])),
          );
          painter.fill('evenodd');
        }
        continue;
      }
    }

    // Fallback: shifted footprint
    painter.save();
    painter.translate(sxMm, syMm);
    tracePolygonRings(painter, poly);
    painter.fill('evenodd');
    painter.restore();
  }
  painter.restore();
}
