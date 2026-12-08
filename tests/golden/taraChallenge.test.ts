import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyProvisionToCell,
  BoverketCatalog,
  buildPlanBoundaryFromUseAreas,
  previewMagicFill,
  validateDetaljplan,
  type Coord2D,
  type FaceLayerName,
  type FeatureProperties,
} from '../../src/engine';
import {
  buildLeaderboardRows,
  computeTaraRecordMs,
  didBeatPreviousTaraTarget,
  evaluateTaraProgress,
  formatChallengeTime,
  formatDeltaSeconds,
  getTaraGhostStatus,
  loadTaraLeaderboard,
  renameTaraLeaderboardEntry,
  saveTaraRun,
  TARA_LEADERBOARD_STORAGE_KEY,
  type TaraLeaderboardEntry,
} from '../../src/ui/game/taraChallenge';
import {
  createTaraGrundkartaDoc,
  createTaraPlanMetadata,
  createTaraStarterGraph,
  TARA_CELL_CENTERS,
  TARA_CRS,
} from '../../src/ui/game/taraScene';
import {
  buildFeaturePropsFromLegendItem,
  createDefaultStarterLegend,
  createLegendItemFromEntry,
} from '../../src/ui/legend/planLegend';
import { DrawController } from '../../src/ui/tools/drawController';

describe('Taras utmaning — scen, spelmotor & oslagbar topplista', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    const mockLocalStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => {
        store.clear();
      },
    };
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: mockLocalStorage },
      configurable: true,
    });
  });

  it('builds synthetic Kv. Soluret grundkarta and enclosed 1-click starter cells', () => {
    const gkDoc = createTaraGrundkartaDoc();
    expect(gkDoc.layers['gk_fastighetsgranser']?.features.length).toBeGreaterThanOrEqual(4);
    expect(gkDoc.layers['gk_befintliga_byggnader']?.features.length).toBeGreaterThanOrEqual(3);
    expect(gkDoc.layers['gk_vagmittlinjer']?.features.length).toBeGreaterThanOrEqual(2);
    expect(gkDoc.layers['gk_hojdkurvor']?.features.length).toBeGreaterThanOrEqual(3);

    const graph = createTaraStarterGraph();
    const controller = new DrawController(graph, []);
    expect(controller.hasEnclosedCellsForLayer('anvandningsomrade')).toBe(true);
    expect(controller.hasEnclosedCellsForLayer('egenskapsomrade')).toBe(true);
  });

  it('completes all 6 milestones cleanly through real BoverketCatalog & validates with 0 errors', () => {
    const catalog = BoverketCatalog.load();
    const graph = createTaraStarterGraph();
    const meta = createTaraPlanMetadata();

    // Start: 0/6
    let planLayers = graph.exportToPlanProject(meta, TARA_CRS).layers;
    let progress = evaluateTaraProgress({
      activeStep: 2,
      planLegend: [],
      planLayers,
      crs: TARA_CRS,
      prevHasVisitedStep4Valid: false,
    });
    expect(progress.completedIds).toEqual([]);
    expect(progress.currentMilestone?.id).toBe('legend');

    // 1. Choose legend items: starter B/PARK/Prickmark + h₁ (16,5 m)
    const starters = createDefaultStarterLegend(catalog);
    const hEntry = catalog.getByCode('DP_KM_Eg_Hojd_HogstaHojd_Nockhojd');
    expect(hEntry).not.toBeNull();
    const specs = catalog.extractPlaceholders(hEntry!);
    const hParams: Record<string, string> = {};
    if (specs.length > 0) hParams[specs[0].raw] = '16,5';
    const hItem = createLegendItemFromEntry(hEntry!, catalog, hParams, 1);
    const legend = [...starters, hItem];

    progress = evaluateTaraProgress({
      activeStep: 2,
      planLegend: legend,
      planLayers,
      crs: TARA_CRS,
      prevHasVisitedStep4Valid: progress.hasVisitedStep4Valid,
    });
    expect(progress.completedIds).toEqual(['legend']);
    expect(progress.currentMilestone?.id).toBe('uses');

    // 2. Stamp B & PARK in 1 click each
    const bItem = legend.find((i) => i.beteckning === 'B')!;
    const parkItem = legend.find((i) => i.beteckning === 'PARK')!;
    const prickItem = legend.find((i) => i.symbolTyp === 'prickmark')!;
    expect(bItem).toBeDefined();
    expect(parkItem).toBeDefined();
    expect(prickItem).toBeDefined();

    const stampAt = (
      pt: Coord2D,
      layer: FaceLayerName,
      props: FeatureProperties,
    ) => {
      const preview = previewMagicFill(graph, pt, layer);
      expect(preview.ok).toBe(true);
      if (!preview.ok) throw new Error(preview.reason);
      return applyProvisionToCell(graph, layer, preview.outer, preview.holes, props);
    };

    const stampB = stampAt(
      TARA_CELL_CENTERS.residential,
      'anvandningsomrade',
      buildFeaturePropsFromLegendItem(bItem),
    );
    expect(stampB.ok).toBe(true);

    const stampPark = stampAt(
      TARA_CELL_CENTERS.park,
      'anvandningsomrade',
      buildFeaturePropsFromLegendItem(parkItem),
    );
    expect(stampPark.ok).toBe(true);

    planLayers = graph.exportToPlanProject(meta, TARA_CRS).layers;
    progress = evaluateTaraProgress({
      activeStep: 3,
      planLegend: legend,
      planLayers,
      crs: TARA_CRS,
      prevHasVisitedStep4Valid: progress.hasVisitedStep4Valid,
    });
    expect(progress.completedIds).toEqual(['legend', 'uses']);
    expect(progress.currentMilestone?.id).toBe('properties');

    // 3. Stamp Prickmark on setback strip and h₁ on buildable zone
    const stampPrick = stampAt(
      TARA_CELL_CENTERS.setback,
      'egenskapsomrade',
      buildFeaturePropsFromLegendItem(prickItem),
    );
    expect(stampPrick.ok).toBe(true);

    const stampH = stampAt(
      TARA_CELL_CENTERS.buildable,
      'egenskapsomrade',
      buildFeaturePropsFromLegendItem(hItem),
    );
    expect(stampH.ok).toBe(true);

    planLayers = graph.exportToPlanProject(meta, TARA_CRS).layers;
    progress = evaluateTaraProgress({
      activeStep: 3,
      planLegend: legend,
      planLayers,
      crs: TARA_CRS,
      prevHasVisitedStep4Valid: progress.hasVisitedStep4Valid,
    });
    expect(progress.completedIds).toEqual(['legend', 'uses', 'properties']);
    expect(progress.currentMilestone?.id).toBe('boundary');

    // 4. 1-click plan boundary around drawn uses
    const boundaryRes = buildPlanBoundaryFromUseAreas(graph);
    expect(boundaryRes.ok).toBe(true);

    planLayers = graph.exportToPlanProject(meta, TARA_CRS).layers;
    const report = validateDetaljplan(planLayers, TARA_CRS, 'tara_utmaning.gpkg');
    expect(report.error_count).toBe(0);

    progress = evaluateTaraProgress({
      activeStep: 3,
      planLegend: legend,
      planLayers,
      crs: TARA_CRS,
      prevHasVisitedStep4Valid: progress.hasVisitedStep4Valid,
    });
    expect(progress.completedIds).toEqual(['legend', 'uses', 'properties', 'boundary']);
    expect(progress.currentMilestone?.id).toBe('validate');

    // 5. Visit Step 4 Granska -> validates 0 errors
    progress = evaluateTaraProgress({
      activeStep: 4,
      planLegend: legend,
      planLayers,
      crs: TARA_CRS,
      prevHasVisitedStep4Valid: progress.hasVisitedStep4Valid,
    });
    expect(progress.completedIds).toEqual([
      'legend',
      'uses',
      'properties',
      'boundary',
      'validate',
    ]);
    expect(progress.hasVisitedStep4Valid).toBe(true);
    expect(progress.currentMilestone?.id).toBe('sheet');

    // 6. Visit Step 5 Blad -> finish!
    progress = evaluateTaraProgress({
      activeStep: 5,
      planLegend: legend,
      planLayers,
      crs: TARA_CRS,
      prevHasVisitedStep4Valid: progress.hasVisitedStep4Valid,
    });
    expect(progress.allDone).toBe(true);
    expect(progress.completedIds).toHaveLength(6);
  });

  it('always keeps Tara #1 and 0,3 s faster even when the player beats her old time', () => {
    expect(computeTaraRecordMs(45200)).toBe(44900);
    expect(computeTaraRecordMs(250)).toBe(125);
    expect(computeTaraRecordMs(10)).toBe(5);
    expect(computeTaraRecordMs(10)).toBeLessThan(10);

    const first = saveTaraRun(45200, 'Joel');
    let rows = buildLeaderboardRows(first.entries, first.entry.id);
    expect(rows[0].name).toBe('Tara');
    expect(rows[0].rank).toBe(1);
    expect(rows[0].timeMs).toBe(44900);
    expect(rows[1].rank).toBe(2);
    expect(rows[1].name).toBe('Joel');
    expect(rows[1].deltaMs).toBe(300);

    // Next run beats Tara's old 44900 ms record!
    expect(didBeatPreviousTaraTarget(42100, 45200)).toBe(true);
    const second = saveTaraRun(42100, 'Anna');
    rows = buildLeaderboardRows(second.entries, second.entry.id);
    expect(rows[0].name).toBe('Tara');
    expect(rows[0].timeMs).toBe(41800);
    expect(rows[1].name).toBe('Anna');
    expect(rows[1].timeMs).toBe(42100);
    expect(rows[1].deltaMs).toBe(300);

    // Rename & reload persistence check
    const renamed: TaraLeaderboardEntry[] = renameTaraLeaderboardEntry(second.entry.id, 'Anna B');
    const reloaded = loadTaraLeaderboard();
    expect(reloaded.find((r) => r.id === second.entry.id)?.name).toBe('Anna B');
    expect(renamed.length).toBe(2);
    expect(
      globalThis.window.localStorage.getItem(TARA_LEADERBOARD_STORAGE_KEY),
    ).toContain('Anna B');
  });

  it('formats Swedish decimal times and rotates playful ghost status messages', () => {
    expect(formatChallengeTime(0)).toBe('00:00,0');
    expect(formatChallengeTime(84340)).toBe('01:24,3');
    expect(formatDeltaSeconds(300)).toBe('0,3 s');

    expect(getTaraGhostStatus(500, 0).text).toContain('katalogen');
    expect(getTaraGhostStatus(6000, 1).text).toContain('kaffekoppen');
    expect(getTaraGhostStatus(13500, 4).text).toContain('0 fel');
    expect(getTaraGhostStatus(25000, 2).text.length).toBeGreaterThan(10);
  });
});
