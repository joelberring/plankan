/**
 * Pure Uint8Array + DataView ISO WKB and OGC GeoPackage Binary (GPB) 2D+Z codec.
 * Zero Buffer polyfill; float64 coordinates throughout without rounding.
 */

export type WkbPoint = {
  readonly type: 'Point';
  readonly coordinates: readonly number[];
};

export type WkbLineString = {
  readonly type: 'LineString';
  readonly coordinates: readonly (readonly number[])[];
};

export type WkbPolygon = {
  readonly type: 'Polygon';
  readonly coordinates: readonly (readonly (readonly number[])[])[];
};

export type WkbMultiPoint = {
  readonly type: 'MultiPoint';
  readonly coordinates: readonly (readonly number[])[];
};

export type WkbMultiLineString = {
  readonly type: 'MultiLineString';
  readonly coordinates: readonly (readonly (readonly number[])[])[];
};

export type WkbMultiPolygon = {
  readonly type: 'MultiPolygon';
  readonly coordinates: readonly (readonly (readonly (readonly number[])[])[])[];
};

export type WkbGeometryCollection = {
  readonly type: 'GeometryCollection';
  readonly geometries: readonly WkbGeometry[];
};

export type WkbGeometry =
  | WkbPoint
  | WkbLineString
  | WkbPolygon
  | WkbMultiPoint
  | WkbMultiLineString
  | WkbMultiPolygon
  | WkbGeometryCollection;

export interface Bounds3D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

const ENVELOPE_SIZES: Record<number, number> = {
  0: 0,
  1: 32,
  2: 48,
  3: 48,
  4: 64,
};

function coordHasZ(coord: readonly number[]): boolean {
  return coord.length >= 3 && Number.isFinite(coord[2]);
}

export function geometryHasZ(geom: WkbGeometry): boolean {
  switch (geom.type) {
    case 'Point':
      return coordHasZ(geom.coordinates);
    case 'LineString':
      return geom.coordinates.some(coordHasZ);
    case 'Polygon':
      return geom.coordinates.some((ring) => ring.some(coordHasZ));
    case 'MultiPoint':
      return geom.coordinates.some(coordHasZ);
    case 'MultiLineString':
      return geom.coordinates.some((line) => line.some(coordHasZ));
    case 'MultiPolygon':
      return geom.coordinates.some((poly) => poly.some((ring) => ring.some(coordHasZ)));
    case 'GeometryCollection':
      return geom.geometries.some(geometryHasZ);
  }
}

export function geometryBounds(geom: WkbGeometry): Bounds3D | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let hasAny = false;
  let hasAnyZ = false;

  function visitCoord(c: readonly number[]): void {
    if (c.length < 2) return;
    const x = c[0];
    const y = c[1];
    hasAny = true;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (c.length >= 3 && Number.isFinite(c[2])) {
      hasAnyZ = true;
      const z = c[2];
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }

  function visitGeom(g: WkbGeometry): void {
    switch (g.type) {
      case 'Point':
        visitCoord(g.coordinates);
        break;
      case 'LineString':
      case 'MultiPoint':
        for (const c of g.coordinates) visitCoord(c);
        break;
      case 'Polygon':
      case 'MultiLineString':
        for (const part of g.coordinates) {
          for (const c of part) visitCoord(c);
        }
        break;
      case 'MultiPolygon':
        for (const poly of g.coordinates) {
          for (const ring of poly) {
            for (const c of ring) visitCoord(c);
          }
        }
        break;
      case 'GeometryCollection':
        for (const sub of g.geometries) visitGeom(sub);
        break;
    }
  }

  visitGeom(geom);
  if (!hasAny) return null;
  return {
    minX,
    minY,
    maxX,
    maxY,
    minZ: hasAnyZ ? minZ : 0,
    maxZ: hasAnyZ ? maxZ : 0,
  };
}

export function coerceGeometryType(geom: WkbGeometry, targetType: string | null): WkbGeometry {
  if (!targetType) return geom;
  const upper = targetType.toUpperCase();
  if (upper === 'MULTIPOLYGON') {
    if (geom.type === 'Polygon') {
      return { type: 'MultiPolygon', coordinates: [geom.coordinates] };
    }
    if (geom.type === 'MultiPolygon') return geom;
    if (geom.type === 'GeometryCollection') {
      const polys: (readonly (readonly (readonly number[])[])[])[] = [];
      for (const sub of geom.geometries) {
        if (sub.type === 'Polygon') polys.push(sub.coordinates);
        else if (sub.type === 'MultiPolygon') polys.push(...sub.coordinates);
      }
      return { type: 'MultiPolygon', coordinates: polys };
    }
  } else if (upper === 'MULTILINESTRING') {
    if (geom.type === 'LineString') {
      return { type: 'MultiLineString', coordinates: [geom.coordinates] };
    }
    if (geom.type === 'MultiLineString') return geom;
    if (geom.type === 'GeometryCollection') {
      const lines: (readonly (readonly number[])[])[] = [];
      for (const sub of geom.geometries) {
        if (sub.type === 'LineString') lines.push(sub.coordinates);
        else if (sub.type === 'MultiLineString') lines.push(...sub.coordinates);
      }
      return { type: 'MultiLineString', coordinates: lines };
    }
  } else if (upper === 'POINT') {
    if (geom.type === 'Point') return geom;
    if (geom.type === 'MultiPoint' && geom.coordinates.length > 0) {
      return { type: 'Point', coordinates: geom.coordinates[0] };
    }
  }
  return geom;
}

function wkbSize(geom: WkbGeometry, useZ: boolean): number {
  const coordBytes = useZ ? 24 : 16;
  switch (geom.type) {
    case 'Point':
      return 1 + 4 + coordBytes;
    case 'LineString':
      return 1 + 4 + 4 + geom.coordinates.length * coordBytes;
    case 'Polygon': {
      let size = 1 + 4 + 4;
      for (const ring of geom.coordinates) {
        size += 4 + ring.length * coordBytes;
      }
      return size;
    }
    case 'MultiPoint':
      return 1 + 4 + 4 + geom.coordinates.length * (1 + 4 + coordBytes);
    case 'MultiLineString': {
      let size = 1 + 4 + 4;
      for (const line of geom.coordinates) {
        size += 1 + 4 + 4 + line.length * coordBytes;
      }
      return size;
    }
    case 'MultiPolygon': {
      let size = 1 + 4 + 4;
      for (const poly of geom.coordinates) {
        size += 1 + 4 + 4;
        for (const ring of poly) {
          size += 4 + ring.length * coordBytes;
        }
      }
      return size;
    }
    case 'GeometryCollection': {
      let size = 1 + 4 + 4;
      for (const sub of geom.geometries) {
        size += wkbSize(sub, useZ);
      }
      return size;
    }
  }
}

function writeCoord(view: DataView, offset: number, coord: readonly number[], useZ: boolean): number {
  view.setFloat64(offset, coord[0], true);
  view.setFloat64(offset + 8, coord[1], true);
  if (useZ) {
    const z = coord.length >= 3 && Number.isFinite(coord[2]) ? coord[2] : 0;
    view.setFloat64(offset + 16, z, true);
    return offset + 24;
  }
  return offset + 16;
}

function writeCoordSeq(
  view: DataView,
  offset: number,
  coords: readonly (readonly number[])[],
  useZ: boolean,
): number {
  view.setUint32(offset, coords.length, true);
  let pos = offset + 4;
  for (const c of coords) {
    pos = writeCoord(view, pos, c, useZ);
  }
  return pos;
}

function writeWkbAt(view: DataView, offset: number, geom: WkbGeometry, useZ: boolean): number {
  const zOffset = useZ ? 1000 : 0;
  let pos = offset;

  switch (geom.type) {
    case 'Point': {
      if (geom.coordinates.length < 2) {
        throw new Error('Cannot encode empty Point geometry');
      }
      view.setUint8(pos, 1);
      view.setUint32(pos + 1, 1 + zOffset, true);
      return writeCoord(view, pos + 5, geom.coordinates, useZ);
    }
    case 'LineString': {
      view.setUint8(pos, 1);
      view.setUint32(pos + 1, 2 + zOffset, true);
      return writeCoordSeq(view, pos + 5, geom.coordinates, useZ);
    }
    case 'Polygon': {
      view.setUint8(pos, 1);
      view.setUint32(pos + 1, 3 + zOffset, true);
      view.setUint32(pos + 5, geom.coordinates.length, true);
      pos += 9;
      for (const ring of geom.coordinates) {
        pos = writeCoordSeq(view, pos, ring, useZ);
      }
      return pos;
    }
    case 'MultiPoint': {
      view.setUint8(pos, 1);
      view.setUint32(pos + 1, 4 + zOffset, true);
      view.setUint32(pos + 5, geom.coordinates.length, true);
      pos += 9;
      for (const pt of geom.coordinates) {
        pos = writeWkbAt(view, pos, { type: 'Point', coordinates: pt }, useZ);
      }
      return pos;
    }
    case 'MultiLineString': {
      view.setUint8(pos, 1);
      view.setUint32(pos + 1, 5 + zOffset, true);
      view.setUint32(pos + 5, geom.coordinates.length, true);
      pos += 9;
      for (const line of geom.coordinates) {
        pos = writeWkbAt(view, pos, { type: 'LineString', coordinates: line }, useZ);
      }
      return pos;
    }
    case 'MultiPolygon': {
      view.setUint8(pos, 1);
      view.setUint32(pos + 1, 6 + zOffset, true);
      view.setUint32(pos + 5, geom.coordinates.length, true);
      pos += 9;
      for (const poly of geom.coordinates) {
        pos = writeWkbAt(view, pos, { type: 'Polygon', coordinates: poly }, useZ);
      }
      return pos;
    }
    case 'GeometryCollection': {
      view.setUint8(pos, 1);
      view.setUint32(pos + 1, 7 + zOffset, true);
      view.setUint32(pos + 5, geom.geometries.length, true);
      pos += 9;
      for (const sub of geom.geometries) {
        pos = writeWkbAt(view, pos, sub, useZ);
      }
      return pos;
    }
  }
}

export function encodeIsoWkb(geom: WkbGeometry, forceZ?: boolean): Uint8Array {
  const useZ = forceZ ?? geometryHasZ(geom);
  const size = wkbSize(geom, useZ);
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  writeWkbAt(view, 0, geom, useZ);
  return out;
}

class WkbReader {
  private readonly view: DataView;
  public offset: number;

  constructor(bytes: Uint8Array, offset = 0) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.offset = offset;
  }

  private readUint8(): number {
    const v = this.view.getUint8(this.offset);
    this.offset += 1;
    return v;
  }

  private readUint32(le: boolean): number {
    const v = this.view.getUint32(this.offset, le);
    this.offset += 4;
    return v;
  }

  private readFloat64(le: boolean): number {
    const v = this.view.getFloat64(this.offset, le);
    this.offset += 8;
    return v;
  }

  private readCoord(le: boolean, hasZ: boolean, hasM: boolean): number[] {
    const x = this.readFloat64(le);
    const y = this.readFloat64(le);
    if (hasZ) {
      const z = this.readFloat64(le);
      if (hasM) this.readFloat64(le);
      return [x, y, z];
    }
    if (hasM) {
      this.readFloat64(le);
    }
    return [x, y];
  }

  private readCoordSeq(le: boolean, hasZ: boolean, hasM: boolean): number[][] {
    const count = this.readUint32(le);
    const coords: number[][] = new Array(count);
    for (let i = 0; i < count; i++) {
      coords[i] = this.readCoord(le, hasZ, hasM);
    }
    return coords;
  }

  public readGeometry(): WkbGeometry {
    const byteOrder = this.readUint8();
    const le = byteOrder === 1;
    const rawType = this.readUint32(le);

    let hasZ = false;
    let hasM = false;
    let hasSrid = false;
    let baseType = rawType;

    const isEwkb = (rawType & (0x80000000 | 0x40000000 | 0x20000000)) !== 0;
    if (isEwkb) {
      hasZ = (rawType & 0x80000000) !== 0;
      hasM = (rawType & 0x40000000) !== 0;
      hasSrid = (rawType & 0x20000000) !== 0;
      baseType = rawType & 0xff;
    } else if (rawType >= 1000) {
      const dimCode = Math.floor(rawType / 1000);
      baseType = rawType % 1000;
      hasZ = dimCode === 1 || dimCode === 3;
      hasM = dimCode === 2 || dimCode === 3;
    }

    if (hasSrid) {
      this.readUint32(le);
    }

    switch (baseType) {
      case 1:
        return { type: 'Point', coordinates: this.readCoord(le, hasZ, hasM) };
      case 2:
        return { type: 'LineString', coordinates: this.readCoordSeq(le, hasZ, hasM) };
      case 3: {
        const numRings = this.readUint32(le);
        const rings: number[][][] = new Array(numRings);
        for (let i = 0; i < numRings; i++) {
          rings[i] = this.readCoordSeq(le, hasZ, hasM);
        }
        return { type: 'Polygon', coordinates: rings };
      }
      case 4: {
        const count = this.readUint32(le);
        const pts: number[][] = new Array(count);
        for (let i = 0; i < count; i++) {
          const sub = this.readGeometry();
          if (sub.type !== 'Point') {
            throw new Error(`Expected Point inside MultiPoint, got ${sub.type}`);
          }
          pts[i] = [...sub.coordinates];
        }
        return { type: 'MultiPoint', coordinates: pts };
      }
      case 5: {
        const count = this.readUint32(le);
        const lines: number[][][] = new Array(count);
        for (let i = 0; i < count; i++) {
          const sub = this.readGeometry();
          if (sub.type !== 'LineString') {
            throw new Error(`Expected LineString inside MultiLineString, got ${sub.type}`);
          }
          lines[i] = sub.coordinates.map((c) => [...c]);
        }
        return { type: 'MultiLineString', coordinates: lines };
      }
      case 6: {
        const count = this.readUint32(le);
        const polys: number[][][][] = new Array(count);
        for (let i = 0; i < count; i++) {
          const sub = this.readGeometry();
          if (sub.type !== 'Polygon') {
            throw new Error(`Expected Polygon inside MultiPolygon, got ${sub.type}`);
          }
          polys[i] = sub.coordinates.map((ring) => ring.map((c) => [...c]));
        }
        return { type: 'MultiPolygon', coordinates: polys };
      }
      case 7: {
        const count = this.readUint32(le);
        const geoms: WkbGeometry[] = new Array(count);
        for (let i = 0; i < count; i++) {
          geoms[i] = this.readGeometry();
        }
        return { type: 'GeometryCollection', geometries: geoms };
      }
      default:
        throw new Error(`Unsupported WKB geometry type: ${rawType}`);
    }
  }
}

export function decodeIsoWkb(
  bytes: Uint8Array,
  offset = 0,
): { geometry: WkbGeometry; bytesRead: number } {
  const reader = new WkbReader(bytes, offset);
  const geometry = reader.readGeometry();
  return { geometry, bytesRead: reader.offset - offset };
}

export function encodeGpkgGeom(
  geom: WkbGeometry,
  srsId: number,
  hasZ?: boolean,
): Uint8Array {
  const bounds = geometryBounds(geom);
  if (!bounds) {
    throw new Error('Cannot encode empty geometry to GPB');
  }
  const useZ = hasZ ?? geometryHasZ(geom);
  const headerSize = useZ ? 8 + 48 : 8 + 32;
  const wkbLen = wkbSize(geom, useZ);
  const out = new Uint8Array(headerSize + wkbLen);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  // Magic "GP", version 0
  out[0] = 0x47;
  out[1] = 0x50;
  out[2] = 0;
  out[3] = useZ ? 0x05 : 0x03; // LE + XYZ (2) or XY (1) envelope
  view.setInt32(4, srsId, true);

  // GeoPackage envelope order: minx, maxx, miny, maxy [, minz, maxz]
  view.setFloat64(8, bounds.minX, true);
  view.setFloat64(16, bounds.maxX, true);
  view.setFloat64(24, bounds.minY, true);
  view.setFloat64(32, bounds.maxY, true);
  if (useZ) {
    view.setFloat64(40, bounds.minZ, true);
    view.setFloat64(48, bounds.maxZ, true);
  }

  writeWkbAt(view, headerSize, geom, useZ);
  return out;
}

export function decodeGpkgGeom(blob: Uint8Array | null | undefined): WkbGeometry | null {
  if (!blob) return null;
  if (blob.length < 8 || blob[0] !== 0x47 || blob[1] !== 0x50) {
    throw new Error('Invalid GeoPackage geometry blob header');
  }
  const flags = blob[3];
  const envelopeType = (flags >> 1) & 0x07;
  const isEmpty = ((flags >> 4) & 0x01) === 1;
  if (isEmpty) return null;

  const envSize = ENVELOPE_SIZES[envelopeType];
  if (envSize === undefined) {
    throw new Error(`Invalid GPB envelope type: ${envelopeType}`);
  }
  const wkbOffset = 8 + envSize;
  if (wkbOffset >= blob.length) {
    return null;
  }
  const reader = new WkbReader(blob, wkbOffset);
  return reader.readGeometry();
}

export function decodeGpkgEnvelope(
  blob: Uint8Array | null | undefined,
): [number, number, number, number] | null {
  if (!blob || blob.length < 8 || blob[0] !== 0x47 || blob[1] !== 0x50) {
    return null;
  }
  const flags = blob[3];
  const le = (flags & 0x01) === 1;
  const envType = (flags >> 1) & 0x07;
  const isEmpty = ((flags >> 4) & 0x01) === 1;
  if (isEmpty) return null;

  if (envType >= 1 && envType <= 4 && blob.length >= 40) {
    const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
    const minX = view.getFloat64(8, le);
    const maxX = view.getFloat64(16, le);
    const minY = view.getFloat64(24, le);
    const maxY = view.getFloat64(32, le);
    return [minX, minY, maxX, maxY];
  }

  const geom = decodeGpkgGeom(blob);
  if (!geom) return null;
  const bounds = geometryBounds(geom);
  if (!bounds) return null;
  return [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY];
}
