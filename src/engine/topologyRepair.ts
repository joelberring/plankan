/**
 * Pure TypeScript CAD/GIS topology repair engine for Swedish detaljplan projects (R1.6).
 *
 * Barrel module preserving all public exports across `topoRepair/*` submodules.
 */

export {
  type TopologyRepairOptions,
  type TopologyRepairResult,
} from './topoRepair/types';

export { repairPlanTopology } from './topoRepair/repairPlan';
