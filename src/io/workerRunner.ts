import { gunzipSync } from 'fflate';
import libredwgWasmGzBase64 from '../assets/libredwg-web.wasm.gz?base64';
import workerIifeGzBase64 from '../assets/worker.iife.js.gz?base64';
import {
  parseDxfToGrundkarta,
  type DxfParseOptions,
  type GrundkartaImportResult,
} from './dxf';
import { parseDwgToGrundkarta } from './dwg';
import {
  exportGpkgWithWasm,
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

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function buildGpkgResultOnMainThread(
  result: GrundkartaImportResult,
  options: DxfParseOptions,
): Promise<WorkerGpkgImportResult> {
  options.onProgress?.('Bygger grundkarta-tabeller...', 80);
  const doc = grundkartaImportToGpkgDoc(result);
  options.onProgress?.('Skriver GeoPackage...', 90);
  const gpkgBytes = await exportGpkgWithWasm(doc, getUnpackedSqlWasm());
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

async function runDxfOnMainThread(
  bytes: Uint8Array,
  options: DxfParseOptions,
): Promise<GrundkartaImportResult> {
  await yieldToMainThread();
  return parseDxfToGrundkarta(bytes, options);
}

async function runDxfToGpkgOnMainThread(
  bytes: Uint8Array,
  options: DxfParseOptions,
): Promise<WorkerGpkgImportResult> {
  await yieldToMainThread();
  const result = parseDxfToGrundkarta(bytes, {
    ...options,
    onProgress: (phase, percent) => {
      options.onProgress?.(phase, Math.min(75, Math.round(percent * 0.75)));
    },
  });
  return buildGpkgResultOnMainThread(result, options);
}

async function runDwgOnMainThread(
  bytes: Uint8Array,
  options: DxfParseOptions,
): Promise<GrundkartaImportResult> {
  await yieldToMainThread();
  options.onProgress?.('Packar upp DWG-tolk (LibreDWG)...', 2);
  return parseDwgToGrundkarta(bytes, getUnpackedLibreDwgWasm(), options);
}

async function runDwgToGpkgOnMainThread(
  bytes: Uint8Array,
  options: DxfParseOptions,
): Promise<WorkerGpkgImportResult> {
  await yieldToMainThread();
  options.onProgress?.('Packar upp DWG-tolk (LibreDWG)...', 2);
  const result = await parseDwgToGrundkarta(bytes, getUnpackedLibreDwgWasm(), {
    ...options,
    onProgress: (phase, percent) => {
      options.onProgress?.(phase, Math.min(75, Math.round(percent * 0.75)));
    },
  });
  return buildGpkgResultOnMainThread(result, options);
}

function tryCreateBlobWorker(): { worker: Worker; blobUrl: string } | null {
  if (
    typeof Worker === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return null;
  }
  const jsBytes = getUnpackedWorkerBytes();
  const blobPart = new Uint8Array(jsBytes);
  const blob = new Blob([blobPart], { type: 'application/javascript' });
  const blobUrl = URL.createObjectURL(blob);
  try {
    const worker = new Worker(blobUrl);
    return { worker, blobUrl };
  } catch {
    URL.revokeObjectURL(blobUrl);
    return null;
  }
}

function runWorkerWithFallback<T>(
  buildRequest: (requestId: number) => { req: WorkerRequest; transfer: Transferable[] },
  extractResult: (msg: WorkerResponse) => T | undefined,
  onProgress: DxfParseOptions['onProgress'],
  fallbackErrorLabel: string,
  runFallback: () => Promise<T>,
): Promise<T> {
  const created = tryCreateBlobWorker();
  if (!created) {
    return runFallback();
  }
  const { worker, blobUrl } = created;
  const requestId = nextRequestId++;

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let receivedMessage = false;
    const cleanup = (): void => {
      if (settled) return;
      settled = true;
      worker.terminate();
      URL.revokeObjectURL(blobUrl);
    };

    worker.onmessage = (ev: MessageEvent<WorkerResponse>): void => {
      const msg = ev.data;
      if (!msg || msg.id !== requestId) return;
      receivedMessage = true;
      if (msg.type === 'progress') {
        onProgress?.(msg.phase, msg.percent);
        return;
      }
      if (msg.type === 'error') {
        cleanup();
        reject(new Error(msg.message));
        return;
      }
      const res = extractResult(msg);
      if (res !== undefined) {
        cleanup();
        resolve(res);
      }
    };

    worker.onerror = (ev: ErrorEvent): void => {
      cleanup();
      if (!receivedMessage) {
        void runFallback().then(resolve, reject);
        return;
      }
      reject(new Error(ev.message || fallbackErrorLabel));
    };

    try {
      const { req, transfer } = buildRequest(requestId);
      worker.postMessage(req, transfer);
    } catch {
      cleanup();
      void runFallback().then(resolve, reject);
    }
  });
}

export function parseDxfInWorker(
  bytes: Uint8Array,
  options: DxfParseOptions = {},
): Promise<GrundkartaImportResult> {
  return runWorkerWithFallback(
    (id) => {
      const reqBytes = new Uint8Array(bytes);
      return {
        req: {
          id,
          kind: 'parse-dxf',
          bytes: reqBytes,
          sourceCrs: options.sourceCrs,
          targetCrs: options.targetCrs,
          arcMaxSagittaM: options.arcMaxSagittaM,
        },
        transfer: [reqBytes.buffer],
      };
    },
    (msg) => (msg.type === 'result' ? msg.result : undefined),
    options.onProgress,
    'Okänt fel i DXF-arbetartråd.',
    () => runDxfOnMainThread(bytes, options),
  );
}

export function parseDxfToGpkgInWorker(
  bytes: Uint8Array,
  options: DxfParseOptions = {},
): Promise<WorkerGpkgImportResult> {
  return runWorkerWithFallback(
    (id) => {
      const reqBytes = new Uint8Array(bytes);
      const wasmCopy = new Uint8Array(getUnpackedSqlWasm());
      return {
        req: {
          id,
          kind: 'parse-dxf-gpkg',
          bytes: reqBytes,
          sqlWasmBytes: wasmCopy,
          sourceCrs: options.sourceCrs,
          targetCrs: options.targetCrs,
          arcMaxSagittaM: options.arcMaxSagittaM,
        },
        transfer: [reqBytes.buffer, wasmCopy.buffer],
      };
    },
    (msg) =>
      msg.type === 'gpkg-result'
        ? { doc: msg.doc, gpkgBytes: msg.gpkgBytes, stats: msg.stats }
        : undefined,
    options.onProgress,
    'Okänt fel i DXF-arbetartråd.',
    () => runDxfToGpkgOnMainThread(bytes, options),
  );
}

export function parseDwgInWorker(
  bytes: Uint8Array,
  options: DxfParseOptions = {},
): Promise<GrundkartaImportResult> {
  options.onProgress?.('Packar upp DWG-tolk (LibreDWG)...', 2);
  return runWorkerWithFallback(
    (id) => {
      const reqBytes = new Uint8Array(bytes);
      const dwgWasmCopy = new Uint8Array(getUnpackedLibreDwgWasm());
      return {
        req: {
          id,
          kind: 'parse-dwg',
          bytes: reqBytes,
          libredwgWasmBytes: dwgWasmCopy,
          sourceCrs: options.sourceCrs,
          targetCrs: options.targetCrs,
          arcMaxSagittaM: options.arcMaxSagittaM,
        },
        transfer: [reqBytes.buffer, dwgWasmCopy.buffer],
      };
    },
    (msg) => (msg.type === 'result' ? msg.result : undefined),
    options.onProgress,
    'Okänt fel i DWG-arbetartråd.',
    () => runDwgOnMainThread(bytes, options),
  );
}

export function parseDwgToGpkgInWorker(
  bytes: Uint8Array,
  options: DxfParseOptions = {},
): Promise<WorkerGpkgImportResult> {
  options.onProgress?.('Packar upp DWG-tolk (LibreDWG)...', 2);
  return runWorkerWithFallback(
    (id) => {
      const reqBytes = new Uint8Array(bytes);
      const dwgWasmCopy = new Uint8Array(getUnpackedLibreDwgWasm());
      const sqlWasmCopy = new Uint8Array(getUnpackedSqlWasm());
      return {
        req: {
          id,
          kind: 'parse-dwg-gpkg',
          bytes: reqBytes,
          libredwgWasmBytes: dwgWasmCopy,
          sqlWasmBytes: sqlWasmCopy,
          sourceCrs: options.sourceCrs,
          targetCrs: options.targetCrs,
          arcMaxSagittaM: options.arcMaxSagittaM,
        },
        transfer: [reqBytes.buffer, dwgWasmCopy.buffer, sqlWasmCopy.buffer],
      };
    },
    (msg) =>
      msg.type === 'gpkg-result'
        ? { doc: msg.doc, gpkgBytes: msg.gpkgBytes, stats: msg.stats }
        : undefined,
    options.onProgress,
    'Okänt fel i DWG-arbetartråd.',
    () => runDwgToGpkgOnMainThread(bytes, options),
  );
}
