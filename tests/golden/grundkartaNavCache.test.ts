import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EngineFeature } from '../../src/engine';
import { GrundkartaBitmapCache } from '../../src/render/grundkartaCache';
import type { MapPainter, PainterFontOptions, PainterTextOptions } from '../../src/render/mapPainter';
import {
  chooseMapFitScale,
  computeRobustGrundkartaBounds,
  getFilteredGkSublayerFeatures,
  renderGrundkarta,
  type GrundkartaLayerRenderItem,
  type MapViewport,
} from '../../src/render/mapView';
import { classifyWheelNav, getWheelDevice, resetWheelDevice } from '../../src/ui/tools/wheelNav';

class RecordingPainter implements MapPainter {
  public readonly fontCalls: Array<{ fontSizePt: number; opts?: PainterFontOptions }> = [];
  public readonly textCalls: Array<{
    text: string;
    x: number;
    y: number;
    opts?: PainterTextOptions;
    fontPt: number;
  }> = [];
  private currentFontPt = 10;

  save(): void {}
  restore(): void {}
  translate(): void {}
  scale(): void {}
  rotate(): void {}
  beginPath(): void {}
  moveTo(): void {}
  lineTo(): void {}
  closePath(): void {}
  rect(): void {}
  arc(): void {}
  clip(): void {}
  fill(): void {}
  stroke(): void {}
  setFill(): void {}
  setStroke(): void {}
  setDash(): void {}
  setLineCap(): void {}
  setLineJoin(): void {}
  setBlendMultiply(): void {}
  setFont(fontSizePt: number, opts?: PainterFontOptions): void {
    this.currentFontPt = fontSizePt;
    this.fontCalls.push({ fontSizePt, opts });
  }
  drawText(text: string, xMm: number, yMm: number, opts?: PainterTextOptions): void {
    this.textCalls.push({ text, x: xMm, y: yMm, opts, fontPt: this.currentFontPt });
  }
}

function makePointFeature(
  x: number,
  y: number,
  props: Record<string, string | number | null> = {},
): EngineFeature {
  return {
    fid: null,
    geometry: { type: 'Point', coordinates: [x, y] },
    properties: props,
  };
}

function makeLineFeature(
  coords: Array<[number, number]>,
  props: Record<string, string | number | null> = {},
): EngineFeature {
  return {
    fid: null,
    geometry: { type: 'LineString', coordinates: coords },
    properties: props,
  };
}

describe('Block 1 & Block 7: Grundkarta bounds, CAD text scaling, sublayers, bitmap cache, wheelNav', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('computeRobustGrundkartaBounds uses full bbox under 20 features and filters distant outliers at >= 20', () => {
    const small: GrundkartaLayerRenderItem[] = [
      {
        tableName: 'gk_ovrigt',
        visible: true,
        opacity: 1,
        features: [
          makePointFeature(142000, 6582000),
          makePointFeature(142500, 6582500),
          makePointFeature(0, 0),
        ],
      },
    ];
    const resSmall = computeRobustGrundkartaBounds(small);
    expect(resSmall).toEqual({
      bounds: [0, 0, 142500, 6582500],
      outlierCount: 0,
    });

    const normal20: EngineFeature[] = Array.from({ length: 20 }, (_, i) =>
      makePointFeature(142000 + i * 25, 6582000 + i * 20),
    );
    const resClean = computeRobustGrundkartaBounds([
      { tableName: 'gk_ovrigt', visible: true, opacity: 1, features: normal20 },
    ]);
    expect(resClean).toEqual({
      bounds: [142000, 6582000, 142475, 6582380],
      outlierCount: 0,
    });

    const withOutliers: EngineFeature[] = [
      ...normal20,
      makePointFeature(0, 0),
      makePointFeature(500000, 9000000),
    ];
    const resFiltered = computeRobustGrundkartaBounds([
      { tableName: 'gk_ovrigt', visible: true, opacity: 1, features: withOutliers },
    ]);
    expect(resFiltered).toEqual({
      bounds: [142000, 6582000, 142475, 6582380],
      outlierCount: 2,
    });
  });

  it('renderGrundkarta scales CAD TEXT by text_height_m, hides < 1 mm, colors contour text green, and skips auto contourLabels when CAD text exists', () => {
    const vp500: MapViewport = {
      boxMm: [0, 0, 200, 200],
      centerE: 100,
      centerN: 100,
      scale: 500,
    };

    const painter500 = new RecordingPainter();
    renderGrundkarta(
      painter500,
      [
        {
          tableName: 'gk_hojdkurvor',
          visible: true,
          opacity: 1,
          features: [
            makeLineFeature(
              [
                [50, 100],
                [150, 100],
              ],
              { hojd: '12.5' },
            ),
            makePointFeature(100, 105, { text: '12.5', text_height_m: 2.5 }),
          ],
        },
        {
          tableName: 'gk_ovrigt',
          visible: true,
          opacity: 1,
          features: [
            makePointFeature(100, 95, { text: 'Gata' }), // fallback 1.5 m -> 3 mm at 1:500
            makePointFeature(100, 90, { text: 'Tiny', text_height_m: 0.4 }), // 0.8 mm -> hidden
            makePointFeature(100, 85, { text: 'Huge', text_height_m: 50 }), // capped at 72 pt
          ],
        },
      ],
      [0, 0, 200, 200],
      vp500,
      true,
    );

    const texts = painter500.textCalls.map((c) => c.text);
    expect(texts).toContain('12.5');
    expect(texts).toContain('Gata');
    expect(texts).toContain('Huge');
    expect(texts).not.toContain('Tiny');
    // Only 1 occurrence of '12.5' (auto contourLabel skipped because CAD text exists)
    expect(texts.filter((t) => t === '12.5')).toHaveLength(1);

    const contourCall = painter500.textCalls.find((c) => c.text === '12.5')!;
    expect(contourCall.opts?.colorHex).toBe('#8C7F72');
    expect(contourCall.fontPt).toBeCloseTo(5.0 / (25.4 / 72), 4);

    const fallbackCall = painter500.textCalls.find((c) => c.text === 'Gata')!;
    expect(fallbackCall.opts?.colorHex).toBe('#8C8C8C');
    expect(fallbackCall.fontPt).toBeCloseTo(3.0 / (25.4 / 72), 4);

    const hugeCall = painter500.textCalls.find((c) => c.text === 'Huge')!;
    expect(hugeCall.fontPt).toBe(72);

    // Without CAD text on gk_hojdkurvor, auto contourLabels still render
    const painterAuto = new RecordingPainter();
    renderGrundkarta(
      painterAuto,
      [
        {
          tableName: 'gk_hojdkurvor',
          visible: true,
          opacity: 1,
          features: [
            makeLineFeature(
              [
                [50, 100],
                [150, 100],
              ],
              { hojd: '14.0' },
            ),
          ],
        },
      ],
      [0, 0, 200, 200],
      vp500,
      true,
    );
    expect(painterAuto.textCalls.map((c) => c.text)).toEqual(['14.0']);
  });

  it('getFilteredGkSublayerFeatures filters by dxf_layer and preserves WeakMap array identity', () => {
    const all: EngineFeature[] = [
      makePointFeature(1, 2, { dxf_layer: 'Trad' }),
      makePointFeature(3, 4, { dxf_layer: 'Mur' }),
      makePointFeature(5, 6, { dxf_layer: 'Trad' }),
    ];
    const trad1 = getFilteredGkSublayerFeatures(all, 'Trad');
    const trad2 = getFilteredGkSublayerFeatures(all, 'Trad');
    const mur = getFilteredGkSublayerFeatures(all, 'Mur');
    expect(trad1).toHaveLength(2);
    expect(trad1).toBe(trad2);
    expect(mur).toHaveLength(1);
    expect(getFilteredGkSublayerFeatures(all, undefined)).toBe(all);
  });

  it('classifyWheelNav: pinch zooms, mouse wheels zoom (also small macOS/smooth deltas), trackpad drags pan', () => {
    resetWheelDevice();
    const pinch = classifyWheelNav({ ctrlKey: true, deltaMode: 0, deltaX: 0, deltaY: -50 });
    expect(pinch.kind).toBe('zoom');
    if (pinch.kind === 'zoom') {
      expect(pinch.isPinch).toBe(true);
      expect(pinch.scaleFactor).toBeCloseTo(Math.exp(-50 * 0.006), 6);
    }

    // Small vertical pixel deltas from a macOS mouse or a smooth-scrolling
    // Windows mouse must zoom, not pan
    const smallMouse = classifyWheelNav({ ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: 8 });
    expect(smallMouse.kind).toBe('zoom');
    if (smallMouse.kind === 'zoom') expect(smallMouse.scaleFactor).toBeGreaterThan(1);

    const mouseWheel = classifyWheelNav({ ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: 100 });
    expect(mouseWheel.kind).toBe('zoom');
    if (mouseWheel.kind === 'zoom') {
      expect(mouseWheel.isPinch).toBe(false);
      expect(mouseWheel.scaleFactor).toBeCloseTo(Math.exp(100 * 0.002), 6);
    }
    expect(getWheelDevice()).toBe('mouse');

    // A horizontal component reveals a trackpad: from then on it pans
    const trackpadPan = classifyWheelNav({ ctrlKey: false, deltaMode: 0, deltaX: 12, deltaY: -8 });
    expect(trackpadPan).toEqual({ kind: 'pan', deltaXPx: 12, deltaYPx: -8 });
    const fineVerticalPan = classifyWheelNav({ ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: 18 });
    expect(fineVerticalPan).toEqual({ kind: 'pan', deltaXPx: 0, deltaYPx: 18 });

    // A real mouse notch switches back to zoom
    expect(classifyWheelNav({ ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: 100 }).kind).toBe('zoom');
    expect(classifyWheelNav({ ctrlKey: false, deltaMode: 1, deltaX: 0, deltaY: 3 }).kind).toBe('zoom');
    resetWheelDevice();
  });

  it('chooseMapFitScale picks a free scale that fills the view for large grundkartas', () => {
    expect(chooseMapFitScale(140, 110, 500, 400)).toBe(500);
    // 1400 m wide in 200 mm at 92 % ⇒ 1:7609 ⇒ 1:8000
    expect(chooseMapFitScale(1400, 900, 200, 150)).toBe(8000);
    // Fårholmen-like extent in a 276 × 134 mm view ⇒ 1:6500
    expect(chooseMapFitScale(920, 780, 276, 134)).toBe(6500);
    expect(chooseMapFitScale(3000, 2000, 200, 150)).toBe(16500);
    expect(chooseMapFitScale(9000, 9000, 200, 150)).toBe(20000);
  });

  it('GrundkartaBitmapCache reuses overscan bitmap on pan and scales existing bitmap on zoom', () => {
    const makeCtx = () =>
      ({
        save: vi.fn(),
        restore: vi.fn(),
        setTransform: vi.fn(),
        clearRect: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        closePath: vi.fn(),
        rect: vi.fn(),
        arc: vi.fn(),
        clip: vi.fn(),
        fill: vi.fn(),
        stroke: vi.fn(),
        translate: vi.fn(),
        scale: vi.fn(),
        rotate: vi.fn(),
        setLineDash: vi.fn(),
        fillText: vi.fn(),
        strokeText: vi.fn(),
        measureText: vi.fn(() => ({ width: 10 })),
        drawImage: vi.fn(),
        imageSmoothingEnabled: false,
        font: '',
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        lineDashOffset: 0,
        lineCap: 'butt',
        lineJoin: 'miter',
        globalCompositeOperation: 'source-over',
        textBaseline: 'alphabetic',
        textAlign: 'left',
      }) as unknown as CanvasRenderingContext2D;

    const offCtx = makeCtx();
    const offCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => offCtx),
    };
    vi.stubGlobal('document', {
      createElement: vi.fn(() => offCanvas),
    });

    const screenCtx = makeCtx();
    const cache = new GrundkartaBitmapCache();
    const layers: GrundkartaLayerRenderItem[] = [
      {
        tableName: 'gk_fastighetsgranser',
        visible: true,
        opacity: 1,
        features: [makeLineFeature([[100, 100], [200, 200]])],
      },
    ];
    const pxPerMm = 96 / 25.4;
    const baseVp: MapViewport = {
      boxMm: [0, 0, 800 / pxPerMm, 600 / pxPerMm],
      centerE: 150,
      centerN: 150,
      scale: 500,
    };

    // 1. Initial draw populates 1.5x overscan (1200x900)
    cache.drawToContext(screenCtx, {
      layers,
      vp: baseVp,
      viewPxW: 800,
      viewPxH: 600,
      dpr: 1,
      pxPerMm,
    });
    expect(offCanvas.width).toBe(1200);
    expect(offCanvas.height).toBe(900);
    expect((offCtx.stroke as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(0);
    expect((screenCtx.drawImage as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);

    const clearAfterInit = (offCtx.clearRect as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(clearAfterInit).toBe(1);

    // 2. Small pan inside 25% overscan margin blits via drawImage without re-rendering offscreen
    cache.drawToContext(screenCtx, {
      layers,
      vp: { ...baseVp, centerE: 160, centerN: 155 },
      viewPxW: 800,
      viewPxH: 600,
      dpr: 1,
      pxPerMm,
    });
    expect((offCtx.clearRect as ReturnType<typeof vi.fn>).mock.calls.length).toBe(clearAfterInit);
    expect((screenCtx.drawImage as ReturnType<typeof vi.fn>).mock.calls.length).toBe(2);

    // 3. Zooming immediately scales cached bitmap with imageSmoothingEnabled = true
    cache.drawToContext(screenCtx, {
      layers,
      vp: { ...baseVp, scale: 1000 },
      viewPxW: 800,
      viewPxH: 600,
      dpr: 1,
      pxPerMm,
      isZooming: true,
    });
    expect(screenCtx.imageSmoothingEnabled).toBe(true);
    expect((offCtx.clearRect as ReturnType<typeof vi.fn>).mock.calls.length).toBe(clearAfterInit);
    expect((screenCtx.drawImage as ReturnType<typeof vi.fn>).mock.calls.length).toBe(3);

    // 4. Large pan outside overscan re-renders offscreen
    cache.drawToContext(screenCtx, {
      layers,
      vp: { ...baseVp, centerE: 2000, centerN: 2000 },
      viewPxW: 800,
      viewPxH: 600,
      dpr: 1,
      pxPerMm,
    });
    expect((offCtx.clearRect as ReturnType<typeof vi.fn>).mock.calls.length).toBe(2);

    // 5. Layer opacity change invalidates cache and re-renders offscreen
    cache.drawToContext(screenCtx, {
      layers: [{ ...layers[0], opacity: 0.5 }],
      vp: { ...baseVp, centerE: 2000, centerN: 2000 },
      viewPxW: 800,
      viewPxH: 600,
      dpr: 1,
      pxPerMm,
    });
    expect((offCtx.clearRect as ReturnType<typeof vi.fn>).mock.calls.length).toBe(3);
  });
});
