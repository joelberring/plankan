import { createModule, LibreDwg, type LibreDwgEx } from '@mlightcad/libredwg-web';

// ---------------------------------------------------------------------------
// Offline LibreDWG WASM Module Lifecycle (cached per worker/thread, no leaks)
// ---------------------------------------------------------------------------

interface CachedLibreDwg {
  readonly byteLength: number;
  readonly promise: Promise<LibreDwgEx>;
}

let cachedLibreDwg: CachedLibreDwg | null = null;

export function initLibreDwgWithWasm(libredwgWasmBytes: Uint8Array): Promise<LibreDwgEx> {
  if (cachedLibreDwg && cachedLibreDwg.byteLength === libredwgWasmBytes.byteLength) {
    return cachedLibreDwg.promise;
  }
  const wasmCopy = new Uint8Array(libredwgWasmBytes.byteLength);
  wasmCopy.set(libredwgWasmBytes);

  const promise = (async (): Promise<LibreDwgEx> => {
    const wasmInstance = await createModule({
      wasmBinary: wasmCopy,
      print: () => {},
      printErr: () => {},
    });
    return LibreDwg.createByWasmInstance(wasmInstance);
  })();

  cachedLibreDwg = { byteLength: libredwgWasmBytes.byteLength, promise };
  promise.catch(() => {
    if (cachedLibreDwg?.promise === promise) {
      cachedLibreDwg = null;
    }
  });
  return promise;
}
