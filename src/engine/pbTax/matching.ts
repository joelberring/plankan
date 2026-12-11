import {
  type ActivePlanProvision,
  escapeRegExp,
  normalizeSubscripts,
  type ProvisionLink,
} from './types';

function matchSingleLetterBeteckning(letter: string, text: string): boolean {
  const esc = escapeRegExp(letter);

  // 1. Contextual Swedish planning terms before single-letter beteckning
  const contextRx = new RegExp(
    `(?:område(?:n|na)?|kvartersmark|allmän\\s+plats|vattenområde|användning|användningsbestämmelse|beteckning(?:en|ar)?|kvarter(?:et)?|delområde(?:t)?|byggnadstyp|markanvändning)\\s+(?:för\\s+)?((?:[A-ZÅÄÖa-zåäö]\\s*(?:,|och|samt|respektive|eller)\\s+)*)(${esc})(?![A-Za-zÅÄÖåäö0-9_])`,
    'gi',
  );
  for (const m of text.matchAll(contextRx)) {
    const target = m[2];
    if (target !== letter) continue;
    const prefixChain = m[1] ?? '';
    if (prefixChain) {
      // Ensure any chained letters in e.g. "B och C" were uppercase single letters
      const tokens = prefixChain
        .split(/(?:,|och|samt|respektive|eller)/i)
        .map((t) => t.trim())
        .filter(Boolean);
      if (!tokens.every((t) => /^[A-ZÅÄÖ]$/.test(t))) continue;
    }
    return true;
  }

  // 2. Quoted or parenthesized single-letter beteckning
  if (new RegExp(`['"«(]${esc}['"»)]`).test(text)) return true;

  // 3. Legend-like prefix: "B – Bostäder", "B - Bostäder", "B:"
  if (
    new RegExp(
      `(?<![A-Za-zÅÄÖåäö0-9_])${esc}(?:\\s*[–—]|\\s+-\\s+|\\s*:(?=\\s|$))`,
    ).test(text)
  ) {
    return true;
  }

  // 4. "B och C" / "A och B"
  if (
    new RegExp(
      `(?<![A-Za-zÅÄÖåäö0-9_])${esc}\\s+(?:och|samt|respektive)\\s+[A-Z](?![A-Za-zÅÄÖåäö0-9_])`,
    ).test(text)
  ) {
    return true;
  }
  if (
    new RegExp(
      `(?<![A-Za-zÅÄÖåäö0-9_])[A-Z]\\s+(?:och|samt|respektive)\\s+${esc}(?![A-Za-zÅÄÖåäö0-9_])`,
    ).test(text)
  ) {
    return true;
  }

  return false;
}

function extractNumericHeight(prov: ActivePlanProvision): number | null {
  if (prov.vardeNumeriskt !== null && Number.isFinite(prov.vardeNumeriskt)) {
    return prov.vardeNumeriskt;
  }
  const m = /[+-]?\d+(?:[,.]\d+)?/.exec(prov.formulering);
  if (m) {
    const n = Number(m[0].replace(',', '.'));
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function matchHeightValueInText(height: number, text: string): boolean {
  const sign = height < 0 ? '-' : '';
  const absH = Math.abs(height);
  if (Number.isInteger(absH)) {
    const whole = String(Math.trunc(absH));
    const rx =
      sign === '-'
        ? new RegExp(`(?<![0-9])[−-]${whole}(?:[,.]0+)?(?![0-9])`)
        : new RegExp(
            `(?<![0-9\\-−])(?:\\+${whole}(?:[,.]0+)?|${whole}[,.]0+|${whole}\\s*(?:m\\b|meter\\b|m\\.ö\\.h|rh\\s*2000))(?![0-9])`,
            'i',
          );
    return rx.test(text);
  }
  const formatted = absH.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  const parts = formatted.split('.');
  const whole = parts[0] ?? '0';
  const frac = parts[1] ?? '0';
  const rx =
    sign === '-'
      ? new RegExp(`(?<![0-9])[−-]${whole}[,.]${frac}0*(?![0-9])`)
      : new RegExp(`(?<![0-9\\-−])[+]?${whole}[,.]${frac}0*(?![0-9])`);
  return rx.test(text);
}

function isUpperAsciiOrSwedishAlpha(s: string): boolean {
  return /^[A-ZÅÄÖ]+$/.test(s);
}

function matchProvisionItem(
  prov: ActivePlanProvision,
  fullText: string,
  fullTextNorm: string,
  fullTextLower: string,
): string | null {
  const kUuid = prov.katalogUuid.trim();
  const kod = prov.bestammelsekod.trim();
  const bet = prov.beteckning.trim();
  const form = prov.formulering.trim();
  const sym = (prov.symbolTyp ?? '').trim().toLowerCase();
  const kat = prov.kategori.trim().toLowerCase();

  if (kUuid && fullTextLower.includes(kUuid.toLowerCase())) {
    return 'katalog_uuid';
  }

  if (
    kod &&
    new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(kod)}(?![A-Za-z0-9_])`).test(fullText)
  ) {
    return 'bestammelsekod';
  }

  if (bet) {
    if (bet.length === 1 && isUpperAsciiOrSwedishAlpha(bet)) {
      if (matchSingleLetterBeteckning(bet, fullText)) {
        return 'beteckning_kontext';
      }
    } else if (bet.length > 1 && isUpperAsciiOrSwedishAlpha(bet)) {
      if (
        new RegExp(
          `(?<![A-Za-zÅÄÖåäö0-9_])${escapeRegExp(bet)}(?![A-Za-zÅÄÖåäö0-9_])`,
        ).test(fullText)
      ) {
        return 'beteckning_anvandning';
      }
    } else {
      const betNorm = normalizeSubscripts(bet);
      if (
        new RegExp(
          `(?<![A-Za-zÅÄÖåäö0-9_])${escapeRegExp(betNorm)}(?![A-Za-zÅÄÖåäö0-9_])`,
        ).test(fullTextNorm)
      ) {
        return 'beteckning';
      }
    }
    return null;
  }

  // Symbol-only provisions (empty beteckning)
  const formLow = form.toLowerCase();

  if (
    sym === 'hojd_rh2000' ||
    formLow.includes('rh 2000') ||
    formLow.includes('nollplanet') ||
    kat.includes('höjd')
  ) {
    const height = extractNumericHeight(prov);
    if (height !== null) {
      return matchHeightValueInText(height, fullText) ? 'hojd_rh2000_numerisk' : null;
    }
  }

  if (sym === 'prickmark' || formLow.includes('inte förses med byggnad')) {
    for (const kw of [
      'prickmark',
      'prickad mark',
      'inte förses med byggnad',
      'ej förses med byggnad',
      'får inte bebyggas',
    ]) {
      if (fullTextLower.includes(kw)) return `symbol:${kw}`;
    }
    return null;
  }

  if (sym === 'korsmark' || formLow.includes('komplementbyggnad')) {
    for (const kw of [
      'korsmark',
      'korsprickad',
      'endast komplementbyggnad',
      'endast förses med komplementbyggnad',
      'komplementbyggnad',
    ]) {
      if (fullTextLower.includes(kw)) return `symbol:${kw}`;
    }
    return null;
  }

  if (sym === 'utfartsforbud' || sym === 'utfartsförbud' || formLow.includes('utfart')) {
    for (const kw of [
      'utfartsförbud',
      'utfart',
      'in- och utfart',
      'körbar förbindelse',
    ]) {
      if (fullTextLower.includes(kw)) return `symbol:${kw}`;
    }
    return null;
  }

  if (formLow && formLow.length >= 8 && fullTextLower.includes(formLow)) {
    return 'formulering';
  }

  return null;
}

export function matchProvisionsInText(
  text: string,
  heading: string,
  activeProvisions: readonly ActivePlanProvision[],
): readonly ProvisionLink[] {
  const fullText = `${heading}\n${text}`.trim();
  if (!fullText || activeProvisions.length === 0) return [];

  const fullTextNorm = normalizeSubscripts(fullText);
  const fullTextLower = fullText.toLowerCase();

  const links: ProvisionLink[] = [];
  const seenKeys = new Set<string>();

  for (const prov of activeProvisions) {
    const reason = matchProvisionItem(prov, fullText, fullTextNorm, fullTextLower);
    if (!reason) continue;

    const bet = prov.beteckning.trim();
    const kUuid = prov.katalogUuid.trim();
    const bUuid = prov.bestammelseUuid ? prov.bestammelseUuid.trim() : null;
    const dedupKey = `${bet}\0${kUuid}\0${bUuid ?? ''}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const firstObj = prov.objektUuid ?? prov.objektUuids[0] ?? null;
    links.push({
      beteckning: bet,
      katalogUuid: kUuid,
      bestammelsekod: prov.bestammelsekod,
      objektUuid: firstObj,
      bestammelseUuid: bUuid,
      formulering: prov.formulering,
      matchReason: reason,
    });
  }

  return links;
}
