import { ArrowRight, FilePlus2, X } from 'lucide';
import { BoverketCatalog, CATALOG_ATTRIBUTION } from '../../../engine';
import {
  createDefaultExtraLayerToggles,
  type ExtraLayerToggles,
} from '../../../io/draftStore';
import { I18N_SV } from '../../i18n-sv';
import {
  renderBoundarySwatchSvg,
  renderLegendSwatchSvg,
  type BoundarySwatchKind,
} from '../../legend/legendSwatch';
import {
  countLegendItemUsage,
  legendItemDisplayTitle,
  type PlanLegendItem,
} from '../../legend/planLegend';
import { setElementTooltip } from '../../tooltip';
import { renderLegendItemEditForm } from './editForm';
import {
  makeIcon,
  type Step2LegendBrowserUiState,
  type Step2TeckenforklaringCallbacks,
  type Step2TeckenforklaringState,
} from './types';

export interface PreviewPanelHandle {
  readonly card: HTMLElement;
  readonly legendPanel: HTMLElement;
  readonly cleanup: () => void;
}

export function createPreviewPanel(
  catalog: BoverketCatalog,
  state: Step2TeckenforklaringState,
  callbacks: Step2TeckenforklaringCallbacks,
  uiState: Step2LegendBrowserUiState,
): PreviewPanelHandle {
  let confirmingRemoveId: string | null = null;
  let extraToggles: ExtraLayerToggles = state.extraLayerToggles
    ? { ...state.extraLayerToggles }
    : createDefaultExtraLayerToggles();

  const rightCard = document.createElement('div');
  rightCard.className = 'pv-glass-card';

  const legendPanel = document.createElement('div');
  legendPanel.className = 'pv-legend-preview';
  legendPanel.setAttribute('data-testid', 'plan-legend-panel');
  rightCard.appendChild(legendPanel);

  const onPanelScroll = (): void => {
    uiState.panelScrollTop = legendPanel.scrollTop;
  };
  legendPanel.addEventListener('scroll', onPanelScroll);

  const renderPreviewPanel = (): void => {
    const savedScroll = legendPanel.scrollTop || uiState.panelScrollTop;
    legendPanel.replaceChildren();

    const topCta = document.createElement('div');
    topCta.className = 'pv-legend-preview-top';

    const panelTitle = document.createElement('h2');
    panelTitle.className = 'pv-card-title';
    panelTitle.textContent = `Planens teckenförklaring (${state.planLegend.length})`;

    const goDrawBtn = document.createElement('button');
    goDrawBtn.type = 'button';
    goDrawBtn.className = 'pv-btn pv-btn-primary';
    goDrawBtn.setAttribute('data-testid', 'legend-go-to-draw-btn');
    goDrawBtn.append(document.createTextNode('Rita på kartan'), makeIcon(ArrowRight, 15));
    goDrawBtn.addEventListener('click', () => callbacks.onGoToRita());

    topCta.append(panelTitle, goDrawBtn);
    legendPanel.appendChild(topCta);

    if (state.feedback) {
      const banner = document.createElement('div');
      banner.className =
        state.feedback.kind === 'ok' ? 'pv-banner pv-banner-ok' : 'pv-banner pv-banner-err';
      banner.setAttribute('role', state.feedback.kind === 'err' ? 'alert' : 'status');
      banner.textContent = state.feedback.message;
      legendPanel.appendChild(banner);
    }

    if (!state.hasPlan) {
      const noPlanBox = document.createElement('div');
      noPlanBox.className = 'pv-legend-empty-plan';
      const p = document.createElement('p');
      p.className = 'pv-muted';
      p.textContent = 'Du kan förbereda teckenförklaringen nu, eller skapa en ny plan direkt.';
      const newBtn = document.createElement('button');
      newBtn.type = 'button';
      newBtn.className = 'pv-btn pv-btn-sm';
      newBtn.setAttribute('data-testid', 'new-plan-btn');
      newBtn.append(makeIcon(FilePlus2, 14), document.createTextNode('Ny plan'));
      newBtn.addEventListener('click', () => callbacks.onCreateNewPlan());
      noPlanBox.append(p, newBtn);
      legendPanel.appendChild(noPlanBox);
    }

    if (state.planLegend.length === 0) {
      const emptyBox = document.createElement('div');
      emptyBox.className = 'pv-legend-empty-box';
      const p = document.createElement('p');
      p.className = 'pv-muted';
      p.textContent =
        'Välj bestämmelser i listan till vänster för att bygga planens teckenförklaring, eller börja med vanliga standardbestämmelser.';
      const starterBtn = document.createElement('button');
      starterBtn.type = 'button';
      starterBtn.className = 'pv-btn pv-btn-sm pv-mt-sm';
      starterBtn.setAttribute('data-testid', 'legend-add-defaults-btn');
      starterBtn.textContent = 'Lägg till vanliga (B, C, GATA, PARK, NATUR, Prickmark, Korsmark)';
      starterBtn.addEventListener('click', () => callbacks.onAddStarterLegend());
      emptyBox.append(p, starterBtn);
      legendPanel.appendChild(emptyBox);
    }

    // BFS Section 1: Gränsbeteckningar (always included)
    const boundarySec = document.createElement('section');
    boundarySec.className = 'pv-legend-preview-section';
    const bh = document.createElement('h3');
    bh.className = 'pv-panel-subheading';
    bh.textContent = 'Gränsbeteckningar';
    boundarySec.appendChild(bh);
    for (const [kind, lbl] of [
      ['planomradesgrans', 'Planområdesgräns'],
      ['anvandningsgrans', 'Användningsgräns'],
      ['egenskapsgrans', 'Egenskapsgräns'],
    ] as const) {
      const row = document.createElement('div');
      row.className = 'pv-legend-preview-row';
      const t = document.createElement('span');
      t.textContent = lbl;
      row.append(renderBoundarySwatchSvg(kind), t);
      boundarySec.appendChild(row);
    }
    legendPanel.appendChild(boundarySec);

    // Optional extra boundaries & illustration layers (persisted in draftStore & passed to Step 3 / Step 5)
    const extraSec = document.createElement('section');
    extraSec.className = 'pv-legend-preview-section';
    extraSec.setAttribute('data-testid', 'legend-extra-toggles');
    const eh = document.createElement('h3');
    eh.className = 'pv-panel-subheading';
    eh.textContent = I18N_SV.step2.extraLayersHeading;
    extraSec.appendChild(eh);

    const extraGrid = document.createElement('div');
    extraGrid.className = 'pv-legend-extra-grid';

    const extraSpecs: ReadonlyArray<{
      readonly key: keyof ExtraLayerToggles;
      readonly testId: string;
      readonly swatch: BoundarySwatchKind;
      readonly label: string;
    }> = [
      {
        key: 'administrativGrans',
        testId: 'legend-toggle-administrativ-grans',
        swatch: 'administrativ_grans',
        label: I18N_SV.step2.administrativGransLabel,
      },
      {
        key: 'sekundarEgenskapsgrans',
        testId: 'legend-toggle-sekundar-egenskapsgrans',
        swatch: 'sekundar_egenskapsgrans',
        label: I18N_SV.step2.sekundarEgenskapsgransLabel,
      },
      {
        key: 'illustrationLinjer',
        testId: 'legend-toggle-illustration-linjer',
        swatch: 'illustration_linje',
        label: I18N_SV.step2.illustrationLinjerLabel,
      },
      {
        key: 'illustrationText',
        testId: 'legend-toggle-illustration-text',
        swatch: 'illustration_text',
        label: I18N_SV.step2.illustrationTextLabel,
      },
    ];
    for (const spec of extraSpecs) {
      const row = document.createElement('label');
      row.className = 'pv-legend-preview-row pv-legend-toggle-row';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = extraToggles[spec.key];
      cb.setAttribute('data-testid', spec.testId);
      cb.addEventListener('change', () => {
        extraToggles = {
          ...extraToggles,
          [spec.key]: cb.checked,
        };
        callbacks.onExtraLayerTogglesChanged?.({ ...extraToggles });
      });
      const lblSpan = document.createElement('span');
      lblSpan.textContent = spec.label;
      row.append(cb, renderBoundarySwatchSvg(spec.swatch), lblSpan);
      extraGrid.appendChild(row);
    }
    extraSec.appendChild(extraGrid);
    legendPanel.appendChild(extraSec);

    const addPreviewSection = (heading: string, items: readonly PlanLegendItem[]): void => {
      if (items.length === 0) return;
      const sec = document.createElement('section');
      sec.className = 'pv-legend-preview-section';
      const h = document.createElement('h3');
      h.className = 'pv-panel-subheading';
      h.textContent = heading;
      sec.appendChild(h);

      for (const item of items) {
        const isEditing = uiState.editingItemId === item.id;
        const card = document.createElement('div');
        card.className = isEditing ? 'pv-legend-preview-card is-editing' : 'pv-legend-preview-card';
        card.setAttribute('data-testid', `legend-preview-item-${item.id}`);

        const row = document.createElement('div');
        row.className = 'pv-legend-preview-row pv-legend-preview-row-clickable';

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'pv-legend-preview-main';
        editBtn.setAttribute('data-testid', `legend-edit-trigger-${item.id}`);
        editBtn.setAttribute('aria-expanded', String(isEditing));
        setElementTooltip(editBtn, {
          title: legendItemDisplayTitle(item) || item.kategori,
          desc: `${item.formulering} — Klicka för att ändra`,
          side: 'left',
        });

        const swatch = renderLegendSwatchSvg(item, state.profileId);

        const textCol = document.createElement('div');
        textCol.className = 'pv-legend-preview-text';
        const titleLine = document.createElement('div');
        const displayTitle = legendItemDisplayTitle(item);
        if (displayTitle && item.targetLayer !== 'anvandningsomrade') {
          const b = document.createElement('strong');
          b.className = 'pv-legend-code';
          b.textContent = displayTitle;
          titleLine.appendChild(b);
        }
        const f = document.createElement('span');
        f.textContent = item.formulering;
        titleLine.appendChild(f);

        const usedCount = countLegendItemUsage(item, state.planLayers);
        const subLine = document.createElement('div');
        subLine.className = 'pv-legend-row-meta';
        // Kategorin bara när den säger något nytt; «klicka för att ändra» står i verktygstipset
        const kat =
          item.kategori && item.kategori.trim().toLowerCase() !== item.formulering.trim().toLowerCase()
            ? item.kategori
            : '';
        const parts = item.isPlanWide
          ? ['Gäller hela planområdet']
          : [kat, usedCount > 0 ? `${usedCount} st ritade` : 'inte ritad än'].filter(Boolean);
        subLine.textContent = parts.join(' · ');

        textCol.append(titleLine, subLine);
        editBtn.append(swatch, textCol);
        editBtn.addEventListener('click', () => {
          confirmingRemoveId = null;
          uiState.editingItemId = isEditing ? null : item.id;
          renderPreviewPanel();
        });

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'pv-btn pv-btn-sm pv-legend-remove-btn';
        rmBtn.setAttribute('data-testid', `legend-remove-${item.id}`);
        setElementTooltip(rmBtn, {
          title:
            !item.isPlanWide && usedCount > 0
              ? `Ta bort (${usedCount} ritade objekt använder denna bestämmelse)`
              : 'Ta bort från teckenförklaringen',
          side: 'left',
        });
        rmBtn.setAttribute('aria-label', `Ta bort ${item.beteckning || item.formulering}`);
        rmBtn.appendChild(makeIcon(X, 13));
        rmBtn.addEventListener('click', () => {
          if (!item.isPlanWide && usedCount > 0) {
            uiState.editingItemId = null;
            confirmingRemoveId = confirmingRemoveId === item.id ? null : item.id;
            renderPreviewPanel();
            return;
          }
          if (uiState.editingItemId === item.id) uiState.editingItemId = null;
          confirmingRemoveId = null;
          callbacks.onRemoveLegendItem(item.id, { removeDrawnReferences: item.isPlanWide });
        });

        row.append(editBtn, rmBtn);
        card.appendChild(row);

        if (isEditing) {
          renderLegendItemEditForm(
            card,
            item,
            usedCount,
            catalog,
            uiState,
            callbacks,
            renderPreviewPanel,
          );
        }

        if (confirmingRemoveId === item.id && !item.isPlanWide && usedCount > 0) {
          const confirmBox = document.createElement('div');
          confirmBox.className = 'pv-legend-edit-form';
          confirmBox.setAttribute('data-testid', 'legend-remove-confirm');

          const warn = document.createElement('div');
          warn.className = 'pv-banner pv-banner-err';
          warn.setAttribute('role', 'alert');
          warn.textContent = `Denna bestämmelse används på ${usedCount} ritade objekt på kartan. Om du tar bort den rensas bestämmelsen från dessa objekt så inga föräldralösa beteckningar blir kvar.`;

          const btnRow = document.createElement('div');
          btnRow.className = 'pv-btn-row';

          const confirmBtn = document.createElement('button');
          confirmBtn.type = 'button';
          confirmBtn.className = 'pv-btn pv-btn-danger pv-btn-sm';
          confirmBtn.setAttribute('data-testid', 'legend-remove-confirm-btn');
          confirmBtn.textContent = `Ta bort & rensa (${usedCount} objekt)`;
          confirmBtn.addEventListener('click', () => {
            confirmingRemoveId = null;
            callbacks.onRemoveLegendItem(item.id, { removeDrawnReferences: true });
          });

          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'pv-btn pv-btn-sm';
          cancelBtn.setAttribute('data-testid', 'legend-remove-cancel-btn');
          cancelBtn.textContent = 'Avbryt';
          cancelBtn.addEventListener('click', () => {
            confirmingRemoveId = null;
            renderPreviewPanel();
          });

          btnRow.append(confirmBtn, cancelBtn);
          confirmBox.append(warn, btnRow);
          card.appendChild(confirmBox);
        }

        sec.appendChild(card);
      }

      legendPanel.appendChild(sec);
    };

    addPreviewSection(
      'ANVÄNDNING',
      state.planLegend.filter((i) => i.targetLayer === 'anvandningsomrade'),
    );
    addPreviewSection(
      'EGENSKAPER',
      state.planLegend.filter(
        (i) =>
          i.targetLayer === 'egenskapsomrade' ||
          i.targetLayer === 'egenskapslinje' ||
          i.targetLayer === 'egenskapspunkt',
      ),
    );
    addPreviewSection(
      'ADMINISTRATIVA',
      state.planLegend.filter((i) => i.targetLayer === 'administrativ_bestammelse'),
    );

    const panelAttrib = document.createElement('p');
    panelAttrib.className = 'pv-attrib pv-mt-md';
    panelAttrib.textContent = CATALOG_ATTRIBUTION;
    legendPanel.appendChild(panelAttrib);

    legendPanel.scrollTop = savedScroll;
  };

  renderPreviewPanel();

  return {
    card: rightCard,
    legendPanel,
    cleanup: () => {
      legendPanel.removeEventListener('scroll', onPanelScroll);
    },
  };
}
