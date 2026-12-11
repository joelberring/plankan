import type {
  Coord2D,
  EngineFeature,
  EngineGeometry,
  FeatureProperties,
  PlanMetadata,
  PlanProject,
} from '../types';
import {
  cloneProps,
  cloneRing,
  createUuid,
  dist2D,
  ensureCCWRing,
  ensureCWRing,
  hasLineProvisionProps,
  lineProvisionMatchKey,
} from './geom2d';
import { buildPlanarGraphFromProject, exportPlanarGraphToProject } from './planarGraphBuild';
import {
  addEdgeOp,
  deleteEdgeOp,
  insertVertexOnEdgeOp,
  moveEdgeVertexOp,
  moveNodeOp,
  removeVertexFromEdgeOp,
  splitEdgeAtOp,
  stitchLoop,
} from './planarGraphMutation';
import {
  type BoundaryRole,
  type FaceLayerName,
  GEOM_TOL_M,
  type GraphAdminFeature,
  type GraphEdge,
  type GraphFace,
  type GraphNode,
  type GraphPointFeature,
  type PlanarGraphHost,
  type PlanarGraphSnapshot,
  type PointLayerName,
} from './types';

export class PlanarGraph {
  public readonly nodes = new Map<string, GraphNode>();
  public readonly edges = new Map<string, GraphEdge>();
  public readonly faces = new Map<string, GraphFace>();
  public readonly points = new Map<string, GraphPointFeature>();
  public readonly adminFeatures = new Map<string, GraphAdminFeature>();
  public extraLayers: {
    illustration_linje: EngineFeature[];
    illustration_punkt: EngineFeature[];
    byggratt_3d: EngineFeature[];
  } = {
    illustration_linje: [],
    illustration_punkt: [],
    byggratt_3d: [],
  };
  private nextSeq = 1;

  private genId(prefix: string): string {
    const id = `${prefix}_${this.nextSeq}`;
    this.nextSeq += 1;
    return id;
  }

  private getHost(): PlanarGraphHost {
    return {
      nodes: this.nodes,
      edges: this.edges,
      faces: this.faces,
      points: this.points,
      adminFeatures: this.adminFeatures,
      extraLayers: this.extraLayers,
      genId: (prefix) => this.genId(prefix),
      getEdgePolyline: (edgeId) => this.getEdgePolyline(edgeId),
      findNodeNear: (x, y, tolM) => this.findNodeNear(x, y, tolM),
      findOrCreateNode: (x, y, tolM) => this.findOrCreateNode(x, y, tolM),
      edgesConnectedToNode: (nodeId) => this.edgesConnectedToNode(nodeId),
      syncFaceRingsFromEdges: (face) => this.syncFaceRingsFromEdges(face),
      isEdgeUsedByAnyFace: (edgeId) => this.isEdgeUsedByAnyFace(edgeId),
      getEdgeLineProvisions: (edgeId) => this.getEdgeLineProvisions(edgeId),
      addEdgeLineProvision: (edgeId, props) => this.addEdgeLineProvision(edgeId, props),
      addEdge: (rawVertices, roles, properties, opts) =>
        this.addEdge(rawVertices, roles, properties, opts),
      addFace: (
        layer,
        outer,
        holes,
        properties,
        role,
        existingOuterEdgeIds,
        existingHoleEdgeIds,
      ) =>
        this.addFace(
          layer,
          outer,
          holes,
          properties,
          role,
          existingOuterEdgeIds,
          existingHoleEdgeIds,
        ),
      addPointFeature: (layer, x, y, properties) =>
        this.addPointFeature(layer, x, y, properties),
      addAdminFeature: (properties, geometry) => this.addAdminFeature(properties, geometry),
    };
  }

  public snapshot(): PlanarGraphSnapshot {
    return {
      nodes: Array.from(this.nodes.entries()).map(([k, n]) => [k, { ...n }]),
      edges: Array.from(this.edges.entries()).map(([k, e]) => [
        k,
        {
          id: e.id,
          from: e.from,
          to: e.to,
          vertices: cloneRing(e.vertices),
          roles: [...e.roles],
          properties: cloneProps(e.properties),
          ...(e.lineProvisions ? { lineProvisions: e.lineProvisions.map(cloneProps) } : {}),
        },
      ]),
      faces: Array.from(this.faces.entries()).map(([k, f]) => [
        k,
        {
          id: f.id,
          layer: f.layer,
          outer: cloneRing(f.outer),
          holes: f.holes.map(cloneRing),
          outerEdgeIds: [...f.outerEdgeIds],
          holeEdgeIds: f.holeEdgeIds.map((h) => [...h]),
          edgeIds: [...f.edgeIds],
          properties: cloneProps(f.properties),
        },
      ]),
      points: Array.from(this.points.entries()).map(([k, pt]) => [
        k,
        { ...pt, properties: cloneProps(pt.properties) },
      ]),
      adminFeatures: Array.from(this.adminFeatures.entries()).map(([k, af]) => [
        k,
        { ...af, properties: cloneProps(af.properties) },
      ]),
      extraLayers: {
        illustration_linje: this.extraLayers.illustration_linje.map((f) => ({
          ...f,
          properties: cloneProps(f.properties),
        })),
        illustration_punkt: this.extraLayers.illustration_punkt.map((f) => ({
          ...f,
          properties: cloneProps(f.properties),
        })),
        byggratt_3d: this.extraLayers.byggratt_3d.map((f) => ({
          ...f,
          properties: cloneProps(f.properties),
        })),
      },
      nextSeq: this.nextSeq,
    };
  }

  public restoreSnapshot(snap: PlanarGraphSnapshot): void {
    this.nodes.clear();
    for (const [k, n] of snap.nodes) this.nodes.set(k, { ...n });

    this.edges.clear();
    for (const [k, e] of snap.edges) {
      this.edges.set(k, {
        id: e.id,
        from: e.from,
        to: e.to,
        vertices: cloneRing(e.vertices),
        roles: [...e.roles],
        properties: cloneProps(e.properties),
        ...(e.lineProvisions ? { lineProvisions: e.lineProvisions.map(cloneProps) } : {}),
      });
    }

    this.faces.clear();
    for (const [k, f] of snap.faces) {
      this.faces.set(k, {
        id: f.id,
        layer: f.layer,
        outer: cloneRing(f.outer),
        holes: f.holes.map(cloneRing),
        outerEdgeIds: [...f.outerEdgeIds],
        holeEdgeIds: f.holeEdgeIds.map((h) => [...h]),
        edgeIds: [...f.edgeIds],
        properties: cloneProps(f.properties),
      });
    }

    this.points.clear();
    for (const [k, pt] of snap.points) {
      this.points.set(k, { ...pt, properties: cloneProps(pt.properties) });
    }

    this.adminFeatures.clear();
    for (const [k, af] of snap.adminFeatures) {
      this.adminFeatures.set(k, { ...af, properties: cloneProps(af.properties) });
    }

    this.extraLayers = {
      illustration_linje: snap.extraLayers.illustration_linje.map((f) => ({
        ...f,
        properties: cloneProps(f.properties),
      })),
      illustration_punkt: snap.extraLayers.illustration_punkt.map((f) => ({
        ...f,
        properties: cloneProps(f.properties),
      })),
      byggratt_3d: snap.extraLayers.byggratt_3d.map((f) => ({
        ...f,
        properties: cloneProps(f.properties),
      })),
    };
    this.nextSeq = snap.nextSeq;
  }

  public clone(): PlanarGraph {
    const copy = new PlanarGraph();
    copy.restoreSnapshot(this.snapshot());
    return copy;
  }

  public getEdgePolyline(edgeId: string): Coord2D[] {
    const edge = this.edges.get(edgeId);
    if (!edge) return [];
    const nFrom = this.nodes.get(edge.from);
    const nTo = this.nodes.get(edge.to);
    const verts = cloneRing(edge.vertices);
    if (verts.length === 0) {
      return nFrom && nTo ? [[nFrom.x, nFrom.y], [nTo.x, nTo.y]] : [];
    }
    if (nFrom) verts[0] = [nFrom.x, nFrom.y];
    if (nTo) verts[verts.length - 1] = [nTo.x, nTo.y];
    return verts;
  }

  public findNodeNear(x: number, y: number, tolM = GEOM_TOL_M): GraphNode | null {
    let best: GraphNode | null = null;
    let bestD = tolM;
    for (const node of this.nodes.values()) {
      const d = dist2D(node.x, node.y, x, y);
      if (d <= bestD) {
        bestD = d;
        best = node;
      }
    }
    return best;
  }

  public findOrCreateNode(x: number, y: number, tolM = 1e-6): GraphNode {
    const existing = this.findNodeNear(x, y, tolM);
    if (existing) return existing;
    const node: GraphNode = { id: this.genId('n'), x, y };
    this.nodes.set(node.id, node);
    return node;
  }

  public edgesConnectedToNode(nodeId: string): GraphEdge[] {
    const out: GraphEdge[] = [];
    for (const edge of this.edges.values()) {
      if (edge.from === nodeId || edge.to === nodeId) {
        out.push(edge);
      }
    }
    return out;
  }

  public syncFaceRingsFromEdges(face: GraphFace): void {
    const host = this.getHost();
    const outerStitched = stitchLoop(host, face.outerEdgeIds);
    if (outerStitched && outerStitched.length >= 4) {
      face.outer = outerStitched;
    }
    const rebuiltHoles: Coord2D[][] = [];
    for (let i = 0; i < face.holeEdgeIds.length; i++) {
      const hs = stitchLoop(host, face.holeEdgeIds[i]);
      if (hs && hs.length >= 4) rebuiltHoles.push(hs);
      else if (face.holes[i]) rebuiltHoles.push(face.holes[i]);
    }
    face.holes = rebuiltHoles;
  }

  /**
   * Splits an existing edge at exact point (x, y) (or snaps to existing endpoint/vertex).
   * Updates all GraphFace.edgeIds so neighbor polygons share the new node cleanly.
   */
  public splitEdgeAt(
    edgeId: string,
    x: number,
    y: number,
    tolM = GEOM_TOL_M,
  ): { readonly nodeId: string; readonly edgeIds: readonly string[] } | null {
    return splitEdgeAtOp(this.getHost(), edgeId, x, y, tolM);
  }

  /**
   * Adds a polyline edge into the planar graph, splitting any existing edges touched by
   * its endpoints or crossed by its segments so neighbor areas share exact vertices (zero T-junctions).
   */
  public addEdge(
    rawVertices: readonly Coord2D[],
    roles: readonly BoundaryRole[],
    properties: FeatureProperties = {},
    opts?: { readonly snapTolM?: number; readonly autoNodeIntersections?: boolean },
  ): string[] {
    return addEdgeOp(this.getHost(), rawVertices, roles, properties, opts);
  }

  public moveNode(nodeId: string, newX: number, newY: number): boolean {
    return moveNodeOp(this.getHost(), nodeId, newX, newY);
  }

  public moveEdgeVertex(
    edgeId: string,
    vertexIndex: number,
    newX: number,
    newY: number,
  ): boolean {
    return moveEdgeVertexOp(this.getHost(), edgeId, vertexIndex, newX, newY);
  }

  public insertVertexOnEdge(edgeId: string, pt: Coord2D): number | null {
    return insertVertexOnEdgeOp(this.getHost(), edgeId, pt);
  }

  public removeVertexFromEdge(edgeId: string, vertexIndex: number): boolean {
    return removeVertexFromEdgeOp(this.getHost(), edgeId, vertexIndex);
  }

  public deleteEdge(edgeId: string): boolean {
    return deleteEdgeOp(this.getHost(), edgeId);
  }

  public addFace(
    layer: FaceLayerName,
    outer: readonly Coord2D[],
    holes: readonly (readonly Coord2D[])[],
    properties: FeatureProperties,
    role: BoundaryRole,
    existingOuterEdgeIds?: readonly string[],
    existingHoleEdgeIds?: readonly (readonly string[])[],
  ): string {
    const cleanOuter = ensureCCWRing(outer);
    const cleanHoles = holes.map(ensureCWRing).filter((h) => h.length >= 4);

    const outerEdgeIds =
      existingOuterEdgeIds && existingOuterEdgeIds.length > 0
        ? [...existingOuterEdgeIds]
        : this.addEdge(cleanOuter, [role], {}, { snapTolM: GEOM_TOL_M, autoNodeIntersections: true });

    const holeEdgeIds =
      existingHoleEdgeIds && existingHoleEdgeIds.length === cleanHoles.length
        ? existingHoleEdgeIds.map((ids) => [...ids])
        : cleanHoles.map((h) =>
            this.addEdge(h, [role], {}, { snapTolM: GEOM_TOL_M, autoNodeIntersections: true }),
          );

    const face: GraphFace = {
      id: this.genId('f'),
      layer,
      outer: cleanOuter,
      holes: cleanHoles,
      outerEdgeIds,
      holeEdgeIds,
      edgeIds: Array.from(new Set([...outerEdgeIds, ...holeEdgeIds.flat()])),
      properties: cloneProps(properties),
    };
    this.faces.set(face.id, face);
    return face.id;
  }

  public updateFaceProperties(faceId: string, patch: Partial<FeatureProperties>): boolean {
    const face = this.faces.get(faceId);
    if (!face) return false;
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) face.properties[k] = v;
    }
    return true;
  }

  public deleteFace(faceId: string): boolean {
    return this.faces.delete(faceId);
  }

  public addPointFeature(
    layer: PointLayerName,
    x: number,
    y: number,
    properties: FeatureProperties = {},
  ): string {
    const pt: GraphPointFeature = {
      id: this.genId('pt'),
      layer,
      x,
      y,
      properties: cloneProps(properties),
    };
    this.points.set(pt.id, pt);
    return pt.id;
  }

  public movePointFeature(pointId: string, x: number, y: number): boolean {
    const pt = this.points.get(pointId);
    if (!pt) return false;
    pt.x = x;
    pt.y = y;
    return true;
  }

  public deletePointFeature(pointId: string): boolean {
    return this.points.delete(pointId);
  }

  public addAdminFeature(
    properties: FeatureProperties,
    geometry: EngineGeometry | null = null,
  ): string {
    const nextProps = cloneProps(properties);
    if (!nextProps['objekt_uuid']) {
      nextProps['objekt_uuid'] = createUuid();
    }
    if (geometry === null && nextProps['galler_hela_planomradet'] === undefined) {
      nextProps['galler_hela_planomradet'] = 1;
    }
    const af: GraphAdminFeature = {
      id: this.genId('adm'),
      geometry,
      properties: nextProps,
    };
    this.adminFeatures.set(af.id, af);
    return af.id;
  }

  public updateAdminFeature(adminId: string, patch: Partial<FeatureProperties>): boolean {
    const af = this.adminFeatures.get(adminId);
    if (!af) return false;
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) af.properties[k] = v;
    }
    return true;
  }

  public deleteAdminFeature(adminId: string): boolean {
    return this.adminFeatures.delete(adminId);
  }

  public isEdgeUsedByAnyFace(edgeId: string): boolean {
    for (const f of this.faces.values()) {
      if (f.edgeIds.includes(edgeId)) return true;
    }
    return false;
  }

  public getEdgeLineProvisions(edgeId: string): FeatureProperties[] {
    const edge = this.edges.get(edgeId);
    if (!edge || !edge.roles.includes('egenskapslinje')) return [];
    if (edge.lineProvisions && edge.lineProvisions.length > 0) {
      return edge.lineProvisions.map(cloneProps);
    }
    return [cloneProps(edge.properties)];
  }

  public addEdgeLineProvision(edgeId: string, props: FeatureProperties): boolean {
    const edge = this.edges.get(edgeId);
    if (!edge) return false;
    const current: FeatureProperties[] =
      edge.lineProvisions && edge.lineProvisions.length > 0
        ? edge.lineProvisions.map(cloneProps)
        : edge.roles.includes('egenskapslinje') && hasLineProvisionProps(edge.properties)
          ? [cloneProps(edge.properties)]
          : [];
    if (!edge.roles.includes('egenskapslinje')) {
      edge.roles.push('egenskapslinje');
    }
    const key = lineProvisionMatchKey(props);
    const existingIdx = current.findIndex((p) => lineProvisionMatchKey(p) === key);
    if (existingIdx >= 0) {
      current[existingIdx] = cloneProps(props);
    } else {
      current.push(cloneProps(props));
    }
    edge.lineProvisions = current;
    edge.properties = cloneProps(current[0] ?? {});
    return true;
  }

  public toggleEdgeLineProvision(
    edgeId: string,
    props: FeatureProperties,
  ): { readonly action: 'added' | 'removed'; readonly edgeDeleted: boolean; readonly remainingCount: number } {
    const edge = this.edges.get(edgeId);
    if (!edge) {
      return { action: 'removed', edgeDeleted: false, remainingCount: 0 };
    }
    const current: FeatureProperties[] =
      edge.lineProvisions && edge.lineProvisions.length > 0
        ? edge.lineProvisions.map(cloneProps)
        : edge.roles.includes('egenskapslinje') && hasLineProvisionProps(edge.properties)
          ? [cloneProps(edge.properties)]
          : [];
    const key = lineProvisionMatchKey(props);
    const existingIdx = current.findIndex((p) => lineProvisionMatchKey(p) === key);
    if (existingIdx >= 0 && edge.roles.includes('egenskapslinje')) {
      current.splice(existingIdx, 1);
      if (current.length === 0) {
        edge.roles = edge.roles.filter((r) => r !== 'egenskapslinje');
        edge.lineProvisions = undefined;
        edge.properties = {};
        if (edge.roles.length === 0 && !this.isEdgeUsedByAnyFace(edge.id)) {
          this.deleteEdge(edge.id);
          return { action: 'removed', edgeDeleted: true, remainingCount: 0 };
        }
        return { action: 'removed', edgeDeleted: false, remainingCount: 0 };
      }
      edge.lineProvisions = current;
      edge.properties = cloneProps(current[0]);
      return { action: 'removed', edgeDeleted: false, remainingCount: current.length };
    }
    this.addEdgeLineProvision(edgeId, props);
    const nextCount = this.getEdgeLineProvisions(edgeId).length;
    return { action: 'added', edgeDeleted: false, remainingCount: nextCount };
  }

  public addIllustrationLine(
    coords: readonly Coord2D[],
    properties: FeatureProperties = {},
  ): string {
    const clean: Coord2D[] = [];
    for (const c of coords) {
      const prev = clean[clean.length - 1];
      if (!prev || dist2D(prev[0], prev[1], c[0], c[1]) > 1e-9) {
        clean.push([c[0], c[1]]);
      }
    }
    if (clean.length < 2) return '';
    const uuid = String(properties['objekt_uuid'] ?? '').trim() || createUuid();
    const feat: EngineFeature = {
      fid: this.extraLayers.illustration_linje.length + 1,
      geometry: {
        type: 'MultiLineString',
        coordinates: [clean],
      },
      properties: {
        typ: 'illustration_linje',
        ...cloneProps(properties),
        objekt_uuid: uuid,
      },
    };
    this.extraLayers.illustration_linje.push(feat);
    return uuid;
  }

  public getIllustrationLines(): ReadonlyArray<{
    readonly id: string;
    readonly coords: readonly Coord2D[];
    readonly properties: FeatureProperties;
  }> {
    const out: Array<{
      readonly id: string;
      readonly coords: readonly Coord2D[];
      readonly properties: FeatureProperties;
    }> = [];
    for (let i = 0; i < this.extraLayers.illustration_linje.length; i++) {
      const feat = this.extraLayers.illustration_linje[i];
      if (!feat.geometry) continue;
      const id = String(feat.properties['objekt_uuid'] ?? '').trim() || `ill_line_${i}`;
      let coords: Coord2D[] = [];
      if (feat.geometry.type === 'LineString') {
        coords = feat.geometry.coordinates.map(([x, y]): Coord2D => [x, y]);
      } else if (feat.geometry.type === 'MultiLineString' && feat.geometry.coordinates.length > 0) {
        coords = feat.geometry.coordinates[0].map(([x, y]): Coord2D => [x, y]);
      }
      if (coords.length >= 2) {
        out.push({ id, coords, properties: feat.properties });
      }
    }
    return out;
  }

  public deleteIllustrationLine(id: string): boolean {
    const idx = this.extraLayers.illustration_linje.findIndex((f, i) => {
      const fidId = String(f.properties['objekt_uuid'] ?? '').trim() || `ill_line_${i}`;
      return fidId === id;
    });
    if (idx < 0) return false;
    this.extraLayers.illustration_linje.splice(idx, 1);
    return true;
  }

  public translateIllustrationLine(id: string, dx: number, dy: number): boolean {
    const idx = this.extraLayers.illustration_linje.findIndex((f, i) => {
      const fidId = String(f.properties['objekt_uuid'] ?? '').trim() || `ill_line_${i}`;
      return fidId === id;
    });
    if (idx < 0) return false;
    const feat = this.extraLayers.illustration_linje[idx];
    if (!feat.geometry) return false;
    let nextGeom: EngineGeometry = feat.geometry;
    if (feat.geometry.type === 'LineString') {
      nextGeom = {
        type: 'LineString',
        coordinates: feat.geometry.coordinates.map(([x, y]): Coord2D => [x + dx, y + dy]),
      };
    } else if (feat.geometry.type === 'MultiLineString') {
      nextGeom = {
        type: 'MultiLineString',
        coordinates: feat.geometry.coordinates.map((line) =>
          line.map(([x, y]): Coord2D => [x + dx, y + dy]),
        ),
      };
    }
    this.extraLayers.illustration_linje[idx] = { ...feat, geometry: nextGeom };
    return true;
  }

  public static buildFromPlanProject(
    project: PlanProject,
    nodeTolM = GEOM_TOL_M,
  ): PlanarGraph {
    const graph = new PlanarGraph();
    return buildPlanarGraphFromProject(graph.getHost(), project, nodeTolM)
      ? graph
      : graph;
  }

  public exportToPlanProject(
    metadata: PlanMetadata | null,
    crs = 'EPSG:3011',
  ): PlanProject {
    return exportPlanarGraphToProject(this.getHost(), metadata, crs);
  }
}
