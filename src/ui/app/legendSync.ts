import {
  deleteSelectionWithCleanup,
  type FeatureProperties,
  type GraphSelectionTarget,
} from '../../engine';
import {
  buildFeaturePropsFromLegendItem,
  legendItemDisplayTitle,
  type PlanLegendItem,
} from '../legend/planLegend';
import type { AppHost } from './types';

function matchesLegendPrimaryProps(item: PlanLegendItem, props: FeatureProperties): boolean {
  const kat = String(props['katalog_uuid'] ?? '');
  const kod = String(props['bestammelsekod'] ?? '');
  const katMatch = item.katalogUuid
    ? kat === item.katalogUuid || (!kat && kod === item.bestammelsekod)
    : kod === item.bestammelsekod;
  if (!katMatch) return false;

  const bet =
    item.targetLayer === 'anvandningsomrade'
      ? String(props['primar_beteckning'] ?? props['kombinerad_beteckning'] ?? '')
      : String(props['beteckning'] ?? '');
  const form = String(props['formulering'] ?? '');
  if (bet !== item.beteckning) return false;
  if (item.targetLayer === 'anvandningsomrade') {
    return !form || !item.formulering || form === item.formulering;
  }
  return form === item.formulering;
}

function matchesLegendSecondaryUse(item: PlanLegendItem, props: FeatureProperties): boolean {
  if (item.targetLayer !== 'anvandningsomrade') return false;
  const secBet = String(props['sekundar_anvandning'] ?? '');
  if (!secBet || secBet !== item.beteckning) return false;
  const secKat = String(props['sekundar_katalog_uuid'] ?? '');
  return !secKat || !item.katalogUuid || secKat === item.katalogUuid;
}

export function updateLegendItemAndPropagate(
  host: AppHost,
  id: string,
  updated: PlanLegendItem,
): void {
  const oldItem = host.state.planLegend.find((item) => item.id === id);
  if (!oldItem) return;

  host.state.planLegend = host.state.planLegend.map((item) => (item.id === id ? updated : item));
  host.state.legendBrowserUi.editingItemId = null;

  const fullNextProps = buildFeaturePropsFromLegendItem(updated);
  const patch: FeatureProperties = {};
  for (const [k, v] of Object.entries(fullNextProps)) {
    if (k !== 'objekt_uuid' && v !== undefined) {
      patch[k] = v;
    }
  }
  if (updated.targetLayer === 'egenskapsomrade') {
    patch['sekundar_grans'] = updated.sekundarGrans ? 1 : 0;
  }

  let updatedCount = 0;
  host.cadController.recordMutation(
    `Uppdatera bestämmelse ${updated.beteckning || updated.formulering.slice(0, 24)}`,
    () => {
      if (updated.targetLayer === 'anvandningsomrade') {
        for (const face of host.cadController.graph.faces.values()) {
          if (face.layer !== 'anvandningsomrade') continue;
          if (matchesLegendPrimaryProps(oldItem, face.properties)) {
            const secBet = String(face.properties['sekundar_anvandning'] ?? '').trim();
            const komb = secBet ? `${updated.beteckning}${secBet}` : updated.beteckning;
            if (
              host.cadController.graph.updateFaceProperties(face.id, {
                anvandningsform: updated.anvandningsform,
                primar_beteckning: updated.beteckning,
                kombinerad_beteckning: komb,
                katalog_uuid: updated.katalogUuid,
                bestammelsekod: updated.bestammelsekod,
                formulering: updated.formulering,
                farg_namn: updated.fargNamn,
              })
            ) {
              updatedCount += 1;
            }
          } else if (matchesLegendSecondaryUse(oldItem, face.properties)) {
            const primBet = String(face.properties['primar_beteckning'] ?? '').trim();
            const komb = primBet ? `${primBet}${updated.beteckning}` : updated.beteckning;
            if (
              host.cadController.graph.updateFaceProperties(face.id, {
                sekundar_anvandning: updated.beteckning,
                sekundar_katalog_uuid: updated.katalogUuid,
                kombinerad_beteckning: komb,
              })
            ) {
              updatedCount += 1;
            }
          }
        }
      } else if (updated.targetLayer === 'egenskapsomrade') {
        for (const face of host.cadController.graph.faces.values()) {
          if (face.layer === 'egenskapsomrade' && matchesLegendPrimaryProps(oldItem, face.properties)) {
            if (host.cadController.graph.updateFaceProperties(face.id, patch)) {
              updatedCount += 1;
            }
          }
        }
      } else if (updated.targetLayer === 'egenskapslinje') {
        for (const edge of host.cadController.graph.edges.values()) {
          if (!edge.roles.includes('egenskapslinje')) continue;
          if (edge.lineProvisions && edge.lineProvisions.length > 0) {
            let edgeMatched = false;
            edge.lineProvisions = edge.lineProvisions.map((lp) => {
              if (!matchesLegendPrimaryProps(oldItem, lp)) return lp;
              edgeMatched = true;
              updatedCount += 1;
              return { ...lp, ...patch };
            });
            if (edgeMatched) {
              edge.properties = { ...edge.lineProvisions[0] };
            }
          } else if (matchesLegendPrimaryProps(oldItem, edge.properties)) {
            for (const [k, v] of Object.entries(patch)) {
              edge.properties[k] = v;
            }
            updatedCount += 1;
          }
        }
      } else if (updated.targetLayer === 'egenskapspunkt') {
        for (const pt of host.cadController.graph.points.values()) {
          if (pt.layer === 'egenskapspunkt' && matchesLegendPrimaryProps(oldItem, pt.properties)) {
            for (const [k, v] of Object.entries(patch)) {
              pt.properties[k] = v;
            }
            updatedCount += 1;
          }
        }
      } else if (updated.targetLayer === 'administrativ_bestammelse') {
        for (const af of host.cadController.graph.adminFeatures.values()) {
          if (matchesLegendPrimaryProps(oldItem, af.properties)) {
            if (host.cadController.graph.updateAdminFeature(af.id, patch)) {
              updatedCount += 1;
            }
          }
        }
        for (const edge of host.cadController.graph.edges.values()) {
          if (
            edge.roles.includes('administrativ_grans') &&
            matchesLegendPrimaryProps(oldItem, edge.properties)
          ) {
            for (const [k, v] of Object.entries(patch)) {
              edge.properties[k] = v;
            }
            updatedCount += 1;
          }
        }
      }
      return updatedCount > 0;
    },
  );

  if (
    host.cadController.getActiveLegendMeta()?.id === oldItem.id &&
    updated.targetLayer !== 'administrativ_bestammelse'
  ) {
    const areaMode =
      updated.targetLayer === 'anvandningsomrade' || updated.targetLayer === 'egenskapsomrade'
        ? host.cadController.getLegendAreaMode()
        : undefined;
    host.cadController.activateLegendPlacement(
      {
        id: updated.id,
        title: legendItemDisplayTitle(updated),
        formulering: updated.formulering,
        targetLayer: updated.targetLayer,
        anvandningsform: updated.anvandningsform,
      },
      fullNextProps,
      areaMode,
    );
  }

  if (updatedCount > 0) {
    host.state.focusedIssue = null;
  }
  if (host.state.planDoc) {
    host.syncControllerToPlanDoc();
    host.markUnsavedFileChanges();
  }
  host.scheduleDraftSave();
  const label = updated.beteckning || legendItemDisplayTitle(updated);
  host.state.feedback = {
    kind: 'ok',
    message:
      updatedCount > 0
        ? `Bestämmelse «${label}» uppdaterad (${updatedCount} ritade objekt i kartan synkades).`
        : `Bestämmelse «${label}» uppdaterad i teckenförklaringen.`,
    step: 2,
  };
  host.render();
}

export function removeLegendItemAndCleanup(
  host: AppHost,
  id: string,
  opts?: { readonly removeDrawnReferences?: boolean },
): void {
  const removed = host.state.planLegend.find((i) => i.id === id);
  if (!removed) return;

  host.state.planLegend = host.state.planLegend.filter((i) => i.id !== id);
  if (host.state.activeLegendItemId === id) {
    host.state.activeLegendItemId = null;
  }
  if (host.cadController.getActiveLegendMeta()?.id === id) {
    host.cadController.clearActiveLegend();
  }

  let clearedCount = 0;
  const shouldClearRefs = Boolean(opts?.removeDrawnReferences || removed.isPlanWide);
  if (shouldClearRefs) {
    const label = removed.beteckning || legendItemDisplayTitle(removed);
    host.cadController.recordMutation(`Ta bort ${label} från teckenförklaring`, () => {
      const targets: GraphSelectionTarget[] = [];
      const g = host.cadController.graph;

      if (removed.targetLayer === 'anvandningsomrade') {
        for (const face of g.faces.values()) {
          if (face.layer !== 'anvandningsomrade') continue;
          if (matchesLegendPrimaryProps(removed, face.properties)) {
            targets.push({ kind: 'face', id: face.id });
          } else if (matchesLegendSecondaryUse(removed, face.properties)) {
            const prim = String(face.properties['primar_beteckning'] ?? '').trim();
            if (
              g.updateFaceProperties(face.id, {
                sekundar_anvandning: null,
                sekundar_katalog_uuid: null,
                kombinerad_beteckning: prim || null,
              })
            ) {
              clearedCount += 1;
            }
          }
        }
      } else if (removed.targetLayer === 'egenskapsomrade') {
        for (const face of g.faces.values()) {
          if (face.layer === 'egenskapsomrade' && matchesLegendPrimaryProps(removed, face.properties)) {
            targets.push({ kind: 'face', id: face.id });
          }
        }
      } else if (removed.targetLayer === 'egenskapslinje') {
        for (const edge of Array.from(g.edges.values())) {
          if (!edge.roles.includes('egenskapslinje')) continue;
          if (edge.lineProvisions && edge.lineProvisions.length > 0) {
            const remaining = edge.lineProvisions.filter(
              (lp) => !matchesLegendPrimaryProps(removed, lp),
            );
            const diff = edge.lineProvisions.length - remaining.length;
            if (diff > 0) {
              clearedCount += diff;
              if (remaining.length > 0) {
                edge.lineProvisions = remaining;
                edge.properties = { ...remaining[0] };
              } else {
                edge.roles = edge.roles.filter((r) => r !== 'egenskapslinje');
                edge.lineProvisions = undefined;
                edge.properties = {};
                if (edge.roles.length === 0 && !g.isEdgeUsedByAnyFace(edge.id)) {
                  targets.push({ kind: 'edge', id: edge.id });
                }
              }
            }
          } else if (matchesLegendPrimaryProps(removed, edge.properties)) {
            clearedCount += 1;
            edge.roles = edge.roles.filter((r) => r !== 'egenskapslinje');
            edge.lineProvisions = undefined;
            edge.properties = {};
            if (edge.roles.length === 0 && !g.isEdgeUsedByAnyFace(edge.id)) {
              targets.push({ kind: 'edge', id: edge.id });
            }
          }
        }
      } else if (removed.targetLayer === 'egenskapspunkt') {
        for (const pt of g.points.values()) {
          if (pt.layer === 'egenskapspunkt' && matchesLegendPrimaryProps(removed, pt.properties)) {
            targets.push({ kind: 'point', id: pt.id });
          }
        }
      } else if (removed.targetLayer === 'administrativ_bestammelse') {
        for (const af of Array.from(g.adminFeatures.values())) {
          const matchesAdmin =
            matchesLegendPrimaryProps(removed, af.properties) ||
            (removed.isPlanWide &&
              af.geometry === null &&
              String(af.properties['katalog_uuid'] ?? '') === removed.katalogUuid &&
              String(af.properties['formulering'] ?? '') === removed.formulering);
          if (matchesAdmin) {
            targets.push({ kind: 'admin', id: af.id });
          }
        }
        if (opts?.removeDrawnReferences) {
          for (const edge of Array.from(g.edges.values())) {
            if (
              edge.roles.includes('administrativ_grans') &&
              matchesLegendPrimaryProps(removed, edge.properties)
            ) {
              clearedCount += 1;
              edge.properties = {};
            }
          }
        }
      }

      if (targets.length > 0) {
        const res = deleteSelectionWithCleanup(g, targets);
        clearedCount += res.deletedCount;
      }

      const sel = host.cadController.getSelection();
      if (sel) {
        const stillExists =
          (sel.kind === 'face' && g.faces.has(sel.id)) ||
          (sel.kind === 'edge' && g.edges.has(sel.id)) ||
          (sel.kind === 'point' && g.points.has(sel.id)) ||
          (sel.kind === 'admin' && g.adminFeatures.has(sel.id));
        if (!stillExists) {
          host.cadController.setSelection(null);
        }
      }
      return clearedCount > 0;
    });
  }

  if (clearedCount > 0) {
    host.state.focusedIssue = null;
  }
  if (host.state.planDoc) {
    host.syncControllerToPlanDoc();
    host.markUnsavedFileChanges();
  }
  host.scheduleDraftSave();
  const label = removed.beteckning || legendItemDisplayTitle(removed);
  host.state.feedback = {
    kind: 'ok',
    message:
      clearedCount > 0
        ? `Bestämmelse «${label}» togs bort från teckenförklaringen (${clearedCount} ritade objekt rensades).`
        : `Bestämmelse «${label}» togs bort från teckenförklaringen.`,
    step: 2,
  };
  host.render();
}
