import {
  inferEgenskapSymbol,
  validateDetaljplan,
  type FeatureProperties,
  type PlanLayersMap,
  type PropertyScalar,
} from '../../engine';
import type { PlanLegendItem } from '../legend/planLegend';

export type TaraMilestoneId =
  | 'legend'
  | 'uses'
  | 'properties'
  | 'boundary'
  | 'validate'
  | 'sheet';

export type TaraTargetStep = 2 | 3 | 4 | 5;

export interface TaraMilestoneDef {
  readonly id: TaraMilestoneId;
  readonly index: number;
  readonly title: string;
  readonly targetStep: TaraTargetStep;
  readonly targetStepLabel: string;
  readonly instruction: string;
  readonly tip: string;
}

export const TARA_MILESTONES: readonly TaraMilestoneDef[] = [
  {
    id: 'legend',
    index: 0,
    title: 'Välj bestämmelser',
    targetStep: 2,
    targetStepLabel: '2 Teckenförklaring',
    instruction: 'Välj B, PARK, Prickmark och en nockhöjd (t.ex. h₁) i teckenförklaringen.',
    tip: 'Klicka «Lägg till vanliga bestämmelser» och sök sedan på «nockhöjd» (fyll t.ex. i 16,5 m).',
  },
  {
    id: 'uses',
    index: 1,
    title: 'Stämpla B och PARK',
    targetStep: 3,
    targetStepLabel: '3 Rita plan',
    instruction: 'Välj B och klicka i västra kvarteret. Välj sedan PARK och klicka till höger.',
    tip: 'Klicka på B i teckenförklaringen till höger och klicka i västra kvarteret. Klicka sedan på PARK och klicka till höger.',
  },
  {
    id: 'properties',
    index: 2,
    title: 'Stapla Prickmark & h₁',
    targetStep: 3,
    targetStepLabel: '3 Rita plan',
    instruction: 'Lägg Prickmark på södra remsan och stapla höjdbestämmelsen h₁ på byggytan.',
    tip: 'Välj Prickmark och klicka i den smala remsan mot Solursgatan. Välj sedan h₁ och klicka i byggytan ovanför.',
  },
  {
    id: 'boundary',
    index: 3,
    title: 'Skapa plangräns',
    targetStep: 3,
    targetStepLabel: '3 Rita plan',
    instruction: 'Rama in kvarteret med plangräns (1 klick).',
    tip: 'Klicka på «Skapa plangräns runt ritade ytor» överst i teckenförklaringspanelen till höger.',
  },
  {
    id: 'validate',
    index: 4,
    title: 'Granska (0 fel)',
    targetStep: 4,
    targetStepLabel: '4 Granska',
    instruction: 'Öppna «4 Granska» och verifiera att planen har 0 fel.',
    tip: 'Öppna «4 Granska» i toppmenyn och kontrollera att detaljplanen har 0 fel.',
  },
  {
    id: 'sheet',
    index: 5,
    title: 'Visa färdigt blad',
    targetStep: 5,
    targetStepLabel: '5 Blad',
    instruction: 'Öppna «5 Blad» för att se din färdiga plankarta och gå i mål!',
    tip: 'Öppna «5 Blad» i toppmenyn för att se din färdiga plankarta och gå i mål!',
  },
];

export interface TaraProgressInput {
  readonly activeStep: 1 | 2 | 3 | 4 | 5 | 6;
  readonly planLegend: readonly PlanLegendItem[];
  readonly planLayers: PlanLayersMap;
  readonly crs: string;
  readonly prevHasVisitedStep4Valid: boolean;
}

export interface TaraProgressState {
  readonly completedIds: readonly TaraMilestoneId[];
  readonly currentMilestone: TaraMilestoneDef | null;
  readonly currentMilestoneIndex: number;
  readonly hasVisitedStep4Valid: boolean;
  readonly errorCount: number | null;
  readonly allDone: boolean;
}

export interface TaraGhostStatus {
  readonly milestoneIndex: number;
  readonly text: string;
}

export interface TaraLeaderboardEntry {
  readonly id: string;
  readonly name: string;
  readonly timeMs: number;
  readonly dateIso: string;
}

export interface TaraLeaderboardRow {
  readonly rank: number;
  readonly id: string;
  readonly name: string;
  readonly timeMs: number;
  readonly deltaMs: number | null;
  readonly isTara: boolean;
  readonly isLatestRun: boolean;
  readonly badge: string | null;
}

export const TARA_LEADERBOARD_STORAGE_KEY = 'plankan_tara_leaderboard_v1';
const MAX_STORED_RUNS = 15;
const TARA_MARGIN_MS = 300;

function strVal(v: PropertyScalar | undefined): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

function isResidentialCode(beteckning: string, kod: string): boolean {
  const clean = beteckning.replace(/#/g, '').trim();
  return /^B([₀-₉0-9]|$)/.test(clean) || /^DP_KM_B/i.test(kod);
}

function isPublicPlace(
  anvandningsform: string,
  beteckning: string,
  kod: string,
): boolean {
  if (anvandningsform === 'Allmän plats') return true;
  if (/^DP_AP_/i.test(kod)) return true;
  const clean = beteckning.replace(/#/g, '').trim().toUpperCase();
  return (
    clean === 'PARK' ||
    clean === 'GATA' ||
    clean === 'NATUR' ||
    clean === 'TORG' ||
    clean === 'VATTEN'
  );
}

function isHeightProvision(
  beteckning: string,
  kod: string,
  kategori: string,
  formulering: string,
): boolean {
  const clean = beteckning.replace(/#/g, '').trim();
  if (/^[hH]([₀-₉0-9]|$)/.test(clean)) return true;
  if (/Hojd|Nockhojd|Byggnadshojd|Totalhojd/i.test(kod)) return true;
  const catLow = kategori.toLowerCase();
  if (catLow.includes('höjd')) return true;
  const formLow = formulering.toLowerCase();
  return formLow.includes('nockhöjd') || formLow.includes('byggnadshöjd') || formLow.includes('totalhöjd');
}

function isPrickmarkProps(props: FeatureProperties): boolean {
  return inferEgenskapSymbol(props) === 'prickmark';
}

function hasRequiredLegendItems(planLegend: readonly PlanLegendItem[]): boolean {
  let hasB = false;
  let hasPublic = false;
  let hasPrick = false;
  let hasHeight = false;

  for (const item of planLegend) {
    if (item.targetLayer === 'anvandningsomrade') {
      if (isResidentialCode(item.beteckning, item.bestammelsekod)) {
        hasB = true;
      }
      if (
        isPublicPlace(
          item.anvandningsform ?? '',
          item.beteckning,
          item.bestammelsekod,
        )
      ) {
        hasPublic = true;
      }
    } else if (item.targetLayer === 'egenskapsomrade') {
      const sym = inferEgenskapSymbol({
        symbol_typ: item.symbolTyp,
        bestammelsekod: item.bestammelsekod,
        formulering: item.formulering,
        kategori: item.kategori,
        beteckning: item.beteckning,
      });
      if (sym === 'prickmark') {
        hasPrick = true;
      }
      if (
        isHeightProvision(
          item.beteckning,
          item.bestammelsekod,
          item.kategori,
          item.formulering,
        )
      ) {
        hasHeight = true;
      }
    }
  }
  return hasB && hasPublic && hasPrick && hasHeight;
}

function hasRequiredUsePolygons(planLayers: PlanLayersMap): boolean {
  let hasB = false;
  let hasPublic = false;
  for (const feat of planLayers.anvandningsomrade) {
    if (!feat.geometry) continue;
    const bet = strVal(feat.properties['beteckning']);
    const secBet = strVal(feat.properties['sekundar_anvandning']);
    const kod = strVal(feat.properties['bestammelsekod']);
    const form = strVal(feat.properties['anvandningsform']);
    if (isResidentialCode(bet, kod) || isResidentialCode(secBet, '')) {
      hasB = true;
    }
    if (isPublicPlace(form, bet, kod) || isPublicPlace('', secBet, '')) {
      hasPublic = true;
    }
  }
  return hasB && hasPublic;
}

function hasRequiredPropertyPolygons(planLayers: PlanLayersMap): boolean {
  let hasPrick = false;
  let hasHeight = false;
  for (const feat of planLayers.egenskapsomrade) {
    if (!feat.geometry) continue;
    if (isPrickmarkProps(feat.properties)) {
      hasPrick = true;
    }
    if (
      isHeightProvision(
        strVal(feat.properties['beteckning']),
        strVal(feat.properties['bestammelsekod']),
        strVal(feat.properties['kategori']),
        strVal(feat.properties['formulering']),
      )
    ) {
      hasHeight = true;
    }
  }
  return hasPrick && hasHeight;
}

export function evaluateTaraProgress(input: TaraProgressInput): TaraProgressState {
  const legendDone = hasRequiredLegendItems(input.planLegend);
  const usesDone = hasRequiredUsePolygons(input.planLayers);
  const propsDone = hasRequiredPropertyPolygons(input.planLayers);
  const boundaryDone = input.planLayers.planomrade.some((f) => f.geometry !== null);

  const rawDone: Record<TaraMilestoneId, boolean> = {
    legend: legendDone,
    uses: usesDone,
    properties: propsDone,
    boundary: boundaryDone,
    validate: false,
    sheet: false,
  };

  const drawingReady = legendDone && usesDone && propsDone && boundaryDone;
  let errorCount: number | null = null;
  let hasVisitedStep4Valid = input.prevHasVisitedStep4Valid;

  if (drawingReady) {
    const report = validateDetaljplan(
      input.planLayers,
      input.crs,
      'tara_utmaning.gpkg',
    );
    errorCount = report.error_count;
    if (input.activeStep === 4 && errorCount === 0) {
      hasVisitedStep4Valid = true;
    }
    if (hasVisitedStep4Valid && errorCount === 0) {
      rawDone.validate = true;
      if (input.activeStep === 5) {
        rawDone.sheet = true;
      }
    }
  } else {
    hasVisitedStep4Valid = false;
  }

  const completedIds: TaraMilestoneId[] = [];
  for (const m of TARA_MILESTONES) {
    if (rawDone[m.id]) {
      completedIds.push(m.id);
    }
  }

  let firstIncompleteIdx = -1;
  for (let i = 0; i < TARA_MILESTONES.length; i += 1) {
    if (!rawDone[TARA_MILESTONES[i].id]) {
      firstIncompleteIdx = i;
      break;
    }
  }

  const allDone = firstIncompleteIdx === -1;
  return {
    completedIds,
    currentMilestone: allDone ? null : TARA_MILESTONES[firstIncompleteIdx],
    currentMilestoneIndex: allDone ? TARA_MILESTONES.length : firstIncompleteIdx,
    hasVisitedStep4Valid,
    errorCount,
    allDone,
  };
}

export function formatChallengeTime(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  const tenthsTotal = Math.floor(safeMs / 100);
  const tenths = tenthsTotal % 10;
  const totalSec = Math.floor(tenthsTotal / 10);
  const secs = totalSec % 60;
  const mins = Math.floor(totalSec / 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${tenths}`;
}

export function formatDeltaSeconds(deltaMs: number): string {
  const tenths = Math.max(1, Math.round(Math.abs(deltaMs) / 100));
  const whole = Math.floor(tenths / 10);
  const dec = tenths % 10;
  return `${whole},${dec} s`;
}

const FIKARUM_COMMENTS: readonly string[] = [
  'Tara är redan i mål och har bryggt nytt kaffe.',
  'Tara frågar om du vill ha en kanelbulle när du är klar.',
  'Ingen stress — Tara hälsar att din prickmark ser riktigt skarp ut!',
  'Tara har redan skickat ut sin plan på samråd…',
];

export function getTaraGhostStatus(
  elapsedMs: number,
  _playerMilestoneIndex: number,
): TaraGhostStatus {
  const sec = Math.max(0, elapsedMs / 1000);
  if (sec < 2.4) {
    return { milestoneIndex: 0, text: 'Tara öppnar katalogen…' };
  }
  if (sec < 5.1) {
    return {
      milestoneIndex: 1,
      text: 'Tara har redan valt hela teckenförklaringen utantill. (00:02,4)',
    };
  }
  if (sec < 8.6) {
    return {
      milestoneIndex: 2,
      text: 'Tara lade ut B och PARK utan att ens släppa kaffekoppen. (00:05,1)',
    };
  }
  if (sec < 10.2) {
    return {
      milestoneIndex: 3,
      text: 'Tara satte prickmark och nockhöjd med en hand. (00:08,6)',
    };
  }
  if (sec < 12.8) {
    return {
      milestoneIndex: 4,
      text: 'Tara klickade plangräns innan skärmen hann blinka. (00:10,2)',
    };
  }
  if (sec < 14.5) {
    return {
      milestoneIndex: 5,
      text: 'Tara fick 0 fel på första försöket — inte ens en varning! (00:12,8)',
    };
  }
  const slot = Math.floor((sec - 14.5) / 15) % FIKARUM_COMMENTS.length;
  return {
    milestoneIndex: 6,
    text: FIKARUM_COMMENTS[slot],
  };
}

export function computeTaraRecordMs(bestHumanMs: number): number {
  const safe = Math.max(1, Math.round(bestHumanMs));
  if (safe > TARA_MARGIN_MS) {
    return safe - TARA_MARGIN_MS;
  }
  return Math.max(1, Math.floor(safe * 0.5));
}

export function getBestHumanTimeMs(entries: readonly TaraLeaderboardEntry[]): number | null {
  if (entries.length === 0) return null;
  let best = Infinity;
  for (const e of entries) {
    if (Number.isFinite(e.timeMs) && e.timeMs > 0 && e.timeMs < best) {
      best = e.timeMs;
    }
  }
  return Number.isFinite(best) ? best : null;
}

export function didBeatPreviousTaraTarget(
  newTimeMs: number,
  previousBestHumanMs: number | null,
): boolean {
  if (previousBestHumanMs === null) return false;
  const previousTaraMs = computeTaraRecordMs(previousBestHumanMs);
  return newTimeMs <= previousTaraMs;
}

export function loadTaraLeaderboard(): TaraLeaderboardEntry[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(TARA_LEADERBOARD_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const valid: TaraLeaderboardEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (
        typeof obj.id === 'string' &&
        typeof obj.name === 'string' &&
        typeof obj.timeMs === 'number' &&
        Number.isFinite(obj.timeMs) &&
        obj.timeMs > 0 &&
        typeof obj.dateIso === 'string'
      ) {
        valid.push({
          id: obj.id,
          name: obj.name.trim() || 'Anonym planritare',
          timeMs: Math.round(obj.timeMs),
          dateIso: obj.dateIso,
        });
      }
    }
    valid.sort((a, b) => a.timeMs - b.timeMs);
    return valid.slice(0, MAX_STORED_RUNS);
  } catch {
    return [];
  }
}

function writeTaraLeaderboard(entries: readonly TaraLeaderboardEntry[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(
      TARA_LEADERBOARD_STORAGE_KEY,
      JSON.stringify(entries.slice(0, MAX_STORED_RUNS)),
    );
  } catch {
    // Ignore storage restrictions
  }
}

export function saveTaraRun(
  timeMs: number,
  name = 'Du',
): { readonly entry: TaraLeaderboardEntry; readonly entries: TaraLeaderboardEntry[] } {
  const safeTime = Math.max(100, Math.round(timeMs));
  const id =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `tara-run-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const entry: TaraLeaderboardEntry = {
    id,
    name: name.trim() || 'Du',
    timeMs: safeTime,
    dateIso: new Date().toISOString(),
  };
  const next = [...loadTaraLeaderboard(), entry]
    .sort((a, b) => a.timeMs - b.timeMs)
    .slice(0, MAX_STORED_RUNS);
  writeTaraLeaderboard(next);
  return { entry, entries: next };
}

export function renameTaraLeaderboardEntry(
  runId: string,
  newName: string,
): TaraLeaderboardEntry[] {
  const clean = newName.trim() || 'Du';
  const current = loadTaraLeaderboard();
  const next = current.map((e) => (e.id === runId ? { ...e, name: clean } : e));
  writeTaraLeaderboard(next);
  return next;
}

export function buildLeaderboardRows(
  entries: readonly TaraLeaderboardEntry[],
  latestRunId?: string | null,
): TaraLeaderboardRow[] {
  const sorted = [...entries].sort((a, b) => a.timeMs - b.timeMs);
  const bestHuman = getBestHumanTimeMs(sorted);
  if (bestHuman === null) {
    return [
      {
        rank: 1,
        id: 'tara-record',
        name: 'Tara',
        timeMs: 12800,
        deltaMs: null,
        isTara: true,
        isLatestRun: false,
        badge: 'Obesegrad',
      },
    ];
  }

  const taraTime = computeTaraRecordMs(bestHuman);
  const rows: TaraLeaderboardRow[] = [
    {
      rank: 1,
      id: 'tara-record',
      name: 'Tara',
      timeMs: taraTime,
      deltaMs: null,
      isTara: true,
      isLatestRun: false,
      badge: 'Obesegrad',
    },
  ];

  for (let i = 0; i < sorted.length; i += 1) {
    const e = sorted[i];
    rows.push({
      rank: i + 2,
      id: e.id,
      name: e.name,
      timeMs: e.timeMs,
      deltaMs: e.timeMs - taraTime,
      isTara: false,
      isLatestRun: Boolean(latestRunId && e.id === latestRunId),
      badge: null,
    });
  }
  return rows;
}
