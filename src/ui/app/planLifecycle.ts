import {
  BoverketCatalog,
  computePlanRawBounds,
  createDefaultPhysicalModelConfig,
  createDefaultStudioDocument,
  createPlanTemplateProject,
  defaultOriginForCrs,
  defaultStudioCaptionTitle,
  extractPlanMetadata,
  gpkgLayersToEngineLayers,
  kommunCenterSweref,
  PLAN_TEMPLATES,
  PlanarGraph,
  transformCoord,
  type EngineFeature,
  type EngineGeometry,
  type Kommun,
  type MultiPolygon2D,
  type PlanLayersMap,
  type PlanMetadata,
  type PlanTemplateId,
  type Polygon2D,
  type PropertyScalar,
  type Ring2D,
  type ValidationIssue,
} from '../../engine';
import { createDefaultExtraLayerToggles } from '../../io/draftStore';
import {
  createEmptyPlanGpkg,
  syncEngineLayersToGpkgDoc,
  type GpkgDocument,
} from '../../io/gpkg';
import {
  chooseMapFitScale,
  computePlanBounds,
  type LabelPositionOverrides,
} from '../../render/mapView';
import { I18N_SV } from '../i18n-sv';
import { derivePlanLegendFromLayers, legendSignature } from '../legend/planLegend';
import { createDefaultLegendBrowserUiState } from '../steps/step2Teckenforklaring';
import { DrawController } from '../tools/drawController';
import { resolveGrundkartaCenter } from './grundkartaLayers';
import { createDefaultPlanMetadata } from './helpers';
import type { AppHost, StepId } from './types';

export function rebuildControllerFromPlanDoc(host: AppHost, doc: GpkgDocument | null): void {
  const gkFeatures = host.collectGrundkartaFeatures();
  if (!doc) {
    host.cadController = new DrawController(new PlanarGraph(), gkFeatures);
    host.controllerSyncedRev = host.cadController.getGraphRevision();
    return;
  }
  const layers = gpkgLayersToEngineLayers(doc.layers);
  const extracted = extractPlanMetadata(layers.planomrade);
  if (extracted) {
    host.state.planMetadata = extracted;
  }
  const graph = PlanarGraph.buildFromPlanProject({
    crs: host.state.crs,
    metadata: host.state.planMetadata,
    layers,
  });
  host.cadController = new DrawController(graph, gkFeatures);
  host.controllerSyncedRev = host.cadController.getGraphRevision();
}

export function hasControllerContent(host: AppHost): boolean {
  const g = host.cadController.graph;
  return (
    g.faces.size > 0 ||
    g.edges.size > 0 ||
    g.points.size > 0 ||
    g.adminFeatures.size > 0 ||
    g.extraLayers.illustration_linje.length > 0 ||
    g.extraLayers.illustration_punkt.length > 0
  );
}

export function mergeDerivedLegendItems(host: AppHost, layers: PlanLayersMap): void {
  const derived = derivePlanLegendFromLayers(layers, BoverketCatalog.load());
  const existingSigs = new Set(host.state.planLegend.map((i) => legendSignature(i)));
  const newlyAdded = derived.filter((item) => !existingSigs.has(legendSignature(item)));
  if (newlyAdded.length > 0) {
    host.state.planLegend = [...host.state.planLegend, ...newlyAdded];
  }
}

function reprojectGraphAndView(host: AppHost, fromCrs: string, toCrs: string): void {
  if (fromCrs.toUpperCase() === toCrs.toUpperCase()) return;
  const mapPt = (x: number, y: number): [number, number] => transformCoord(x, y, fromCrs, toCrs);
  const reprojectGeom = (geom: EngineGeometry | null): EngineGeometry | null => {
    if (!geom) return null;
    if (geom.type === 'Point') {
      return { type: 'Point', coordinates: mapPt(geom.coordinates[0], geom.coordinates[1]) };
    }
    if (geom.type === 'MultiPoint') {
      return { type: 'MultiPoint', coordinates: geom.coordinates.map((c) => mapPt(c[0], c[1])) };
    }
    if (geom.type === 'LineString') {
      return { type: 'LineString', coordinates: geom.coordinates.map((c) => mapPt(c[0], c[1])) };
    }
    if (geom.type === 'MultiLineString') {
      return {
        type: 'MultiLineString',
        coordinates: geom.coordinates.map((line) => line.map((c) => mapPt(c[0], c[1]))),
      };
    }
    if (geom.type === 'Polygon') {
      return {
        type: 'Polygon',
        coordinates: geom.coordinates.map((ring) => ring.map((c) => mapPt(c[0], c[1])) as Ring2D) as Polygon2D,
      };
    }
    if (geom.type === 'MultiPolygon') {
      return {
        type: 'MultiPolygon',
        coordinates: geom.coordinates.map((poly) =>
          poly.map((ring) => ring.map((c) => mapPt(c[0], c[1])) as Ring2D) as Polygon2D,
        ) as MultiPolygon2D,
      };
    }
    return geom;
  };

  const g = host.cadController.graph;
  for (const node of g.nodes.values()) {
    const [nx, ny] = mapPt(node.x, node.y);
    node.x = nx;
    node.y = ny;
  }
  for (const edge of g.edges.values()) {
    edge.vertices = edge.vertices.map((v) => mapPt(v[0], v[1]));
  }
  for (const face of g.faces.values()) {
    g.syncFaceRingsFromEdges(face);
  }
  for (const pt of g.points.values()) {
    const [nx, ny] = mapPt(pt.x, pt.y);
    pt.x = nx;
    pt.y = ny;
  }
  for (const af of g.adminFeatures.values()) {
    if (af.geometry) {
      af.geometry = reprojectGeom(af.geometry);
    }
  }
  const reprojectLayer = (feats: EngineFeature[]): EngineFeature[] =>
    feats.map((f) => ({ ...f, geometry: reprojectGeom(f.geometry) }));
  const snap = g.snapshot();
  g.restoreSnapshot({
    ...snap,
    extraLayers: {
      illustration_linje: reprojectLayer(snap.extraLayers.illustration_linje),
      illustration_punkt: reprojectLayer(snap.extraLayers.illustration_punkt),
      byggratt_3d: reprojectLayer(snap.extraLayers.byggratt_3d),
    },
  });

  const [vcE, vcN] = mapPt(host.state.viewCenter.e, host.state.viewCenter.n);
  host.state.viewCenter = { e: vcE, n: vcN };
  const [voE, voN] = mapPt(host.state.viewOrigin.e, host.state.viewOrigin.n);
  host.state.viewOrigin = { e: voE, n: voN };
  if (host.state.cursorCoord) {
    const [ce, cn] = mapPt(host.state.cursorCoord.e, host.state.cursorCoord.n);
    host.state.cursorCoord = { n: cn, e: ce };
  }
  const nextLabels: LabelPositionOverrides = {};
  for (const [k, pos] of Object.entries(host.state.labelPositions)) {
    nextLabels[k] = mapPt(pos[0], pos[1]);
  }
  host.state.labelPositions = nextLabels;
  host.state.sectionLines = host.state.sectionLines.map((sl) => ({
    ...sl,
    a: mapPt(sl.a[0], sl.a[1]),
    b: mapPt(sl.b[0], sl.b[1]),
  }));
}

export function applyCrsChange(
  host: AppHost,
  nextCrs: string,
  opts?: { readonly reprojectCoordinates?: boolean },
): void {
  const prevCrs = host.state.crs;
  if (opts?.reprojectCoordinates && prevCrs.toUpperCase() !== nextCrs.toUpperCase() && hasControllerContent(host)) {
    host.cadController.recordMutation(`Koordinatbyte ${prevCrs} -> ${nextCrs}`, () => {
      reprojectGraphAndView(host, prevCrs, nextCrs);
      return true;
    });
  }
  host.state.crs = nextCrs;
  applyMetadataPatch(host, { crs_plan: nextCrs });
  if (host.state.planDoc) {
    syncControllerToPlanDoc(host);
    if (prevCrs.toUpperCase() !== nextCrs.toUpperCase()) {
      host.markUnsavedFileChanges();
    }
  }
  host.scheduleDraftSave();
}

export function syncControllerToPlanDoc(host: AppHost): PlanLayersMap {
  const proj = host.cadController.graph.exportToPlanProject(
    host.state.planMetadata,
    host.state.crs,
  );
  host.state.planDoc = syncEngineLayersToGpkgDoc(
    host.state.planDoc,
    proj.layers,
    host.state.crs,
  );
  return proj.layers;
}

function resolveNewPlanOrigin(
  host: AppHost,
  kommunkod: string,
  crs: string,
): {
  readonly origin: readonly [number, number];
  readonly gkBounds: readonly [number, number, number, number] | null;
} {
  const gk = resolveGrundkartaCenter(host);
  if (gk) {
    return { origin: gk.center, gkBounds: gk.bounds };
  }
  const center =
    kommunCenterSweref(kommunkod, crs) ?? defaultOriginForCrs(crs, kommunkod);
  return { origin: center, gkBounds: null };
}

export function computeAllPlanGeometryBounds(
  planLayers: PlanLayersMap,
): readonly [number, number, number, number] | null {
  const raw = computePlanRawBounds(planLayers);
  if (raw) return raw;
  const primary = computePlanBounds(planLayers);
  if (primary) return primary;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;
  const visitCoord = (c: readonly number[]): void => {
    if (c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return;
    any = true;
    if (c[0] < minX) minX = c[0];
    if (c[0] > maxX) maxX = c[0];
    if (c[1] < minY) minY = c[1];
    if (c[1] > maxY) maxY = c[1];
  };
  const walkGeom = (geom: EngineGeometry | null): void => {
    if (!geom) return;
    if (geom.type === 'Point') visitCoord(geom.coordinates);
    else if (geom.type === 'MultiPoint' || geom.type === 'LineString') {
      geom.coordinates.forEach(visitCoord);
    } else if (geom.type === 'MultiLineString' || geom.type === 'Polygon') {
      geom.coordinates.forEach((part) => part.forEach(visitCoord));
    } else if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
      geom.coordinates.forEach((poly) => poly.forEach((ring) => ring.forEach(visitCoord)));
    } else if (geom.type === 'GeometryCollection') {
      geom.geometries.forEach(walkGeom);
    }
  };
  for (const feat of [
    ...planLayers.administrativ_bestammelse,
    ...planLayers.illustration_yta,
    ...planLayers.illustration_linje,
    ...planLayers.illustration_punkt,
    ...planLayers.byggratt_3d,
  ]) {
    walkGeom(feat.geometry);
  }
  return any ? [minX, minY, maxX, maxY] : null;
}

export function relocatePlanToGrundkarta(
  host: AppHost,
  dx: number,
  dy: number,
  targetCenter: readonly [number, number],
): void {
  const translateGeom = (geom: EngineGeometry | null): EngineGeometry | null => {
    if (!geom) return null;
    if (geom.type === 'Point') {
      return {
        type: 'Point',
        coordinates: [geom.coordinates[0] + dx, geom.coordinates[1] + dy],
      };
    }
    if (geom.type === 'MultiPoint') {
      return {
        type: 'MultiPoint',
        coordinates: geom.coordinates.map((c) => [c[0] + dx, c[1] + dy]),
      };
    }
    if (geom.type === 'LineString') {
      return {
        type: 'LineString',
        coordinates: geom.coordinates.map((c) => [c[0] + dx, c[1] + dy]),
      };
    }
    if (geom.type === 'MultiLineString') {
      return {
        type: 'MultiLineString',
        coordinates: geom.coordinates.map((line) => line.map((c) => [c[0] + dx, c[1] + dy])),
      };
    }
    if (geom.type === 'Polygon') {
      return {
        type: 'Polygon',
        coordinates: geom.coordinates.map((ring) =>
          ring.map((c) => [c[0] + dx, c[1] + dy]) as Ring2D,
        ) as Polygon2D,
      };
    }
    if (geom.type === 'MultiPolygon') {
      return {
        type: 'MultiPolygon',
        coordinates: geom.coordinates.map((poly) =>
          poly.map((ring) => ring.map((c) => [c[0] + dx, c[1] + dy]) as Ring2D) as Polygon2D,
        ) as MultiPolygon2D,
      };
    }
    return geom;
  };

  host.cadController.recordMutation('Flytta planen till grundkartan', () => {
    const g = host.cadController.graph;
    for (const node of g.nodes.values()) {
      node.x += dx;
      node.y += dy;
    }
    for (const edge of g.edges.values()) {
      edge.vertices = edge.vertices.map((v) => [v[0] + dx, v[1] + dy]);
    }
    for (const face of g.faces.values()) {
      g.syncFaceRingsFromEdges(face);
    }
    for (const pt of g.points.values()) {
      pt.x += dx;
      pt.y += dy;
    }
    for (const af of g.adminFeatures.values()) {
      if (af.geometry) {
        af.geometry = translateGeom(af.geometry);
      }
    }
    const translateLayer = (feats: EngineFeature[]): EngineFeature[] =>
      feats.map((f) => ({ ...f, geometry: translateGeom(f.geometry) }));
    const snap = g.snapshot();
    g.restoreSnapshot({
      ...snap,
      extraLayers: {
        illustration_linje: translateLayer(snap.extraLayers.illustration_linje),
        illustration_punkt: translateLayer(snap.extraLayers.illustration_punkt),
        byggratt_3d: translateLayer(snap.extraLayers.byggratt_3d),
      },
    });
    return true;
  });
  host.controllerSyncedRev = host.cadController.getGraphRevision();

  const nextLabels: LabelPositionOverrides = {};
  for (const [k, pos] of Object.entries(host.state.labelPositions)) {
    nextLabels[k] = [pos[0] + dx, pos[1] + dy];
  }
  host.state.labelPositions = nextLabels;

  host.state.sectionLines = host.state.sectionLines.map((sl) => ({
    ...sl,
    a: [sl.a[0] + dx, sl.a[1] + dy],
    b: [sl.b[0] + dx, sl.b[1] + dy],
  }));

  const studio = host.state.illustrationStudio;
  host.state.illustrationStudio = {
    ...studio,
    trees: studio.trees.map((t) => ({ ...t, x: t.x + dx, y: t.y + dy })),
    areas: studio.areas.map((a) => ({
      ...a,
      ring: a.ring.map((pt) => [pt[0] + dx, pt[1] + dy] as const),
    })),
    lines: studio.lines.map((l) => ({
      ...l,
      points: l.points.map((pt) => [pt[0] + dx, pt[1] + dy] as const),
    })),
    texts: studio.texts.map((txt) => ({ ...txt, x: txt.x + dx, y: txt.y + dy })),
    details: studio.details.map((d) => ({ ...d, x: d.x + dx, y: d.y + dy })),
  };

  host.state.viewCenter = { e: targetCenter[0], n: targetCenter[1] };
  host.state.viewOrigin = { e: targetCenter[0], n: targetCenter[1] };
  host.state.cursorCoord = { n: targetCenter[1], e: targetCenter[0] };
  host.state.focusedIssue = null;

  const layers = syncControllerToPlanDoc(host);
  mergeDerivedLegendItems(host, layers);
  const bounds = computeAllPlanGeometryBounds(layers);
  if (bounds) {
    host.state.scaleDenominator = chooseMapFitScale(
      Math.max(40, bounds[2] - bounds[0]),
      Math.max(40, bounds[3] - bounds[1]),
      220,
      150,
    );
  }

  host.markUnsavedFileChanges();
  host.scheduleDraftSave();
  host.state.feedback = {
    kind: 'ok',
    message: 'Planen flyttades till grundkartans läge.',
    step: host.state.activeStep,
  };
  host.render();
}

export function createNewEmptyPlan(
  host: AppHost,
  choice: {
    readonly kommun: Kommun;
    readonly crs: string;
    readonly profileId: string;
    readonly plannamn: string;
    readonly startMode?: 'underlag' | 'rita';
  },
): void {
  host.state.crs = choice.crs;
  host.state.sheetConfig = { ...host.state.sheetConfig, profileId: choice.profileId };
  const meta: PlanMetadata = {
    ...createDefaultPlanMetadata(choice.crs),
    kommunkod: choice.kommun.kod,
    kommunnamn: choice.kommun.namn,
    plannamn: choice.plannamn.trim() || 'Ny detaljplan',
  };
  host.state.planMetadata = meta;
  host.state.planDoc = createEmptyPlanGpkg(choice.crs);
  host.state.planFileName = 'ny_detaljplan.gpkg';
  host.state.focusedIssue = null;
  host.state.isPlanMetaModalOpen = false;
  host.state.sheetDisplayOptions = {};
  host.state.planLegend = [];
  host.state.extraLayerToggles = createDefaultExtraLayerToggles();
  host.state.legendBrowserUi = createDefaultLegendBrowserUiState();
  host.state.activeLegendItemId = null;
  host.state.labelPositions = {};
  host.state.sectionLines = [];
  host.state.activeSectionId = null;
  host.state.planbeskrivningState = null;
  host.state.solstudieMode = 'matrix';
  host.state.solstudieSunHoursDate = '2027-06-21';
  host.state.physicalModelConfig = createDefaultPhysicalModelConfig();
  host.state.illustrationStudio = createDefaultStudioDocument(meta.plannamn);
  host.state.illustrationStyleId = host.state.illustrationStudio.studioStyleId;
  host.autosaveFileHandle = null;
  host.cadController = new DrawController(new PlanarGraph(), host.collectGrundkartaFeatures());
  host.controllerSyncedRev = host.cadController.getGraphRevision();
  const { origin, gkBounds } = resolveNewPlanOrigin(host, choice.kommun.kod, choice.crs);
  host.state.viewCenter = { e: origin[0], n: origin[1] };
  host.state.viewOrigin = { e: origin[0], n: origin[1] };
  host.state.cursorCoord = { n: origin[1], e: origin[0] };
  if (gkBounds) {
    host.state.scaleDenominator = chooseMapFitScale(
      Math.max(40, gkBounds[2] - gkBounds[0]),
      Math.max(40, gkBounds[3] - gkBounds[1]),
      230,
      140,
    );
    host.pendingAutoFitGrundkarta = true;
  }
  host.state.pendingDraft = null;
  host.state.hasUnsavedFileChanges = true;
  host.state.fileSavedAt = null;
  host.state.draftSavedAt = null;
  const startStep: StepId = choice.startMode === 'rita' ? 3 : 1;
  host.state.activeStep = startStep;
  host.state.feedback = {
    kind: 'ok',
    message:
      startStep === 1
        ? 'Ny tom detaljplan skapad. Lägg in grundkarta eller arkitektfiler här, eller gå vidare till Teckenförklaring / Rita plan.'
        : 'Ny tom detaljplan skapad. Redo att skissa direkt — lägg till underlag eller bestämmelser när du vill.',
    step: startStep,
  };
  host.scheduleDraftSave();
  host.render();
}

export function createNewPlanFromTemplate(
  host: AppHost,
  choice: {
    readonly templateId: PlanTemplateId;
    readonly kommun: Kommun;
    readonly crs: string;
    readonly profileId: string;
    readonly plannamn: string;
    readonly startMode?: 'underlag' | 'rita';
  },
): void {
  if (choice.templateId === 'tom') {
    createNewEmptyPlan(host, choice);
    return;
  }

  const catalog = BoverketCatalog.load();
  const plannamn = choice.plannamn.trim() || 'Ny detaljplan';
  const { origin } = resolveNewPlanOrigin(host, choice.kommun.kod, choice.crs);
  const project = createPlanTemplateProject(choice.templateId, {
    crs: choice.crs,
    plannamn,
    kommunkod: choice.kommun.kod,
    kommun: choice.kommun.namn,
    katalog: catalog,
    genomforandetidAr: 10,
    origin,
  });

  host.state.crs = project.crs;
  host.state.sheetConfig = { ...host.state.sheetConfig, profileId: choice.profileId };
  host.state.planMetadata = project.metadata ?? {
    ...createDefaultPlanMetadata(project.crs),
    kommunkod: choice.kommun.kod,
    kommunnamn: choice.kommun.namn,
    plannamn,
  };

  const emptyDoc = createEmptyPlanGpkg(project.crs);
  host.state.planDoc = syncEngineLayersToGpkgDoc(emptyDoc, project.layers, project.crs);
  host.state.planFileName = `${choice.templateId}.gpkg`;
  host.state.focusedIssue = null;
  host.state.isPlanMetaModalOpen = false;
  host.state.sheetDisplayOptions = {};
  host.state.planLegend = derivePlanLegendFromLayers(project.layers, catalog);
  host.state.extraLayerToggles = createDefaultExtraLayerToggles();
  host.state.legendBrowserUi = createDefaultLegendBrowserUiState();
  host.state.activeLegendItemId = null;
  host.state.labelPositions = {};
  host.state.sectionLines = [];
  host.state.activeSectionId = null;
  host.state.planbeskrivningState = null;
  host.state.solstudieMode = 'matrix';
  host.state.solstudieSunHoursDate = '2027-06-21';
  host.state.physicalModelConfig = createDefaultPhysicalModelConfig();
  host.state.illustrationStudio = createDefaultStudioDocument(host.state.planMetadata.plannamn);
  host.state.illustrationStyleId = host.state.illustrationStudio.studioStyleId;
  host.autosaveFileHandle = null;

  const graph = PlanarGraph.buildFromPlanProject(project);
  host.cadController = new DrawController(graph, host.collectGrundkartaFeatures());
  host.controllerSyncedRev = host.cadController.getGraphRevision();

  const bounds = computePlanBounds(project.layers);
  if (bounds) {
    const cx = 0.5 * (bounds[0] + bounds[2]);
    const cy = 0.5 * (bounds[1] + bounds[3]);
    host.state.viewCenter = { e: cx, n: cy };
    host.state.viewOrigin = { e: cx, n: cy };
    host.state.cursorCoord = { n: cy, e: cx };
    host.state.scaleDenominator = chooseMapFitScale(
      Math.max(40, bounds[2] - bounds[0]),
      Math.max(40, bounds[3] - bounds[1]),
      220,
      150,
    );
  } else {
    host.state.viewCenter = { e: origin[0], n: origin[1] };
    host.state.viewOrigin = { e: origin[0], n: origin[1] };
    host.state.cursorCoord = { n: origin[1], e: origin[0] };
  }

  host.state.pendingDraft = null;
  host.state.hasUnsavedFileChanges = true;
  host.state.fileSavedAt = null;
  host.state.draftSavedAt = null;
  const startStep: StepId = choice.startMode === 'underlag' ? 1 : 3;
  host.state.activeStep = startStep;
  const tplMeta = PLAN_TEMPLATES.find((t) => t.id === choice.templateId);
  host.state.feedback = {
    kind: 'ok',
    message:
      startStep === 1
        ? `Planmall «${tplMeta?.label ?? choice.templateId}» skapad. Lägg in grundkarta eller arkitektfiler här, eller gå vidare till Rita plan.`
        : `Planmall «${tplMeta?.label ?? choice.templateId}» skapad (${host.state.planLegend.length} bestämmelser). Redo att rita, granska eller exportera.`,
    step: startStep,
  };
  host.scheduleDraftSave();
  host.render();
}

export function selectIssueObjectInController(host: AppHost, issue: ValidationIssue | null): void {
  if (!issue) return;
  if (issue.x !== null && issue.y !== null) {
    host.state.viewCenter = { e: issue.x, n: issue.y };
    host.state.scaleDenominator = Math.min(host.state.scaleDenominator, 500);
    host.state.cursorCoord = { n: issue.y, e: issue.x };
  }
  if (issue.objekt_uuid) {
    for (const f of host.cadController.graph.faces.values()) {
      const uid = String(f.properties.objekt_uuid ?? f.properties.plan_uuid ?? '');
      if (uid === issue.objekt_uuid) {
        host.cadController.setSelection({ kind: 'face', id: f.id });
        return;
      }
    }
    for (const e of host.cadController.graph.edges.values()) {
      if (String(e.properties.objekt_uuid ?? '') === issue.objekt_uuid) {
        host.cadController.setSelection({ kind: 'edge', id: e.id });
        return;
      }
    }
    for (const pt of host.cadController.graph.points.values()) {
      if (String(pt.properties.objekt_uuid ?? '') === issue.objekt_uuid) {
        host.cadController.setSelection({ kind: 'point', id: pt.id });
        return;
      }
    }
    for (const af of host.cadController.graph.adminFeatures.values()) {
      if (String(af.properties.objekt_uuid ?? '') === issue.objekt_uuid) {
        host.cadController.setSelection({ kind: 'admin', id: af.id });
        return;
      }
    }
  }
}

export function applyMetadataPatch(host: AppHost, patch: Partial<PlanMetadata>): void {
  const prevPlanName = host.state.planMetadata.plannamn;
  host.state.planMetadata = {
    ...host.state.planMetadata,
    ...patch,
  };
  if (patch.plannamn !== undefined) {
    if (host.brandProjectEl) {
      const display = host.state.planDoc
        ? host.state.planMetadata.plannamn?.trim() || 'Ny detaljplan'
        : 'Nytt projekt';
      host.brandProjectEl.textContent = display;
      host.brandProjectEl.title = host.state.planDoc
        ? `${display} — ${I18N_SV.step1.editMetadataTooltip}`
        : display;
    }
    const prevDefaultTitle = defaultStudioCaptionTitle(prevPlanName);
    const bareDefaultTitle = defaultStudioCaptionTitle(null);
    if (
      host.state.illustrationStudio.caption.title === prevDefaultTitle ||
      host.state.illustrationStudio.caption.title === bareDefaultTitle
    ) {
      host.state.illustrationStudio = {
        ...host.state.illustrationStudio,
        caption: {
          ...host.state.illustrationStudio.caption,
          title: defaultStudioCaptionTitle(host.state.planMetadata.plannamn),
        },
      };
    }
  }
  for (const face of host.cadController.graph.faces.values()) {
    if (face.layer === 'planomrade') {
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) {
          face.properties[k] = v as PropertyScalar;
        }
      }
    }
  }
  if (!host.state.planDoc) return;
  const planLayer = host.state.planDoc.layers.planomrade;
  if (!planLayer || planLayer.features.length === 0) return;
  const props = planLayer.features[0].properties as Record<string, PropertyScalar>;
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined) {
      props[k] = v as PropertyScalar;
    }
  }
}
