import type { EngineFeature, VolumeStyle } from '../../engine';
import { dataUrlToUint8Array, extractPoly3, stripClosing } from './geometry';
import type { VolumeSnapshotResult } from './types';

/**
 * Software 2D oblique/axonometric projection fallback if WebGL is unavailable in headless mode.
 */
export function renderSoftwareCanvasFallback(
  features: readonly EngineFeature[],
  style: VolumeStyle,
  originE: number,
  originN: number,
  groundZ: number,
  headingDeg: number,
  pitchDeg: number,
  distanceM: number,
  widthPx: number,
  heightPx: number,
): VolumeSnapshotResult {
  const canvas = document.createElement('canvas');
  canvas.width = widthPx;
  canvas.height = heightPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      dataUrl: 'data:image/png;base64,',
      pngBytes: new Uint8Array(0),
      widthPx,
      heightPx,
      rendererKind: 'canvas2d',
    };
  }

  ctx.fillStyle = style.background;
  ctx.fillRect(0, 0, widthPx, heightPx);

  const hRad = (headingDeg * Math.PI) / 180.0;
  const pRad = (Math.max(5.0, Math.min(85.0, pitchDeg)) * Math.PI) / 180.0;
  const sinH = Math.sin(hRad);
  const cosH = Math.cos(hRad);
  const cosP = Math.cos(pRad);
  const sinP = Math.sin(pRad);
  const scalePx = Math.min(widthPx, heightPx) / Math.max(40.0, distanceM * 0.72);

  const project = (e: number, n: number, z: number): readonly [number, number, number] => {
    const x = e - originE;
    const y = z - groundZ - 4.0;
    const zc = -(n - originN);
    // Rotate around Y by -heading, then tilt by pitch
    const xr = x * cosH + zc * sinH;
    const zr = -x * sinH + zc * cosH;
    const yr = y * sinP - zr * cosP;
    const depth = y * cosP + zr * sinP;
    return [widthPx * 0.5 + xr * scalePx, heightPx * 0.54 - yr * scalePx, depth];
  };

  interface DrawQuad {
    pts: Array<readonly [number, number]>;
    holes?: Array<Array<readonly [number, number]>>;
    depth: number;
    fill: string;
    alpha: number;
    stroke: string;
  }
  const quads: DrawQuad[] = [];
  const edgeCol = style.edges[0] ? style.edges[1] : '#2E2B28';

  for (const f of features) {
    const col = String(f.properties.render_color_hex ?? style.facade);
    const pt = String(f.properties.part_type ?? 'facade');
    const rawAlpha = Number(f.properties.opacity ?? 1.0);
    const alpha = style.style_id === 'material' && pt === 'korsmark_accessory' ? 1.0 : rawAlpha;
    const baseZ = Number(f.properties.base_z_m ?? groundZ);
    const ext = Number(f.properties.extrusion_m ?? 0.0);
    for (const poly of extractPoly3(f.geometry)) {
      const rings = poly.map((r) => stripClosing(r)).filter((r) => r.length >= 3);
      const ring = rings[0];
      if (!ring) continue;
      if (ext > 0.0) {
        const topZ = baseZ + ext;
        const projTop = ring.map(([e, n]) => project(e, n, topZ));
        const projHoles = rings.slice(1).map((hr) =>
          hr.map(([e, n]): readonly [number, number] => {
            const p = project(e, n, topZ);
            return [p[0], p[1]];
          }),
        );
        quads.push({
          pts: projTop.map(([px, py]) => [px, py]),
          holes: projHoles.length > 0 ? projHoles : undefined,
          depth: projTop.reduce((s, p) => s + p[2], 0) / projTop.length,
          fill: col,
          alpha,
          stroke: edgeCol,
        });
        for (const wallRing of rings) {
          for (let i = 0; i < wallRing.length; i++) {
            const a = wallRing[i];
            const b = wallRing[(i + 1) % wallRing.length];
            const p0 = project(a[0], a[1], baseZ);
            const p1 = project(b[0], b[1], baseZ);
            const p2 = project(b[0], b[1], topZ);
            const p3 = project(a[0], a[1], topZ);
            quads.push({
              pts: [
                [p0[0], p0[1]],
                [p1[0], p1[1]],
                [p2[0], p2[1]],
                [p3[0], p3[1]],
              ],
              depth: 0.25 * (p0[2] + p1[2] + p2[2] + p3[2]),
              fill: col,
              alpha,
              stroke: edgeCol,
            });
          }
        }
      } else {
        const proj = ring.map(([e, n, z]) => project(e, n, z));
        const projHoles = rings.slice(1).map((hr) =>
          hr.map(([e, n, z]): readonly [number, number] => {
            const p = project(e, n, z);
            return [p[0], p[1]];
          }),
        );
        quads.push({
          pts: proj.map(([px, py]) => [px, py]),
          holes: projHoles.length > 0 ? projHoles : undefined,
          depth: proj.reduce((s, p) => s + p[2], 0) / proj.length,
          fill: col,
          alpha,
          stroke: edgeCol,
        });
      }
    }
  }

  quads.sort((a, b) => a.depth - b.depth);
  for (const q of quads) {
    ctx.save();
    ctx.globalAlpha = q.alpha;
    ctx.fillStyle = q.fill;
    ctx.strokeStyle = q.stroke;
    ctx.lineWidth = Math.max(0.8, style.edges[2]);
    ctx.beginPath();
    ctx.moveTo(q.pts[0][0], q.pts[0][1]);
    for (let i = 1; i < q.pts.length; i++) ctx.lineTo(q.pts[i][0], q.pts[i][1]);
    ctx.closePath();
    if (q.holes) {
      for (const hr of q.holes) {
        if (hr.length < 3) continue;
        ctx.moveTo(hr[0][0], hr[0][1]);
        for (let i = 1; i < hr.length; i++) ctx.lineTo(hr[i][0], hr[i][1]);
        ctx.closePath();
      }
    }
    ctx.fill(q.holes ? 'evenodd' : 'nonzero');
    if (style.edges[0]) ctx.stroke();
    ctx.restore();
  }

  const dataUrl = canvas.toDataURL('image/png');
  return {
    dataUrl,
    pngBytes: dataUrlToUint8Array(dataUrl),
    widthPx,
    heightPx,
    rendererKind: 'canvas2d',
  };
}
