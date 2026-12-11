import type {
  ActivePlanProvision,
  Bfs20208Taxonomy,
  NgpReadinessReport,
  ProvisionLink,
} from '../../../engine';
import { I18N_SV } from '../../i18n-sv';
import { provisionDisplayLabel, type PlanbeskrivningUiState } from './types';

export function buildPbSectionsList(params: {
  readonly pb: PlanbeskrivningUiState;
  readonly taxonomy: Bfs20208Taxonomy;
  readonly activeProvisions: readonly ActivePlanProvision[];
  readonly computeReadiness: (pb: PlanbeskrivningUiState | null) => NgpReadinessReport | null;
  readonly updatePbState: (next: PlanbeskrivningUiState | null) => void;
  readonly renderPbDynamic: () => void;
}): HTMLElement {
  const { pb, taxonomy, activeProvisions, computeReadiness, updatePbState, renderPbDynamic } = params;
  const pbSv = I18N_SV.step5.planbeskrivning;

  const secList = document.createElement('div');
  secList.className = 'pv-pb-section-list';
  secList.setAttribute('data-testid', 'pb-section-list');

  const allThemes = taxonomy.listThemes();

  for (const sec of pb.sections) {
    const row = document.createElement('div');
    row.className =
      sec.temaId === 'motiv_till_reglering'
        ? 'pv-pb-section-row is-motiv'
        : 'pv-pb-section-row';
    row.setAttribute('data-testid', `pb-section-row-${sec.sectionId}`);

    const topRow = document.createElement('div');
    topRow.className = 'pv-step5-ready-header';

    const headingEl = document.createElement('strong');
    headingEl.textContent = sec.heading || `(Avsnitt ${sec.orderIndex})`;

    const badges = document.createElement('div');
    badges.className = 'pv-map-toolbar-group';

    const temaBadge = document.createElement('span');
    temaBadge.className = 'pv-pb-badge is-tema';
    const temaEntry = sec.temaId ? taxonomy.getTheme(sec.temaId) : null;
    temaBadge.textContent = temaEntry ? `${temaEntry.namn} (${sec.temaId})` : 'Ej klassificerad';

    const confBadge = document.createElement('span');
    confBadge.className = 'pv-pb-badge';
    confBadge.textContent = `${Math.round(sec.confidence * 100)} % · ${sec.classificationSource}`;

    badges.append(temaBadge, confBadge);
    topRow.append(headingEl, badges);
    row.appendChild(topRow);

    if (sec.text) {
      const preview = document.createElement('p');
      preview.className = 'pv-muted';
      preview.textContent = sec.text.length > 220 ? `${sec.text.slice(0, 220)}…` : sec.text;
      row.appendChild(preview);
    }

    // Editable theme dropdown
    const editRow = document.createElement('div');
    editRow.className = 'pv-controls-inline';

    const temaSelLbl = document.createElement('label');
    temaSelLbl.className = 'pv-field';
    temaSelLbl.textContent = pbSv.temaLabel;
    const temaSel = document.createElement('select');
    temaSel.className = 'pv-select';
    temaSel.setAttribute('data-testid', `pb-section-tema-${sec.sectionId}`);

    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = '— Ej klassificerad —';
    emptyOpt.selected = !sec.temaId;
    temaSel.appendChild(emptyOpt);

    for (const t of allThemes) {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = `${t.ordning}. ${t.namn}${t.obligatorisk ? ' (obligatorisk)' : ''}`;
      opt.selected = sec.temaId === t.id;
      temaSel.appendChild(opt);
    }

    temaSel.addEventListener('change', () => {
      const nextTema = temaSel.value || null;
      const updatedSections = pb.sections.map((s) =>
        s.sectionId === sec.sectionId
          ? {
              ...s,
              temaId: nextTema,
              gruppId: nextTema === s.temaId ? s.gruppId : null,
              undergruppId: nextTema === s.temaId ? s.undergruppId : null,
              confidence: nextTema ? 1 : 0,
              classificationSource: 'manual' as const,
            }
          : s,
      );
      const draftPb: PlanbeskrivningUiState = {
        ...pb,
        sections: updatedSections,
        readinessReport: null,
      };
      const nextPb: PlanbeskrivningUiState = {
        ...draftPb,
        readinessReport: computeReadiness(draftPb),
      };
      updatePbState(nextPb);
      renderPbDynamic();
    });
    temaSelLbl.appendChild(temaSel);
    editRow.appendChild(temaSelLbl);

    // Add 1-to-1 provision link selector
    if (activeProvisions.length > 0) {
      const provLbl = document.createElement('label');
      provLbl.className = 'pv-field';
      provLbl.textContent = pbSv.motivationLinksHeading;
      const provSel = document.createElement('select');
      provSel.className = 'pv-select';
      provSel.setAttribute('data-testid', `pb-section-prov-select-${sec.sectionId}`);

      for (const ap of activeProvisions) {
        const opt = document.createElement('option');
        opt.value = ap.bestammelseUuid;
        opt.textContent = provisionDisplayLabel(ap);
        provSel.appendChild(opt);
      }

      const addLinkBtn = document.createElement('button');
      addLinkBtn.type = 'button';
      addLinkBtn.className = 'pv-btn pv-btn-sm';
      addLinkBtn.setAttribute('data-testid', `pb-section-add-prov-${sec.sectionId}`);
      addLinkBtn.textContent = 'Koppla (1-till-1)';
      addLinkBtn.addEventListener('click', () => {
        const chosenUuid = provSel.value;
        const ap = activeProvisions.find((p) => p.bestammelseUuid === chosenUuid);
        if (!ap) return;
        const already = sec.provisionLinks.some(
          (l) =>
            (l.bestammelseUuid && l.bestammelseUuid === ap.bestammelseUuid) ||
            (l.katalogUuid === ap.katalogUuid && l.beteckning === ap.beteckning),
        );
        if (already) return;
        const newLink: ProvisionLink = {
          beteckning: ap.beteckning,
          katalogUuid: ap.katalogUuid,
          bestammelsekod: ap.bestammelsekod,
          objektUuid: ap.objektUuid ?? ap.objektUuids[0] ?? null,
          bestammelseUuid: ap.bestammelseUuid,
          formulering: ap.formulering,
          matchReason: 'manual',
        };
        const updatedSections = pb.sections.map((s) =>
          s.sectionId === sec.sectionId
            ? {
                ...s,
                classificationSource:
                  s.temaId === 'motiv_till_reglering' ? ('manual' as const) : s.classificationSource,
                provisionLinks: [...s.provisionLinks, newLink],
              }
            : s,
        );
        const draftPb: PlanbeskrivningUiState = {
          ...pb,
          sections: updatedSections,
          readinessReport: null,
        };
        const nextPb: PlanbeskrivningUiState = {
          ...draftPb,
          readinessReport: computeReadiness(draftPb),
        };
        updatePbState(nextPb);
        renderPbDynamic();
      });

      provLbl.appendChild(provSel);
      editRow.append(provLbl, addLinkBtn);
    }

    row.appendChild(editRow);

    // Linked provisions badges with remove option
    if (sec.provisionLinks.length > 0) {
      const linksWrap = document.createElement('div');
      linksWrap.className = 'pv-map-toolbar-group';
      linksWrap.setAttribute('data-testid', `pb-section-links-${sec.sectionId}`);

      sec.provisionLinks.forEach((lnk, linkIdx) => {
        const chip = document.createElement('span');
        chip.className = 'pv-pb-badge';
        const chipLabel = lnk.beteckning || lnk.bestammelsekod || lnk.katalogUuid;
        chip.appendChild(document.createTextNode(`${chipLabel} (${lnk.katalogUuid.slice(0, 8)}…)`));

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'pv-btn pv-btn-sm';
        rmBtn.setAttribute('aria-label', `Ta bort koppling ${chipLabel}`);
        rmBtn.setAttribute('data-testid', `pb-link-remove-${sec.sectionId}-${linkIdx}`);
        rmBtn.textContent = '×';
        rmBtn.addEventListener('click', () => {
          const updatedSections = pb.sections.map((s) =>
            s.sectionId === sec.sectionId
              ? {
                  ...s,
                  provisionLinks: s.provisionLinks.filter((_, idx) => idx !== linkIdx),
                }
              : s,
          );
          const draftPb: PlanbeskrivningUiState = {
            ...pb,
            sections: updatedSections,
            readinessReport: null,
          };
          const nextPb: PlanbeskrivningUiState = {
            ...draftPb,
            readinessReport: computeReadiness(draftPb),
          };
          updatePbState(nextPb);
          renderPbDynamic();
        });
        chip.appendChild(rmBtn);
        linksWrap.appendChild(chip);
      });

      row.appendChild(linksWrap);
    }

    secList.appendChild(row);
  }

  return secList;
}
