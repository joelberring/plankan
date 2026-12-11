import type { GrundkartaGroupTable } from './types';

// ---------------------------------------------------------------------------
// Stockholm & Swedish Grundkarta Layer Classification
// (O-Tid stockholm-layers.ts grammar extended for Swedish detaljplan grundkarta)
// ---------------------------------------------------------------------------

const STOCKHOLM_GEOMETRY_RE =
  /^[A-Z][a-z]+[A-Z][A-Za-z_]*?(glh|gy|gl|gb|s|t)B(?:[A-Z0-9]|$)/;
const STOCKHOLM_GROUP_RE = new RegExp(
  `^(?:Hojdkurva[a-z]*|Granslinje|Kvarter|Rattighet|Registerenhet|Gatunamn|Adress|Vagutbredning|Vagavgransning|Sparnat|Elnat|` +
    `Vattendrag|Sjo|Trad|[A-Z][a-z]*(?:byggnad|anlaggning))[A-Z0-9_]`,
);

function normalizeLayerName(name: string): string {
  return name.toLowerCase().replace(/[åä]/g, 'a').replace(/ö/g, 'o');
}

export function isStockholmDxfLayer(name: string): boolean {
  return (
    /^Park[A-Z]/.test(name) ||
    STOCKHOLM_GEOMETRY_RE.test(name) ||
    STOCKHOLM_GROUP_RE.test(name)
  );
}

export function classifyDxfLayerToGrundkarta(dxfLayer: string): GrundkartaGroupTable {
  const norm = normalizeLayerName(dxfLayer.trim());
  if (!norm || norm === '0') return 'gk_ovrigt';

  if (
    /hojdkurva|indexkurva|stodkurva|hjalpkurva|contour|elevation|\bkurva\b/.test(norm) ||
    STOCKHOLM_GEOMETRY_RE.exec(dxfLayer)?.[1] === 'glh' ||
    // Stockholm base map export with spaced suffixes: "10 m - glhB", "Jämn - glhB"
    /\s-\s*glh[a-z0-9]*$/.test(norm) ||
    // and their labels: "5 m - thB", "Udda - thB" (not spot heights such as "Markhöjd - thB")
    /^(jamn|udda|\d+(?:[.,]\d+)?\s*m)\s*-\s*th[a-z0-9]*$/.test(norm)
  ) {
    return 'gk_hojdkurvor';
  }

  if (
    /fastighetsgrans|fastighet|granslinje|kvarter|registerenhet|enhetsomrade|tomtgrans|tomtmark|tomtratt|parcel/.test(
      norm,
    ) ||
    /^tomt/.test(norm)
  ) {
    return 'gk_fastighetsgranser';
  }

  if (
    (/byggnad|bostadsbyggnad|utbyggnad|hus|fasad|building/.test(norm) ||
      /skarmtak|regnskydd/.test(norm)) &&
    !/trappa/.test(norm)
  ) {
    return 'gk_befintliga_byggnader';
  }

  if (
    /vagmitt|vagutbredning|vagavgransning|gatunamn|gata|vag|infart|refug|gangvag|sparnat|jarnvag|road|street/.test(
      norm,
    ) &&
    !/vaghinder|vagtrumma/.test(norm)
  ) {
    return 'gk_vagmittlinjer';
  }

  return 'gk_ovrigt';
}
