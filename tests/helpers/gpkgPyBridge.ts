import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const QGIS_PYTHON_BAT =
  process.env.QGIS_PYTHON_BAT ?? 'C:\\Program Files\\QGIS 3.28.5\\bin\\python-qgis-ltr.bat';

export const PLANKARTA_CORE_PARENT = path.resolve(__dirname, '..', '..', '..');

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
  if (!fs.existsSync(QGIS_PYTHON_BAT)) {
    throw new Error(`QGIS Python launcher not found: ${QGIS_PYTHON_BAT}`);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planverktyget-py-'));
  const scriptPath = path.join(tmpDir, 'bridge.py');
  fs.writeFileSync(scriptPath, pythonSource, 'utf8');

  try {
    const quotedArgs = [QGIS_PYTHON_BAT, scriptPath, ...args]
      .map((a) => `"${a}"`)
      .join(' ');

    const res = spawnSync('cmd.exe', ['/d', '/s', '/c', `"${quotedArgs}"`], {
      encoding: 'utf8',
      windowsVerbatimArguments: true,
      maxBuffer: 64 * 1024 * 1024,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
      },
    });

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
