import {
  BoverketCatalog,
  toSubscript,
  type FeatureProperties,
  type PlanMetadata,
  type ProvisionEntry,
} from '../../../engine';
import type { DrawController } from '../../tools/drawController';

export interface ProvisionPanelCallbacks {
  onGraphMutated: () => void;
  onMetadataChanged: (patch: Partial<PlanMetadata>) => void;
}

export interface ProvisionPanelState {
  chosenEntry: ProvisionEntry | null;
  searchQuery: string;
  typeFilter: string;
  lastAssignError: string | null;
}

export interface ProvisionPanelContext {
  readonly controller: DrawController;
  readonly catalog: BoverketCatalog;
  readonly metadata: PlanMetadata | null;
  readonly callbacks: ProvisionPanelCallbacks;
  readonly collapsedSections?: Set<string>;
  readonly state: ProvisionPanelState;
  renderCatalogResults: () => void;
}

const ADMIN_CATEGORIES = new Set<string>([
  'genomförandetid',
  'huvudmannaskap',
  'fastighetsindelningsbestämmelser',
  'fastighetsindelning',
  'upphävande av strandskydd',
  'villkor för lov',
  'villkor för startbesked',
  'utökad bygglovsplikt',
  'administrativa bestämmelser',
]);

export function isAdminCatalogEntry(entry: ProvisionEntry): boolean {
  if (entry.bestammelsetyp === 'Administrativ bestämmelse') return true;
  if (entry.beteckning.trim().startsWith('a')) return true;
  if (ADMIN_CATEGORIES.has(entry.kategori.trim().toLowerCase())) return true;
  return false;
}

export const USE_PRESETS: ReadonlyArray<{
  readonly label: string;
  readonly kod: string;
  readonly uuid: string;
}> = [
  { label: 'B (Bostäder)', kod: 'DP_KM_B2', uuid: 'f9e056a6-cda8-4b92-a15d-dc70d61dfa36' },
  { label: 'C (Centrum)', kod: 'DP_KM_C2', uuid: '5df5c910-50b0-4b57-80a4-d139115c3b73' },
  { label: 'GATA', kod: 'DP_AP_Gata', uuid: '7f46c19a-343d-433e-9ff8-59679eed36d8' },
  { label: 'PARK', kod: 'DP_AP_Park', uuid: '72d5f850-eae5-4cdc-afff-6bf8e1042d52' },
  { label: 'NATUR', kod: 'DP_AP_Natur', uuid: '494ba693-e059-4557-8004-2a5363ea0804' },
];

export function createUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

export function formatCatalogBeteckning(beteckning: string, index?: number | null): string {
  if (!beteckning) return '';
  if (index !== undefined && index !== null && Number.isFinite(index) && index >= 0) {
    return beteckning.replace(/#/g, toSubscript(String(Math.trunc(index))));
  }
  return beteckning.replace(/#/g, '');
}

export function propText(p: FeatureProperties, key: string): string {
  const v = p[key];
  return v === null || v === undefined ? '' : String(v);
}

export function findNextSubscriptIndex(controller: DrawController, basePrefix: string): number {
  let count = 0;
  for (const f of controller.graph.faces.values()) {
    const b = propText(f.properties, 'beteckning');
    if (b.startsWith(basePrefix)) count += 1;
  }
  for (const e of controller.graph.edges.values()) {
    const b = propText(e.properties, 'beteckning');
    if (b.startsWith(basePrefix)) count += 1;
  }
  for (const af of controller.graph.adminFeatures.values()) {
    const b = propText(af.properties, 'beteckning');
    if (b.startsWith(basePrefix)) count += 1;
  }
  return count + 1;
}
