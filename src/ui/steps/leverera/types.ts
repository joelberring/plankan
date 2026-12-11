import { createElement } from 'lucide';
import type {
  ActivePlanProvision,
  IllustrationStudioDocument,
  NgpReadinessReport,
  PlanMetadata,
  PlanSection,
  SectionLineDef,
  SheetDisplayOptions,
  SheetLayoutConfig,
} from '../../../engine';
import type { SolstudieOverridesRecord } from '../../../io/draftStore';
import type { GpkgDocument } from '../../../io/gpkg';
import type { LabelPositionOverrides } from '../../../render/mapView';
import type { GrundkartaLayerState } from '../../panels/layerPanel';

export interface PlanbeskrivningUiState {
  readonly sections: readonly PlanSection[];
  readonly sourceDocxBytes: Uint8Array | null;
  readonly sourceFileName: string | null;
  readonly readinessReport: NgpReadinessReport | null;
  readonly docMeta?: Record<string, unknown> | null;
}

export interface DeliveryAttachmentSelection {
  readonly sections?: boolean;
  readonly illustrationStudio?: boolean;
  readonly keyFigures?: boolean;
  readonly dxf?: boolean;
  readonly samradsvy?: boolean;
  readonly planbeskrivning?: boolean;
}

export interface Step5State {
  readonly planDoc: GpkgDocument | null;
  readonly planFileName: string | null;
  readonly crs?: string;
  readonly grundkartaDoc?: GpkgDocument | null;
  readonly grundkartaFileName: string | null;
  readonly grundkartaLayers: readonly GrundkartaLayerState[];
  readonly sheetConfig: SheetLayoutConfig;
  readonly displayOptions: SheetDisplayOptions;
  readonly illustrationStyleId: string;
  readonly illustrationStudio?: IllustrationStudioDocument | null;
  readonly volumeStyleId: string;
  readonly volumeCameraPreset?: string;
  readonly solstudieDates: readonly string[];
  readonly solstudieHours: readonly (number | string)[];
  readonly solstudieOverrides: SolstudieOverridesRecord;
  readonly labelPositions?: LabelPositionOverrides;
  readonly sectionLines?: readonly SectionLineDef[];
  readonly activeSectionId?: string | null;
  readonly planbeskrivningState?: PlanbeskrivningUiState | null;
  readonly attachments?: DeliveryAttachmentSelection;
  readonly feedback: { kind: 'ok' | 'err'; message: string } | null;
}

export interface Step5Callbacks {
  onGoToGranska: () => void;
  onGoToTeckenforklaring?: () => void;
  onGoToRita?: () => void;
  onGoToUnderlag?: () => void;
  onFeedback: (feedback: { kind: 'ok' | 'err'; message: string } | null) => void;
  onPlanSaved?: (fileName: string, savedBytes: Uint8Array) => void;
  onPlanbeskrivningChanged?: (next: PlanbeskrivningUiState | null) => void;
}

export type MakeActionBtnFn = (
  label: string,
  testId: string,
  primary: boolean,
  iconNode: Parameters<typeof createElement>[0],
  onClick: (btn: HTMLButtonElement) => Promise<string>,
  small?: boolean,
) => HTMLButtonElement;

export function navigateToStep(stepNum: 1 | 2 | 3 | 4, cb?: () => void): void {
  if (cb) {
    cb();
    return;
  }
  if (typeof document !== 'undefined') {
    document.querySelector<HTMLButtonElement>(`.pv-step-btn[data-step="${stepNum}"]`)?.click();
  }
}

export function makeShortcutBtn(
  label: string,
  testId: string,
  onClick: () => void,
): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pv-btn pv-btn-sm';
  btn.setAttribute('data-testid', testId);
  btn.textContent = label;
  btn.addEventListener('click', onClick);
  return btn;
}

export function makeLevereraIcon(iconNode: Parameters<typeof createElement>[0]): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', '16');
  el.setAttribute('height', '16');
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export function sanitizeBaseName(raw: string | null | undefined, fallback: string): string {
  const cleaned = String(raw ?? '')
    .replace(/\.(gpkg|geojson|pdf|png|zip|docx|dxf|html)$/i, '')
    .trim()
    .replace(/[^\w\-åäöÅÄÖ]+/g, '_');
  return cleaned || fallback;
}

export function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[åä]/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'sektion';
}

export function dataUrlToBytes(dataUrl: string): Uint8Array {
  const idx = dataUrl.indexOf(',');
  const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function provisionDisplayLabel(prov: ActivePlanProvision): string {
  const code = prov.beteckning || prov.symbolTyp || prov.bestammelsekod || prov.kategori || 'Bestämmelse';
  const shortForm =
    prov.formulering.length > 56 ? `${prov.formulering.slice(0, 56)}…` : prov.formulering;
  return `${code} — ${shortForm}`;
}

export type { PlanMetadata };
