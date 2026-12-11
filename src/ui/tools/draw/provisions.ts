import {
  applyProvisionToCell,
  buildPlanBoundaryFromUseAreas,
  ensureClosedRing,
  extractPolylinesFromCadFeatures,
  GEOM_TOL_M,
  getOverlappingFacesForFace,
  pointInFace2D,
  signedRingArea,
  type BoundaryRole,
  type Coord2D,
  type EngineFeature,
  type FeatureProperties,
  type PlanBoundaryFromUsesResult,
} from '../../../engine';
import { recordMutation } from './history';
import { hitTestEdge, hitTestPoint } from './hitTest';
import {
  applyVerticalBoundsToProps,
  freshFeatureProps,
  getTopSelection,
  parseOptVerticalZ,
  replaceSelection,
} from './state';
import {
  CAD_TOOL_LABELS_SV,
  formatSymbolTypLabelSv,
  type DrawContext,
  type IllustrationTextConfig,
  type PickedProvisionResult,
} from './types';
import { getStackedUseFacesAt } from './vertical';

export function importCadFeatures(
  ctx: DrawContext,
  features: readonly EngineFeature[],
  layerLabel: string,
  targetRole: BoundaryRole = ctx.state.pickCadTargetRole,
): { readonly ok: boolean; readonly count: number; readonly truncated: boolean; readonly message: string } {
  const { state, graph } = ctx;
  const extracted = extractPolylinesFromCadFeatures(features, 400);
  if (extracted.pieces.length === 0) {
    state.statusMessage = {
      kind: 'err',
      text: `Hittade inga linjer eller ytor i CAD-lagret «${layerLabel}».`,
    };
    ctx.emit();
    return { ok: false, count: 0, truncated: false, message: state.statusMessage.text };
  }
  let imported = 0;
  recordMutation(ctx, `Hämta CAD-lager «${layerLabel}»`, () => {
    for (const p of extracted.pieces) {
      if (targetRole === 'planomradesgrans' && p.isPolygon && extracted.pieces.length === 1) {
        const closed = ensureClosedRing(p.coords);
        if (Math.abs(signedRingArea(closed)) > 0.01) {
          const existing = Array.from(graph.faces.values()).filter((f) => f.layer === 'planomrade');
          const preserved: FeatureProperties = existing.length > 0 ? { ...existing[0].properties } : {};
          for (const old of existing) graph.deleteFace(old.id);
          const fid = graph.addFace('planomrade', closed, [...p.holes], preserved, 'planomradesgrans');
          replaceSelection(state, { kind: 'face', id: fid });
          imported += 1;
          continue;
        }
      }
      const ids = graph.addEdge(p.coords, [targetRole], {}, {
        snapTolM: GEOM_TOL_M,
        autoNodeIntersections: true,
      });
      if (ids.length > 0) imported += 1;
      for (const hole of p.holes) {
        graph.addEdge(hole, [targetRole], {}, {
          snapTolM: GEOM_TOL_M,
          autoNodeIntersections: true,
        });
      }
    }
    const roleLbl =
      targetRole === 'illustration'
        ? CAD_TOOL_LABELS_SV.egenskapsgrans
        : CAD_TOOL_LABELS_SV[targetRole];
    const truncNote = extracted.truncated
      ? ` (begränsat från ${extracted.totalFound} objekt för prestanda)`
      : '';
    state.statusMessage = {
      kind: 'info',
      text: `Hämtade ${imported} objekt från CAD-lagret «${layerLabel}» som ${roleLbl}${truncNote}.`,
    };
    return imported > 0;
  });
  return {
    ok: imported > 0,
    count: imported,
    truncated: extracted.truncated,
    message: state.statusMessage?.text ?? '',
  };
}

export function importCadLayer(
  ctx: DrawContext,
  dxfLayer: string,
  targetRole: BoundaryRole = ctx.state.pickCadTargetRole,
): { readonly ok: boolean; readonly count: number; readonly truncated: boolean; readonly message: string } {
  const target = dxfLayer.trim().toLowerCase();
  const matching = ctx.state.grundkartaFeatures.filter(
    (f) => String(f.properties['dxf_layer'] ?? '').trim().toLowerCase() === target,
  );
  return importCadFeatures(ctx, matching, dxfLayer, targetRole);
}

export function createPlanBoundaryFromUseAreas(ctx: DrawContext): PlanBoundaryFromUsesResult {
  const { state, graph } = ctx;
  let result: PlanBoundaryFromUsesResult = {
    ok: false,
    faceIds: [],
    totalAreaM2: 0,
    message: 'Kunde inte skapa plangräns.',
  };
  recordMutation(ctx, 'Skapa plangräns runt ritade ytor', () => {
    result = buildPlanBoundaryFromUseAreas(graph);
    if (!result.ok) {
      state.statusMessage = { kind: 'err', text: result.message };
      return false;
    }
    if (result.faceIds.length > 0) {
      replaceSelection(state, { kind: 'face', id: result.faceIds[0] });
    }
    state.statusMessage = {
      kind: 'info',
      text: result.message,
    };
    return true;
  });
  if (!result.ok) ctx.emit();
  return result;
}

export function setEdgeAdminProps(
  ctx: DrawContext,
  edgeId: string,
  props: FeatureProperties,
): boolean {
  const edge = ctx.graph.edges.get(edgeId);
  if (!edge) return false;
  return recordMutation(ctx, 'Koppla administrativ gräns', () => {
    if (!edge.roles.includes('administrativ_grans')) {
      edge.roles.push('administrativ_grans');
    }
    edge.properties = { ...edge.properties, ...props };
    ctx.state.statusMessage = {
      kind: 'info',
      text: 'Administrativ gräns uppdaterad.',
    };
    return true;
  });
}

export function addIllustrationTextAt(
  ctx: DrawContext,
  pt: Coord2D,
  text = ctx.state.illustrationTextConfig.text,
  fontSizePt = ctx.state.illustrationTextConfig.fontSizePt,
  rotationDeg = ctx.state.illustrationTextConfig.rotationDeg,
): string {
  const { state, graph } = ctx;
  const cleanText = text.trim() || 'Text';
  let createdId = '';
  recordMutation(ctx, 'Lägg till illustrationstext', () => {
    createdId = graph.addPointFeature('illustration_punkt', pt[0], pt[1], {
      objekt_uuid: freshFeatureProps({ seed: 1 })['objekt_uuid'] ?? null,
      typ: 'illustration_text',
      label: cleanText,
      radius_m: fontSizePt,
      font_size_pt: fontSizePt,
      rotation_deg: rotationDeg,
    });
    replaceSelection(state, { kind: 'point', id: createdId });
    state.statusMessage = { kind: 'info', text: `Illustrationstext «${cleanText}» placerad.` };
    return Boolean(createdId);
  });
  return createdId;
}

export function updateIllustrationTextPoint(
  ctx: DrawContext,
  pointId: string,
  patch: Partial<IllustrationTextConfig>,
): boolean {
  const pt = ctx.graph.points.get(pointId);
  if (!pt || pt.layer !== 'illustration_punkt') return false;
  return recordMutation(ctx, 'Uppdatera illustrationstext', () => {
    if (patch.text !== undefined) {
      pt.properties['label'] = patch.text.trim() || 'Text';
    }
    if (patch.fontSizePt !== undefined && Number.isFinite(patch.fontSizePt) && patch.fontSizePt > 0) {
      pt.properties['font_size_pt'] = patch.fontSizePt;
      pt.properties['radius_m'] = patch.fontSizePt;
    }
    if (patch.rotationDeg !== undefined && Number.isFinite(patch.rotationDeg)) {
      pt.properties['rotation_deg'] = patch.rotationDeg;
    }
    ctx.state.statusMessage = { kind: 'info', text: 'Illustrationstext uppdaterad.' };
    return true;
  });
}

export function movePointInHistory(
  ctx: DrawContext,
  pointId: string,
  newX: number,
  newY: number,
  label = 'Flytta punkt',
): boolean {
  const pt = ctx.graph.points.get(pointId);
  if (!pt) return false;
  return recordMutation(ctx, label, () => ctx.graph.movePointFeature(pointId, newX, newY));
}

export function removeEdgeLineProvisionAt(
  ctx: DrawContext,
  edgeId: string,
  index: number,
): boolean {
  const { state, graph } = ctx;
  const edge = graph.edges.get(edgeId);
  if (!edge) return false;
  const list = graph.getEdgeLineProvisions(edgeId);
  if (index < 0 || index >= list.length) return false;
  const targetProps = list[index];
  const tag =
    String(targetProps['beteckning'] ?? '').trim() ||
    formatSymbolTypLabelSv(String(targetProps['symbol_typ'] ?? '')) ||
    'linjebestämmelse';
  return recordMutation(ctx, `Ta bort ${tag}`, () => {
    if (edge.lineProvisions && edge.lineProvisions.length > 0) {
      const next = edge.lineProvisions.filter((_, i) => i !== index);
      if (next.length === 0) {
        edge.roles = edge.roles.filter((r) => r !== 'egenskapslinje');
        edge.lineProvisions = undefined;
        edge.properties = {};
        if (edge.roles.length === 0 && !graph.isEdgeUsedByAnyFace(edge.id)) {
          graph.deleteEdge(edge.id);
          state.selectedItems = state.selectedItems.filter(
            (s) => !(s.kind === 'edge' && s.id === edgeId),
          );
        }
      } else {
        edge.lineProvisions = next;
        edge.properties = { ...next[0] };
      }
      state.statusMessage = {
        kind: 'info',
        text:
          next.length > 0
            ? `Tog bort ${tag} (${next.length} kvar på linjen).`
            : `Tog bort ${tag} från linjen.`,
      };
      return true;
    }
    const res = graph.toggleEdgeLineProvision(edgeId, targetProps);
    if (res.edgeDeleted) {
      state.selectedItems = state.selectedItems.filter(
        (s) => !(s.kind === 'edge' && s.id === edgeId),
      );
    }
    state.statusMessage = {
      kind: 'info',
      text: `Tog bort ${tag} från linjen.`,
    };
    return true;
  });
}

export function addEdgeLineProvisionFromInspector(
  ctx: DrawContext,
  edgeId: string,
  props: FeatureProperties,
  label?: string,
): boolean {
  const edge = ctx.graph.edges.get(edgeId);
  if (!edge) return false;
  const tag =
    label ||
    String(props['beteckning'] ?? '').trim() ||
    formatSymbolTypLabelSv(String(props['symbol_typ'] ?? '')) ||
    'linjebestämmelse';
  return recordMutation(ctx, `Lägg till ${tag}`, () => {
    const ok = ctx.graph.addEdgeLineProvision(edgeId, freshFeatureProps(props));
    if (ok) {
      ctx.state.statusMessage = {
        kind: 'info',
        text: `Lade till ${tag} längs linjen.`,
      };
    }
    return ok;
  });
}

export function removeSecondaryUseFromFace(ctx: DrawContext, faceId: string): boolean {
  const face = ctx.graph.faces.get(faceId);
  if (!face || face.layer !== 'anvandningsomrade') return false;
  const secBet = String(face.properties['sekundar_anvandning'] ?? '').trim();
  if (!secBet) return false;
  const primBet = String(face.properties['primar_beteckning'] ?? '').trim();
  return recordMutation(ctx, `Ta bort sekundär användning ${secBet}`, () => {
    const ok = ctx.graph.updateFaceProperties(face.id, {
      sekundar_anvandning: null,
      sekundar_katalog_uuid: null,
      kombinerad_beteckning: primBet || null,
    });
    if (ok) {
      ctx.state.statusMessage = {
        kind: 'info',
        text: `Tog bort sekundär användning ${secBet} från ${primBet || 'ytan'}.`,
      };
    }
    return ok;
  });
}

export function removeFaceProvision(ctx: DrawContext, faceId: string): boolean {
  const { state, graph } = ctx;
  const face = graph.faces.get(faceId);
  if (!face) return false;
  const bet =
    face.layer === 'anvandningsomrade'
      ? String(face.properties['kombinerad_beteckning'] ?? '').trim() ||
        String(face.properties['primar_beteckning'] ?? '').trim()
      : String(face.properties['beteckning'] ?? '').trim();
  const sym = formatSymbolTypLabelSv(String(face.properties['symbol_typ'] ?? ''));
  const label =
    bet ||
    sym ||
    (face.layer === 'anvandningsomrade'
      ? 'användning'
      : face.layer === 'egenskapsomrade'
        ? 'egenskapsbestämmelse'
        : 'yta');
  const remaining = getOverlappingFacesForFace(graph, faceId).filter(
    (o) => o.id !== faceId,
  );
  return recordMutation(ctx, `Ta bort ${label}`, () => {
    const deleted = graph.deleteFace(faceId);
    if (!deleted) return false;
    const wasSelected = state.selectedItems.some((s) => s.kind === 'face' && s.id === faceId);
    if (wasSelected) {
      const filtered = state.selectedItems.filter(
        (s) => !(s.kind === 'face' && s.id === faceId),
      );
      if (filtered.length === 0 && remaining.length > 0) {
        state.selectedItems = [{ kind: 'face', id: remaining[0].id }];
      } else {
        state.selectedItems = filtered;
      }
    }
    state.statusMessage = {
      kind: 'info',
      text: `Tog bort ${label} från ytan (gränslinjer behålls).`,
    };
    return true;
  });
}

export function resolveTargetUseFaceIdForSelection(
  ctx: DrawContext,
  selectedFaceId: string,
): string | null {
  const { state, graph } = ctx;
  const face = graph.faces.get(selectedFaceId);
  if (!face) return null;
  if (face.layer === 'anvandningsomrade') return face.id;

  const overlappingUse = getOverlappingFacesForFace(graph, selectedFaceId).filter(
    (o) => o.layer === 'anvandningsomrade',
  );
  if (overlappingUse.length === 0) return null;

  if (state.lastSelectClickPt) {
    const stackedAtClick = getStackedUseFacesAt(ctx, state.lastSelectClickPt);
    const matchingClick = stackedAtClick.find((s) =>
      overlappingUse.some((o) => o.id === s.id),
    );
    if (matchingClick) return matchingClick.id;
  }
  return overlappingUse[0].id;
}

export function applyProvisionToSelectedFace(
  ctx: DrawContext,
  faceId: string,
  targetLayer: 'anvandningsomrade' | 'egenskapsomrade',
  props: FeatureProperties,
  opts?: { readonly combineUse?: boolean; readonly label?: string },
): boolean {
  const { state, graph } = ctx;
  const effectiveFaceId =
    targetLayer === 'anvandningsomrade'
      ? (resolveTargetUseFaceIdForSelection(ctx, faceId) ?? faceId)
      : faceId;
  const face = graph.faces.get(effectiveFaceId);
  if (!face) return false;
  const combineUse = Boolean(opts?.combineUse) && targetLayer === 'anvandningsomrade';
  const title =
    opts?.label ||
    (targetLayer === 'anvandningsomrade'
      ? String(props['primar_beteckning'] ?? props['kombinerad_beteckning'] ?? '').trim()
      : String(props['beteckning'] ?? '').trim() ||
        formatSymbolTypLabelSv(String(props['symbol_typ'] ?? ''))) ||
    'bestämmelse';
  const mutationLabel = combineUse
    ? `Kombinera med ${title}`
    : targetLayer === 'anvandningsomrade'
      ? `Byt användning till ${title}`
      : `Lägg till ${title} på yta`;

  return recordMutation(ctx, mutationLabel, () => {
    const applied = applyProvisionToCell(
      graph,
      targetLayer,
      face.outer,
      face.holes,
      applyVerticalBoundsToProps(state, freshFeatureProps(props), targetLayer),
      { toggleIfSame: false, combineUse },
    );
    if (!applied.ok) {
      state.statusMessage = {
        kind: 'err',
        text: applied.warning ?? `Kunde inte uppdatera ${title} på ytan.`,
      };
      return false;
    }
    if (applied.faceId) {
      replaceSelection(state, { kind: 'face', id: applied.faceId });
    }
    const actionMsg =
      applied.action === 'combine'
        ? `Kombinerade ytan med ${title}.`
        : applied.action === 'replace'
          ? `Bytte ytans användning till ${title}.`
          : `Lade till ${title} på ytan.`;
    state.statusMessage = {
      kind: 'info',
      text: applied.warning ? `${actionMsg} ${applied.warning}` : actionMsg,
    };
    return true;
  });
}

function hasProvisionProps(
  layer: 'anvandningsomrade' | 'egenskapsomrade' | 'egenskapslinje' | 'egenskapspunkt',
  props: FeatureProperties,
): boolean {
  const hasStr = (k: string): boolean => String(props[k] ?? '').trim().length > 0;
  if (layer === 'anvandningsomrade') {
    return (
      hasStr('katalog_uuid') ||
      hasStr('primar_beteckning') ||
      hasStr('kombinerad_beteckning') ||
      hasStr('formulering')
    );
  }
  return hasStr('katalog_uuid') || hasStr('beteckning') || hasStr('formulering') || hasStr('symbol_typ');
}

function extractPickedFromProps(
  targetLayer: 'anvandningsomrade' | 'egenskapsomrade' | 'egenskapslinje' | 'egenskapspunkt',
  sourceKind: 'face' | 'edge' | 'point',
  sourceId: string,
  props: FeatureProperties,
): PickedProvisionResult {
  const s = (k: string): string => {
    const v = props[k];
    return v === null || v === undefined ? '' : String(v).trim();
  };
  const sOpt = (k: string): string | null => {
    const t = s(k);
    return t ? t : null;
  };
  const beteckning =
    targetLayer === 'anvandningsomrade'
      ? s('primar_beteckning') || s('kombinerad_beteckning')
      : s('beteckning');
  return {
    targetLayer,
    sourceKind,
    sourceId,
    katalog_uuid: s('katalog_uuid'),
    bestammelsekod: s('bestammelsekod'),
    beteckning,
    formulering: s('formulering'),
    anvandningsform: sOpt('anvandningsform'),
    kategori: sOpt('kategori'),
    symbol_typ: sOpt('symbol_typ'),
    farg_namn: sOpt('farg_namn'),
    parameter_json: sOpt('parameter_json'),
    varde_numeriskt: parseOptVerticalZ(props['varde_numeriskt']),
    sekundar_anvandning: sOpt('sekundar_anvandning'),
    sekundar_katalog_uuid: sOpt('sekundar_katalog_uuid'),
    sekundar_grans: Number(props['sekundar_grans'] ?? 0) === 1,
    vertikal_avgransning_min: parseOptVerticalZ(props['vertikal_avgransning_min']),
    vertikal_avgransning_max: parseOptVerticalZ(props['vertikal_avgransning_max']),
    properties: { ...props },
  };
}

export function pickProvisionAt(
  ctx: DrawContext,
  rawPt: Coord2D,
  pickTolM = 2.5,
): PickedProvisionResult | null {
  const { state, graph } = ctx;
  const ptId = hitTestPoint(ctx, rawPt, pickTolM);
  if (ptId) {
    const pt = graph.points.get(ptId);
    if (pt && pt.layer === 'egenskapspunkt' && hasProvisionProps('egenskapspunkt', pt.properties)) {
      return extractPickedFromProps('egenskapspunkt', 'point', pt.id, pt.properties);
    }
  }

  const edgeHit = hitTestEdge(ctx, rawPt, pickTolM);
  if (edgeHit) {
    const edge = graph.edges.get(edgeHit.edgeId);
    if (edge && edge.roles.includes('egenskapslinje')) {
      const provs = graph.getEdgeLineProvisions(edge.id);
      for (const pr of provs) {
        if (hasProvisionProps('egenskapslinje', pr)) {
          return extractPickedFromProps('egenskapslinje', 'edge', edge.id, pr);
        }
      }
    }
  }

  for (const face of graph.faces.values()) {
    if (face.layer !== 'egenskapsomrade') continue;
    if (!pointInFace2D(rawPt[0], rawPt[1], face.outer, face.holes)) continue;
    if (hasProvisionProps('egenskapsomrade', face.properties)) {
      return extractPickedFromProps('egenskapsomrade', 'face', face.id, face.properties);
    }
  }

  const stackedUse = getStackedUseFacesAt(ctx, rawPt);
  if (stackedUse.length > 0) {
    const sel = getTopSelection(state);
    const preferredId =
      sel?.kind === 'face' && stackedUse.some((s) => s.id === sel.id)
        ? sel.id
        : stackedUse[0].id;
    const orderedIds = [
      preferredId,
      ...stackedUse.map((s) => s.id).filter((id) => id !== preferredId),
    ];
    for (const fid of orderedIds) {
      const face = graph.faces.get(fid);
      if (face && hasProvisionProps('anvandningsomrade', face.properties)) {
        return extractPickedFromProps('anvandningsomrade', 'face', face.id, face.properties);
      }
    }
  }

  return null;
}
