import { SOL_DATE_PRESETS, type ShadowOverrides } from '../../engine';
import type { SunHoursGridResult } from '../../engine/sunHours';

export interface SolstudieSheetOptions {
  readonly dates?: readonly string[];
  readonly hours?: readonly (number | string)[];
  readonly overrides?: ShadowOverrides;
}

export interface SunHoursSheetOptions {
  readonly dateIso?: string;
  readonly startHour?: number;
  readonly endHour?: number;
  readonly stepMinutes?: number;
  readonly gridStepM?: number;
  readonly thresholdHours?: number;
  readonly overrides?: ShadowOverrides;
  readonly precomputedGrid?: SunHoursGridResult;
}

export interface SunHourColorBucket {
  readonly label: string;
  readonly hex: string;
  readonly minH: number;
  readonly maxH: number;
}

export const DEFAULT_SOL_DATES: readonly string[] = SOL_DATE_PRESETS
  .filter((p) => p.defaultEnabled)
  .map((p) => p.dateIso);

export const SUN_HOUR_BUCKETS: readonly SunHourColorBucket[] = [
  { label: '0\u20132 h', hex: '#3B5882', minH: -0.001, maxH: 2.0 },
  { label: '2\u20133,5 h', hex: '#658CAE', minH: 2.0, maxH: 3.5 },
  { label: '3,5\u20135 h', hex: '#A5AA8C', minH: 3.5, maxH: 5.0 },
  { label: '5\u20136,5 h', hex: '#E3B748', minH: 5.0, maxH: 6.5 },
  { label: '6,5\u20138 h', hex: '#F0CA54', minH: 6.5, maxH: 8.0 },
  { label: '\u2265 8 h', hex: '#FBE57A', minH: 8.0, maxH: 999.0 },
];

export function bucketIndexForHours(h: number): number {
  for (let i = 0; i < SUN_HOUR_BUCKETS.length; i++) {
    if (h < SUN_HOUR_BUCKETS[i].maxH) return i;
  }
  return SUN_HOUR_BUCKETS.length - 1;
}
