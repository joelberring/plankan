import type { Coord2D } from '../../../engine';
import type {
  CadOverlayBoundaryEdge,
  CadOverlayInput,
  CadOverlaySelectionBox,
  CadOverlayVertexHandle,
} from '../../../render/mapView';
import type { DrawController } from '../../tools/drawController';
import type { Step2State } from './types';

export function collectUnboundBoundaryEdges(
  controller: DrawController,
): CadOverlayBoundaryEdge[] {
  const faceBoundEdgeIds = new Set<string>();
  for (const face of controller.graph.faces.values()) {
    for (const eid of face.edgeIds) faceBoundEdgeIds.add(eid);
  }
  const out: CadOverlayBoundaryEdge[] = [];
  for (const edge of controller.graph.edges.values()) {
    if (faceBoundEdgeIds.has(edge.id) && !edge.roles.includes('administrativ_grans')) continue;
    const role = edge.roles.find(
      (r) =>
        r === 'administrativ_grans' ||
        r === 'planomradesgrans' ||
        r === 'anvandningsgrans' ||
        r === 'egenskapsgrans' ||
        r === 'sekundar_egenskapsgrans',
    );
    if (!role) continue;
    const poly = controller.graph.getEdgePolyline(edge.id);
    if (poly.length >= 2) {
      const label =
        role === 'administrativ_grans'
          ? String(edge.properties['beteckning'] ?? '').trim() ||
            String(edge.properties['anteckning'] ?? '').trim() ||
            undefined
          : undefined;
      out.push({ points: poly, role, label });
    }
  }
  return out;
}

export function buildOverlayFromController(
  controller: DrawController,
  highlightPoint: Step2State['highlightPoint'],
  showUnboundBoundaries: boolean,
  selectionBox: CadOverlaySelectionBox | null = null,
): CadOverlayInput {
  const draft = controller.getDraftState();
  const selectedItems = controller.getSelectedItems();

  const selectedPolygonRings: Coord2D[][] = [];
  const selectedLines: Coord2D[][] = [];
  const selectedPoints: Coord2D[] = [];
  const editableVertices: CadOverlayVertexHandle[] = [];
  const seenGripKeys = new Set<string>();
  const hoveredGrip = draft.hoveredSelectGrip;
  const pushEditableVertex = (coord: Coord2D, kind: 'node' | 'vertex', forceActive = false): void => {
    if (editableVertices.length >= 200) return;
    const key = `${coord[0].toFixed(4)}:${coord[1].toFixed(4)}:${kind}`;
    if (seenGripKeys.has(key)) return;
    seenGripKeys.add(key);
    const isHovered =
      forceActive ||
      (hoveredGrip !== null &&
        Math.hypot(hoveredGrip.coord[0] - coord[0], hoveredGrip.coord[1] - coord[1]) <= 1e-4);
    editableVertices.push({ coord, kind, active: isHovered || undefined });
  };
  const selectedIllLineIds = new Set<string>();
  const selectedPointIds = new Set<string>();

  for (const sel of selectedItems) {
    if (sel.kind === 'face') {
      const face = controller.graph.faces.get(sel.id);
      if (face) {
        selectedPolygonRings.push(face.outer, ...face.holes);
        for (const eid of face.edgeIds) {
          const poly = controller.graph.getEdgePolyline(eid);
          for (let i = 0; i < poly.length; i++) {
            pushEditableVertex(poly[i], i === 0 || i === poly.length - 1 ? 'node' : 'vertex');
          }
        }
      }
    } else if (sel.kind === 'edge') {
      const poly = controller.graph.getEdgePolyline(sel.id);
      if (poly.length >= 2) {
        selectedLines.push(poly);
        const edgeObj = controller.graph.edges.get(sel.id);
        const isArcEdge = Boolean(edgeObj?.properties['arc_json']) && poly.length > 12;
        if (isArcEdge) {
          pushEditableVertex(poly[0], 'node');
          pushEditableVertex(poly[Math.floor(poly.length / 2)], 'vertex');
          pushEditableVertex(poly[poly.length - 1], 'node');
        } else {
          for (let i = 0; i < poly.length; i++) {
            pushEditableVertex(poly[i], i === 0 || i === poly.length - 1 ? 'node' : 'vertex');
          }
        }
      }
    } else if (sel.kind === 'node') {
      const n = controller.graph.nodes.get(sel.id);
      if (n) {
        pushEditableVertex([n.x, n.y], 'node', true);
      }
    } else if (sel.kind === 'point') {
      const pt = controller.graph.points.get(sel.id);
      if (pt) {
        selectedPointIds.add(pt.id);
        if (String(pt.properties['typ'] ?? '').toLowerCase() !== 'illustration_text') {
          selectedPoints.push([pt.x, pt.y]);
        }
      }
    } else if (sel.kind === 'illustration_linje') {
      selectedIllLineIds.add(sel.id);
    } else if (sel.kind === 'admin') {
      const af = controller.graph.adminFeatures.get(sel.id);
      if (af?.geometry && af.geometry.type === 'MultiPolygon') {
        for (const poly of af.geometry.coordinates) {
          for (const ring of poly) {
            selectedPolygonRings.push(ring.map((c) => [c[0], c[1]]));
          }
        }
      }
    }
  }

  if (
    selectedItems.length === 0 &&
    (draft.tool === 'move_vertex' ||
      draft.tool === 'add_vertex' ||
      draft.tool === 'remove_vertex')
  ) {
    for (const n of controller.graph.nodes.values()) {
      editableVertices.push({ coord: [n.x, n.y], kind: 'node' });
    }
  }

  const illustrationLines = controller.graph.getIllustrationLines().map((il) => ({
    id: il.id,
    points: il.coords,
    selected: selectedIllLineIds.has(il.id),
  }));

  const illustrationTexts: Array<{
    readonly id: string;
    readonly coord: readonly [number, number];
    readonly text: string;
    readonly fontSizePt: number;
    readonly rotationDeg: number;
    readonly selected: boolean;
  }> = [];
  for (const pt of controller.graph.points.values()) {
    if (pt.layer !== 'illustration_punkt') continue;
    if (String(pt.properties['typ'] ?? '').toLowerCase() !== 'illustration_text') continue;
    const textVal = String(pt.properties['label'] ?? pt.properties['text'] ?? '').trim();
    if (!textVal) continue;
    const sizeRaw = Number(pt.properties['font_size_pt'] ?? pt.properties['radius_m'] ?? 11);
    const rotRaw = Number(pt.properties['rotation_deg'] ?? 0);
    illustrationTexts.push({
      id: pt.id,
      coord: [pt.x, pt.y],
      text: textVal,
      fontSizePt: Number.isFinite(sizeRaw) && sizeRaw > 0 ? sizeRaw : 11,
      rotationDeg: Number.isFinite(rotRaw) ? rotRaw : 0,
      selected: selectedPointIds.has(pt.id),
    });
  }

  if (!draft.selectionOffsetActive && draft.offsetPreview && draft.offsetPreview.length >= 2) {
    selectedLines.push([...draft.offsetPreview]);
  }
  if (draft.hoveredEdgeForLineAttach && draft.hoveredEdgeForLineAttach.length >= 2) {
    selectedLines.push([...draft.hoveredEdgeForLineAttach]);
  }

  let previewPolygonRings: Coord2D[][] | undefined;
  let previewValid: boolean | undefined;
  let previewTone: 'add' | 'remove' | 'warn' | undefined;
  const openGaps = draft.magicFillPreview && !draft.magicFillPreview.ok
    ? draft.magicFillPreview.openGaps
    : undefined;
  const looseEnds = draft.magicFillPreview
    ? !draft.magicFillPreview.ok
      ? draft.magicFillPreview.looseEnds
      : draft.magicFillPreview.interiorLooseEnds &&
          draft.magicFillPreview.interiorLooseEnds.length > 0
        ? draft.magicFillPreview.interiorLooseEnds
        : undefined
    : undefined;

  if (draft.magicFillPreview?.ok) {
    previewPolygonRings = [draft.magicFillPreview.outer, ...draft.magicFillPreview.holes];
    previewValid = true;
    if (draft.stampInspection) {
      if (
        draft.stampInspection.predictedAction === 'remove' ||
        draft.stampInspection.predictedAction === 'punch_out'
      ) {
        previewTone = 'remove';
      } else if (draft.stampInspection.formMismatchWarning) {
        previewTone = 'warn';
      } else {
        previewTone = 'add';
      }
    }
  } else if (draft.rectPreview && draft.rectPreview.length >= 3) {
    previewPolygonRings = [[...draft.rectPreview]];
    previewValid = true;
  }

  const cadPickPreview = draft.cadPickPreview
    ? {
        coords: draft.cadPickPreview.coords,
        isPolygon: draft.cadPickPreview.kind === 'polygon',
      }
    : null;

  const previewTarget: Coord2D | null =
    draft.draftPoints.length > 0 &&
    draft.tool !== 'measure' &&
    draft.tool !== 'arc_3pt' &&
    draft.tool !== 'transform'
      ? (draft.snapHit?.at ?? draft.otrackHit?.at ?? draft.cursorPoint)
      : null;

  const smartGuideLines = draft.smartGuide
    ? [
        ...draft.smartGuide.guideLines.map((gl) => ({
          a: gl[0],
          b: gl[1],
          kind: draft.smartGuide!.kind,
        })),
        ...draft.smartGuide.alignLines.map((al) => ({
          a: al[0],
          b: al[1],
          kind: 'align',
        })),
      ]
    : undefined;

  return {
    draftPoints:
      draft.tool === 'measure' || draft.tool === 'arc_3pt' || draft.tool === 'transform'
        ? []
        : draft.draftPoints,
    previewLineTo: previewTarget,
    previewPolygonRings,
    previewValid,
    previewTone,
    cadPickPreview,
    openGaps,
    looseEnds,
    smartGuideLines,
    unboundBoundaryEdges: showUnboundBoundaries
      ? collectUnboundBoundaryEdges(controller)
      : [],
    illustrationLines,
    illustrationTexts,
    hoveredDeleteTarget: draft.hoveredDeleteTarget
      ? {
          rings: draft.hoveredDeleteTarget.rings,
          lines: draft.hoveredDeleteTarget.lines,
          points: draft.hoveredDeleteTarget.points,
        }
      : null,
    selectionBox,
    // Crisp AutoCAD OSNAP vector symbols & HUD are rendered by drawCadEnhancements
    snapMarker: null,
    selectedPolygonRings,
    selectedLines,
    selectedPoints,
    editableVertices,
    highlightPoint: highlightPoint ?? null,
  };
}
