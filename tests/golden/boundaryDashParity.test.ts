import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildSheetModel,
  extractPlanMetadata,
  gpkgLayersToEngineLayers,
  SBK_DASH_MM,
  type EngineFeature,
  type MultiPolygon2D,
  type PlanLayersMap,
  type PlanMetadata,
  type PlanProject,
} from '../../src/engine';
import { loadGpkg } from '../../src/io/gpkg';
import type { MapPainter } from '../../src/render/mapPainter';
import {
  renderMapToPainter,
  resolveCanonicalBoundaryPolylines,
  type MapViewport,
} from '../../src/render/mapView';
import { exportPlankartaPdfBytes, renderSheetToPainter } from '../../src/sheet/sheetPdf';
import { createFontkitTextMeasurer } from '../../src/sheet/textLayout';

interface RecordedStroke {
  readonly colorHex: string;
  readonly widthMm: number;
  readonly opacity: number;
  readonly dashMm: readonly number[];
  readonly lineCap: 'butt' | 'round' | 'square';
  readonly points: ReadonlyArray<readonly [number, number]>;
  readonly closed: boolean;
}

class RecordingPainter implements MapPainter {
  public readonly strokes: RecordedStroke[] = [];
  private fillHex = '#000000';
  private fillOp = 1.0;
  private strokeHex = '#000000';
  private strokeW = 0.25;
  private strokeOp = 1.0;
  private dashMm: number[] = [];
  private lineCap: 'butt' | 'round' | 'square' = 'butt';
  private lineJoin: 'miter' | 'round' | 'bevel' = 'miter';
  private stack: Array<{
    fillHex: string;
    fillOp: number;
    strokeHex: string;
    strokeW: number;
    strokeOp: number;
    dashMm: number[];
    lineCap: 'butt' | 'round' | 'square';
    lineJoin: 'miter' | 'round' | 'bevel';
  }> = [];
  private currentPts: Array<readonly [number, number]> = [];
  private isClosed = false;

  public save(): void {
    this.stack.push({
      fillHex: this.fillHex,
      fillOp: this.fillOp,
      strokeHex: this.strokeHex,
      strokeW: this.strokeW,
      strokeOp: this.strokeOp,
      dashMm: [...this.dashMm],
      lineCap: this.lineCap,
      lineJoin: this.lineJoin,
    });
  }

  public restore(): void {
    const prev = this.stack.pop();
    if (!prev) return;
    this.fillHex = prev.fillHex;
    this.fillOp = prev.fillOp;
    this.strokeHex = prev.strokeHex;
    this.strokeW = prev.strokeW;
    this.strokeOp = prev.strokeOp;
    this.dashMm = prev.dashMm;
    this.lineCap = prev.lineCap;
    this.lineJoin = prev.lineJoin;
  }

  public translate(): void {}
  public scale(): void {}
  public rotate(): void {}

  public beginPath(): void {
    this.currentPts = [];
    this.isClosed = false;
  }

  public moveTo(xMm: number, yMm: number): void {
    this.currentPts.push([xMm, yMm]);
  }

  public lineTo(xMm: number, yMm: number): void {
    this.currentPts.push([xMm, yMm]);
  }

  public closePath(): void {
    this.isClosed = true;
  }

  public rect(xMm: number, yMm: number, wMm: number, hMm: number): void {
    this.currentPts.push(
      [xMm, yMm],
      [xMm + wMm, yMm],
      [xMm + wMm, yMm + hMm],
      [xMm, yMm + hMm],
    );
    this.isClosed = true;
  }

  public arc(): void {}
  public clip(): void {}
  public fill(): void {}

  public stroke(): void {
    if (this.currentPts.length < 2) return;
    this.strokes.push({
      colorHex: this.strokeHex,
      widthMm: this.strokeW,
      opacity: this.strokeOp,
      dashMm: [...this.dashMm],
      lineCap: this.lineCap,
      points: [...this.currentPts],
      closed: this.isClosed,
    });
  }

  public setFill(colorHex: string, opacity = 1.0): void {
    this.fillHex = colorHex;
    this.fillOp = opacity;
  }

  public setStroke(colorHex: string, widthMm: number, opacity = 1.0): void {
    this.strokeHex = colorHex;
    this.strokeW = widthMm;
    this.strokeOp = opacity;
  }

  public setDash(dashMm: readonly number[]): void {
    this.dashMm = [...dashMm];
  }

  public setLineCap(cap: 'butt' | 'round' | 'square'): void {
    this.lineCap = cap;
  }

  public setLineJoin(join: 'miter' | 'round' | 'bevel'): void {
    this.lineJoin = join;
  }

  public setBlendMultiply(): void {}
  public setFont(): void {}
  public drawText(): void {}
}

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

function polyFeature(
  ring: ReadonlyArray<readonly [number, number]>,
  props: Record<string, string | number | boolean | null>,
  fid = 1,
): EngineFeature {
  const coords: MultiPolygon2D = [[ring.map(([x, y]): [number, number] => [x, y])]];
  return {
    fid,
    geometry: { type: 'MultiPolygon', coordinates: coords },
    properties: props,
  };
}

function makeMeta(): PlanMetadata {
  return {
    plan_uuid: '11111111-1111-4111-8111-111111111111',
    kommunkod: '0180',
    kommunnamn: 'Stockholms stad',
    plannamn: 'Detaljplan för Kvarteret Streckparitet',
    diarienummer: '2026-0999',
    aktbeteckning: '0180K-P99',
    lagrum: 'PBL (2010:900)',
    status: 'Pågående',
    skede: 'Samråd',
    datum_paborjad: '2026-01-10',
    datum_beslut: null,
    datum_laga_kraft: null,
    genomforandetid_ar: 10,
    huvudmannaskap: 'Kommunalt',
    crs_plan: 'EPSG:3011',
    crs_hojd: 'RH 2000',
    grundkarta_datum: '2026-01-01',
    upprattad_av: 'SBK',
    katalog_release: '7 (20251201)',
    stadsdel: null,
    planchef: null,
    planhandlaggare: null,
    kartingenjor: null,
  };
}

const TEST_VP: MapViewport = {
  boxMm: [0, 0, 300, 300],
  centerE: 50,
  centerN: 50,
  scale: 500,
  originE: 50,
  originN: 50,
  fs: 1.0,
};

function approxEq(a: number, b: number, tol = 1e-4): boolean {
  return Math.abs(a - b) <= tol;
}

describe('Boundary dash parity, topological edge deduplication & priority', () => {
  it('deduplicates shared B + GATA edge (opposite windings) and suppresses outer edges under planomradesgrans', () => {
    const layers = makeEmptyLayers();
    const meta = makeMeta();
    layers.planomrade = [
      polyFeature(
        [
          [0, 0],
          [100, 0],
          [100, 100],
          [0, 100],
          [0, 0],
        ],
        { ...meta },
      ),
    ];
    // Opposite winding on B (CCW) vs GATA (CW) along shared E=50 edge
    layers.anvandningsomrade = [
      polyFeature(
        [
          [0, 0],
          [50, 0],
          [50, 100],
          [0, 100],
          [0, 0],
        ],
        {
          objekt_uuid: 'b-1',
          primar_beteckning: 'B',
          anvandningsform: 'Kvartersmark',
          farg_namn: 'Gul',
        },
        1,
      ),
      polyFeature(
        [
          [50, 0],
          [50, 100],
          [100, 100],
          [100, 0],
          [50, 0],
        ],
        {
          objekt_uuid: 'gata-1',
          primar_beteckning: 'GATA',
          anvandningsform: 'Allmän plats',
          farg_namn: 'Ljusgrå',
        },
        2,
      ),
    ];

    const resolved = resolveCanonicalBoundaryPolylines(layers, TEST_VP);
    expect(resolved.planomradesgrans.length).toBe(1);
    expect(resolved.planomradesgrans[0].closed).toBe(true);

    // Outer edges of B and GATA coincide with planomradesgrans -> suppressed!
    // Only the single shared interior B/GATA edge (E=50) remains, drawn ONCE.
    expect(resolved.anvandningsgrans.length).toBe(1);
    expect(resolved.anvandningsgrans[0].closed).toBe(false);
    expect(resolved.anvandningsgrans[0].points.length).toBe(2);

    const [p0, p1] = resolved.anvandningsgrans[0].points;
    // Both points at E=50 -> paperX = 150 mm; canonical orientation goes smaller Y -> larger Y
    expect(approxEq(p0[0], 150)).toBe(true);
    expect(approxEq(p1[0], 150)).toBe(true);
    expect(p0[1]).toBeLessThan(p1[1]);
    expect(approxEq(p0[1], 50)).toBe(true);
    expect(approxEq(p1[1], 250)).toBe(true);

    // Verify rendered strokes on MapPainter
    const painter = new RecordingPainter();
    renderMapToPainter(
      painter,
      {
        planLayers: layers,
        grundkartaLayers: [],
        profileId: 'stockholm_stil',
        showGrid: false,
        showPlanLabels: false,
      },
      TEST_VP,
    );

    const anvStrokes = painter.strokes.filter(
      (s) =>
        s.dashMm.length === 4 &&
        approxEq(s.widthMm, 0.35) &&
        approxEq(s.dashMm[0], SBK_DASH_MM.dashdot[0]),
    );
    expect(anvStrokes.length).toBe(1);
    expect(anvStrokes[0].points.length).toBe(2);
    expect(anvStrokes[0].lineCap).toBe('butt');
  });

  it('deduplicates overlapping egenskapsomrade (Prickmark, h1, o1) and splits/suppresses collinear overlaps under higher tiers', () => {
    const layers = makeEmptyLayers();
    const meta = makeMeta();
    layers.planomrade = [
      polyFeature(
        [
          [0, 0],
          [100, 0],
          [100, 100],
          [0, 100],
          [0, 0],
        ],
        { ...meta },
      ),
    ];
    layers.anvandningsomrade = [
      polyFeature(
        [
          [0, 0],
          [50, 0],
          [50, 100],
          [0, 100],
          [0, 0],
        ],
        { objekt_uuid: 'b-1', primar_beteckning: 'B', anvandningsform: 'Kvartersmark' },
        1,
      ),
      polyFeature(
        [
          [50, 0],
          [100, 0],
          [100, 100],
          [50, 100],
          [50, 0],
        ],
        { objekt_uuid: 'g-1', primar_beteckning: 'GATA', anvandningsform: 'Allmän plats' },
        2,
      ),
    ];

    // o1 covers full B [0..50, 0..100] -> 100% covered by planomradesgrans + anvandningsgrans
    // Prickmark covers [0..20, 0..60] -> interior E=20 (0..60) & N=60 (0..20)
    // h1 covers [0..50, 0..60] -> shares N=60 [0..20] with Prickmark and E=50 with anvandningsgrans
    // Cross-boundary egenskapsomrade spanning [20..80, 20..80] has edge N=80 from E=20..80,
    // wait: at N=80 it crosses E=50 (perpendicular), and let's also add one sharing [30..70, 0..40]
    // wait: to test partial collinear split against anvandningsgrans: add an anvandningsomrade divider?
    // Even simpler: add egenskapsomrade spanning [0..100, 0..100] or edge along E=50 from N=0..100
    // wait: E=50 is anvandningsgrans from N=0..100. Let's make an egenskapsomrade covering [30..50, 20..80]
    // -> its right edge E=50 [20..80] is suppressed by anvandningsgrans!
    layers.egenskapsomrade = [
      polyFeature(
        [
          [0, 0],
          [50, 0],
          [50, 100],
          [0, 100],
          [0, 0],
        ],
        { objekt_uuid: 'eg-o1', beteckning: 'o₁', sekundar_grans: 0 },
        1,
      ),
      polyFeature(
        [
          [0, 0],
          [20, 0],
          [20, 60],
          [0, 60],
          [0, 0],
        ],
        { objekt_uuid: 'eg-prick', symbol_typ: 'prickmark', sekundar_grans: 0 },
        2,
      ),
      polyFeature(
        [
          [0, 0],
          [50, 0],
          [50, 60],
          [0, 60],
          [0, 0],
        ],
        { objekt_uuid: 'eg-h1', beteckning: 'h₁', sekundar_grans: 0 },
        3,
      ),
    ];

    const painter = new RecordingPainter();
    renderMapToPainter(
      painter,
      {
        planLayers: layers,
        grundkartaLayers: [],
        profileId: 'stockholm_stil',
        showGrid: false,
        showPlanLabels: false,
      },
      TEST_VP,
    );

    const resolved = resolveCanonicalBoundaryPolylines(layers, TEST_VP);
    // Remaining egenskapsgrans edges are ONLY:
    // - E=20 from N=0..60 (paper x = 90, y = 130..250)
    // - N=60 from E=0..50 (paper y = 130, x = 50..150, deduplicated across Prickmark + h1!)
    // Total paper length = 120 mm + 100 mm = 220 mm (NO edge on E=50 or outer plan boundary!)
    const totalEgLenMm = resolved.egenskapsgrans.reduce((sum, pl) => {
      let len = 0;
      for (let i = 0; i < pl.points.length - 1; i++) {
        len += Math.hypot(
          pl.points[i + 1][0] - pl.points[i][0],
          pl.points[i + 1][1] - pl.points[i][1],
        );
      }
      return sum + len;
    }, 0);
    expect(totalEgLenMm).toBeCloseTo(220, 2);

    // Verify draw order: egenskapsgrans stroked BEFORE anvandningsgrans, planomradesgrans LAST
    const firstEgIdx = painter.strokes.findIndex(
      (s) => s.dashMm.length === 2 && approxEq(s.dashMm[0], SBK_DASH_MM.dash[0]),
    );
    const firstAnvIdx = painter.strokes.findIndex(
      (s) => s.dashMm.length === 4 && approxEq(s.dashMm[0], SBK_DASH_MM.dashdot[0]),
    );
    const lastPlanIdx = painter.strokes.reduce(
      (last, s, idx) => (s.dashMm.length === 0 && approxEq(s.widthMm, 0.7) ? idx : last),
      -1,
    );
    expect(firstEgIdx).toBeGreaterThanOrEqual(0);
    expect(firstAnvIdx).toBeGreaterThan(firstEgIdx);
    expect(lastPlanIdx).toBeGreaterThan(firstAnvIdx);
  });

  it('splits lower-priority subsegments collinear with higher-priority segments and handles sekundar_egenskapsgrans', () => {
    const layers = makeEmptyLayers();
    const meta = makeMeta();
    // Partial anvandningsomrade along E=20..70, N=30..80 (shares part of N=30)
    layers.planomrade = [
      polyFeature(
        [
          [0, 0],
          [100, 0],
          [100, 100],
          [0, 100],
          [0, 0],
        ],
        { ...meta },
      ),
    ];
    layers.anvandningsomrade = [
      polyFeature(
        [
          [20, 30],
          [70, 30],
          [70, 80],
          [20, 80],
          [20, 30],
        ],
        { objekt_uuid: 'b-inner', primar_beteckning: 'B', anvandningsform: 'Kvartersmark' },
      ),
    ];
    // egenskapsomrade has a horizontal edge at N=30 from E=10..90 -> middle [20..70] overlaps anvandningsgrans!
    layers.egenskapsomrade = [
      polyFeature(
        [
          [10, 10],
          [90, 10],
          [90, 30],
          [10, 30],
          [10, 10],
        ],
        { objekt_uuid: 'eg-split', beteckning: 'h₁', sekundar_grans: 0 },
        1,
      ),
      // sekundar_egenskapsgrans overlaps egenskapsgrans along N=10 [10..90] and shares E=50 with itself
      polyFeature(
        [
          [10, 10],
          [50, 10],
          [50, 25],
          [10, 25],
          [10, 10],
        ],
        { objekt_uuid: 'sec-1', beteckning: 'p₁', sekundar_grans: 1 },
        2,
      ),
      polyFeature(
        [
          [50, 10],
          [90, 10],
          [90, 25],
          [50, 25],
          [50, 10],
        ],
        { objekt_uuid: 'sec-2', beteckning: 'p₂', sekundar_grans: 1 },
        3,
      ),
    ];

    const resolved = resolveCanonicalBoundaryPolylines(layers, TEST_VP);

    // Along N=30 (paper y = 190): [20..70] suppressed by anvandningsgrans, leaving E=10..20 and E=70..90!
    // Those two split pieces chain onto the left (E=10) and right (E=90) sides of eg-split,
    // leaving an OPEN chain (closed === false) with total length:
    // bottom (80m = 160mm) + left (20m = 40mm) + right (20m = 40mm) + split tops (10m + 20m = 60mm) = 300 mm
    const totalEgLenMm = resolved.egenskapsgrans.reduce((sum, pl) => {
      let len = 0;
      for (let i = 0; i < pl.points.length - 1; i++) {
        len += Math.hypot(
          pl.points[i + 1][0] - pl.points[i][0],
          pl.points[i + 1][1] - pl.points[i][1],
        );
      }
      return sum + len;
    }, 0);
    expect(totalEgLenMm).toBeCloseTo(300, 2);
    expect(resolved.egenskapsgrans.every((pl) => !pl.closed)).toBe(true);

    // sekundar_egenskapsgrans:
    // - bottom N=10 [10..90] suppressed by egenskapsgrans
    // - left E=10 [10..25] & right E=90 [10..25] suppressed by egenskapsgrans!
    // - ONLY top N=25 [10..90] (160mm) and shared divider E=50 [10..25] (30mm) remain!
    const totalSecLenMm = resolved.sekundar_egenskapsgrans.reduce((sum, pl) => {
      let len = 0;
      for (let i = 0; i < pl.points.length - 1; i++) {
        len += Math.hypot(
          pl.points[i + 1][0] - pl.points[i][0],
          pl.points[i + 1][1] - pl.points[i][1],
        );
      }
      return sum + len;
    }, 0);
    expect(totalSecLenMm).toBeCloseTo(190, 2);
    expect(resolved.sekundar_egenskapsgrans.every((pl) => !pl.closed)).toBe(true);
  });

  it('matches GRÄNSBETECKNINGAR swatch dash patterns and widths in sheetPdf.ts (B2 Plankarta PDF)', async () => {
    const layers = makeEmptyLayers();
    const meta = makeMeta();
    layers.planomrade = [
      polyFeature(
        [
          [0, 0],
          [100, 0],
          [100, 100],
          [0, 100],
          [0, 0],
        ],
        { ...meta },
      ),
    ];
    layers.anvandningsomrade = [
      polyFeature(
        [
          [0, 0],
          [50, 0],
          [50, 100],
          [0, 100],
          [0, 0],
        ],
        {
          objekt_uuid: 'b-1',
          primar_beteckning: 'B',
          kombinerad_beteckning: 'B',
          anvandningsform: 'Kvartersmark',
          formulering: 'Bostäder',
          farg_namn: 'Gul',
        },
        1,
      ),
      polyFeature(
        [
          [50, 0],
          [100, 0],
          [100, 100],
          [50, 100],
          [50, 0],
        ],
        {
          objekt_uuid: 'g-1',
          primar_beteckning: 'GATA',
          kombinerad_beteckning: 'GATA',
          anvandningsform: 'Allmän plats',
          formulering: 'Gata',
          farg_namn: 'Ljusgrå',
        },
        2,
      ),
    ];
    layers.egenskapsomrade = [
      polyFeature(
        [
          [10, 10],
          [40, 10],
          [40, 90],
          [10, 90],
          [10, 10],
        ],
        {
          objekt_uuid: 'eg-1',
          anvandningsform: 'Kvartersmark',
          kategori: 'Utformning',
          beteckning: 'h₁',
          formulering: 'Högsta nockhöjd är 15 meter.',
          sekundar_grans: 0,
        },
        1,
      ),
    ];
    layers.planbestammelser = [
      {
        fid: 1,
        geometry: null,
        properties: {
          beteckning: 'B',
          formulering: 'Bostäder',
          anvandningsform: 'Kvartersmark',
          bfs_sektion: 2,
        },
      },
      {
        fid: 2,
        geometry: null,
        properties: {
          beteckning: 'GATA',
          formulering: 'Gata',
          anvandningsform: 'Allmän plats',
          bfs_sektion: 2,
        },
      },
      {
        fid: 3,
        geometry: null,
        properties: {
          beteckning: 'h₁',
          formulering: 'Högsta nockhöjd är 15 meter.',
          kategori: 'Höjd',
          bfs_sektion: 4,
        },
      },
    ];

    const project: PlanProject = { crs: 'EPSG:3011', metadata: meta, layers };
    const measurer = createFontkitTextMeasurer();
    const model = buildSheetModel(
      project,
      false,
      {
        pageFormat: 'B2',
        orientation: 'landscape',
        scale: 500,
        profileId: 'stockholm_stil',
      },
      {},
      measurer,
    );
    expect(model.fs).toBeCloseTo(1.0, 6);

    const sheetPainter = new RecordingPainter();
    renderSheetToPainter(sheetPainter, model, project, []);

    const [mapX, mapY, mapW, mapH] = model.boxes['map'];
    const isInsideMap = (s: RecordedStroke): boolean =>
      s.points.every(
        ([px, py]) => px >= mapX - 0.1 && px <= mapX + mapW + 0.1 && py >= mapY - 0.1 && py <= mapY + mapH + 0.1,
      );

    // Map strokes vs Legend (GRÄNSBETECKNINGAR) swatch strokes
    const mapAnv = sheetPainter.strokes.filter(
      (s) => isInsideMap(s) && s.dashMm.length === 4 && approxEq(s.widthMm, 0.35),
    );
    const legAnv = sheetPainter.strokes.filter(
      (s) => !isInsideMap(s) && s.dashMm.length === 4 && approxEq(s.widthMm, 0.35),
    );
    expect(mapAnv.length).toBe(1);
    expect(legAnv.length).toBe(1);
    expect(mapAnv[0].dashMm).toEqual(Array.from(SBK_DASH_MM.dashdot));
    expect(legAnv[0].dashMm).toEqual(mapAnv[0].dashMm);
    expect(legAnv[0].widthMm).toBeCloseTo(mapAnv[0].widthMm, 6);

    const mapEg = sheetPainter.strokes.filter(
      (s) => isInsideMap(s) && s.dashMm.length === 2 && approxEq(s.widthMm, 0.3),
    );
    const legEg = sheetPainter.strokes.filter(
      (s) => !isInsideMap(s) && s.dashMm.length === 2 && approxEq(s.widthMm, 0.3),
    );
    expect(mapEg.length).toBe(1);
    expect(legEg.length).toBe(1);
    expect(mapEg[0].dashMm).toEqual(Array.from(SBK_DASH_MM.dash));
    expect(legEg[0].dashMm).toEqual(mapEg[0].dashMm);
    expect(legEg[0].widthMm).toBeCloseTo(mapEg[0].widthMm, 6);

    // Verify full PDF byte export succeeds cleanly
    const pdfBytes = await exportPlankartaPdfBytes(model, project, []);
    expect(pdfBytes.byteLength).toBeGreaterThan(5000);
    expect(Buffer.from(pdfBytes.slice(0, 8)).toString('ascii')).toContain('%PDF-');
  });

  it('chains multi-segment shared curves into a single continuous polyline without resetting dash phase per chord', () => {
    const layers = makeEmptyLayers();
    const meta = makeMeta();
    // 10 short chords (~2.5 m = 5 mm at 1:500) along a curved boundary between B and GATA
    const arcPts: Array<[number, number]> = [];
    for (let i = 0; i <= 10; i++) {
      const t = (i / 10) * Math.PI * 0.5;
      arcPts.push([50 + 20 * Math.cos(t), 50 + 20 * Math.sin(t)]);
    }
    const bRing: Array<[number, number]> = [[0, 0], [70, 0], ...arcPts, [0, 70], [0, 0]];
    const gRing: Array<[number, number]> = [
      [70, 0],
      [100, 0],
      [100, 100],
      [0, 100],
      [0, 70],
      ...[...arcPts].reverse(),
      [70, 0],
    ];
    layers.planomrade = [
      polyFeature(
        [
          [0, 0],
          [100, 0],
          [100, 100],
          [0, 100],
          [0, 0],
        ],
        { ...meta },
      ),
    ];
    layers.anvandningsomrade = [
      polyFeature(bRing, { objekt_uuid: 'b-arc', primar_beteckning: 'B' }, 1),
      polyFeature(gRing, { objekt_uuid: 'g-arc', primar_beteckning: 'GATA' }, 2),
    ];

    const resolved = resolveCanonicalBoundaryPolylines(layers, TEST_VP);
    // Entire shared arc between (70,50) and (50,70) + (70,0)-(70,50) + (50,70)-(0,70)
    // chains into ONE single continuous polyline instead of 12 separate chord subpaths!
    expect(resolved.anvandningsgrans.length).toBe(1);
    expect(resolved.anvandningsgrans[0].points.length).toBe(13);
  });

  it('deduplicates all shared edges on fixtures/demo/demo_kvarter.gpkg and matches GRÄNSBETECKNINGAR dash parity', async () => {
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = path.dirname(__filename);
    const demoPath = path.resolve(__dirname, '..', '..', 'fixtures', 'demo', 'demo_kvarter.gpkg');
    const doc = await loadGpkg(new Uint8Array(fs.readFileSync(demoPath)));
    const layers = gpkgLayersToEngineLayers(doc.layers);
    const meta = extractPlanMetadata(layers.planomrade) ?? makeMeta();
    const project: PlanProject = { crs: 'EPSG:3011', metadata: meta, layers };
    const measurer = createFontkitTextMeasurer();
    const model = buildSheetModel(
      project,
      false,
      { pageFormat: 'B2', orientation: 'landscape', scale: 500, profileId: 'stockholm_stil' },
      {},
      measurer,
    );

    const vp: MapViewport = {
      boxMm: model.boxes['map'],
      centerE: model.mapCenter[0],
      centerN: model.mapCenter[1],
      scale: model.effectiveScale,
      originE: model.mapCenter[0],
      originN: model.mapCenter[1],
      fs: model.fs,
    };

    const resolved = resolveCanonicalBoundaryPolylines(layers, vp);
    // Verify no segment in anvandningsgrans or egenskapsgrans duplicates any equal/higher-tier segment
    const allSegs: Array<{ tierIdx: number; ax: number; ay: number; bx: number; by: number }> = [];
    const tiers = [
      resolved.planomradesgrans,
      resolved.anvandningsgrans,
      resolved.egenskapsgrans,
      resolved.sekundar_egenskapsgrans,
    ];
    tiers.forEach((pls, tierIdx) => {
      for (const pl of pls) {
        for (let i = 0; i < pl.points.length - 1; i++) {
          allSegs.push({
            tierIdx,
            ax: pl.points[i][0],
            ay: pl.points[i][1],
            bx: pl.points[i + 1][0],
            by: pl.points[i + 1][1],
          });
        }
      }
    });

    // Check pairwise: no two segments across any tiers share a collinear overlap > 0.05 mm
    for (let i = 0; i < allSegs.length; i++) {
      const a = allSegs[i];
      const alen = Math.hypot(a.bx - a.ax, a.by - a.ay);
      if (alen <= 0.05) continue;
      const ux = (a.bx - a.ax) / alen;
      const uy = (a.by - a.ay) / alen;
      for (let j = i + 1; j < allSegs.length; j++) {
        const b = allSegs[j];
        const blen = Math.hypot(b.bx - b.ax, b.by - b.ay);
        if (blen <= 0.05) continue;
        const bux = (b.bx - b.ax) / blen;
        const buy = (b.by - b.ay) / blen;
        if (Math.abs(ux * bux + uy * buy) < 0.9998) continue;
        const t0 = (b.ax - a.ax) * ux + (b.ay - a.ay) * uy;
        const t1 = (b.bx - a.ax) * ux + (b.by - a.ay) * uy;
        const ov = Math.min(alen, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1));
        if (ov <= 0.05) continue;
        const dA = Math.abs((b.ax - a.ax) * -uy + (b.ay - a.ay) * ux);
        const dB = Math.abs((b.bx - a.ax) * -uy + (b.by - a.ay) * ux);
        expect(Math.max(dA, dB)).toBeGreaterThan(0.01);
      }
    }

    const sheetPainter = new RecordingPainter();
    renderSheetToPainter(sheetPainter, model, project, []);
    const [mapX, mapY, mapW, mapH] = model.boxes['map'];
    const isInsideMap = (s: RecordedStroke): boolean =>
      s.points.every(
        ([px, py]) => px >= mapX - 0.1 && px <= mapX + mapW + 0.1 && py >= mapY - 0.1 && py <= mapY + mapH + 0.1,
      );
    const mapAnv = sheetPainter.strokes.filter(
      (s) => isInsideMap(s) && s.dashMm.length === 4 && approxEq(s.widthMm, 0.35),
    );
    const legAnv = sheetPainter.strokes.filter(
      (s) => !isInsideMap(s) && s.dashMm.length === 4 && approxEq(s.widthMm, 0.35),
    );
    expect(mapAnv.length).toBeGreaterThan(0);
    expect(legAnv.length).toBe(1);
    expect(mapAnv[0].dashMm).toEqual(legAnv[0].dashMm);
  });
});
