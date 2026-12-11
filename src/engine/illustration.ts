/**
 * Non-binding Illustrationsplan site synthesis and 5 architectural style variants.
 *
 * Pure TypeScript barrel module preserving all public exports across `ill/*` submodules.
 */

export {
  DEFAULT_ILLUSTRATION_STYLE,
  ILLUSTRATION_STYLES,
  NON_BINDING_BANNER,
  NON_BINDING_SUBTITLE,
  getIllustrationStyle,
  listIllustrationStyles,
  type IllustrationStyle,
  type IllustrationStyleId,
} from './ill/styles';

export { legendSwatches } from './ill/swatches';

export {
  adjustHexLuminance,
  type GenerateIllustrationsplanOptions,
  type IllustrationInputLayers,
  type IllustrationLinjeProperties,
  type IllustrationPunktProperties,
  type IllustrationYtaProperties,
  type IllustrationsplanResult,
} from './ill/geom';

export { generateIllustrationsplan } from './ill/generate';
