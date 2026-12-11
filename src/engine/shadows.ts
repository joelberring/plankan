/**
 * Exact 2D vector ground shadows cast by 3D buildings onto horizontal ground plane z0.
 *
 * Pure TypeScript using `polygon-clipping` with `clipper2-js` fallback (no raster approximations, no DOM, no `any`).
 * Barrel module preserving all public exports across `shadow/*` submodules.
 */

export {
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
  type BBox2D,
  type ExistingBuildingHeightSource,
  type ExistingBuildingSpec,
  type PreparedShadowScene,
  type ShadowComputeInput,
  type ShadowComputeResult,
  type ShadowOverrides,
} from './shadow/types';

export {
  safeDifferencePolygons,
  safeUnionPolygons,
  sanitizeGeometryPolygons2D,
  sanitizePolygon2D,
  sanitizeRing2D,
} from './shadow/polygonOps';

export {
  extractExistingBuildings,
  extractGkBuildingFeatures,
  inferGroundZ,
} from './shadow/buildings';

export {
  computeVectorShadows,
  prepareShadowScene,
} from './shadow/projection';
