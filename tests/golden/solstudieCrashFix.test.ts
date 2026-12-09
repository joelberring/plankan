import { describe, expect, it } from 'vitest';
import {
  computePlanCentroid,
  computeSolarPositionStockholm,
  computeVectorShadows,
  prepareShadowScene,
  sanitizeGeometryPolygons2D,
  sanitizePolygon2D,
  sanitizeRing2D,
  type SheetLayoutConfig,
} from '../../src/engine';
import type { EngineFeature, PlanLayersMap, PlanProject } from '../../src/engine/types';
import type { GrundkartaLayerRenderItem } from '../../src/render/mapView';
import type { MapPainter } from '../../src/render/mapPainter';
import {
  exportSolstudiePdfBytes,
  renderSolstudieSheetToPainter,
} from '../../src/sheet/solSheet';

function makeEmptyLayers(): PlanLayersMap {
  return {
    planomrade: [],
    anvandningsomrade: [],
    egenskapsomrade: [],
    egenskapslinje: [],
    egenskapspunkt: [],
    administrativ_bestammelse: [],
    planbestammelser: [],
    illustration_yta: [],
    illustration_linje: [],
    illustration_punkt: [],
    byggratt_3d: [],
  };
}

function makeRecordingPainter(): MapPainter & {
  fillCount: number;
  textCount: number;
  nonFiniteCoords: number;
} {
  const rec = {
    fillCount: 0,
    textCount: 0,
    nonFiniteCoords: 0,
    save() {},
    restore() {},
    translate() {},
    scale() {},
    rotate() {},
    beginPath() {},
    moveTo(x: number, y: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) rec.nonFiniteCoords++;
    },
    lineTo(x: number, y: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) rec.nonFiniteCoords++;
    },
    closePath() {},
    rect(x: number, y: number, w: number, h: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
        rec.nonFiniteCoords++;
      }
    },
    arc() {},
    clip() {},
    fill() {
      rec.fillCount++;
    },
    stroke() {},
    setFill() {},
    setStroke() {},
    setDash() {},
    setLineCap() {},
    setLineJoin() {},
    setBlendMultiply() {},
    setFont() {},
    drawText() {
      rec.textCount++;
    },
  };
  return rec;
}

describe('Solstudie crash & hang fixes on DWG grundkarta + courtyard EPSG:3006', () => {
  const BASE_E = 150433;
  const BASE_N = 6574053;

  it('sanitizes DWG rings with NaN/Infinity, consecutive duplicates, spikes, and degenerate rings', () => {
    // 2 unique points + duplicates + NaN -> invalid
    expect(
      sanitizeRing2D([
        [BASE_E, BASE_N],
        [BASE_E + 1e-8, BASE_N],
        [NaN, BASE_N],
        [BASE_E + 10, BASE_N],
        [BASE_E + 10, BASE_N],
        [BASE_E, BASE_N],
      ]),
    ).toEqual([]);

    // Valid rectangle polluted with duplicate corners, Infinity, and a backtrack spike
    const cleaned = sanitizeRing2D([
      [BASE_E, BASE_N],
      [BASE_E, BASE_N + 1e-7],
      [Infinity, BASE_N],
      [BASE_E + 12, BASE_N],
      [BASE_E + 12, BASE_N + 5],
      [BASE_E + 12, BASE_N], // backtrack spike back to (BASE_E+12, BASE_N)
      [BASE_E + 12, BASE_N + 10],
      [BASE_E, BASE_N + 10],
      [BASE_E, BASE_N],
    ]);
    expect(cleaned.length).toBe(5);
    expect(cleaned[0]).toEqual(cleaned[cleaned.length - 1]);

    // Polygon with degenerate hole drops the bad hole while keeping valid outer
    const poly = sanitizePolygon2D([
      [
        [BASE_E, BASE_N],
        [BASE_E + 20, BASE_N],
        [BASE_E + 20, BASE_N + 20],
        [BASE_E, BASE_N + 20],
        [BASE_E, BASE_N],
      ],
      [
        [BASE_E + 5, BASE_N + 5],
        [BASE_E + 5, BASE_N + 5],
        [BASE_E + 6, BASE_N + 5],
      ],
    ]);
    expect(poly).not.toBeNull();
    expect(poly!.length).toBe(1);

    // GeometryCollection with empty & valid sub-geometries
    const extracted = sanitizeGeometryPolygons2D({
      type: 'GeometryCollection',
      geometries: [
        {
          type: 'Polygon',
          coordinates: [[[BASE_E, BASE_N], [BASE_E + 1, BASE_N], [BASE_E, BASE_N]]],
        },
        {
          type: 'Polygon',
          coordinates: [
            [
              [BASE_E, BASE_N],
              [BASE_E + 10, BASE_N],
              [BASE_E + 10, BASE_N + 10],
              [BASE_E, BASE_N + 10],
              [BASE_E, BASE_N],
            ],
          ],
        },
      ],
    });
    expect(extracted.length).toBe(1);
  });

  it('handles EPSG:3006 centroid/solar calc and malformed CRS/NaN inputs without throwing', () => {
    const layers = makeEmptyLayers();
    layers.planomrade = [
      {
        fid: 1,
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [BASE_E - 40, BASE_N - 40],
                [BASE_E + 40, BASE_N - 40],
                [BASE_E + 40, BASE_N + 40],
                [BASE_E - 40, BASE_N + 40],
                [BASE_E - 40, BASE_N - 40],
              ],
            ],
          ],
        },
        properties: { plan_uuid: 'p-3006' },
      },
    ];

    const centroid = computePlanCentroid(layers, 'EPSG:3006');
    expect(Number.isFinite(centroid.latDeg)).toBe(true);
    expect(Number.isFinite(centroid.lonDeg)).toBe(true);
    const sol = computeSolarPositionStockholm(
      '2027-06-21',
      '12:00',
      centroid.easting,
      centroid.northing,
      'EPSG:3006',
    );
    expect(sol.solOverHorisont).toBe(true);

    // Malformed CRS / NaN coords fall back safely instead of throwing
    const badSol = computeSolarPositionStockholm('2027-06-21', '12:00', NaN, Infinity, 'BAD_CRS');
    expect(badSol.solOverHorisont).toBe(true);
  });

  it('computes shadows cleanly & fast for courtyard block + 65 DWG buildings (incl. bowties, NaN, duplicates, distant buildings) and 6x6 sheet', async () => {
    const layers = makeEmptyLayers();
    layers.planomrade = [
      {
        fid: 1,
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [BASE_E - 55, BASE_N - 55],
                [BASE_E + 55, BASE_N - 55],
                [BASE_E + 55, BASE_N + 55],
                [BASE_E - 55, BASE_N + 55],
                [BASE_E - 55, BASE_N - 55],
              ],
            ],
          ],
        },
        properties: { plan_uuid: 'p-courtyard', plannamn: 'Kv Kringbyggt' },
      },
    ];

    // Courtyard proposed block (outer ring + inner courtyard hole) in EPSG:3006
    const courtyardBlock: EngineFeature = {
      fid: 10,
      geometry: {
        type: 'MultiPolygonZ',
        coordinates: [
          [
            [
              [BASE_E - 35, BASE_N - 35, 0],
              [BASE_E + 35, BASE_N - 35, 0],
              [BASE_E + 35, BASE_N + 35, 0],
              [BASE_E - 35, BASE_N + 35, 0],
              [BASE_E - 35, BASE_N - 35, 0],
            ],
            [
              [BASE_E - 18, BASE_N - 18, 0],
              [BASE_E - 18, BASE_N + 18, 0],
              [BASE_E + 18, BASE_N + 18, 0],
              [BASE_E + 18, BASE_N - 18, 0],
              [BASE_E - 18, BASE_N - 18, 0],
            ],
          ],
        ],
      },
      properties: {
        objekt_uuid: 'courtyard-1',
        part_type: 'facade',
        base_z_m: 0,
        top_z_m: 15,
        extrusion_m: 15,
        ground_z_rh2000: 0,
      },
    };
    layers.byggratt_3d = [courtyardBlock];

    // 65 DWG-style existing buildings: nearby, distant (800 m away), bowties, duplicates, NaN coords, courtyard hole
    const existingFeats: EngineFeature[] = [];
    for (let i = 0; i < 65; i++) {
      const isFar = i >= 25;
      const ringRadius = isFar ? 750 + (i % 5) * 120 : 65 + (i % 4) * 20;
      const angle = (i * 2.39996) % (Math.PI * 2);
      const cx = BASE_E + Math.cos(angle) * ringRadius;
      const cy = BASE_N + Math.sin(angle) * ringRadius;

      if (i === 0) {
        // Bowtie self-intersecting DWG polygon
        existingFeats.push({
          fid: i + 100,
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [cx - 8, cy - 8],
                [cx + 8, cy + 8],
                [cx + 8, cy - 8],
                [cx - 8, cy + 8],
                [cx - 8, cy - 8],
              ],
            ],
          },
          properties: { objekt_uuid: `dwg-${i}`, hojd_m: 12 },
        });
      } else if (i === 1) {
        // Degenerate ring with NaN + only 2 unique points (should be safely ignored)
        existingFeats.push({
          fid: i + 100,
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [cx, cy],
                [NaN, cy],
                [cx + 1e-8, cy],
                [cx + 5, cy],
                [cx, cy],
              ],
            ],
          },
          properties: { objekt_uuid: `dwg-${i}`, hojd_m: 10 },
        });
      } else if (i === 2) {
        // Existing courtyard building with hole + duplicate corners
        existingFeats.push({
          fid: i + 100,
          geometry: {
            type: 'MultiPolygon',
            coordinates: [
              [
                [
                  [cx - 16, cy - 16],
                  [cx - 16 + 1e-7, cy - 16],
                  [cx + 16, cy - 16],
                  [cx + 16, cy + 16],
                  [cx - 16, cy + 16],
                  [cx - 16, cy - 16],
                ],
                [
                  [cx - 6, cy - 6],
                  [cx - 6, cy + 6],
                  [cx + 6, cy + 6],
                  [cx + 6, cy - 6],
                  [cx - 6, cy - 6],
                ],
              ],
            ],
          },
          properties: { objekt_uuid: `dwg-${i}`, hojd_m: 14 },
        });
      } else {
        // L-shaped / jittered DWG building with duplicate corners
        existingFeats.push({
          fid: i + 100,
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [cx - 8, cy - 6],
                [cx - 8, cy - 6],
                [cx + 8, cy - 6],
                [cx + 8, cy + 2],
                [cx + 2, cy + 2],
                [cx + 2, cy + 8],
                [cx - 8, cy + 8],
                [cx - 8, cy - 6],
              ],
            ],
          },
          properties: { objekt_uuid: `dwg-${i}`, hojd_m: 10 + (i % 6) },
        });
      }
    }

    const sol = computeSolarPositionStockholm('2027-06-21', '12:00', BASE_E, BASE_N, 'EPSG:3006');
    const scene = prepareShadowScene({
      byggrattFeatures: layers.byggratt_3d,
      existingBuildingFeatures: existingFeats,
    });
    const shadowRes = computeVectorShadows(
      {
        byggrattFeatures: layers.byggratt_3d,
        existingBuildingFeatures: existingFeats,
        prepared: scene,
      },
      sol,
    );

    expect(shadowRes.aboveHorizon).toBe(true);
    expect(shadowRes.existingShadowAreaM2).toBeGreaterThan(500);
    expect(shadowRes.proposedTotalShadowAreaM2).toBeGreaterThan(shadowRes.existingShadowAreaM2);
    expect(shadowRes.additionalShadowAreaM2).toBeGreaterThan(500);
    // Proposed footprints include courtyard hole (area < 70x70 = 4900, expected 4900 - 36x36 = 3604)
    expect(shadowRes.proposedFootprints.length).toBe(1);
    expect(shadowRes.proposedFootprints[0].length).toBe(2);

    const project: PlanProject = {
      crs: 'EPSG:3006',
      metadata: {
        plan_uuid: 'p-courtyard',
        kommunkod: '0180',
        kommunnamn: 'Teststad',
        plannamn: 'Kv Kringbyggt',
        diarienummer: '2026-200',
        aktbeteckning: null,
        lagrum: 'PBL (2010:900)',
        status: 'Samråd',
        skede: 'Samråd',
        datum_paborjad: null,
        datum_beslut: null,
        datum_laga_kraft: null,
        genomforandetid_ar: 10,
        huvudmannaskap: 'Kommunalt',
        crs_plan: 'EPSG:3006',
        crs_hojd: 'RH 2000',
        grundkarta_datum: null,
        upprattad_av: null,
        katalog_release: '7',
        stadsdel: null,
        planchef: null,
        planhandlaggare: null,
        kartingenjor: null,
      },
      layers,
    };

    const gkLayers: GrundkartaLayerRenderItem[] = [
      {
        tableName: 'gk_befintliga_byggnader',
        visible: true,
        opacity: 1,
        features: existingFeats,
      },
      {
        tableName: 'gk_fastighetsgranser',
        visible: true,
        opacity: 1,
        features: [
          {
            fid: 1,
            geometry: {
              type: 'LineString',
              coordinates: [
                [BASE_E - 60, BASE_N],
                [NaN, BASE_N],
                [BASE_E + 60, BASE_N],
              ],
            },
            properties: {},
          },
        ],
      },
    ];

    const config: SheetLayoutConfig = {
      pageFormat: 'A3',
      orientation: 'landscape',
      scale: 1000,
      profileId: 'boverket_standard',
    };

    const painter = makeRecordingPainter();
    const t0 = performance.now();
    renderSolstudieSheetToPainter(painter, project, gkLayers, config, {
      dates: ['2027-03-20', '2027-05-01', '2027-06-21', '2027-08-01', '2027-09-23', '2027-12-21'],
      hours: [8, 10, 12, 14, 16, 18],
    });
    const elapsedMs = performance.now() - t0;

    expect(painter.nonFiniteCoords).toBe(0);
    expect(painter.fillCount).toBeGreaterThan(100);
    expect(painter.textCount).toBeGreaterThan(40);
    // 6x6 matrix with 65 DWG buildings should complete well under 3 seconds
    expect(elapsedMs).toBeLessThan(3000);

    const pdfBytes = await exportSolstudiePdfBytes(project, gkLayers, config);
    expect(new TextDecoder('ascii').decode(pdfBytes.slice(0, 5))).toBe('%PDF-');
    expect(pdfBytes.byteLength).toBeGreaterThan(2000);
  });
});
