/**
 * Interactive Three.js 3D Volume Study scene & offscreen PNG snapshot renderer.
 *
 * Adapted from Floden (`github.com/joelberring/floden @ 4c4778ebe97e4e0052ade31077d1f537d281d73a`, GPL-3.0):
 * `webb/src/vy3d/{koord,tak,geometri,planyta,scen}.ts`.
 *
 * Barrel module preserving all public exports across `vol/*` submodules.
 */

export type {
  CameraPresetId,
  VolumeSceneController,
  VolumeSceneInput,
  VolumeSnapshotOptions,
  VolumeSnapshotResult,
} from './vol/types';
export { mountVolumeScene, renderVolumeSnapshot } from './vol/controller';
