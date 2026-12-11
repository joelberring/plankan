/**
 * Browserless CAD state machine & grouped Undo/Redo history for Step 2 (Rita plan).
 *
 * Interaction model, grouped history, and keyboard bindings adapted from Floden
 * (`github.com/joelberring/floden @ 4c4778ebe97e4e0052ade31077d1f537d281d73a`, GPL-3.0):
 * `webb/src/karta/ritverktyg.ts`, `linjeverktyg.ts`, `historik.ts`, and `tangenter.ts`.
 *
 * ZERO DOM dependencies — can be instantiated and tested directly in Node/Vitest.
 */

import {
  PlanarGraph,
  type BoundaryRole,
  type Coord2D,
  type EgenskapsBoundaryFilter,
  type EngineFeature,
  type FaceLayerName,
  type FeatureProperties,
  type MagicFillCommitResult,
  type OffsetSideOrDirection,
  type OtrackPoint,
  type PlanBoundaryFromUsesResult,
  type PointLayerName,
  type PolarStepDeg,
  type SnapMode,
} from '../../engine';
import {
  applySelectedRotation,
  backspace,
  cancel,
  commitMagicFillAt,
  confirmDraft,
  submitNumericInput,
} from './draw/draft';
import { recordMutation, redo, undo } from './draw/history';
import { hitTestIllustrationText, hitTestSelectedGripAt } from './draw/hitTest';
import { clearHoverPreview, getDraftState } from './draw/hud';
import { handleKey } from './draw/keyboard';
import { handlePointerDown, handlePointerUp } from './draw/pointerDown';
import { handlePointerMove } from './draw/pointerMove';
import {
  addEdgeLineProvisionFromInspector,
  addIllustrationTextAt,
  applyProvisionToSelectedFace,
  createPlanBoundaryFromUseAreas,
  importCadFeatures,
  importCadLayer,
  movePointInHistory,
  pickProvisionAt,
  removeEdgeLineProvisionAt,
  removeFaceProvision,
  removeSecondaryUseFromFace,
  resolveTargetUseFaceIdForSelection,
  setEdgeAdminProps,
  updateIllustrationTextPoint,
} from './draw/provisions';
import {
  deleteCurrentSelection,
  deleteInBox,
  getSelectionSummary,
  selectAll,
  selectFeaturesForLegendItem,
  selectInBox,
  setSelectedItems,
  setSelection,
  toggleSelectionItem,
} from './draw/selection';
import {
  cancelSelectionOffset,
  commitDirectionalOffsetFromSelection,
  hasOffsettableSelection,
  startOffsetFromSelection,
} from './draw/selectionOffset';
import {
  acquireOtrackPoint,
  cancelM2p,
  clearOtrackPoints,
  setOrthoEnabled,
  setOtrackEnabled,
  setPolarEnabled,
  setSnapEnabled,
  startM2p,
  toggleSnapMode,
} from './draw/snapResolve';
import { createInitialDrawState, getTopSelection, replaceSelection } from './draw/state';
import {
  activateLegendPlacement,
  clearActiveLegend,
  hasEnclosedCellsForLayer,
  setActiveVerticalBounds,
  setArcMode,
  setCombineUseMode,
  setEgenskapsBoundaryFilter,
  setIllustrationTextConfig,
  setLegendAreaMode,
  setLegendLineMode,
  setParallelDistanceM,
  setSelectionOffsetDirection,
  setTool,
  setTransformMode,
} from './draw/toolConfig';
import type {
  ActiveLegendMeta,
  ArcSubMode,
  CadSelection,
  CadTool,
  CommitSelectionOffsetOptions,
  DrawContext,
  DrawDraftState,
  DrawMutableState,
  IllustrationTextConfig,
  KeyEventLike,
  LegendAreaMode,
  LegendLineMode,
  LegendMatchCriteria,
  OffsetDirectionMode,
  PickedProvisionResult,
  PointerModifiers,
  SelectGripTarget,
  SelectionSummary,
  StackedVerticalFaceInfo,
  TransformSubMode,
  VerticalBoundsRange,
} from './draw/types';
import {
  cycleSelectedVerticalLayer,
  getOverlappingVerticalUseFacesAtSelection,
  getStackedUseFacesAt,
} from './draw/vertical';

export {
  CAD_TOOL_HINTS_SV,
  CAD_TOOL_LABELS_SV,
  formatSymbolTypLabelSv,
  type ActiveLegendMeta,
  type ArcSubMode,
  type CadSelection,
  type CadTool,
  type CommitSelectionOffsetOptions,
  type DrawDraftState,
  type HistoryEntry,
  type HoveredDeleteTarget,
  type IllustrationTextConfig,
  type KeyEventLike,
  type LegendAreaMode,
  type LegendLineMode,
  type LegendMatchCriteria,
  type LiveCursorHudInfo,
  type OffsetDirectionMode,
  type PickedProvisionResult,
  type PointerModifiers,
  type SelectGripTarget,
  type SelectionSummary,
  type StackedVerticalFaceInfo,
  type TransformSubMode,
  type VerticalBoundsRange,
} from './draw/types';

export class DrawController {
  public readonly graph: PlanarGraph;
  private readonly state: DrawMutableState;
  private readonly ctx: DrawContext;
  private readonly listeners = new Set<() => void>();

  constructor(
    graph: PlanarGraph = new PlanarGraph(),
    grundkartaFeatures: readonly EngineFeature[] = [],
  ) {
    this.graph = graph;
    this.state = createInitialDrawState(grundkartaFeatures);
    this.ctx = {
      graph: this.graph,
      state: this.state,
      emit: () => this.emit(),
    };
  }

  public getGraphRevision(): number { return this.state.graphRevision; }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  public invalidateSnapIndex(): void {
    this.state.snapDirty = true;
    this.state.graphRevision += 1;
  }

  public setGrundkartaFeatures(features: readonly EngineFeature[]): void {
    this.state.grundkartaFeatures = features;
    this.state.snapDirty = true;
  }

  public setSelection(selection: CadSelection | null): void { setSelection(this.ctx, selection); }

  public setStatusMessage(kind: 'info' | 'err', text: string): void {
    this.state.statusMessage = { kind, text };
    this.emit();
  }

  public setOnProvisionPicked(cb: ((picked: PickedProvisionResult) => void) | null): void {
    this.state.onProvisionPickedCallback = cb;
  }

  public getLastPickedProvision(): PickedProvisionResult | null { return this.state.lastPickedProvision; }
  public getActiveVerticalBounds(): VerticalBoundsRange { return { ...this.state.activeVerticalBounds }; }

  public setActiveVerticalBounds(min: number | null, max: number | null): boolean {
    return setActiveVerticalBounds(this.ctx, min, max);
  }

  public selectFeaturesForLegendItem(spec: LegendMatchCriteria): {
    readonly matched: readonly CadSelection[];
    readonly bbox: readonly [number, number, number, number] | null;
  } {
    return selectFeaturesForLegendItem(this.ctx, spec);
  }

  public setSelectedItems(items: readonly CadSelection[]): void { setSelectedItems(this.ctx, items); }
  public toggleSelectionItem(item: CadSelection): void { toggleSelectionItem(this.ctx, item); }
  public getSelectedItems(): readonly CadSelection[] { return this.state.selectedItems; }
  public getSelectedIds(): readonly string[] { return this.state.selectedItems.map((s) => s.id); }
  public getSelectionSummary(): SelectionSummary { return getSelectionSummary(this.ctx); }
  public selectAll(): number { return selectAll(this.ctx); }
  public getTool(): CadTool { return this.state.tool; }
  public setTool(tool: CadTool, opts?: { readonly keepLegend?: boolean }): void { setTool(this.ctx, tool, opts); }
  public getActiveLegendMeta(): ActiveLegendMeta | null { return this.state.activeLegendMeta; }
  public getLegendAreaMode(): LegendAreaMode { return this.state.legendAreaMode; }
  public getLegendLineMode(): LegendLineMode { return this.state.legendLineMode; }
  public getCombineUseMode(): boolean { return this.state.combineUseMode; }
  public setCombineUseMode(enabled: boolean): void { setCombineUseMode(this.ctx, enabled); }
  public getEgenskapsBoundaryFilter(): EgenskapsBoundaryFilter { return this.state.egenskapsBoundaryFilter; }
  public setEgenskapsBoundaryFilter(filter: EgenskapsBoundaryFilter): void { setEgenskapsBoundaryFilter(this.ctx, filter); }
  public hasEnclosedCellsForLayer(layer: FaceLayerName): boolean { return hasEnclosedCellsForLayer(this.ctx, layer); }

  public activateLegendPlacement(
    meta: ActiveLegendMeta,
    props: FeatureProperties,
    preferredAreaMode?: LegendAreaMode,
  ): void {
    activateLegendPlacement(this.ctx, meta, props, preferredAreaMode);
  }

  public setLegendAreaMode(mode: LegendAreaMode): void { setLegendAreaMode(this.ctx, mode); }
  public setLegendLineMode(mode: LegendLineMode): void { setLegendLineMode(this.ctx, mode); }
  public clearActiveLegend(): void { clearActiveLegend(this.ctx); }
  public getPickCadTargetRole(): BoundaryRole { return this.state.pickCadTargetRole; }

  public setPickCadTargetRole(role: BoundaryRole): void {
    this.state.pickCadTargetRole = role;
    this.emit();
  }

  public getLastPickedCadLayer(): string | null { return this.state.lastPickedCadLayer; }
  public hasVisibleCadFeatures(): boolean { return this.state.grundkartaFeatures.length > 0; }

  public importCadFeatures(
    features: readonly EngineFeature[],
    layerLabel: string,
    targetRole: BoundaryRole = this.state.pickCadTargetRole,
  ): { readonly ok: boolean; readonly count: number; readonly truncated: boolean; readonly message: string } {
    return importCadFeatures(this.ctx, features, layerLabel, targetRole);
  }

  public importCadLayer(
    dxfLayer: string,
    targetRole: BoundaryRole = this.state.pickCadTargetRole,
  ): { readonly ok: boolean; readonly count: number; readonly truncated: boolean; readonly message: string } {
    return importCadLayer(this.ctx, dxfLayer, targetRole);
  }

  public createPlanBoundaryFromUseAreas(): PlanBoundaryFromUsesResult { return createPlanBoundaryFromUseAreas(this.ctx); }
  public isSnapEnabled(): boolean { return this.state.snapEnabled; }
  public setSnapEnabled(enabled: boolean): void { setSnapEnabled(this.ctx, enabled); }
  public getEnabledSnapModes(): ReadonlySet<SnapMode> { return this.state.enabledSnapModes; }
  public isSnapModeEnabled(mode: SnapMode): boolean { return this.state.enabledSnapModes.has(mode); }
  public toggleSnapMode(mode: SnapMode): void { toggleSnapMode(this.ctx, mode); }

  public setSnapModes(modes: Iterable<SnapMode>): void {
    this.state.enabledSnapModes = new Set(modes);
    this.emit();
  }

  public isOrthoEnabled(): boolean { return this.state.orthoEnabled; }
  public setOrthoEnabled(enabled: boolean): void { setOrthoEnabled(this.ctx, enabled); }
  public isAngleLock(): boolean { return this.state.orthoEnabled; }
  public setAngleLock(enabled: boolean): void { this.setOrthoEnabled(enabled); }
  public isPolarEnabled(): boolean { return this.state.polarEnabled; }
  public setPolarEnabled(enabled: boolean): void { setPolarEnabled(this.ctx, enabled); }
  public getPolarStepDeg(): PolarStepDeg { return this.state.polarStepDeg; }

  public setPolarStepDeg(step: PolarStepDeg): void {
    this.state.polarStepDeg = step;
    this.emit();
  }

  public isOtrackEnabled(): boolean { return this.state.otrackEnabled; }
  public setOtrackEnabled(enabled: boolean): void { setOtrackEnabled(this.ctx, enabled); }
  public getOtrackPoints(): readonly OtrackPoint[] { return this.state.otrackPoints; }
  public acquireOtrackPoint(pt: Coord2D, tangentAngleRad?: number): void { acquireOtrackPoint(this.ctx, pt, tangentAngleRad); }
  public clearOtrackPoints(): void { clearOtrackPoints(this.ctx); }
  public isM2pActive(): boolean { return this.state.m2pActive; }
  public startM2p(): void { startM2p(this.ctx); }
  public cancelM2p(): void { cancelM2p(this.ctx); }
  public getFilletRadiusM(): number { return this.state.filletRadiusM; }

  public setFilletRadiusM(radiusM: number): void {
    if (Number.isFinite(radiusM) && radiusM >= 0) {
      this.state.filletRadiusM = radiusM;
      this.emit();
    }
  }

  public getChamferDistanceM(): number { return this.state.chamferDistanceM; }

  public setChamferDistanceM(distM: number): void {
    if (Number.isFinite(distM) && distM > 0) {
      this.state.chamferDistanceM = distM;
      this.emit();
    }
  }

  public getArcMode(): ArcSubMode { return this.state.arcMode; }
  public setArcMode(mode: ArcSubMode): void { setArcMode(this.ctx, mode); }
  public getArcTargetRole(): BoundaryRole { return this.state.arcTargetRole; }

  public setArcTargetRole(role: BoundaryRole): void {
    this.state.arcTargetRole = role;
    this.emit();
  }

  public getTransformMode(): TransformSubMode { return this.state.transformMode; }
  public setTransformMode(mode: TransformSubMode): void { setTransformMode(this.ctx, mode); }
  public getTransformAngleDeg(): number { return this.state.transformAngleDeg; }

  public setTransformAngleDeg(angleDeg: number): void {
    if (Number.isFinite(angleDeg)) {
      this.state.transformAngleDeg = angleDeg;
      this.emit();
    }
  }

  public isTransformMirrorKeepCopy(): boolean { return this.state.transformMirrorKeepCopy; }

  public setTransformMirrorKeepCopy(keep: boolean): void {
    this.state.transformMirrorKeepCopy = keep;
    this.emit();
  }

  public isFollowEdge(): boolean { return this.state.followEdge; }

  public setFollowEdge(enabled: boolean): void {
    this.state.followEdge = enabled;
    this.emit();
  }

  public getAngleUnit(): 'deg' | 'gon' { return this.state.angleUnit; }

  public setAngleUnit(unit: 'deg' | 'gon'): void {
    this.state.angleUnit = unit;
    this.emit();
  }

  public getGridStepM(): number { return this.state.gridStepM; }

  public setGridStepM(stepM: number): void {
    if (Number.isFinite(stepM) && stepM > 0) {
      this.state.gridStepM = stepM;
      this.emit();
    }
  }

  public setMagicFillGapToleranceM(tolM: number): void {
    if (Number.isFinite(tolM) && tolM >= 0) {
      this.state.magicFillGapTolM = tolM;
      this.emit();
    }
  }

  public getMagicFillGapToleranceM(): number { return this.state.magicFillGapTolM; }
  public setParallelDistanceM(distM: number): void { setParallelDistanceM(this.ctx, distM); }
  public getParallelDistanceM(): number { return this.state.parallelDistanceM; }
  public hasOffsettableSelection(): boolean { return hasOffsettableSelection(this.ctx); }
  public isSelectionOffsetActive(): boolean { return this.state.selectionOffsetActive; }
  public getSelectionOffsetDirection(): OffsetDirectionMode { return this.state.selectionOffsetDirection; }
  public setSelectionOffsetDirection(dir: OffsetDirectionMode): void { setSelectionOffsetDirection(this.ctx, dir); }
  public getSelectionOffsetTargetRole(): BoundaryRole { return this.state.selectionOffsetTargetRole; }

  public setSelectionOffsetTargetRole(role: BoundaryRole): void {
    this.state.selectionOffsetTargetRole = role;
    this.emit();
  }

  public cancelSelectionOffset(): void { cancelSelectionOffset(this.ctx); }

  public startOffsetFromSelection(opts?: {
    readonly distanceM?: number;
    readonly direction?: OffsetDirectionMode;
    readonly role?: BoundaryRole;
  }): boolean {
    return startOffsetFromSelection(this.ctx, opts);
  }

  public commitDirectionalOffsetFromSelection(
    optsOrSide?: CommitSelectionOffsetOptions | OffsetSideOrDirection,
    distanceOverrideM?: number,
    roleOverride?: BoundaryRole,
  ): boolean {
    return commitDirectionalOffsetFromSelection(
      this.ctx,
      optsOrSide,
      distanceOverrideM,
      roleOverride,
    );
  }

  public setTargetFillLayer(layer: FaceLayerName): void {
    this.state.targetFillLayer = layer;
    this.emit();
  }

  public setRectTargetLayer(layer: FaceLayerName): void {
    this.state.rectTargetLayer = layer;
    this.emit();
  }

  public setTargetPointLayer(layer: PointLayerName): void {
    this.state.targetPointLayer = layer;
    this.emit();
  }

  public setFillProperties(props: FeatureProperties): void { this.state.defaultFillProps = { ...props }; }
  public setFillOverClipsSameLayer(clips: boolean): void { this.state.fillOverClipsSameLayer = clips; }
  public setLineProperties(props: FeatureProperties): void { this.state.defaultLineProps = { ...props }; }
  public setPointProperties(props: FeatureProperties): void { this.state.defaultPointProps = { ...props }; }
  public getDefaultAdminLineProps(): FeatureProperties { return { ...this.state.defaultAdminLineProps }; }

  public setDefaultAdminLineProps(props: FeatureProperties): void {
    this.state.defaultAdminLineProps = { ...props };
    this.emit();
  }

  public setEdgeAdminProps(edgeId: string, props: FeatureProperties): boolean { return setEdgeAdminProps(this.ctx, edgeId, props); }
  public getIllustrationTextConfig(): IllustrationTextConfig { return { ...this.state.illustrationTextConfig }; }
  public setIllustrationTextConfig(patch: Partial<IllustrationTextConfig>): void { setIllustrationTextConfig(this.ctx, patch); }

  public addIllustrationTextAt(
    pt: Coord2D,
    text = this.state.illustrationTextConfig.text,
    fontSizePt = this.state.illustrationTextConfig.fontSizePt,
    rotationDeg = this.state.illustrationTextConfig.rotationDeg,
  ): string {
    return addIllustrationTextAt(this.ctx, pt, text, fontSizePt, rotationDeg);
  }

  public updateIllustrationTextPoint(pointId: string, patch: Partial<IllustrationTextConfig>): boolean {
    return updateIllustrationTextPoint(this.ctx, pointId, patch);
  }

  public movePointInHistory(pointId: string, newX: number, newY: number, label = 'Flytta punkt'): boolean {
    return movePointInHistory(this.ctx, pointId, newX, newY, label);
  }

  public hitTestIllustrationText(rawPt: Coord2D, tolM: number): string | null { return hitTestIllustrationText(this.ctx, rawPt, tolM); }
  public removeEdgeLineProvisionAt(edgeId: string, index: number): boolean { return removeEdgeLineProvisionAt(this.ctx, edgeId, index); }

  public addEdgeLineProvisionFromInspector(edgeId: string, props: FeatureProperties, label?: string): boolean {
    return addEdgeLineProvisionFromInspector(this.ctx, edgeId, props, label);
  }

  public removeSecondaryUseFromFace(faceId: string): boolean { return removeSecondaryUseFromFace(this.ctx, faceId); }
  public removeFaceProvision(faceId: string): boolean { return removeFaceProvision(this.ctx, faceId); }
  public resolveTargetUseFaceIdForSelection(selectedFaceId: string): string | null { return resolveTargetUseFaceIdForSelection(this.ctx, selectedFaceId); }

  public applyProvisionToSelectedFace(
    faceId: string,
    targetLayer: 'anvandningsomrade' | 'egenskapsomrade',
    props: FeatureProperties,
    opts?: { readonly combineUse?: boolean; readonly label?: string },
  ): boolean {
    return applyProvisionToSelectedFace(this.ctx, faceId, targetLayer, props, opts);
  }

  public getSelection(): CadSelection | null { return getTopSelection(this.state); }

  public select(sel: CadSelection | null): void {
    replaceSelection(this.state, sel);
    this.emit();
  }

  public getDraftState(): DrawDraftState { return getDraftState(this.ctx); }
  public canUndo(): boolean { return this.state.undoStack.length > 0; }
  public canRedo(): boolean { return this.state.redoStack.length > 0; }
  public recordMutation(label: string, fn: () => boolean, group?: string): boolean { return recordMutation(this.ctx, label, fn, group); }
  public undo(): boolean { return undo(this.ctx); }
  public redo(): boolean { return redo(this.ctx); }
  public getStackedUseFacesAt(pt: Coord2D): StackedVerticalFaceInfo[] { return getStackedUseFacesAt(this.ctx, pt); }
  public getOverlappingVerticalUseFacesAtSelection(): readonly StackedVerticalFaceInfo[] { return getOverlappingVerticalUseFacesAtSelection(this.ctx); }

  public cycleSelectedVerticalLayer(): {
    readonly id: string;
    readonly beteckning: string;
    readonly minZ: number | null;
    readonly maxZ: number | null;
    readonly index: number;
    readonly total: number;
  } | null {
    return cycleSelectedVerticalLayer(this.ctx);
  }

  public pickProvisionAt(rawPt: Coord2D, pickTolM = 2.5): PickedProvisionResult | null { return pickProvisionAt(this.ctx, rawPt, pickTolM); }

  public applySelectedRotation(origin: Coord2D, angleDeg = this.state.transformAngleDeg, copy = false): boolean {
    return applySelectedRotation(this.ctx, origin, angleDeg, copy);
  }

  public hitTestSelectedGripAt(rawPt: Coord2D, meterPerPx = 0.25, modifiers?: PointerModifiers): SelectGripTarget | null {
    return hitTestSelectedGripAt(this.ctx, rawPt, meterPerPx, modifiers);
  }

  public pointerMove(rawPt: Coord2D, meterPerPx = 0.25, modifiers?: PointerModifiers): void { handlePointerMove(this.ctx, rawPt, meterPerPx, modifiers); }
  public pointerDown(rawPt: Coord2D, meterPerPx = 0.25, modifiers?: PointerModifiers): void { handlePointerDown(this.ctx, rawPt, meterPerPx, modifiers); }
  public pointerUp(rawPt: Coord2D, meterPerPx = 0.25, modifiers?: PointerModifiers): void { handlePointerUp(this.ctx, rawPt, meterPerPx, modifiers); }

  public commitMagicFillAt(
    pt: Coord2D,
    properties: FeatureProperties = this.state.defaultFillProps,
    gapTolOverrideM?: number,
  ): MagicFillCommitResult {
    return commitMagicFillAt(this.ctx, pt, properties, gapTolOverrideM);
  }

  public submitNumericInput(rawInput: string, meterPerPx = 0.25): { readonly ok: boolean; readonly message?: string } {
    return submitNumericInput(this.ctx, rawInput, meterPerPx);
  }

  public confirmDraft(): boolean { return confirmDraft(this.ctx); }
  public backspace(): boolean { return backspace(this.ctx); }
  public clearHoverPreview(): void { clearHoverPreview(this.ctx); }
  public cancel(): void { cancel(this.ctx); }

  public selectInBox(cornerA: Coord2D, cornerB: Coord2D, mode: 'window' | 'crossing', additive = false): number {
    return selectInBox(this.ctx, cornerA, cornerB, mode, additive);
  }

  public deleteInBox(cornerA: Coord2D, cornerB: Coord2D): number { return deleteInBox(this.ctx, cornerA, cornerB); }
  public deleteCurrentSelection(): boolean { return deleteCurrentSelection(this.ctx); }
  public deleteSelected(): boolean { return this.deleteCurrentSelection(); }
  public handleKey(ev: KeyEventLike): boolean { return handleKey(this.ctx, ev); }
}
