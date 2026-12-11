import { BoverketCatalog } from '../catalog';
import {
  check1To1Provisions,
  checkCatalogAndPbl,
} from './catalogChecks';
import {
  checkHierarchyAndTopology,
  checkMetadataAndGeometry,
} from './topologyChecks';
import type {
  IssueAdder,
  ValidationInputLayers,
  ValidationIssue,
  ValidationReport,
} from './types';

export function validateDetaljplan(
  layers: ValidationInputLayers,
  crs = 'EPSG:3011',
  gpkgPathLabel = 'detaljplan.gpkg',
  catalog?: BoverketCatalog,
): ValidationReport {
  const cat = catalog ?? BoverketCatalog.load();
  const issues: ValidationIssue[] = [];

  const add: IssueAdder = (severity, code, message, layer, opts) => {
    issues.push({
      severity,
      code,
      message,
      layer,
      objekt_uuid: opts?.objekt_uuid ?? null,
      x: opts?.x ?? null,
      y: opts?.y ?? null,
      hint: opts?.hint ?? null,
    });
  };

  checkMetadataAndGeometry(layers, add);
  const { anvRecords, anvTree } = checkHierarchyAndTopology(layers, add);
  checkCatalogAndPbl(layers, cat, anvRecords, anvTree, add);
  const {
    mapSignaturesCount,
    tableSignaturesCount,
    is1To1Consistent,
  } = check1To1Provisions(layers, cat, add);

  const errorCount = issues.filter((i) => i.severity === 'ERROR').length;
  const warningCount = issues.filter((i) => i.severity === 'WARNING').length;
  const infoCount = issues.filter((i) => i.severity === 'INFO').length;

  return {
    gpkg_path: gpkgPathLabel,
    crs,
    is_valid: errorCount === 0,
    error_count: errorCount,
    warning_count: warningCount,
    info_count: infoCount,
    issues,
    summary: {
      planomrade_count: layers.planomrade.length,
      anvandningsomrade_count: layers.anvandningsomrade.length,
      egenskapsomrade_count: layers.egenskapsomrade.length,
      egenskapslinje_count: layers.egenskapslinje.length,
      egenskapspunkt_count: layers.egenskapspunkt.length,
      administrativ_bestammelse_count: layers.administrativ_bestammelse.length,
      map_signatures_count: mapSignaturesCount,
      table_signatures_count: tableSignaturesCount,
      is_1to1_consistent: is1To1Consistent,
    },
  };
}
