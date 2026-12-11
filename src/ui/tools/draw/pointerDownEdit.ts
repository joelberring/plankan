import {
  buildCircleFromCenterEdge,
  buildThreePointArc,
  chamferEdges,
  deleteSelectionWithCleanup,
  dist2D,
  filletEdges,
  formatera,
  GEOM_TOL_M,
  mergeAdjacentFaces,
  parallelOffsetPolyline,
  splitEdgeAtPoint,
  transformGraphTarget,
  trimOrExtendEdge,
  type Coord2D,
  type GraphSelectionTarget,
} from '../../../engine';
import { applySelectedRotation } from './draft';
import { recordMutation } from './history';
import {
  hitTestEdge,
  hitTestFace,
  hitTestNode,
  hitTestPoint,
  resolveDeleteTargetAt,
  resolveSelectionTarget,
} from './hitTest';
import { replaceSelection } from './state';
import type { DrawContext } from './types';

export function handleEditToolPointerDown(
  ctx: DrawContext,
  rawPt: Coord2D,
  pt: Coord2D,
  pickTolM: number,
): void {
  const { state, graph } = ctx;

  // 8. Move vertex
  if (state.tool === 'move_vertex') {
    const ptId = hitTestPoint(ctx, rawPt, pickTolM);
    if (ptId) {
      state.activeDrag = {
        kind: 'point',
        id: ptId,
        beforeSnap: graph.snapshot(),
      };
      ctx.emit();
      return;
    }
    const nodeId = hitTestNode(ctx, rawPt, pickTolM);
    if (nodeId) {
      state.activeDrag = {
        kind: 'node',
        id: nodeId,
        beforeSnap: graph.snapshot(),
      };
      ctx.emit();
      return;
    }
    const edgeHit = hitTestEdge(ctx, rawPt, pickTolM);
    if (edgeHit && edgeHit.vertexIndex !== null) {
      state.activeDrag = {
        kind: 'edge_vertex',
        id: edgeHit.edgeId,
        vertexIndex: edgeHit.vertexIndex,
        beforeSnap: graph.snapshot(),
      };
      ctx.emit();
      return;
    }
    state.statusMessage = {
      kind: 'err',
      text: 'Ingen hörnpunkt inom träffavstånd — klicka och dra ett hörn.',
    };
    ctx.emit();
    return;
  }

  // 9. Add vertex on edge
  if (state.tool === 'add_vertex') {
    const edgeHit = hitTestEdge(ctx, rawPt, pickTolM);
    if (edgeHit) {
      recordMutation(ctx, 'Lägg till punkt', () => {
        const ok = graph.insertVertexOnEdge(edgeHit.edgeId, edgeHit.proj) !== null;
        if (ok) state.statusMessage = { kind: 'info', text: 'Brytpunkt tillagd.' };
        return ok;
      });
    } else {
      state.statusMessage = { kind: 'err', text: 'Ingen kant inom träffavstånd.' };
      ctx.emit();
    }
    return;
  }

  // 10. Remove vertex
  if (state.tool === 'remove_vertex') {
    const edgeHit = hitTestEdge(ctx, rawPt, pickTolM);
    if (edgeHit && edgeHit.vertexIndex !== null) {
      recordMutation(ctx, 'Ta bort punkt', () => {
        const ok = graph.removeVertexFromEdge(edgeHit.edgeId, edgeHit.vertexIndex!);
        if (ok) state.statusMessage = { kind: 'info', text: 'Brytpunkt borttagen.' };
        return ok;
      });
    } else {
      state.statusMessage = { kind: 'err', text: 'Ingen hörnpunkt inom träffavstånd.' };
      ctx.emit();
    }
    return;
  }

  // 11. Parallel offset (1st click selects source edge, 2nd click picks side)
  if (state.tool === 'parallel_offset') {
    if (!state.offsetSourceEdgeId) {
      const edgeHit = hitTestEdge(ctx, rawPt, pickTolM);
      if (!edgeHit) {
        state.statusMessage = { kind: 'err', text: 'Välj en linje att parallellförskjuta.' };
        ctx.emit();
        return;
      }
      state.offsetSourceEdgeId = edgeHit.edgeId;
      state.statusMessage = {
        kind: 'info',
        text: `Klicka på den sida dit linjen ska förskjutas (${formatera(state.parallelDistanceM, 2)} m).`,
      };
      ctx.emit();
    } else {
      const srcId = state.offsetSourceEdgeId;
      const srcEdge = graph.edges.get(srcId);
      const poly = graph.getEdgePolyline(srcId);
      state.offsetSourceEdgeId = null;
      state.lastOffsetPreview = null;
      state.lastOffsetPreviews = [];
      if (!srcEdge || poly.length < 2) return;
      let offsetVerts: Coord2D[] = [];
      try {
        offsetVerts = parallelOffsetPolyline(poly, state.parallelDistanceM, rawPt);
      } catch {
        offsetVerts = [];
      }
      if (offsetVerts.length < 2) {
        state.statusMessage = {
          kind: 'err',
          text: 'Kunde inte parallellförskjuta linjen med valt avstånd.',
        };
        ctx.emit();
        return;
      }
      recordMutation(ctx, 'Parallellförskjutning', () => {
        const ids = graph.addEdge(offsetVerts, srcEdge.roles, srcEdge.properties);
        if (ids.length > 0) {
          replaceSelection(state, { kind: 'edge', id: ids[0] });
          state.statusMessage = {
            kind: 'info',
            text: `Linje parallellförskjuten ${formatera(state.parallelDistanceM, 2)} m.`,
          };
        }
        return ids.length > 0;
      });
    }
    return;
  }

  // 12. Trim / Extend edge end
  if (state.tool === 'trim_extend') {
    const edgeHit = hitTestEdge(ctx, rawPt, pickTolM);
    if (!edgeHit) {
      state.statusMessage = { kind: 'err', text: 'Ingen linje nära klickpunkten.' };
      ctx.emit();
      return;
    }
    const poly = graph.getEdgePolyline(edgeHit.edgeId);
    const dStart = dist2D(rawPt[0], rawPt[1], poly[0][0], poly[0][1]);
    const dEnd = dist2D(
      rawPt[0],
      rawPt[1],
      poly[poly.length - 1][0],
      poly[poly.length - 1][1],
    );
    const end: 'start' | 'end' = dStart <= dEnd ? 'start' : 'end';
    const ok = recordMutation(ctx, 'Trimma / Förläng', () => {
      const tr = trimOrExtendEdge(graph, edgeHit.edgeId, end);
      if (!tr.ok) {
        state.statusMessage = { kind: 'err', text: tr.message ?? 'Kunde inte trimma/förlänga.' };
        return false;
      }
      state.statusMessage = { kind: 'info', text: 'Linje trimmad/förlängd.' };
      return true;
    });
    if (!ok) ctx.emit();
    return;
  }

  // 13. Split edge at point
  if (state.tool === 'split_edge') {
    const edgeHit = hitTestEdge(ctx, rawPt, pickTolM);
    if (!edgeHit) {
      state.statusMessage = { kind: 'err', text: 'Ingen linje att dela här.' };
      ctx.emit();
      return;
    }
    recordMutation(ctx, 'Dela linje', () => {
      const sp = splitEdgeAtPoint(graph, edgeHit.edgeId, pt, pickTolM);
      return sp !== null && sp.edgeIds.length >= 2;
    });
    return;
  }

  // 15. 3-Point Arc / Circle tool
  if (state.tool === 'arc_3pt') {
    state.draftPoints.push(pt);
    if (state.arcMode === 'circle') {
      if (state.draftPoints.length === 1) {
        state.statusMessage = {
          kind: 'info',
          text: 'Cirkel: klicka punkt på periferin (radie).',
        };
        ctx.emit();
      } else if (state.draftPoints.length >= 2) {
        const circ = buildCircleFromCenterEdge(state.draftPoints[0], state.draftPoints[1]);
        state.draftPoints = [];
        state.lastArcPreview = null;
        if (!circ.ok) {
          state.statusMessage = { kind: 'err', text: circ.error };
          ctx.emit();
          return;
        }
        recordMutation(ctx, 'Rita cirkel', () => {
          const ids = graph.addEdge(circ.points, [state.arcTargetRole], circ.metadata, {
            snapTolM: GEOM_TOL_M,
            autoNodeIntersections: true,
          });
          if (ids.length > 0) replaceSelection(state, { kind: 'edge', id: ids[0] });
          state.statusMessage = {
            kind: 'info',
            text: `Cirkel ritad (R=${formatera(circ.radiusM, 2)} m, pilhöjd ${formatera(circ.maxSagittaM * 1000, 1)} mm).`,
          };
          return ids.length > 0;
        });
      }
    } else {
      if (state.draftPoints.length === 1) {
        state.statusMessage = {
          kind: 'info',
          text: '3-punktsbåge: klicka mellankurvpunkt (punkt 2 av 3).',
        };
        ctx.emit();
      } else if (state.draftPoints.length === 2) {
        state.statusMessage = {
          kind: 'info',
          text: '3-punktsbåge: klicka slutpunkt (punkt 3 av 3).',
        };
        ctx.emit();
      } else if (state.draftPoints.length >= 3) {
        const arc = buildThreePointArc(
          state.draftPoints[0],
          state.draftPoints[1],
          state.draftPoints[2],
        );
        state.draftPoints = [];
        state.lastArcPreview = null;
        if (!arc.ok) {
          state.statusMessage = { kind: 'err', text: arc.error };
          ctx.emit();
          return;
        }
        recordMutation(ctx, 'Rita 3-punktsbåge', () => {
          const ids = graph.addEdge(arc.points, [state.arcTargetRole], arc.metadata, {
            snapTolM: GEOM_TOL_M,
            autoNodeIntersections: true,
          });
          if (ids.length > 0) replaceSelection(state, { kind: 'edge', id: ids[0] });
          state.statusMessage = {
            kind: 'info',
            text: `Båge ritad (R=${formatera(arc.radiusM, 2)} m, pilhöjd ${formatera(arc.maxSagittaM * 1000, 1)} mm).`,
          };
          return ids.length > 0;
        });
      }
    }
    return;
  }

  // 16. Fillet (R = 0 sharp join or R > 0 circular arc)
  if (state.tool === 'fillet') {
    const edgeHit = hitTestEdge(ctx, rawPt, pickTolM);
    if (!edgeHit) {
      state.statusMessage = { kind: 'err', text: 'Välj en kantlinje att avrunda/hörnkoppla.' };
      ctx.emit();
      return;
    }
    if (!state.filletFirstEdge) {
      state.filletFirstEdge = { id: edgeHit.edgeId, pick: rawPt };
      replaceSelection(state, { kind: 'edge', id: edgeHit.edgeId });
      state.statusMessage = {
        kind: 'info',
        text:
          state.filletRadiusM <= 1e-9
            ? 'Hörnkoppla (R=0 m): välj andra kanten.'
            : `Avrunda (R=${formatera(state.filletRadiusM, 2)} m): välj andra kanten.`,
      };
      ctx.emit();
    } else {
      const first = state.filletFirstEdge;
      state.filletFirstEdge = null;
      const r = state.filletRadiusM;
      const ok = recordMutation(
        ctx,
        r <= 1e-9 ? 'Hörnkoppla (R=0)' : `Avrunda (R=${formatera(r, 2)} m)`,
        () => {
          const resF = filletEdges(graph, first.id, edgeHit.edgeId, r, {
            pickA: first.pick,
            pickB: rawPt,
          });
          if (!resF.ok) {
            state.statusMessage = { kind: 'err', text: resF.message ?? 'Kunde inte avrunda.' };
            return false;
          }
          state.statusMessage = {
            kind: 'info',
            text:
              r <= 1e-9
                ? 'Kanterna hörnkopplades skarpt (R=0 m).'
                : `Hörn avrundat med R=${formatera(r, 2)} m.`,
          };
          return true;
        },
      );
      if (!ok) ctx.emit();
    }
    return;
  }

  // 17. Chamfer (D bevel)
  if (state.tool === 'chamfer') {
    const edgeHit = hitTestEdge(ctx, rawPt, pickTolM);
    if (!edgeHit) {
      state.statusMessage = { kind: 'err', text: 'Välj en kantlinje att avfasa.' };
      ctx.emit();
      return;
    }
    if (!state.chamferFirstEdge) {
      state.chamferFirstEdge = { id: edgeHit.edgeId, pick: rawPt };
      replaceSelection(state, { kind: 'edge', id: edgeHit.edgeId });
      state.statusMessage = {
        kind: 'info',
        text: `Avfasa (D=${formatera(state.chamferDistanceM, 2)} m): välj andra kanten.`,
      };
      ctx.emit();
    } else {
      const first = state.chamferFirstEdge;
      state.chamferFirstEdge = null;
      const d = state.chamferDistanceM;
      const ok = recordMutation(ctx, `Avfasa (D=${formatera(d, 2)} m)`, () => {
        const resC = chamferEdges(graph, first.id, edgeHit.edgeId, d, d, {
          pickA: first.pick,
          pickB: rawPt,
        });
        if (!resC.ok) {
          state.statusMessage = { kind: 'err', text: resC.message ?? 'Kunde inte avfasa.' };
          return false;
        }
        state.statusMessage = {
          kind: 'info',
          text: `Hörn avfasat med D=${formatera(d, 2)} m.`,
        };
        return true;
      });
      if (!ok) ctx.emit();
    }
    return;
  }

  // 18. Merge adjacent areas (Illustrator Pathfinder / Shape Builder)
  if (state.tool === 'merge_areas') {
    const faceId = hitTestFace(ctx, rawPt);
    if (!faceId) {
      state.statusMessage = { kind: 'err', text: 'Klicka inuti en yta att slå ihop.' };
      ctx.emit();
      return;
    }
    if (!state.mergeFirstFaceId) {
      state.mergeFirstFaceId = faceId;
      replaceSelection(state, { kind: 'face', id: faceId });
      state.statusMessage = {
        kind: 'info',
        text: 'Slå ihop ytor: klicka på angränsande yta i samma lager.',
      };
      ctx.emit();
    } else {
      const firstId = state.mergeFirstFaceId;
      state.mergeFirstFaceId = null;
      const ok = recordMutation(ctx, 'Slå ihop ytor', () => {
        const resM = mergeAdjacentFaces(graph, firstId, faceId);
        if (!resM.ok) {
          state.statusMessage = { kind: 'err', text: resM.message ?? 'Kunde inte slå ihop ytor.' };
          return false;
        }
        if (resM.mergedFaceId) {
          replaceSelection(state, { kind: 'face', id: resM.mergedFaceId });
        }
        state.statusMessage = {
          kind: 'info',
          text: `Ytor ihopslagna (${formatera(resM.areaM2 ?? 0, 1)} m²).`,
        };
        return true;
      });
      if (!ok) ctx.emit();
    }
    return;
  }

  // 19. Transform (Move / Copy / Rotate / Mirror)
  if (state.tool === 'transform') {
    if (!state.transformTarget) {
      const picked = resolveSelectionTarget(ctx, rawPt, pickTolM);
      if (!picked) {
        state.statusMessage = {
          kind: 'err',
          text: 'Klicka på en yta, linje eller punkt att transformera.',
        };
        ctx.emit();
        return;
      }
      state.transformTarget = picked;
      replaceSelection(state, picked);
      state.draftPoints = [];
      state.statusMessage = {
        kind: 'info',
        text:
          state.transformMode === 'rotate'
            ? `Rotera (${formatera(state.transformAngleDeg, 1)}°): klicka rotationscentrum.`
            : state.transformMode === 'mirror'
              ? 'Spegla: klicka första punkten på speglingslinjen.'
              : `${state.transformMode === 'copy' ? 'Kopiera' : 'Flytta'}: klicka baspunkt.`,
      };
      ctx.emit();
      return;
    }

    if (state.transformMode === 'move' || state.transformMode === 'copy') {
      state.draftPoints.push(pt);
      if (state.draftPoints.length === 1) {
        state.statusMessage = {
          kind: 'info',
          text: `${state.transformMode === 'copy' ? 'Kopiera' : 'Flytta'}: klicka målposition.`,
        };
        ctx.emit();
      } else {
        const target = state.transformTarget;
        const base = state.draftPoints[0];
        const dest = state.draftPoints[1];
        const isCopy = state.transformMode === 'copy';
        state.draftPoints = [];
        state.transformPreview = null;
        const ok = recordMutation(ctx, isCopy ? 'Kopiera objekt' : 'Flytta objekt', () => {
          const tr = transformGraphTarget(graph, target, {
            kind: 'translate',
            dx: dest[0] - base[0],
            dy: dest[1] - base[1],
            copy: isCopy,
          });
          if (!tr.ok) {
            state.statusMessage = { kind: 'err', text: tr.message ?? 'Kunde inte flytta objekt.' };
            return false;
          }
          if (tr.newTarget) {
            state.transformTarget = tr.newTarget;
            replaceSelection(state, tr.newTarget);
          }
          state.statusMessage = {
            kind: 'info',
            text: isCopy ? 'Objekt kopierat.' : 'Objekt flyttat.',
          };
          return true;
        });
        if (!ok) ctx.emit();
      }
      return;
    }

    if (state.transformMode === 'rotate') {
      applySelectedRotation(ctx, pt, state.transformAngleDeg, false);
      return;
    }

    if (state.transformMode === 'mirror') {
      state.draftPoints.push(pt);
      if (state.draftPoints.length === 1) {
        state.statusMessage = {
          kind: 'info',
          text: 'Spegla: klicka andra punkten på speglingslinjen.',
        };
        ctx.emit();
      } else {
        const target = state.transformTarget;
        const lineA = state.draftPoints[0];
        const lineB = state.draftPoints[1];
        const keepCopy = state.transformMirrorKeepCopy;
        state.draftPoints = [];
        state.transformPreview = null;
        state.transformMirrorLine = null;
        const ok = recordMutation(ctx, keepCopy ? 'Spegla (kopia)' : 'Spegla objekt', () => {
          const tr = transformGraphTarget(graph, target, {
            kind: 'mirror',
            lineA,
            lineB,
            copy: keepCopy,
          });
          if (!tr.ok) {
            state.statusMessage = { kind: 'err', text: tr.message ?? 'Kunde inte spegla objekt.' };
            return false;
          }
          if (tr.newTarget) {
            state.transformTarget = tr.newTarget;
            replaceSelection(state, tr.newTarget);
          }
          state.statusMessage = { kind: 'info', text: 'Objekt speglat.' };
          return true;
        });
        if (!ok) ctx.emit();
      }
      return;
    }
  }

  // 20. Delete (uses deleteSelectionWithCleanup for orphan edge cleanup)
  if (state.tool === 'delete') {
    const target = resolveDeleteTargetAt(ctx, rawPt, pickTolM);
    if (target) {
      state.hoveredDeleteTarget = null;
      recordMutation(ctx, target.label, () => {
        const resDel = deleteSelectionWithCleanup(graph, [target.sel as GraphSelectionTarget]);
        if (resDel.deletedCount > 0) {
          state.selectedItems = state.selectedItems.filter(
            (s) => !(s.kind === target.sel.kind && s.id === target.sel.id),
          );
          state.statusMessage = {
            kind: 'info',
            text:
              resDel.removedEdgeIds.length > 0
                ? `${target.label.replace(/^Ta bort:\s*/, '')} borttagen (${resDel.removedEdgeIds.length} överblivna gränser städade).`
                : `${target.label.replace(/^Ta bort:\s*/, '')} borttagen.`,
          };
        }
        return resDel.deletedCount > 0;
      });
      return;
    }
    state.statusMessage = { kind: 'err', text: 'Inget objekt inom träffavstånd att ta bort.' };
    ctx.emit();
  }
}
