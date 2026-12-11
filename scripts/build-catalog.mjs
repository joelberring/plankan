import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'fflate';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

const catalogSrc = resolve(rootDir, '../plankarta_core/data/boverket_release_7_cache.json');
const catalogDest = resolve(rootDir, 'src/assets/catalog.slim.json.gz');
const profilesSrc = resolve(rootDir, '../plankarta_core/data/municipal_profiles.json');
const profilesDest = resolve(rootDir, 'src/assets/profiles.json');

if (!existsSync(catalogSrc) || !existsSync(profilesSrc)) {
  // Utan källfilerna bredvid (../plankarta_core/data) används de färdiga filerna i src/assets.
  if (existsSync(catalogDest) && existsSync(profilesDest)) {
    console.log('build-catalog: källfiler saknas, använder befintliga src/assets/catalog.slim.json.gz och profiles.json');
    process.exit(0);
  }
  throw new Error(`Missing catalog/profile sources: ${catalogSrc}, ${profilesSrc}`);
}

const rawCatalog = JSON.parse(readFileSync(catalogSrc, 'utf8'));
const allEntries = Array.isArray(rawCatalog.bestammelser) ? rawCatalog.bestammelser : [];

const ACTIVE_FIELDS = [
  'id',
  'bestammelsekod',
  'beteckning',
  'bestammelseformulering',
  'anvandningsform',
  'bestammelsetyp',
  'kategori',
  'underkategori',
  'geometrityp',
  'farg',
  'symbol',
  'lagstod',
  'kapitel',
  'paragraf',
  'stycke',
  'punkt',
  'forklaring',
  'uttrycktvarde',
];

const activeEntries = [];
const inactiveIds = {};

for (const item of allEntries) {
  const isActive = item.slutargalla == null && !item.tolkningsbestammelse;
  if (isActive) {
    const slim = {};
    for (const key of ACTIVE_FIELDS) {
      const val = item[key];
      if (val !== undefined && val !== null && val !== '') {
        slim[key] = val;
      } else if (key === 'id' || key === 'bestammelsekod' || key === 'beteckning' || key === 'bestammelseformulering') {
        slim[key] = val ?? '';
      }
    }
    activeEntries.push(slim);
  } else if (item.id) {
    inactiveIds[String(item.id)] = {
      bestammelsekod: item.bestammelsekod ?? null,
      beteckning: item.beteckning ?? null,
      slutargalla: item.slutargalla ?? null,
      tolkningsbestammelse: Boolean(item.tolkningsbestammelse),
    };
  }
}

if (activeEntries.length !== 671) {
  throw new Error(`Expected 671 active catalog provisions, got ${activeEntries.length}`);
}

const slimCatalog = {
  id: Number(rawCatalog.id ?? 7),
  namn: String(rawCatalog.namn ?? '20251201'),
  publicerad: rawCatalog.publicerad ?? null,
  bestammelser: activeEntries,
  inactiveIds,
};

function isGzipContentUnchanged(destPath, raw, gz) {
  if (!existsSync(destPath)) {
    return false;
  }
  const existingGz = readFileSync(destPath);
  if (Buffer.compare(existingGz, gz) === 0) {
    return true;
  }
  try {
    const decompressed = gunzipSync(existingGz);
    return Buffer.compare(decompressed, raw) === 0;
  } catch {
    return false;
  }
}

const jsonStr = JSON.stringify(slimCatalog);
const rawBytes = new TextEncoder().encode(jsonStr);
const gzBytes = gzipSync(rawBytes, { level: 9, mtime: 0 });
const catalogSkipped = isGzipContentUnchanged(catalogDest, rawBytes, gzBytes);
if (!catalogSkipped) {
  mkdirSync(dirname(catalogDest), { recursive: true });
  writeFileSync(catalogDest, gzBytes);
}

const profilesJson = JSON.parse(readFileSync(profilesSrc, 'utf8'));
const profilesStr = JSON.stringify(profilesJson, null, 2) + '\n';
const profilesSkipped = existsSync(profilesDest) && readFileSync(profilesDest, 'utf8') === profilesStr;
if (!profilesSkipped) {
  mkdirSync(dirname(profilesDest), { recursive: true });
  writeFileSync(profilesDest, profilesStr, 'utf8');
}

process.stdout.write(
  `catalog.slim.json.gz: ${activeEntries.length} active + ${Object.keys(inactiveIds).length} inactive (${jsonStr.length} B -> ${gzBytes.length} B)${catalogSkipped ? ' (unchanged, skipped)' : ''}\n`,
);
process.stdout.write(
  `profiles.json: ${Object.keys(profilesJson).length} profiles${profilesSkipped ? ' (unchanged, skipped)' : ''}\n`,
);
