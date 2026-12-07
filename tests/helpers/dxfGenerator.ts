export function buildSyntheticDxf(targetBytes: number): string {
  const header = [
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$INSUNITS',
    '70',
    '6',
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES',
  ].join('\n');
  const footer = '0\nENDSEC\n0\nEOF';

  const chunks: string[] = [header];
  let total = header.length + footer.length;
  let i = 0;

  while (total < targetBytes) {
    const x = 142000 + (i % 200) * 12;
    const y = 6582000 + Math.floor(i / 200) * 12;
    const layer = i % 2 === 0 ? 'BYGGNAD' : 'FASTIGHETSGRANS';
    const entity = [
      '0',
      'LWPOLYLINE',
      '8',
      layer,
      '90',
      '4',
      '70',
      '1',
      '10',
      x.toFixed(3),
      '20',
      y.toFixed(3),
      '10',
      (x + 8).toFixed(3),
      '20',
      y.toFixed(3),
      '10',
      (x + 8).toFixed(3),
      '20',
      (y + 8).toFixed(3),
      '10',
      x.toFixed(3),
      '20',
      (y + 8).toFixed(3),
    ].join('\n');
    chunks.push(entity);
    total += entity.length + 1;
    i += 1;
  }

  chunks.push(footer);
  return chunks.join('\n');
}
