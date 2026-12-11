import type { PlanProject } from '../types';

export interface TopologyRepairOptions {
  readonly snapGapTolM?: number; // default 0.05
  readonly minSliverAreaM2?: number; // default 0.05
  readonly fillSmallGaps?: boolean; // default true
}

export interface TopologyRepairResult {
  readonly project: PlanProject;
  readonly snappedNodes: number;
  readonly clippedOverlaps: number;
  readonly filledGaps: number;
  readonly removedSlivers: number;
  readonly summaryLines: readonly string[];
}

export interface NodeClusterItem {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  x: number;
  y: number;
  isPlan: boolean;
}

export interface SegItem {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  isPlan: boolean;
  sourceKey: string;
}
