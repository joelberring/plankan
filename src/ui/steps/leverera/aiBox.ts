import { Sparkles, TriangleAlert } from 'lucide';
import type { ActivePlanProvision, NgpReadinessReport } from '../../../engine';
import {
  classifySectionsWithOptionalAi,
  scrubApiKeyFromMessage,
  type AIClassifierConfig,
} from '../../../io/planbeskrivningAi';
import { I18N_SV } from '../../i18n-sv';
import {
  makeLevereraIcon,
  type PlanbeskrivningUiState,
  type Step5Callbacks,
} from './types';

// Session-only memory state: AI key is NEVER persisted to draftStore, localStorage, sessionStorage, or exports.
let sessionAiEndpoint = '';
let sessionAiModel = '';
let sessionAiApiKey = '';

export function getSessionAiApiKey(): string {
  return sessionAiApiKey;
}

export function createAiTaggingBox(params: {
  readonly activeProvisions: readonly ActivePlanProvision[];
  readonly callbacks: Step5Callbacks;
  readonly isDisposed: () => boolean;
  readonly getCurrentPbState: () => PlanbeskrivningUiState | null;
  readonly computeReadiness: (pb: PlanbeskrivningUiState | null) => NgpReadinessReport | null;
  readonly updatePbState: (next: PlanbeskrivningUiState | null) => void;
  readonly renderPbDynamic: () => void;
}): {
  readonly box: HTMLDetailsElement;
  readonly syncAiTagBtnDisabled: () => void;
} {
  const {
    activeProvisions,
    callbacks,
    isDisposed,
    getCurrentPbState,
    computeReadiness,
    updatePbState,
    renderPbDynamic,
  } = params;

  const pbSv = I18N_SV.step5.planbeskrivning;
  const box = document.createElement('details');
  box.className = 'pv-pb-ai-box';
  box.open = true;
  const aiTitle = document.createElement('summary');
  aiTitle.style.cursor = 'pointer';
  aiTitle.style.fontWeight = '700';
  aiTitle.textContent = pbSv.aiHeading;

  const aiWarning = document.createElement('div');
  aiWarning.className = 'pv-check-warn';
  aiWarning.setAttribute('role', 'alert');
  aiWarning.setAttribute('data-testid', 'ai-external-warning');
  aiWarning.style.display = 'flex';
  aiWarning.style.alignItems = 'flex-start';
  aiWarning.style.gap = '8px';
  aiWarning.style.marginTop = '6px';
  aiWarning.style.padding = '8px 10px';
  aiWarning.style.borderRadius = 'var(--radius-control)';
  aiWarning.style.background = 'var(--status-err-bg)';
  aiWarning.style.color = 'var(--status-err-fg)';
  const warnIcon = makeLevereraIcon(TriangleAlert);
  warnIcon.style.flexShrink = '0';
  warnIcon.style.marginTop = '1px';
  const warnText = document.createElement('span');
  warnText.textContent = pbSv.aiExternalWarning;
  aiWarning.append(warnIcon, warnText);

  const aiNotice = document.createElement('p');
  aiNotice.style.margin = '4px 0 0';
  aiNotice.textContent = pbSv.aiSessionNotice;

  const aiFields = document.createElement('div');
  aiFields.className = 'pv-controls-inline';

  const epLbl = document.createElement('label');
  epLbl.className = 'pv-field';
  epLbl.textContent = pbSv.aiEndpointLabel;
  const epInput = document.createElement('input');
  epInput.type = 'url';
  epInput.className = 'pv-input';
  epInput.placeholder = 'https://din-ai-tjanst.exempel/v1/chat/completions';
  epInput.value = sessionAiEndpoint;
  epInput.setAttribute('data-testid', 'pb-ai-endpoint');
  epLbl.appendChild(epInput);

  const modelLbl = document.createElement('label');
  modelLbl.className = 'pv-field';
  modelLbl.textContent = pbSv.aiModelLabel;
  const modelInput = document.createElement('input');
  modelInput.type = 'text';
  modelInput.className = 'pv-input';
  modelInput.placeholder = 't.ex. modellnamn';
  modelInput.value = sessionAiModel;
  modelInput.setAttribute('data-testid', 'pb-ai-model');
  modelLbl.appendChild(modelInput);

  const keyLbl = document.createElement('label');
  keyLbl.className = 'pv-field';
  keyLbl.textContent = pbSv.aiApiKeyLabel;
  const keyInput = document.createElement('input');
  keyInput.type = 'password';
  keyInput.autocomplete = 'off';
  keyInput.setAttribute('spellcheck', 'false');
  keyInput.className = 'pv-input';
  keyInput.value = sessionAiApiKey;
  keyInput.setAttribute('data-testid', 'pb-ai-key');
  keyInput.addEventListener('input', () => {
    sessionAiApiKey = keyInput.value;
  });
  keyLbl.appendChild(keyInput);

  const consentLabel = document.createElement('label');
  consentLabel.className = 'pv-attachment-item';
  const consentCheckbox = document.createElement('input');
  consentCheckbox.type = 'checkbox';
  consentCheckbox.checked = false;
  consentCheckbox.setAttribute('data-testid', 'ai-external-consent-checkbox');
  consentLabel.append(consentCheckbox, document.createTextNode(pbSv.aiConsentLabel));

  const aiTagBtn = document.createElement('button');
  aiTagBtn.type = 'button';
  aiTagBtn.className = 'pv-btn pv-btn-sm';
  aiTagBtn.setAttribute('data-testid', 'pb-ai-tag-btn');
  aiTagBtn.append(makeLevereraIcon(Sparkles), document.createTextNode(pbSv.runAiTaggingBtn));

  const syncAiTagBtnDisabled = (): void => {
    const pb = getCurrentPbState();
    const hasSections = Boolean(pb && pb.sections.length > 0);
    const hasConfig = Boolean(sessionAiEndpoint.trim() && sessionAiModel.trim());
    aiTagBtn.disabled = !hasSections || !consentCheckbox.checked || !hasConfig;
  };

  epInput.addEventListener('input', () => {
    sessionAiEndpoint = epInput.value;
    syncAiTagBtnDisabled();
  });
  modelInput.addEventListener('input', () => {
    sessionAiModel = modelInput.value;
    syncAiTagBtnDisabled();
  });
  consentCheckbox.addEventListener('change', () => {
    syncAiTagBtnDisabled();
  });

  aiTagBtn.addEventListener('click', async () => {
    const currentPbState = getCurrentPbState();
    if (!currentPbState || currentPbState.sections.length === 0) return;
    if (!consentCheckbox.checked) {
      callbacks.onFeedback({
        kind: 'err',
        message:
          'Bekräfta samtycke att skicka planbeskrivningen till vald extern AI-tjänst innan AI-körning.',
      });
      return;
    }
    if (!sessionAiEndpoint.trim() || !sessionAiModel.trim()) {
      callbacks.onFeedback({
        kind: 'err',
        message: 'Ange modellnamn och slutpunkt innan AI-körning.',
      });
      return;
    }
    aiTagBtn.disabled = true;
    try {
      const aiConfig: AIClassifierConfig = {
        enabled: true,
        endpoint: sessionAiEndpoint.trim(),
        model: sessionAiModel.trim(),
        apiKey: sessionAiApiKey || undefined,
      };
      const classified = await classifySectionsWithOptionalAi(
        currentPbState.sections,
        activeProvisions,
        aiConfig,
      );
      const draftPb: PlanbeskrivningUiState = {
        ...currentPbState,
        sections: classified,
        readinessReport: null,
      };
      const nextPb: PlanbeskrivningUiState = {
        ...draftPb,
        readinessReport: computeReadiness(draftPb),
      };
      updatePbState(nextPb);
      renderPbDynamic();
      const usedAi = classified.some((s) => s.classificationSource === 'ai_llm');
      callbacks.onFeedback({
        kind: 'ok',
        message: usedAi
          ? `AI-klassificering klar för ${classified.length} avsnitt.`
          : `Föll tillbaka på offline-autotaggning (${classified.length} avsnitt).`,
      });
    } catch (err: unknown) {
      const raw = err instanceof Error ? err.message : String(err);
      const safe = scrubApiKeyFromMessage(raw, sessionAiApiKey);
      callbacks.onFeedback({ kind: 'err', message: `AI-taggning misslyckades: ${safe}` });
    } finally {
      if (!isDisposed()) syncAiTagBtnDisabled();
    }
  });

  aiFields.append(epLbl, modelLbl, keyLbl, aiTagBtn);
  box.append(aiTitle, aiWarning, aiNotice, consentLabel, aiFields);
  return { box, syncAiTagBtnDisabled };
}
