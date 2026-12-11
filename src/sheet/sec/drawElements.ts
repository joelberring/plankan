import {
  computePlanRawBounds,
  extractPolygons2D,
  resolveFillColor,
  type BoxRect,
  type PlanProject,
  type SectionBuildingCut,
  type SectionLegalEnvelopeSpan,
  type SectionMode,
  type SectionProfile,
} from '../../engine';
import type { MapPainter } from '../../render/mapPainter';

const SECTION_SCALES = [50, 100, 200, 250, 400, 500, 1000, 2000, 5000] as const;

export function chooseSectionHorizontalScale(
  lengthM: number,
  zSpanM: number,
  verticalScale: number,
  plotWMm: number,
  plotHMm: number,
): number {
  const safeL = Math.max(10, lengthM);
  const safeZ = Math.max(4, zSpanM);
  for (const s of SECTION_SCALES) {
    const wMm = (safeL * 1000) / s;
    const hMm = (safeZ * verticalScale * 1000) / s;
    if (wMm <= plotWMm * 0.9 && hMm <= plotHMm * 0.84) {
      return s;
    }
  }
  const exactH = (safeL * 1000) / Math.max(20, plotWMm * 0.88);
  const exactV = (safeZ * verticalScale * 1000) / Math.max(20, plotHMm * 0.82);
  return Math.max(50, Math.ceil(Math.max(exactH, exactV) / 50) * 50);
}

export function niceStep(span: number, targetTicks: number): number {
  if (span <= 0) return 5;
  const raw = span / Math.max(2, targetTicks);
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const frac = raw / exp;
  if (frac <= 1.2) return 1 * exp;
  if (frac <= 2.2) return 2 * exp;
  if (frac <= 5.5) return 5 * exp;
  return 10 * exp;
}

export function drawKeymapBox(
  painter: MapPainter,
  box: BoxRect,
  profile: SectionProfile,
  project: PlanProject | null | undefined,
  profileId: string,
): void {
  const [kx, ky, kw, kh] = box;
  painter.save();
  painter.setFill('#FFFFFF', 1.0);
  painter.setStroke('#1E2429', 0.25, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.rect(kx, ky, kw, kh);
  painter.fill('nonzero');
  painter.stroke();

  painter.setFill('#F7F5EF', 1.0);
  painter.beginPath();
  painter.rect(kx, ky, kw, 5.2);
  painter.fill('nonzero');

  painter.setFont(6.5, { bold: true, family: 'Arimo' });
  painter.drawText('NYCKELKARTA', kx + 2.5, ky + 2.6, {
    align: 'left',
    baseline: 'middle',
    colorHex: '#1E2429',
  });

  // Mini north arrow in keymap header
  painter.setStroke('#1E2429', 0.28, 1.0);
  painter.beginPath();
  painter.moveTo(kx + kw - 4.0, ky + 4.3);
  painter.lineTo(kx + kw - 4.0, ky + 1.0);
  painter.moveTo(kx + kw - 4.8, ky + 2.0);
  painter.lineTo(kx + kw - 4.0, ky + 1.0);
  painter.lineTo(kx + kw - 3.2, ky + 2.0);
  painter.stroke();
  painter.setFont(5.2, { bold: true, family: 'Arimo' });
  painter.drawText('N', kx + kw - 6.8, ky + 2.6, {
    align: 'right',
    baseline: 'middle',
    colorHex: '#1E2429',
  });

  const pad = 3.0;
  const mapX = kx + pad;
  const mapY = ky + 5.2 + pad;
  const mapW = Math.max(10, kw - 2 * pad);
  const mapH = Math.max(10, kh - 5.2 - 2 * pad);

  const bounds = project ? computePlanRawBounds(project.layers) : null;
  const minE = Math.min(bounds?.[0] ?? profile.startCoord[0], profile.startCoord[0], profile.endCoord[0]);
  const minN = Math.min(bounds?.[1] ?? profile.startCoord[1], profile.startCoord[1], profile.endCoord[1]);
  const maxE = Math.max(bounds?.[2] ?? profile.endCoord[0], profile.startCoord[0], profile.endCoord[0]);
  const maxN = Math.max(bounds?.[3] ?? profile.endCoord[1], profile.startCoord[1], profile.endCoord[1]);

  const spanE = Math.max(10, maxE - minE);
  const spanN = Math.max(10, maxN - minN);
  const scale = Math.min((mapW * 0.85) / spanE, (mapH * 0.85) / spanN);
  const cx = 0.5 * (minE + maxE);
  const cy = 0.5 * (minN + maxN);
  const toPaper = (e: number, n: number): readonly [number, number] => [
    mapX + mapW * 0.5 + (e - cx) * scale,
    mapY + mapH * 0.5 - (n - cy) * scale,
  ];

  painter.save();
  painter.beginPath();
  painter.rect(kx + 0.3, ky + 5.3, kw - 0.6, kh - 5.6);
  painter.clip('nonzero');

  if (project) {
    for (const af of project.layers.anvandningsomrade) {
      const prim = String(af.properties.primar_beteckning ?? af.properties.beteckning ?? '').trim();
      const farg = af.properties.farg_namn ? String(af.properties.farg_namn) : null;
      const spec = resolveFillColor(farg, prim, profileId);
      const polys = extractPolygons2D(af.geometry);
      if (polys.length === 0) continue;
      painter.setFill(spec.hexFill, 0.72);
      painter.setStroke('#5C656C', 0.14, 0.8);
      painter.beginPath();
      for (const poly of polys) {
        for (const ring of poly) {
          if (ring.length < 2) continue;
          const [p0x, p0y] = toPaper(ring[0][0], ring[0][1]);
          painter.moveTo(p0x, p0y);
          for (let i = 1; i < ring.length; i++) {
            const [px, py] = toPaper(ring[i][0], ring[i][1]);
            painter.lineTo(px, py);
          }
          painter.closePath();
        }
      }
      painter.fill('evenodd');
      painter.stroke();
    }

    for (const pf of project.layers.planomrade) {
      const polys = extractPolygons2D(pf.geometry);
      if (polys.length === 0) continue;
      painter.setStroke('#1E2429', 0.45, 1.0);
      painter.setDash([2.2, 0.8, 0.4, 0.8]);
      painter.beginPath();
      for (const poly of polys) {
        for (const ring of poly) {
          if (ring.length < 2) continue;
          const [p0x, p0y] = toPaper(ring[0][0], ring[0][1]);
          painter.moveTo(p0x, p0y);
          for (let i = 1; i < ring.length; i++) {
            const [px, py] = toPaper(ring[i][0], ring[i][1]);
            painter.lineTo(px, py);
          }
          painter.closePath();
        }
      }
      painter.stroke();
    }
  }

  // Red section line A–A' in keymap
  const pA = toPaper(profile.startCoord[0], profile.startCoord[1]);
  const pB = toPaper(profile.endCoord[0], profile.endCoord[1]);
  const dx = pB[0] - pA[0];
  const dy = pB[1] - pA[1];
  const len = Math.hypot(dx, dy);
  if (len > 0.5) {
    const ux = dx / len;
    const uy = dy / len;
    const vx = -uy;
    const vy = ux;
    painter.setStroke('#B91C1C', 0.48, 1.0);
    painter.setDash([3.2, 1.0, 0.6, 1.0]);
    painter.beginPath();
    painter.moveTo(pA[0], pA[1]);
    painter.lineTo(pB[0], pB[1]);
    painter.stroke();

    painter.setDash([]);
    painter.setStroke('#B91C1C', 0.45, 1.0);
    painter.beginPath();
    painter.moveTo(pA[0], pA[1]);
    painter.lineTo(pA[0] + vx * 2.5, pA[1] + vy * 2.5);
    painter.moveTo(pB[0], pB[1]);
    painter.lineTo(pB[0] + vx * 2.5, pB[1] + vy * 2.5);
    painter.stroke();

    painter.setFont(6.5, { bold: true, family: 'Arimo' });
    painter.drawText(profile.labelA, pA[0] + vx * 3.8, pA[1] + vy * 3.8, {
      align: 'center',
      baseline: 'middle',
      colorHex: '#B91C1C',
      haloColorHex: '#FFFFFF',
      haloWidthMm: 0.45,
    });
    painter.drawText(profile.labelB, pB[0] + vx * 3.8, pB[1] + vy * 3.8, {
      align: 'center',
      baseline: 'middle',
      colorHex: '#B91C1C',
      haloColorHex: '#FFFFFF',
      haloWidthMm: 0.45,
    });
  }

  painter.restore();
  painter.restore();
}

function drawTreeCut(
  painter: MapPainter,
  cut: SectionBuildingCut,
  sToX: (s: number) => number,
  zToY: (z: number) => number,
): void {
  const sMid = 0.5 * (cut.s0 + cut.s1);
  const cx = sToX(sMid);
  const yBase = zToY(cut.baseZ);
  const yTop = zToY(cut.topZ);
  const trunkTopY = zToY(cut.baseZ + cut.heightM * 0.42);
  const rx = Math.max(1.8, Math.abs(sToX(cut.s1) - sToX(cut.s0)) * 0.5);
  const ry = Math.max(2.2, Math.abs(trunkTopY - yTop) * 0.58);
  const crownCy = yTop + ry * 0.85;

  painter.save();
  // Trunk
  painter.setStroke('#5A4634', 0.45, 0.9);
  painter.setDash([]);
  painter.beginPath();
  painter.moveTo(cx, yBase);
  painter.lineTo(cx, crownCy);
  painter.stroke();

  // Crown silhouette (use average radius for clean circle/organic feel)
  const r = Math.min(rx * 1.1, ry * 1.1);
  painter.setFill(cut.fillHex, 0.65);
  painter.setStroke(cut.strokeHex, 0.25, 0.95);
  painter.beginPath();
  painter.arc(cx, crownCy, r, 0, Math.PI * 2);
  painter.fill('nonzero');
  painter.stroke();
  painter.restore();
}

function drawPedestrianCut(
  painter: MapPainter,
  cut: SectionBuildingCut,
  sToX: (s: number) => number,
  zToY: (z: number) => number,
): void {
  const sMid = 0.5 * (cut.s0 + cut.s1);
  const cx = sToX(sMid);
  const yBase = zToY(cut.baseZ);
  const yHead = zToY(cut.topZ);
  const h = Math.max(2.2, yBase - yHead);
  const headR = Math.max(0.32, h * 0.11);

  painter.save();
  painter.setFill('#2C343A', 0.88);
  painter.setStroke('#2C343A', 0.32, 0.88);
  painter.setDash([]);
  // Head
  painter.beginPath();
  painter.arc(cx, yHead + headR, headR, 0, Math.PI * 2);
  painter.fill('nonzero');
  // Torso & legs
  painter.beginPath();
  painter.moveTo(cx, yHead + headR * 2.2);
  painter.lineTo(cx, yHead + h * 0.62);
  painter.moveTo(cx - h * 0.14, yHead + h * 0.35);
  painter.lineTo(cx + h * 0.14, yHead + h * 0.35);
  painter.moveTo(cx, yHead + h * 0.62);
  painter.lineTo(cx - h * 0.11, yBase);
  painter.moveTo(cx, yHead + h * 0.62);
  painter.lineTo(cx + h * 0.11, yBase);
  painter.stroke();
  painter.restore();
}

export function drawLegalSpan(
  painter: MapPainter,
  span: SectionLegalEnvelopeSpan,
  sToX: (s: number) => number,
  zToY: (z: number) => number,
  showDimensions: boolean,
  mode: SectionMode,
): void {
  const x0 = sToX(span.s0);
  const x1 = sToX(span.s1);
  const w = x1 - x0;
  if (w < 0.3) return;
  const yGround = zToY(span.groundZ);

  painter.save();
  if (span.kind === 'allman_plats' || span.kind === 'vatten') {
    const ribbonH = 3.2;
    painter.setFill(span.fillHex, 0.85);
    painter.setStroke('#1E2429', 0.2, 0.9);
    painter.setDash([]);
    painter.beginPath();
    painter.rect(x0, yGround, w, ribbonH);
    painter.fill('nonzero');
    painter.stroke();
    if (w >= 6.0) {
      painter.setFont(5.8, { bold: true, family: 'Arimo' });
      painter.drawText(span.bfsBeteckning, (x0 + x1) * 0.5, yGround + ribbonH * 0.5, {
        align: 'center',
        baseline: 'middle',
        colorHex: '#1E2429',
      });
    }
    painter.restore();
    return;
  }

  if (span.kind === 'prickmark') {
    const ribbonH = 2.6;
    painter.setFill('#FFFFFF', 0.95);
    painter.setStroke('#1E2429', 0.2, 0.9);
    painter.setDash([1.2, 1.0]);
    painter.beginPath();
    painter.rect(x0, yGround - ribbonH, w, ribbonH);
    painter.fill('nonzero');
    painter.stroke();
    painter.setFill('#1E2429', 0.9);
    painter.beginPath();
    for (let px = x0 + 1.2; px < x1 - 0.6; px += 2.0) {
      painter.moveTo(px + 0.22, yGround - ribbonH * 0.5);
      painter.arc(px, yGround - ribbonH * 0.5, 0.22, 0, Math.PI * 2);
    }
    painter.fill('nonzero');
    if (w >= 14.0) {
      painter.setFont(5.2, { bold: false, family: 'Arimo' });
      painter.drawText('Prickmark (0 m)', (x0 + x1) * 0.5, yGround - ribbonH - 1.2, {
        align: 'center',
        baseline: 'bottom',
        colorHex: '#4A5056',
      });
    }
    painter.restore();
    return;
  }

  if (span.kind === 'under_mark') {
    const yBot = zToY(span.baseZ);
    painter.setFill('#7A8C99', 0.22);
    painter.setStroke('#4A555E', 0.3, 0.95);
    painter.setDash([2.0, 1.2]);
    painter.beginPath();
    painter.rect(x0, yGround, w, Math.max(1.5, yBot - yGround));
    painter.fill('nonzero');
    painter.stroke();
    if (w >= 10.0) {
      painter.setFont(5.4, { bold: false, family: 'Arimo' });
      painter.drawText(span.hText, (x0 + x1) * 0.5, (yGround + yBot) * 0.5, {
        align: 'center',
        baseline: 'middle',
        colorHex: '#2D3136',
      });
    }
    painter.restore();
    return;
  }

  if (span.kind === 'korsmark') {
    const yTop = zToY(span.topZ);
    painter.setFill('#D4CFC4', mode === 'combined' ? 0.22 : 0.45);
    painter.setStroke('#4A555E', 0.28, 0.95);
    painter.setDash([2.5, 1.2]);
    painter.beginPath();
    painter.rect(x0, yTop, w, Math.max(1.0, yGround - yTop));
    painter.fill('nonzero');
    painter.stroke();
    if (w >= 9.0) {
      painter.setFont(5.4, { bold: false, family: 'Arimo' });
      painter.drawText('+', (x0 + x1) * 0.5, (yTop + yGround) * 0.5, {
        align: 'center',
        baseline: 'middle',
        colorHex: '#2D3136',
      });
      if (showDimensions) {
        painter.drawText(span.hText, (x0 + x1) * 0.5, yTop - 1.2, {
          align: 'center',
          baseline: 'bottom',
          colorHex: '#2D3136',
        });
      }
    }
    painter.restore();
    return;
  }

  // Main legal byggratt envelope polygon
  const pts =
    span.roofProfile.length >= 2
      ? span.roofProfile
      : [
          { s: span.s0, z: span.topZ },
          { s: span.s1, z: span.topZ },
        ];
  painter.setFill(span.fillHex, mode === 'combined' ? 0.16 : 0.34);
  painter.setStroke('#B91C1C', mode === 'combined' ? 0.42 : 0.48, 0.95);
  painter.setDash(mode === 'combined' ? [3.2, 1.4] : []);
  painter.beginPath();
  painter.moveTo(x0, yGround);
  for (const pt of pts) {
    painter.lineTo(sToX(pt.s), zToY(pt.z));
  }
  painter.lineTo(x1, yGround);
  painter.closePath();
  painter.fill('nonzero');
  painter.stroke();

  // Boverket use-color ribbon under terrain
  const ribbonH = 3.2;
  painter.setFill(span.fillHex, 0.88);
  painter.setStroke('#1E2429', 0.2, 0.9);
  painter.setDash([]);
  painter.beginPath();
  painter.rect(x0, yGround, w, ribbonH);
  painter.fill('nonzero');
  painter.stroke();

  if (w >= 5.5) {
    painter.setFont(5.8, { bold: true, family: 'Arimo' });
    painter.drawText(span.bfsBeteckning, (x0 + x1) * 0.5, yGround + ribbonH * 0.5, {
      align: 'center',
      baseline: 'middle',
      colorHex: '#1E2429',
    });
  }

  // Legal height dimension lines
  if (showDimensions && w >= 6.0) {
    const yPeak = zToY(span.topZ);
    const dimX = Math.min(x1 - 1.5, x0 + w * 0.5);
    painter.setStroke('#B91C1C', 0.22, 0.9);
    painter.setDash([]);
    painter.beginPath();
    painter.moveTo(dimX, yGround);
    painter.lineTo(dimX, yPeak);
    painter.moveTo(dimX - 1.0, yGround);
    painter.lineTo(dimX + 1.0, yGround);
    painter.moveTo(dimX - 1.0, yPeak);
    painter.lineTo(dimX + 1.0, yPeak);
    painter.stroke();

    painter.setFont(5.8, { bold: true, family: 'Arimo' });
    painter.drawText(span.label, (x0 + x1) * 0.5, yPeak - 1.4, {
      align: 'center',
      baseline: 'bottom',
      colorHex: '#B91C1C',
      haloColorHex: '#FFFFFF',
      haloWidthMm: 0.45,
    });
  }
  painter.restore();
}

export function drawIllustrativeCut(
  painter: MapPainter,
  cut: SectionBuildingCut,
  sToX: (s: number) => number,
  zToY: (z: number) => number,
): void {
  if (cut.kind === 'tree') {
    drawTreeCut(painter, cut, sToX, zToY);
    return;
  }
  if (cut.kind === 'pedestrian') {
    drawPedestrianCut(painter, cut, sToX, zToY);
    return;
  }

  const x0 = sToX(cut.s0);
  const x1 = sToX(cut.s1);
  const w = x1 - x0;
  if (w < 0.25) return;

  painter.save();
  if (cut.kind === 'road' || cut.kind === 'sidewalk' || cut.kind === 'park' || cut.kind === 'water') {
    const yTop = zToY(cut.topZ);
    const h = Math.max(0.8, zToY(cut.baseZ) - yTop);
    painter.setFill(cut.fillHex, 0.92);
    painter.setStroke(cut.strokeHex, 0.18, 0.9);
    painter.setDash([]);
    painter.beginPath();
    painter.rect(x0, yTop, w, h);
    painter.fill('nonzero');
    painter.stroke();
    painter.restore();
    return;
  }

  // Building cut (existing or proposed)
  const yGround = zToY(cut.baseZ);
  const yEaves = zToY(cut.eavesZ);
  const pts =
    cut.roofProfile.length >= 2
      ? cut.roofProfile
      : [
          { s: cut.s0, z: cut.topZ },
          { s: cut.s1, z: cut.topZ },
        ];

  painter.setFill(cut.fillHex, cut.isExisting ? 0.85 : 0.92);
  painter.setStroke(cut.strokeHex, cut.isExisting ? 0.28 : 0.4, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.moveTo(x0, yGround);
  for (const pt of pts) {
    painter.lineTo(sToX(pt.s), zToY(pt.z));
  }
  painter.lineTo(x1, yGround);
  painter.closePath();
  painter.fill('nonzero');
  painter.stroke();

  // Subtle architectural floor slab lines for proposed buildings
  if (!cut.isExisting && cut.kind === 'illustrative_building' && w >= 4.0) {
    painter.setStroke('#8E8A80', 0.14, 0.65);
    painter.setDash([1.0, 0.8]);
    painter.beginPath();
    for (let zf = cut.baseZ + 3.2; zf < cut.eavesZ - 0.8; zf += 3.2) {
      const yf = zToY(zf);
      painter.moveTo(x0 + 0.4, yf);
      painter.lineTo(x1 - 0.4, yf);
    }
    painter.stroke();
  }

  // Subtle label for existing buildings or when purely illustrative
  if (w >= 8.0) {
    painter.setFont(5.2, { bold: false, italic: cut.isExisting, family: 'Arimo' });
    painter.drawText(cut.label, (x0 + x1) * 0.5, (yGround + yEaves) * 0.5, {
      align: 'center',
      baseline: 'middle',
      colorHex: cut.isExisting ? '#4A5056' : '#1E2429',
    });
  }

  painter.restore();
}
