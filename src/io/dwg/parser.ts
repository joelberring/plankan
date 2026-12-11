import {
  Dwg_File_Type,
  type DwgBlockRecordTableEntry,
  type DwgDatabase,
  type LibreDwgEx,
} from '@mlightcad/libredwg-web';
import { transformCoord } from '../../engine/sweref';
import type { Coord2D, EngineFeature, FeatureProperties } from '../../engine/types';
import {
  classifyDxfLayerToGrundkarta,
  DEFAULT_ARC_MAX_SAGITTA_M,
  GRUNDKARTA_GROUP_TABLES,
  type DxfParseOptions,
  type GrundkartaGroupTable,
  type GrundkartaImportResult,
  type GrundkartaLayerImportSummary,
} from '../dxf';
import { decodeDwgEntity } from './entities';
import { DwgParseError, isDwgBytes, roundElevationM, transformGeometry } from './types';
import { initLibreDwgWithWasm } from './wasm';

// ---------------------------------------------------------------------------
// Public Entry Point: Binary DWG -> GrundkartaImportResult
// ---------------------------------------------------------------------------

export function convertDwgDatabaseToGrundkarta(
  db: DwgDatabase,
  options: DxfParseOptions = {},
  unknownEntityCount = 0,
): GrundkartaImportResult {
  const sagitta = options.arcMaxSagittaM ?? DEFAULT_ARC_MAX_SAGITTA_M;
  const sourceCrs = (options.sourceCrs ?? 'EPSG:3011').toUpperCase();
  const targetCrs = (options.targetCrs ?? sourceCrs).toUpperCase();
  const onProgress = options.onProgress;

  const entities = db.entities ?? [];
  const blockEntries = db.tables?.BLOCK_RECORD?.entries ?? [];

  onProgress?.('Tolkar och klassificerar objekt...', 65);

  const blocks = new Map<string, DwgBlockRecordTableEntry>();
  for (const blk of blockEntries) {
    if (!blk.name) continue;
    blocks.set(blk.name, blk);
    const upper = blk.name.toUpperCase();
    if (!blocks.has(upper)) {
      blocks.set(upper, blk);
    }
  }

  const grouped: Record<GrundkartaGroupTable, EngineFeature[]> = {
    gk_befintliga_byggnader: [],
    gk_fastighetsgranser: [],
    gk_hojdkurvor: [],
    gk_vagmittlinjer: [],
    gk_ovrigt: [],
  };
  const dxfLayersByGroup: Record<GrundkartaGroupTable, Set<string>> = {
    gk_befintliga_byggnader: new Set<string>(),
    gk_fastighetsgranser: new Set<string>(),
    gk_hojdkurvor: new Set<string>(),
    gk_vagmittlinjer: new Set<string>(),
    gk_ovrigt: new Set<string>(),
  };
  const allDxfLayers = new Set<string>();
  let skipped = unknownEntityCount;

  const needReproj = sourceCrs !== targetCrs;
  const mapCoord = (pt: Coord2D): Coord2D => {
    if (!needReproj) return pt;
    const [nx, ny] = transformCoord(pt[0], pt[1], sourceCrs, targetCrs);
    return [nx, ny];
  };

  const totalEnts = entities.length;
  for (let i = 0; i < totalEnts; i += 1) {
    if (onProgress && totalEnts >= 500 && i % Math.max(1, Math.floor(totalEnts / 6)) === 0) {
      const pct = 65 + Math.floor((i / totalEnts) * 30);
      onProgress('Tolkar och klassificerar objekt...', pct);
    }
    const decoded = decodeDwgEntity(entities[i], blocks, sagitta, undefined, () => {
      skipped += 1;
    });
    for (const item of decoded) {
      allDxfLayers.add(item.dxfLayer);
      const group = classifyDxfLayerToGrundkarta(item.dxfLayer);
      dxfLayersByGroup[group].add(item.dxfLayer);

      const geom = needReproj ? transformGeometry(item.geometry, mapCoord) : item.geometry;
      const list = grouped[group];
      const props: FeatureProperties = { ...item.properties };
      if (group === 'gk_befintliga_byggnader' && props.byggnad_id === undefined) {
        props.byggnad_id = String(props.text ?? props.block_name ?? `B${list.length + 1}`);
      } else if (group === 'gk_fastighetsgranser' && props.fastighet === undefined) {
        props.fastighet = props.text !== undefined ? String(props.text) : '';
      } else if (group === 'gk_vagmittlinjer' && props.gatunamn === undefined) {
        props.gatunamn = props.text !== undefined ? String(props.text) : '';
      } else if (group === 'gk_hojdkurvor' && props.hojd === undefined) {
        props.hojd =
          props.elevation !== null && props.elevation !== undefined
            ? String(roundElevationM(Number(props.elevation)))
            : props.text !== undefined
              ? String(props.text)
              : '';
      }

      list.push({
        fid: list.length + 1,
        geometry: geom,
        properties: props,
      });
    }
  }

  onProgress?.('Klar', 100);

  const layerSummary: GrundkartaLayerImportSummary[] = GRUNDKARTA_GROUP_TABLES.map(
    (tableName) => ({
      tableName,
      dxfLayers: Array.from(dxfLayersByGroup[tableName]).sort(),
      count: grouped[tableName].length,
    }),
  );

  const totalFeatures = GRUNDKARTA_GROUP_TABLES.reduce(
    (sum, t) => sum + grouped[t].length,
    0,
  );

  return {
    layers: grouped,
    layerSummary,
    dxfLayerCount: allDxfLayers.size,
    totalFeatures,
    skipped,
    sourceCrs,
    targetCrs,
    arcMaxSagittaM: sagitta,
  };
}

export async function parseDwgToGrundkarta(
  bytes: Uint8Array,
  libredwgWasmBytes: Uint8Array,
  options: DxfParseOptions = {},
): Promise<GrundkartaImportResult> {
  if (!bytes || bytes.byteLength < 6 || !isDwgBytes(bytes)) {
    throw new DwgParseError(
      'Ogiltig DWG-fil: saknar giltigt AC10-filhuvud. Kontrollera att filen är en binär AutoCAD DWG-fil.',
    );
  }
  if (!libredwgWasmBytes || libredwgWasmBytes.byteLength === 0) {
    throw new DwgParseError('LibreDWG WASM-modulen saknas.');
  }

  const onProgress = options.onProgress;

  onProgress?.('Initierar DWG-tolk (LibreDWG)...', 5);
  let libredwg: LibreDwgEx;
  try {
    libredwg = await initLibreDwgWithWasm(libredwgWasmBytes);
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new DwgParseError(`Kunde inte initiera DWG-tolken: ${detail}`);
  }

  onProgress?.('Avkodar binär DWG-fil...', 20);
  const inputBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

  let dataPtr: number | undefined;
  let db: DwgDatabase;
  let unknownEntityCount = 0;

  try {
    dataPtr = libredwg.dwg_read_data(inputBuffer as ArrayBuffer, Dwg_File_Type.DWG);
    if (!dataPtr) {
      throw new DwgParseError(
        'Kunde inte läsa DWG-filen. Filen kan vara skadad eller använda ett format som inte stöds — spara som ASCII DXF som reserv.',
      );
    }
    onProgress?.('Konverterar DWG-objekt...', 45);
    const converted = libredwg.convertEx(dataPtr);
    db = converted.database;
    unknownEntityCount = converted.stats.unknownEntityCount ?? 0;
  } catch (err: unknown) {
    if (err instanceof DwgParseError) throw err;
    const detail = err instanceof Error ? err.message : String(err);
    throw new DwgParseError(`Fel vid tolkning av DWG-fil: ${detail}`);
  } finally {
    if (dataPtr) {
      libredwg.dwg_free(dataPtr);
    }
  }

  const entities = db.entities ?? [];
  const blockEntries = db.tables?.BLOCK_RECORD?.entries ?? [];
  if (entities.length === 0 && unknownEntityCount === 0 && blockEntries.length === 0) {
    throw new DwgParseError(
      'DWG-filen innehåller inga läsbara objekt. Filen kan vara tom eller skadad — prova att spara som ASCII DXF.',
    );
  }

  return convertDwgDatabaseToGrundkarta(db, options, unknownEntityCount);
}
