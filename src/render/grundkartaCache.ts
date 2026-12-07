import type { EngineFeature } from '../engine';
import { CanvasBackend } from './canvasBackend';
import {
  renderGrundkarta,
  visibleWorldExtent,
  type GrundkartaLayerRenderItem,
  type MapViewport,
} from './mapView';

const MAX_OFFSCREEN_PX = 3072;
const OVERSCAN_FACTOR = 1.5;

export interface GrundkartaCacheDrawOptions {
  readonly layers: readonly GrundkartaLayerRenderItem[];
  readonly vp: MapViewport;
  readonly viewPxW: number;
  readonly viewPxH: number;
  readonly dpr: number;
  readonly pxPerMm: number;
  readonly showLabels?: boolean;
  readonly isZooming?: boolean;
}

/**
 * Caches rendered grundkarta vector layers onto an overscanned offscreen canvas
 * so panning blits via drawImage and zooming scales the bitmap immediately.
 */
export class GrundkartaBitmapCache {
  private offscreen: HTMLCanvasElement | null = null;
  private readonly featureArrayIds = new WeakMap<readonly EngineFeature[], number>();
  private nextFeatureArrayId = 1;

  private cachedLayerSig = '';
  private cachedScale = 0;
  private cachedDpr = 0;
  private cachedPxPerMm = 0;
  private cachedCenterE = 0;
  private cachedCenterN = 0;
  private cachedOffPxW = 0;
  private cachedOffPxH = 0;
  private hasBitmap = false;

  private getFeatureArrayId(features: readonly EngineFeature[]): number {
    let id = this.featureArrayIds.get(features);
    if (id === undefined) {
      id = this.nextFeatureArrayId;
      this.nextFeatureArrayId += 1;
      this.featureArrayIds.set(features, id);
    }
    return id;
  }

  public computeLayerSignature(
    layers: readonly GrundkartaLayerRenderItem[],
    showLabels: boolean,
  ): string {
    const parts: string[] = [showLabels ? 'L1' : 'L0'];
    for (let i = 0; i < layers.length; i += 1) {
      const l = layers[i];
      parts.push(
        `${l.tableName}|${l.sourceDxfLayer ?? ''}|${l.visible ? 1 : 0}|${l.opacity}|${l.features.length}|${this.getFeatureArrayId(l.features)}`,
      );
    }
    return parts.join(';');
  }

  public invalidate(): void {
    this.hasBitmap = false;
    this.cachedLayerSig = '';
    this.cachedScale = 0;
  }

  public dispose(): void {
    this.invalidate();
    if (this.offscreen) {
      this.offscreen.width = 0;
      this.offscreen.height = 0;
      this.offscreen = null;
    }
  }

  public drawToContext(
    ctx: CanvasRenderingContext2D,
    opts: GrundkartaCacheDrawOptions,
  ): void {
    const { layers, vp, viewPxW, viewPxH, dpr, pxPerMm } = opts;
    const showLabels = opts.showLabels !== false;
    const hasDrawable = layers.some(
      (l) => l.visible && l.opacity > 0 && l.features.length > 0,
    );
    if (!hasDrawable || viewPxW <= 0 || viewPxH <= 0 || pxPerMm <= 0) {
      return;
    }

    const layerSig = this.computeLayerSignature(layers, showLabels);
    const newPxPerM = (1000.0 / Math.max(1, vp.scale)) * pxPerMm;

    // During interactive zoom, immediately scale and translate the existing bitmap.
    if (
      opts.isZooming &&
      this.hasBitmap &&
      this.offscreen &&
      this.cachedLayerSig === layerSig &&
      this.cachedScale > 0 &&
      this.cachedPxPerMm > 0
    ) {
      const cachedPxPerM = (1000.0 / Math.max(1, this.cachedScale)) * this.cachedPxPerMm;
      const zoomRatio = newPxPerM / cachedPxPerM;
      const destW = this.cachedOffPxW * zoomRatio;
      const destH = this.cachedOffPxH * zoomRatio;
      const screenCenterOfOffX = viewPxW * 0.5 + (this.cachedCenterE - vp.centerE) * newPxPerM;
      const screenCenterOfOffY = viewPxH * 0.5 - (this.cachedCenterN - vp.centerN) * newPxPerM;
      const destX = screenCenterOfOffX - destW * 0.5;
      const destY = screenCenterOfOffY - destH * 0.5;

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.offscreen, destX, destY, destW, destH);
      ctx.restore();
      return;
    }

    // Reuse overscanned bitmap on pan while the viewport stays inside its margin.
    if (
      this.hasBitmap &&
      this.offscreen &&
      this.cachedLayerSig === layerSig &&
      this.cachedScale === vp.scale &&
      this.cachedDpr === dpr &&
      this.cachedPxPerMm === pxPerMm
    ) {
      const destX =
        (viewPxW - this.cachedOffPxW) * 0.5 + (this.cachedCenterE - vp.centerE) * newPxPerM;
      const destY =
        (viewPxH - this.cachedOffPxH) * 0.5 - (this.cachedCenterN - vp.centerN) * newPxPerM;

      if (
        destX <= 0 &&
        destX + this.cachedOffPxW >= viewPxW &&
        destY <= 0 &&
        destY + this.cachedOffPxH >= viewPxH
      ) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(this.offscreen, destX, destY);
        ctx.restore();
        return;
      }
    }

    const offPxW = Math.min(MAX_OFFSCREEN_PX, Math.max(1, Math.round(viewPxW * OVERSCAN_FACTOR)));
    const offPxH = Math.min(MAX_OFFSCREEN_PX, Math.max(1, Math.round(viewPxH * OVERSCAN_FACTOR)));

    // If a huge viewport exceeds the 3072x3072 offscreen cap, render directly.
    if (offPxW < viewPxW || offPxH < viewPxH) {
      ctx.save();
      const painter = new CanvasBackend(ctx, pxPerMm);
      renderGrundkarta(painter, layers, visibleWorldExtent(vp), vp, showLabels);
      ctx.restore();
      return;
    }

    if (!this.offscreen) {
      this.offscreen = document.createElement('canvas');
    }
    if (this.offscreen.width !== offPxW || this.offscreen.height !== offPxH) {
      this.offscreen.width = offPxW;
      this.offscreen.height = offPxH;
    }

    const offCtx = this.offscreen.getContext('2d');
    if (!offCtx) {
      ctx.save();
      const painter = new CanvasBackend(ctx, pxPerMm);
      renderGrundkarta(painter, layers, visibleWorldExtent(vp), vp, showLabels);
      ctx.restore();
      return;
    }

    offCtx.save();
    offCtx.setTransform(1, 0, 0, 1, 0, 0);
    offCtx.clearRect(0, 0, offPxW, offPxH);
    const offVp: MapViewport = {
      boxMm: [0, 0, offPxW / pxPerMm, offPxH / pxPerMm],
      centerE: vp.centerE,
      centerN: vp.centerN,
      scale: vp.scale,
      originE: vp.originE,
      originN: vp.originN,
      fs: vp.fs,
    };
    const offPainter = new CanvasBackend(offCtx, pxPerMm);
    renderGrundkarta(offPainter, layers, visibleWorldExtent(offVp), offVp, showLabels);
    offCtx.restore();

    this.cachedLayerSig = layerSig;
    this.cachedScale = vp.scale;
    this.cachedDpr = dpr;
    this.cachedPxPerMm = pxPerMm;
    this.cachedCenterE = vp.centerE;
    this.cachedCenterN = vp.centerN;
    this.cachedOffPxW = offPxW;
    this.cachedOffPxH = offPxH;
    this.hasBitmap = true;

    const destX = (viewPxW - offPxW) * 0.5;
    const destY = (viewPxH - offPxH) * 0.5;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.offscreen, destX, destY);
    ctx.restore();
  }
}
