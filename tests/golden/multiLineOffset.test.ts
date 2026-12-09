import { describe, expect, it } from 'vitest';
import {
  PlanarGraph,
  dist2D,
  offsetEdgeChains,
  pointToSegmentDist,
  signedRingArea,
  stitchPolylinesForOffset,
  type Coord2D,
  type EngineFeature,
} from '../../src/engine';
import { DrawController } from '../../src/ui/tools/drawController';

describe('Multi-line & polygon directional offset (stitchPolylinesForOffset / offsetEdgeChains)', () => {
  it('stitches reversed segments and imprecise corners within tolerance into an L-chain', () => {
    const segA: Coord2D[] = [
      [100.0, 200.0],
      [110.0, 200.0],
    ];
    // Reversed second segment with 5e-5 m corner gap (within 1e-4 default tolerance)
    const segBReversed: Coord2D[] = [
      [110.0, 212.0],
      [110.00005, 199.99997],
    ];

    const chains = stitchPolylinesForOffset([segA, segBReversed], 1e-4);
    expect(chains).toHaveLength(1);
    expect(chains[0]).toHaveLength(3);
    expect(dist2D(chains[0][0][0], chains[0][0][1], 100, 200)).toBeLessThan(1e-9);
    expect(dist2D(chains[0][1][0], chains[0][1][1], 110, 200)).toBeLessThan(1e-9);
    expect(dist2D(chains[0][2][0], chains[0][2][1], 110, 212)).toBeLessThan(1e-9);
  });

  it('stitches disordered, reversed rectangle edges with micro-gaps into one closed ring', () => {
    const edges: Coord2D[][] = [
      [[0, 0], [20, 0]],
      [[20, 10], [0.00004, 10]],
      [[0, 10], [0, 0.00003]],
      [[20.00003, 10], [20, 0]],
    ];
    const chains = stitchPolylinesForOffset(edges, 1e-4);
    expect(chains).toHaveLength(1);
    const ring = chains[0];
    expect(ring).toHaveLength(5);
    expect(dist2D(ring[0][0], ring[0][1], ring[4][0], ring[4][1])).toBe(0);
    expect(Math.abs(Math.abs(signedRingArea(ring)) - 200)).toBeLessThan(1e-2);
  });

  it('offsets an L-chain with mitered corner to the clicked side', () => {
    const chains = stitchPolylinesForOffset([
      [[0, 0], [10, 0]],
      [[10, 10], [10, 0]],
    ]);
    expect(chains).toHaveLength(1);

    // Click outside the L-corner at (15, -5)
    const outward = offsetEdgeChains(chains, 4.0, [15, -5]);
    expect(outward).toHaveLength(1);
    expect(outward[0]).toEqual([
      [0, -4],
      [14, -4],
      [14, 10],
    ]);

    // Click inside the L-corner at (5, 5)
    const inward = offsetEdgeChains(chains, 4.0, [5, 5]);
    expect(inward).toHaveLength(1);
    expect(inward[0]).toEqual([
      [0, 4],
      [6, 4],
      [6, 10],
    ]);
  });

  it('offsets closed rectangle outward and inward accurately and handles full inward collapse', () => {
    const rect: Coord2D[] = [
      [100, 100],
      [120, 100],
      [120, 112],
      [100, 112],
      [100, 100],
    ];

    const outward = offsetEdgeChains([rect], 4.0, 'outward');
    expect(outward).toHaveLength(1);
    expect(Math.abs(Math.abs(signedRingArea(outward[0])) - 28 * 20)).toBeLessThan(1e-6);
    for (let i = 0; i < outward[0].length - 1; i++) {
      const mid: Coord2D = [
        0.5 * (outward[0][i][0] + outward[0][i + 1][0]),
        0.5 * (outward[0][i][1] + outward[0][i + 1][1]),
      ];
      let minD = Infinity;
      for (let j = 0; j < rect.length - 1; j++) {
        minD = Math.min(
          minD,
          pointToSegmentDist(mid[0], mid[1], rect[j][0], rect[j][1], rect[j + 1][0], rect[j + 1][1])
            .dist,
        );
      }
      expect(Math.abs(minD - 4.0)).toBeLessThan(1e-6);
    }

    const inward = offsetEdgeChains([rect], 3.0, 'inward');
    expect(inward).toHaveLength(1);
    expect(Math.abs(Math.abs(signedRingArea(inward[0])) - 14 * 6)).toBeLessThan(1e-6);

    // 7 m inward on a 12 m tall rectangle collapses completely without crashing
    const collapsed = offsetEdgeChains([rect], 7.0, 'inward');
    expect(collapsed).toHaveLength(0);
  });

  it('safely skips degenerate chains, duplicate vertices, NaN coordinates, and zero-area rings', () => {
    const chains: Coord2D[][] = [
      [[0, 0]],
      [[5, 5], [5, 5]],
      [[NaN, 0], [10, 0]],
      [[0, 0], [5, 0], [10, 0], [0, 0]], // zero-area closed ring
      [[0, 0], [5, 0], [5, 0], [10, 0]], // valid line with duplicate interior vertex
    ];
    const stitched = stitchPolylinesForOffset(chains);
    expect(stitched).toHaveLength(2); // zero-area closed ring + valid line

    const offsets = offsetEdgeChains(stitched, 2.5, 'outward');
    expect(offsets).toHaveLength(1);
    expect(offsets[0]).toHaveLength(3);
    expect(offsets[0].every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))).toBe(true);
    expect(Math.abs(offsets[0][0][1] - -2.5)).toBeLessThan(1e-9);
    expect(Math.abs(offsets[0][1][1] - -2.5)).toBeLessThan(1e-9);
    expect(Math.abs(offsets[0][2][1] - -2.5)).toBeLessThan(1e-9);
  });

  it('supports DrawController multi-edge selection, live pointerMove flip, commit and single-step Undo', () => {
    const graph = new PlanarGraph();
    const idsA = graph.addEdge(
      [
        [0, 0],
        [10, 0],
      ],
      ['anvandningsgrans'],
    );
    // Reversed second edge forming an L-shape
    const idsB = graph.addEdge(
      [
        [10, 10],
        [10, 0],
      ],
      ['anvandningsgrans'],
    );
    const ctrl = new DrawController(graph);
    ctrl.setTool('select');
    ctrl.setSelectedItems([
      { kind: 'edge', id: idsA[0] },
      { kind: 'edge', id: idsB[0] },
    ]);

    expect(ctrl.hasOffsettableSelection()).toBe(true);
    expect(ctrl.startOffsetFromSelection({ distanceM: 4.0, direction: 'click' })).toBe(true);
    expect(ctrl.getDraftState().selectionOffsetActive).toBe(true);

    // Move cursor to outside side -> preview flips outward
    ctrl.pointerMove([15, -5], 0.25);
    let previews = ctrl.getDraftState().offsetPreviews;
    expect(previews).toHaveLength(1);
    expect(previews[0][1][0]).toBeCloseTo(14, 6);
    expect(previews[0][1][1]).toBeCloseTo(-4, 6);

    // Move cursor to inside side -> preview flips inward
    ctrl.pointerMove([5, 5], 0.25);
    previews = ctrl.getDraftState().offsetPreviews;
    expect(previews).toHaveLength(1);
    expect(previews[0][1][0]).toBeCloseTo(6, 6);
    expect(previews[0][1][1]).toBeCloseTo(4, 6);

    const edgesBeforeCommit = graph.edges.size;
    expect(
      ctrl.commitDirectionalOffsetFromSelection({
        distanceM: 4.0,
        sidePt: [5, 5],
        role: 'egenskapsgrans',
      }),
    ).toBe(true);

    expect(ctrl.getDraftState().selectionOffsetActive).toBe(false);
    expect(graph.edges.size).toBeGreaterThan(edgesBeforeCommit);
    const newEdges = Array.from(graph.edges.values()).filter((e) =>
      e.roles.includes('egenskapsgrans'),
    );
    expect(newEdges.length).toBeGreaterThanOrEqual(1);

    // Single Undo reverts all newly created offset edges cleanly
    expect(ctrl.undo()).toBe(true);
    expect(graph.edges.size).toBe(edgesBeforeCommit);
  });

  it('offsets a selected polygon face (including courtyard hole) and undoes in one step', () => {
    const graph = new PlanarGraph();
    const outer: Coord2D[] = [
      [0, 0],
      [40, 0],
      [40, 40],
      [0, 40],
      [0, 0],
    ];
    const hole: Coord2D[] = [
      [12, 12],
      [12, 28],
      [28, 28],
      [28, 12],
      [12, 12],
    ];
    const faceId = graph.addFace(
      'anvandningsomrade',
      outer,
      [hole],
      { beteckning: 'B' },
      'anvandningsgrans',
    );
    const ctrl = new DrawController(graph);
    ctrl.setTool('select');
    ctrl.setSelection({ kind: 'face', id: faceId });

    expect(ctrl.startOffsetFromSelection({ distanceM: 4.0, direction: 'inward' })).toBe(true);
    const previews = ctrl.getDraftState().offsetPreviews;
    expect(previews).toHaveLength(2);
    // Outer shrinks 40x40 -> 32x32 (area 1024), hole expands 16x16 -> 24x24 (area 576)
    const areas = previews.map((p) => Math.abs(signedRingArea(p))).sort((a, b) => a - b);
    expect(areas[0]).toBeCloseTo(24 * 24, 3);
    expect(areas[1]).toBeCloseTo(32 * 32, 3);

    const edgesBefore = graph.edges.size;
    expect(ctrl.commitDirectionalOffsetFromSelection({ distanceM: 4.0, direction: 'inward' })).toBe(
      true,
    );
    expect(graph.edges.size).toBeGreaterThan(edgesBefore);

    // Single Undo step removes both offset rings
    expect(ctrl.undo()).toBe(true);
    expect(graph.edges.size).toBe(edgesBefore);
  });

  it('avoids double-offsetting when selectInBox selects both face and its boundary edges', () => {
    const graph = new PlanarGraph();
    graph.addFace(
      'anvandningsomrade',
      [
        [0, 0],
        [20, 0],
        [20, 20],
        [0, 20],
        [0, 0],
      ],
      [],
      { beteckning: 'B' },
      'anvandningsgrans',
    );
    const ctrl = new DrawController(graph);
    ctrl.setTool('select');
    ctrl.selectInBox([-5, -5], [25, 25], 'window');
    expect(ctrl.startOffsetFromSelection({ distanceM: 4.0, direction: 'inward' })).toBe(true);
    expect(ctrl.getDraftState().offsetPreviews).toHaveLength(1);
    expect(Math.abs(signedRingArea(ctrl.getDraftState().offsetPreviews[0]))).toBeCloseTo(
      12 * 12,
      3,
    );
  });

  it('supports direct grip drag in Markera (Q) with grundkarta snapping and 1-step Undo', () => {
    const graph = new PlanarGraph();
    const faceId = graph.addFace(
      'anvandningsomrade',
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
      ],
      [],
      { beteckning: 'B' },
      'anvandningsgrans',
    );
    const grundkartaTarget: EngineFeature = {
      fid: 1,
      geometry: {
        type: 'LineString',
        coordinates: [
          [14, 0],
          [14, 14],
        ],
      },
      properties: { dxf_layer: 'FASTIGHETSGRANS' },
    };

    const ctrl = new DrawController(graph, [grundkartaTarget]);
    ctrl.setTool('select');
    ctrl.setSelection({ kind: 'face', id: faceId });

    // Hovering over corner (10, 10) activates grip hover feedback
    ctrl.pointerMove([10.05, 9.95], 0.25);
    const hoverDraft = ctrl.getDraftState();
    expect(hoverDraft.hoveredSelectGrip?.kind).toBe('node');
    expect(hoverDraft.liveHud?.extraLabel).toContain('Dra punkt för att flytta');

    // Drag corner (10, 10) near grundkarta endpoint (14, 14) -> snaps to (14, 14)
    ctrl.pointerDown([10, 10], 0.25);
    expect(ctrl.getDraftState().activeVertexDrag).toBeNull(); // still pending until > 4 px
    ctrl.pointerMove([13.6, 13.7], 0.25);
    expect(ctrl.getDraftState().activeVertexDrag?.kind).toBe('node');
    ctrl.pointerUp([13.6, 13.7], 0.25);
    expect(ctrl.getDraftState().activeVertexDrag).toBeNull();

    const movedFace = graph.faces.get(faceId)!;
    const hasSnappedCorner = movedFace.outer.some(
      ([x, y]) => Math.abs(x - 14) < 1e-6 && Math.abs(y - 14) < 1e-6,
    );
    expect(hasSnappedCorner).toBe(true);

    // 1-step Undo restores exact original (10, 10) corner
    expect(ctrl.undo()).toBe(true);
    const restoredFace = graph.faces.get(faceId)!;
    expect(
      restoredFace.outer.some(([x, y]) => Math.abs(x - 10) < 1e-6 && Math.abs(y - 10) < 1e-6),
    ).toBe(true);
  });

  it('treats < 4 px click on a selected grip in Markera (Q) as normal click without mutating', () => {
    const graph = new PlanarGraph();
    const edgeIds = graph.addEdge(
      [
        [0, 0],
        [5, 0],
        [10, 0],
      ],
      ['egenskapsgrans'],
    );
    const ctrl = new DrawController(graph);
    ctrl.setTool('select');
    ctrl.setSelection({ kind: 'edge', id: edgeIds[0] });

    // Micro-movement < 4 px (0.2 m at 0.25 m/px = 0.8 px) -> regular click, no mutation
    ctrl.pointerDown([5, 0], 0.25);
    ctrl.pointerMove([5.2, 0.1], 0.25);
    ctrl.pointerUp([5.2, 0.1], 0.25);

    expect(ctrl.canUndo()).toBe(false);
    expect(graph.getEdgePolyline(edgeIds[0])[1]).toEqual([5, 0]);

    // Dragging interior vertex >= 4 px moves it and supports 1-step Undo
    ctrl.setSelection({ kind: 'edge', id: edgeIds[0] });
    ctrl.pointerDown([5, 0], 0.25);
    ctrl.pointerMove([5, 3], 0.25);
    ctrl.pointerUp([5, 3], 0.25);
    expect(ctrl.canUndo()).toBe(true);
    expect(graph.getEdgePolyline(edgeIds[0])[1]).toEqual([5, 3]);
    expect(ctrl.undo()).toBe(true);
    expect(graph.getEdgePolyline(edgeIds[0])[1]).toEqual([5, 0]);
  });
});
