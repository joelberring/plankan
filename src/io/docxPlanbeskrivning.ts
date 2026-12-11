/**
 * Pure TypeScript OOXML (.docx) reader, BFS 2020:8 classifier-compatible tagger,
 * and round-trip <w:sdt> / customXml writer using `fflate` only (zero DOMParser/XMLSerializer).
 *
 * Works identically in Node (Vitest) and browser environments.
 * Preserves decided document form per 3 kap. 1 § BFS 2020:8 (`reorganizeToStandard = false` default).
 *
 * Källa: Boverket, Planbestämmelsekatalogen
 */

export {
  NGP_PB_XML_NS,
  type DocxBlock,
  type ParsedDocx,
  type WriteTaggedDocxOptions,
} from './docx/types';
export { parseUntaggedDocx, readTaggedDocx } from './docx/readDocx';
export {
  buildPlanbeskrivningDraftDocxBytes,
  buildUntaggedDocxBytes,
  writeTaggedDocx,
} from './docx/writeDocx';
