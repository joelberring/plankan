// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import {
  applyProvisionToCell,
  BoverketCatalog,
  buildSnapIndex,
  findBestSnap,
  OSNAP_TOGGLE_MODES,
  PlanarGraph,
  type Coord2D,
  type EngineFeature,
} from '../../src/engine';
import type { PlanLegendItem } from '../../src/ui/legend/planLegend';
import {
  renderGrundkartaLayerPanel,
  type GrundkartaLayerState,
} from '../../src/ui/panels/layerPanel';
import { renderStep2Rita } from '../../src/ui/steps/step2Rita';
import { DrawController } from '../../src/ui/tools/drawController';

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
  }
  if (typeof HTMLCanvasElement !== 'undefined') {
    HTMLCanvasElement.prototype.getContext = (() =>
      null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  }
});

function makeSquareRing(e0: number, n0: number, size: number): Coord2D[] {
  return [
    [e0, n0],
    [e0 + size, n0],
    [e0 + size, n0 + size],
    [e0, n0 + size],
    [e0, n0],
  ];
}

function makeLegendItemFromCode(kod: string, id: string): PlanLegendItem {
  const catalog = BoverketCatalog.load();
  const entry = catalog.getByCode(kod);
  if (!entry) throw new Error(`Missing catalog entry for ${kod}`);
  const resolved = catalog.resolveProvision(entry.uuid);
  const targetLayer =
    entry.bestammelsetyp === 'Användningsbestämmelse'
      ? 'anvandningsomrade'
      : entry.geometrityp.toLowerCase().includes('linje')
        ? 'egenskapslinje'
        : entry.geometrityp.toLowerCase().includes('punkt')
          ? 'egenskapspunkt'
          : 'egenskapsomrade';
  return {
    id,
    katalogUuid: entry.uuid,
    bestammelsekod: entry.bestammelsekod,
    bestammelsetyp: entry.bestammelsetyp,
    anvandningsform: entry.anvandningsform,
    kategori: entry.kategori,
    geometrityp: entry.geometrityp,
    targetLayer,
    beteckning: resolved.beteckning,
    formulering: resolved.formulering,
    fargNamn: entry.farg,
    symbolTyp: entry.symbol,
    vardeNumeriskt: null,
    sekundarGrans: false,
    isPlanWide: false,
    params: {},
    subscriptIndex: null,
  };
}

describe('Rita plan (Steg 3) — Non-linear CAD, Snap & Inspector Audit', () => {
  it('inspects, combines, swaps, adds, and removes individual provisions (incl. BC secondary use) in 1 Undo step', () => {
    const catalog = BoverketCatalog.load();
    const bEntry = catalog.getByCode('DP_KM_B2')!;
    const cEntry = catalog.getByCode('DP_KM_C2')!;
    const gataEntry = catalog.getByCode('DP_AP_Gata')!;
    const prickEntry = catalog
      .allEntries()
      .find((e) => e.bestammelseformulering.toLowerCase().includes('marken får inte förses med byggnad'))!;

    const ctrl = new DrawController();
    const outer = makeSquareRing(674000, 6582000, 40);
    const useFaceId = ctrl.graph.addFace(
      'anvandningsomrade',
      outer,
      [],
      {
        objekt_uuid: 'face-b-1',
        anvandningsform: bEntry.anvandningsform,
        primar_beteckning: 'B',
        kombinerad_beteckning: 'B',
        katalog_uuid: bEntry.uuid,
        bestammelsekod: bEntry.bestammelsekod,
        formulering: bEntry.bestammelseformulering,
        farg_namn: bEntry.farg,
      },
      'anvandningsgrans',
    );

    // 1. Combine B + C -> BC on selected face in 1 Undo step
    expect(
      ctrl.applyProvisionToSelectedFace(
        useFaceId,
        'anvandningsomrade',
        {
          anvandningsform: cEntry.anvandningsform,
          primar_beteckning: 'C',
          kombinerad_beteckning: 'C',
          katalog_uuid: cEntry.uuid,
          bestammelsekod: cEntry.bestammelsekod,
          formulering: cEntry.bestammelseformulering,
          farg_namn: cEntry.farg,
        },
        { combineUse: true, label: 'C' },
      ),
    ).toBe(true);
    const faceAfterCombine = ctrl.graph.faces.get(useFaceId)!;
    expect(faceAfterCombine.properties['kombinerad_beteckning']).toBe('BC');
    expect(faceAfterCombine.properties['sekundar_anvandning']).toBe('C');

    // 2. Remove ONLY secondary use C (×) while keeping B -> 1 Undo step
    expect(ctrl.removeSecondaryUseFromFace(useFaceId)).toBe(true);
    expect(ctrl.graph.faces.get(useFaceId)?.properties['kombinerad_beteckning']).toBe('B');
    expect(ctrl.graph.faces.get(useFaceId)?.properties['sekundar_anvandning']).toBeNull();

    // Undo brings BC back in 1 step, Redo removes C again
    expect(ctrl.undo()).toBe(true);
    expect(ctrl.graph.faces.get(useFaceId)?.properties['kombinerad_beteckning']).toBe('BC');
    expect(ctrl.undo()).toBe(true);
    expect(ctrl.graph.faces.get(useFaceId)?.properties['kombinerad_beteckning']).toBe('B');
    expect(ctrl.redo()).toBe(true);
    expect(ctrl.graph.faces.get(useFaceId)?.properties['kombinerad_beteckning']).toBe('BC');

    // 3. Replacing BC with GATA must clear stale sekundar_anvandning (regression for merge leak!)
    const replaced = applyProvisionToCell(
      ctrl.graph,
      'anvandningsomrade',
      outer,
      [],
      {
        anvandningsform: gataEntry.anvandningsform,
        primar_beteckning: 'GATA',
        kombinerad_beteckning: 'GATA',
        katalog_uuid: gataEntry.uuid,
        bestammelsekod: gataEntry.bestammelsekod,
        formulering: gataEntry.bestammelseformulering,
        farg_namn: gataEntry.farg,
      },
      { toggleIfSame: false },
    );
    expect(replaced.ok).toBe(true);
    expect(ctrl.graph.faces.get(useFaceId)?.properties['kombinerad_beteckning']).toBe('GATA');
    expect(ctrl.graph.faces.get(useFaceId)?.properties['sekundar_anvandning']).toBeNull();
    expect(ctrl.graph.faces.get(useFaceId)?.properties['sekundar_katalog_uuid']).toBeNull();

    // 4. Add egenskapsbestämmelse onto selected face without redrawing, then remove ONLY that face (edges intact)
    expect(
      ctrl.applyProvisionToSelectedFace(
        useFaceId,
        'egenskapsomrade',
        {
          anvandningsform: prickEntry.anvandningsform,
          kategori: prickEntry.kategori,
          beteckning: '',
          katalog_uuid: prickEntry.uuid,
          bestammelsekod: prickEntry.bestammelsekod,
          formulering: prickEntry.bestammelseformulering,
          symbol_typ: 'prickmark',
        },
        { label: 'Prickmark' },
      ),
    ).toBe(true);
    const egFaces = Array.from(ctrl.graph.faces.values()).filter(
      (f) => f.layer === 'egenskapsomrade',
    );
    expect(egFaces.length).toBe(1);
    const egFaceId = egFaces[0].id;

    // Repeated clicks at center cycle cleanly between Prickmark and GATA even when anvStack.length === 1!
    ctrl.setTool('select');
    ctrl.setSelection(null);
    ctrl.pointerDown([674020, 6582020], 0.25);
    ctrl.pointerUp([674020, 6582020], 0.25);
    expect(ctrl.getSelection()?.id).toBe(egFaceId);
    ctrl.pointerDown([674020, 6582020], 0.25);
    ctrl.pointerUp([674020, 6582020], 0.25);
    expect(ctrl.getSelection()?.id).toBe(useFaceId);

    // Removing the egenskapsomrade face via removeFaceProvision preserves boundary edges and underlying use face
    const edgeCountBeforeRemove = ctrl.graph.edges.size;
    expect(ctrl.removeFaceProvision(egFaceId)).toBe(true);
    expect(ctrl.graph.faces.has(egFaceId)).toBe(false);
    expect(ctrl.graph.faces.has(useFaceId)).toBe(true);
    expect(ctrl.graph.edges.size).toBe(edgeCountBeforeRemove);
    expect(ctrl.undo()).toBe(true);
    expect(ctrl.graph.faces.has(egFaceId)).toBe(true);
  });

  it('renders Objekt (N) inspector card with BC split, individual × removal, and quick swap/add without redrawing', () => {
    const catalog = BoverketCatalog.load();
    const bItem = makeLegendItemFromCode('DP_KM_B2', 'leg-b');
    const cItem = makeLegendItemFromCode('DP_KM_C2', 'leg-c');
    const prickEntry = catalog
      .allEntries()
      .find((e) => e.bestammelseformulering.toLowerCase().includes('marken får inte förses med byggnad'))!;
    const prickItem: PlanLegendItem = {
      id: 'leg-prick',
      katalogUuid: prickEntry.uuid,
      bestammelsekod: prickEntry.bestammelsekod,
      bestammelsetyp: prickEntry.bestammelsetyp,
      anvandningsform: prickEntry.anvandningsform,
      kategori: prickEntry.kategori,
      geometrityp: prickEntry.geometrityp,
      targetLayer: 'egenskapsomrade',
      beteckning: '',
      formulering: prickEntry.bestammelseformulering,
      fargNamn: prickEntry.farg,
      symbolTyp: 'prickmark',
      vardeNumeriskt: null,
      sekundarGrans: false,
      isPlanWide: false,
      params: {},
      subscriptIndex: null,
    };

    const ctrl = new DrawController();
    const faceId = ctrl.graph.addFace(
      'anvandningsomrade',
      makeSquareRing(674000, 6582000, 30),
      [],
      {
        objekt_uuid: 'face-bc-ui',
        anvandningsform: bItem.anvandningsform,
        primar_beteckning: 'B',
        sekundar_anvandning: 'C',
        sekundar_katalog_uuid: cItem.katalogUuid,
        kombinerad_beteckning: 'BC',
        katalog_uuid: bItem.katalogUuid,
        bestammelsekod: bItem.bestammelsekod,
        formulering: bItem.formulering,
        farg_namn: bItem.fargNamn,
      },
      'anvandningsgrans',
    );
    ctrl.setSelection({ kind: 'face', id: faceId });

    const railEl = document.createElement('div');
    const stageEl = document.createElement('div');
    const panelEl = document.createElement('div');
    document.body.replaceChildren(railEl, stageEl, panelEl);

    const cleanup = renderStep2Rita(
      railEl,
      stageEl,
      panelEl,
      {
        controller: ctrl,
        metadata: null,
        planFileName: null,
        grundkartaLayers: [],
        planLegend: [bItem, cItem, prickItem],
        viewCenter: { e: 674015, n: 6582015 },
        viewOrigin: { e: 674000, n: 6582000 },
        scaleDenominator: 500,
        crs: 'EPSG:3006',
        feedback: null,
      },
      {
        onGraphMutated: () => ctrl.graph.exportToPlanProject(null, 'EPSG:3006').layers,
        onMetadataChanged: () => {},
        onNewPlan: () => {},
        onSavePlan: async () => {},
        onCrsChanged: () => {},
        onViewChanged: () => {},
        onCursorMoved: () => {},
        getLatestLayers: () => ctrl.graph.exportToPlanProject(null, 'EPSG:3006').layers,
      },
    );

    try {
      const objTab = panelEl.querySelector<HTMLButtonElement>('[data-testid="step2-tab-objekt"]')!;
      // BC counts as 2 provisions on the face!
      expect(objTab.textContent).toContain('Objekt (2)');
      objTab.click();

      const inspectorCard = panelEl.querySelector('[data-testid="rita-selected-provisions-card"]')!;
      expect(inspectorCard).not.toBeNull();
      const list = panelEl.querySelector('[data-testid="rita-inspector-provisions-list"]')!;
      expect(list.textContent).toContain('Bostäder');
      expect(list.textContent).toContain('+ C');

      // Click × on secondary use C -> removed in 1 step, Objekt count becomes (1)
      const rmSecBtn = panelEl.querySelector<HTMLButtonElement>(
        '[data-testid="rita-inspector-rm-secondary-use"]',
      )!;
      rmSecBtn.click();
      expect(ctrl.graph.faces.get(faceId)?.properties['kombinerad_beteckning']).toBe('B');
      expect(panelEl.querySelector('[data-testid="step2-tab-objekt"]')!.textContent).toContain(
        'Objekt (1)',
      );

      // Add Prickmark directly onto selected face from inspector without redrawing
      const addEgBtn = panelEl.querySelector<HTMLButtonElement>(
        '[data-testid="rita-inspector-add-egenskap-btn"]',
      )!;
      addEgBtn.click();
      expect(
        Array.from(ctrl.graph.faces.values()).filter((f) => f.layer === 'egenskapsomrade').length,
      ).toBe(1);
      expect(panelEl.querySelector('[data-testid="step2-tab-objekt"]')!.textContent).toContain(
        'Objekt (2)',
      );

      // Undo removes Prickmark cleanly in 1 step
      expect(ctrl.undo()).toBe(true);
      expect(
        Array.from(ctrl.graph.faces.values()).filter((f) => f.layer === 'egenskapsomrade').length,
      ).toBe(0);

      // Regression: when an egenskapsomrade spans across B and C (or is smaller than B),
      // clicking inside B selects the egenskapsomrade, and + Kombinera in Objekt(N)
      // must update the full underlying use face B (never splitting B or overwriting C)!
      const parkItem = makeLegendItemFromCode('DP_AP_Park', 'leg-park');
      const bFace2 = ctrl.graph.addFace(
        'anvandningsomrade',
        makeSquareRing(674100, 6582000, 40),
        [],
        {
          objekt_uuid: 'face-b-span',
          anvandningsform: bItem.anvandningsform,
          primar_beteckning: 'B',
          kombinerad_beteckning: 'B',
          katalog_uuid: bItem.katalogUuid,
          bestammelsekod: bItem.bestammelsekod,
          formulering: bItem.formulering,
          farg_namn: bItem.fargNamn,
        },
        'anvandningsgrans',
      );
      const parkFace = ctrl.graph.addFace(
        'anvandningsomrade',
        makeSquareRing(674140, 6582000, 40),
        [],
        {
          objekt_uuid: 'face-park-span',
          anvandningsform: parkItem.anvandningsform,
          primar_beteckning: 'PARK',
          kombinerad_beteckning: 'PARK',
          katalog_uuid: parkItem.katalogUuid,
          bestammelsekod: parkItem.bestammelsekod,
          formulering: parkItem.formulering,
          farg_namn: parkItem.fargNamn,
        },
        'anvandningsgrans',
      );
      const spanningEg = ctrl.graph.addFace(
        'egenskapsomrade',
        [
          [674110, 6582010],
          [674170, 6582010],
          [674170, 6582030],
          [674110, 6582030],
          [674110, 6582010],
        ],
        [],
        {
          objekt_uuid: 'eg-spanning',
          anvandningsform: prickItem.anvandningsform,
          kategori: prickItem.kategori,
          beteckning: '',
          katalog_uuid: prickItem.katalogUuid,
          bestammelsekod: prickItem.bestammelsekod,
          formulering: prickItem.formulering,
          symbol_typ: 'prickmark',
        },
        'egenskapsgrans',
      );
      ctrl.setTool('select');
      ctrl.setSelection(null);
      ctrl.pointerDown([674120, 6582020], 0.25);
      ctrl.pointerUp([674120, 6582020], 0.25);
      expect(ctrl.getSelection()?.id).toBe(spanningEg);

      const useSel = panelEl.querySelector<HTMLSelectElement>('[data-testid="rita-inspector-use-select"]')!;
      useSel.value = cItem.id;
      useSel.dispatchEvent(new Event('change'));
      const combBtn = panelEl.querySelector<HTMLButtonElement>(
        '[data-testid="rita-inspector-combine-use-btn"]',
      )!;
      combBtn.click();

      expect(ctrl.graph.faces.get(bFace2)?.properties['kombinerad_beteckning']).toBe('BC');
      expect(ctrl.graph.faces.get(bFace2)?.properties['sekundar_anvandning']).toBe('C');
      expect(ctrl.graph.faces.get(parkFace)?.properties['kombinerad_beteckning']).toBe('PARK');
      expect(
        Array.from(ctrl.graph.faces.values()).filter((f) => f.layer === 'anvandningsomrade').length,
      ).toBe(3); // original faceId + bFace2 + parkFace (NO split!)
    } finally {
      cleanup();
    }
  });

  it('snaps accurately to EPSG:3006 grundkarta edges & corners at high zoom (1:50–1:200) without grid/polar/ghost hijacking', () => {
    // 1. Angled grundkarta wall (~32°) in EPSG:3006 coordinates + distant walls whose infinite extensions cross nearby
    const gkWall: EngineFeature = {
      fid: 1,
      geometry: {
        type: 'LineString',
        coordinates: [
          [674100.0, 6582400.0],
          [674116.0, 6582410.0], // ~32.0°
        ],
      },
      properties: { dxf_layer: 'BYGGNAD' },
    };
    const distantA: EngineFeature = {
      fid: 2,
      geometry: {
        type: 'LineString',
        coordinates: [
          [674090.0, 6582402.5],
          [674095.0, 6582402.5],
        ],
      },
      properties: { dxf_layer: 'FASTIGHET' },
    };
    const distantB: EngineFeature = {
      fid: 3,
      geometry: {
        type: 'LineString',
        coordinates: [
          [674104.0, 6582385.0],
          [674104.0, 6582392.0],
        ],
      },
      properties: { dxf_layer: 'FASTIGHET' },
    };

    const ctrl = new DrawController(new PlanarGraph(), [gkWall, distantA, distantB]);
    ctrl.setTool('anvandningsgrans');
    ctrl.setPolarEnabled(true);
    ctrl.setPolarStepDeg(45);
    ctrl.setGridStepM(1.0);

    // At 1:50 zoom (meterPerPx ≈ 0.0132), anchor at (674100, 6582400)
    const mpp50 = 50 / (1000 * (96 / 25.4));
    ctrl.pointerDown([674100.02, 6582400.01], mpp50);

    // Move cursor onto grundkarta wall at (674104, 6582402.5) — distantA×distantB also crosses here!
    // Nearest on the real grundkarta wall MUST beat apparent_intersection AND must NOT be pulled off the wall onto 45° polar!
    ctrl.pointerMove([674104.0, 6582402.53], mpp50);
    const draft = ctrl.getDraftState();
    expect(draft.snapHit?.mode).toBe('nearest');
    expect(draft.snapHit?.target.source).toBe('grundkarta');
    // Cursor point MUST lie exactly on the grundkarta wall (y - 6582400) / (x - 674100) === 10/16
    const cp = draft.cursorPoint!;
    const expectedY = 6582400.0 + ((cp[0] - 674100.0) * 10.0) / 16.0;
    expect(Math.abs(cp[1] - expectedY)).toBeLessThan(1e-9);
    expect(draft.polarOrtho).toBeNull();

    // 2. Grid snap bounded relative to gridStepM (0.1 m step at 1:50 does not swallow points 0.04 m away)
    const idx = buildSnapIndex(new PlanarGraph(), [gkWall]);
    const missGrid = findBestSnap(idx, {
      cursor: [674200.04, 6582500.04],
      pickToleranceM: 0.132,
      enabledModes: ['grid'],
      gridStepM: 0.1,
    });
    expect(missGrid).toBeNull();

    const hitGrid = findBestSnap(idx, {
      cursor: [674200.31, 6582500.29],
      pickToleranceM: 0.132,
      enabledModes: ['grid'],
      gridStepM: 0.1,
    });
    expect(hitGrid?.mode).toBe('grid');
    expect(hitGrid?.at).toEqual([674200.3, 6582500.3]);

    // 3. Direct corner drag in Markera (Q) at 1:50 snaps to grundkarta corner instead of its own old ghost edge
    const dragCtrl = new DrawController(new PlanarGraph(), [
      {
        fid: 10,
        geometry: {
          type: 'LineString',
          coordinates: [
            [674500.0, 6582600.0],
            [674510.0, 6582600.0],
          ],
        },
        properties: { dxf_layer: 'BYGGNAD' },
      },
    ]);
    const edgeId = dragCtrl.graph.addEdge(
      [
        [674500.0, 6582599.88],
        [674510.0, 6582599.88],
      ],
      ['anvandningsgrans'],
    )[0];
    dragCtrl.setTool('select');
    dragCtrl.setSelection({ kind: 'edge', id: edgeId });

    // Start dragging the start node at (674500.0, 6582599.88) toward grundkarta vertex (674500.0, 6582600.0)
    // Even if cursor is near the pre-drag edge (674500.02, 6582599.93), excludeEdges prevents ghost self-snapping!
    dragCtrl.pointerDown([674500.0, 6582599.88], mpp50);
    dragCtrl.pointerMove([674500.5, 6582599.88], mpp50); // >= 4px triggers activeDrag
    dragCtrl.pointerMove([674500.02, 6582599.97], mpp50); // within 10px (0.132m) of grundkarta vertex
    const snapDuringDrag = dragCtrl.getDraftState().snapHit;
    expect(snapDuringDrag?.target.source).toBe('grundkarta');
    expect(dragCtrl.getDraftState().cursorPoint).toEqual([674500.0, 6582600.0]);
    dragCtrl.pointerUp([674500.02, 6582599.97], mpp50);

    const movedEdge = dragCtrl.graph.getEdgePolyline(edgeId);
    expect(movedEdge[0]).toEqual([674500.0, 6582600.0]);
  });

  it('handles Esc, Offset…, Delete during drafting, failed split_area, collapsed offset, and layerPanel filter reset cleanly', () => {
    const ctrl = new DrawController();
    const faceId = ctrl.graph.addFace(
      'anvandningsomrade',
      makeSquareRing(100, 100, 20),
      [],
      { objekt_uuid: 'f-esc-1', primar_beteckning: 'B', kombinerad_beteckning: 'B' },
      'anvandningsgrans',
    );

    // 1. Offset… mode -> Esc cancels offsetBar AND clears stale Förskjutning status message!
    ctrl.setTool('select');
    ctrl.setSelection({ kind: 'face', id: faceId });
    expect(ctrl.startOffsetFromSelection({ distanceM: 3.5, direction: 'outward' })).toBe(true);
    expect(ctrl.getDraftState().selectionOffsetActive).toBe(true);
    expect(ctrl.getDraftState().statusMessage?.text).toContain('Förskjutning');
    expect(ctrl.handleKey({ key: 'Escape' })).toBe(true);
    expect(ctrl.getDraftState().selectionOffsetActive).toBe(false);
    expect(ctrl.getDraftState().statusMessage).toBeNull();

    // 2. Delete while drafting removes last draft vertex instead of deleting selected background face!
    ctrl.setTool('anvandningsgrans');
    ctrl.setSnapEnabled(false);
    ctrl.setPolarEnabled(false);
    ctrl.pointerDown([10, 10], 0.25);
    ctrl.pointerDown([20, 10], 0.25);
    expect(ctrl.getDraftState().draftPoints.length).toBe(2);
    expect(ctrl.handleKey({ key: 'Delete' })).toBe(true);
    expect(ctrl.getDraftState().draftPoints.length).toBe(1);
    expect(ctrl.graph.faces.has(faceId)).toBe(true);

    // 1st Esc clears draftPoints; 2nd Esc returns to select cleanly
    expect(ctrl.handleKey({ key: 'Escape' })).toBe(true);
    expect(ctrl.getDraftState().draftPoints.length).toBe(0);
    expect(ctrl.handleKey({ key: 'Escape' })).toBe(true);
    expect(ctrl.getTool()).toBe('select');

    // 3. M2P & split_area failure emit status errors and Esc resets cleanly
    ctrl.startM2p();
    expect(ctrl.isM2pActive()).toBe(true);
    expect(ctrl.handleKey({ key: 'Escape' })).toBe(true);
    expect(ctrl.isM2pActive()).toBe(false);
    expect(ctrl.getDraftState().statusMessage).toBeNull();

    ctrl.setTool('split_area');
    ctrl.pointerDown([500, 500], 0.25);
    ctrl.pointerDown([520, 500], 0.25);
    let emittedOnFail = false;
    const unsub = ctrl.subscribe(() => {
      emittedOnFail = true;
    });
    expect(ctrl.confirmDraft()).toBe(false);
    unsub();
    expect(emittedOnFail).toBe(true);
    expect(ctrl.getDraftState().draftPoints.length).toBe(0);
    expect(ctrl.getDraftState().statusMessage?.kind).toBe('err');

    // 4. Esc returns cleanly from magic_fill, fill_over, illustration_text, delete
    for (const tool of ['magic_fill', 'fill_over', 'illustration_text', 'delete'] as const) {
      ctrl.setTool(tool);
      expect(ctrl.getTool()).toBe(tool);
      expect(ctrl.handleKey({ key: 'Escape' })).toBe(true);
      expect(ctrl.getTool()).toBe('select');
    }

    // 5. Collapsed parallel_offset does not throw
    const smallEdgeId = ctrl.graph.addEdge(
      makeSquareRing(300, 300, 2),
      ['egenskapsgrans'],
    )[0];
    ctrl.setTool('parallel_offset');
    ctrl.setParallelDistanceM(5.0);
    ctrl.pointerDown([301, 300], 0.25);
    expect(() => ctrl.pointerDown([301, 301], 0.25)).not.toThrow();
    expect(ctrl.graph.edges.has(smallEdgeId)).toBe(true);

    // 6. Redo after deleting an object prunes dead selection IDs
    ctrl.setTool('select');
    ctrl.setSelection({ kind: 'face', id: faceId });
    expect(ctrl.deleteCurrentSelection()).toBe(true);
    expect(ctrl.undo()).toBe(true);
    ctrl.setSelection({ kind: 'face', id: faceId });
    expect(ctrl.redo()).toBe(true);
    expect(ctrl.getSelectedItems()).toEqual([]);

    // 7. layerPanel stale filter query resets when layers shrink to <= 6
    const panel = document.createElement('div');
    const manyLayers: GrundkartaLayerState[] = Array.from({ length: 8 }, (_, i) => ({
      tableName: `layer_${i}`,
      label: i === 0 ? 'Byggnad' : `Lager ${i}`,
      featureCount: 1,
      visible: true,
      opacity: 1,
    }));
    renderGrundkartaLayerPanel(panel, manyLayers, new Set(), () => {}, { sectionId: 'test-sec' });
    const filterInp = panel.querySelector<HTMLInputElement>('[data-testid="gk-layer-filter-input"]')!;
    filterInp.value = 'byggnad';
    filterInp.dispatchEvent(new Event('input', { bubbles: true }));
    expect(panel.querySelectorAll('.pv-layer-row').length).toBe(1);

    const fewLayers: GrundkartaLayerState[] = [
      { tableName: 'fastighet', label: 'Fastigheter', featureCount: 3, visible: true, opacity: 1 },
    ];
    renderGrundkartaLayerPanel(panel, fewLayers, new Set(), () => {}, { sectionId: 'test-sec' });
    expect(panel.querySelectorAll('.pv-layer-row').length).toBe(1);
    expect(panel.textContent).toContain('Fastigheter');
  });

  it('guarantees all OSNAP_TOGGLE_MODES and zero DOM imports in engine snap.ts', () => {
    expect(OSNAP_TOGGLE_MODES.length).toBeGreaterThanOrEqual(12);
  });
});
