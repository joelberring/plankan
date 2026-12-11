import { BoverketCatalog, getOverlappingFacesForFace } from '../../../engine';
import {
  buildFeaturePropsFromLegendItem,
  legendItemDisplayTitle,
  type PlanLegendItem,
} from '../../legend/planLegend';
import {
  formatSymbolTypLabelSv,
  type CadSelection,
  type DrawController,
} from '../../tools/drawController';
import type { RitaMutableState } from './types';

export function renderSelectedObjectInspectorCard(
  container: HTMLElement,
  curSelection: CadSelection | null,
  controller: DrawController,
  legendItems: readonly PlanLegendItem[],
  mutable: RitaMutableState,
): void {
  if (!curSelection) return;
  const useLegendItems = legendItems.filter((i) => i.targetLayer === 'anvandningsomrade');
  const egLegendItems = legendItems.filter((i) => i.targetLayer === 'egenskapsomrade');
  const edgeLegendItems = legendItems.filter((i) => i.targetLayer === 'egenskapslinje');

  if (curSelection.kind === 'face') {
    const face = controller.graph.faces.get(curSelection.id);
    if (!face) return;

    const card = document.createElement('section');
    card.className = 'pv-card';
    card.setAttribute('data-testid', 'rita-selected-provisions-card');

    const title = document.createElement('h3');
    title.className = 'pv-card-title';
    title.textContent = 'Bestämmelser på markerad yta';
    card.appendChild(title);

    const stacked = getOverlappingFacesForFace(controller.graph, face.id);
    const ordered = [...stacked].sort((a, b) => {
      if (a.layer !== b.layer) {
        return a.layer === 'anvandningsomrade' ? -1 : 1;
      }
      const la = a.beteckning || formatSymbolTypLabelSv(a.symbolTyp) || '';
      const lb = b.beteckning || formatSymbolTypLabelSv(b.symbolTyp) || '';
      return la.localeCompare(lb, 'sv');
    });

    const listEl = document.createElement('ul');
    listEl.className = 'pv-stacked-list';
    listEl.setAttribute('data-testid', 'rita-inspector-provisions-list');

    const catalog = BoverketCatalog.load();
    let rmFaceIdx = 0;

    for (const sf of ordered) {
      const fullFace = controller.graph.faces.get(sf.id);
      if (!fullFace) continue;

      if (sf.layer === 'anvandningsomrade') {
        const primBet = String(fullFace.properties['primar_beteckning'] ?? '').trim();
        const secBet = String(fullFace.properties['sekundar_anvandning'] ?? '').trim();
        const secUuid = String(fullFace.properties['sekundar_katalog_uuid'] ?? '').trim();
        const primLabel = primBet || sf.beteckning || 'Användning';
        const minZ = fullFace.properties['vertikal_avgransning_min'];
        const maxZ = fullFace.properties['vertikal_avgransning_max'];
        const hasZ =
          (minZ !== null && minZ !== undefined && String(minZ).trim() !== '') ||
          (maxZ !== null && maxZ !== undefined && String(maxZ).trim() !== '');
        const zSpan = hasZ ? ` [${minZ ?? '…'}–${maxZ ?? '…'} m]` : '';

        const li = document.createElement('li');
        li.className = sf.id === face.id ? 'pv-stacked-item is-current' : 'pv-stacked-item';
        const selBtn = document.createElement('button');
        selBtn.type = 'button';
        selBtn.className = 'pv-stacked-select-btn';
        selBtn.textContent = sf.formulering
          ? `${primLabel} — ${sf.formulering}${zSpan}`
          : `${primLabel}${zSpan}`;
        selBtn.addEventListener('click', () => {
          controller.setSelection({ kind: 'face', id: sf.id });
        });

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'pv-btn pv-btn-sm';
        rmBtn.setAttribute('data-testid', `rita-inspector-rm-face-${rmFaceIdx}`);
        rmFaceIdx += 1;
        rmBtn.textContent = '×';
        rmBtn.title = `Ta bort ${primLabel} från ytan (behåller gränslinjer)`;
        rmBtn.addEventListener('click', () => {
          controller.removeFaceProvision(sf.id);
        });
        li.append(selBtn, rmBtn);
        listEl.appendChild(li);

        if (secBet) {
          const secEntry = secUuid ? catalog.getByUuid(secUuid) : null;
          const secMatch = legendItems.find(
            (liItem) =>
              liItem.targetLayer === 'anvandningsomrade' &&
              ((secUuid && liItem.katalogUuid === secUuid) || liItem.beteckning === secBet),
          );
          const secForm =
            secMatch?.formulering || secEntry?.bestammelseformulering || 'Sekundär användning';
          const secLi = document.createElement('li');
          secLi.className = sf.id === face.id ? 'pv-stacked-item is-current' : 'pv-stacked-item';
          const secLbl = document.createElement('button');
          secLbl.type = 'button';
          secLbl.className = 'pv-stacked-select-btn';
          secLbl.textContent = `+ ${secBet} — ${secForm} (delad användning)`;
          secLbl.addEventListener('click', () => {
            controller.setSelection({ kind: 'face', id: sf.id });
          });
          const rmSecBtn = document.createElement('button');
          rmSecBtn.type = 'button';
          rmSecBtn.className = 'pv-btn pv-btn-sm';
          rmSecBtn.setAttribute('data-testid', 'rita-inspector-rm-secondary-use');
          rmSecBtn.textContent = '×';
          rmSecBtn.title = `Ta bort sekundär användning ${secBet} (behåller ${primLabel})`;
          rmSecBtn.addEventListener('click', () => {
            controller.removeSecondaryUseFromFace(sf.id);
          });
          secLi.append(secLbl, rmSecBtn);
          listEl.appendChild(secLi);
        }
      } else {
        const symLabel = formatSymbolTypLabelSv(sf.symbolTyp);
        const tag = sf.beteckning || symLabel || 'Egenskap';
        const secBoundary = Number(fullFace.properties['sekundar_grans'] ?? 0) === 1 ? ' (+)' : '';
        const li = document.createElement('li');
        li.className = sf.id === face.id ? 'pv-stacked-item is-current' : 'pv-stacked-item';
        const selBtn = document.createElement('button');
        selBtn.type = 'button';
        selBtn.className = 'pv-stacked-select-btn';
        selBtn.textContent = sf.formulering
          ? `${tag}${secBoundary} — ${sf.formulering}`
          : `${tag}${secBoundary}`;
        selBtn.addEventListener('click', () => {
          controller.setSelection({ kind: 'face', id: sf.id });
        });

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'pv-btn pv-btn-sm';
        rmBtn.setAttribute('data-testid', `rita-inspector-rm-face-${rmFaceIdx}`);
        rmFaceIdx += 1;
        rmBtn.textContent = '×';
        rmBtn.title = `Ta bort ${tag} från ytan (behåller gränslinjer)`;
        rmBtn.addEventListener('click', () => {
          controller.removeFaceProvision(sf.id);
        });
        li.append(selBtn, rmBtn);
        listEl.appendChild(li);
      }
    }

    if (ordered.length > 0) {
      card.appendChild(listEl);
    } else {
      const emptyHint = document.createElement('p');
      emptyHint.className = 'pv-muted';
      emptyHint.textContent =
        face.layer === 'planomrade'
          ? 'Planområde utan användning/egenskap på denna yta ännu.'
          : 'Ingen bestämmelse kopplad till ytan ännu.';
      card.appendChild(emptyHint);
    }

    if (useLegendItems.length > 0 || egLegendItems.length > 0) {
      const quickBox = document.createElement('div');
      quickBox.className = 'pv-form-grid pv-mt-sm';
      quickBox.setAttribute('data-testid', 'rita-inspector-quick-edit');

      const qHead = document.createElement('h4');
      qHead.className = 'pv-panel-subheading';
      qHead.textContent = 'Ändra / lägg till direkt utan att rita om';
      quickBox.appendChild(qHead);

      const targetUseFaceId = controller.resolveTargetUseFaceIdForSelection(face.id);
      const targetUseFace = targetUseFaceId
        ? controller.graph.faces.get(targetUseFaceId)
        : null;
      const targetUseLabel = targetUseFace
        ? String(targetUseFace.properties['kombinerad_beteckning'] ?? '').trim() ||
          String(targetUseFace.properties['primar_beteckning'] ?? '').trim()
        : '';
      const hasUseOnSpot = Boolean(targetUseFaceId);

      if (useLegendItems.length > 0) {
        if (!useLegendItems.some((i) => i.id === mutable.inspectorUseLegendId)) {
          mutable.inspectorUseLegendId = useLegendItems[0].id;
        }
        const useSel = document.createElement('select');
        useSel.className = 'pv-select pv-select-sm';
        useSel.setAttribute('data-testid', 'rita-inspector-use-select');
        for (const item of useLegendItems) {
          const opt = document.createElement('option');
          opt.value = item.id;
          opt.textContent = `${legendItemDisplayTitle(item)} — ${item.formulering}`;
          if (item.id === mutable.inspectorUseLegendId) opt.selected = true;
          useSel.appendChild(opt);
        }
        useSel.addEventListener('change', () => {
          mutable.inspectorUseLegendId = useSel.value;
        });

        const useBtnRow = document.createElement('div');
        useBtnRow.className = 'pv-btn-row';

        const swapUseBtn = document.createElement('button');
        swapUseBtn.type = 'button';
        swapUseBtn.className = 'pv-btn pv-btn-sm';
        swapUseBtn.setAttribute('data-testid', 'rita-inspector-swap-use-btn');
        swapUseBtn.textContent = hasUseOnSpot ? 'Byt användning' : 'Sätt användning';
        if (targetUseLabel && face.layer !== 'anvandningsomrade') {
          swapUseBtn.title = `Byter användning på hela ytan ${targetUseLabel}`;
        }
        swapUseBtn.addEventListener('click', () => {
          const picked = useLegendItems.find((i) => i.id === useSel.value);
          if (!picked) return;
          controller.applyProvisionToSelectedFace(
            targetUseFaceId ?? face.id,
            'anvandningsomrade',
            buildFeaturePropsFromLegendItem(picked),
            { combineUse: false, label: legendItemDisplayTitle(picked) },
          );
        });
        useBtnRow.appendChild(swapUseBtn);

        if (hasUseOnSpot) {
          const combBtn = document.createElement('button');
          combBtn.type = 'button';
          combBtn.className = 'pv-btn pv-btn-sm';
          combBtn.setAttribute('data-testid', 'rita-inspector-combine-use-btn');
          combBtn.textContent = '+ Kombinera (t.ex. BC)';
          if (targetUseLabel && face.layer !== 'anvandningsomrade') {
            combBtn.title = `Kombinerar med hela användningsytan ${targetUseLabel}`;
          }
          combBtn.addEventListener('click', () => {
            const picked = useLegendItems.find((i) => i.id === useSel.value);
            if (!picked) return;
            controller.applyProvisionToSelectedFace(
              targetUseFaceId ?? face.id,
              'anvandningsomrade',
              buildFeaturePropsFromLegendItem(picked),
              { combineUse: true, label: legendItemDisplayTitle(picked) },
            );
          });
          useBtnRow.appendChild(combBtn);
        }

        quickBox.append(useSel, useBtnRow);
      }

      if (egLegendItems.length > 0) {
        if (!egLegendItems.some((i) => i.id === mutable.inspectorEgLegendId)) {
          mutable.inspectorEgLegendId = egLegendItems[0].id;
        }
        const egSel = document.createElement('select');
        egSel.className = 'pv-select pv-select-sm';
        egSel.setAttribute('data-testid', 'rita-inspector-eg-select');
        for (const item of egLegendItems) {
          const opt = document.createElement('option');
          opt.value = item.id;
          opt.textContent = `${legendItemDisplayTitle(item)} — ${item.formulering}`;
          if (item.id === mutable.inspectorEgLegendId) opt.selected = true;
          egSel.appendChild(opt);
        }
        egSel.addEventListener('change', () => {
          mutable.inspectorEgLegendId = egSel.value;
        });

        const addEgBtn = document.createElement('button');
        addEgBtn.type = 'button';
        addEgBtn.className = 'pv-btn pv-btn-sm';
        addEgBtn.setAttribute('data-testid', 'rita-inspector-add-egenskap-btn');
        addEgBtn.textContent = '+ Lägg till egenskap på ytan';
        addEgBtn.addEventListener('click', () => {
          const picked = egLegendItems.find((i) => i.id === egSel.value);
          if (!picked) return;
          controller.applyProvisionToSelectedFace(
            face.id,
            'egenskapsomrade',
            buildFeaturePropsFromLegendItem(picked),
            { label: legendItemDisplayTitle(picked) },
          );
        });

        quickBox.append(egSel, addEgBtn);
      }

      card.appendChild(quickBox);
    }

    container.appendChild(card);
    return;
  }

  if (curSelection.kind === 'edge') {
    const edge = controller.graph.edges.get(curSelection.id);
    if (!edge) return;
    const lineProvs = controller.graph.getEdgeLineProvisions(edge.id);
    if (lineProvs.length === 0 && edgeLegendItems.length === 0) return;

    const card = document.createElement('section');
    card.className = 'pv-card';
    card.setAttribute('data-testid', 'rita-selected-provisions-card');

    const title = document.createElement('h3');
    title.className = 'pv-card-title';
    title.textContent = 'Bestämmelser på markerad linje';
    card.appendChild(title);

    if (lineProvs.length > 0) {
      const listEl = document.createElement('ul');
      listEl.className = 'pv-stacked-list';
      listEl.setAttribute('data-testid', 'rita-inspector-provisions-list');
      lineProvs.forEach((pr, idx) => {
        const tag =
          String(pr['beteckning'] ?? '').trim() ||
          formatSymbolTypLabelSv(String(pr['symbol_typ'] ?? '')) ||
          'Egenskapslinje';
        const form = String(pr['formulering'] ?? '').trim();
        const li = document.createElement('li');
        li.className = 'pv-stacked-item is-current';
        const lbl = document.createElement('span');
        lbl.className = 'pv-stacked-select-btn';
        lbl.textContent = form && form !== tag ? `${tag} — ${form}` : tag;
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'pv-btn pv-btn-sm';
        rmBtn.setAttribute('data-testid', `rita-inspector-rm-edge-prov-${idx}`);
        rmBtn.textContent = '×';
        rmBtn.title = `Ta bort ${tag} från linjen`;
        rmBtn.addEventListener('click', () => {
          controller.removeEdgeLineProvisionAt(edge.id, idx);
        });
        li.append(lbl, rmBtn);
        listEl.appendChild(li);
      });
      card.appendChild(listEl);
    } else {
      const emptyHint = document.createElement('p');
      emptyHint.className = 'pv-muted';
      emptyHint.textContent = 'Gränslinje utan kopplad linjebestämmelse.';
      card.appendChild(emptyHint);
    }

    if (edgeLegendItems.length > 0) {
      if (!edgeLegendItems.some((i) => i.id === mutable.inspectorEdgeLegendId)) {
        mutable.inspectorEdgeLegendId = edgeLegendItems[0].id;
      }
      const quickBox = document.createElement('div');
      quickBox.className = 'pv-form-grid pv-mt-sm';
      const edgeSel = document.createElement('select');
      edgeSel.className = 'pv-select pv-select-sm';
      edgeSel.setAttribute('data-testid', 'rita-inspector-edge-prov-select');
      for (const item of edgeLegendItems) {
        const opt = document.createElement('option');
        opt.value = item.id;
        opt.textContent = `${legendItemDisplayTitle(item)} — ${item.formulering}`;
        if (item.id === mutable.inspectorEdgeLegendId) opt.selected = true;
        edgeSel.appendChild(opt);
      }
      edgeSel.addEventListener('change', () => {
        mutable.inspectorEdgeLegendId = edgeSel.value;
      });

      const addLineBtn = document.createElement('button');
      addLineBtn.type = 'button';
      addLineBtn.className = 'pv-btn pv-btn-sm';
      addLineBtn.setAttribute('data-testid', 'rita-inspector-add-edge-prov-btn');
      addLineBtn.textContent = '+ Lägg till på linje';
      addLineBtn.addEventListener('click', () => {
        const picked = edgeLegendItems.find((i) => i.id === edgeSel.value);
        if (!picked) return;
        controller.addEdgeLineProvisionFromInspector(
          edge.id,
          buildFeaturePropsFromLegendItem(picked),
          legendItemDisplayTitle(picked),
        );
      });
      quickBox.append(edgeSel, addLineBtn);
      card.appendChild(quickBox);
    }

    container.appendChild(card);
  }
}
