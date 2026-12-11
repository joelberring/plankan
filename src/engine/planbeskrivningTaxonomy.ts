/**
 * BFS 2020:8 taxonomy loader, offline deterministic classifier, and 1-to-1 provision linker.
 *
 * Barrel module preserving all public exports across `pbTax/*` submodules.
 * Källa: Boverket, Planbestämmelsekatalogen
 */

export {
  AI_CLASSIFIER_SYSTEM_PROMPT,
  OBLIGATORY_BFS_THEMES,
  normalizeSubscripts,
  type ActivePlanProvision,
  type AiSectionClassification,
  type ClassificationSource,
  type CodeLookupHit,
  type GroupEntry,
  type PlanSection,
  type ProvisionLink,
  type SubgroupEntry,
  type ThemeEntry,
  type ValidationCheckResult,
} from './pbTax/types';

export {
  Bfs20208Taxonomy,
  getBfs20208Taxonomy,
  parseBfs20208Taxonomy,
} from './pbTax/taxonomy';

export { extractActivePlanProvisions } from './pbTax/provisions';

export { matchProvisionsInText } from './pbTax/matching';

export {
  buildClassificationPromptPayload,
  classifySectionsOffline,
  mergeAiClassificationResults,
  scrubSecretText,
} from './pbTax/classifier';
