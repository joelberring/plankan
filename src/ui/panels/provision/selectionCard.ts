import { getOverlappingFacesForFace, parseDecimal } from '../../../engine';
import type { CadSelection } from '../../tools/drawController';
import { makeCollapsibleCard } from '../collapsible';
import {
  createUuid,
  propText,
  USE_PRESETS,
  type ProvisionPanelContext,
} from './helpers';

export function buildSelectionSection(
  ctx: ProvisionPanelContext,
  initialSelection: CadSelection | null,
): HTMLElement {
  const { controller, catalog, callbacks, collapsedSections, state } = ctx;

  const selTitle = document.createElement('h3');
  selTitle.className = 'pv-card-title';
  selTitle.textContent = 'Valt objekt & bestämmelse';
  const { card: selCard, body: selBody } = makeCollapsibleCard(
    selTitle,
    'step2:sel',
    collapsedSections,
  );

  const renderSelectionCard = (selection: CadSelection | null): void => {
    selBody.replaceChildren();

    if (!selection) {
      const p = document.createElement('p');
      p.className = 'pv-muted';
      p.textContent =
        'Markera en yta, egenskapslinje eller punkt på kartan för att koppla eller redigera Boverket-bestämmelser.';
      selBody.appendChild(p);
      return;
    }

    if (selection.kind === 'face') {
      const face = controller.graph.faces.get(selection.id);
      if (!face) return;
      const badge = document.createElement('div');
      badge.className = 'pv-kv-grid';
      const addKv = (k: string, v: string): void => {
        const ke = document.createElement('span');
        ke.className = 'pv-kv-key';
        ke.textContent = k;
        const ve = document.createElement('span');
        ve.className = 'pv-kv-val';
        ve.textContent = v || '—';
        badge.append(ke, ve);
      };
      addKv('Lager', face.layer);
      if (face.layer === 'anvandningsomrade') {
        addKv(
          'Beteckning',
          propText(face.properties, 'kombinerad_beteckning') ||
            propText(face.properties, 'primar_beteckning'),
        );
        addKv('Formulering', propText(face.properties, 'formulering'));
        addKv('Katalog-UUID', propText(face.properties, 'katalog_uuid'));
        addKv('Sekundär anv.', propText(face.properties, 'sekundar_anvandning'));
      } else {
        addKv('Beteckning', propText(face.properties, 'beteckning'));
        addKv('Formulering', propText(face.properties, 'formulering'));
        addKv('Symbol', propText(face.properties, 'symbol_typ'));
      }
      selBody.appendChild(badge);

      // Show ALL overlapping provisions genuinely overlapping this face (safe for rings with holes & concave polygons)
      const stacked = getOverlappingFacesForFace(controller.graph, face.id);
      if (stacked.length > 1) {
        const stackBox = document.createElement('div');
        stackBox.className = 'pv-stacked-provisions pv-mt-sm';
        stackBox.setAttribute('data-testid', 'stacked-provisions-list');
        const sh = document.createElement('h4');
        sh.className = 'pv-panel-subheading';
        sh.textContent = `Bestämmelser på denna plats (${stacked.length})`;
        stackBox.appendChild(sh);
        const ul = document.createElement('ul');
        ul.className = 'pv-stacked-list';
        for (const sf of stacked) {
          const li = document.createElement('li');
          li.className =
            sf.id === face.id ? 'pv-stacked-item is-current' : 'pv-stacked-item';
          const selBtn = document.createElement('button');
          selBtn.type = 'button';
          selBtn.className = 'pv-stacked-select-btn';
          const tag = sf.beteckning || sf.symbolTyp || (sf.layer === 'anvandningsomrade' ? 'Användning' : 'Egenskap');
          selBtn.textContent = sf.formulering ? `${tag} — ${sf.formulering}` : tag;
          selBtn.addEventListener('click', () => {
            controller.setSelection({ kind: 'face', id: sf.id });
          });
          const rmBtn = document.createElement('button');
          rmBtn.type = 'button';
          rmBtn.className = 'pv-btn pv-btn-sm';
          rmBtn.textContent = '×';
          rmBtn.title = 'Ta bort denna bestämmelse från ytan';
          rmBtn.addEventListener('click', () => {
            controller.recordMutation(`Ta bort ${tag}`, () => controller.graph.deleteFace(sf.id));
            if (sf.id === face.id) {
              const next = stacked.find((o) => o.id !== sf.id);
              controller.setSelection(next ? { kind: 'face', id: next.id } : null);
            }
            callbacks.onGraphMutated();
          });
          li.append(selBtn, rmBtn);
          ul.appendChild(li);
        }
        stackBox.appendChild(ul);
        selBody.appendChild(stackBox);
      }

      // Quick presets for anvandningsomrade & egenskapsomrade
      if (face.layer === 'anvandningsomrade') {
        const presetRow = document.createElement('div');
        presetRow.className = 'pv-btn-row pv-mt-sm';
        for (const pr of USE_PRESETS) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'pv-btn pv-btn-sm';
          b.setAttribute('data-testid', `preset-use-${pr.label.split(' ')[0]}`);
          b.textContent = pr.label.split(' ')[0];
          b.title = pr.label;
          b.addEventListener('click', () => {
            const entry = catalog.getByUuid(pr.uuid) ?? catalog.getByCode(pr.kod);
            if (!entry) return;
            const resolved = catalog.resolveProvision(entry.uuid);
            const secBet = propText(face.properties, 'sekundar_anvandning');
            const komb = secBet ? `${resolved.beteckning}${secBet}` : resolved.beteckning;
            controller.recordMutation(`Sätt användning ${resolved.beteckning}`, () => {
              return controller.graph.updateFaceProperties(face.id, {
                objekt_uuid: propText(face.properties, 'objekt_uuid') || createUuid(),
                anvandningsform: entry.anvandningsform,
                primar_beteckning: resolved.beteckning,
                kombinerad_beteckning: komb,
                katalog_uuid: entry.uuid,
                bestammelsekod: entry.bestammelsekod,
                formulering: resolved.formulering,
                farg_namn: entry.farg,
              });
            });
            callbacks.onGraphMutated();
          });
          presetRow.appendChild(b);
        }
        selBody.appendChild(presetRow);

        // Secondary anvandning & vertical bounds
        const secWrap = document.createElement('div');
        secWrap.className = 'pv-form-grid pv-mt-md';

        const secLabel = document.createElement('h4');
        secLabel.className = 'pv-panel-subheading';
        secLabel.textContent = 'Sekundär användning & vertikal avgränsning';
        secWrap.appendChild(secLabel);

        const secRow = document.createElement('div');
        secRow.className = 'pv-btn-row';
        const setSecBtn = document.createElement('button');
        setSecBtn.type = 'button';
        setSecBtn.className = 'pv-btn pv-btn-sm';
        setSecBtn.setAttribute('data-testid', 'assign-secondary-use-btn');
        setSecBtn.textContent = 'Sätt vald katalogpost som sekundär';
        setSecBtn.addEventListener('click', () => {
          if (!state.chosenEntry || state.chosenEntry.bestammelsetyp !== 'Användningsbestämmelse') {
            state.lastAssignError = 'Välj en användningsbestämmelse i katalogen nedan först.';
            ctx.renderCatalogResults();
            return;
          }
          const chosen = state.chosenEntry;
          const resolved = catalog.resolveProvision(chosen.uuid);
          const prim = propText(face.properties, 'primar_beteckning');
          const komb = prim ? `${prim}${resolved.beteckning}` : resolved.beteckning;
          controller.recordMutation('Sätt sekundär användning', () =>
            controller.graph.updateFaceProperties(face.id, {
              sekundar_anvandning: resolved.beteckning,
              sekundar_katalog_uuid: chosen.uuid,
              kombinerad_beteckning: komb,
            }),
          );
          callbacks.onGraphMutated();
        });

        const clrSecBtn = document.createElement('button');
        clrSecBtn.type = 'button';
        clrSecBtn.className = 'pv-btn pv-btn-sm';
        clrSecBtn.textContent = 'Rensa sekundär';
        clrSecBtn.addEventListener('click', () => {
          const prim = propText(face.properties, 'primar_beteckning');
          controller.recordMutation('Rensa sekundär användning', () =>
            controller.graph.updateFaceProperties(face.id, {
              sekundar_anvandning: null,
              sekundar_katalog_uuid: null,
              kombinerad_beteckning: prim || null,
            }),
          );
          callbacks.onGraphMutated();
        });
        secRow.append(setSecBtn, clrSecBtn);
        secWrap.appendChild(secRow);

        const vertRow = document.createElement('div');
        vertRow.className = 'pv-btn-row';
        const minInp = document.createElement('input');
        minInp.type = 'text';
        minInp.className = 'pv-num-input';
        minInp.placeholder = 'Min höjd (m)';
        minInp.setAttribute('data-testid', 'vertikal-min-input');
        minInp.value = propText(face.properties, 'vertikal_avgransning_min');

        const maxInp = document.createElement('input');
        maxInp.type = 'text';
        maxInp.className = 'pv-num-input';
        maxInp.placeholder = 'Max höjd (m)';
        maxInp.setAttribute('data-testid', 'vertikal-max-input');
        maxInp.value = propText(face.properties, 'vertikal_avgransning_max');

        const vertErr = document.createElement('div');
        vertErr.className = 'pv-banner pv-banner-err';
        vertErr.hidden = true;

        const applyVertBtn = document.createElement('button');
        applyVertBtn.type = 'button';
        applyVertBtn.className = 'pv-btn pv-btn-sm';
        applyVertBtn.textContent = 'Spara höjdgräns';
        applyVertBtn.addEventListener('click', () => {
          vertErr.hidden = true;
          let vMin: number | null = null;
          let vMax: number | null = null;
          try {
            vMin = minInp.value.trim() ? parseDecimal(minInp.value) : null;
            vMax = maxInp.value.trim() ? parseDecimal(maxInp.value) : null;
          } catch {
            vertErr.hidden = false;
            vertErr.textContent = 'Ogiltigt höjdvärde. Ange tal i meter (t.ex. 12,5).';
            return;
          }
          if (vMin !== null && vMax !== null && vMin > vMax) {
            vertErr.hidden = false;
            vertErr.textContent = 'Min höjd får inte vara högre än Max höjd.';
            return;
          }
          controller.recordMutation('Uppdatera vertikal avgränsning', () =>
            controller.graph.updateFaceProperties(face.id, {
              vertikal_avgransning_min: vMin,
              vertikal_avgransning_max: vMax,
            }),
          );
          callbacks.onGraphMutated();
        });
        vertRow.append(minInp, maxInp, applyVertBtn);
        secWrap.append(vertRow, vertErr);
        selBody.appendChild(secWrap);
      }

      if (face.layer === 'egenskapsomrade') {
        const secCheckWrap = document.createElement('label');
        secCheckWrap.className = 'pv-layer-name pv-check-inline pv-mt-sm';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.setAttribute('data-testid', 'egenskap-sekundar-grans');
        cb.checked = Number(face.properties['sekundar_grans'] ?? 0) === 1;
        cb.addEventListener('change', () => {
          controller.recordMutation('Ändra sekundär egenskapsgräns', () =>
            controller.graph.updateFaceProperties(face.id, {
              sekundar_grans: cb.checked ? 1 : 0,
            }),
          );
          callbacks.onGraphMutated();
        });
        secCheckWrap.append(cb, document.createTextNode('Sekundär egenskapsgräns (+-kryss)'));
        selBody.appendChild(secCheckWrap);
      }
    } else if (selection.kind === 'edge') {
      const edge = controller.graph.edges.get(selection.id);
      if (!edge) return;
      const p = document.createElement('p');
      p.className = 'pv-muted';
      p.textContent = `Kant (${edge.roles.join(', ')}): ${propText(edge.properties, 'beteckning') || propText(edge.properties, 'formulering') || 'Ingen bestämmelse kopplad'}`;
      selBody.appendChild(p);
    } else if (selection.kind === 'point') {
      const pt = controller.graph.points.get(selection.id);
      if (!pt) return;
      const p = document.createElement('p');
      p.className = 'pv-muted';
      p.textContent = `Punkt (${pt.layer}): ${propText(pt.properties, 'formulering') || 'Ingen bestämmelse kopplad'}`;
      selBody.appendChild(p);
    }
  };

  renderSelectionCard(initialSelection);
  return selCard;
}
