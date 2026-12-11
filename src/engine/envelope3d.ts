/**
 * 3D Maximum Building Envelope ("Maximal byggrätt") derivation in pure TypeScript.
 *
 * Barrel module preserving all public exports across `envelope/*` submodules.
 */

export {
  BUILDABLE_KVARTERSMARK_CODES,
  DEFAULT_FALLBACK_HEIGHT_M,
  DEFAULT_FLOOR_HEIGHT_M,
  DEFAULT_KORSMARK_HEIGHT_M,
  DEFAULT_UNDER_MARK_DEPTH_M,
  type Build3dEnvelopeOptions,
  type Envelope3DFeature,
  type Envelope3DProperties,
  type Envelope3DResult,
  type EnvelopeInputLayers,
  type FProvisionStyle,
  type MrrFrame,
  type PartType3D,
  type RoofType,
} from './envelope/types';

export {
  bufferPolygon2D,
  differencePolygons,
  extractPolygons2D,
  intersectPolygons,
  multiPolygonArea2D,
  pointInPolygon2D,
  pointToPolygonDistance2D,
  polygonArea2D,
  polygonCentroid2D,
  representativePoint2D,
  unionPolygons,
} from './envelope/geom2d';

export {
  parseEProvisionLimit,
  parseFProvisions,
  parseHProvisionHeight,
} from './envelope/provisions';

export { principalMrrFrame } from './envelope/mrr';

export { build3dEnvelope } from './envelope/buildEnvelope';
