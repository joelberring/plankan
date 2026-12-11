/**
 * Complete Physical Model `.zip` package builder.
 */

import { strToU8, zipSync } from 'fflate';
import { CATALOG_ATTRIBUTION } from '../../engine/catalog';
import { resolveModelWorkspace } from '../../engine/terrainSlices';
import {
  exportPhysicalBuildingsToBinaryStl,
  exportPhysicalBuildingsToObj,
  exportTerrainMeshToBinaryStl,
} from '../../three/stlExport';
import { exportAssemblyKeyPdf, isBuildingAssumedHeight } from './assemblyKeyPdf';
import {
  exportPavingCardboardPaginatedDxf,
  exportPavingCardboardPaginatedSvg,
  exportPavingCardboardPdf,
} from './pavingExport';
import {
  exportTerrainSlicesPaginatedDxf,
  exportTerrainSlicesPaginatedSvg,
} from './terrainSlicesExport';
import type { PhysicalModelZipInput } from './types';

function buildModelInfoText(
  input: PhysicalModelZipInput,
  sliceFiles: readonly string[],
  pavingFiles: readonly string[],
  sliceSheetCount: number,
  pavingSheetCount: number,
  workspaceWidthMm: number,
  workspaceHeightMm: number,
  warnings: readonly string[],
): string {
  const { buildings, terrainSlices, terrainMesh, pavingCutout, frame, cfg, meta } = input;
  const propCount = buildings.filter((b) => b.kind === 'proposal').length;
  const surrCount = buildings.filter((b) => b.kind === 'surrounding').length;
  const assumedCount = buildings.filter(isBuildingAssumedHeight).length;
  const terrainSpanM = Math.max(0, terrainMesh.maxZ - terrainMesh.minZ);
  const terrainModeSv =
    terrainMesh.mode === 'smooth' ? 'Slät 3D-terräng' : 'Stegad skivterräng';

  const lines = [
    '========================================================================',
    'FYSISK MODELL — EXPORTPAKET (Plankan)',
    '========================================================================',
    `Plannamn:         ${meta?.plannamn ?? 'Detaljplan'}`,
    `Kommun:           ${meta?.kommunnamn ?? '-'}`,
    `Koordinatsystem:  ${meta?.crs_plan ?? '-'} / ${meta?.crs_hojd ?? 'RH 2000'}`,
    `Skala:            1:${cfg.scaleDenominator} (1 m = ${frame.mmPerM.toFixed(3)} mm)`,
    `Modellmått:       ${frame.widthMm.toFixed(1)} × ${frame.heightMm.toFixed(1)} mm (${frame.widthM.toFixed(1)} × ${frame.heightM.toFixed(1)} m)`,
    `Arbetsyta (skär): ${workspaceWidthMm.toFixed(0)} × ${workspaceHeightMm.toFixed(0)} mm`,
    `Rotation:         ${frame.rotationDeg.toFixed(1)}°`,
    `Ekvidistans:      ${cfg.contourStepM} m -> skivtjocklek ${frame.sliceThicknessMm.toFixed(2)} mm`,
    `Terrängspann:     ${terrainMesh.minZ.toFixed(2)}–${terrainMesh.maxZ.toFixed(2)} m (spänn ${terrainSpanM.toFixed(2)} m, bas ${terrainMesh.baseZ.toFixed(2)} m, läge: ${terrainModeSv})`,
    `Frigolitskivor:   ${terrainSlices.length} skivor/nivåer (${sliceSheetCount} skärark)`,
    `Sockeldjup:       ${cfg.sockelDepthM.toFixed(1)} m`,
    `STL-utläggning:   ${cfg.stlLayoutMode === 'flat_grid' ? 'Plattlagd på Z=0 med 4 mm mellanrum (utan stödmaterial)' : 'Verklig terränghöjd'}`,
    `Byggnader:        ${propCount} förslag (P1–P${propCount}), ${surrCount} omgivande (B1–B${surrCount})`,
    `Antagen höjd:     ${assumedCount} st (saknar höjduppgift i grundkarta, markerade med *)`,
    `Papp-utskärning:  ${pavingCutout.cutPolygonsMm.length} väg-/torgytor, ${pavingCutout.curbLinesMm.length} kantstenar, ${pavingCutout.detailLinesMm.length} detaljer (${pavingSheetCount} skärark)`,
    '',
    'INNEHÅLL I PAKETET:',
    '- hus_forslag.stl               3D-utskrift föreslagna byggnader (mm, binär STL)',
    '- hus_omgivning.stl             3D-utskrift omgivande byggnader (mm, binär STL)',
    '- hus_alla.obj (+ .mtl)         Alla byggnader med materialgrupper (mm)',
    ...sliceFiles.map(
      (f) => `- ${f.padEnd(28, ' ')}  Laserskärning frigolitskivor ($INSUNITS=4 mm: CUT, SCORE_NEXT, SCORE_HUS, LABEL)`,
    ),
    '- mark_3d_terrang.stl           Vattentät 3D-terrängmesh för 3D-utskrift/CNC (mm, botten Z=0)',
    ...pavingFiles.map(
      (f) => `- ${f.padEnd(28, ' ')}  Laserskärning/fräsning papp ($INSUNITS=4 mm: CUT, MILL_KANTSTEN, MILL_DETALJ, REF)`,
    ),
    '- vag_hordgjort_papp_1_1.pdf    1:1 mm skärmall för utskrift (100 % skala)',
    '- hus_monteringskarta.pdf       Numrerad översiktskarta P1–Pn / B1–Bn (* = antagen höjd) + tabell',
    '- 00_modellinfo.txt             Denna sammanfattning (UTF-8)',
    ...(warnings.length > 0 ? ['', 'VARNINGAR:', ...warnings.map((w) => `- ${w}`)] : []),
    '',
    'FYSISK MODELL — EJ JURIDISKT BINDANDE',
    CATALOG_ATTRIBUTION,
    '',
  ];
  return lines.join('\n');
}

/**
 * Packages all physical model deliverables (binary STLs, OBJ+MTL, foam-board DXF/SVG sheets,
 * cardboard DXF/SVG sheets & 1:1 PDF, assembly key PDF, and README) into a single `.zip` buffer.
 */
export async function exportPhysicalModelZip(input: PhysicalModelZipInput): Promise<Uint8Array> {
  const { buildings, terrainSlices, terrainMesh, pavingCutout, frame, cfg, meta, workspace } = input;

  const proposalStl = exportPhysicalBuildingsToBinaryStl(buildings, cfg, 'proposal');
  const surroundingStl = exportPhysicalBuildingsToBinaryStl(buildings, cfg, 'surrounding');
  const terrainStl = exportTerrainMeshToBinaryStl(terrainMesh, cfg);
  const objRes = exportPhysicalBuildingsToObj(buildings, cfg, {
    kindFilter: 'all',
    objFilename: 'hus_alla.obj',
    mtlFilename: 'hus_alla.mtl',
  });

  const slicesDxf = exportTerrainSlicesPaginatedDxf(terrainSlices, frame, { workspace });
  const slicesSvg = exportTerrainSlicesPaginatedSvg(terrainSlices, frame, { workspace });

  const pavingDxf = exportPavingCardboardPaginatedDxf(pavingCutout, frame, { workspace });
  const pavingSvg = exportPavingCardboardPaginatedSvg(pavingCutout, frame, { workspace });

  const [pavingPdf, assemblyPdf] = await Promise.all([
    exportPavingCardboardPdf(pavingCutout, frame),
    exportAssemblyKeyPdf(buildings, frame, cfg, meta),
  ]);

  const ws = resolveModelWorkspace(workspace);
  const assumedCount = buildings.filter(isBuildingAssumedHeight).length;
  const derivedWarnings: string[] = [];
  if (assumedCount > 0) {
    derivedWarnings.push(
      `${assumedCount} omgivande byggnad(er) saknar höjduppgift i grundkartan och använder antagen höjd (markerade med * i hus_monteringskarta.pdf).`,
    );
  }
  if (terrainSlices.length === 0 && cfg.terrainMode === 'stepped') {
    derivedWarnings.push(
      'Inga frigolitskivor genererades (saknar terrängdata eller överskred maxgränsen för skivor).',
    );
  }
  const warnings = Array.from(
    new Set(
      [...(input.warnings ?? []), slicesDxf.warning, pavingDxf.warning, ...derivedWarnings].filter(
        (w): w is string => Boolean(w && w.trim().length > 0),
      ),
    ),
  );
  const sliceFileNames = [
    ...slicesDxf.sheets.map((s) => s.filename),
    ...slicesSvg.sheets.map((s) => s.filename),
  ];
  const pavingFileNames = [
    ...pavingDxf.sheets.map((s) => s.filename),
    ...pavingSvg.sheets.map((s) => s.filename),
  ];

  const infoTxt = buildModelInfoText(
    input,
    sliceFileNames,
    pavingFileNames,
    slicesDxf.sheets.length,
    pavingDxf.sheets.length,
    ws.widthMm,
    ws.heightMm,
    warnings,
  );

  const entries: Record<string, Uint8Array> = {
    '00_modellinfo.txt': strToU8(infoTxt),
    'hus_forslag.stl': proposalStl,
    'hus_omgivning.stl': surroundingStl,
    'hus_alla.obj': strToU8(objRes.obj),
    'hus_alla.mtl': strToU8(objRes.mtl),
    'mark_3d_terrang.stl': terrainStl,
    'vag_hordgjort_papp_1_1.pdf': pavingPdf,
    'hus_monteringskarta.pdf': assemblyPdf,
  };

  for (const s of slicesDxf.sheets) {
    entries[s.filename] = strToU8(s.content);
  }
  for (const s of slicesSvg.sheets) {
    entries[s.filename] = strToU8(s.content);
  }
  for (const s of pavingDxf.sheets) {
    entries[s.filename] = strToU8(s.content);
  }
  for (const s of pavingSvg.sheets) {
    entries[s.filename] = strToU8(s.content);
  }

  return zipSync(entries, { level: 6 });
}
