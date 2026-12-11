export type Coord2D = readonly [number, number];
export type Coord3D = readonly [number, number, number];
export type Ring2D = readonly Coord2D[];
export type Ring3D = readonly Coord3D[];
export type Polygon2D = readonly Ring2D[];
export type Polygon3D = readonly Ring3D[];
export type MultiPolygon2D = readonly Polygon2D[];
export type MultiPolygon3D = readonly Polygon3D[];
export type LineString2D = readonly Coord2D[];
export type MultiLineString2D = readonly LineString2D[];

export type EnginePoint = {
  readonly type: 'Point';
  readonly coordinates: Coord2D | Coord3D;
};

export type EngineLineString = {
  readonly type: 'LineString';
  readonly coordinates: readonly (Coord2D | Coord3D)[];
};

export type EnginePolygon = {
  readonly type: 'Polygon';
  readonly coordinates: Polygon2D | Polygon3D;
};

export type EngineMultiPoint = {
  readonly type: 'MultiPoint';
  readonly coordinates: readonly (Coord2D | Coord3D)[];
};

export type EngineMultiLineString = {
  readonly type: 'MultiLineString';
  readonly coordinates: MultiLineString2D;
};

export type EngineMultiPolygon = {
  readonly type: 'MultiPolygon';
  readonly coordinates: MultiPolygon2D;
};

export type EngineMultiPolygonZ = {
  readonly type: 'MultiPolygonZ';
  readonly coordinates: MultiPolygon3D;
};

export type EngineGeometryCollection = {
  readonly type: 'GeometryCollection';
  readonly geometries: readonly EngineGeometry[];
};

export type EngineGeometry =
  | EnginePoint
  | EngineLineString
  | EnginePolygon
  | EngineMultiPoint
  | EngineMultiLineString
  | EngineMultiPolygon
  | EngineMultiPolygonZ
  | EngineGeometryCollection;

/** Strict 23-column `planomrade` table metadata matching `plankarta_core/schema.py`. */
export interface PlanMetadata {
  plan_uuid: string;
  kommunkod: string | null;
  kommunnamn: string | null;
  plannamn: string;
  diarienummer: string | null;
  aktbeteckning: string | null;
  lagrum: string;
  status: string | null;
  skede: string | null;
  datum_paborjad: string | null;
  datum_beslut: string | null;
  datum_laga_kraft: string | null;
  genomforandetid_ar: number | null;
  huvudmannaskap: string | null;
  crs_plan: string;
  crs_hojd: string;
  grundkarta_datum: string | null;
  upprattad_av: string | null;
  katalog_release: string;
  stadsdel: string | null;
  planchef: string | null;
  planhandlaggare: string | null;
  kartingenjor: string | null;
}

export type SectionMode = 'legal' | 'illustrative' | 'combined';

export interface SectionLineDef {
  id: string;
  label: string;
  a: [number, number];
  b: [number, number];
  flip?: boolean;
  mode?: SectionMode;
  verticalScale?: number;
  enabled?: boolean;
}

export type ExtraLineOrTextKind =
  | 'administrativ_grans'
  | 'sekundar_egenskapsgrans'
  | 'illustration_linje'
  | 'illustration_text';

export type LegendBoundaryKind =
  | 'plangrans'
  | 'anvandningsgrans'
  | 'egenskapsgrans'
  | 'sekundar_egenskapsgrans'
  | 'administrativ_grans'
  | 'snittlinje';

export interface LegendEntry {
  readonly kind: LegendBoundaryKind | ExtraLineOrTextKind | string;
  readonly label: string;
  readonly symbol?: string;
  readonly colorHex?: string;
  readonly enabled?: boolean;
}

export interface LegendConfig {
  readonly show_administrativ_grans?: boolean;
  readonly show_sekundar_egenskapsgrans?: boolean;
  readonly show_illustration_linje?: boolean;
  readonly show_illustration_text?: boolean;
  readonly show_snittlinje?: boolean;
  readonly grans_entries?: readonly LegendEntry[];
}

/** Non-GPKG SBK sheet display fields (never added to `planomrade` SQL columns; persisted in draftStore). */
export interface SheetDisplayOptions {
  forfarande?: string;
  upplysningar?: string;
  lead_text?: string;
  genomforandetid_text?: string;
  planen_bestar_av?: string;
  till_planen_hor?: string;
  pbl_text?: string;
  datum_handling?: string;
  stadsplanerare?: string;
  datum_godkannande?: string;
  datum_antagande?: string;
  grundkarta_upprattad_av?: string;
  has_illustrationsplan?: boolean;
  show_section_lines?: boolean;
  show_3d_inset?: boolean;
  section_lines?: SectionLineDef[];
  active_section_id?: string;
  show_administrativ_grans?: boolean;
  show_sekundar_egenskapsgrans?: boolean;
  show_illustration_linje?: boolean;
  show_illustration_text?: boolean;
  grans_entries?: LegendEntry[];
}

export interface PlanSheetConfig extends SheetDisplayOptions {
  pageFormat?: PageFormat;
  orientation?: PageOrientation;
  scale?: number;
  profileId?: string;
  autoScale?: boolean;
  columns?: 'auto' | 1 | 2 | 3;
  legend?: LegendConfig;
}

export type SbkConfig = PlanSheetConfig;

export type DetaljplanLayerName =
  | 'planomrade'
  | 'anvandningsomrade'
  | 'egenskapsomrade'
  | 'egenskapslinje'
  | 'egenskapspunkt'
  | 'administrativ_bestammelse'
  | 'planbestammelser'
  | 'illustration_yta'
  | 'illustration_linje'
  | 'illustration_punkt'
  | 'byggratt_3d';

export type PropertyScalar = string | number | boolean | null;
export type FeatureProperties = Record<string, PropertyScalar>;

export interface EngineFeature<P extends Record<string, PropertyScalar> = FeatureProperties> {
  fid: number | null;
  geometry: EngineGeometry | null;
  properties: P;
}

export interface PlanbestammelseRow extends Record<string, PropertyScalar> {
  bestammelse_uuid: string;
  katalog_uuid: string;
  bestammelsekod: string;
  beteckning: string;
  formulering: string;
  anvandningsform: string | null;
  bestammelsetyp: string;
  bfs_sektion: number;
  kategori: string;
  sorteringsordning: number;
  kalla_text: string;
}

export type PlanLayersMap = Record<DetaljplanLayerName, EngineFeature[]>;

export interface PlanProject {
  crs: string;
  metadata: PlanMetadata | null;
  layers: PlanLayersMap;
}

export type PageFormat = 'A0' | 'A1' | 'A2' | 'A3' | 'A4' | 'B1' | 'B2' | 'B3';
export type PageOrientation = 'landscape' | 'portrait';
