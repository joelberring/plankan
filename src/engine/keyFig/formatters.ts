import { formatera, formateraHogst } from '../tal';
import type { PlanKeyFiguresReport } from './types';

function csvEscape(cell: string | number): string {
  const s = String(cell);
  if (s.includes(';') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function formatKeyFiguresCsv(report: PlanKeyFiguresReport): string {
  const lines: string[] = [];
  const row = (...cols: Array<string | number>): void => {
    lines.push(cols.map(csvEscape).join(';'));
  };

  row('Avsnitt', 'Nyckeltal', 'Värde', 'Enhet', 'Notering');
  row('Sammanfattning', 'Planområdesarea', formateraHogst(report.planAreaM2, 1), 'm²', `${formateraHogst(report.planAreaHa, 4)} ha`);
  row('Sammanfattning', 'Kvartersmark', formateraHogst(report.kvartersmarkM2, 1), 'm²', '');
  row('Sammanfattning', 'Allmän plats', formateraHogst(report.allmanPlatsM2, 1), 'm²', '');
  row('Sammanfattning', 'Vattenområde', formateraHogst(report.vattenomradeM2, 1), 'm²', '');
  row('Sammanfattning', 'Byggbar markyta (exkl. prick/korsmark)', formateraHogst(report.buildableAreaM2, 1), 'm²', '');
  row('Sammanfattning', 'Prickmark', formateraHogst(report.prickmarkM2, 1), 'm²', '');
  row('Sammanfattning', 'Korsmark', formateraHogst(report.korsmarkM2, 1), 'm²', '');
  row('Sammanfattning', 'Tillåten BYA', formateraHogst(report.allowedByaM2, 1), 'm²', '');
  row('Sammanfattning', 'Uppskattad BTA', formateraHogst(report.estimatedBtaM2, 1), 'm²', `Våningshöjd ${formateraHogst(report.floorHeightM, 2)} m`);
  row('Sammanfattning', 'Uppskattad byggnadsvolym', formateraHogst(report.estimatedVolumeM3, 1), 'm³', '');
  row('Sammanfattning', 'Exploateringstal (e-tal BTA)', report.exploateringstalBta !== null ? formateraHogst(report.exploateringstalBta, 3) : '-', '-', '');
  row('Sammanfattning', 'Exploateringstal (BYA)', report.exploateringstalBya !== null ? formateraHogst(report.exploateringstalBya, 3) : '-', '-', '');
  row('Sammanfattning', 'Grönyteandel', formateraHogst(report.greenSharePct, 1), '%', '');
  row('Sammanfattning', 'Uppskattat antal lägenheter', report.estimatedDwellingCount, 'st', `Snitt ${formateraHogst(report.apartmentSizeM2, 0)} m²/lgh`);

  lines.push('');
  row('Markanvändning', 'Beteckning', 'Användningsform', 'Area (m²)', 'Area (ha)', 'Andel (%)');
  for (const u of report.usageBreakdown) {
    row(
      'Markanvändning',
      u.beteckning,
      u.anvandningsform,
      formateraHogst(u.areaM2, 1),
      formateraHogst(u.areaHa, 4),
      formateraHogst(u.sharePct, 1),
    );
  }

  lines.push('');
  row('Berörda fastigheter', 'Fastighetsbeteckning', 'Relation', 'Min avstånd (m)', 'Berörd area (m²)', 'Andel av plan (%)', 'Användning');
  for (const p of report.affectedProperties) {
    row(
      'Berörda fastigheter',
      p.fastighetsbeteckning,
      p.relation === 'inom_planomrade' ? 'Inom planområde' : 'Granne (inom buffert)',
      formateraHogst(p.minDistanceM, 2),
      formateraHogst(p.affectedAreaM2, 1),
      formateraHogst(p.shareOfPlanPct, 1),
      p.usageCodes.join(', '),
    );
  }

  lines.push('');
  row('Källa', report.attribution);
  return lines.join('\n');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatKeyFiguresClipboardTable(report: PlanKeyFiguresReport): {
  readonly html: string;
  readonly tsv: string;
} {
  const summaryRows: Array<readonly [string, string, string]> = [
    ['Planområdesarea', `${formatera(report.planAreaM2, 1)} m²`, `${formatera(report.planAreaHa, 4)} ha`],
    ['Kvartersmark', `${formatera(report.kvartersmarkM2, 1)} m²`, ''],
    ['Allmän plats', `${formatera(report.allmanPlatsM2, 1)} m²`, ''],
    ['Vattenområde', `${formatera(report.vattenomradeM2, 1)} m²`, ''],
    ['Byggbar yta', `${formatera(report.buildableAreaM2, 1)} m²`, 'Exkl. prick-/korsmark'],
    ['Prickmark', `${formatera(report.prickmarkM2, 1)} m²`, ''],
    ['Korsmark', `${formatera(report.korsmarkM2, 1)} m²`, ''],
    ['Tillåten BYA', `${formatera(report.allowedByaM2, 1)} m²`, ''],
    ['Uppskattad BTA', `${formatera(report.estimatedBtaM2, 1)} m²`, `Våningshöjd ${formateraHogst(report.floorHeightM, 2)} m`],
    ['Uppskattad volym', `${formatera(report.estimatedVolumeM3, 1)} m³`, ''],
    ['Exploateringstal (BTA)', report.exploateringstalBta !== null ? formatera(report.exploateringstalBta, 2) : '–', ''],
    ['Exploateringstal (BYA)', report.exploateringstalBya !== null ? formatera(report.exploateringstalBya, 2) : '–', ''],
    ['Grönyteandel', `${formatera(report.greenSharePct, 1)} %`, ''],
    ['Uppskattat antal lägenheter', `${report.estimatedDwellingCount} st`, `à ${formateraHogst(report.apartmentSizeM2, 0)} m²`],
  ];

  const tsvLines: string[] = [
    'Nyckeltal\tVärde\tNotering',
    ...summaryRows.map((r) => `${r[0]}\t${r[1]}\t${r[2]}`),
  ];

  if (report.usageBreakdown.length > 0) {
    tsvLines.push('', 'Beteckning\tAnvändningsform\tArea (m²)\tArea (ha)\tAndel (%)');
    for (const u of report.usageBreakdown) {
      tsvLines.push(
        `${u.beteckning}\t${u.anvandningsform}\t${formatera(u.areaM2, 1)}\t${formatera(u.areaHa, 4)}\t${formatera(u.sharePct, 1)}`,
      );
    }
  }

  if (report.affectedProperties.length > 0) {
    tsvLines.push('', 'Fastighetsbeteckning\tRelation\tAvstånd (m)\tArea i plan (m²)\tAndel (%)\tAnvändning');
    for (const p of report.affectedProperties) {
      tsvLines.push(
        `${p.fastighetsbeteckning}\t${p.relation === 'inom_planomrade' ? 'Inom planområde' : 'Granne'}\t${formateraHogst(p.minDistanceM, 2)}\t${formatera(p.affectedAreaM2, 1)}\t${formatera(p.shareOfPlanPct, 1)}\t${p.usageCodes.join(', ')}`,
      );
    }
  }
  tsvLines.push('', report.attribution);

  const htmlParts: string[] = [
    '<div>',
    '<table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse;font-family:sans-serif;font-size:10pt;">',
    '<thead><tr><th align="left">Nyckeltal</th><th align="right">Värde</th><th align="left">Notering</th></tr></thead>',
    '<tbody>',
    ...summaryRows.map(
      (r) =>
        `<tr><td>${escapeHtml(r[0])}</td><td align="right">${escapeHtml(r[1])}</td><td>${escapeHtml(r[2])}</td></tr>`,
    ),
    '</tbody></table>',
  ];

  if (report.usageBreakdown.length > 0) {
    htmlParts.push(
      '<br/><table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse;font-family:sans-serif;font-size:10pt;">',
      '<thead><tr><th align="left">Beteckning</th><th align="left">Användningsform</th><th align="right">Area (m²)</th><th align="right">Area (ha)</th><th align="right">Andel (%)</th></tr></thead>',
      '<tbody>',
      ...report.usageBreakdown.map(
        (u) =>
          `<tr><td>${escapeHtml(u.beteckning)}</td><td>${escapeHtml(u.anvandningsform)}</td><td align="right">${escapeHtml(formatera(u.areaM2, 1))}</td><td align="right">${escapeHtml(formatera(u.areaHa, 4))}</td><td align="right">${escapeHtml(formatera(u.sharePct, 1))}</td></tr>`,
      ),
      '</tbody></table>',
    );
  }

  if (report.affectedProperties.length > 0) {
    htmlParts.push(
      '<br/><table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse;font-family:sans-serif;font-size:10pt;">',
      '<thead><tr><th align="left">Fastighetsbeteckning</th><th align="left">Relation</th><th align="right">Avstånd (m)</th><th align="right">Area i plan (m²)</th><th align="right">Andel (%)</th><th align="left">Användning</th></tr></thead>',
      '<tbody>',
      ...report.affectedProperties.map(
        (p) =>
          `<tr><td>${escapeHtml(p.fastighetsbeteckning)}</td><td>${escapeHtml(p.relation === 'inom_planomrade' ? 'Inom planområde' : 'Granne')}</td><td align="right">${escapeHtml(formateraHogst(p.minDistanceM, 2))}</td><td align="right">${escapeHtml(formatera(p.affectedAreaM2, 1))}</td><td align="right">${escapeHtml(formatera(p.shareOfPlanPct, 1))}</td><td>${escapeHtml(p.usageCodes.join(', '))}</td></tr>`,
      ),
      '</tbody></table>',
    );
  }

  htmlParts.push(`<p style="font-size:9pt;color:#555;">${escapeHtml(report.attribution)}</p></div>`);

  return {
    html: htmlParts.join('\n'),
    tsv: tsvLines.join('\n'),
  };
}
