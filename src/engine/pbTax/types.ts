export const OBLIGATORY_BFS_THEMES: readonly string[] = [
  'detaljplanens_syfte',
  'beskrivning_av_detaljplanen',
  'motiv_till_reglering',
  'genomforandefragor',
];

export interface SubgroupEntry {
  readonly id: string;
  readonly namn: string;
  readonly kod: string;
  readonly beskrivning: string;
  readonly rubrikmonster: readonly string[];
  readonly nyckelord: readonly string[];
}

export interface GroupEntry {
  readonly id: string;
  readonly namn: string;
  readonly kod: string;
  readonly beskrivning: string;
  readonly rubrikmonster: readonly string[];
  readonly nyckelord: readonly string[];
  readonly subgroups: readonly SubgroupEntry[];
}

export interface ThemeEntry {
  readonly id: string;
  readonly namn: string;
  readonly kod: string;
  readonly ordning: number;
  readonly obligatorisk: boolean;
  readonly lagstod: string;
  readonly beskrivning: string;
  readonly rubrikmonster: readonly string[];
  readonly nyckelord: readonly string[];
  readonly groups: readonly GroupEntry[];
}

export interface ProvisionLink {
  readonly beteckning: string;
  readonly katalogUuid: string;
  readonly bestammelsekod: string;
  readonly objektUuid: string | null;
  readonly bestammelseUuid: string | null;
  readonly formulering: string;
  readonly matchReason: string;
}

export type ClassificationSource =
  | 'offline'
  | 'ai_llm'
  | 'manual'
  | 'preserved_sdt'
  | 'unclassified';

export interface PlanSection {
  readonly sectionId: string;
  readonly orderIndex: number;
  readonly heading: string;
  readonly headingLevel: number | null;
  readonly headingPath: readonly string[];
  readonly text: string;
  readonly blockIndices: readonly number[];
  readonly hasTable: boolean;
  readonly sdtId?: number | null;
  readonly temaId: string | null;
  readonly gruppId: string | null;
  readonly undergruppId: string | null;
  readonly confidence: number;
  readonly explanation: string;
  readonly classificationSource: ClassificationSource;
  readonly provisionLinks: readonly ProvisionLink[];
}

export interface ActivePlanProvision {
  readonly bestammelseUuid: string;
  readonly katalogUuid: string;
  readonly bestammelsekod: string;
  readonly beteckning: string;
  readonly formulering: string;
  readonly anvandningsform: string | null;
  readonly bestammelsetyp: string;
  readonly bfsSektion: number | null;
  readonly kategori: string;
  readonly objektUuids: readonly string[];
  readonly objektUuid: string | null;
  readonly symbolTyp: string | null;
  readonly vardeNumeriskt: number | null;
}

export interface AiSectionClassification {
  readonly sectionId: string;
  readonly temaId?: string | null;
  readonly gruppId?: string | null;
  readonly undergruppId?: string | null;
  readonly confidence?: number;
  readonly explanation?: string;
  readonly beteckningar?: readonly string[];
}

export const AI_CLASSIFIER_SYSTEM_PROMPT =
  'Du är en svensk detaljplaneexpert. Klassificera varje avsnitt i planbeskrivningen ' +
  'enligt BFS 2020:8-taxonomin och svara ENDAST med giltig JSON i formatet: ' +
  '{"sections": [{"section_id": "...", "tema_id": "...", "grupp_id": "...", ' +
  '"undergrupp_id": null, "confidence": 0.9, "explanation": "...", ' +
  '"beteckningar": ["..."]}]}.';

export interface CodeLookupHit {
  readonly temaId: string;
  readonly gruppId: string | null;
  readonly undergruppId: string | null;
}

export interface ValidationCheckResult {
  readonly valid: boolean;
  readonly error: string | null;
}

const SUBSCRIPT_MAP: Readonly<Record<string, string>> = {
  '₀': '0',
  '₁': '1',
  '₂': '2',
  '₃': '3',
  '₄': '4',
  '₅': '5',
  '₆': '6',
  '₇': '7',
  '₈': '8',
  '₉': '9',
};

export function normalizeSubscripts(text: string): string {
  return String(text ?? '').replace(/[₀-₉]/g, (ch) => SUBSCRIPT_MAP[ch] ?? ch);
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
