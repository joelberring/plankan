import {
  deleteSelectionWithCleanup,
  getOverlappingFacesAtPoint,
  pointInFace2D,
  type Coord2D,
  type FeatureProperties,
  type GraphSelectionTarget,
} from '../../../engine';
import { recordMutation } from './history';
import {
  hitTestEdge,
  hitTestFace,
  hitTestIllustrationLine,
  hitTestNode,
  hitTestPoint,
} from './hitTest';
import { syncSelectionOffsetAfterSelectionChange } from './selectionOffset';
import { formatVerticalLayerSpan, segmentsIntersect2D } from './state';
import {
  formatSymbolTypLabelSv,
  type CadSelection,
  type DrawContext,
  type LegendMatchCriteria,
  type PointerModifiers,
  type SelectionSummary,
} from './types';
import { getStackedUseFacesAt } from './vertical';

export function setSelection(ctx: DrawContext, selection: CadSelection | null): void {
  const { state } = ctx;
  state.selectedItems = selection ? [selection] : [];
  state.lastSelectClickPt = null;
  syncSelectionOffsetAfterSelectionChange(ctx);
  ctx.emit();
}

export function selectFeaturesForLegendItem(
  ctx: DrawContext,
  spec: LegendMatchCriteria,
): {
  readonly matched: readonly CadSelection[];
  readonly bbox: readonly [number, number, number, number] | null;
} {
  const { graph } = ctx;
  const cleanStr = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());
  const targetKat = cleanStr(spec.katalogUuid);
  const targetBet = cleanStr(spec.beteckning);
  const targetForm = cleanStr(spec.formulering);
  const targetSym = cleanStr(spec.symbolTyp).toLowerCase();

  const matchesProps = (props: FeatureProperties, isAnv: boolean): boolean => {
    const kat = cleanStr(props['katalog_uuid']);
    const bet = isAnv
      ? cleanStr(props['primar_beteckning']) || cleanStr(props['kombinerad_beteckning'])
      : cleanStr(props['beteckning']);
    const komb = isAnv ? cleanStr(props['kombinerad_beteckning']) : '';
    const form = cleanStr(props['formulering']);
    const sym = cleanStr(props['symbol_typ']).toLowerCase();

    if (isAnv) {
      const secBet = cleanStr(props['sekundar_anvandning']);
      const secKat = cleanStr(props['sekundar_katalog_uuid']);
      const matchesSec =
        Boolean(secBet) &&
        Boolean(targetBet) &&
        secBet === targetBet &&
        (!secKat || !targetKat || secKat === targetKat);
      if (matchesSec) return true;
    }

    if (targetKat && kat === targetKat) {
      if (targetBet && targetForm) {
        return (bet === targetBet || komb === targetBet) && (!form || form === targetForm);
      }
      if (targetForm) return !form || form === targetForm;
      if (targetBet) return bet === targetBet || komb === targetBet;
      return true;
    }

    if (targetBet && targetForm) {
      return (bet === targetBet || komb === targetBet) && form === targetForm;
    }
    if (targetSym && sym === targetSym) {
      if (targetForm && form && form !== targetForm) return false;
      if (targetBet && bet && bet !== targetBet) return false;
      return true;
    }
    if (targetBet && (bet === targetBet || komb === targetBet)) {
      return !targetForm || !form || form === targetForm;
    }
    if (targetForm && form === targetForm) {
      return true;
    }
    return false;
  };

  const matched: CadSelection[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const expandCoord = (x: number, y: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  const expandRing = (ring: readonly Coord2D[]): void => {
    for (const [x, y] of ring) expandCoord(x, y);
  };

  if (spec.targetLayer === 'anvandningsomrade' || spec.targetLayer === 'egenskapsomrade') {
    for (const face of graph.faces.values()) {
      if (face.layer !== spec.targetLayer) continue;
      if (!matchesProps(face.properties, spec.targetLayer === 'anvandningsomrade')) continue;
      matched.push({ kind: 'face', id: face.id });
      expandRing(face.outer);
      for (const h of face.holes) expandRing(h);
    }
  } else if (spec.targetLayer === 'egenskapslinje') {
    for (const edge of graph.edges.values()) {
      if (!edge.roles.includes('egenskapslinje')) continue;
      const provs = graph.getEdgeLineProvisions(edge.id);
      if (!provs.some((pr) => matchesProps(pr, false))) continue;
      matched.push({ kind: 'edge', id: edge.id });
      expandRing(graph.getEdgePolyline(edge.id));
    }
  } else if (spec.targetLayer === 'egenskapspunkt') {
    for (const pt of graph.points.values()) {
      if (pt.layer !== 'egenskapspunkt') continue;
      if (!matchesProps(pt.properties, false)) continue;
      matched.push({ kind: 'point', id: pt.id });
      expandCoord(pt.x, pt.y);
    }
  } else if (spec.targetLayer === 'administrativ_bestammelse') {
    for (const af of graph.adminFeatures.values()) {
      if (!matchesProps(af.properties, false)) continue;
      matched.push({ kind: 'admin', id: af.id });
      if (af.geometry?.type === 'MultiPolygon') {
        for (const poly of af.geometry.coordinates) {
          for (const ring of poly) {
            for (const [x, y] of ring) expandCoord(x, y);
          }
        }
      }
    }
  }

  const bbox: readonly [number, number, number, number] | null =
    Number.isFinite(minX) && Number.isFinite(minY) && Number.isFinite(maxX) && Number.isFinite(maxY)
      ? [minX, minY, maxX, maxY]
      : null;
  return { matched, bbox };
}

export function setSelectedItems(ctx: DrawContext, items: readonly CadSelection[]): void {
  const deduped: CadSelection[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const key = `${item.kind}:${item.id}`;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(item);
    }
  }
  ctx.state.selectedItems = deduped;
  syncSelectionOffsetAfterSelectionChange(ctx);
  ctx.emit();
}

export function toggleSelectionItem(ctx: DrawContext, item: CadSelection): void {
  const { state } = ctx;
  const key = `${item.kind}:${item.id}`;
  const exists = state.selectedItems.some((s) => `${s.kind}:${s.id}` === key);
  if (exists) {
    state.selectedItems = state.selectedItems.filter((s) => `${s.kind}:${s.id}` !== key);
  } else {
    state.selectedItems = [...state.selectedItems, item];
  }
  syncSelectionOffsetAfterSelectionChange(ctx);
  ctx.emit();
}

export function getSelectionSummary(ctx: DrawContext): SelectionSummary {
  const { state, graph } = ctx;
  let faces = 0;
  let edges = 0;
  let points = 0;
  let lines = 0;
  let admins = 0;
  for (const item of state.selectedItems) {
    if (item.kind === 'face') {
      if (graph.faces.has(item.id)) faces += 1;
    } else if (item.kind === 'edge') {
      if (graph.edges.has(item.id)) edges += 1;
    } else if (item.kind === 'point') {
      if (graph.points.has(item.id)) points += 1;
    } else if (item.kind === 'illustration_linje') {
      if (graph.getIllustrationLines().some((l) => l.id === item.id)) lines += 1;
    } else if (item.kind === 'admin') {
      if (graph.adminFeatures.has(item.id)) admins += 1;
    }
  }
  const count = faces + edges + points + lines + admins;
  const parts: string[] = [];
  if (faces > 0) parts.push(`${faces} ${faces === 1 ? 'yta' : 'ytor'}`);
  const totalLines = edges + lines;
  if (totalLines > 0) parts.push(`${totalLines} ${totalLines === 1 ? 'linje' : 'linjer'}`);
  if (points > 0) parts.push(`${points} ${points === 1 ? 'punkt' : 'punkter'}`);
  if (admins > 0) parts.push(`${admins} admin`);
  return {
    count,
    faces,
    edges,
    points,
    lines,
    admins,
    text: parts.join(', '),
  };
}

export function selectAll(ctx: DrawContext): number {
  const { state, graph } = ctx;
  const all: CadSelection[] = [];
  for (const f of graph.faces.values()) {
    all.push({ kind: 'face', id: f.id });
  }
  for (const e of graph.edges.values()) {
    all.push({ kind: 'edge', id: e.id });
  }
  for (const pt of graph.points.values()) {
    all.push({ kind: 'point', id: pt.id });
  }
  for (const il of graph.getIllustrationLines()) {
    all.push({ kind: 'illustration_linje', id: il.id });
  }
  for (const af of graph.adminFeatures.values()) {
    if (af.geometry) {
      all.push({ kind: 'admin', id: af.id });
    }
  }
  state.selectedItems = all;
  if (all.length > 0) {
    const sum = getSelectionSummary(ctx);
    state.statusMessage = {
      kind: 'info',
      text: `Markerade alla objekt (${sum.text || `${all.length} st`}).`,
    };
  }
  ctx.emit();
  return all.length;
}

export function inspectHoveredObjectsForSelect(
  ctx: DrawContext,
  rawPt: Coord2D,
  pickTolM: number,
): string | null {
  const { graph } = ctx;
  const shorten = (s: string, maxLen: number): string =>
    s.length > maxLen ? `${s.slice(0, maxLen - 1).trimEnd()}…` : s;

  const formatPart = (bet: string, sym: string, form: string, maxFormLen: number): string => {
    const b = bet.replace(/#/g, '').trim();
    const s = formatSymbolTypLabelSv(sym);
    const label = b || s;
    const f = form.trim();
    if (label && f) {
      if (label.toLowerCase() === f.toLowerCase()) return label;
      return `${label} — ${shorten(f, maxFormLen)}`;
    }
    return label || (f ? shorten(f, maxFormLen) : '');
  };

  const parts: string[] = [];
  const seen = new Set<string>();
  const pushPart = (txt: string): void => {
    if (!txt || seen.has(txt)) return;
    seen.add(txt);
    parts.push(txt);
  };

  const faces = getOverlappingFacesAtPoint(graph, rawPt);
  const useFaces = faces.filter((f) => f.layer === 'anvandningsomrade');
  const egFaces = faces.filter((f) => f.layer === 'egenskapsomrade');
  const planFaces = faces.filter((f) => f.layer === 'planomrade');
  const stackedCount = useFaces.length + egFaces.length;
  const maxFormLen = stackedCount <= 1 ? 52 : 28;

  for (const f of useFaces) {
    pushPart(formatPart(f.beteckning, f.symbolTyp, f.formulering, maxFormLen));
  }
  for (const f of egFaces) {
    pushPart(formatPart(f.beteckning, f.symbolTyp, f.formulering, maxFormLen));
  }

  const ptId = hitTestPoint(ctx, rawPt, pickTolM);
  if (ptId) {
    const pt = graph.points.get(ptId);
    if (pt) {
      pushPart(
        formatPart(
          String(pt.properties['beteckning'] ?? ''),
          String(pt.properties['symbol_typ'] ?? ''),
          String(pt.properties['formulering'] ?? ''),
          maxFormLen,
        ),
      );
    }
  } else {
    const edgeHit = hitTestEdge(ctx, rawPt, pickTolM);
    if (edgeHit) {
      const edge = graph.edges.get(edgeHit.edgeId);
      if (edge && edge.roles.includes('egenskapslinje')) {
        const provs = graph.getEdgeLineProvisions(edge.id);
        for (const pr of provs) {
          pushPart(
            formatPart(
              String(pr['beteckning'] ?? ''),
              String(pr['symbol_typ'] ?? ''),
              String(pr['formulering'] ?? ''),
              maxFormLen,
            ),
          );
        }
      } else if (edge && edge.roles.includes('administrativ_grans')) {
        pushPart(
          formatPart(
            String(edge.properties['beteckning'] ?? ''),
            '',
            String(edge.properties['anteckning'] ?? edge.properties['formulering'] ?? 'Administrativ gräns'),
            maxFormLen,
          ),
        );
      }
    }
  }

  if (parts.length === 0 && planFaces.length > 0) {
    pushPart('Planområde (utan användning)');
  }
  if (parts.length === 0) return null;
  return shorten(parts.join(' · '), 120);
}

export function performSelectClick(
  ctx: DrawContext,
  rawPt: Coord2D,
  pickTolM: number,
  modifiers?: PointerModifiers,
): void {
  const { state } = ctx;
  state.statusMessage = null;
  let hit: CadSelection | null = null;
  const ptHit = hitTestPoint(ctx, rawPt, pickTolM);
  if (ptHit) {
    hit = { kind: 'point', id: ptHit };
  } else {
    const nodeHit = hitTestNode(ctx, rawPt, pickTolM);
    if (nodeHit) {
      hit = { kind: 'node', id: nodeHit };
    } else {
      const edgeHit = hitTestEdge(ctx, rawPt, pickTolM);
      if (edgeHit) {
        hit = { kind: 'edge', id: edgeHit.edgeId };
      } else {
        const illLineHit = hitTestIllustrationLine(ctx, rawPt, pickTolM);
        if (illLineHit) {
          hit = { kind: 'illustration_linje', id: illLineHit };
        } else {
          const faceHit = hitTestFace(ctx, rawPt, undefined, !modifiers?.shift);
          if (faceHit) hit = { kind: 'face', id: faceHit };
        }
      }
    }
  }
  if (hit?.kind === 'face') {
    state.lastSelectClickPt = [rawPt[0], rawPt[1]];
  } else {
    state.lastSelectClickPt = null;
  }
  if (modifiers?.shift) {
    if (hit) {
      toggleSelectionItem(ctx, hit);
    } else {
      ctx.emit();
    }
  } else {
    state.selectedItems = hit ? [hit] : [];
    syncSelectionOffsetAfterSelectionChange(ctx);
    if (hit?.kind === 'face') {
      const stack = getStackedUseFacesAt(ctx, rawPt);
      const hitIdx = stack.findIndex((s) => s.id === hit!.id);
      if (stack.length > 1 && hitIdx >= 0) {
        const cur = stack[hitIdx];
        state.statusMessage = {
          kind: 'info',
          text: `Skikt ${hitIdx + 1}/${stack.length}: ${cur.beteckning || 'Användning'} (${formatVerticalLayerSpan(cur.minZ, cur.maxZ)})`,
        };
      }
    }
    ctx.emit();
  }
}

function collectTargetsInBox(
  ctx: DrawContext,
  cornerA: Coord2D,
  cornerB: Coord2D,
  mode: 'window' | 'crossing',
  forDelete: boolean,
): CadSelection[] {
  const { graph } = ctx;
  const minX = Math.min(cornerA[0], cornerB[0]);
  const minY = Math.min(cornerA[1], cornerB[1]);
  const maxX = Math.max(cornerA[0], cornerB[0]);
  const maxY = Math.max(cornerA[1], cornerB[1]);
  const ptInBox = (p: Coord2D): boolean =>
    p[0] >= minX && p[0] <= maxX && p[1] >= minY && p[1] <= maxY;
  const segCrosses = (a: Coord2D, b: Coord2D): boolean => {
    if (ptInBox(a) || ptInBox(b)) return true;
    const segs: ReadonlyArray<readonly [Coord2D, Coord2D]> = [
      [[minX, minY], [maxX, minY]],
      [[maxX, minY], [maxX, maxY]],
      [[maxX, maxY], [minX, maxY]],
      [[minX, maxY], [minX, minY]],
    ];
    for (const [c, d] of segs) {
      if (segmentsIntersect2D(a, b, c, d)) return true;
    }
    return false;
  };
  const polyMatches = (pts: readonly Coord2D[]): boolean => {
    if (pts.length === 0) return false;
    if (mode === 'window') return pts.every(ptInBox);
    for (let i = 0; i < pts.length; i++) {
      if (ptInBox(pts[i])) return true;
      if (i < pts.length - 1 && segCrosses(pts[i], pts[i + 1])) return true;
    }
    return false;
  };

  const hits: CadSelection[] = [];
  for (const pt of graph.points.values()) {
    if (ptInBox([pt.x, pt.y])) {
      hits.push({ kind: 'point', id: pt.id });
    }
  }
  for (const il of graph.getIllustrationLines()) {
    if (polyMatches(il.coords)) {
      hits.push({ kind: 'illustration_linje', id: il.id });
    }
  }
  for (const edge of graph.edges.values()) {
    const poly = graph.getEdgePolyline(edge.id);
    if (polyMatches(poly)) {
      hits.push({ kind: 'edge', id: edge.id });
    }
  }

  const boxCenter: Coord2D = [0.5 * (minX + maxX), 0.5 * (minY + maxY)];
  const hadNonFaceHits = hits.length > 0;
  for (const face of graph.faces.values()) {
    if (mode === 'window') {
      if (face.outer.length > 0 && face.outer.every(ptInBox)) {
        hits.push({ kind: 'face', id: face.id });
      }
      continue;
    }
    const borderTouched =
      polyMatches(face.outer) || face.holes.some((h) => polyMatches(h));
    if (borderTouched) {
      hits.push({ kind: 'face', id: face.id });
    } else if (
      face.layer !== 'planomrade' &&
      (!forDelete || !hadNonFaceHits) &&
      pointInFace2D(boxCenter[0], boxCenter[1], face.outer, face.holes)
    ) {
      hits.push({ kind: 'face', id: face.id });
    }
  }
  return hits;
}

export function selectInBox(
  ctx: DrawContext,
  cornerA: Coord2D,
  cornerB: Coord2D,
  mode: 'window' | 'crossing',
  additive = false,
): number {
  const { state } = ctx;
  const found = collectTargetsInBox(ctx, cornerA, cornerB, mode, false);
  if (additive) {
    setSelectedItems(ctx, [...state.selectedItems, ...found]);
  } else {
    setSelectedItems(ctx, found);
  }
  const sum = getSelectionSummary(ctx);
  state.statusMessage =
    sum.count > 0
      ? {
          kind: 'info',
          text: `Markerat (${mode === 'window' ? 'inom ram' : 'korsande'}): ${sum.text || `${sum.count} st`}.`,
        }
      : null;
  ctx.emit();
  return found.length;
}

export function deleteInBox(
  ctx: DrawContext,
  cornerA: Coord2D,
  cornerB: Coord2D,
): number {
  const { state, graph } = ctx;
  const targets = collectTargetsInBox(ctx, cornerA, cornerB, 'crossing', true);
  if (targets.length === 0) return 0;
  let deleted = 0;
  recordMutation(ctx, 'Ta bort markerade objekt (svep)', () => {
    const resDel = deleteSelectionWithCleanup(
      graph,
      targets as readonly GraphSelectionTarget[],
    );
    deleted = resDel.deletedCount;
    if (deleted > 0) {
      const removedSet = new Set(targets.map((t) => `${t.kind}:${t.id}`));
      state.selectedItems = state.selectedItems.filter(
        (s) => !removedSet.has(`${s.kind}:${s.id}`),
      );
      state.statusMessage = {
        kind: 'info',
        text:
          resDel.removedEdgeIds.length > 0
            ? `Tog bort ${deleted} objekt (${resDel.removedEdgeIds.length} överblivna gränser städade).`
            : `Tog bort ${deleted} objekt.`,
      };
    }
    return deleted > 0;
  });
  return deleted;
}

export function deleteCurrentSelection(ctx: DrawContext): boolean {
  const { state, graph } = ctx;
  if (state.selectedItems.length === 0) return false;
  const targets = [...state.selectedItems] as readonly GraphSelectionTarget[];
  const summary = getSelectionSummary(ctx);
  const label =
    summary.count === 1
      ? 'Ta bort objekt'
      : `Ta bort ${summary.count} objekt`;
  return recordMutation(ctx, label, () => {
    const resDel = deleteSelectionWithCleanup(graph, targets);
    state.selectedItems = [];
    state.selectionOffsetActive = false;
    state.lastOffsetPreviews = [];
    state.lastOffsetPreview = null;
    if (resDel.deletedCount > 0) {
      state.statusMessage = {
        kind: 'info',
        text:
          resDel.removedEdgeIds.length > 0
            ? `Tog bort ${summary.text || `${resDel.deletedCount} st`} (${resDel.removedEdgeIds.length} överblivna gränser städade).`
            : `Tog bort ${summary.text || `${resDel.deletedCount} st`}.`,
      };
    }
    return resDel.deletedCount > 0;
  });
}
