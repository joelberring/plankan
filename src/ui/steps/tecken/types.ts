import { createElement } from 'lucide';
import {
  BoverketCatalog,
  KVARTERSMARK_CATEGORY_ORDER,
  type PlanLayersMap,
  type ProvisionEntry,
} from '../../../engine';
import { type ExtraLayerToggles } from '../../../io/draftStore';
import { classifyEntryTargetLayer, type PlanLegendItem } from '../../legend/planLegend';
import { isAdminCatalogEntry } from '../../panels/provisionPanel';

/**
 * Katalogens formuleringar kan innehålla platshållare som «[användning:text]».
 * Visa dem som ‹användning› och en formulering som bara är en platshållare
 * som «Egen formulering (‹användning›)».
 */
export function displayFormulering(f: string): string {
  const trimmed = f.trim();
  const only = /^\[([^:\]]+):[^\]]*\]$/.exec(trimmed);
  if (only) return `Egen formulering (‹${only[1]}›)`;
  return trimmed.replace(/\[([^:\]]+):[^\]]*\]/g, '‹$1›');
}

export type CatalogFilterKind = 'all' | 'anvandning' | 'egenskap' | 'linje' | 'punkt' | 'admin';
export type ProvisionGroupKind = 'anvandning' | 'egenskap' | 'admin';

export interface Step2LegendBrowserUiState {
  filterKind: CatalogFilterKind;
  searchQuery: string;
  openGroups: Set<string>;
  listScrollTop: number;
  panelScrollTop: number;
  editingItemId: string | null;
}

export function createDefaultLegendBrowserUiState(): Step2LegendBrowserUiState {
  return {
    filterKind: 'all',
    searchQuery: '',
    openGroups: new Set<string>([
      'anvandning:Kvartersmark',
      'anvandning:Allmän plats',
      'egenskap:Begränsning av markens utnyttjande',
      'egenskap:Höjd på byggnadsverk',
      'egenskap:Utnyttjandegrad',
      'egenskap:Utformning',
      'egenskap:Skydd mot störningar',
      'admin:Genomförandetid',
    ]),
    listScrollTop: 0,
    panelScrollTop: 0,
    editingItemId: null,
  };
}

export interface Step2TeckenforklaringState {
  readonly planLegend: readonly PlanLegendItem[];
  readonly planLayers: PlanLayersMap;
  readonly profileId: string;
  readonly hasPlan: boolean;
  readonly extraLayerToggles?: ExtraLayerToggles;
  readonly uiState?: Step2LegendBrowserUiState;
  readonly feedback: { readonly kind: 'ok' | 'err'; readonly message: string } | null;
}

export interface Step2TeckenforklaringCallbacks {
  readonly onAddLegendItem: (item: PlanLegendItem) => void;
  readonly onUpdateLegendItem?: (id: string, updated: PlanLegendItem) => void;
  readonly onRemoveLegendItem: (
    id: string,
    opts?: { readonly removeDrawnReferences?: boolean },
  ) => void;
  readonly onAddStarterLegend: () => void;
  readonly onExtraLayerTogglesChanged?: (next: ExtraLayerToggles) => void;
  readonly onGoToRita: () => void;
  readonly onCreateNewPlan: () => void;
}

const PRIORITY_USE_CODES = new Set([
  'B',
  'C',
  'H',
  'K',
  'E',
  'P',
  'S',
  'Z',
  'GATA',
  'PARK',
  'NATUR',
  'TORG',
  'VÄG',
  'GCVÄG',
  'W',
]);

const KVARTERSMARK_ORDER_MAP = new Map<string, number>(
  KVARTERSMARK_CATEGORY_ORDER.map((c, i) => [c.toLowerCase(), i]),
);

const ADMIN_CAT_ORDER = [
  'genomförandetid',
  'huvudmannaskap',
  'fastighetsindelningsbestämmelser',
  'fastighetsindelning',
  'upphävande av strandskydd',
  'villkor för lov',
  'villkor för startbesked',
  'utökad bygglovsplikt',
];

export function makeIcon(iconNode: Parameters<typeof createElement>[0], size = 16): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export function classifyFilterKind(entry: ProvisionEntry): ProvisionGroupKind {
  if (isAdminCatalogEntry(entry)) return 'admin';
  if (entry.bestammelsetyp === 'Användningsbestämmelse') return 'anvandning';
  return 'egenskap';
}

export function sortCategories(
  cats: string[],
  kind: ProvisionGroupKind,
): string[] {
  if (kind === 'anvandning') {
    const order = ['Kvartersmark', 'Allmän plats', 'Vattenområde'];
    return [...cats].sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      if (ia !== -1 || ib !== -1) {
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      }
      return a.localeCompare(b, 'sv');
    });
  }
  if (kind === 'admin') {
    return [...cats].sort((a, b) => {
      const ia = ADMIN_CAT_ORDER.indexOf(a.toLowerCase());
      const ib = ADMIN_CAT_ORDER.indexOf(b.toLowerCase());
      if (ia !== -1 || ib !== -1) {
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      }
      return a.localeCompare(b, 'sv');
    });
  }
  return [...cats].sort((a, b) => {
    const ia = KVARTERSMARK_ORDER_MAP.get(a.toLowerCase());
    const ib = KVARTERSMARK_ORDER_MAP.get(b.toLowerCase());
    if (ia !== undefined || ib !== undefined) {
      return (ia ?? 999) - (ib ?? 999);
    }
    return a.localeCompare(b, 'sv');
  });
}

const CANONICAL_BEGRANSNING_CODE_ORDER: Readonly<Record<string, number>> = {
  DP_KM_Eg_BegransningAvMarkensUtnyttjande_EjByggnadsverk_Prickmark: 0,
  DP_KM_Eg_BegransningAvMarkensUtnyttjande_TypByggnadsverk_Korsmark: 1,
  DP_KM_Eg_BegransningAvMarkensUtnyttjande_ByggnadsverkUnderMark_Ringmark: 2,
  DP_KM_Eg_BegransningAvMarkensUtnyttjande_EjByggnadsverk_EjByggnadsverkPrickmark: 3,
};

export function geometryBadgeLabel(entry: ProvisionEntry): string {
  const layer = classifyEntryTargetLayer(entry);
  if (layer === 'administrativ_bestammelse') {
    return (entry.geometrityp ?? '').toLowerCase().includes('yta') ? 'Admin (yta)' : 'Hela planen';
  }
  if (layer === 'egenskapslinje') return 'Linje';
  if (layer === 'egenskapspunkt') return 'Punkt';
  return 'Yta';
}

export function sortEntriesInGroup(
  entries: ProvisionEntry[],
  kind: ProvisionGroupKind,
  catalog: BoverketCatalog,
): ProvisionEntry[] {
  const paramRank = (e: ProvisionEntry): number => {
    const hasPlaceholders = catalog.extractPlaceholders(e).length > 0;
    const hasHash = e.beteckning.includes('#');
    if (!hasPlaceholders && !hasHash) return 0;
    if (!hasPlaceholders && hasHash) return 1;
    const startsWithBracket = e.bestammelseformulering.trim().startsWith('[');
    return startsWithBracket ? 3 : 2;
  };

  const canonicalRank = (e: ProvisionEntry): number => {
    const explicit = CANONICAL_BEGRANSNING_CODE_ORDER[e.bestammelsekod];
    if (explicit !== undefined) return explicit;
    const hasPlaceholders = catalog.extractPlaceholders(e).length > 0;
    const hasHash = e.beteckning.includes('#');
    if (!hasPlaceholders && !hasHash && e.symbol) return 10;
    if (!hasPlaceholders && !hasHash) return 20;
    if (!hasPlaceholders && hasHash) return 30;
    return e.bestammelseformulering.trim().startsWith('[') ? 50 : 40;
  };

  return [...entries].sort((a, b) => {
    if (kind === 'anvandning') {
      const ba = a.beteckning.replace(/#/g, '').trim();
      const bb = b.beteckning.replace(/#/g, '').trim();
      const pa = PRIORITY_USE_CODES.has(ba) ? 0 : 1;
      const pb = PRIORITY_USE_CODES.has(bb) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      if (ba !== bb) return ba.localeCompare(bb, 'sv');
      const ra = paramRank(a);
      const rb = paramRank(b);
      if (ra !== rb) return ra - rb;
      return a.bestammelseformulering.localeCompare(b.bestammelseformulering, 'sv');
    }
    const ca = canonicalRank(a);
    const cb = canonicalRank(b);
    if (ca !== cb) return ca - cb;
    return a.bestammelseformulering.localeCompare(b.bestammelseformulering, 'sv');
  });
}
