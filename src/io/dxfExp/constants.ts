import { hexToRgb } from '../../engine/colors';
import type { Envelope3DResult } from '../../engine/envelope3d';

export const DXF_LAYER_PLANOMRADE = 'DP_PLANOMRADE';
export const DXF_LAYER_ANVANDNING = 'DP_ANVANDNING';
export const DXF_LAYER_EGENSKAP_OMRADE = 'DP_EGENSKAP_OMRADE';
export const DXF_LAYER_EGENSKAP_LINJE = 'DP_EGENSKAP_LINJE';
export const DXF_LAYER_EGENSKAP_PUNKT = 'DP_EGENSKAP_PUNKT';
export const DXF_LAYER_ADMINISTRATIV = 'DP_ADMINISTRATIV';
export const DXF_LAYER_TEXT = 'DP_TEXT';
export const DXF_LAYER_BYGGRATT_3D = 'DP_BYGGRATT_3D';
export const DXF_LAYER_ILLUSTRATION_YTA = 'DP_ILLUSTRATION_YTA';
export const DXF_LAYER_ILLUSTRATION_LINJE = 'DP_ILLUSTRATION_LINJE';
export const DXF_LAYER_ILLUSTRATION_PUNKT = 'DP_ILLUSTRATION_PUNKT';

export interface DxfExportOptions {
  readonly profileId?: string;
  readonly envelope?: Envelope3DResult;
  readonly include3dEnvelope?: boolean;
  readonly includeIllustrations?: boolean;
  readonly precisionDecimals?: number;
}

export type Pt3 = readonly [number, number, number];

export interface LayerDef {
  readonly name: string;
  readonly aciColor: number;
  readonly linetype: string;
}

const ACI_PALETTE: ReadonlyArray<readonly [number, number, number, number]> = [
  [1, 255, 0, 0],
  [2, 255, 255, 0],
  [3, 0, 255, 0],
  [4, 0, 255, 255],
  [5, 0, 0, 255],
  [6, 255, 0, 255],
  [8, 128, 128, 128],
  [9, 192, 192, 192],
  [22, 204, 102, 102],
  [30, 255, 127, 0],
  [34, 180, 110, 70],
  [42, 235, 195, 110],
  [52, 245, 225, 125],
  [82, 130, 210, 120],
  [94, 70, 150, 70],
  [142, 135, 190, 235],
  [212, 225, 165, 200],
  [252, 165, 170, 175],
];

export function hexToAci(hexColor: string | null | undefined, fallback = 7): number {
  if (!hexColor) return fallback;
  try {
    const [r, g, b] = hexToRgb(hexColor);
    let bestCode = fallback;
    let bestDistSq = Infinity;
    for (const [aci, ar, ag, ab] of ACI_PALETTE) {
      const dr = r - ar;
      const dg = g - ag;
      const db = b - ab;
      const dSq = dr * dr + dg * dg + db * db;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestCode = aci;
      }
    }
    return bestCode;
  } catch {
    return fallback;
  }
}
