import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const QGIS_PYTHON_BAT =
  process.env.QGIS_PYTHON_BAT ?? 'C:\\Program Files\\QGIS 3.28.5\\bin\\python-qgis-ltr.bat';

export const PLANKARTA_CORE_PARENT = process.env.PLANKARTA_CORE_ROOT
  ? path.resolve(process.env.PLANKARTA_CORE_ROOT)
  : path.resolve(__dirname, '..', '..', '..');

type PythonLauncher =
  | { readonly kind: 'direct'; readonly executable: string }
  | { readonly kind: 'bat'; readonly batPath: string };

const MAC_QGIS_CANDIDATES = [
  '/Applications/QGIS-LTR.app/Contents/MacOS/bin/python3',
  '/Applications/QGIS.app/Contents/MacOS/bin/python3',
] as const;

function findWindowsQgisBat(): string | null {
  const defaultLtr = 'C:\\Program Files\\QGIS 3.28.5\\bin\\python-qgis-ltr.bat';
  if (fs.existsSync(defaultLtr)) return defaultLtr;

  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  if (!fs.existsSync(programFiles)) return null;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(programFiles, { withFileTypes: true });
  } catch {
    return null;
  }

  const qgisDirs = entries
    .filter((e) => e.isDirectory() && /^QGIS /i.test(e.name))
    .map((e) => e.name)
    .sort()
    .reverse();

  for (const dirName of qgisDirs) {
    const binDir = path.join(programFiles, dirName, 'bin');
    if (!fs.existsSync(binDir)) continue;
    for (const preferred of ['python-qgis-ltr.bat', 'python-qgis.bat']) {
      const candidate = path.join(binDir, preferred);
      if (fs.existsSync(candidate)) return candidate;
    }
    try {
      const bats = fs
        .readdirSync(binDir)
        .filter((f) => /^python-qgis.*\.bat$/i.test(f))
        .sort();
      if (bats.length > 0) return path.join(binDir, bats[0]);
    } catch {
      // ignore unreadable bin directory
    }
  }
  return null;
}

function resolveQgisPythonLauncher(): PythonLauncher | null {
  const envPy = process.env.QGIS_PYTHON?.trim();
  if (envPy) {
    if (!fs.existsSync(envPy)) return null;
    if (process.platform === 'win32' && /\.(bat|cmd)$/i.test(envPy)) {
      return { kind: 'bat', batPath: envPy };
    }
    return { kind: 'direct', executable: envPy };
  }

  const envBat = process.env.QGIS_PYTHON_BAT?.trim();
  if (envBat) {
    return fs.existsSync(envBat) ? { kind: 'bat', batPath: envBat } : null;
  }

  if (process.platform === 'darwin') {
    for (const candidate of MAC_QGIS_CANDIDATES) {
      if (fs.existsSync(candidate)) {
        return { kind: 'direct', executable: candidate };
      }
    }
    return null;
  }

  if (process.platform === 'win32') {
    const winBat = findWindowsQgisBat();
    return winBat ? { kind: 'bat', batPath: winBat } : null;
  }

  return null;
}

function buildPythonEnv(launcher: PythonLauncher): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
  };

  if (launcher.kind === 'direct' && process.platform === 'darwin') {
    const marker = '.app/Contents/MacOS/';
    const idx = launcher.executable.indexOf(marker);
    if (idx !== -1) {
      const contentsDir = path.join(launcher.executable.slice(0, idx + 4), 'Contents');
      const projDir = path.join(contentsDir, 'Resources', 'proj');
      const gdalDir = path.join(contentsDir, 'Resources', 'gdal');
      if (fs.existsSync(projDir)) {
        env.PROJ_LIB = env.PROJ_LIB ?? projDir;
        env.PROJ_DATA = env.PROJ_DATA ?? projDir;
      }
      if (fs.existsSync(gdalDir)) {
        env.GDAL_DATA = env.GDAL_DATA ?? gdalDir;
      }
    }
  }

  return env;
}

function spawnLauncher(launcher: PythonLauncher, pythonArgs: string[], timeoutMs?: number) {
  const env = buildPythonEnv(launcher);
  if (launcher.kind === 'bat') {
    const quotedArgs = [launcher.batPath, ...pythonArgs].map((a) => `"${a}"`).join(' ');
    return spawnSync('cmd.exe', ['/d', '/s', '/c', `"${quotedArgs}"`], {
      encoding: 'utf8',
      windowsVerbatimArguments: true,
      maxBuffer: 64 * 1024 * 1024,
      timeout: timeoutMs,
      env,
    });
  }

  return spawnSync(launcher.executable, pythonArgs, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: timeoutMs,
    env,
  });
}

let cachedAvailability: { key: string; available: boolean } | null = null;

export function isQgisPythonAvailable(): boolean {
  const cacheKey = [
    process.env.QGIS_PYTHON ?? '',
    process.env.QGIS_PYTHON_BAT ?? '',
    process.env.PLANKARTA_CORE_ROOT ?? '',
  ].join('\0');

  if (cachedAvailability && cachedAvailability.key === cacheKey) {
    return cachedAvailability.available;
  }

  const check = (): boolean => {
    const launcher = resolveQgisPythonLauncher();
    if (!launcher) return false;

    const validatorPath = path.join(PLANKARTA_CORE_PARENT, 'plankarta_core', 'validator.py');
    if (!fs.existsSync(validatorPath)) return false;

    const res = spawnLauncher(
      launcher,
      ['-c', 'import shapely, pyproj; print("OK")'],
      15_000,
    );
    return !res.error && res.status === 0 && res.stdout.includes('OK');
  };

  const available = check();
  cachedAvailability = { key: cacheKey, available };
  return available;
}

export type GeoJsonGeometry =
  | { type: 'Point'; coordinates: number[] }
  | { type: 'MultiPoint'; coordinates: number[][] }
  | { type: 'LineString'; coordinates: number[][] }
  | { type: 'MultiLineString'; coordinates: number[][][] }
  | { type: 'Polygon'; coordinates: number[][][] }
  | { type: 'MultiPolygon'; coordinates: number[][][][] };

export interface PyFeature {
  fid: number;
  geometry: GeoJsonGeometry | null;
  properties: Record<string, unknown>;
}

export interface PyValidationIssue {
  severity: 'ERROR' | 'WARNING' | 'INFO';
  code: string;
  message: string;
  layer: string;
  objekt_uuid: string | null;
  x: number | null;
  y: number | null;
  hint: string | null;
}

export interface PyValidationReport {
  gpkg_path: string;
  crs: string;
  is_valid: boolean;
  error_count: number;
  warning_count: number;
  info_count: number;
  summary: Record<string, unknown>;
  issues: PyValidationIssue[];
}

export interface PyInspectResult {
  crs: string;
  tables: string[];
  layerCounts: Record<string, number>;
  layers: Record<string, PyFeature[]>;
  validation: PyValidationReport;
}

function runQgisPython<T>(pythonSource: string, args: string[]): T {
  const launcher = resolveQgisPythonLauncher();
  if (!launcher) {
    throw new Error(
      `QGIS Python launcher not found (checked QGIS_PYTHON, QGIS_PYTHON_BAT, macOS QGIS.app, Windows QGIS).`,
    );
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planverktyget-py-'));
  const scriptPath = path.join(tmpDir, 'bridge.py');
  fs.writeFileSync(scriptPath, pythonSource, 'utf8');

  try {
    const res = spawnLauncher(launcher, [scriptPath, ...args]);

    if (res.error) {
      throw res.error;
    }
    if (res.status !== 0) {
      throw new Error(
        `QGIS Python exited with code ${String(res.status)}\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`
      );
    }

    const stdout = res.stdout.trim();
    const lastLine = stdout.split(/\r?\n/).pop() ?? '';
    return JSON.parse(lastLine) as T;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const INSPECT_PY = `
import json
import sqlite3
import sys
from shapely.geometry import mapping

repo_root = sys.argv[1]
gpkg_path = sys.argv[2]
sys.path.insert(0, repo_root)

from plankarta_core.schema import LAYER_SPECS, get_gpkg_crs, read_features
from plankarta_core.validator import validate_detaljplan

conn = sqlite3.connect(gpkg_path)
try:
    tables = [
        r[0]
        for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
        ).fetchall()
    ]
finally:
    conn.close()

layers = {}
layer_counts = {}
for layer_name in LAYER_SPECS:
    feats = read_features(gpkg_path, layer_name)
    out = []
    for f in feats:
        geom = f.get("geometry")
        out.append({
            "fid": int(f["fid"]),
            "geometry": mapping(geom) if geom is not None else None,
            "properties": f["properties"],
        })
    layers[layer_name] = out
    layer_counts[layer_name] = len(out)

report = validate_detaljplan(gpkg_path)
result = {
    "crs": get_gpkg_crs(gpkg_path),
    "tables": tables,
    "layerCounts": layer_counts,
    "layers": layers,
    "validation": report.to_dict(),
}
print(json.dumps(result, ensure_ascii=False))
`;

const READ_LAYER_PY = `
import json
import sys
from shapely.geometry import mapping

repo_root = sys.argv[1]
gpkg_path = sys.argv[2]
layer_name = sys.argv[3]
sys.path.insert(0, repo_root)

from plankarta_core.schema import read_features

feats = read_features(gpkg_path, layer_name)
out = []
for f in feats:
    geom = f.get("geometry")
    out.append({
        "fid": int(f["fid"]),
        "geometry": mapping(geom) if geom is not None else None,
        "properties": f["properties"],
    })
print(json.dumps(out, ensure_ascii=False))
`;

const VALIDATE_PY = `
import json
import sys

repo_root = sys.argv[1]
gpkg_path = sys.argv[2]
sys.path.insert(0, repo_root)

from plankarta_core.validator import validate_detaljplan

report = validate_detaljplan(gpkg_path)
print(json.dumps(report.to_dict(), ensure_ascii=False))
`;

const EXPORT_NGP_PY = `
import json
import os
import sys
import tempfile

repo_root = sys.argv[1]
gpkg_path = sys.argv[2]
sys.path.insert(0, repo_root)

from plankarta_core.export_ngp import export_ngp_geojson

with tempfile.TemporaryDirectory() as tmp_d:
    out_path = os.path.join(tmp_d, "detaljplan_ngp_v4.geojson")
    export_ngp_geojson(gpkg_path, out_path)
    with open(out_path, "r", encoding="utf-8") as fh:
        print(json.dumps(json.load(fh), ensure_ascii=False))
`;

export function pyReadFeatures(gpkgPath: string, layerName: string): PyFeature[] {
  return runQgisPython<PyFeature[]>(READ_LAYER_PY, [PLANKARTA_CORE_PARENT, gpkgPath, layerName]);
}

export function pyValidateDetaljplan(gpkgPath: string): PyValidationReport {
  return runQgisPython<PyValidationReport>(VALIDATE_PY, [PLANKARTA_CORE_PARENT, gpkgPath]);
}

export function pyExportNgp(gpkgPath: string): Record<string, unknown> {
  return runQgisPython<Record<string, unknown>>(EXPORT_NGP_PY, [PLANKARTA_CORE_PARENT, gpkgPath]);
}

export function pyInspectGpkg(gpkgPath: string): PyInspectResult {
  return runQgisPython<PyInspectResult>(INSPECT_PY, [PLANKARTA_CORE_PARENT, gpkgPath]);
}

export function pyInspectGpkgBytes(gpkgBytes: Uint8Array): PyInspectResult {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planverktyget-gpkg-'));
  const gpkgPath = path.join(tmpDir, 'roundtrip.gpkg');
  fs.writeFileSync(gpkgPath, gpkgBytes);
  try {
    return pyInspectGpkg(gpkgPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
