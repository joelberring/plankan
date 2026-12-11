/**
 * Public types and constants for the standalone Consultation View ("Samrådsvy") HTML exporter.
 */

import type { Envelope3DResult } from '../../engine/envelope3d';
import type { IllustrationStyleId } from '../../engine/illustration';
import type { IllustrationStudioDocument } from '../../engine/illustrationStudio';
import type { SectionProfile } from '../../engine/section';
import type { SunHoursGridResult } from '../../engine/sunHours';
import type { EngineFeature, PlanProject } from '../../engine/types';

export interface SamradsvyUsageBreakdown {
  readonly beteckning: string;
  readonly anvandningsform: string;
  readonly areaM2: number;
  readonly sharePct: number;
}

export interface SamradsvyAffectedProperty {
  readonly fastighetsbeteckning: string;
  readonly relation: string;
  readonly minDistanceM: number;
  readonly affectedAreaM2: number;
  readonly shareOfPlanPct: number;
  readonly usageCodes: readonly string[];
}

export interface SamradsvyKeyFigures {
  readonly planAreaM2: number;
  readonly planAreaHa: number;
  readonly kvartersmarkM2: number;
  readonly allmanPlatsM2: number;
  readonly vattenomradeM2: number;
  readonly usageBreakdown: readonly SamradsvyUsageBreakdown[];
  readonly allowedByaM2: number;
  readonly estimatedBtaM2: number;
  readonly estimatedVolumeM3: number;
  readonly estimatedDwellingCount: number;
  readonly floorHeightM: number;
  readonly apartmentSizeM2: number;
  readonly exploateringstalBta: number | null;
  readonly exploateringstalBya: number | null;
  readonly greenSharePct: number;
  readonly prickmarkM2: number;
  readonly korsmarkM2: number;
  readonly affectedProperties?: readonly SamradsvyAffectedProperty[];
  readonly attribution?: string;
}

export interface SamradsvyProvisionLink {
  readonly beteckning: string;
  readonly katalogUuid: string;
  readonly bestammelsekod: string;
  readonly objektUuid: string | null;
  readonly bestammelseUuid: string | null;
  readonly formulering: string;
  readonly matchReason: string;
}

export interface SamradsvyPlanSection {
  readonly sectionId: string;
  readonly orderIndex: number;
  readonly heading: string;
  readonly text: string;
  readonly temaId: string | null;
  readonly provisionLinks: readonly SamradsvyProvisionLink[];
}

export interface SamradsvyExportOptions {
  readonly project: PlanProject;
  readonly profileId?: string;
  readonly keyFigures?: SamradsvyKeyFigures;
  readonly envelope?: Envelope3DResult;
  readonly illustrationStyleId?: IllustrationStyleId | string;
  readonly studioDoc?: IllustrationStudioDocument;
  readonly sectionProfiles?: readonly SectionProfile[];
  readonly sunHoursGrid?: SunHoursGridResult;
  readonly planbeskrivningSections?: readonly SamradsvyPlanSection[];
  readonly existingBuildings?: readonly EngineFeature[];
}

export const SAMRADSVY_PROTOTYPE_NOTICE =
  'SAMRÅDSUNDERLAG / PROTOTYP — KONTROLLERA ALLTID MOT BESLUTAD PLANKARTA';
