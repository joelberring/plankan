import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ocsTransform } from '../../src/engine/ocs';
import { classifyDxfLayerToGrundkarta, parseDxfToGrundkarta } from '../../src/io/dxf';
import { convertDwgDatabaseToGrundkarta } from '../../src/io/dwg';
import type { EngineFeature, EngineGeometry } from '../../src/engine/types';

type DwgDatabase = Parameters<typeof convertDwgDatabaseToGrundkarta>[0];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEMO = path.resolve(__dirname, '..', '..', 'fixtures', 'demo');

interface OcsCase {
  readonly namn: string;
  readonly lager: string;
  readonly extrusion: readonly [number, number, number];
  readonly elevation: number;
  readonly ocs_xy: readonly (readonly [number, number])[];
  readonly forvantat_wcs_xy: readonly (readonly [number, number])[];
}

const expected = JSON.parse(
  fs.readFileSync(path.join(DEMO, 'ocs_test_forvantat.json'), 'utf8'),
) as { fall: OcsCase[] };

function coordsOf(geom: EngineGeometry | null): [number, number][] {
  if (!geom) return [];
  switch (geom.type) {
    case 'Point':
      return [[geom.coordinates[0], geom.coordinates[1]]];
    case 'MultiLineString':
      return geom.coordinates.flatMap((l) => l.map((c) => [c[0], c[1]] as [number, number]));
    case 'MultiPolygon':
      return geom.coordinates.flatMap((p) =>
        p.flatMap((r) => r.map((c) => [c[0], c[1]] as [number, number])),
      );
    default:
      return [];
  }
}

function allFeatures(layers: Readonly<Record<string, readonly EngineFeature[]>>): {
  table: string;
  f: EngineFeature;
}[] {
  return Object.entries(layers).flatMap(([table, fs_]) => fs_.map((f) => ({ table, f })));
}

/** Largest distance from an expected point to the nearest vertex of the feature. */
function maxDeviation(f: EngineFeature, pts: readonly (readonly [number, number])[]): number {
  const got = coordsOf(f.geometry);
  return Math.max(
    ...pts.map((q) => Math.min(...got.map((p) => Math.hypot(p[0] - q[0], p[1] - q[1])))),
  );
}

describe('OCS (extrusion) handling in CAD import', () => {
  it('ocsTransform: default and zero extrusion are identity, (0,0,-1) mirrors X', () => {
    expect(ocsTransform({ x: 0, y: 0, z: 1 })).toBeNull();
    expect(ocsTransform({ x: 0, y: 0, z: 0 })).toBeNull();
    expect(ocsTransform(undefined)).toBeNull();
    const flip = ocsTransform({ x: 0, y: 0, z: -1 });
    expect(flip?.flipped).toBe(true);
    expect(flip?.tilted).toBe(false);
    const [x, y] = flip!.toWcs(150000, 6580000, 0);
    expect(x).toBeCloseTo(-150000, 9);
    expect(y).toBeCloseTo(6580000, 9);
  });

  it('DXF: every LWPOLYLINE lands on its WCS position within 1 mm', () => {
    const dxf = fs.readFileSync(path.join(DEMO, 'ocs_test.dxf'));
    const result = parseDxfToGrundkarta(new Uint8Array(dxf), { sourceCrs: 'EPSG:3011' });
    const feats = allFeatures(result.layers);
    for (const c of expected.fall) {
      const cands = feats.filter(
        ({ f }) => f.properties.dxf_layer === c.lager && f.properties.entity_type === 'LWPOLYLINE',
      );
      expect(cands.length, c.namn).toBeGreaterThan(0);
      const best = Math.min(...cands.map(({ f }) => maxDeviation(f, c.forvantat_wcs_xy)));
      expect(best, c.namn).toBeLessThan(0.001);
    }
  });

  it('DWG: tilted and mirrored LWPOLYLINEs land on their WCS position within 1 mm', () => {
    const entities = expected.fall.map((c) => ({
      type: 'LWPOLYLINE',
      layer: c.lager,
      flag: 0,
      elevation: c.elevation,
      extrusionDirection: { x: c.extrusion[0], y: c.extrusion[1], z: c.extrusion[2] },
      vertices: c.ocs_xy.map(([x, y]) => ({ x, y, bulge: 0 })),
    }));
    const db = { entities, tables: { BLOCK_RECORD: { entries: [] } } } as unknown as DwgDatabase;
    const result = convertDwgDatabaseToGrundkarta(db, { sourceCrs: 'EPSG:3011' });
    const feats = allFeatures(result.layers);
    for (const c of expected.fall) {
      const cands = feats.filter(({ f }) => f.properties.dxf_layer === c.lager);
      expect(cands.length, c.namn).toBeGreaterThan(0);
      const best = Math.min(...cands.map(({ f }) => maxDeviation(f, c.forvantat_wcs_xy)));
      expect(best, c.namn).toBeLessThan(0.001);
    }
  });

  it('tilted polylines get no height from their OCS elevation', () => {
    const tilted = expected.fall.filter((c) => Math.abs(c.extrusion[2]) < 0.9999);
    const entities = tilted.map((c) => ({
      type: 'LWPOLYLINE',
      layer: c.lager,
      flag: 0x008,
      elevation: c.elevation,
      extrusionDirection: { x: c.extrusion[0], y: c.extrusion[1], z: c.extrusion[2] },
      vertices: c.ocs_xy.map(([x, y]) => ({ x, y, bulge: 0 })),
    }));
    const db = { entities, tables: { BLOCK_RECORD: { entries: [] } } } as unknown as DwgDatabase;
    const result = convertDwgDatabaseToGrundkarta(db, {});
    for (const { f } of allFeatures(result.layers)) {
      expect(f.properties.hojd ?? null).toBeNull();
    }
  });

  it('classifies spaced Stockholm layer names for contours and their labels', () => {
    expect(classifyDxfLayerToGrundkarta('10 m - glhB')).toBe('gk_hojdkurvor');
    expect(classifyDxfLayerToGrundkarta('5 m - glhB')).toBe('gk_hojdkurvor');
    expect(classifyDxfLayerToGrundkarta('Jämn - glhB')).toBe('gk_hojdkurvor');
    expect(classifyDxfLayerToGrundkarta('Udda - glhB')).toBe('gk_hojdkurvor');
    expect(classifyDxfLayerToGrundkarta('5 m - thB')).toBe('gk_hojdkurvor');
    expect(classifyDxfLayerToGrundkarta('Jämn - thB')).toBe('gk_hojdkurvor');
    expect(classifyDxfLayerToGrundkarta('Markhöjd - thB')).not.toBe('gk_hojdkurvor');
    expect(classifyDxfLayerToGrundkarta('Slänt - glB')).not.toBe('gk_hojdkurvor');
    expect(classifyDxfLayerToGrundkarta('TomtTomttB2Odefinierad')).toBe('gk_fastighetsgranser');
    expect(classifyDxfLayerToGrundkarta('ParkMarkutrustningVaghinder_lo')).toBe('gk_ovrigt');
    expect(classifyDxfLayerToGrundkarta('ParkVa_anlaggningVagtrummasB0')).toBe('gk_ovrigt');
    expect(classifyDxfLayerToGrundkarta('ParkBelaggningAsfaltparkvaggyB')).toBe('gk_vagmittlinjer');
  });

  it('DWG: tilted and mirrored (0,0,-1) HATCH with 3D elevation, polyline/edge paths, and holes', () => {
    const tiltedExt = { x: 0, y: 0.6, z: 0.8 };
    const tiltedOcs = ocsTransform(tiltedExt)!;
    const mirrorExt = { x: 0, y: 0, z: -1 };
    const mirrorOcs = ocsTransform(mirrorExt)!;

    const tiltedOuter: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    const tiltedHole: [number, number][] = [
      [2, 2],
      [8, 2],
      [8, 8],
      [2, 8],
    ];

    const db = {
      tables: { BLOCK_RECORD: { entries: [] } },
      entities: [
        // Tilted polyline HATCH with hole and 3D elevation object
        {
          type: 'HATCH',
          layer: 'BostadsbyggnadHusgyB',
          extrusionDirection: tiltedExt,
          elevation: { x: 0, y: 0, z: 12 },
          boundaryPaths: [
            {
              boundaryPathTypeFlag: 2,
              hasBulge: false,
              isClosed: true,
              vertices: tiltedOuter.map(([x, y]) => ({ x, y, bulge: 0 })),
            },
            {
              boundaryPathTypeFlag: 2,
              hasBulge: false,
              isClosed: true,
              vertices: tiltedHole.map(([x, y]) => ({ x, y, bulge: 0 })),
            },
          ],
        },
        // Mirrored (0,0,-1) edge-path HATCH (line + arc edges) with hole
        {
          type: 'HATCH',
          layer: 'FastighetGrans',
          extrusionDirection: mirrorExt,
          elevation: 5,
          boundaryPaths: [
            {
              boundaryPathTypeFlag: 0,
              edges: [
                { type: 1, start: { x: 0, y: 0 }, end: { x: 20, y: 0 } },
                {
                  type: 2,
                  center: { x: 20, y: 5 },
                  radius: 5,
                  startAngle: -Math.PI / 2,
                  endAngle: Math.PI / 2,
                  isCCW: true,
                },
                { type: 1, start: { x: 20, y: 10 }, end: { x: 0, y: 10 } },
                { type: 1, start: { x: 0, y: 10 }, end: { x: 0, y: 0 } },
              ],
            },
            {
              boundaryPathTypeFlag: 2,
              hasBulge: false,
              isClosed: true,
              vertices: [
                { x: 4, y: 2, bulge: 0 },
                { x: 8, y: 2, bulge: 0 },
                { x: 8, y: 8, bulge: 0 },
                { x: 4, y: 8, bulge: 0 },
              ],
            },
          ],
        },
        // 2-vertex bulged polyline HATCH (circle)
        {
          type: 'HATCH',
          layer: 'OvrigtLag',
          boundaryPaths: [
            {
              boundaryPathTypeFlag: 2,
              hasBulge: true,
              isClosed: true,
              vertices: [
                { x: 0, y: 0, bulge: 1 },
                { x: 10, y: 0, bulge: 1 },
              ],
            },
          ],
        },
      ],
    } as unknown as DwgDatabase;

    const result = convertDwgDatabaseToGrundkarta(db, {});
    expect(result.skipped).toBe(0);

    const tiltedFeat = result.layers.gk_befintliga_byggnader[0];
    expect(tiltedFeat?.geometry?.type).toBe('MultiPolygon');
    if (tiltedFeat?.geometry?.type === 'MultiPolygon') {
      expect(tiltedFeat.geometry.coordinates[0].length).toBe(2);
      const expOuter = tiltedOuter.map(([x, y]) => tiltedOcs.toWcs(x, y, 12));
      const expHole = tiltedHole.map(([x, y]) => tiltedOcs.toWcs(x, y, 12));
      expect(maxDeviation(tiltedFeat, [...expOuter, ...expHole])).toBeLessThan(1e-9);
    }

    const mirrorFeat = result.layers.gk_fastighetsgranser[0];
    expect(mirrorFeat?.geometry?.type).toBe('MultiPolygon');
    if (mirrorFeat?.geometry?.type === 'MultiPolygon') {
      expect(mirrorFeat.geometry.coordinates[0].length).toBe(2);
      const expPts = [
        [0, 0],
        [20, 0],
        [25, 5],
        [20, 10],
        [0, 10],
        [4, 2],
        [8, 8],
      ].map(([x, y]) => mirrorOcs.toWcs(x, y, 5));
      expect(maxDeviation(mirrorFeat, expPts)).toBeLessThan(0.005);
    }

    const circleHatch = result.layers.gk_ovrigt[0];
    expect(circleHatch?.geometry?.type).toBe('MultiPolygon');
    expect(coordsOf(circleHatch?.geometry ?? null).length).toBeGreaterThan(10);
  });

  it('DXF: tilted and mirrored (0,0,-1) HATCH with header elevation 30 before 91 and holes', () => {
    const tiltedExt = [0, 0.6, 0.8] as const;
    const tiltedOcs = ocsTransform({ x: tiltedExt[0], y: tiltedExt[1], z: tiltedExt[2] })!;
    const mirrorOcs = ocsTransform({ x: 0, y: 0, z: -1 })!;

    const dxf = [
      '0', 'SECTION',
      '2', 'ENTITIES',
      // 1. Tilted polyline HATCH with header elevation 30 = 12 before 91 + hole
      '0', 'HATCH',
      '8', 'BostadsbyggnadHusgyB',
      '10', '0', '20', '0', '30', '12',
      '210', String(tiltedExt[0]), '220', String(tiltedExt[1]), '230', String(tiltedExt[2]),
      '2', 'SOLID',
      '70', '1',
      '71', '0',
      '91', '2',
      '92', '2', '72', '0', '73', '1', '93', '4',
      '10', '0', '20', '0',
      '10', '10', '20', '0',
      '10', '10', '20', '10',
      '10', '0', '20', '10',
      '97', '0',
      '92', '2', '72', '0', '73', '1', '93', '4',
      '10', '2', '20', '2',
      '10', '8', '20', '2',
      '10', '8', '20', '8',
      '10', '2', '20', '8',
      '97', '0',
      // 2. Mirrored (0,0,-1) edge-path HATCH (line + arc) + hole, NO header 30, stray 30 after 91
      '0', 'HATCH',
      '8', 'FastighetGrans',
      '10', '0', '20', '0',
      '210', '0', '220', '0', '230', '-1',
      '2', 'SOLID',
      '70', '1',
      '71', '0',
      '91', '2',
      '92', '0', '93', '4',
      '72', '1', '10', '0', '20', '0', '11', '20', '21', '0',
      '72', '2', '10', '20', '20', '5', '40', '5', '50', '270', '51', '90', '73', '1',
      '72', '1', '10', '20', '20', '10', '11', '0', '21', '10',
      '72', '1', '10', '0', '20', '10', '11', '0', '21', '0',
      '97', '0',
      '92', '2', '72', '0', '73', '1', '93', '4',
      '10', '4', '20', '2',
      '10', '8', '20', '2',
      '10', '8', '20', '8',
      '10', '4', '20', '8',
      '97', '0',
      '30', '999', // stray 30 after 91 must not be read as header elevation
      '0', 'ENDSEC',
      '0', 'EOF',
      '',
    ].join('\n');

    const result = parseDxfToGrundkarta(dxf, {});
    expect(result.skipped).toBe(0);

    const tiltedFeat = result.layers.gk_befintliga_byggnader[0];
    expect(tiltedFeat?.geometry?.type).toBe('MultiPolygon');
    if (tiltedFeat?.geometry?.type === 'MultiPolygon') {
      expect(tiltedFeat.geometry.coordinates[0].length).toBe(2);
      const exp = [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [2, 2],
        [8, 8],
      ].map(([x, y]) => tiltedOcs.toWcs(x, y, 12));
      expect(maxDeviation(tiltedFeat, exp)).toBeLessThan(1e-9);
    }

    const mirrorFeat = result.layers.gk_fastighetsgranser[0];
    expect(mirrorFeat?.geometry?.type).toBe('MultiPolygon');
    if (mirrorFeat?.geometry?.type === 'MultiPolygon') {
      expect(mirrorFeat.geometry.coordinates[0].length).toBe(2);
      const exp = [
        [0, 0],
        [20, 0],
        [25, 5],
        [20, 10],
        [0, 10],
        [4, 2],
        [8, 8],
      ].map(([x, y]) => mirrorOcs.toWcs(x, y, 0));
      expect(maxDeviation(mirrorFeat, exp)).toBeLessThan(0.005);
    }
  });

  it('DWG & DXF: mirrored (0,0,-1) TEXT rotation is 180 - rotDeg and mirrored X', () => {
    const dwgDb = {
      tables: { BLOCK_RECORD: { entries: [] } },
      entities: [
        {
          type: 'TEXT',
          layer: 'OvrigtLag',
          startPoint: { x: 50, y: 80, z: 0 },
          endPoint: { x: 0, y: 0, z: 0 },
          halign: 0,
          valign: 0,
          textHeight: 2.5,
          rotation: Math.PI / 6, // 30 deg
          text: 'SpegelText',
          extrusionDirection: { x: 0, y: 0, z: -1 },
        },
        {
          type: 'TEXT',
          layer: 'OvrigtLag',
          startPoint: { x: 10, y: 20, z: 0 },
          endPoint: { x: 0, y: 0, z: 0 },
          halign: 0,
          valign: 0,
          textHeight: 1.5,
          rotation: 0,
          text: 'NollText',
          extrusionDirection: { x: 0, y: 0, z: -1 },
        },
      ],
    } as unknown as DwgDatabase;

    const dwgRes = convertDwgDatabaseToGrundkarta(dwgDb, {});
    const dwgT1 = dwgRes.layers.gk_ovrigt.find((f) => f.properties.text === 'SpegelText');
    const dwgT2 = dwgRes.layers.gk_ovrigt.find((f) => f.properties.text === 'NollText');
    expect(dwgT1?.geometry).toEqual({ type: 'Point', coordinates: [-50, 80] });
    expect(dwgT1?.properties.rotation_deg).toBeCloseTo(150, 6);
    expect(dwgT2?.geometry).toEqual({ type: 'Point', coordinates: [-10, 20] });
    expect(dwgT2?.properties.rotation_deg).toBeCloseTo(180, 6);

    const dxf = [
      '0', 'SECTION',
      '2', 'ENTITIES',
      '0', 'TEXT',
      '8', 'OvrigtLag',
      '10', '50', '20', '80',
      '40', '2.5', '50', '30',
      '1', 'SpegelText',
      '210', '0', '220', '0', '230', '-1',
      '0', 'TEXT',
      '8', 'OvrigtLag',
      '10', '10', '20', '20',
      '40', '1.5',
      '1', 'NollText',
      '210', '0', '220', '0', '230', '-1',
      '0', 'ENDSEC',
      '0', 'EOF',
      '',
    ].join('\n');

    const dxfRes = parseDxfToGrundkarta(dxf, {});
    const dxfT1 = dxfRes.layers.gk_ovrigt.find((f) => f.properties.text === 'SpegelText');
    const dxfT2 = dxfRes.layers.gk_ovrigt.find((f) => f.properties.text === 'NollText');
    expect(dxfT1?.geometry).toEqual({ type: 'Point', coordinates: [-50, 80] });
    expect(dxfT1?.properties.rotation_deg).toBeCloseTo(150, 6);
    expect(dxfT2?.geometry).toEqual({ type: 'Point', coordinates: [-10, 20] });
    expect(dxfT2?.properties.rotation_deg).toBeCloseTo(180, 6);
  });

  it('DWG & DXF: 3-level nested INSERT (rotation, scale, layer 0 inheritance, mirrored/tilted OCS, text_height_m, cycle guard)', () => {
    // Geometry calculation in OCS of top-level INSERT:
    // BLK_L3 (basePt [1,1]):
    //   LINE [1,1] -> [3,1] (layer '0'), TEXT at [2,2] height=2 rot=0 (layer '0'), TEXT at [1,2] height=1 rot=15 (layer 'KvarterText')
    // BLK_L2 inserts BLK_L3 at [10,0] scale (2,2) rot=90:
    //   [1,1] -> [10,0]; [3,1] -> [10, 4]; [2,2] -> [8, 2]
    // BLK_L1 inserts BLK_L2 at [5,5] scale (1,0.5) rot=0:
    //   [10,0] -> [15, 5]; [10,4] -> [15, 7]; [8,2] -> [13, 6]
    // Top INSERT places BLK_L1 at [100, 200] scale (1, 3) rot=30:
    const cos30 = Math.cos((30 * Math.PI) / 180);
    const sin30 = Math.sin((30 * Math.PI) / 180);
    const mapTopOcs = (x: number, y: number): [number, number] => [
      100 + x * 1 * cos30 - y * 3 * sin30,
      200 + x * 1 * sin30 + y * 3 * cos30,
    ];
    const lineStartOcs = mapTopOcs(15, 5);
    const lineEndOcs = mapTopOcs(15, 7);
    const textL3Ocs = mapTopOcs(13, 6);

    const mirrorOcs = ocsTransform({ x: 0, y: 0, z: -1 })!;
    const tiltedOcs = ocsTransform({ x: 0.6, y: 0, z: 0.8 })!;

    const deg30 = Math.PI / 6;
    const deg90 = Math.PI / 2;
    const deg15 = Math.PI / 12;

    const dwgDb = {
      tables: {
        BLOCK_RECORD: {
          entries: [
            {
              name: 'BLK_L3',
              basePoint: { x: 1, y: 1, z: 0 },
              entities: [
                {
                  type: 'LINE',
                  layer: '0',
                  startPoint: { x: 1, y: 1, z: 0 },
                  endPoint: { x: 3, y: 1, z: 0 },
                },
                {
                  type: 'TEXT',
                  layer: '0',
                  startPoint: { x: 2, y: 2, z: 0 },
                  endPoint: { x: 0, y: 0, z: 0 },
                  halign: 0,
                  valign: 0,
                  textHeight: 2,
                  rotation: 0,
                  text: 'L3',
                },
                {
                  type: 'TEXT',
                  layer: 'KvarterText',
                  startPoint: { x: 1, y: 2, z: 0 },
                  endPoint: { x: 0, y: 0, z: 0 },
                  halign: 0,
                  valign: 0,
                  textHeight: 1,
                  rotation: deg15,
                  text: 'EXPLICIT',
                },
              ],
            },
            {
              name: 'BLK_L2',
              basePoint: { x: 0, y: 0, z: 0 },
              entities: [
                {
                  type: 'INSERT',
                  layer: '0',
                  name: 'BLK_L3',
                  insertionPoint: { x: 10, y: 0, z: 0 },
                  xScale: 2,
                  yScale: 2,
                  rotation: deg90,
                },
              ],
            },
            {
              name: 'BLK_L1',
              basePoint: { x: 0, y: 0, z: 0 },
              entities: [
                {
                  type: 'INSERT',
                  layer: '0',
                  name: 'BLK_L2',
                  insertionPoint: { x: 5, y: 5, z: 0 },
                  xScale: 1,
                  yScale: 0.5,
                  rotation: 0,
                },
              ],
            },
          ],
        },
      },
      entities: [
        // Mirrored (0,0,-1) 3-level nested INSERT
        {
          type: 'INSERT',
          layer: 'BostadsbyggnadHusgyB',
          name: 'BLK_L1',
          insertionPoint: { x: 100, y: 200, z: 0 },
          xScale: 1,
          yScale: 3,
          rotation: deg30,
          extrusionDirection: { x: 0, y: 0, z: -1 },
        },
        // Tilted 3-level nested INSERT
        {
          type: 'INSERT',
          layer: 'BostadsbyggnadHusgyB',
          name: 'BLK_L1',
          insertionPoint: { x: 100, y: 200, z: 0 },
          elevation: 10,
          xScale: 1,
          yScale: 3,
          rotation: deg30,
          extrusionDirection: { x: 0.6, y: 0, z: 0.8 },
        },
      ],
    } as unknown as DwgDatabase;

    const dwgRes = convertDwgDatabaseToGrundkarta(dwgDb, {});
    expect(dwgRes.layers.gk_befintliga_byggnader.length).toBe(4); // 2 x (LINE + TEXT 'L3')
    expect(dwgRes.layers.gk_fastighetsgranser.length).toBe(2); // 2 x TEXT 'EXPLICIT'

    // Check mirrored instance (first 2 items in gk_befintliga_byggnader, first in gk_fastighetsgranser)
    const dwgMirrorLine = dwgRes.layers.gk_befintliga_byggnader[0];
    expect(dwgMirrorLine.properties.dxf_layer).toBe('BostadsbyggnadHusgyB');
    expect(
      maxDeviation(dwgMirrorLine, [
        mirrorOcs.toWcs(lineStartOcs[0], lineStartOcs[1], 0),
        mirrorOcs.toWcs(lineEndOcs[0], lineEndOcs[1], 0),
      ]),
    ).toBeLessThan(1e-6);

    const dwgMirrorText = dwgRes.layers.gk_befintliga_byggnader[1];
    expect(dwgMirrorText.properties.dxf_layer).toBe('BostadsbyggnadHusgyB');
    expect(dwgMirrorText.properties.text_height_m).toBeCloseTo(6.0, 6); // 2 * 2 * 0.5 * 3 = 6
    expect(dwgMirrorText.properties.rotation_deg).toBeCloseTo(60, 6); // 180 - (0 + 90 + 0 + 30)
    expect(
      maxDeviation(dwgMirrorText, [mirrorOcs.toWcs(textL3Ocs[0], textL3Ocs[1], 0)]),
    ).toBeLessThan(1e-6);

    const dwgExplicitText = dwgRes.layers.gk_fastighetsgranser[0];
    expect(dwgExplicitText.properties.dxf_layer).toBe('KvarterText');
    expect(dwgExplicitText.properties.text_height_m).toBeCloseTo(3.0, 6); // 1 * 2 * 0.5 * 3 = 3
    expect(dwgExplicitText.properties.rotation_deg).toBeCloseTo(45, 6); // 180 - (15 + 90 + 0 + 30)

    // Check tilted instance
    const dwgTiltedLine = dwgRes.layers.gk_befintliga_byggnader[2];
    expect(
      maxDeviation(dwgTiltedLine, [
        tiltedOcs.toWcs(lineStartOcs[0], lineStartOcs[1], 10),
        tiltedOcs.toWcs(lineEndOcs[0], lineEndOcs[1], 10),
      ]),
    ).toBeLessThan(1e-6);

    // Equivalent DXF with 3-level nested INSERT + 10-level deep chain + sibling reuse + cycle guard
    const deepBlocks: string[] = [];
    for (let i = 1; i <= 10; i += 1) {
      deepBlocks.push(
        '0', 'BLOCK', '2', `DEEP_${i}`, '10', '0', '20', '0',
        i < 10
          ? ['0', 'INSERT', '8', '0', '2', `DEEP_${i + 1}`, '10', '1', '20', '0'].join('\n')
          : ['0', 'POINT', '8', '0', '10', '1', '20', '0'].join('\n'),
        '0', 'ENDBLK',
      );
    }

    const dxf = [
      '0', 'SECTION', '2', 'BLOCKS',
      '0', 'BLOCK', '2', 'BLK_L3', '10', '1', '20', '1',
      '0', 'LINE', '8', '0', '10', '1', '20', '1', '11', '3', '21', '1',
      '0', 'TEXT', '8', '0', '10', '2', '20', '2', '40', '2', '50', '0', '1', 'L3',
      '0', 'TEXT', '8', 'KvarterText', '10', '1', '20', '2', '40', '1', '50', '15', '1', 'EXPLICIT',
      '0', 'ENDBLK',
      '0', 'BLOCK', '2', 'BLK_L2', '10', '0', '20', '0',
      '0', 'INSERT', '8', '0', '2', 'BLK_L3', '10', '10', '20', '0', '41', '2', '42', '2', '50', '90',
      '0', 'ENDBLK',
      '0', 'BLOCK', '2', 'BLK_L1', '10', '0', '20', '0',
      '0', 'INSERT', '8', '0', '2', 'BLK_L2', '10', '5', '20', '5', '41', '1', '42', '0.5', '50', '0',
      '0', 'ENDBLK',
      // Sibling reuse + cycle
      '0', 'BLOCK', '2', 'LEAF', '10', '0', '20', '0',
      '0', 'POINT', '8', '0', '10', '0', '20', '0',
      '0', 'ENDBLK',
      '0', 'BLOCK', '2', 'SIBLING_PARENT', '10', '0', '20', '0',
      '0', 'INSERT', '8', '0', '2', 'LEAF', '10', '1', '20', '0',
      '0', 'INSERT', '8', '0', '2', 'LEAF', '10', '2', '20', '0',
      '0', 'ENDBLK',
      '0', 'BLOCK', '2', 'CYCLE_A', '10', '0', '20', '0',
      '0', 'INSERT', '8', '0', '2', 'CYCLE_B', '10', '0', '20', '0',
      '0', 'ENDBLK',
      '0', 'BLOCK', '2', 'CYCLE_B', '10', '0', '20', '0',
      '0', 'INSERT', '8', '0', '2', 'CYCLE_A', '10', '0', '20', '0',
      '0', 'ENDBLK',
      ...deepBlocks,
      '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES',
      // Mirrored 3-level nested INSERT
      '0', 'INSERT', '8', 'BostadsbyggnadHusgyB', '2', 'BLK_L1',
      '10', '100', '20', '200', '41', '1', '42', '3', '50', '30',
      '210', '0', '220', '0', '230', '-1',
      // Tilted 3-level nested INSERT
      '0', 'INSERT', '8', 'BostadsbyggnadHusgyB', '2', 'BLK_L1',
      '10', '100', '20', '200', '30', '10', '41', '1', '42', '3', '50', '30',
      '210', '0.6', '220', '0', '230', '0.8',
      // 10-level deep chain (tests depth > 8)
      '0', 'INSERT', '8', 'DeepLayer', '2', 'DEEP_1', '10', '0', '20', '0',
      // Sibling reuse
      '0', 'INSERT', '8', 'SiblingLayer', '2', 'SIBLING_PARENT', '10', '0', '20', '0',
      // Cycle guard (A -> B -> A)
      '0', 'INSERT', '8', 'CycleLayer', '2', 'CYCLE_A', '10', '7', '20', '8',
      '0', 'ENDSEC',
      '0', 'EOF',
      '',
    ].join('\n');

    const dxfRes = parseDxfToGrundkarta(dxf, {});
    expect(dxfRes.layers.gk_befintliga_byggnader.length).toBe(4);
    expect(dxfRes.layers.gk_fastighetsgranser.length).toBe(2);

    const dxfMirrorText = dxfRes.layers.gk_befintliga_byggnader[1];
    expect(dxfMirrorText.properties.dxf_layer).toBe('BostadsbyggnadHusgyB');
    expect(dxfMirrorText.properties.text_height_m).toBeCloseTo(6.0, 6);
    expect(dxfMirrorText.properties.rotation_deg).toBeCloseTo(60, 6);
    expect(
      maxDeviation(dxfMirrorText, [mirrorOcs.toWcs(textL3Ocs[0], textL3Ocs[1], 0)]),
    ).toBeLessThan(1e-6);

    const dxfTiltedLine = dxfRes.layers.gk_befintliga_byggnader[2];
    expect(
      maxDeviation(dxfTiltedLine, [
        tiltedOcs.toWcs(lineStartOcs[0], lineStartOcs[1], 10),
        tiltedOcs.toWcs(lineEndOcs[0], lineEndOcs[1], 10),
      ]),
    ).toBeLessThan(1e-6);

    // 10-level chain expanded down to POINT at x = 10
    const deepPt = dxfRes.layers.gk_ovrigt.find((f) => f.properties.dxf_layer === 'DeepLayer');
    expect(deepPt?.properties.entity_type).toBe('POINT');
    expect(deepPt?.geometry).toEqual({ type: 'Point', coordinates: [10, 0] });

    // Sibling branches both expanded
    const siblings = dxfRes.layers.gk_ovrigt.filter((f) => f.properties.dxf_layer === 'SiblingLayer');
    expect(siblings.length).toBe(2);
    expect(siblings.map((f) => f.geometry)).toEqual([
      { type: 'Point', coordinates: [1, 0] },
      { type: 'Point', coordinates: [2, 0] },
    ]);

    // Cycle stops with fallback INSERT on CycleLayer
    const cycle = dxfRes.layers.gk_ovrigt.filter((f) => f.properties.dxf_layer === 'CycleLayer');
    expect(cycle.length).toBe(1);
    expect(cycle[0].properties.entity_type).toBe('INSERT');
  });

  it('DXF & DWG: MTEXT with extrusion (0,0,-1) keeps WCS coordinates and flips OCS rotation without double-flipping WCS direction', () => {
    const dxf = [
      '0', 'SECTION',
      '2', 'ENTITIES',
      // MTEXT with group 50 rotation in OCS + extrusion (0,0,-1): coords stay WCS, rot flips 30 -> 150
      '0', 'MTEXT',
      '8', 'OvrigtLag',
      '10', '142420', '20', '6582387', '30', '0',
      '40', '2.5',
      '50', '30',
      '1', 'MtextRot50',
      '210', '0', '220', '0', '230', '-1',
      // MTEXT with WCS direction vector (11/21) pointing (-cos30, sin30) + extrusion (0,0,-1): angle stays 150
      '0', 'MTEXT',
      '8', 'OvrigtLag',
      '10', '142430', '20', '6582390', '30', '0',
      '11', String(-Math.cos(Math.PI / 6)), '21', String(Math.sin(Math.PI / 6)), '31', '0',
      '40', '2.0',
      '1', 'MtextWcsDir',
      '210', '0', '220', '0', '230', '-1',
      // MTEXT with no 50/11 + extrusion (0,0,-1): default 0 flips to 180, coords stay WCS
      '0', 'MTEXT',
      '8', 'OvrigtLag',
      '10', '142440', '20', '6582395', '30', '0',
      '40', '1.8',
      '1', 'MtextDefaultRot',
      '210', '0', '220', '0', '230', '-1',
      '0', 'ENDSEC',
      '0', 'EOF',
      '',
    ].join('\n');

    const dxfRes = parseDxfToGrundkarta(dxf, {});
    const m1 = dxfRes.layers.gk_ovrigt.find((f) => f.properties.text === 'MtextRot50');
    const m2 = dxfRes.layers.gk_ovrigt.find((f) => f.properties.text === 'MtextWcsDir');
    const m3 = dxfRes.layers.gk_ovrigt.find((f) => f.properties.text === 'MtextDefaultRot');
    expect(m1?.geometry).toEqual({ type: 'Point', coordinates: [142420, 6582387] });
    expect(m1?.properties.rotation_deg).toBeCloseTo(150, 6);
    expect(m2?.geometry).toEqual({ type: 'Point', coordinates: [142430, 6582390] });
    expect(m2?.properties.rotation_deg).toBeCloseTo(150, 6);
    expect(m3?.geometry).toEqual({ type: 'Point', coordinates: [142440, 6582395] });
    expect(m3?.properties.rotation_deg).toBeCloseTo(180, 6);

    const dwgDb = {
      tables: { BLOCK_RECORD: { entries: [] } },
      entities: [
        {
          type: 'MTEXT',
          layer: 'OvrigtLag',
          insertionPoint: { x: 142420, y: 6582387, z: 0 },
          textHeight: 2.5,
          rotation: Math.PI / 6,
          text: 'DwgMtextRot',
          extrusionDirection: { x: 0, y: 0, z: -1 },
        },
        {
          type: 'MTEXT',
          layer: 'OvrigtLag',
          insertionPoint: { x: 142430, y: 6582390, z: 0 },
          direction: { x: -Math.cos(Math.PI / 6), y: Math.sin(Math.PI / 6), z: 0 },
          textHeight: 2.0,
          text: 'DwgMtextDir',
          extrusionDirection: { x: 0, y: 0, z: -1 },
        },
      ],
    } as unknown as DwgDatabase;

    const dwgRes = convertDwgDatabaseToGrundkarta(dwgDb, {});
    const dm1 = dwgRes.layers.gk_ovrigt.find((f) => f.properties.text === 'DwgMtextRot');
    const dm2 = dwgRes.layers.gk_ovrigt.find((f) => f.properties.text === 'DwgMtextDir');
    expect(dm1?.geometry).toEqual({ type: 'Point', coordinates: [142420, 6582387] });
    expect(dm1?.properties.rotation_deg).toBeCloseTo(150, 6);
    expect(dm2?.geometry).toEqual({ type: 'Point', coordinates: [142430, 6582390] });
    expect(dm2?.properties.rotation_deg).toBeCloseTo(150, 6);
  });

  it('DXF & DWG: mirrored INSERT scale (sx < 0) mirrors geometry and flips child TEXT rotation', () => {
    const dxf = [
      '0', 'SECTION', '2', 'BLOCKS',
      '0', 'BLOCK', '2', 'MIRROR_BLK', '10', '0', '20', '0',
      '0', 'LINE', '8', '0', '10', '2', '20', '1', '11', '6', '21', '1',
      '0', 'TEXT', '8', '0', '10', '4', '20', '3', '40', '2', '50', '30', '1', 'MirroredChild',
      '0', 'ENDBLK',
      '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'INSERT', '8', 'OvrigtLag', '2', 'MIRROR_BLK',
      '10', '100', '20', '200', '41', '-1', '42', '1', '50', '10',
      '0', 'ENDSEC',
      '0', 'EOF',
      '',
    ].join('\n');

    const dxfRes = parseDxfToGrundkarta(dxf, {});
    const dxfText = dxfRes.layers.gk_ovrigt.find((f) => f.properties.text === 'MirroredChild');
    // (4 * -1, 3 * 1) = (-4, 3) rotated by 10 deg around (100, 200)
    const cos10 = Math.cos((10 * Math.PI) / 180);
    const sin10 = Math.sin((10 * Math.PI) / 180);
    expect(
      maxDeviation(dxfText!, [[100 - 4 * cos10 - 3 * sin10, 200 - 4 * sin10 + 3 * cos10]]),
    ).toBeLessThan(1e-6);
    // sx < 0 mirrors 30 -> 150, then + 10 -> 160
    expect(dxfText?.properties.rotation_deg).toBeCloseTo(160, 6);

    const dwgDb = {
      tables: {
        BLOCK_RECORD: {
          entries: [
            {
              name: 'MIRROR_BLK',
              basePoint: { x: 0, y: 0, z: 0 },
              entities: [
                {
                  type: 'LINE',
                  layer: '0',
                  startPoint: { x: 2, y: 1, z: 0 },
                  endPoint: { x: 6, y: 1, z: 0 },
                },
                {
                  type: 'TEXT',
                  layer: '0',
                  startPoint: { x: 4, y: 3, z: 0 },
                  endPoint: { x: 0, y: 0, z: 0 },
                  halign: 0,
                  valign: 0,
                  textHeight: 2,
                  rotation: (30 * Math.PI) / 180,
                  text: 'MirroredChild',
                },
              ],
            },
          ],
        },
      },
      entities: [
        {
          type: 'INSERT',
          layer: 'OvrigtLag',
          name: 'MIRROR_BLK',
          insertionPoint: { x: 100, y: 200, z: 0 },
          xScale: -1,
          yScale: 1,
          rotation: (10 * Math.PI) / 180,
        },
      ],
    } as unknown as DwgDatabase;

    const dwgRes = convertDwgDatabaseToGrundkarta(dwgDb, {});
    const dwgText = dwgRes.layers.gk_ovrigt.find((f) => f.properties.text === 'MirroredChild');
    expect(
      maxDeviation(dwgText!, [[100 - 4 * cos10 - 3 * sin10, 200 - 4 * sin10 + 3 * cos10]]),
    ).toBeLessThan(1e-6);
    expect(dwgText?.properties.rotation_deg).toBeCloseTo(160, 6);
  });
});
