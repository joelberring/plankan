import { describe, expect, it } from 'vitest';
import {
  build3dEnvelope,
  pointInPolygon2D,
  type Coord2D,
  type EngineFeature,
  type EngineGeometry,
  type Polygon2D,
  type Polygon3D,
  type Ring2D,
} from '../../src/engine';
import { buildVolumeObjMtl } from '../../src/three/objExport';

function makeRectRing(x0: number, y0: number, x1: number, y1: number): Ring2D {
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
    [x0, y0],
  ];
}

function makeAnvFeature(rings: Polygon2D, beteckning = 'B'): EngineFeature {
  return {
    fid: 1,
    geometry: {
      type: 'Polygon',
      coordinates: rings,
    },
    properties: {
      objekt_uuid: 'anv-courtyard-1',
      primar_beteckning: beteckning,
      anvandningsform: 'Kvartersmark',
    },
  };
}

function makeEgFeature(
  rings: Polygon2D,
  props: Record<string, string | number | null>,
): EngineFeature {
  return {
    fid: 2,
    geometry: {
      type: 'Polygon',
      coordinates: rings,
    },
    properties: {
      objekt_uuid: `eg-${String(props.beteckning ?? 'x')}`,
      ...props,
    },
  };
}

function extractRoofFaces(geom: EngineGeometry | null): Polygon3D[] {
  if (!geom || geom.type !== 'MultiPolygonZ') return [];
  return geom.coordinates as unknown as Polygon3D[];
}

function pointInTri2D(
  px: number,
  py: number,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
): boolean {
  const s1 = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
  const s2 = (c[0] - b[0]) * (py - b[1]) - (c[1] - b[1]) * (px - b[0]);
  const s3 = (a[0] - c[0]) * (py - c[1]) - (a[1] - c[1]) * (px - c[0]);
  const hasNeg = s1 < -1e-6 || s2 < -1e-6 || s3 < -1e-6;
  const hasPos = s1 > 1e-6 || s2 > 1e-6 || s3 > 1e-6;
  return !(hasNeg && hasPos);
}

function evalZAtPointOnFaces(
  faces: readonly Polygon3D[],
  px: number,
  py: number,
): number[] {
  const zs: number[] = [];
  for (const face of faces) {
    if (face.length === 0 || face[0].length < 4) continue;
    const poly2d = face.map((r) => r.map(([x, y]): [number, number] => [x, y]));
    // Check boundary proximity or inside
    let onBoundaryOrInside = pointInPolygon2D(px, py, poly2d);
    if (!onBoundaryOrInside) {
      for (const ring of face) {
        for (let i = 0; i < ring.length - 1; i++) {
          const ax = ring[i][0];
          const ay = ring[i][1];
          const bx = ring[i + 1][0];
          const by = ring[i + 1][1];
          const dx = bx - ax;
          const dy = by - ay;
          const lenSq = dx * dx + dy * dy;
          const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
          if (Math.hypot(px - (ax + t * dx), py - (ay + t * dy)) < 1e-3) {
            onBoundaryOrInside = true;
            break;
          }
        }
        if (onBoundaryOrInside) break;
      }
    }
    if (!onBoundaryOrInside) continue;

    // Fit plane from 3 non-collinear vertices of outer ring
    const ring = face[0].slice(0, -1);
    let fitted = false;
    for (let i = 1; i + 1 < ring.length; i++) {
      const p0 = ring[0];
      const p1 = ring[i];
      const p2 = ring[i + 1];
      const ux = p1[0] - p0[0];
      const uy = p1[1] - p0[1];
      const uz = p1[2] - p0[2];
      const vx = p2[0] - p0[0];
      const vy = p2[1] - p0[1];
      const vz = p2[2] - p0[2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      if (Math.abs(nz) > 1e-6) {
        const z = p0[2] - (nx * (px - p0[0]) + ny * (py - p0[1])) / nz;
        zs.push(z);
        fitted = true;
        break;
      }
    }
    if (!fitted) zs.push(ring[0][2]);
  }
  return zs;
}

describe('Courtyard 3D Roofs (wing-specific slopes without giant courtyard gables)', () => {
  const ox = 150400;
  const oy = 6574000;
  // 60m x 80m outer block with 32m x 52m courtyard hole => uniform 14m wings (wingHalfDepth = 7m)
  const outerRing = makeRectRing(ox, oy, ox + 60, oy + 80);
  const holeRingCW: Ring2D = makeRectRing(ox + 14, oy + 14, ox + 46, oy + 66)
    .slice()
    .reverse() as Coord2D[];

  it('builds wing-specific sadeltak roofs for a courtyard block (h1=15, o1=20 deg) with local eaves drop, dual slopes, max ridge <= 15m, no giant gables, and open courtyard center', () => {
    const anv = makeAnvFeature([outerRing], 'B');
    const prick = makeEgFeature([makeRectRing(ox + 14, oy + 14, ox + 46, oy + 66)], {
      beteckning: 'prickmark',
      symbol_typ: 'prickmark',
      formulering: 'Marken får inte förses med byggnad',
    });
    const h1 = makeEgFeature([outerRing], {
      beteckning: 'h1',
      kategori: 'Höjd',
      formulering: 'Högsta nockhöjd är 15 meter',
    });
    const o1 = makeEgFeature([outerRing], {
      beteckning: 'o1',
      kategori: 'Utformning',
      formulering: 'Största takvinkel är 20 grader',
    });

    const env = build3dEnvelope(
      {
        planomrade: [makeEgFeature([outerRing], { beteckning: 'plan' })],
        anvandningsomrade: [anv],
        egenskapsomrade: [prick, h1, o1],
      },
      { defaultGroundZ: 0 },
    );

    const facades = env.features.filter((f) => f.properties.part_type === 'facade');
    const roofs = env.features.filter((f) => f.properties.part_type === 'roof');
    const gables = env.features.filter((f) => f.properties.part_type === 'gable');

    expect(facades.length).toBe(1);
    expect(roofs.length).toBe(1);
    // No giant gable walls stretching across the courtyard
    expect(gables.length).toBe(0);

    const roofFeat = roofs[0];
    const facadeFeat = facades[0];

    // Expected local wing half-depth = 7.0 m => rise = 7 * tan(20 deg) ≈ 2.548 m
    const expectedRise = 7.0 * Math.tan((20 * Math.PI) / 180);
    const expectedEaves = 15.0 - expectedRise;
    expect(roofFeat.properties.top_z_m).toBeCloseTo(15.0, 2);
    expect(facadeFeat.properties.top_z_m).toBeCloseTo(expectedEaves, 2);
    expect(facadeFeat.properties.top_z_m).toBeGreaterThan(12.0);

    const faces = extractRoofFaces(roofFeat.geometry);
    // 4 outer slopes + 4 courtyard slopes = 8 planar faces, each without holes
    expect(faces.length).toBe(8);
    for (const face of faces) {
      expect(face.length).toBe(1);
      for (const pt of face[0]) {
        expect(pt[2]).toBeLessThanOrEqual(15.001);
        expect(pt[2]).toBeGreaterThanOrEqual(expectedEaves - 1e-3);
      }
    }

    // Courtyard center must NOT be covered by any roof face
    const cx = ox + 30;
    const cy = oy + 40;
    for (const face of faces) {
      const poly2d = face.map((r) => r.map(([x, y]): [number, number] => [x, y]));
      expect(pointInPolygon2D(cx, cy, poly2d)).toBe(false);
    }

    // Verify each of the 4 wings slopes BOTH outward (toward street) and inward (toward courtyard) from ridge=15m
    const wingProbes: Array<{
      name: string;
      outer: [number, number];
      ridge: [number, number];
      inner: [number, number];
    }> = [
      { name: 'south', outer: [ox + 30, oy + 2], ridge: [ox + 30, oy + 7], inner: [ox + 30, oy + 12] },
      { name: 'north', outer: [ox + 30, oy + 78], ridge: [ox + 30, oy + 73], inner: [ox + 30, oy + 68] },
      { name: 'west', outer: [ox + 2, oy + 40], ridge: [ox + 7, oy + 40], inner: [ox + 12, oy + 40] },
      { name: 'east', outer: [ox + 58, oy + 40], ridge: [ox + 53, oy + 40], inner: [ox + 48, oy + 40] },
    ];

    for (const wp of wingProbes) {
      const zOut = evalZAtPointOnFaces(faces, wp.outer[0], wp.outer[1]);
      const zRidge = evalZAtPointOnFaces(faces, wp.ridge[0], wp.ridge[1]);
      const zIn = evalZAtPointOnFaces(faces, wp.inner[0], wp.inner[1]);
      expect(zOut.length, wp.name).toBeGreaterThanOrEqual(1);
      expect(zRidge.length, wp.name).toBeGreaterThanOrEqual(1);
      expect(zIn.length, wp.name).toBeGreaterThanOrEqual(1);

      const expected2m = expectedEaves + 2.0 * Math.tan((20 * Math.PI) / 180);
      expect(zOut[0]).toBeCloseTo(expected2m, 2);
      expect(zIn[0]).toBeCloseTo(expected2m, 2);
      expect(zRidge[0]).toBeCloseTo(15.0, 2);
      expect(zRidge[0]).toBeGreaterThan(zOut[0]);
      expect(zRidge[0]).toBeGreaterThan(zIn[0]);
    }
  });

  it('handles valmat and pulpettak cleanly on courtyard blocks without hole-crossing triangles', () => {
    for (const roofText of ['Valmat tak, största takvinkel 20 grader', 'Pulpettak, största takvinkel 20 grader']) {
      const isPulpet = roofText.toLowerCase().includes('pulpettak');
      const env = build3dEnvelope(
        {
          planomrade: [],
          anvandningsomrade: [makeAnvFeature([outerRing, holeRingCW], 'B')],
          egenskapsomrade: [
            makeEgFeature([outerRing], {
              beteckning: 'h1',
              kategori: 'Höjd',
              formulering: 'Högsta nockhöjd 15 meter',
            }),
            makeEgFeature([outerRing], {
              beteckning: 'f1',
              kategori: 'Utformning',
              formulering: roofText,
            }),
          ],
        },
        { defaultGroundZ: 0 },
      );

      const roofFeat = env.features.find((f) => f.properties.part_type === 'roof');
      expect(roofFeat).toBeDefined();
      expect(roofFeat!.properties.top_z_m).toBeLessThanOrEqual(15.001);

      const faces = extractRoofFaces(roofFeat!.geometry);
      expect(faces.length).toBeGreaterThanOrEqual(4);
      for (const face of faces) {
        expect(face.length).toBe(1);
        const poly2d = face.map((r) => r.map(([x, y]): [number, number] => [x, y]));
        expect(pointInPolygon2D(ox + 30, oy + 40, poly2d)).toBe(false);
        for (const pt of face[0]) {
          expect(pt[2]).toBeLessThanOrEqual(15.001);
        }
      }

      if (isPulpet) {
        // Inner courtyard clerestory walls close the high side cleanly
        const walls = env.features.filter((f) => f.properties.part_type === 'gable');
        expect(walls.length).toBe(1);
        // Outer eaves lower than inner courtyard edge
        const zOut = evalZAtPointOnFaces(faces, ox + 30, oy + 1)[0];
        const zIn = evalZAtPointOnFaces(faces, ox + 30, oy + 13)[0];
        expect(zIn).toBeGreaterThan(zOut);
      }
    }
  });

  it('exports courtyard roofs to OBJ/MTL with consistent upward roof normals and no triangles covering the courtyard', () => {
    const env = build3dEnvelope(
      {
        planomrade: [],
        anvandningsomrade: [makeAnvFeature([outerRing, holeRingCW], 'B')],
        egenskapsomrade: [
          makeEgFeature([outerRing], {
            beteckning: 'h1',
            kategori: 'Höjd',
            formulering: 'Högsta nockhöjd 15 meter',
          }),
          makeEgFeature([outerRing], {
            beteckning: 'o1',
            kategori: 'Utformning',
            formulering: 'Största takvinkel är 20 grader',
          }),
        ],
      },
      { defaultGroundZ: 0 },
    );

    const objRes = buildVolumeObjMtl(env.features, { styleId: 'material' });
    expect(objRes.vertexCount).toBeGreaterThan(20);
    expect(objRes.faceCount).toBeGreaterThan(10);
    expect(objRes.materialCount).toBe(2);

    const verts: Array<[number, number, number]> = [];
    let currentObj = '';
    const roofTris: Array<readonly [[number, number, number], [number, number, number], [number, number, number]]> = [];
    const facadeTris: Array<readonly [[number, number, number], [number, number, number], [number, number, number]]> = [];

    for (const raw of objRes.obj.split(/\r?\n/)) {
      const line = raw.trim();
      if (line.startsWith('o ')) {
        currentObj = line.slice(2);
      } else if (line.startsWith('v ')) {
        const [, xs, ys, zs] = line.split(/\s+/);
        verts.push([Number(xs), Number(ys), Number(zs)]);
      } else if (line.startsWith('f ')) {
        const idxs = line.slice(2).split(/\s+/).map((n) => Number(n) - 1);
        const target = currentObj.startsWith('roof_') ? roofTris : currentObj.startsWith('facade_') ? facadeTris : null;
        if (!target) continue;
        for (let k = 1; k + 1 < idxs.length; k++) {
          target.push([verts[idxs[0]], verts[idxs[k]], verts[idxs[k + 1]]]);
        }
      }
    }

    expect(roofTris.length).toBeGreaterThanOrEqual(8);
    for (const [a, b, c] of roofTris) {
      const ux = b[0] - a[0];
      const uy = b[1] - a[1];
      const uz = b[2] - a[2];
      const vx = c[0] - a[0];
      const vy = c[1] - a[1];
      const vz = c[2] - a[2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const nLen = Math.hypot(nx, ny, nz);
      expect(nLen).toBeGreaterThan(1e-6);
      // Every roof triangle normal must point upward (+Z)
      expect(nz / nLen).toBeGreaterThan(0.5);
      // Local origin is center of block (0, 0), which is the courtyard center!
      expect(pointInTri2D(0, 0, a, b, c)).toBe(false);
    }

    for (const [a, b, c] of facadeTris) {
      // Facade top/bottom triangles must not cover courtyard center (0, 0)
      if (Math.abs(a[2] - b[2]) < 1e-4 && Math.abs(b[2] - c[2]) < 1e-4) {
        expect(pointInTri2D(0, 0, a, b, c)).toBe(false);
      }
    }
  });

  it('keeps simple hole-free buildings (footprint.length === 1) unchanged with standard MRR eaves and gable end walls', () => {
    // Simple 14m x 30m building without holes
    const simpleRing = makeRectRing(ox, oy, ox + 14, oy + 30);
    const env = build3dEnvelope(
      {
        planomrade: [],
        anvandningsomrade: [makeAnvFeature([simpleRing], 'B')],
        egenskapsomrade: [
          makeEgFeature([simpleRing], {
            beteckning: 'h1',
            kategori: 'Höjd',
            formulering: 'Högsta nockhöjd 15 meter',
          }),
          makeEgFeature([simpleRing], {
            beteckning: 'o1',
            kategori: 'Utformning',
            formulering: 'Största takvinkel är 20 grader',
          }),
        ],
      },
      { defaultGroundZ: 0 },
    );

    const facade = env.features.find((f) => f.properties.part_type === 'facade');
    const roof = env.features.find((f) => f.properties.part_type === 'roof');
    const gable = env.features.find((f) => f.properties.part_type === 'gable');

    expect(facade).toBeDefined();
    expect(roof).toBeDefined();
    expect(gable).toBeDefined();

    const expectedEaves = 15.0 - 7.0 * Math.tan((20 * Math.PI) / 180);
    expect(facade!.properties.top_z_m).toBeCloseTo(expectedEaves, 2);
    expect(roof!.properties.top_z_m).toBeCloseTo(15.0, 2);

    const roofFaces = extractRoofFaces(roof!.geometry);
    expect(roofFaces.length).toBe(2);
    const gableFaces = extractRoofFaces(gable!.geometry);
    expect(gableFaces.length).toBe(2);
  });

  it('supports rotated asymmetric-wing courtyards with accurate local wing ridges and zero gaps', () => {
    const rad = (28 * Math.PI) / 180;
    const rot = ([x, y]: readonly [number, number]): Coord2D => [
      ox + x * Math.cos(rad) - y * Math.sin(rad),
      oy + x * Math.sin(rad) + y * Math.cos(rad),
    ];
    // 60x80 outer, asymmetric hole [16,46]x[14,68] => wings W=16m (half=8), S=14m (half=7), E=14m (half=7), N=12m (half=6)
    const rotOuter: Ring2D = (
      [
        [0, 0],
        [60, 0],
        [60, 80],
        [0, 80],
        [0, 0],
      ] as const
    ).map(rot);
    const rotHoleCW: Ring2D = (
      [
        [16, 14],
        [16, 68],
        [46, 68],
        [46, 14],
        [16, 14],
      ] as const
    ).map(rot);

    const env = build3dEnvelope(
      {
        planomrade: [],
        anvandningsomrade: [makeAnvFeature([rotOuter, rotHoleCW], 'B')],
        egenskapsomrade: [
          makeEgFeature([rotOuter], {
            beteckning: 'h1',
            kategori: 'Höjd',
            formulering: 'Högsta nockhöjd 15 meter',
          }),
          makeEgFeature([rotOuter], {
            beteckning: 'o1',
            kategori: 'Utformning',
            formulering: 'Största takvinkel är 20 grader',
          }),
        ],
      },
      { defaultGroundZ: 0 },
    );

    const facade = env.features.find((f) => f.properties.part_type === 'facade');
    const roof = env.features.find((f) => f.properties.part_type === 'roof');
    expect(facade).toBeDefined();
    expect(roof).toBeDefined();

    // Widest wing half-depth = 8.0m => eaves = 15 - 8 * tan(20 deg) ≈ 12.088m
    const expectedEaves = 15.0 - 8.0 * Math.tan((20 * Math.PI) / 180);
    expect(facade!.properties.top_z_m).toBeCloseTo(expectedEaves, 2);
    expect(roof!.properties.top_z_m).toBeCloseTo(15.0, 2);

    const faces = extractRoofFaces(roof!.geometry);
    expect(faces.length).toBe(8);
    const center = rot([31, 41]);
    for (const face of faces) {
      expect(face.length).toBe(1);
      const poly2d = face.map((r) => r.map(([x, y]): [number, number] => [x, y]));
      expect(pointInPolygon2D(center[0], center[1], poly2d)).toBe(false);
    }

    // North wing is 12m wide (half=6m) => ridge = expectedEaves + 6 * tan(20 deg) < 15m
    const nRidge = rot([30, 74]);
    const wRidge = rot([8, 40]);
    const zNorth = evalZAtPointOnFaces(faces, nRidge[0], nRidge[1])[0];
    const zWest = evalZAtPointOnFaces(faces, wRidge[0], wRidge[1])[0];
    expect(zNorth).toBeCloseTo(expectedEaves + 6.0 * Math.tan((20 * Math.PI) / 180), 2);
    expect(zWest).toBeCloseTo(15.0, 2);
  });
});
