import { parseDxfToGrundkarta, type GrundkartaImportResult } from './dxf';
import { parseDwgToGrundkarta } from './dwg';
import {
  exportGpkgWithWasm,
  grundkartaImportToGpkgDoc,
  type GpkgDocument,
} from './gpkgCore';

export interface ParseDxfWorkerRequest {
  readonly id: number;
  readonly kind: 'parse-dxf';
  readonly bytes: Uint8Array;
  readonly sourceCrs?: string;
  readonly targetCrs?: string;
  readonly arcMaxSagittaM?: number;
}

export interface ParseDxfGpkgWorkerRequest {
  readonly id: number;
  readonly kind: 'parse-dxf-gpkg';
  readonly bytes: Uint8Array;
  readonly sqlWasmBytes: Uint8Array;
  readonly sourceCrs?: string;
  readonly targetCrs?: string;
  readonly arcMaxSagittaM?: number;
}

export interface ParseDwgWorkerRequest {
  readonly id: number;
  readonly kind: 'parse-dwg';
  readonly bytes: Uint8Array;
  readonly libredwgWasmBytes: Uint8Array;
  readonly sourceCrs?: string;
  readonly targetCrs?: string;
  readonly arcMaxSagittaM?: number;
}

export interface ParseDwgGpkgWorkerRequest {
  readonly id: number;
  readonly kind: 'parse-dwg-gpkg';
  readonly bytes: Uint8Array;
  readonly libredwgWasmBytes: Uint8Array;
  readonly sqlWasmBytes: Uint8Array;
  readonly sourceCrs?: string;
  readonly targetCrs?: string;
  readonly arcMaxSagittaM?: number;
}

export type WorkerRequest =
  | ParseDxfWorkerRequest
  | ParseDxfGpkgWorkerRequest
  | ParseDwgWorkerRequest
  | ParseDwgGpkgWorkerRequest;

export interface WorkerGpkgImportStats {
  readonly totalFeatures: number;
  readonly skipped: number;
  readonly dxfLayerCount: number;
}

export type WorkerResponse =
  | {
      readonly id: number;
      readonly type: 'progress';
      readonly phase: string;
      readonly percent: number;
    }
  | {
      readonly id: number;
      readonly type: 'result';
      readonly result: GrundkartaImportResult;
    }
  | {
      readonly id: number;
      readonly type: 'gpkg-result';
      readonly doc: GpkgDocument;
      readonly gpkgBytes: Uint8Array;
      readonly stats: WorkerGpkgImportStats;
    }
  | {
      readonly id: number;
      readonly type: 'error';
      readonly message: string;
    };

interface WorkerGlobalLike {
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (msg: WorkerResponse, transfer?: Transferable[]) => void;
}

const workerScope = globalThis as unknown as WorkerGlobalLike;

workerScope.onmessage = (ev: MessageEvent<WorkerRequest>): void => {
  const req = ev.data;
  if (!req) return;

  if (req.kind === 'parse-dxf') {
    try {
      const result = parseDxfToGrundkarta(req.bytes, {
        sourceCrs: req.sourceCrs,
        targetCrs: req.targetCrs,
        arcMaxSagittaM: req.arcMaxSagittaM,
        onProgress: (phase, percent) => {
          workerScope.postMessage({
            id: req.id,
            type: 'progress',
            phase,
            percent,
          });
        },
      });
      workerScope.postMessage({
        id: req.id,
        type: 'result',
        result,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      workerScope.postMessage({
        id: req.id,
        type: 'error',
        message,
      });
    }
    return;
  }

  if (req.kind === 'parse-dxf-gpkg') {
    void (async () => {
      try {
        const result = parseDxfToGrundkarta(req.bytes, {
          sourceCrs: req.sourceCrs,
          targetCrs: req.targetCrs,
          arcMaxSagittaM: req.arcMaxSagittaM,
          onProgress: (phase, percent) => {
            workerScope.postMessage({
              id: req.id,
              type: 'progress',
              phase,
              percent: Math.min(75, Math.round(percent * 0.75)),
            });
          },
        });
        workerScope.postMessage({
          id: req.id,
          type: 'progress',
          phase: 'Bygger grundkarta-tabeller...',
          percent: 80,
        });
        const doc = grundkartaImportToGpkgDoc(result);
        workerScope.postMessage({
          id: req.id,
          type: 'progress',
          phase: 'Skriver GeoPackage...',
          percent: 90,
        });
        const gpkgBytes = await exportGpkgWithWasm(doc, req.sqlWasmBytes);
        workerScope.postMessage(
          {
            id: req.id,
            type: 'gpkg-result',
            doc,
            gpkgBytes,
            stats: {
              totalFeatures: result.totalFeatures,
              skipped: result.skipped,
              dxfLayerCount: result.dxfLayerCount,
            },
          },
          [gpkgBytes.buffer],
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        workerScope.postMessage({
          id: req.id,
          type: 'error',
          message,
        });
      }
    })();
    return;
  }

  if (req.kind === 'parse-dwg') {
    void (async () => {
      try {
        const result = await parseDwgToGrundkarta(req.bytes, req.libredwgWasmBytes, {
          sourceCrs: req.sourceCrs,
          targetCrs: req.targetCrs,
          arcMaxSagittaM: req.arcMaxSagittaM,
          onProgress: (phase, percent) => {
            workerScope.postMessage({
              id: req.id,
              type: 'progress',
              phase,
              percent,
            });
          },
        });
        workerScope.postMessage({
          id: req.id,
          type: 'result',
          result,
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        workerScope.postMessage({
          id: req.id,
          type: 'error',
          message,
        });
      }
    })();
    return;
  }

  if (req.kind === 'parse-dwg-gpkg') {
    void (async () => {
      try {
        const result = await parseDwgToGrundkarta(req.bytes, req.libredwgWasmBytes, {
          sourceCrs: req.sourceCrs,
          targetCrs: req.targetCrs,
          arcMaxSagittaM: req.arcMaxSagittaM,
          onProgress: (phase, percent) => {
            workerScope.postMessage({
              id: req.id,
              type: 'progress',
              phase,
              percent: Math.min(75, Math.round(percent * 0.75)),
            });
          },
        });
        workerScope.postMessage({
          id: req.id,
          type: 'progress',
          phase: 'Bygger grundkarta-tabeller...',
          percent: 80,
        });
        const doc = grundkartaImportToGpkgDoc(result);
        workerScope.postMessage({
          id: req.id,
          type: 'progress',
          phase: 'Skriver GeoPackage...',
          percent: 90,
        });
        const gpkgBytes = await exportGpkgWithWasm(doc, req.sqlWasmBytes);
        workerScope.postMessage(
          {
            id: req.id,
            type: 'gpkg-result',
            doc,
            gpkgBytes,
            stats: {
              totalFeatures: result.totalFeatures,
              skipped: result.skipped,
              dxfLayerCount: result.dxfLayerCount,
            },
          },
          [gpkgBytes.buffer],
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        workerScope.postMessage({
          id: req.id,
          type: 'error',
          message,
        });
      }
    })();
  }
};
