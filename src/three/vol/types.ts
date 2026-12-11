import type {
  EngineFeature,
  PlanLayersMap,
} from '../../engine';
import type { GrundkartaLayerRenderItem } from '../../render/mapView';

export type CameraPresetId = 'sw' | 'ne' | 'top';

export interface VolumeSceneInput {
  readonly planLayers: PlanLayersMap;
  readonly grundkartaLayers: readonly GrundkartaLayerRenderItem[];
  readonly byggrattFeatures?: readonly EngineFeature[];
  readonly profileId?: string;
  readonly styleId?: string;
}

export interface VolumeSnapshotOptions {
  readonly widthPx?: number;
  readonly heightPx?: number;
  readonly styleId?: string;
  readonly profileId?: string;
  readonly preset?: CameraPresetId;
  readonly headingDeg?: number;
  readonly pitchDeg?: number;
  readonly distanceM?: number;
  readonly lookAt?: readonly [number, number, number];
}

export interface VolumeSnapshotResult {
  readonly dataUrl: string;
  readonly pngBytes: Uint8Array;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly rendererKind: 'webgl' | 'canvas2d';
}

export interface VolumeSceneController {
  setStyle(styleId: string): void;
  setCameraPreset(preset: CameraPresetId): void;
  setCameraPose(headingDeg: number, pitchDeg: number, distanceM?: number): void;
  renderSnapshot(opts?: VolumeSnapshotOptions): VolumeSnapshotResult;
  resize(): void;
  dispose(): void;
}

export type Pt3 = readonly [number, number, number];
export type Poly3 = readonly (readonly Pt3[])[];

export interface SceneBounds {
  originE: number;
  originN: number;
  groundZ: number;
  spanM: number;
  maxHeightM: number;
}
