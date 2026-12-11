import { formatProvisions } from '../provisions';
import {
  buildSbkGrundkartaLegendData,
  buildSbkProvisionBlocks,
  buildSbkTitleblockData,
  buildSbkUpplysningarData,
  fontScaleForPage,
  SBK_LEAD_TEXT,
  SBK_PT,
  sbkScalebarLengthM,
  type SbkProvisionBlock,
  type SbkUpplysningarData,
} from '../sbk';
import type {
  EngineGeometry,
  PlanLayersMap,
  PlanProject,
  SheetDisplayOptions,
} from '../types';
import {
  chooseBestScale,
  computeSbkGeometry,
  gridIntervalM,
  pageDimensionsMm,
} from './geometry';
import {
  type BoxRect,
  type CoordCrossLabel,
  type LayoutConfig,
  PT_TO_MM,
  roundTo,
  type SheetLayoutConfig,
  type SheetModel,
  type TextMeasureOptions,
  type TextMeasurer,
} from './types';

export function wrapParagraphLines(
  text: string,
  maxWidthMm: number,
  sizePt: number,
  measurer: TextMeasurer,
  opts?: TextMeasureOptions,
): string[] {
  const cleaned = text.replace(/\r\n/g, '\n');
  const paragraphs = cleaned.split('\n');
  const lines: string[] = [];
  const limit = Math.max(5.0, maxWidthMm);

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (measurer.measureWidthMm(candidate, sizePt, opts) <= limit) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

function geometryBBox(geom: EngineGeometry | null): BoxRect | null {
  if (!geom) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;

  const visit = (c: readonly number[]): void => {
    if (c.length < 2) return;
    any = true;
    if (c[0] < minX) minX = c[0];
    if (c[0] > maxX) maxX = c[0];
    if (c[1] < minY) minY = c[1];
    if (c[1] > maxY) maxY = c[1];
  };

  const walk = (g: EngineGeometry): void => {
    switch (g.type) {
      case 'Point':
        visit(g.coordinates);
        break;
      case 'LineString':
      case 'MultiPoint':
        for (const pt of g.coordinates) visit(pt);
        break;
      case 'Polygon':
      case 'MultiLineString':
        for (const ring of g.coordinates) {
          for (const pt of ring) visit(pt);
        }
        break;
      case 'MultiPolygon':
      case 'MultiPolygonZ':
        for (const poly of g.coordinates) {
          for (const ring of poly) {
            for (const pt of ring) visit(pt);
          }
        }
        break;
      case 'GeometryCollection':
        for (const sub of g.geometries) walk(sub);
        break;
    }
  };

  walk(geom);
  return any ? [minX, minY, maxX, maxY] : null;
}

export function computePlanRawBounds(layers: PlanLayersMap): BoxRect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;

  const scan = (feats: readonly { geometry: EngineGeometry | null }[]): void => {
    for (const f of feats) {
      const b = geometryBBox(f.geometry);
      if (!b) continue;
      any = true;
      if (b[0] < minX) minX = b[0];
      if (b[1] < minY) minY = b[1];
      if (b[2] > maxX) maxX = b[2];
      if (b[3] > maxY) maxY = b[3];
    }
  };

  scan(layers.planomrade);
  if (!any) scan(layers.anvandningsomrade);
  if (!any) scan(layers.egenskapsomrade);
  return any ? [minX, minY, maxX, maxY] : null;
}

export function resolveEffectiveScale(
  planBounds: BoxRect,
  config: Pick<LayoutConfig, 'scale' | 'autoScale'>,
  mapWMm: number,
  mapHMm: number,
): number {
  if (config.autoScale !== false) {
    const planWM = Math.max(10.0, planBounds[2] - planBounds[0]);
    const planHM = Math.max(10.0, planBounds[3] - planBounds[1]);
    return chooseBestScale(planWM, planHM, mapWMm, mapHMm);
  }
  return Math.max(20, Math.round(config.scale));
}

export function selectCoordCrossLabel(
  mapCenter: readonly [number, number],
  mapWMm: number,
  mapHMm: number,
  scale: number,
  step: number,
  planBounds: BoxRect,
): CoordCrossLabel | null {
  const halfW = (0.5 * mapWMm * scale) / 1000.0;
  const halfH = (0.5 * mapHMm * scale) / 1000.0;
  const minE = mapCenter[0] - halfW;
  const maxE = mapCenter[0] + halfW;
  const minN = mapCenter[1] - halfH;
  const maxN = mapCenter[1] + halfH;
  const widthM = maxE - minE;
  const heightM = maxN - minN;
  if (widthM <= 0 || heightM <= 0 || step <= 0) return null;

  const gx0 = Math.ceil(minE / step) * step;
  const gy0 = Math.ceil(minN / step) * step;
  if ((maxE - gx0) / step > 40 || (maxN - gy0) / step > 40) return null;

  let best: { score: number; label: CoordCrossLabel } | null = null;
  for (let gx = gx0; gx < maxE; gx += step) {
    for (let gy = gy0; gy < maxN; gy += step) {
      const fx = (gx - minE) / widthM;
      const fy = (maxN - gy) / heightM;
      const inside =
        gx >= planBounds[0] - 8 &&
        gx <= planBounds[2] + 8 &&
        gy >= planBounds[1] - 8 &&
        gy <= planBounds[3] + 8;
      if (fx > 0.04 && fx < 0.92 && fy > 0.04 && fy < 0.94 && !inside) {
        const score = Math.abs(fx - 0.62) + Math.abs(fy - 0.3);
        if (!best || score < best.score) {
          best = { score, label: { gx, gy, fx, fy } };
        }
      }
    }
  }
  return best ? best.label : null;
}

function splitBlocksIntoColumns(
  blocks: readonly SbkProvisionBlock[],
  columns: 1 | 2 | 3,
): SbkProvisionBlock[][] {
  const cols: SbkProvisionBlock[][] = Array.from({ length: columns }, () => []);
  if (columns === 1) {
    cols[0] = [...blocks];
    return cols;
  }
  const total = blocks.reduce((acc, b) => acc + b.estimatedLines, 0) + 6.0;
  const target = total / columns;
  let ci = 0;
  let acc = 6.0;
  for (const blk of blocks) {
    if (ci < columns - 1 && cols[ci].length > 0 && acc + blk.estimatedLines * 0.5 > target) {
      ci += 1;
      acc = 0.0;
    }
    cols[ci].push(blk);
    acc += blk.estimatedLines;
  }
  return cols;
}

export function measureUpplysningarHeightMm(
  data: SbkUpplysningarData,
  colWMm: number,
  fs: number,
  measurer: TextMeasurer,
): number {
  const headPt = (SBK_PT.up_head ?? 15.0) * fs;
  const bodyPt = 11.5 * fs;
  const lineMm = bodyPt * PT_TO_MM * 1.2;
  const paraGap = 1.6 * fs;

  let h = headPt * PT_TO_MM * 1.15 + 2.0 * fs;
  const paras: string[] = [];
  if (data.consistsOf.length > 0) {
    paras.push(['Planen består av:', ...data.consistsOf].join('\n'));
  }
  if (data.attached.length > 0) {
    paras.push(['Till planen hör:', ...data.attached].join('\n'));
  }
  if (data.pblLine.trim()) {
    paras.push(data.pblLine);
  }
  if (data.extraParagraph) paras.push(data.extraParagraph);

  for (const p of paras) {
    const wrapped = wrapParagraphLines(p, colWMm, bodyPt, measurer);
    h += wrapped.length * lineMm + paraGap;
  }
  return h;
}

function measureProvisionsColumnHeightMm(
  blocks: readonly SbkProvisionBlock[],
  isFirstCol: boolean,
  leadLines: readonly string[],
  colWMm: number,
  fs: number,
  measurer: TextMeasurer,
): number {
  const bodyPt = (SBK_PT.body ?? 11.5) * fs;
  const h1Pt = (SBK_PT.h1 ?? 18.0) * fs;
  const h2Pt = (SBK_PT.h2 ?? 15.0) * fs;
  const h3Pt = (SBK_PT.h3 ?? 11.5) * fs;
  const h4Pt = (SBK_PT.h4 ?? 12.5) * fs;
  const bodyLineMm = bodyPt * PT_TO_MM * 1.2;
  const textColOffset = 36.0 * fs;
  const textMaxW = Math.max(30.0 * fs, colWMm - textColOffset);

  let y = 0;
  let isTopElement = true;

  if (isFirstCol) {
    y += h1Pt * PT_TO_MM * 1.15 + 1.5 * fs;
    y += leadLines.length * bodyLineMm + 3.0 * fs;
    isTopElement = false;
  }

  for (const blk of blocks) {
    if (blk.sectionHead) {
      if (!isTopElement) y += 4.0 * fs;
      y += h2Pt * PT_TO_MM * 1.1 + 1.2 * fs;
      isTopElement = false;
    }

    for (const sg of blk.subgroups) {
      if (sg.category) {
        if (blk.sectionNum === 6 && sg.category === 'Genomförandetid') {
          y += 3.2 * fs + h4Pt * PT_TO_MM * 1.15 + 0.8 * fs;
        } else {
          y += (isTopElement ? 0 : 2.6 * fs) + h3Pt * PT_TO_MM * 1.15 + 0.8 * fs;
        }
        isTopElement = false;
      } else if (
        blk.sectionNum === 6 &&
        blk.h4Heading === 'Huvudmannaskap' &&
        sg.rows.some((r) => r.text.includes('enskilt'))
      ) {
        y += 3.2 * fs + h4Pt * PT_TO_MM * 1.15 + 0.8 * fs;
        isTopElement = false;
      }

      for (const row of sg.rows) {
        if (row.kind === 'free') {
          const lines = wrapParagraphLines(row.text, colWMm, bodyPt, measurer);
          y += 0.8 * fs + lines.length * bodyLineMm + 0.8 * fs;
        } else {
          const display =
            row.kind === 'pattern' && row.code ? `${row.code}  ${row.text}` : row.text;
          const lines = wrapParagraphLines(display, textMaxW, bodyPt, measurer);
          const minSwatchH =
            row.kind === 'boundary' || row.kind === 'use' || row.kind === 'pattern'
              ? 5.5 * fs
              : bodyLineMm;
          y += Math.max(minSwatchH, lines.length * bodyLineMm) + 1.8 * fs;
        }
        isTopElement = false;
      }
    }
  }
  return y;
}

export function buildSheetModel(
  project: PlanProject,
  hasIllustrationsplan: boolean,
  config: SheetLayoutConfig,
  displayOptions: SheetDisplayOptions,
  measurer: TextMeasurer,
): SheetModel {
  const pageMm = pageDimensionsMm(config);
  const fs = fontScaleForPage(pageMm[0], pageMm[1]);
  const meta = project.metadata;
  const formatted = formatProvisions(project.layers, meta, project.crs || 'EPSG:3011');
  const rawBlocks = buildSbkProvisionBlocks(formatted, meta, config.profileId, displayOptions);
  const blocks: SbkProvisionBlock[] = rawBlocks.map((b) => ({
    ...b,
    subgroups: b.subgroups.map((sg) => ({ ...sg, rows: [...sg.rows] })),
  }));

  const showSectionLegend = Boolean(config.show_section_lines || displayOptions.show_section_lines);
  const extraEntries = [...(displayOptions.grans_entries ?? [])];
  if (showSectionLegend && !extraEntries.some((e) => e.kind === 'snittlinje')) {
    extraEntries.push({
      kind: 'snittlinje',
      label: "Snittlinje för sektion (A–A')",
      enabled: true,
    });
  }
  if (extraEntries.length > 0) {
    let sec1Idx = blocks.findIndex((b) => b.sectionNum === 1);
    if (sec1Idx === -1) {
      blocks.unshift({
        estimatedLines: 2.5,
        sectionNum: 1,
        sectionHead: 'GRÄNSBETECKNINGAR',
        category: null,
        h4Heading: null,
        subgroups: [{ category: null, rows: [] }],
      });
      sec1Idx = 0;
    }
    const sec1 = blocks[sec1Idx];
    const targetRows = sec1.subgroups[0]?.rows ?? [];
    let addedLines = 0;
    for (const entry of extraEntries) {
      if (entry.enabled === false) continue;
      const already = targetRows.some(
        (r) => r.kind === 'boundary' && r.symbolKind === entry.kind,
      );
      if (!already) {
        targetRows.push({
          kind: 'boundary',
          symbolKind: entry.kind,
          text: entry.label,
        });
        addedLines += 1.25;
      }
    }
    if (addedLines > 0) {
      blocks[sec1Idx] = {
        ...sec1,
        estimatedLines: sec1.estimatedLines + addedLines,
      };
    }
  }

  const show3dInset = Boolean(config.show_3d_inset || displayOptions.show_3d_inset);

  const hasIll =
    hasIllustrationsplan ||
    Boolean(displayOptions.has_illustrationsplan) ||
    project.layers.illustration_yta.length > 0 ||
    project.layers.illustration_linje.length > 0 ||
    project.layers.illustration_punkt.length > 0;

  const upplysningar = buildSbkUpplysningarData(displayOptions, hasIll);
  const grundkartaLegend = buildSbkGrundkartaLegendData(meta, displayOptions, config.profileId);
  const titleblock = buildSbkTitleblockData(
    meta,
    displayOptions,
    config.profileId,
    meta?.datum_beslut ?? '2026-03-15',
  );

  const colW = roundTo(140.0 * fs, 1);
  const bodyPt = (SBK_PT.body ?? 11.5) * fs;
  const leadText = String(displayOptions.lead_text ?? '').trim() || SBK_LEAD_TEXT;
  const leadLines = wrapParagraphLines(leadText, colW, bodyPt, measurer);
  const upHeightMm = measureUpplysningarHeightMm(upplysningar, colW, fs, measurer);

  const tryColumns = (cand: 1 | 2 | 3) => {
    const g = computeSbkGeometry(config, cand, null, show3dInset);
    const cols = splitBlocksIntoColumns(blocks, cand);
    const colHeights = cols.map((colBlocks, idx) => {
      let h = measureProvisionsColumnHeightMm(colBlocks, idx === 0, leadLines, colW, fs, measurer);
      if (idx === cols.length - 1) {
        h += 4.0 * fs + upHeightMm;
      }
      return h;
    });
    const maxH = Math.max(...colHeights, 0);
    return { g, cols, colHeights, maxH };
  };

  let chosenCols: 1 | 2 | 3 = 1;
  let chosenResult = tryColumns(1);

  if (config.columns && config.columns !== 'auto') {
    chosenCols = config.columns;
    chosenResult = tryColumns(chosenCols);
  } else {
    for (const cand of [1, 2, 3] as const) {
      const res = tryColumns(cand);
      chosenCols = cand;
      chosenResult = res;
      if (res.maxH <= res.g['provisions'][3]) {
        break;
      }
    }
  }

  const boxes = chosenResult.g;
  const [, , mw, mh] = boxes['map'];
  const rawBounds = computePlanRawBounds(project.layers) ?? [142300, 6582300, 142500, 6582500];
  const effectiveScale = resolveEffectiveScale(rawBounds, config, mw, mh);
  const mapCenter: readonly [number, number] = [
    0.5 * (rawBounds[0] + rawBounds[2]),
    0.5 * (rawBounds[1] + rawBounds[3]),
  ];
  const gridStepM = gridIntervalM(effectiveScale, config.profileId);
  const coordLabel = selectCoordCrossLabel(mapCenter, mw, mh, effectiveScale, gridStepM, rawBounds);

  return {
    config,
    pageMm,
    fs,
    nCols: chosenCols,
    boxes,
    effectiveScale,
    planBounds: rawBounds,
    mapCenter,
    gridStepM,
    coordLabel,
    provisionsLeadLines: leadLines,
    provisionsColumns: chosenResult.cols,
    provisionsColumnHeightsMm: chosenResult.colHeights,
    provisionsMaxHeightMm: chosenResult.maxH,
    upplysningar,
    upplysningarHeightMm: upHeightMm,
    grundkartaLegend,
    titleblock,
    scalebarLengthM: sbkScalebarLengthM(effectiveScale),
    pageFormatLabel: config.pageFormat.trim().toUpperCase(),
  };
}
