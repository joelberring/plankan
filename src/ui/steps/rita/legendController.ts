import {
  BoverketCatalog,
  formatera,
  inferEgenskapSymbol,
  NEUTRAL_PROFILE_ID,
} from '../../../engine';
import { I18N_SV } from '../../i18n-sv';
import { renderLegendSwatchSvg } from '../../legend/legendSwatch';
import {
  buildFeaturePropsFromLegendItem,
  extractInitialParamsFromFormulering,
  extractSubscriptIndexFromBeteckning,
  legendItemDisplayTitle,
  legendSignature,
  type PlanLegendItem,
} from '../../legend/planLegend';
import { setElementTooltip } from '../../tooltip';
import type { PickedProvisionResult } from '../../tools/drawController';
import {
  hideActiveHoverTooltip,
  type RitaMutableState,
  type Step2Callbacks,
  type Step2State,
} from './types';

export interface LegendControllerHandle {
  readonly activeLegendBanner: HTMLDivElement;
  readonly getAllLegendItems: () => PlanLegendItem[];
  readonly syncActiveLegendBanner: () => void;
  readonly activateLegendItem: (item: PlanLegendItem) => void;
}

export function createLegendController(
  state: Step2State,
  callbacks: Step2Callbacks,
  mutable: RitaMutableState,
  hooks: {
    readonly onSyncPanel: () => void;
    readonly onSyncControls: () => void;
    readonly onScheduleDraw: () => void;
  },
): LegendControllerHandle {
  const { controller } = state;
  const activeLegendBanner = document.createElement('div');
  activeLegendBanner.className = 'pv-active-legend-banner';
  activeLegendBanner.setAttribute('data-testid', 'active-legend-banner');
  activeLegendBanner.hidden = true;

  const getAllLegendItems = (): PlanLegendItem[] => {
    const base = state.planLegend ?? [];
    if (mutable.extraLegendItems.length === 0) return [...base];
    const seen = new Set(base.map((i) => legendSignature(i)));
    const merged = [...base];
    for (const ex of mutable.extraLegendItems) {
      const sig = legendSignature(ex);
      if (!seen.has(sig)) {
        seen.add(sig);
        merged.push(ex);
      }
    }
    return merged;
  };

  const findActiveLegendItem = (): PlanLegendItem | null => {
    if (!mutable.activeLegendId) return null;
    return getAllLegendItems().find((i) => i.id === mutable.activeLegendId) ?? null;
  };

  const syncActiveLegendBanner = (): void => {
    hideActiveHoverTooltip();
    const activeMeta = controller.getActiveLegendMeta();
    const item = activeMeta
      ? (getAllLegendItems().find((i) => i.id === activeMeta.id) ?? findActiveLegendItem())
      : null;
    if (!item || !activeMeta || activeMeta.id !== item.id) {
      activeLegendBanner.hidden = true;
      activeLegendBanner.replaceChildren();
      return;
    }
    activeLegendBanner.hidden = false;
    activeLegendBanner.replaceChildren();
    const sw = renderLegendSwatchSvg(item, state.profileId ?? NEUTRAL_PROFILE_ID);
    const txtWrap = document.createElement('div');
    txtWrap.className = 'pv-active-legend-text';
    txtWrap.style.whiteSpace = 'nowrap';
    txtWrap.style.overflow = 'hidden';
    txtWrap.style.textOverflow = 'ellipsis';
    txtWrap.style.maxWidth = '240px';
    const title = legendItemDisplayTitle(item);
    txtWrap.title = `${title ? `${title} — ` : ''}${item.formulering}`;
    const strong = document.createElement('strong');
    strong.textContent = title ? `${title} — ` : '';
    const desc = document.createElement('span');
    desc.textContent = item.formulering;
    txtWrap.append(strong, desc);

    const modeWrap = document.createElement('div');
    modeWrap.className = 'pv-legend-mode-group';

    if (item.targetLayer === 'anvandningsomrade' || item.targetLayer === 'egenskapsomrade') {
      const curMode = controller.getLegendAreaMode();
      for (const [mId, mLbl] of [
        ['stamp', 'Klicka på ytor'],
        ['polygon', 'Rita ny yta'],
        ['rect', 'Rektangel'],
      ] as const) {
        const mb = document.createElement('button');
        mb.type = 'button';
        mb.className = curMode === mId ? 'pv-btn pv-btn-sm is-toggled' : 'pv-btn pv-btn-sm';
        mb.setAttribute('data-testid', `legend-mode-${mId}`);
        mb.textContent = mLbl;
        mb.addEventListener('click', () => {
          controller.setLegendAreaMode(mId);
          syncActiveLegendBanner();
        });
        modeWrap.appendChild(mb);
      }
      if (item.targetLayer === 'anvandningsomrade' && curMode === 'stamp') {
        const isCombine = controller.getCombineUseMode();
        const repBtn = document.createElement('button');
        repBtn.type = 'button';
        repBtn.className = !isCombine ? 'pv-btn pv-btn-sm is-toggled' : 'pv-btn pv-btn-sm';
        repBtn.setAttribute('data-testid', 'legend-use-mode-replace');
        repBtn.textContent = 'Byt yta';
        setElementTooltip(repBtn, {
          title: 'Byt ytans användning',
          desc: 'Ersätter användningen på klickad yta.',
          side: 'bottom',
        });
        repBtn.addEventListener('click', () => {
          controller.setCombineUseMode(false);
          syncActiveLegendBanner();
        });

        const combBtn = document.createElement('button');
        combBtn.type = 'button';
        combBtn.className = isCombine ? 'pv-btn pv-btn-sm is-toggled' : 'pv-btn pv-btn-sm';
        combBtn.setAttribute('data-testid', 'legend-use-mode-combine');
        combBtn.textContent = '+ Kombinera';
        setElementTooltip(combBtn, {
          title: 'Kombinera användningar (t.ex. BC₁)',
          desc: 'Lägger till som sekundär användning på befintlig yta utan att byta bort den (även Shift+klick).',
          side: 'bottom',
        });
        combBtn.addEventListener('click', () => {
          controller.setCombineUseMode(true);
          syncActiveLegendBanner();
        });
        modeWrap.append(repBtn, combBtn);
      }
      if (item.targetLayer === 'egenskapsomrade' && curMode === 'stamp') {
        const hasSecondaryBoundaries =
          Boolean(state.extraLayerToggles?.sekundarEgenskapsgrans) ||
          Array.from(controller.graph.edges.values()).some((e) =>
            e.roles.includes('sekundar_egenskapsgrans'),
          );
        if (hasSecondaryBoundaries) {
          const curFilter = controller.getEgenskapsBoundaryFilter();
          for (const [fId, fLbl, fDesc] of [
            [
              'all',
              'Alla gränser',
              'Fyllningen stannar mot både primära (- - -) och sekundära (+) egenskapsgränser.',
            ],
            [
              'primary',
              'Bara - - -',
              'Ignorera sekundära (+) gränser så att egenskapen fyller rakt över dem.',
            ],
            [
              'secondary',
              'Bara +',
              'Ignorera primära (- - -) egenskapsgränser och stanna mot sekundära (+) gränser.',
            ],
          ] as const) {
            const fb = document.createElement('button');
            fb.type = 'button';
            fb.className = curFilter === fId ? 'pv-btn pv-btn-sm is-toggled' : 'pv-btn pv-btn-sm';
            fb.setAttribute('data-testid', `legend-eg-boundary-${fId}`);
            fb.textContent = fLbl;
            setElementTooltip(fb, { title: fLbl, desc: fDesc, side: 'bottom' });
            fb.addEventListener('click', () => {
              controller.setEgenskapsBoundaryFilter(fId);
              syncActiveLegendBanner();
            });
            modeWrap.appendChild(fb);
          }
        } else if (controller.getEgenskapsBoundaryFilter() !== 'all') {
          controller.setEgenskapsBoundaryFilter('all');
        }
      }
    } else if (item.targetLayer === 'egenskapslinje') {
      const curMode = controller.getLegendLineMode();
      for (const [mId, mLbl] of [
        ['edge', 'Klicka på gräns'],
        ['draw', 'Rita ny linje'],
      ] as const) {
        const mb = document.createElement('button');
        mb.type = 'button';
        mb.className = curMode === mId ? 'pv-btn pv-btn-sm is-toggled' : 'pv-btn pv-btn-sm';
        mb.setAttribute('data-testid', `legend-line-mode-${mId}`);
        mb.textContent = mLbl;
        mb.addEventListener('click', () => {
          controller.setLegendLineMode(mId);
          syncActiveLegendBanner();
        });
        modeWrap.appendChild(mb);
      }
    }

    const clrBtn = document.createElement('button');
    clrBtn.type = 'button';
    clrBtn.className = 'pv-btn pv-btn-sm';
    clrBtn.setAttribute('data-testid', 'legend-done-btn');
    clrBtn.textContent = 'Klar';
    clrBtn.addEventListener('click', () => {
      mutable.activeLegendId = null;
      callbacks.onSelectLegendItem?.(null);
      controller.clearActiveLegend();
      syncActiveLegendBanner();
      hooks.onSyncPanel();
    });
    activeLegendBanner.append(sw, txtWrap, modeWrap, clrBtn);
  };

  const activateLegendItem = (item: PlanLegendItem): void => {
    const props = buildFeaturePropsFromLegendItem(item);
    if (item.targetLayer === 'administrativ_bestammelse') {
      // Toggle plan-wide administrative provision cleanly instead of creating duplicates
      const existing = Array.from(controller.graph.adminFeatures.values()).find(
        (af) =>
          String(af.properties['katalog_uuid'] ?? '') === item.katalogUuid &&
          String(af.properties['formulering'] ?? '') === item.formulering,
      );
      if (existing) {
        controller.recordMutation(`Ta bort ${item.beteckning || 'administrativ bestämmelse'}`, () =>
          controller.graph.deleteAdminFeature(existing.id),
        );
      } else {
        controller.recordMutation(`Lägg till ${item.beteckning || 'administrativ bestämmelse'}`, () => {
          controller.graph.addAdminFeature(props, null);
          return true;
        });
      }
      callbacks.onGraphMutated();
      hooks.onSyncPanel();
      return;
    }

    // Clicking the already active provision toggles it off cleanly back to Markera
    if (mutable.activeLegendId === item.id && controller.getActiveLegendMeta()?.id === item.id) {
      mutable.activeLegendId = null;
      callbacks.onSelectLegendItem?.(null);
      controller.clearActiveLegend();
      syncActiveLegendBanner();
      hooks.onSyncPanel();
      return;
    }

    mutable.activeLegendId = item.id;
    mutable.focusedLegendId = null;
    callbacks.onSelectLegendItem?.(item.id);
    controller.activateLegendPlacement(
      {
        id: item.id,
        title: legendItemDisplayTitle(item),
        formulering: item.formulering,
        targetLayer: item.targetLayer,
        anvandningsform: item.anvandningsform,
      },
      props,
    );
    syncActiveLegendBanner();
    hooks.onSyncPanel();
  };

  const parsePickedParams = (rawJson: string | null): Record<string, string> => {
    if (!rawJson) return {};
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (v !== null && v !== undefined) out[k] = String(v);
      }
      return out;
    } catch {
      return {};
    }
  };

  const findOrCreateLegendItemFromPicked = (picked: PickedProvisionResult): PlanLegendItem => {
    const all = getAllLegendItems();
    const found = all.find((item) => {
      if (item.targetLayer !== picked.targetLayer) return false;
      if (picked.katalog_uuid && item.katalogUuid === picked.katalog_uuid) {
        if (picked.beteckning && item.beteckning !== picked.beteckning) return false;
        if (picked.formulering && item.formulering && item.formulering !== picked.formulering) {
          return false;
        }
        return true;
      }
      if (picked.beteckning && picked.formulering) {
        return item.beteckning === picked.beteckning && item.formulering === picked.formulering;
      }
      if (picked.symbol_typ && picked.formulering) {
        return item.symbolTyp === picked.symbol_typ && item.formulering === picked.formulering;
      }
      return false;
    });
    if (found) return found;

    const catalog = BoverketCatalog.load();
    const entry = picked.katalog_uuid
      ? catalog.getByUuid(picked.katalog_uuid)
      : picked.bestammelsekod
        ? catalog.getByCode(picked.bestammelsekod)
        : null;
    const resolvedForm = picked.formulering || entry?.bestammelseformulering || '';
    const jsonParams = parsePickedParams(picked.parameter_json);
    const params =
      Object.keys(jsonParams).length > 0
        ? jsonParams
        : entry
          ? extractInitialParamsFromFormulering(entry, resolvedForm, catalog)
          : {};
    const subscriptIndex =
      entry && entry.beteckning.includes('#')
        ? extractSubscriptIndexFromBeteckning(picked.beteckning, entry.beteckning.split('#')[0])
        : null;
    const sym =
      picked.symbol_typ ||
      (picked.targetLayer === 'anvandningsomrade'
        ? null
        : inferEgenskapSymbol({
            symbol_typ: entry?.symbol,
            bestammelsekod: picked.bestammelsekod || entry?.bestammelsekod,
            formulering: resolvedForm,
            kategori: picked.kategori || entry?.kategori,
            beteckning: picked.beteckning,
          }));
    const newItem: PlanLegendItem = {
      id: `pipette-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      katalogUuid: picked.katalog_uuid || entry?.uuid || '',
      bestammelsekod: picked.bestammelsekod || entry?.bestammelsekod || '',
      bestammelsetyp:
        entry?.bestammelsetyp ??
        (picked.targetLayer === 'anvandningsomrade'
          ? 'Användningsbestämmelse'
          : 'Egenskapsbestämmelse'),
      anvandningsform: picked.anvandningsform ?? entry?.anvandningsform ?? null,
      kategori:
        picked.kategori ??
        entry?.kategori ??
        (picked.targetLayer === 'anvandningsomrade' ? 'Användning' : 'Egenskapsbestämmelser'),
      geometrityp:
        entry?.geometrityp ??
        (picked.targetLayer === 'egenskapslinje'
          ? 'Linje'
          : picked.targetLayer === 'egenskapspunkt'
            ? 'Punkt'
            : 'Yta'),
      targetLayer: picked.targetLayer,
      beteckning: picked.beteckning,
      formulering: resolvedForm,
      fargNamn: picked.farg_namn ?? entry?.farg ?? null,
      symbolTyp: sym || null,
      vardeNumeriskt: picked.varde_numeriskt,
      sekundarGrans: picked.sekundar_grans,
      isPlanWide: false,
      params,
      subscriptIndex,
    };
    mutable.extraLegendItems = [...mutable.extraLegendItems, newItem];
    return newItem;
  };

  controller.setOnProvisionPicked((picked) => {
    const item = findOrCreateLegendItemFromPicked(picked);
    if (picked.vertikal_avgransning_min !== null || picked.vertikal_avgransning_max !== null) {
      const okBounds = controller.setActiveVerticalBounds(
        picked.vertikal_avgransning_min,
        picked.vertikal_avgransning_max,
      );
      if (okBounds) {
        mutable.zLayerMinText =
          picked.vertikal_avgransning_min !== null
            ? formatera(picked.vertikal_avgransning_min, 1)
            : '';
        mutable.zLayerMaxText =
          picked.vertikal_avgransning_max !== null
            ? formatera(picked.vertikal_avgransning_max, 1)
            : '';
        mutable.zLayerErrorMsg = null;
      }
    }

    const baseProps = buildFeaturePropsFromLegendItem(item);
    const props =
      picked.targetLayer === 'anvandningsomrade' && picked.sekundar_anvandning
        ? {
            ...baseProps,
            sekundar_anvandning: picked.sekundar_anvandning,
            sekundar_katalog_uuid: picked.sekundar_katalog_uuid,
            kombinerad_beteckning:
              String(picked.properties['kombinerad_beteckning'] ?? '').trim() ||
              `${item.beteckning}${picked.sekundar_anvandning}`,
          }
        : baseProps;

    mutable.activeLegendId = item.id;
    mutable.focusedLegendId = null;
    callbacks.onSelectLegendItem?.(item.id);
    const displayTitle = legendItemDisplayTitle(item) || item.formulering;
    const placementLayer =
      item.targetLayer === 'administrativ_bestammelse' ? picked.targetLayer : item.targetLayer;
    controller.activateLegendPlacement(
      {
        id: item.id,
        title: displayTitle,
        formulering: item.formulering,
        targetLayer: placementLayer,
        anvandningsform: item.anvandningsform,
      },
      props,
    );
    controller.setStatusMessage('info', `${I18N_SV.step2.pipettePickedPrefix}${displayTitle}`);
    syncActiveLegendBanner();
    hooks.onSyncPanel();
    hooks.onSyncControls();
    hooks.onScheduleDraw();
  });

  return {
    activeLegendBanner,
    getAllLegendItems,
    syncActiveLegendBanner,
    activateLegendItem,
  };
}
