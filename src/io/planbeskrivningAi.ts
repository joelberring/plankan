/**
 * Optional session-only external AI classifier client for BFS 2020:8
 * planbeskrivning sections, with deterministic offline fallback.
 *
 * Security invariants:
 * - `apiKey` is NEVER persisted to any storage, NEVER logged, NEVER included in
 *   returned PlanSection objects or error strings.
 *
 * Källa: Boverket, Planbestämmelsekatalogen
 */

import {
  AI_CLASSIFIER_SYSTEM_PROMPT,
  type ActivePlanProvision,
  type AiSectionClassification,
  type PlanSection,
  buildClassificationPromptPayload,
  classifySectionsOffline,
  mergeAiClassificationResults,
  scrubSecretText,
} from '../engine/planbeskrivningTaxonomy';

export interface AIClassifierConfig {
  readonly enabled: boolean;
  readonly endpoint: string;
  readonly model?: string;
  readonly apiKey?: string;
  readonly timeoutMs?: number;
  readonly extraHeaders?: Readonly<Record<string, string>>;
}

export interface ClassifyAiOptions {
  readonly fetchFn?: typeof fetch;
}

export function scrubApiKeyFromMessage(message: string, apiKey?: string): string {
  return scrubSecretText(message, apiKey);
}

function stripCodeFences(rawText: string): string {
  let stripped = rawText.trim();
  if (stripped.startsWith('```')) {
    stripped = stripped.replace(/^```[a-zA-Z0-9_-]*\s*\r?\n?/, '');
    stripped = stripped.replace(/\r?\n?```\s*$/, '');
  }
  return stripped.trim();
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function extractAiItems(
  outer: unknown,
  apiKey?: string,
): AiSectionClassification[] | null {
  if (!isPlainObject(outer)) return null;

  let parsed: unknown = null;
  if (Array.isArray(outer.choices) && outer.choices.length > 0) {
    const firstChoice = outer.choices[0];
    if (!isPlainObject(firstChoice) || !isPlainObject(firstChoice.message)) {
      return null;
    }
    const content = firstChoice.message.content;
    if (typeof content !== 'string') return null;
    parsed = JSON.parse(stripCodeFences(content));
  } else if (Array.isArray(outer.sections)) {
    parsed = outer;
  } else {
    return null;
  }

  if (!isPlainObject(parsed) || !Array.isArray(parsed.sections)) {
    return null;
  }

  const out: AiSectionClassification[] = [];
  for (const rawItem of parsed.sections) {
    if (!isPlainObject(rawItem)) continue;
    const secId = rawItem.section_id ?? rawItem.sectionId;
    if (!secId) continue;

    const temaRaw = rawItem.tema_id ?? rawItem.temaId;
    const gruppRaw = rawItem.grupp_id ?? rawItem.gruppId;
    const undergruppRaw = rawItem.undergrupp_id ?? rawItem.undergruppId;
    const confRaw = rawItem.confidence;
    const explRaw = rawItem.explanation;
    const betRaw = rawItem.beteckningar;

    const beteckningar: string[] = [];
    if (Array.isArray(betRaw)) {
      for (const b of betRaw) {
        if (b !== null && b !== undefined) {
          const s = scrubSecretText(String(b).trim(), apiKey);
          if (s) beteckningar.push(s);
        }
      }
    }

    out.push({
      sectionId: String(secId),
      temaId: temaRaw !== null && temaRaw !== undefined ? String(temaRaw) : null,
      gruppId: gruppRaw !== null && gruppRaw !== undefined ? String(gruppRaw) : null,
      undergruppId:
        undergruppRaw !== null && undergruppRaw !== undefined
          ? String(undergruppRaw)
          : null,
      confidence: typeof confRaw === 'number' ? confRaw : undefined,
      explanation:
        explRaw !== null && explRaw !== undefined
          ? scrubSecretText(String(explRaw), apiKey)
          : undefined,
      beteckningar,
    });
  }
  return out;
}

export async function classifySectionsWithOptionalAi(
  sections: readonly PlanSection[],
  activeProvisions: readonly ActivePlanProvision[],
  aiConfig?: AIClassifierConfig | null,
  opts: ClassifyAiOptions = {},
): Promise<readonly PlanSection[]> {
  if (sections.length === 0) return [];

  if (!aiConfig || !aiConfig.enabled) {
    return classifySectionsOffline(sections, activeProvisions);
  }

  const endpoint = aiConfig.endpoint.trim();
  const model = aiConfig.model?.trim() ?? '';
  if (!endpoint || !model) {
    throw new Error('Ange modellnamn och slutpunkt innan AI-körning.');
  }

  const fetchImpl = opts.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return classifySectionsOffline(sections, activeProvisions);
  }

  const apiKey = aiConfig.apiKey ?? '';
  const timeoutMs =
    typeof aiConfig.timeoutMs === 'number' && aiConfig.timeoutMs > 0
      ? aiConfig.timeoutMs
      : 15_000;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (aiConfig.extraHeaders) {
    for (const [hk, hv] of Object.entries(aiConfig.extraHeaders)) {
      headers[String(hk)] = String(hv);
    }
  }

  const body = JSON.stringify({
    model,
    temperature: 0,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: AI_CLASSIFIER_SYSTEM_PROMPT },
      {
        role: 'user',
        content: buildClassificationPromptPayload(sections, activeProvisions),
      },
    ],
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal,
    });
    if (!resp.ok) {
      return classifySectionsOffline(sections, activeProvisions);
    }
    const rawText = await resp.text();
    const outer: unknown = JSON.parse(rawText);
    const aiItems = extractAiItems(outer, apiKey);
    if (!aiItems) {
      return classifySectionsOffline(sections, activeProvisions);
    }
    return mergeAiClassificationResults(sections, aiItems, activeProvisions, apiKey);
  } catch {
    return classifySectionsOffline(sections, activeProvisions);
  } finally {
    clearTimeout(timer);
  }
}
