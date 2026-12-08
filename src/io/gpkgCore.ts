import initSqlJs, { type Database, type SqlJsStatic, type SqlValue } from 'sql.js';
import { parseEpsgCode, SWEREF99_ZONER } from '../engine/sweref';
import type { EngineFeature } from '../engine/types';
import {
  GRUNDKARTA_GROUP_TABLES,
  type GrundkartaGroupTable,
  type GrundkartaImportResult,
} from './dxf';
import {
  coerceGeometryType,
  decodeGpkgGeom,
  encodeGpkgGeom,
  geometryBounds,
  type WkbGeometry,
} from './wkb';

export const GPKG_APPLICATION_ID = 1196444487; // 0x47504B47 ('GPKG')
export const GPKG_USER_VERSION = 10300; // GeoPackage 1.3.0

export const DETALJPLAN_LAYER_ORDER = [
  'planomrade',
  'anvandningsomrade',
  'egenskapsomrade',
  'egenskapslinje',
  'egenskapspunkt',
  'administrativ_bestammelse',
  'planbestammelser',
  'illustration_yta',
  'illustration_linje',
  'illustration_punkt',
  'byggratt_3d',
] as const;

export const GRUNDKARTA_TABLE_PREFIX = 'gk_';

export interface GpkgColumnDef {
  name: string;
  sqlType: string;
  notNull: boolean;
  defaultValue: string | number | null;
  primaryKey: boolean;
}

export interface GpkgSrs {
  srsName: string;
  srsId: number;
  organization: string;
  organizationCoordsysId: number;
  definition: string;
  description: string | null;
}

export interface GpkgFeature {
  fid: number | null;
  geometry: WkbGeometry | null;
  properties: Record<string, string | number | null>;
}

export interface GpkgLayer {
  tableName: string;
  dataType: string;
  identifier: string | null;
  description: string;
  srsId: number | null;
  geometryColumn: string | null;
  geometryTypeName: string | null;
  hasZ: boolean;
  hasM: boolean;
  minX: number | null;
  minY: number | null;
  maxX: number | null;
  maxY: number | null;
  pkColumn: string;
  columns: GpkgColumnDef[];
  features: GpkgFeature[];
}

export interface GpkgDocument {
  applicationId: number;
  userVersion: number;
  srsList: GpkgSrs[];
  layers: Record<string, GpkgLayer>;
  layerOrder: string[];
}

const cachedLayerEngineFeatures = new WeakMap<GpkgLayer, readonly EngineFeature[]>();

export function getCachedEngineFeaturesForGpkgLayer(layer: GpkgLayer): readonly EngineFeature[] {
  const existing = cachedLayerEngineFeatures.get(layer);
  if (existing) return existing;
  const converted = layer.features as unknown as readonly EngineFeature[];
  cachedLayerEngineFeatures.set(layer, converted);
  return converted;
}

const cachedSqlJsByWasm = new WeakMap<Uint8Array, Promise<SqlJsStatic>>();

export function initSqlJsWithWasm(wasmBinary: Uint8Array): Promise<SqlJsStatic> {
  const existing = cachedSqlJsByWasm.get(wasmBinary);
  if (existing) return existing;
  const p = initSqlJs({
    wasmBinary: wasmBinary.buffer.slice(
      wasmBinary.byteOffset,
      wasmBinary.byteOffset + wasmBinary.byteLength,
    ) as ArrayBuffer,
  });
  cachedSqlJsByWasm.set(wasmBinary, p);
  return p;
}

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

function toScalar(v: SqlValue): string | number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number' || typeof v === 'string') return v;
  if (v instanceof Uint8Array) {
    return new TextDecoder().decode(v);
  }
  return String(v);
}

function roundHojdM(v: number): number {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
}

function parseRoundedHojd(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? roundHojdM(val) : null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim().replace(',', '.');
    if (trimmed === '') return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? roundHojdM(n) : null;
  }
  return null;
}

function queryRows(db: Database, sql: string, params?: SqlValue[]): Record<string, SqlValue>[] {
  const stmt = db.prepare(sql, params);
  const rows: Record<string, SqlValue>[] = [];
  try {
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
  } finally {
    stmt.free();
  }
  return rows;
}

function readSinglePragmaInt(db: Database, pragmaName: string, fallback: number): number {
  const res = db.exec(`PRAGMA ${pragmaName};`);
  if (res.length === 0 || res[0].values.length === 0) return fallback;
  const val = res[0].values[0][0];
  return typeof val === 'number' ? val : fallback;
}

function parseDefaultValue(raw: SqlValue): string | number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return raw;
  const str = String(raw);
  if (str.startsWith("'") && str.endsWith("'") && str.length >= 2) {
    return str.slice(1, -1).replace(/''/g, "'");
  }
  const num = Number(str);
  if (str !== '' && Number.isFinite(num)) return num;
  return str;
}

export async function loadGpkgWithWasm(
  bytes: Uint8Array,
  wasmBinary: Uint8Array,
): Promise<GpkgDocument> {
  const SQL = await initSqlJsWithWasm(wasmBinary);
  const db = new SQL.Database(bytes);
  try {
    const applicationId = readSinglePragmaInt(db, 'application_id', GPKG_APPLICATION_ID);
    const userVersion = readSinglePragmaInt(db, 'user_version', GPKG_USER_VERSION);

    const srsRows = queryRows(
      db,
      'SELECT srs_name, srs_id, organization, organization_coordsys_id, definition, description FROM gpkg_spatial_ref_sys ORDER BY srs_id ASC',
    );
    const srsList: GpkgSrs[] = srsRows.map((r) => ({
      srsName: String(r.srs_name ?? ''),
      srsId: Number(r.srs_id ?? 0),
      organization: String(r.organization ?? ''),
      organizationCoordsysId: Number(r.organization_coordsys_id ?? 0),
      definition: String(r.definition ?? ''),
      description:
        r.description === null || r.description === undefined ? null : String(r.description),
    }));

    const geomColMap = new Map<
      string,
      { columnName: string; geometryTypeName: string; srsId: number; hasZ: boolean; hasM: boolean }
    >();
    const geomTableExists = queryRows(
      db,
      "SELECT name FROM sqlite_master WHERE type='table' AND name='gpkg_geometry_columns'",
    );
    if (geomTableExists.length > 0) {
      const geomRows = queryRows(
        db,
        'SELECT table_name, column_name, geometry_type_name, srs_id, z, m FROM gpkg_geometry_columns',
      );
      for (const r of geomRows) {
        geomColMap.set(String(r.table_name), {
          columnName: String(r.column_name),
          geometryTypeName: String(r.geometry_type_name),
          srsId: Number(r.srs_id),
          hasZ: Number(r.z) !== 0,
          hasM: Number(r.m) !== 0,
        });
      }
    }

    const contentRows = queryRows(
      db,
      'SELECT table_name, data_type, identifier, description, min_x, min_y, max_x, max_y, srs_id FROM gpkg_contents',
    );

    const layers: Record<string, GpkgLayer> = {};
    const layerOrder: string[] = [];

    for (const cRow of contentRows) {
      const tableName = String(cRow.table_name);
      const dataType = String(cRow.data_type ?? 'features');
      const geomMeta = geomColMap.get(tableName);
      const geomColName = geomMeta?.columnName ?? null;

      const tableInfoRows = queryRows(db, `PRAGMA table_info(${quoteIdent(tableName)})`);
      let pkColumn = 'fid';
      const columns: GpkgColumnDef[] = [];

      for (const col of tableInfoRows) {
        const colName = String(col.name);
        const isPk = Number(col.pk) > 0;
        if (isPk) {
          pkColumn = colName;
          continue;
        }
        if (geomColName && colName === geomColName) {
          continue;
        }
        columns.push({
          name: colName,
          sqlType: String(col.type ?? 'TEXT') || 'TEXT',
          notNull: Number(col.notnull) !== 0,
          defaultValue: parseDefaultValue(col.dflt_value),
          primaryKey: false,
        });
      }

      const rowObjects = queryRows(
        db,
        `SELECT * FROM ${quoteIdent(tableName)} ORDER BY ${quoteIdent(pkColumn)} ASC`,
      );
      const features: GpkgFeature[] = [];
      for (const row of rowObjects) {
        const rawFid = row[pkColumn];
        const fid = typeof rawFid === 'number' ? rawFid : null;
        let geometry: WkbGeometry | null = null;
        if (geomColName) {
          const rawGeom = row[geomColName];
          if (rawGeom instanceof Uint8Array) {
            geometry = decodeGpkgGeom(rawGeom);
          }
        }
        const properties: Record<string, string | number | null> = {};
        for (const col of columns) {
          const scalar = toScalar(row[col.name]);
          if (tableName === 'gk_hojdkurvor' && col.name === 'hojd' && typeof scalar === 'number') {
            properties[col.name] = Number.isFinite(scalar) ? roundHojdM(scalar) : null;
          } else {
            properties[col.name] = scalar;
          }
        }
        features.push({ fid, geometry, properties });
      }

      layers[tableName] = {
        tableName,
        dataType,
        identifier: cRow.identifier === null ? null : String(cRow.identifier),
        description: cRow.description === null ? '' : String(cRow.description),
        srsId: cRow.srs_id === null ? (geomMeta?.srsId ?? null) : Number(cRow.srs_id),
        geometryColumn: geomColName,
        geometryTypeName: geomMeta?.geometryTypeName ?? null,
        hasZ: geomMeta?.hasZ ?? false,
        hasM: geomMeta?.hasM ?? false,
        minX: typeof cRow.min_x === 'number' ? cRow.min_x : null,
        minY: typeof cRow.min_y === 'number' ? cRow.min_y : null,
        maxX: typeof cRow.max_x === 'number' ? cRow.max_x : null,
        maxY: typeof cRow.max_y === 'number' ? cRow.max_y : null,
        pkColumn,
        columns,
        features,
      };
      layerOrder.push(tableName);
    }

    return {
      applicationId,
      userVersion,
      srsList,
      layers,
      layerOrder,
    };
  } finally {
    db.close();
  }
}

export const BASELINE_SRS: readonly GpkgSrs[] = [
  {
    srsName: 'Undefined cartesian SRS',
    srsId: -1,
    organization: 'NONE',
    organizationCoordsysId: -1,
    definition: 'undefined',
    description: 'undefined cartesian coordinate reference system',
  },
  {
    srsName: 'Undefined geographic SRS',
    srsId: 0,
    organization: 'NONE',
    organizationCoordsysId: 0,
    definition: 'undefined',
    description: 'undefined geographic coordinate reference system',
  },
  {
    srsName: 'WGS 84 geodetic',
    srsId: 4326,
    organization: 'EPSG',
    organizationCoordsysId: 4326,
    definition:
      'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,' +
      'AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,' +
      'AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,' +
      'AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]]',
    description: 'longitude/latitude coordinates in decimal degrees on the WGS 84 spheroid',
  },
];

export async function exportGpkgWithWasm(
  doc: GpkgDocument,
  wasmBinary: Uint8Array,
): Promise<Uint8Array> {
  const SQL = await initSqlJsWithWasm(wasmBinary);
  const db = new SQL.Database();
  try {
    const appId = doc.applicationId || GPKG_APPLICATION_ID;
    const userVer = doc.userVersion || GPKG_USER_VERSION;
    db.run(`PRAGMA application_id = ${Math.trunc(appId)};`);
    db.run(`PRAGMA user_version = ${Math.trunc(userVer)};`);
    db.run('PRAGMA synchronous = OFF;');
    db.run('PRAGMA journal_mode = MEMORY;');
    db.run('PRAGMA temp_store = MEMORY;');
    db.run('PRAGMA foreign_keys = ON;');

    db.run(`
      CREATE TABLE gpkg_spatial_ref_sys (
        srs_name TEXT NOT NULL,
        srs_id INTEGER NOT NULL PRIMARY KEY,
        organization TEXT NOT NULL,
        organization_coordsys_id INTEGER NOT NULL,
        definition TEXT NOT NULL,
        description TEXT
      );

      CREATE TABLE gpkg_contents (
        table_name TEXT NOT NULL PRIMARY KEY,
        data_type TEXT NOT NULL,
        identifier TEXT UNIQUE,
        description TEXT DEFAULT '',
        last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        min_x DOUBLE,
        min_y DOUBLE,
        max_x DOUBLE,
        max_y DOUBLE,
        srs_id INTEGER,
        CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id)
          REFERENCES gpkg_spatial_ref_sys(srs_id)
      );

      CREATE TABLE gpkg_geometry_columns (
        table_name TEXT NOT NULL,
        column_name TEXT NOT NULL,
        geometry_type_name TEXT NOT NULL,
        srs_id INTEGER NOT NULL,
        z TINYINT NOT NULL,
        m TINYINT NOT NULL,
        CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name),
        CONSTRAINT fk_gc_tn FOREIGN KEY (table_name)
          REFERENCES gpkg_contents(table_name),
        CONSTRAINT fk_gc_srs FOREIGN KEY (srs_id)
          REFERENCES gpkg_spatial_ref_sys(srs_id)
      );
    `);

    const srsById = new Map<number, GpkgSrs>();
    for (const s of BASELINE_SRS) {
      srsById.set(s.srsId, s);
    }
    for (const s of doc.srsList) {
      srsById.set(s.srsId, s);
    }

    db.run('BEGIN TRANSACTION;');
    try {
      const srsStmt = db.prepare(
        'INSERT INTO gpkg_spatial_ref_sys (srs_name, srs_id, organization, organization_coordsys_id, definition, description) VALUES (?, ?, ?, ?, ?, ?)',
      );
      try {
        for (const s of srsById.values()) {
          srsStmt.run([
            s.srsName,
            s.srsId,
            s.organization,
            s.organizationCoordsysId,
            s.definition,
            s.description,
          ]);
        }
      } finally {
        srsStmt.free();
      }

      for (const tableName of doc.layerOrder) {
        const layer = doc.layers[tableName];
        if (!layer) continue;

        const pkCol = layer.pkColumn || 'fid';
        const isSpatial = layer.geometryColumn !== null && layer.dataType === 'features';
        const geomCol = layer.geometryColumn ?? 'geom';

        const colDefs: string[] = [`${quoteIdent(pkCol)} INTEGER PRIMARY KEY AUTOINCREMENT`];
        if (isSpatial) {
          colDefs.push(`${quoteIdent(geomCol)} BLOB`);
        }
        for (const col of layer.columns) {
          colDefs.push(`${quoteIdent(col.name)} ${col.sqlType || 'TEXT'}`);
        }
        db.run(`CREATE TABLE ${quoteIdent(tableName)} (${colDefs.join(', ')});`);

        const effectiveSrsId = isSpatial ? (layer.srsId ?? 0) : null;
        db.run(
          'INSERT INTO gpkg_contents (table_name, data_type, identifier, description, srs_id) VALUES (?, ?, ?, ?, ?)',
          [
            tableName,
            layer.dataType || (isSpatial ? 'features' : 'attributes'),
            layer.identifier ?? tableName,
            layer.description ?? '',
            effectiveSrsId,
          ],
        );

        if (isSpatial && layer.geometryTypeName) {
          db.run(
            'INSERT INTO gpkg_geometry_columns (table_name, column_name, geometry_type_name, srs_id, z, m) VALUES (?, ?, ?, ?, ?, ?)',
            [
              tableName,
              geomCol,
              layer.geometryTypeName,
              effectiveSrsId ?? 0,
              layer.hasZ ? 1 : 0,
              layer.hasM ? 1 : 0,
            ],
          );
        }

        let minX: number | null = null;
        let minY: number | null = null;
        let maxX: number | null = null;
        let maxY: number | null = null;

        if (layer.features.length > 0) {
          const hasExplicitFids = layer.features.every((f) => typeof f.fid === 'number');
          const insertCols: string[] = [];
          if (hasExplicitFids) insertCols.push(quoteIdent(pkCol));
          if (isSpatial) insertCols.push(quoteIdent(geomCol));
          for (const col of layer.columns) {
            insertCols.push(quoteIdent(col.name));
          }
          const placeholders = insertCols.map(() => '?').join(', ');
          const insertSql = `INSERT INTO ${quoteIdent(tableName)} (${insertCols.join(', ')}) VALUES (${placeholders})`;
          const stmt = db.prepare(insertSql);
          try {
            const colCount = layer.columns.length;
            for (let fi = 0; fi < layer.features.length; fi += 1) {
              const feat = layer.features[fi];
              const vals: SqlValue[] = [];
              if (hasExplicitFids) {
                vals.push(feat.fid as number);
              }
              if (isSpatial) {
                if (feat.geometry) {
                  const coerced =
                    layer.geometryTypeName === 'GEOMETRY'
                      ? feat.geometry
                      : coerceGeometryType(feat.geometry, layer.geometryTypeName);
                  const bounds = geometryBounds(coerced);
                  if (bounds) {
                    minX = minX === null ? bounds.minX : Math.min(minX, bounds.minX);
                    minY = minY === null ? bounds.minY : Math.min(minY, bounds.minY);
                    maxX = maxX === null ? bounds.maxX : Math.max(maxX, bounds.maxX);
                    maxY = maxY === null ? bounds.maxY : Math.max(maxY, bounds.maxY);
                  }
                  vals.push(encodeGpkgGeom(coerced, effectiveSrsId ?? 0, layer.hasZ));
                } else {
                  vals.push(null);
                }
              }
              for (let ci = 0; ci < colCount; ci += 1) {
                const col = layer.columns[ci];
                const rawVal = feat.properties[col.name];
                const val = rawVal === undefined ? col.defaultValue : rawVal;
                if (
                  tableName === 'gk_hojdkurvor' &&
                  col.name === 'hojd' &&
                  col.sqlType.toUpperCase() === 'REAL'
                ) {
                  vals.push(parseRoundedHojd(val));
                } else {
                  vals.push(val);
                }
              }
              stmt.run(vals);
            }
          } finally {
            stmt.free();
          }
        }

        db.run(
          "UPDATE gpkg_contents SET min_x = ?, min_y = ?, max_x = ?, max_y = ?, last_change = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE table_name = ?",
          [minX, minY, maxX, maxY, tableName],
        );
      }

      db.run('COMMIT;');
    } catch (err) {
      try {
        db.run('ROLLBACK;');
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }

    return db.export();
  } finally {
    db.close();
  }
}

export function isPlanGpkg(doc: GpkgDocument): boolean {
  return 'planomrade' in doc.layers || 'anvandningsomrade' in doc.layers;
}

export function isGrundkartaGpkg(doc: GpkgDocument): boolean {
  return (
    !isPlanGpkg(doc) &&
    doc.layerOrder.some((name) => name.startsWith(GRUNDKARTA_TABLE_PREFIX))
  );
}

export function getDocumentCrsString(doc: GpkgDocument): string | null {
  const planLayer = doc.layers['planomrade'];
  const firstLayer = planLayer ?? doc.layers[doc.layerOrder[0]];
  const srsId = firstLayer?.srsId;
  if (srsId === null || srsId === undefined) return null;
  const srs = doc.srsList.find((s) => s.srsId === srsId);
  if (!srs) return `EPSG:${srsId}`;
  return `${srs.organization}:${srs.organizationCoordsysId}`;
}

export function getLayerSummary(
  doc: GpkgDocument,
): Array<{ tableName: string; count: number; geometryType: string | null }> {
  const ordered = [
    ...DETALJPLAN_LAYER_ORDER.filter((n) => n in doc.layers),
    ...doc.layerOrder.filter(
      (n) => !(DETALJPLAN_LAYER_ORDER as readonly string[]).includes(n),
    ),
  ];
  return ordered.map((tableName) => {
    const layer = doc.layers[tableName];
    return {
      tableName,
      count: layer.features.length,
      geometryType: layer.geometryTypeName,
    };
  });
}

function resolveGkCrsInfo(crs: string): { epsgCode: number; name: string; wkt: string } {
  const epsgCode = parseEpsgCode(crs);
  const zon = SWEREF99_ZONER[epsgCode];
  if (zon) {
    const cm = Number.isInteger(zon.lon0Grader) ? Math.trunc(zon.lon0Grader) : zon.lon0Grader;
    const sf = Number.isInteger(zon.k0) ? Math.trunc(zon.k0) : zon.k0;
    const fe = Math.trunc(zon.falskE);
    const wkt =
      `PROJCS["${zon.name}",GEOGCS["SWEREF99",DATUM["SWEREF99",` +
      'SPHEROID["GRS 1980",6378137,298.257222101,AUTHORITY["EPSG","7019"]],' +
      'AUTHORITY["EPSG","6619"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],' +
      'UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],' +
      'AUTHORITY["EPSG","4619"]],PROJECTION["Transverse_Mercator"],' +
      'PARAMETER["latitude_of_origin",0],' +
      `PARAMETER["central_meridian",${cm}],` +
      `PARAMETER["scale_factor",${sf}],` +
      `PARAMETER["false_easting",${fe}],` +
      'PARAMETER["false_northing",0],UNIT["metre",1,AUTHORITY["EPSG","9001"]],' +
      `AUTHORITY["EPSG","${epsgCode}"]]`;
    return { epsgCode, name: zon.name, wkt };
  }
  return {
    epsgCode,
    name: `EPSG:${epsgCode}`,
    wkt: BASELINE_SRS[2].definition,
  };
}

function inferTableGeometryType(features: readonly GpkgFeature[], fallback: string): string {
  if (features.length === 0) return fallback;
  let hasPoly = false;
  let hasLine = false;
  let hasPoint = false;
  for (const f of features) {
    if (!f.geometry) continue;
    if (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon') hasPoly = true;
    else if (f.geometry.type === 'LineString' || f.geometry.type === 'MultiLineString') hasLine = true;
    else if (f.geometry.type === 'Point' || f.geometry.type === 'MultiPoint') hasPoint = true;
    else return 'GEOMETRY';
  }
  const kinds = (hasPoly ? 1 : 0) + (hasLine ? 1 : 0) + (hasPoint ? 1 : 0);
  if (kinds > 1) return 'GEOMETRY';
  if (hasPoly) return 'MULTIPOLYGON';
  if (hasLine) return 'MULTILINESTRING';
  if (hasPoint) return 'POINT';
  return fallback;
}

const GK_DEFAULT_GEOM_TYPE: Readonly<Record<GrundkartaGroupTable, string>> = {
  gk_befintliga_byggnader: 'MULTIPOLYGON',
  gk_fastighetsgranser: 'MULTIPOLYGON',
  gk_hojdkurvor: 'MULTILINESTRING',
  gk_vagmittlinjer: 'MULTILINESTRING',
  gk_ovrigt: 'GEOMETRY',
};

const GK_PRIMARY_FIELD: Readonly<Record<GrundkartaGroupTable, string | null>> = {
  gk_befintliga_byggnader: 'byggnad_id',
  gk_fastighetsgranser: 'fastighet',
  gk_hojdkurvor: 'hojd',
  gk_vagmittlinjer: 'gatunamn',
  gk_ovrigt: null,
};

export function grundkartaImportToGpkgDoc(result: GrundkartaImportResult): GpkgDocument {
  const crsInfo = resolveGkCrsInfo(result.targetCrs);
  const srsList: GpkgSrs[] = [
    ...BASELINE_SRS,
    {
      srsName: crsInfo.name,
      srsId: crsInfo.epsgCode,
      organization: 'EPSG',
      organizationCoordsysId: crsInfo.epsgCode,
      definition: crsInfo.wkt,
      description: crsInfo.name,
    },
  ];
  const dedupSrs = Array.from(new Map(srsList.map((s) => [s.srsId, s])).values());

  const layers: Record<string, GpkgLayer> = {};
  const layerOrder: string[] = [];

  for (const tableName of GRUNDKARTA_GROUP_TABLES) {
    const rawFeatures = result.layers[tableName];
    if (rawFeatures.length === 0 && tableName === 'gk_ovrigt') continue;

    const primaryField = GK_PRIMARY_FIELD[tableName];
    const columns: GpkgColumnDef[] = [];
    if (primaryField) {
      columns.push({
        name: primaryField,
        sqlType: tableName === 'gk_hojdkurvor' && primaryField === 'hojd' ? 'REAL' : 'TEXT',
        notNull: false,
        defaultValue: null,
        primaryKey: false,
      });
    }
    for (const [colName, sqlType] of [
      ['dxf_layer', 'TEXT'],
      ['entity_type', 'TEXT'],
      ['text', 'TEXT'],
      ['text_height_m', 'REAL'],
      ['rotation_deg', 'REAL'],
      ['block_name', 'TEXT'],
      ['elevation', 'REAL'],
      ['arc_json', 'TEXT'],
    ] as const) {
      columns.push({
        name: colName,
        sqlType,
        notNull: false,
        defaultValue: null,
        primaryKey: false,
      });
    }

    const tempFeatures: GpkgFeature[] = rawFeatures.map((feat, idx) => {
      const wkb = feat.geometry as unknown as WkbGeometry | null;
      const props: Record<string, string | number | null> = {};
      for (const col of columns) {
        const val = feat.properties[col.name];
        if (col.name === 'hojd' && col.sqlType === 'REAL') {
          props[col.name] = parseRoundedHojd(val);
        } else if (val === undefined || val === null) props[col.name] = null;
        else if (typeof val === 'boolean') props[col.name] = val ? 1 : 0;
        else props[col.name] = val;
      }
      return {
        fid: idx + 1,
        geometry: wkb,
        properties: props,
      };
    });

    const geomType = inferTableGeometryType(tempFeatures, GK_DEFAULT_GEOM_TYPE[tableName]);
    let minX: number | null = null;
    let minY: number | null = null;
    let maxX: number | null = null;
    let maxY: number | null = null;
    const coercedFeatures: GpkgFeature[] = tempFeatures.map((f) => {
      let geom = f.geometry;
      if (geom && geomType !== 'GEOMETRY') {
        geom = coerceGeometryType(geom, geomType);
      }
      if (geom) {
        const b = geometryBounds(geom);
        if (b) {
          minX = minX === null ? b.minX : Math.min(minX, b.minX);
          minY = minY === null ? b.minY : Math.min(minY, b.minY);
          maxX = maxX === null ? b.maxX : Math.max(maxX, b.maxX);
          maxY = maxY === null ? b.maxY : Math.max(maxY, b.maxY);
        }
      }
      return { ...f, geometry: geom };
    });

    const gpkgLayer: GpkgLayer = {
      tableName,
      dataType: 'features',
      identifier: tableName,
      description: `DXF Grundkarta (${result.sourceCrs} -> ${result.targetCrs})`,
      srsId: crsInfo.epsgCode,
      geometryColumn: 'geom',
      geometryTypeName: geomType,
      hasZ: false,
      hasM: false,
      minX,
      minY,
      maxX,
      maxY,
      pkColumn: 'fid',
      columns,
      features: coercedFeatures,
    };
    layers[tableName] = gpkgLayer;
    layerOrder.push(tableName);
  }

  return {
    applicationId: GPKG_APPLICATION_ID,
    userVersion: GPKG_USER_VERSION,
    srsList: dedupSrs,
    layers,
    layerOrder,
  };
}
