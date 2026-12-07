import { gunzipSync } from 'fflate';
import libredwgWasmGzBase64 from '../assets/libredwg-web.wasm.gz?base64';
import workerIifeGzBase64 from '../assets/worker.iife.js.gz?base64';
import {
  parseDxfToGrundkarta,
  type DxfParseOptions,
  type GrundkartaImportResult,
} from './dxf';
import {
  exportGpkg,
  getUnpackedSqlWasm,
  grundkartaImportToGpkgDoc,
  type GpkgDocument,
} from './gpkg';
import type { WorkerGpkgImportStats, WorkerRequest, WorkerResponse } from './worker';

let cachedWorkerBytes: Uint8Array | null = null;
let cachedLibreDwgWasmBytes: Uint8Array | null = null;
let nextRequestId = 1;

function decodeBase64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function getUnpackedWorkerBytes(): Uint8Array {
  if (!cachedWorkerBytes) {
    cachedWorkerBytes = gunzipSync(decodeBase64ToBytes(workerIifeGzBase64));
  }
  return cachedWorkerBytes;
}

/**
 * Lazily decompresses the embedded gzipped GNU LibreDWG WASM binary (`libredwg-web.wasm.gz`).
 * Only unpacked on first DWG import so startup stays fast for GPKG/DXF users.
 */
export function getUnpackedLibreDwgWasm(): Uint8Array {
  if (!cachedLibreDwgWasmBytes) {
    cachedLibreDwgWasmBytes = gunzipSync(decodeBase64ToBytes(libredwgWasmGzBase64));
  }
  return cachedLibreDwgWasmBytes;
}

/**
 * Lightweight binary DWG header check (`AC10xx`) for UI routing without pulling
 * LibreDWG JS bindings into the main UI bundle.
 */
export function isDwgBytesHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 6) return false;
  return (
    bytes[0] === 0x41 &&
    bytes[1] === 0x43 &&
    bytes[2] === 0x31 &&
    bytes[3] === 0x30 &&
    bytes[4] >= 0x30 &&
    bytes[4] <= 0x39 &&
    bytes[5] >= 0x30 &&
    bytes[5] <= 0x39
  );
}

export interface WorkerGpkgImportResult {
  readonly doc: GpkgDocument;
  readonly gpkgBytes: Uint8Array;
  readonly stats: WorkerGpkgImportStats;
}

export function parseDxfInWorker(
  bytes: Uint8Array,
  options: DxfParseOptions = {},
): Promise<GrundkartaImportResult> {
  if (
    typeof Worker === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return Promise.resolve(parseDxfToGrundkarta(bytes, options));
  }

  const jsBytes = getUnpackedWorkerBytes();
  const blobPart = new Uint8Array(jsBytes);
  const blob = new Blob([blobPart], { type: 'application/javascript' });
  const blobUrl = URL.createObjectURL(blob);
  const worker = new Worker(blobUrl);
  const requestId = nextRequestId++;

  return new Promise<GrundkartaImportResult>((resolve, reject) => {
    let settled = false;
    const cleanup = (): void => {
      if (settled) return;
      settled = true;
      worker.terminate();
      URL.revokeObjectURL(blobUrl);
    };

    worker.onmessage = (ev: MessageEvent<WorkerResponse>): void => {
      const msg = ev.data;
      if (!msg || msg.id !== requestId) return;
      if (msg.type === 'progress') {
        options.onProgress?.(msg.phase, msg.percent);
      } else if (msg.type === 'result') {
        cleanup();
        resolve(msg.result);
      } else if (msg.type === 'error') {
        cleanup();
        reject(new Error(msg.message));
      }
    };

    worker.onerror = (ev: ErrorEvent): void => {
      cleanup();
      reject(new Error(ev.message || 'Okänt fel i DXF-arbetartråd.'));
    };

    const reqBytes = new Uint8Array(bytes);
    const req: WorkerRequest = {
      id: requestId,
      kind: 'parse-dxf',
      bytes: reqBytes,
      sourceCrs: options.sourceCrs,
      targetCrs: options.targetCrs,
      arcMaxSagittaM: options.arcMaxSagittaM,
    };
    worker.postMessage(req, [reqBytes.buffer]);
  });
}

export async function parseDxfToGpkgInWorker(
  bytes: Uint8Array,
  options: DxfParseOptions = {},
): Promise<WorkerGpkgImportResult> {
  if (
    typeof Worker === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    const result = parseDxfToGrundkarta(bytes, options);
    const doc = grundkartaImportToGpkgDoc(result);
    const gpkgBytes = await exportGpkg(doc);
    return {
      doc,
      gpkgBytes,
      stats: {
        totalFeatures: result.totalFeatures,
        skipped: result.skipped,
        dxfLayerCount: result.dxfLayerCount,
      },
    };
  }

  const jsBytes = getUnpackedWorkerBytes();
  const blobPart = new Uint8Array(jsBytes);
  const blob = new Blob([blobPart], { type: 'application/javascript' });
  const blobUrl = URL.createObjectURL(blob);
  const worker = new Worker(blobUrl);
  const requestId = nextRequestId++;

  return new Promise<WorkerGpkgImportResult>((resolve, reject) => {
    let settled = false;
    const cleanup = (): void => {
      if (settled) return;
      settled = true;
      worker.terminate();
      URL.revokeObjectURL(blobUrl);
    };

    worker.onmessage = (ev: MessageEvent<WorkerResponse>): void => {
      const msg = ev.data;
      if (!msg || msg.id !== requestId) return;
      if (msg.type === 'progress') {
        options.onProgress?.(msg.phase, msg.percent);
      } else if (msg.type === 'gpkg-result') {
        cleanup();
        resolve({ doc: msg.doc, gpkgBytes: msg.gpkgBytes, stats: msg.stats });
      } else if (msg.type === 'error') {
        cleanup();
        reject(new Error(msg.message));
      }
    };

    worker.onerror = (ev: ErrorEvent): void => {
      cleanup();
      reject(new Error(ev.message || 'Okänt fel i DXF-arbetartråd.'));
    };

    const reqBytes = new Uint8Array(bytes);
    const wasmCopy = new Uint8Array(getUnpackedSqlWasm());
    const req: WorkerRequest = {
      id: requestId,
      kind: 'parse-dxf-gpkg',
      bytes: reqBytes,
      sqlWasmBytes: wasmCopy,
      sourceCrs: options.sourceCrs,
      targetCrs: options.targetCrs,
      arcMaxSagittaM: options.arcMaxSagittaM,
    };
    worker.postMessage(req, [reqBytes.buffer, wasmCopy.buffer]);
  });
}

export function parseDwgInWorker(
  bytes: Uint8Array,
  options: DxfParseOptions = {},
): Promise<GrundkartaImportResult> {
  if (
    typeof Worker === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return Promise.reject(new Error('DWG-import i arbetartråd kräver Web Worker-stöd i webbläsaren.'));
  }

  options.onProgress?.('Packar upp DWG-tolk (LibreDWG)...', 2);
  const jsBytes = getUnpackedWorkerBytes();
  const blobPart = new Uint8Array(jsBytes);
  const blob = new Blob([blobPart], { type: 'application/javascript' });
  const blobUrl = URL.createObjectURL(blob);
  const worker = new Worker(blobUrl);
  const requestId = nextRequestId++;

  return new Promise<GrundkartaImportResult>((resolve, reject) => {
    let settled = false;
    const cleanup = (): void => {
      if (settled) return;
      settled = true;
      worker.terminate();
      URL.revokeObjectURL(blobUrl);
    };

    worker.onmessage = (ev: MessageEvent<WorkerResponse>): void => {
      const msg = ev.data;
      if (!msg || msg.id !== requestId) return;
      if (msg.type === 'progress') {
        options.onProgress?.(msg.phase, msg.percent);
      } else if (msg.type === 'result') {
        cleanup();
        resolve(msg.result);
      } else if (msg.type === 'error') {
        cleanup();
        reject(new Error(msg.message));
      }
    };

    worker.onerror = (ev: ErrorEvent): void => {
      cleanup();
      reject(new Error(ev.message || 'Okänt fel i DWG-arbetartråd.'));
    };

    const reqBytes = new Uint8Array(bytes);
    const dwgWasmCopy = new Uint8Array(getUnpackedLibreDwgWasm());
    const req: WorkerRequest = {
      id: requestId,
      kind: 'parse-dwg',
      bytes: reqBytes,
      libredwgWasmBytes: dwgWasmCopy,
      sourceCrs: options.sourceCrs,
      targetCrs: options.targetCrs,
      arcMaxSagittaM: options.arcMaxSagittaM,
    };
    worker.postMessage(req, [reqBytes.buffer, dwgWasmCopy.buffer]);
  });
}

export async function parseDwgToGpkgInWorker(
  bytes: Uint8Array,
  options: DxfParseOptions = {},
): Promise<WorkerGpkgImportResult> {
  if (
    typeof Worker === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    throw new Error('DWG-import i arbetartråd kräver Web Worker-stöd i webbläsaren.');
  }

  options.onProgress?.('Packar upp DWG-tolk (LibreDWG)...', 2);
  const jsBytes = getUnpackedWorkerBytes();
  const blobPart = new Uint8Array(jsBytes);
  const blob = new Blob([blobPart], { type: 'application/javascript' });
  const blobUrl = URL.createObjectURL(blob);
  const worker = new Worker(blobUrl);
  const requestId = nextRequestId++;

  return new Promise<WorkerGpkgImportResult>((resolve, reject) => {
    let settled = false;
    const cleanup = (): void => {
      if (settled) return;
      settled = true;
      worker.terminate();
      URL.revokeObjectURL(blobUrl);
    };

    worker.onmessage = (ev: MessageEvent<WorkerResponse>): void => {
      const msg = ev.data;
      if (!msg || msg.id !== requestId) return;
      if (msg.type === 'progress') {
        options.onProgress?.(msg.phase, msg.percent);
      } else if (msg.type === 'gpkg-result') {
        cleanup();
        resolve({ doc: msg.doc, gpkgBytes: msg.gpkgBytes, stats: msg.stats });
      } else if (msg.type === 'error') {
        cleanup();
        reject(new Error(msg.message));
      }
    };

    worker.onerror = (ev: ErrorEvent): void => {
      cleanup();
      reject(new Error(ev.message || 'Okänt fel i DWG-arbetartråd.'));
    };

    const reqBytes = new Uint8Array(bytes);
    const dwgWasmCopy = new Uint8Array(getUnpackedLibreDwgWasm());
    const sqlWasmCopy = new Uint8Array(getUnpackedSqlWasm());
    const req: WorkerRequest = {
      id: requestId,
      kind: 'parse-dwg-gpkg',
      bytes: reqBytes,
      libredwgWasmBytes: dwgWasmCopy,
      sqlWasmBytes: sqlWasmCopy,
      sourceCrs: options.sourceCrs,
      targetCrs: options.targetCrs,
      arcMaxSagittaM: options.arcMaxSagittaM,
    };
    worker.postMessage(req, [reqBytes.buffer, dwgWasmCopy.buffer, sqlWasmCopy.buffer]);
  });
}
