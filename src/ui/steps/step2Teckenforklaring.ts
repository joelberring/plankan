import { BoverketCatalog } from '../../engine';
import { createArchitecturalGroundBackdropSvg } from './step1Underlag';
import { createCatalogBrowser } from './tecken/catalogBrowser';
import { createPreviewPanel } from './tecken/previewPanel';
import {
  createDefaultLegendBrowserUiState,
  type CatalogFilterKind,
  type Step2LegendBrowserUiState,
  type Step2TeckenforklaringCallbacks,
  type Step2TeckenforklaringState,
} from './tecken/types';

export {
  createDefaultLegendBrowserUiState,
  type CatalogFilterKind,
  type Step2LegendBrowserUiState,
  type Step2TeckenforklaringCallbacks,
  type Step2TeckenforklaringState,
};

export function renderStep2Teckenforklaring(
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
  state: Step2TeckenforklaringState,
  callbacks: Step2TeckenforklaringCallbacks,
): () => void {
  const catalog = BoverketCatalog.load();
  const uiState = state.uiState ?? createDefaultLegendBrowserUiState();
  let destroyed = false;

  // Leave railEl and panelEl empty so Steg 2 renders two balanced pearl-glass cards in .pv-dual-grid
  railEl.replaceChildren();
  panelEl.replaceChildren();

  const backdrop = createArchitecturalGroundBackdropSvg('pv-step2-backdrop');
  const dualGrid = document.createElement('div');
  dualGrid.className = 'pv-dual-grid';

  const browser = createCatalogBrowser(catalog, state, callbacks, uiState);
  const preview = createPreviewPanel(catalog, state, callbacks, uiState);

  dualGrid.append(browser.element, preview.card);
  stageEl.replaceChildren(backdrop, dualGrid);

  if (uiState.listScrollTop > 0 || uiState.panelScrollTop > 0) {
    window.requestAnimationFrame(() => {
      if (destroyed) return;
      if (uiState.listScrollTop > 0) browser.listWrap.scrollTop = uiState.listScrollTop;
      if (uiState.panelScrollTop > 0) preview.legendPanel.scrollTop = uiState.panelScrollTop;
    });
  }

  return () => {
    destroyed = true;
    browser.cleanup();
    preview.cleanup();
  };
}
