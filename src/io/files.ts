export interface OpenedBinaryFile {
  name: string;
  bytes: Uint8Array;
}

interface PickerAcceptType {
  description?: string;
  accept: Record<string, string[]>;
}

export interface FileSaveHandle {
  readonly name?: string;
  createWritable?: () => Promise<{
    write: (data: BlobPart) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

interface FilePickerHandle extends FileSaveHandle {
  getFile?: () => Promise<File>;
}

interface WindowWithFilePickers extends Window {
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: PickerAcceptType[];
  }) => Promise<FilePickerHandle[]>;
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: PickerAcceptType[];
  }) => Promise<FilePickerHandle>;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export function supportsDirectFileAutosave(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.location.protocol !== 'file:' &&
    !navigator.webdriver &&
    typeof (window as WindowWithFilePickers).showSaveFilePicker === 'function'
  );
}

export function usesDownloadFallback(): boolean {
  return !supportsDirectFileAutosave();
}

export async function openBinaryFile(
  acceptExtensions: readonly string[] = ['.gpkg'],
  description = 'GeoPackage-fil',
): Promise<OpenedBinaryFile | null> {
  const win = window as WindowWithFilePickers;
  const canUseFilePicker =
    window.location.protocol !== 'file:' &&
    !navigator.webdriver &&
    typeof win.showOpenFilePicker === 'function';
  if (canUseFilePicker && win.showOpenFilePicker) {
    try {
      const handles = await win.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description,
            accept: { 'application/octet-stream': [...acceptExtensions] },
          },
        ],
      });
      const handle = handles[0];
      if (!handle?.getFile) return null;
      const file = await handle.getFile();
      const buf = await file.arrayBuffer();
      return { name: file.name, bytes: new Uint8Array(buf) };
    } catch (err: unknown) {
      if (isAbortError(err)) return null;
      // Fall through to <input type="file"> on file:// or restricted environments
    }
  }

  return new Promise<OpenedBinaryFile | null>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = acceptExtensions.join(',');
    input.style.display = 'none';
    let settled = false;

    const cleanup = (): void => {
      input.remove();
    };

    input.addEventListener('change', async () => {
      if (settled) return;
      settled = true;
      const file = input.files?.[0];
      cleanup();
      if (!file) {
        resolve(null);
        return;
      }
      const buf = await file.arrayBuffer();
      resolve({ name: file.name, bytes: new Uint8Array(buf) });
    });

    input.addEventListener('cancel', () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(null);
    });

    document.body.appendChild(input);
    input.click();
  });
}

export async function writeBinaryToFileHandle(
  handle: FileSaveHandle,
  bytes: Uint8Array,
): Promise<boolean> {
  if (!handle.createWritable) return false;
  try {
    const copied = new Uint8Array(bytes.byteLength);
    copied.set(bytes);
    const blob = new Blob([copied.buffer], { type: 'application/octet-stream' });
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

export async function saveBinaryFileWithHandle(
  bytes: Uint8Array,
  suggestedName: string,
  description = 'GeoPackage-fil',
  extension = '.gpkg',
): Promise<{ readonly saved: boolean; readonly handle: FileSaveHandle | null; readonly fileName: string }> {
  const copied = new Uint8Array(bytes.byteLength);
  copied.set(bytes);
  const blob = new Blob([copied.buffer], { type: 'application/octet-stream' });

  const win = window as WindowWithFilePickers;
  if (supportsDirectFileAutosave() && win.showSaveFilePicker) {
    try {
      const handle = await win.showSaveFilePicker({
        suggestedName,
        types: [
          {
            description,
            accept: { 'application/octet-stream': [extension] },
          },
        ],
      });
      if (handle.createWritable) {
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return {
          saved: true,
          handle,
          fileName: handle.name || suggestedName,
        };
      }
    } catch (err: unknown) {
      if (isAbortError(err)) {
        return { saved: false, handle: null, fileName: suggestedName };
      }
      // Fall through to download anchor
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = suggestedName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { saved: true, handle: null, fileName: suggestedName };
}

export async function saveBinaryFile(
  bytes: Uint8Array,
  suggestedName: string,
  description = 'GeoPackage-fil',
  extension = '.gpkg',
): Promise<boolean> {
  const res = await saveBinaryFileWithHandle(bytes, suggestedName, description, extension);
  return res.saved;
}
