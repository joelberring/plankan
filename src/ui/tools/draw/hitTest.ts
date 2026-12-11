import {
  dist2D,
  pointInFace2D,
  pointToSegmentDist,
  type Coord2D,
  type FaceLayerName,
  type TransformTarget,
} from '../../../engine';
import { getTopSelection, pickToleranceM } from './state';
import {
  formatSymbolTypLabelSv,
  type DrawContext,
  type HoveredDeleteTarget,
  type PointerModifiers,
  type SelectGripTarget,
} from './types';
import { getStackedUseFacesAt } from './vertical';

export function hitTestIllustrationText(
  ctx: DrawContext,
  rawPt: Coord2D,
  tolM: number,
): string | null {
  let bestId: string | null = null;
  let bestD = tolM * 1.6;
  for (const p of ctx.graph.points.values()) {
    if (p.layer !== 'illustration_punkt') continue;
    if (String(p.properties['typ'] ?? '').toLowerCase() !== 'illustration_text') continue;
    const d = dist2D(rawPt[0], rawPt[1], p.x, p.y);
    if (d <= bestD) {
      bestD = d;
      bestId = p.id;
    }
  }
  return bestId;
}

export function hitTestNode(ctx: DrawContext, pt: Coord2D, tolM: number): string | null {
  let bestId: string | null = null;
  let bestD = tolM;
  for (const node of ctx.graph.nodes.values()) {
    const d = dist2D(pt[0], pt[1], node.x, node.y);
    if (d <= bestD) {
      bestD = d;
      bestId = node.id;
    }
  }
  return bestId;
}

export function hitTestPoint(ctx: DrawContext, pt: Coord2D, tolM: number): string | null {
  let bestId: string | null = null;
  let bestD = tolM;
  for (const p of ctx.graph.points.values()) {
    const d = dist2D(pt[0], pt[1], p.x, p.y);
    if (d <= bestD) {
      bestD = d;
      bestId = p.id;
    }
  }
  return bestId;
}

export function hitTestEdge(
  ctx: DrawContext,
  pt: Coord2D,
  tolM: number,
): {
  readonly edgeId: string;
  readonly segmentIndex: number;
  readonly vertexIndex: number | null;
  readonly proj: Coord2D;
} | null {
  let best: {
    edgeId: string;
    segmentIndex: number;
    vertexIndex: number | null;
    proj: Coord2D;
    dist: number;
  } | null = null;

  for (const edge of ctx.graph.edges.values()) {
    const poly = ctx.graph.getEdgePolyline(edge.id);
    let vHit: number | null = null;
    let vDist = tolM;
    for (let i = 0; i < poly.length; i++) {
      const d = dist2D(pt[0], pt[1], poly[i][0], poly[i][1]);
      if (d <= vDist) {
        vDist = d;
        vHit = i;
      }
    }

    for (let i = 0; i < poly.length - 1; i++) {
      const p = pointToSegmentDist(
        pt[0],
        pt[1],
        poly[i][0],
        poly[i][1],
        poly[i + 1][0],
        poly[i + 1][1],
      );
      if (p.dist <= tolM && (!best || p.dist < best.dist)) {
        best = {
          edgeId: edge.id,
          segmentIndex: i,
          vertexIndex: vHit,
          proj: [p.x, p.y],
          dist: p.dist,
        };
      }
    }
  }
  if (!best) return null;
  return {
    edgeId: best.edgeId,
    segmentIndex: best.segmentIndex,
    vertexIndex: best.vertexIndex,
    proj: best.proj,
  };
}

export function hitTestIllustrationLine(
  ctx: DrawContext,
  pt: Coord2D,
  tolM: number,
): string | null {
  let bestId: string | null = null;
  let bestD = tolM;
  for (const il of ctx.graph.getIllustrationLines()) {
    for (let i = 0; i < il.coords.length - 1; i++) {
      const p = pointToSegmentDist(
        pt[0],
        pt[1],
        il.coords[i][0],
        il.coords[i][1],
        il.coords[i + 1][0],
        il.coords[i + 1][1],
      );
      if (p.dist <= bestD) {
        bestD = p.dist;
        bestId = il.id;
      }
    }
  }
  return bestId;
}

export function hitTestFace(
  ctx: DrawContext,
  pt: Coord2D,
  preferredLayer?: FaceLayerName,
  cycleIfSelected = false,
): string | null {
  const { state, graph } = ctx;
  const sel = getTopSelection(state);
  if (cycleIfSelected) {
    const anvStack = getStackedUseFacesAt(ctx, pt);
    const egAtPt = Array.from(graph.faces.values()).filter(
      (f) => f.layer === 'egenskapsomrade' && pointInFace2D(pt[0], pt[1], f.outer, f.holes),
    );
    if (preferredLayer === 'anvandningsomrade' && anvStack.length > 0) {
      if (sel?.kind === 'face') {
        const curIdx = anvStack.findIndex((s) => s.id === sel.id);
        if (curIdx >= 0 && anvStack.length > 1) {
          return anvStack[(curIdx + 1) % anvStack.length].id;
        }
      }
      return anvStack[0].id;
    }
    if (!preferredLayer && egAtPt.length + anvStack.length > 1) {
      const cycleIds = [...egAtPt.map((f) => f.id), ...anvStack.map((s) => s.id)];
      if (sel?.kind === 'face') {
        const curIdx = cycleIds.indexOf(sel.id);
        if (curIdx >= 0) {
          return cycleIds[(curIdx + 1) % cycleIds.length];
        }
      }
      return cycleIds[0];
    }
  }

  const order: FaceLayerName[] = preferredLayer
    ? [preferredLayer, 'egenskapsomrade', 'anvandningsomrade', 'planomrade', 'illustration_yta']
    : ['egenskapsomrade', 'anvandningsomrade', 'planomrade', 'illustration_yta'];

  for (const layer of order) {
    for (const face of graph.faces.values()) {
      if (face.layer !== layer) continue;
      if (pointInFace2D(pt[0], pt[1], face.outer, face.holes)) {
        return face.id;
      }
    }
  }
  return null;
}

export function resolveSelectionTarget(
  ctx: DrawContext,
  rawPt: Coord2D,
  pickTolM: number,
): TransformTarget | null {
  const ptId = hitTestPoint(ctx, rawPt, pickTolM);
  if (ptId) return { kind: 'point', id: ptId };
  const edgeHit = hitTestEdge(ctx, rawPt, pickTolM);
  if (edgeHit) return { kind: 'edge', id: edgeHit.edgeId };
  const faceId = hitTestFace(ctx, rawPt, undefined, true);
  if (faceId) return { kind: 'face', id: faceId };
  return null;
}

export function hitTestSelectedGrip(
  ctx: DrawContext,
  pt: Coord2D,
  tolM: number,
): SelectGripTarget | null {
  const { state, graph } = ctx;
  if (state.selectedItems.length === 0) return null;
  let best: { target: SelectGripTarget; dist: number; prio: number } | null = null;
  const consider = (target: SelectGripTarget, prio: number): void => {
    const d = dist2D(pt[0], pt[1], target.coord[0], target.coord[1]);
    if (d > tolM) return;
    if (
      !best ||
      d < best.dist - 1e-6 ||
      (Math.abs(d - best.dist) <= 1e-6 && prio < best.prio)
    ) {
      best = { target, dist: d, prio };
    }
  };

  const considerEdgeGrips = (edgeId: string): void => {
    const edge = graph.edges.get(edgeId);
    if (!edge) return;
    const poly = graph.getEdgePolyline(edgeId);
    if (poly.length < 2) return;
    const fromNode = graph.nodes.get(edge.from);
    if (fromNode) {
      consider({ kind: 'node', id: fromNode.id, coord: [fromNode.x, fromNode.y] }, 1);
    }
    const toNode = graph.nodes.get(edge.to);
    if (toNode) {
      consider({ kind: 'node', id: toNode.id, coord: [toNode.x, toNode.y] }, 1);
    }
    for (let i = 1; i < poly.length - 1; i++) {
      consider(
        {
          kind: 'edge_vertex',
          id: edge.id,
          vertexIndex: i,
          coord: [poly[i][0], poly[i][1]],
        },
        2,
      );
    }
  };

  for (const item of state.selectedItems) {
    if (item.kind === 'point') {
      const p = graph.points.get(item.id);
      if (p) {
        consider({ kind: 'point', id: p.id, coord: [p.x, p.y] }, 0);
      }
    } else if (item.kind === 'node') {
      const n = graph.nodes.get(item.id);
      if (n) {
        consider({ kind: 'node', id: n.id, coord: [n.x, n.y] }, 1);
      }
    } else if (item.kind === 'edge') {
      considerEdgeGrips(item.id);
    } else if (item.kind === 'face') {
      const face = graph.faces.get(item.id);
      if (face) {
        for (const eid of face.edgeIds) {
          considerEdgeGrips(eid);
        }
      }
    }
  }

  return best ? (best as { target: SelectGripTarget }).target : null;
}

export function hitTestSelectedGripAt(
  ctx: DrawContext,
  rawPt: Coord2D,
  meterPerPx = 0.25,
  modifiers?: PointerModifiers,
): SelectGripTarget | null {
  return hitTestSelectedGrip(ctx, rawPt, pickToleranceM(meterPerPx, modifiers));
}

export function resolveDeleteTargetAt(
  ctx: DrawContext,
  rawPt: Coord2D,
  pickTolM: number,
): HoveredDeleteTarget | null {
  const { graph } = ctx;
  const ptId = hitTestPoint(ctx, rawPt, pickTolM);
  if (ptId) {
    const pt = graph.points.get(ptId);
    if (pt) {
      const isIllText =
        pt.layer === 'illustration_punkt' &&
        String(pt.properties['typ'] ?? '').toLowerCase() === 'illustration_text';
      const ptName = isIllText
        ? `Illustrationstext «${String(pt.properties['label'] ?? '')}»`
        : String(pt.properties['beteckning'] ?? '').trim() ||
          formatSymbolTypLabelSv(String(pt.properties['symbol_typ'] ?? '')) ||
          'Egenskapspunkt';
      return {
        sel: { kind: 'point', id: ptId },
        label: `Ta bort: ${ptName}`,
        points: [[pt.x, pt.y]],
      };
    }
  }

  const illLineId = hitTestIllustrationLine(ctx, rawPt, pickTolM);
  if (illLineId) {
    const line = graph.getIllustrationLines().find((l) => l.id === illLineId);
    if (line) {
      return {
        sel: { kind: 'illustration_linje', id: illLineId },
        label: 'Ta bort: Illustrationslinje',
        lines: [line.coords],
      };
    }
  }

  const edgeHit = hitTestEdge(ctx, rawPt, pickTolM);
  if (edgeHit) {
    const edge = graph.edges.get(edgeHit.edgeId);
    const poly = graph.getEdgePolyline(edgeHit.edgeId);
    if (edge && poly.length >= 2) {
      let edgeName = 'Egenskapsgräns';
      if (edge.roles.includes('egenskapslinje')) {
        const provs = graph.getEdgeLineProvisions(edge.id);
        const names = provs
          .map(
            (pr) =>
              String(pr['beteckning'] ?? '').trim() ||
              formatSymbolTypLabelSv(String(pr['symbol_typ'] ?? '')),
          )
          .filter(Boolean);
        edgeName = names.length > 0 ? names.join(' + ') : 'Egenskapslinje';
      } else if (edge.roles.includes('administrativ_grans')) {
        edgeName = 'Administrativ gräns';
      } else if (edge.roles.includes('sekundar_egenskapsgrans')) {
        edgeName = 'Sekundär egenskapsgräns';
      } else if (edge.roles.includes('planomradesgrans')) {
        edgeName = 'Plangräns';
      } else if (edge.roles.includes('anvandningsgrans')) {
        edgeName = 'Användningsgräns';
      }
      return {
        sel: { kind: 'edge', id: edge.id },
        label: `Ta bort: ${edgeName}`,
        lines: [poly],
      };
    }
  }

  const faceId = hitTestFace(ctx, rawPt);
  if (faceId) {
    const face = graph.faces.get(faceId);
    if (face) {
      let faceName = 'Yta';
      if (face.layer === 'anvandningsomrade') {
        const bet =
          String(face.properties['kombinerad_beteckning'] ?? '').trim() ||
          String(face.properties['primar_beteckning'] ?? '').trim();
        faceName = bet ? `Yta ${bet}` : 'Användningsyta';
      } else if (face.layer === 'egenskapsomrade') {
        const sym = formatSymbolTypLabelSv(String(face.properties['symbol_typ'] ?? ''));
        const bet = String(face.properties['beteckning'] ?? '').trim();
        faceName = sym || bet || 'Egenskapsyta';
      } else if (face.layer === 'planomrade') {
        faceName = 'Planområde';
      } else if (face.layer === 'illustration_yta') {
        faceName = 'Illustrationsyta';
      }
      return {
        sel: { kind: 'face', id: face.id },
        label: `Ta bort: ${faceName}`,
        rings: [face.outer, ...face.holes],
      };
    }
  }

  return null;
}
