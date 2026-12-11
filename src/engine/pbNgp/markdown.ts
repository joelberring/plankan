import { formateraHogst } from '../tal';
import type { NgpReadinessReport } from './types';

export function formatCrossValidationMarkdown(report: NgpReadinessReport): string {
  const errorCount = report.issues.filter((i) => i.severity === 'ERROR').length;
  const warningCount = report.issues.filter((i) => i.severity === 'WARNING').length;
  const coveragePct = formateraHogst(report.coverageRatio * 100, 1);

  const lines: string[] = [
    '# NGP Korsvalideringsrapport (Plankarta ↔ Planbeskrivning)',
    '',
    `- **Status:** \`${report.status}\``,
    `- **Plankarta godkänd:** ${report.plankartaValid ? 'Ja' : 'Nej'} (${report.plankartaErrorCount} fel)`,
    `- **Täckningsgrad motiv (1-till-1):** ${coveragePct} %`,
    `- **Fel (ERROR):** ${errorCount}`,
    `- **Varningar (WARNING):** ${warningCount}`,
    `- **Källa:** ${report.attribution}`,
    '',
    '## Obligatoriska teman (BFS 2020:8)',
    '',
  ];

  if (report.missingMandatoryThemes.length > 0) {
    for (const tid of report.missingMandatoryThemes) {
      lines.push(`- Saknas: \`${tid}\``);
    }
  } else {
    lines.push('Samtliga obligatoriska teman är taggade.');
  }
  lines.push('');

  lines.push('## Korskontroll mot plankartans bestämmelser');
  lines.push('');

  if (report.unmotivatedProvisions.length > 0) {
    lines.push('### Bestämmelser utan motiv i planbeskrivningen');
    for (const item of report.unmotivatedProvisions) {
      const bet = item.beteckning || '—';
      lines.push(`- **${bet}** (\`${item.katalogUuid}\`): ${item.formulering}`);
    }
    lines.push('');
  }

  if (report.unmatchedPlanbeskrivningRefs.length > 0) {
    lines.push('### Okända bestämmelsereferenser i planbeskrivningen');
    for (const item of report.unmatchedPlanbeskrivningRefs) {
      const bet = item.beteckning || '—';
      lines.push(`- **${bet}** (\`${item.katalogUuid}\`)`);
    }
    lines.push('');
  }

  if (report.metadataMismatches.length > 0) {
    lines.push('### Metadataavvikelser (Plankarta ↔ Planbeskrivning)');
    for (const mm of report.metadataMismatches) {
      lines.push(`- ${mm}`);
    }
    lines.push('');
  }

  lines.push('## Samtliga avvikelser');
  lines.push('');

  if (report.issues.length === 0) {
    lines.push('Inga avvikelser hittades.');
    lines.push('');
    return lines.join('\n');
  }

  lines.push('| Allvarlighet | Kod | Källa | Beteckning | Meddelande |');
  lines.push('| :--- | :--- | :--- | :--- | :--- |');
  for (const iss of report.issues) {
    let msg = iss.message.replace(/\|/g, '\\|').replace(/\n/g, ' ');
    if (iss.hint) {
      const hintClean = iss.hint.replace(/\|/g, '\\|').replace(/\n/g, ' ');
      msg = `${msg} *(Tips: ${hintClean})*`;
    }
    const bet = iss.beteckning || '—';
    lines.push(`| ${iss.severity} | \`${iss.code}\` | \`${iss.source}\` | \`${bet}\` | ${msg} |`);
  }
  lines.push('');
  return lines.join('\n');
}
