import { describe, expect, it } from 'vitest';
import {
  buildCircleFromCenterEdge,
  buildSnapIndex,
  buildThreePointArc,
  chamferEdges,
  commitMagicFill,
  computeMidBetweenTwoPoints,
  computeOtrackSnap,
  computePolarOrOrthoSnap,
  dist2D,
  filletEdges,
  findBestSnap,
  measurePath,
  mergeAdjacentFaces,
  PlanarGraph,
  signedRingArea,
  transformCoord2D,
  transformGraphTarget,
  type Coord2D,
  type EngineFeature,
} from '../../src/engine';
import { DrawController } from '../../src/ui/tools/drawController';

describe('F8 AutoCAD & Adobe Illustrator Snap, Tracking & CAD Tools', () => {
  // -------------------------------------------------------------------------
  // 1. Extended OSNAP modes: apparent_intersection, center, quadrant, m2p
  // -------------------------------------------------------------------------
  it('supports apparent_intersection, center, quadrant (arc & circle), and m2p in exact float64', () => {
    const graph = new PlanarGraph();

    // Two non-touching orthogonal segments whose extensions meet at (110, 100)
    graph.addEdge(
      [
        [100, 100],
        [106, 100],
      ],
      ['anvandningsgrans'],
    );
    graph.addEdge(
      [
        [110, 104],
        [110, 115],
      ],
      ['anvandningsgrans'],
    );

    // A closed rectangular face [200..220, 200..210] -> exact centroid (210, 205)
    graph.addFace(
      'anvandningsomrade',
      [
        [200, 200],
        [220, 200],
        [220, 210],
        [200, 210],
        [200, 200],
      ],
      [],
      { objekt_uuid: 'face-center-test' },
      'anvandningsgrans',
    );

    // A 3-point arc from (310, 300) through (300, 310) to (290, 300) -> center (300, 300), R=10, top half (0°..180°)
    const arc = buildThreePointArc([310, 300], [300, 310], [290, 300]);
    expect(arc.ok).toBe(true);
    if (!arc.ok) return;
    graph.addEdge(arc.points, ['egenskapslinje'], arc.metadata);

    // Grundkarta CIRCLE feature at (400, 400), R=15
    const gkCircle: EngineFeature = {
      fid: 1,
      geometry: {
        type: 'MultiPolygon',
        coordinates: [[buildCircleFromCenterEdge([400, 400], [415, 400]).ok
          ? (buildCircleFromCenterEdge([400, 400], [415, 400]) as { ok: true; points: Coord2D[] }).points
          : [[400, 400]]]],
      },
      properties: {
        entity_type: 'CIRCLE',
        arc_center_x: 400,
        arc_center_y: 400,
        arc_radius_m: 15,
      },
    };

    const idx = buildSnapIndex(graph, [gkCircle]);

    // 1a. Apparent intersection at (110, 100)
    const appHit = findBestSnap(idx, {
      cursor: [110.12, 99.92],
      pickToleranceM: 0.5,
      enabledModes: ['apparent_intersection'],
    });
    expect(appHit?.mode).toBe('apparent_intersection');
    expect(Math.abs((appHit?.at[0] ?? 0) - 110)).toBeLessThan(1e-9);
    expect(Math.abs((appHit?.at[1] ?? 0) - 100)).toBeLessThan(1e-9);
    expect(appHit?.guideLine).toBeDefined();
    expect(appHit?.secondaryGuideLine).toBeDefined();

    // 1b. Center of rectangular face (210, 205)
    const faceCen = findBestSnap(idx, {
      cursor: [210.08, 204.95],
      pickToleranceM: 0.5,
      enabledModes: ['center'],
    });
    expect(faceCen?.mode).toBe('center');
    expect(Math.abs((faceCen?.at[0] ?? 0) - 210)).toBeLessThan(1e-9);
    expect(Math.abs((faceCen?.at[1] ?? 0) - 205)).toBeLessThan(1e-9);

    // 1c. Center of 3-point arc (300, 300)
    const arcCen = findBestSnap(idx, {
      cursor: [300.05, 300.05],
      pickToleranceM: 0.5,
      enabledModes: ['center'],
    });
    expect(arcCen?.mode).toBe('center');
    expect(Math.abs((arcCen?.at[0] ?? 0) - 300)).toBeLessThan(1e-9);
    expect(Math.abs((arcCen?.at[1] ?? 0) - 300)).toBeLessThan(1e-9);

    // 1d. Quadrant on top half arc: 90° (300, 310) exists, 270° (300, 290) is outside arc sweep
    const q90 = findBestSnap(idx, {
      cursor: [300.1, 309.95],
      pickToleranceM: 0.5,
      enabledModes: ['quadrant'],
    });
    expect(q90?.mode).toBe('quadrant');
    expect(Math.abs((q90?.at[0] ?? 0) - 300)).toBeLessThan(1e-9);
    expect(Math.abs((q90?.at[1] ?? 0) - 310)).toBeLessThan(1e-9);

    const q270 = findBestSnap(idx, {
      cursor: [300.05, 290.05],
      pickToleranceM: 0.5,
      enabledModes: ['quadrant'],
    });
    expect(q270).toBeNull();

    // 1e. All 4 quadrants + center on grundkarta CIRCLE (400, 400, R=15)
    for (const expected of [
      [415, 400],
      [400, 415],
      [385, 400],
      [400, 385],
    ] as const) {
      const qHit = findBestSnap(idx, {
        cursor: [expected[0] + 0.1, expected[1] - 0.1],
        pickToleranceM: 0.5,
        enabledModes: ['quadrant'],
      });
      expect(qHit?.mode).toBe('quadrant');
      expect(Math.abs((qHit?.at[0] ?? 0) - expected[0])).toBeLessThan(1e-9);
      expect(Math.abs((qHit?.at[1] ?? 0) - expected[1])).toBeLessThan(1e-9);
    }

    // 1f. M2P (Mid Between 2 Points) both direct & via DrawController
    const m2p = computeMidBetweenTwoPoints([142340.25, 6582380.5], [142360.75, 6582400.5]);
    expect(m2p.mode).toBe('m2p');
    expect(m2p.at).toEqual([142350.5, 6582390.5]);

    const ctrl = new DrawController();
    ctrl.setTool('egenskapslinje');
    ctrl.setSnapEnabled(false);
    ctrl.startM2p();
    expect(ctrl.isM2pActive()).toBe(true);
    ctrl.pointerDown([10, 20], 0.1);
    expect(ctrl.getDraftState().draftPoints.length).toBe(0);
    ctrl.pointerDown([30, 40], 0.1);
    expect(ctrl.isM2pActive()).toBe(false);
    expect(ctrl.getDraftState().draftPoints).toEqual([[20, 30]]);
  });

  // -------------------------------------------------------------------------
  // 2. OTRACK (Object Snap Tracking) & Polar (F10) / Ortho (F8) / Shift-lock
  // -------------------------------------------------------------------------
  it('computes 1-point & 2-point OTRACK intersections and Ortho (F8) / Polar (F10) / Shift-lock', () => {
    // 2-point OTRACK intersection: ref A=(10, 0) vertical & ref B=(0, 25) horizontal -> (10, 25)
    const otrackInter = computeOtrackSnap({
      cursor: [10.12, 24.91],
      trackPoints: [{ pt: [10, 0] }, { pt: [0, 25] }],
      pickToleranceM: 0.5,
    });
    expect(otrackInter).not.toBeNull();
    expect(otrackInter?.isIntersection).toBe(true);
    expect(Math.abs((otrackInter?.at[0] ?? 0) - 10)).toBeLessThan(1e-9);
    expect(Math.abs((otrackInter?.at[1] ?? 0) - 25)).toBeLessThan(1e-9);
    expect(otrackInter?.guideLines.length).toBe(2);

    // 1-point OTRACK with custom edge tangent (30° edge -> tracks along 30° and 120°)
    const tangRad = (30 * Math.PI) / 180;
    const otrackTang = computeOtrackSnap({
      cursor: [10 * Math.cos(tangRad) + 0.05, 10 * Math.sin(tangRad) - 0.05],
      trackPoints: [{ pt: [0, 0], tangentAngleRad: tangRad }],
      pickToleranceM: 0.5,
    });
    expect(otrackTang).not.toBeNull();
    expect(Math.abs((otrackTang?.at[0] ?? 0) - 10 * Math.cos(tangRad))).toBeLessThan(0.1);

    // Hard Ortho (F8): 0°/90°/180°/270°
    const orthoH = computePolarOrOrthoSnap({
      anchor: [100, 100],
      cursor: [125, 108],
      orthoEnabled: true,
      polarEnabled: false,
      polarStepDeg: 45,
    });
    expect(orthoH.kind).toBe('ortho');
    expect(orthoH.angleDeg).toBe(0);
    expect(orthoH.snappedXy).toEqual([125, 100]);

    const orthoV = computePolarOrOrthoSnap({
      anchor: [100, 100],
      cursor: [106, 130],
      orthoEnabled: true,
      polarEnabled: false,
      polarStepDeg: 45,
    });
    expect(orthoV.kind).toBe('ortho');
    expect(orthoV.angleDeg).toBe(90);
    expect(orthoV.snappedXy).toEqual([100, 130]);

    // Polar tracking (F10) with 30° step: cursor at ~29° snaps to exact 30°
    const polar30 = computePolarOrOrthoSnap({
      anchor: [0, 0],
      cursor: [20 * Math.cos((29 * Math.PI) / 180), 20 * Math.sin((29 * Math.PI) / 180)],
      orthoEnabled: false,
      polarEnabled: true,
      polarStepDeg: 30,
    });
    expect(polar30.kind).toBe('polar');
    expect(polar30.angleDeg).toBe(30);
    expect(polar30.guideLine).not.toBeNull();

    // Polar tracking (F10) with 15° step: cursor at ~14° snaps to exact 15°
    const polar15 = computePolarOrOrthoSnap({
      anchor: [0, 0],
      cursor: [20 * Math.cos((14 * Math.PI) / 180), 20 * Math.sin((14 * Math.PI) / 180)],
      orthoEnabled: false,
      polarEnabled: true,
      polarStepDeg: 15,
    });
    expect(polar15.kind).toBe('polar');
    expect(polar15.angleDeg).toBe(15);

    // Illustrator Shift-lock (45°/90°)
    const shift45 = computePolarOrOrthoSnap({
      anchor: [0, 0],
      cursor: [18, 12],
      orthoEnabled: false,
      polarEnabled: false,
      polarStepDeg: 90,
      shiftPressed: true,
    });
    expect(shift45.kind).toBe('shift_lock');
    expect(shift45.angleDeg).toBe(45);
    expect(Math.abs(shift45.snappedXy[0] - shift45.snappedXy[1])).toBeLessThan(1e-9);

    // Keyboard shortcuts F3, F8, F10, F11, T, M in DrawController
    const ctrl = new DrawController();
    expect(ctrl.isSnapEnabled()).toBe(true);
    expect(ctrl.handleKey({ key: 'F3' })).toBe(true);
    expect(ctrl.isSnapEnabled()).toBe(false);
    expect(ctrl.handleKey({ key: 'F8' })).toBe(true);
    expect(ctrl.isOrthoEnabled()).toBe(true);
    expect(ctrl.isPolarEnabled()).toBe(false);
    expect(ctrl.handleKey({ key: 'F10' })).toBe(true);
    expect(ctrl.isPolarEnabled()).toBe(true);
    expect(ctrl.isOrthoEnabled()).toBe(false);
    expect(ctrl.handleKey({ key: 'm' })).toBe(true);
    expect(ctrl.getTool()).toBe('measure');
  });

  // -------------------------------------------------------------------------
  // 3. Measure tool (length, bearing, closed area, zero graph mutation)
  // -------------------------------------------------------------------------
  it('measures segment lengths, bearings, total length, and closed area without mutating PlanarGraph', () => {
    const res = measurePath([
      [0, 0],
      [30, 0],
      [30, 20],
      [0, 20],
    ]);
    expect(res.segments.length).toBe(3);
    expect(Math.abs(res.totalLengthM - 80)).toBeLessThan(1e-9);
    expect(Math.abs(res.perimeterM - 100)).toBeLessThan(1e-9);
    expect(Math.abs(res.closedAreaM2 - 600)).toBeLessThan(1e-9);
    expect(Math.abs(res.segments[0].bearingDeg - 90)).toBeLessThan(1e-9); // East = 90° bearing
    expect(Math.abs(res.segments[1].bearingDeg - 0)).toBeLessThan(1e-9); // North = 0° bearing

    const ctrl = new DrawController();
    ctrl.graph.addEdge([[0, 0], [10, 0]], ['egenskapslinje']);
    const snapBefore = JSON.stringify(ctrl.graph.snapshot());
    ctrl.setTool('measure');
    ctrl.setSnapEnabled(false);
    ctrl.setPolarEnabled(false);
    ctrl.pointerDown([0, 0], 0.1);
    ctrl.pointerDown([10, 0], 0.1);
    ctrl.pointerDown([10, 15], 0.1);
    expect(ctrl.getDraftState().measureResult?.totalLengthM).toBeCloseTo(25, 6);
    expect(ctrl.getDraftState().measureResult?.closedAreaM2).toBeCloseTo(75, 6);
    expect(JSON.stringify(ctrl.graph.snapshot())).toBe(snapBefore);
  });

  // -------------------------------------------------------------------------
  // 4. 3-Point Arc & Circle (sagitta <= 0.005 m + preserved metadata)
  // -------------------------------------------------------------------------
  it('builds 3-point arc and circle with sagitta <= 0.005 m and preserved arc metadata', () => {
    const arc = buildThreePointArc([142400, 6582400], [142410, 6582410], [142420, 6582400]);
    expect(arc.ok).toBe(true);
    if (!arc.ok) return;
    expect(Math.abs(arc.center[0] - 142410)).toBeLessThan(1e-9);
    expect(Math.abs(arc.center[1] - 6582400)).toBeLessThan(1e-9);
    expect(Math.abs(arc.radiusM - 10)).toBeLessThan(1e-9);
    expect(arc.maxSagittaM).toBeLessThanOrEqual(0.005);
    expect(arc.metadata['arc_radius_m']).toBeCloseTo(10, 9);
    expect(typeof arc.metadata['arc_json']).toBe('string');

    // Verify true geometric chord sagitta across every tessellated segment <= 0.005 m
    for (let i = 0; i < arc.points.length - 1; i++) {
      const a = arc.points[i];
      const b = arc.points[i + 1];
      expect(Math.abs(dist2D(a[0], a[1], arc.center[0], arc.center[1]) - 10)).toBeLessThan(1e-9);
      const mid: Coord2D = [0.5 * (a[0] + b[0]), 0.5 * (a[1] + b[1])];
      const chordSagitta = arc.radiusM - dist2D(mid[0], mid[1], arc.center[0], arc.center[1]);
      expect(chordSagitta).toBeLessThanOrEqual(0.005 + 1e-12);
    }

    const circ = buildCircleFromCenterEdge([50, 50], [62, 50]);
    expect(circ.ok).toBe(true);
    if (!circ.ok) return;
    expect(circ.radiusM).toBeCloseTo(12, 9);
    expect(circ.maxSagittaM).toBeLessThanOrEqual(0.005);
    expect(circ.points[0]).toEqual(circ.points[circ.points.length - 1]);
  });

  // -------------------------------------------------------------------------
  // 5. Fillet (R=0 sharp join & R>0 tangent arc) & Chamfer (D bevel)
  // -------------------------------------------------------------------------
  it('executes Fillet R=0 sharp corner join, Fillet R>0 arc (sagitta <= 0.005 m), and Chamfer D', () => {
    // 5a. Fillet R = 0 on two gapped segments -> exact sharp corner at (10, 0)
    const g0 = new PlanarGraph();
    const [eA0] = g0.addEdge([[0, 0], [7, 0]], ['anvandningsgrans']);
    const [eB0] = g0.addEdge([[10, 3], [10, 12]], ['anvandningsgrans']);
    const f0 = filletEdges(g0, eA0, eB0, 0);
    expect(f0.ok).toBe(true);
    expect(f0.cornerPoint).toEqual([10, 0]);
    const cornerNode = g0.findNodeNear(10, 0, 1e-6);
    expect(cornerNode).not.toBeNull();
    const incidentEdges = Array.from(g0.edges.values()).filter(
      (e) => e.from === cornerNode!.id || e.to === cornerNode!.id,
    );
    expect(incidentEdges.length).toBe(2);

    // 5b. Fillet R = 3 m on a 90° corner -> tangent points (7, 0) and (10, 3), arc sagitta <= 0.005 m
    const gR = new PlanarGraph();
    const [eAR] = gR.addEdge([[0, 0], [10, 0]], ['anvandningsgrans']);
    const [eBR] = gR.addEdge([[10, 0], [10, 10]], ['anvandningsgrans']);
    const fR = filletEdges(gR, eAR, eBR, 3.0);
    expect(fR.ok).toBe(true);
    expect(fR.maxSagittaM).toBeLessThanOrEqual(0.005);
    expect(fR.arcEdgeId).toBeDefined();
    const arcEdge = gR.edges.get(fR.arcEdgeId!)!;
    expect(Number(arcEdge.properties['arc_radius_m'])).toBeCloseTo(3.0, 9);
    expect(Number(arcEdge.properties['arc_center_x'])).toBeCloseTo(7.0, 9);
    expect(Number(arcEdge.properties['arc_center_y'])).toBeCloseTo(3.0, 9);

    // 5c. Chamfer D = 2 m on a 90° corner -> bevel between (8, 0) and (10, 2), length 2*sqrt(2)
    const gC = new PlanarGraph();
    const [eAC] = gC.addEdge([[0, 0], [10, 0]], ['egenskapsgrans']);
    const [eBC] = gC.addEdge([[10, 0], [10, 10]], ['egenskapsgrans']);
    const ch = chamferEdges(gC, eAC, eBC, 2.0);
    expect(ch.ok).toBe(true);
    expect(ch.points).toBeDefined();
    const [pA, pB] = ch.points!;
    expect(Math.abs(dist2D(pA[0], pA[1], 8, 0))).toBeLessThan(1e-9);
    expect(Math.abs(dist2D(pB[0], pB[1], 10, 2))).toBeLessThan(1e-9);
    expect(Math.abs(dist2D(pA[0], pA[1], pB[0], pB[1]) - 2 * Math.SQRT2)).toBeLessThan(1e-9);

    // 5d. Chamfer on a closed rectangular face preserves face topology & reduces area by D^2/2 = 2 m²
    const gFace = new PlanarGraph();
    const [fe1] = gFace.addEdge([[0, 0], [10, 0]], ['anvandningsgrans']);
    const [fe2] = gFace.addEdge([[10, 0], [10, 10]], ['anvandningsgrans']);
    const [fe3] = gFace.addEdge([[10, 10], [0, 10]], ['anvandningsgrans']);
    const [fe4] = gFace.addEdge([[0, 10], [0, 0]], ['anvandningsgrans']);
    gFace.addFace(
      'anvandningsomrade',
      [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
      [],
      { objekt_uuid: 'chamfer-face' },
      'anvandningsgrans',
      [fe1, fe2, fe3, fe4],
    );
    const faceCh = chamferEdges(gFace, fe1, fe2, 2.0);
    expect(faceCh.ok).toBe(true);
    expect(gFace.faces.size).toBe(1);
    const updatedFace = Array.from(gFace.faces.values())[0];
    expect(Math.abs(Math.abs(signedRingArea(updatedFace.outer)) - 98)).toBeLessThan(1e-6);
  });

  // -------------------------------------------------------------------------
  // 6. Merge Adjacent Areas (Illustrator Pathfinder / Shape Builder)
  // -------------------------------------------------------------------------
  it('merges two adjacent anvandningsomrade faces and removes the shared boundary edge', () => {
    const g = new PlanarGraph();
    g.addEdge([[0, 0], [40, 0], [40, 20], [0, 20], [0, 0]], ['planomradesgrans']);
    g.addEdge([[20, 0], [20, 20]], ['anvandningsgrans']);

    const left = commitMagicFill(g, [10, 10], 'anvandningsomrade', {
      objekt_uuid: 'left-b',
      primar_beteckning: 'B',
    });
    const right = commitMagicFill(g, [30, 10], 'anvandningsomrade', {
      objekt_uuid: 'right-b',
      primar_beteckning: 'B',
    });
    expect(left.ok && right.ok).toBe(true);
    if (!left.ok || !right.ok) return;

    const merged = mergeAdjacentFaces(g, left.faceId, right.faceId);
    expect(merged.ok).toBe(true);
    expect(merged.removedEdgeIds?.length).toBeGreaterThanOrEqual(1);
    expect(Math.abs((merged.areaM2 ?? 0) - 800)).toBeLessThan(1e-6);
    expect(g.faces.size).toBe(1);
    const remaining = g.faces.get(merged.mergedFaceId!)!;
    expect(remaining.properties['primar_beteckning']).toBe('B');

    // Disjoint face rejection
    const farId = g.addFace(
      'anvandningsomrade',
      [
        [100, 100],
        [110, 100],
        [110, 110],
        [100, 110],
        [100, 100],
      ],
      [],
      { objekt_uuid: 'far-b' },
      'anvandningsgrans',
    );
    const badMerge = mergeAdjacentFaces(g, merged.mergedFaceId!, farId);
    expect(badMerge.ok).toBe(false);
  });

  // -------------------------------------------------------------------------
  // 7. Transform: Move, Copy, Rotate, Mirror + Alt-drag Copy + Undo/Redo
  // -------------------------------------------------------------------------
  it('transforms faces and edges via Move, Copy, Rotate, Mirror and Alt-drag with full Undo/Redo', () => {
    const ctrl = new DrawController();
    const fid = ctrl.graph.addFace(
      'egenskapsomrade',
      [
        [10, 10],
        [20, 10],
        [20, 15],
        [10, 15],
        [10, 10],
      ],
      [],
      { objekt_uuid: 'orig-eg', beteckning: 'h₁' },
      'egenskapsgrans',
    );

    // 7a. Copy (translate +30, +0)
    const copyRes = transformGraphTarget(
      ctrl.graph,
      { kind: 'face', id: fid },
      { kind: 'translate', dx: 30, dy: 0, copy: true },
    );
    expect(copyRes.ok).toBe(true);
    expect(ctrl.graph.faces.size).toBe(2);
    const copiedFace = ctrl.graph.faces.get(copyRes.newTarget!.id)!;
    expect(copiedFace.properties['objekt_uuid']).not.toBe('orig-eg');
    expect(Math.min(...copiedFace.outer.map((p) => p[0]))).toBeCloseTo(40, 9);

    // 7b. Move in place (+5, +10)
    const moveRes = transformGraphTarget(
      ctrl.graph,
      { kind: 'face', id: copyRes.newTarget!.id },
      { kind: 'translate', dx: 5, dy: 10, copy: false },
    );
    expect(moveRes.ok).toBe(true);
    expect(ctrl.graph.faces.size).toBe(2);
    const movedFace = ctrl.graph.faces.get(moveRes.newTarget!.id)!;
    expect(Math.min(...movedFace.outer.map((p) => p[0]))).toBeCloseTo(45, 9);
    expect(Math.min(...movedFace.outer.map((p) => p[1]))).toBeCloseTo(20, 9);

    // 7c. Rotate 90° CCW around origin (0, 0) on original face [10..20, 10..15] -> [-15..-10, 10..20]
    const rotPt = transformCoord2D([10, 0], { kind: 'rotate', origin: [0, 0], angleDeg: 90 });
    expect(Math.abs(rotPt[0])).toBeLessThan(1e-9);
    expect(Math.abs(rotPt[1] - 10)).toBeLessThan(1e-9);

    ctrl.select({ kind: 'face', id: fid });
    expect(ctrl.applySelectedRotation([0, 0], 90, false)).toBe(true);
    const rotFaceId = ctrl.getSelection()!.id;
    const rotFace = ctrl.graph.faces.get(rotFaceId)!;
    expect(Math.min(...rotFace.outer.map((p) => p[0]))).toBeCloseTo(-15, 9);
    expect(Math.max(...rotFace.outer.map((p) => p[1]))).toBeCloseTo(20, 9);
    expect(signedRingArea(rotFace.outer)).toBeGreaterThan(0);

    // Undo restores original face position
    expect(ctrl.undo()).toBe(true);
    const restored = ctrl.graph.faces.get(fid)!;
    expect(Math.min(...restored.outer.map((p) => p[0]))).toBeCloseTo(10, 9);
    expect(ctrl.redo()).toBe(true);

    // 7d. Mirror across vertical axis x = 0 -> [-15..-10, 10..20] reflects to [10..15, 10..20] with CCW winding
    const mirRes = transformGraphTarget(
      ctrl.graph,
      { kind: 'face', id: rotFaceId },
      { kind: 'mirror', lineA: [0, 0], lineB: [0, 100], copy: true },
    );
    expect(mirRes.ok).toBe(true);
    const mirrored = ctrl.graph.faces.get(mirRes.newTarget!.id)!;
    expect(Math.min(...mirrored.outer.map((p) => p[0]))).toBeCloseTo(10, 9);
    expect(Math.max(...mirrored.outer.map((p) => p[0]))).toBeCloseTo(15, 9);
    expect(signedRingArea(mirrored.outer)).toBeGreaterThan(0);

    // 7e. Illustrator Alt-drag copy in select tool
    const countBefore = ctrl.graph.faces.size;
    ctrl.setTool('select');
    ctrl.setSnapEnabled(false);
    ctrl.pointerDown([12, 15], 0.1, { alt: true });
    ctrl.pointerMove([32, 25], 0.1, { alt: true });
    ctrl.pointerUp([32, 25], 0.1, { alt: true });
    expect(ctrl.graph.faces.size).toBe(countBefore + 1);
    expect(ctrl.undo()).toBe(true);
    expect(ctrl.graph.faces.size).toBe(countBefore);
  });

  // -------------------------------------------------------------------------
  // 8. Regression: Plangräns auto-closes into planomrade face & forgiving split_area
  // -------------------------------------------------------------------------
  it('auto-closes drawn 6-corner Plangräns into a visible planomrade face and supports forgiving split_area', () => {
    const ctrl = new DrawController();
    ctrl.setSnapEnabled(false);
    ctrl.setPolarEnabled(false);
    ctrl.setTool('planomradesgrans');

    // Draw a 6-corner polygon with mouse clicks and press Enter (confirmDraft) without clicking start point
    const hexPts: Coord2D[] = [
      [142370, 6582380],
      [142420, 6582380],
      [142435, 6582400],
      [142420, 6582420],
      [142370, 6582420],
      [142355, 6582400],
    ];
    for (const p of hexPts) ctrl.pointerDown(p, 0.25);
    expect(ctrl.confirmDraft()).toBe(true);

    const planFaces = Array.from(ctrl.graph.faces.values()).filter((f) => f.layer === 'planomrade');
    expect(planFaces.length).toBe(1);
    expect(Math.abs(signedRingArea(planFaces[0].outer))).toBeGreaterThan(2000);
    expect(ctrl.getDraftState().statusMessage?.text).toContain('Plangräns / planområde ritad');

    // Forgiving split_area: start cut line outside the face, cross it, confirm -> splits into 2 faces
    ctrl.setTool('anvandningsgrans');
    ctrl.pointerDown([142370, 6582390], 0.25);
    ctrl.pointerDown([142420, 6582390], 0.25);
    expect(ctrl.confirmDraft()).toBe(true);
    // Unbound anvandningsgrans edge remains in graph.edges!
    const unboundAnv = Array.from(ctrl.graph.edges.values()).filter((e) =>
      e.roles.includes('anvandningsgrans'),
    );
    expect(unboundAnv.length).toBeGreaterThanOrEqual(1);

    // Split a rectangular anvandningsomrade face with a line starting outside the polygon
    const fRect = ctrl.graph.addFace(
      'anvandningsomrade',
      [[0, 0], [40, 0], [40, 20], [0, 20], [0, 0]],
      [],
      { objekt_uuid: 'split-me' },
      'anvandningsgrans',
    );
    expect(ctrl.graph.faces.has(fRect)).toBe(true);
    ctrl.setTool('split_area');
    ctrl.pointerDown([20, -5], 0.25);
    ctrl.pointerDown([20, 25], 0.25);
    expect(ctrl.confirmDraft()).toBe(true);
    const anvFaces = Array.from(ctrl.graph.faces.values()).filter(
      (f) => f.layer === 'anvandningsomrade',
    );
    expect(anvFaces.length).toBe(2);
  });
});
