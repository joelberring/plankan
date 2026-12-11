import { BoverketCatalog, type PlanMetadata } from '../../engine';
import type { DrawController } from '../tools/drawController';
import { buildAdminSection } from './provision/adminSection';
import { buildCatalogSection } from './provision/catalogSection';
import {
  isAdminCatalogEntry,
  type ProvisionPanelCallbacks,
  type ProvisionPanelContext,
} from './provision/helpers';
import { buildSelectionSection } from './provision/selectionCard';

export { isAdminCatalogEntry, type ProvisionPanelCallbacks };

export function renderProvisionPanel(
  container: HTMLElement,
  controller: DrawController,
  metadata: PlanMetadata | null,
  callbacks: ProvisionPanelCallbacks,
  collapsedSections?: Set<string>,
): void {
  const catalog = BoverketCatalog.load();
  const sel = controller.getSelection();
  container.replaceChildren();

  const root = document.createElement('div');
  root.className = 'pv-provision-panel';
  root.setAttribute('data-testid', 'provision-panel');

  const ctx: ProvisionPanelContext = {
    controller,
    catalog,
    metadata,
    callbacks,
    collapsedSections,
    state: {
      chosenEntry: null,
      searchQuery: '',
      typeFilter: '',
      lastAssignError: null,
    },
    renderCatalogResults: () => {},
  };

  const selCard = buildSelectionSection(ctx, sel);
  const catCard = buildCatalogSection(ctx);
  const adminCard = buildAdminSection(ctx);

  root.append(selCard, catCard, adminCard);
  container.appendChild(root);
}
