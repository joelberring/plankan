import { transformCoord } from '../../engine/sweref';
import type { Coord2D, EngineFeature, FeatureProperties } from '../../engine/types';
import { classifyDxfLayerToGrundkarta } from './classify';
import { decodeRawEntity } from './entities';
import {
  coordsFromBody,
  decodeDxfBytes,
  DEFAULT_ARC_MAX_SAGITTA_M,
  DxfParseError,
  GRUNDKARTA_GROUP_TABLES,
  roundElevationM,
  transformGeometry,
  type DxfPair,
  type DxfParseOptions,
  type GrundkartaGroupTable,
  type GrundkartaImportResult,
  type GrundkartaLayerImportSummary,
  type RawBlock,
  type RawEntity,
} from './types';

// ---------------------------------------------------------------------------
// Streaming ASCII DXF Section Scanner & Grundkarta Builder
// ---------------------------------------------------------------------------

export function parseDxfToGrundkarta(
  input: Uint8Array | string,
  options: DxfParseOptions = {},
): GrundkartaImportResult {
  const sagitta = options.arcMaxSagittaM ?? DEFAULT_ARC_MAX_SAGITTA_M;
  const sourceCrs = (options.sourceCrs ?? 'EPSG:3011').toUpperCase();
  const targetCrs = (options.targetCrs ?? sourceCrs).toUpperCase();
  const onProgress = options.onProgress;

  onProgress?.('Avkodar DXF-text...', 5);
  const text = decodeDxfBytes(input);
  if (text.startsWith('AutoCAD Binary DXF')) {
    throw new DxfParseError('Binär DXF stöds inte; spara som DXF i textform (ASCII).');
  }

  const len = text.length;
  let pos = 0;
  let eof = false;

  const nextLine = (): string | undefined => {
    if (eof) return undefined;
    const nl = text.indexOf('\n', pos);
    if (nl < 0) {
      eof = true;
      const end = len > pos && text.charCodeAt(len - 1) === 13 ? len - 1 : len;
      return text.slice(pos, end);
    }
    const end = nl > pos && text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
    const line = text.slice(pos, end);
    pos = nl + 1;
    return line;
  };

  const nextPair = (): DxfPair | undefined => {
    const codeLine = nextLine();
    if (codeLine === undefined) return undefined;
    const valueLine = nextLine();
    if (valueLine === undefined) return undefined;
    const code = Number(codeLine.trim());
    if (!Number.isInteger(code)) {
      throw new DxfParseError('Ogiltig DXF-fil: ogiltig gruppkod.');
    }
    return [code, valueLine.trim()];
  };

  let lookahead = nextPair();
  const readEntity = (): RawEntity => {
    const type = lookahead![1];
    const body: DxfPair[] = [];
    lookahead = nextPair();
    while (lookahead && lookahead[0] !== 0) {
      body.push(lookahead);
      lookahead = nextPair();
    }
    if (type === 'POLYLINE') {
      const vertices: DxfPair[][] = [];
      while (lookahead && lookahead[0] === 0 && lookahead[1] === 'VERTEX') {
        const vBody: DxfPair[] = [];
        lookahead = nextPair();
        while (lookahead && lookahead[0] !== 0) {
          vBody.push(lookahead);
          lookahead = nextPair();
        }
        vertices.push(vBody);
      }
      if (lookahead && lookahead[0] === 0 && lookahead[1] === 'SEQEND') {
        lookahead = nextPair();
        while (lookahead && lookahead[0] !== 0) {
          lookahead = nextPair();
        }
      }
      return { type, body, vertices };
    }
    return { type, body };
  };

  const blocks = new Map<string, RawBlock>();
  const rawEntities: RawEntity[] = [];
  let foundEntitiesSection = false;
  let lastProgressPct = 5;

  const reportScanProgress = (): void => {
    if (!onProgress || len === 0) return;
    const pct = Math.min(70, 10 + Math.floor((pos / len) * 60));
    if (pct >= lastProgressPct + 5) {
      lastProgressPct = pct;
      onProgress('Läser DXF-sektioner...', pct);
    }
  };

  while (lookahead) {
    if (lookahead[0] === 0 && lookahead[1] === 'SECTION') {
      lookahead = nextPair();
      const secName = lookahead && lookahead[0] === 2 ? lookahead[1] : '';
      lookahead = nextPair();

      if (secName === 'BLOCKS') {
        while (lookahead) {
          if (lookahead[0] === 0 && lookahead[1] === 'ENDSEC') {
            lookahead = nextPair();
            break;
          }
          if (lookahead[0] === 0 && lookahead[1] === 'BLOCK') {
            const blkBody: DxfPair[] = [];
            lookahead = nextPair();
            while (lookahead && lookahead[0] !== 0) {
              blkBody.push(lookahead);
              lookahead = nextPair();
            }
            const blkName = blkBody.find(([c]) => c === 2)?.[1] ?? '';
            const basePt = coordsFromBody(blkBody, 10, 20)[0] ?? [0, 0];
            const blkEntities: RawEntity[] = [];
            while (lookahead) {
              if (lookahead[0] === 0 && lookahead[1] === 'ENDBLK') {
                lookahead = nextPair();
                while (lookahead && lookahead[0] !== 0) {
                  lookahead = nextPair();
                }
                break;
              }
              if (lookahead[0] === 0) {
                blkEntities.push(readEntity());
              } else {
                lookahead = nextPair();
              }
            }
            if (blkName) {
              const blk = { name: blkName, basePt, entities: blkEntities };
              blocks.set(blkName, blk);
              const upper = blkName.toUpperCase();
              if (!blocks.has(upper)) {
                blocks.set(upper, blk);
              }
            }
            reportScanProgress();
          } else {
            lookahead = nextPair();
          }
        }
        continue;
      }

      if (secName === 'ENTITIES') {
        foundEntitiesSection = true;
        while (lookahead) {
          if (lookahead[0] === 0 && lookahead[1] === 'ENDSEC') {
            lookahead = nextPair();
            break;
          }
          if (lookahead[0] === 0) {
            rawEntities.push(readEntity());
            if (rawEntities.length % 500 === 0) reportScanProgress();
          } else {
            lookahead = nextPair();
          }
        }
        continue;
      }

      // Skip other sections (HEADER, TABLES, CLASSES, OBJECTS)
      while (lookahead) {
        if (lookahead[0] === 0 && lookahead[1] === 'ENDSEC') {
          lookahead = nextPair();
          break;
        }
        lookahead = nextPair();
      }
      continue;
    }
    lookahead = nextPair();
  }

  if (!foundEntitiesSection) {
    throw new DxfParseError('DXF-filen saknar ENTITIES-sektion.');
  }

  onProgress?.('Tolkar och klassificerar objekt...', 75);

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
  let skipped = 0;

  const needReproj = sourceCrs !== targetCrs;
  const mapCoord = (pt: Coord2D): Coord2D => {
    if (!needReproj) return pt;
    const [nx, ny] = transformCoord(pt[0], pt[1], sourceCrs, targetCrs);
    return [nx, ny];
  };

  const totalEnts = rawEntities.length;
  for (let i = 0; i < totalEnts; i += 1) {
    if (onProgress && totalEnts >= 2000 && i % Math.max(1, Math.floor(totalEnts / 5)) === 0) {
      const pct = 75 + Math.floor((i / totalEnts) * 20);
      onProgress('Tolkar och klassificerar objekt...', pct);
    }
    const decoded = decodeRawEntity(rawEntities[i], blocks, sagitta, undefined, () => {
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
