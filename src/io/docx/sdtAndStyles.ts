/**
 * <w:tag> escaping/parsing, BFS 2020:8 SDT detection/unwrapping,
 * paragraph/table text extraction, heading detection, and OOXML styles/element builders.
 */

import { strFromU8 } from 'fflate';
import type { ProvisionLink } from '../../engine/planbeskrivningTaxonomy';
import {
  HEADING_STYLE_RE,
  NGP_PB_XML_NS,
  NUMBERED_H1_RE,
  NUMBERED_H2_RE,
  NUMBERED_H3_RE,
  W_NS,
} from './types';
import {
  childElements,
  getAttrExactOrLocal,
  getElementText,
  iterElements,
  makeElem,
  parseXml,
  resolvePrefixForNs,
  serializeXml,
  wTagName,
  type XmlAttr,
  type XmlElement,
  type XmlNode,
} from './xmlAst';

function escapeTagValue(val: string): string {
  return val
    .replace(/%/g, '%25')
    .replace(/\|/g, '%7C')
    .replace(/=/g, '%3D')
    .replace(/,/g, '%2C');
}

function unescapeTagValue(val: string): string {
  return val.replace(/%(?:25|7C|3D|2C)/gi, (m) => {
    switch (m.toUpperCase()) {
      case '%25':
        return '%';
      case '%7C':
        return '|';
      case '%3D':
        return '=';
      case '%2C':
        return ',';
      default:
        return m;
    }
  });
}

function truncateEscapedSafely(escaped: string, maxLen = 64): string {
  if (escaped.length <= maxLen) return escaped;
  let cut = escaped.slice(0, maxLen);
  if (cut.endsWith('%')) {
    cut = cut.slice(0, -1);
  } else if (cut.length >= 2 && cut[cut.length - 2] === '%') {
    cut = cut.slice(0, -2);
  }
  return cut;
}

export function formatWTag(
  temaId: string | null,
  gruppId: string | null,
  undergruppId: string | null,
  orderIndex: number,
  provisionLinks: readonly ProvisionLink[],
): string {
  const codes: string[] = [];
  const seenCodes = new Set<string>();
  for (const link of provisionLinks) {
    const label = (link.beteckning || link.bestammelsekod || '').trim();
    if (label && !seenCodes.has(label)) {
      seenCodes.add(label);
      codes.push(label);
    }
  }
  const bestRaw = codes.join(',');
  let bestEscaped = escapeTagValue(bestRaw);
  if (bestEscaped.length > 64) {
    const escapedParts: string[] = [];
    let totalLen = 0;
    for (const code of codes) {
      const escCode = escapeTagValue(code);
      const addLen = escCode.length + (escapedParts.length > 0 ? 3 : 0);
      if (totalLen + addLen > 58) break;
      escapedParts.push(escCode);
      totalLen += addLen;
    }
    if (escapedParts.length > 0) {
      bestEscaped = truncateEscapedSafely(`${escapedParts.join('%2C')}%2C...`, 64);
    } else {
      bestEscaped = truncateEscapedSafely(bestEscaped, 64);
    }
  }

  return [
    'bfs2020_8',
    `tema=${escapeTagValue(temaId ?? '')}`,
    `grupp=${escapeTagValue(gruppId ?? '')}`,
    `undergrupp=${escapeTagValue(undergruppId ?? '')}`,
    `order=${orderIndex}`,
    `best=${bestEscaped}`,
  ].join('|');
}

export function parseWTag(tagVal: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  if (!tagVal) return parsed;
  const segments = tagVal.split('|');
  if (segments.length === 0 || segments[0] !== 'bfs2020_8') return parsed;
  for (const seg of segments.slice(1)) {
    const eqIdx = seg.indexOf('=');
    if (eqIdx === -1) continue;
    const k = seg.slice(0, eqIdx).trim();
    const v = seg.slice(eqIdx + 1);
    parsed[k] = unescapeTagValue(v);
  }
  return parsed;
}

export function getNgpStoreItemIds(files: Record<string, Uint8Array>): Set<string> {
  const storeIds = new Set<string>();
  for (const [name, data] of Object.entries(files)) {
    if (!/^customXml\/itemProps\d+\.xml$/.test(name)) continue;
    try {
      const root = parseXml(strFromU8(data));
      const itemId = getAttrExactOrLocal(root, 'ds', 'itemID');
      if (!itemId) continue;
      for (const sr of iterElements(root)) {
        if (sr.localName === 'schemaRef') {
          const uri = getAttrExactOrLocal(sr, 'ds', 'uri') ?? '';
          if (uri === NGP_PB_XML_NS) {
            storeIds.add(itemId.trim().toUpperCase());
          }
        }
      }
    } catch {
      // ignore malformed third-party customXml itemProps
    }
  }
  return storeIds;
}

export function isBfsSdt(elem: XmlElement, ngpStoreIds?: ReadonlySet<string>): boolean {
  if (elem.localName !== 'sdt') return false;
  const sdtPr = childElements(elem).find((c) => c.localName === 'sdtPr');
  if (!sdtPr) return false;
  for (const child of childElements(sdtPr)) {
    if (child.localName === 'tag') {
      const val = getAttrExactOrLocal(child, 'w', 'val') ?? '';
      if (val === 'bfs2020_8' || val.startsWith('bfs2020_8|')) return true;
    } else if (child.localName === 'dataBinding') {
      const pm = getAttrExactOrLocal(child, 'w', 'prefixMappings') ?? '';
      const xp = getAttrExactOrLocal(child, 'w', 'xpath') ?? '';
      const sid = (getAttrExactOrLocal(child, 'w', 'storeItemID') ?? '').trim().toUpperCase();
      if (pm.includes(NGP_PB_XML_NS)) return true;
      if (ngpStoreIds && ngpStoreIds.has(sid)) return true;
      if (xp.includes('planbeskrivning') && pm.includes(NGP_PB_XML_NS)) return true;
    }
  }
  return false;
}

export function countUnwrappedBfsSdt(
  node: XmlElement,
  ngpStoreIds?: ReadonlySet<string>,
): number {
  if (node.localName === 'sectPr') return 0;
  if (isBfsSdt(node, ngpStoreIds)) {
    let cnt = 0;
    for (const subC of childElements(node)) {
      if (subC.localName === 'sdtContent') {
        for (const inner of childElements(subC)) {
          cnt += countUnwrappedBfsSdt(inner, ngpStoreIds);
        }
      }
    }
    return cnt;
  }
  return 1;
}

export function unwrapBfsSdtElements(
  body: XmlElement,
  ngpStoreIds?: ReadonlySet<string>,
): { flat: XmlElement[]; sectPrs: XmlElement[] } {
  const flat: XmlElement[] = [];
  const sectPrs: XmlElement[] = [];

  const emit = (node: XmlElement): void => {
    if (node.localName === 'sectPr') {
      sectPrs.push(node);
      return;
    }
    if (isBfsSdt(node, ngpStoreIds)) {
      for (const ch of childElements(node)) {
        if (ch.localName === 'sdtContent') {
          for (const sub of childElements(ch)) {
            emit(sub);
          }
        }
      }
      return;
    }
    flat.push(node);
  };

  for (const ch of childElements(body)) {
    emit(ch);
  }
  return { flat, sectPrs };
}

export function extractParagraphText(pElem: XmlElement): string {
  const parts: string[] = [];

  const walk = (node: XmlElement): void => {
    const lname = node.localName;
    if (lname === 'instrText' || lname === 'delText') return;
    if (lname === 'fldSimple') {
      for (const ch of childElements(node)) walk(ch);
      return;
    }
    if (lname === 't') {
      parts.push(getElementText(node));
      return;
    }
    if (lname === 'tab') {
      parts.push('\t');
      return;
    }
    if (lname === 'br' || lname === 'cr') {
      parts.push('\n');
      return;
    }
    for (const ch of childElements(node)) walk(ch);
  };

  walk(pElem);
  return parts.join('').trim();
}

function extractTableText(tblElem: XmlElement): string {
  const rowsOut: string[] = [];
  for (const row of childElements(tblElem)) {
    if (row.localName !== 'tr') continue;
    const cellsOut: string[] = [];
    for (const cell of childElements(row)) {
      if (cell.localName !== 'tc') continue;
      const cellParas: string[] = [];
      for (const item of childElements(cell)) {
        if (item.localName === 'p') {
          const ptxt = extractParagraphText(item);
          if (ptxt) cellParas.push(ptxt);
        } else if (item.localName === 'tbl') {
          const subt = extractTableText(item);
          if (subt) cellParas.push(subt);
        }
      }
      cellsOut.push(cellParas.join(' ').trim());
    }
    if (cellsOut.some((c) => c.length > 0)) {
      rowsOut.push(cellsOut.join(' | '));
    }
  }
  return rowsOut.join('\n');
}

export function extractBlockTextAndTableFlag(
  elem: XmlElement,
): { text: string; hasTable: boolean } {
  const lname = elem.localName;
  if (lname === 'p') {
    return { text: extractParagraphText(elem), hasTable: false };
  }
  if (lname === 'tbl') {
    return { text: extractTableText(elem), hasTable: true };
  }
  if (lname === 'sdt') {
    const texts: string[] = [];
    let hasTable = false;
    for (const ch of childElements(elem)) {
      if (ch.localName === 'sdtContent') {
        for (const sub of childElements(ch)) {
          const res = extractBlockTextAndTableFlag(sub);
          if (res.text) texts.push(res.text);
          if (res.hasTable) hasTable = true;
        }
      }
    }
    return { text: texts.join('\n'), hasTable };
  }
  return { text: '', hasTable: false };
}

export function loadStyleHeadingMap(files: Record<string, Uint8Array>): Map<string, number> {
  const mapping = new Map<string, number>();
  const rawStyles = files['word/styles.xml'];
  if (!rawStyles) return mapping;

  let stylesRoot: XmlElement;
  try {
    stylesRoot = parseXml(strFromU8(rawStyles));
  } catch {
    return mapping;
  }

  const basedOn = new Map<string, string>();
  const styleNames = new Map<string, string>();
  const styleOutline = new Map<string, number>();

  for (const style of childElements(stylesRoot)) {
    if (style.localName !== 'style') continue;
    const sid = getAttrExactOrLocal(style, 'w', 'styleId');
    if (!sid) continue;
    for (const ch of childElements(style)) {
      if (ch.localName === 'name') {
        styleNames.set(sid, getAttrExactOrLocal(ch, 'w', 'val') ?? '');
      } else if (ch.localName === 'basedOn') {
        styleNames.has(sid);
        basedOn.set(sid, getAttrExactOrLocal(ch, 'w', 'val') ?? '');
      } else if (ch.localName === 'pPr') {
        for (const pprop of childElements(ch)) {
          if (pprop.localName === 'outlineLvl') {
            const oval = getAttrExactOrLocal(pprop, 'w', 'val');
            if (oval !== null) {
              const lvl = Number.parseInt(oval, 10);
              if (Number.isFinite(lvl) && lvl >= 0 && lvl <= 8) {
                styleOutline.set(sid, lvl + 1);
              }
            }
          }
        }
      }
    }
  }

  const levelFromName = (name: string): number | null => {
    const clean = name.trim().toLowerCase();
    const m = HEADING_STYLE_RE.exec(clean);
    if (m) {
      const lvl = Number.parseInt(m[1], 10);
      if (lvl >= 1 && lvl <= 9) return lvl;
    }
    if (clean === 'title' || clean === 'titel') return 1;
    if (clean === 'subtitle' || clean === 'undertitel') return 2;
    return null;
  };

  const allSids = new Set<string>([
    ...styleNames.keys(),
    ...styleOutline.keys(),
    ...basedOn.keys(),
  ]);
  for (const sid of allSids) {
    if (styleOutline.has(sid)) {
      mapping.set(sid, styleOutline.get(sid) as number);
      continue;
    }
    const lvl = levelFromName(sid) ?? levelFromName(styleNames.get(sid) ?? '');
    if (lvl !== null) {
      mapping.set(sid, lvl);
      continue;
    }
    let cur: string | undefined = sid;
    const visited = new Set<string>();
    while (cur && basedOn.has(cur) && !visited.has(cur)) {
      visited.add(cur);
      const parent = basedOn.get(cur) as string;
      if (styleOutline.has(parent)) {
        mapping.set(sid, styleOutline.get(parent) as number);
        break;
      }
      const plvl = levelFromName(parent) ?? levelFromName(styleNames.get(parent) ?? '');
      if (plvl !== null) {
        mapping.set(sid, plvl);
        break;
      }
      cur = parent;
    }
  }

  return mapping;
}

function isBoolPropEnabled(propElem: XmlElement): boolean {
  const val = getAttrExactOrLocal(propElem, 'w', 'val');
  if (val === null) return true;
  return !['0', 'false', 'off', 'no'].includes(val.trim().toLowerCase());
}

export function detectHeading(
  pElem: XmlElement,
  styleMap: ReadonlyMap<string, number>,
): { level: number; text: string } | null {
  if (pElem.localName !== 'p') return null;
  const text = extractParagraphText(pElem);
  if (!text) return null;

  const pPr = childElements(pElem).find((c) => c.localName === 'pPr');
  if (pPr) {
    for (const ch of childElements(pPr)) {
      if (ch.localName === 'pStyle') {
        const sval = (getAttrExactOrLocal(ch, 'w', 'val') ?? '').trim();
        if (sval) {
          const m = HEADING_STYLE_RE.exec(sval);
          if (m) {
            const lvl = Number.parseInt(m[1], 10);
            if (lvl >= 1 && lvl <= 9) return { level: lvl, text };
          }
          const low = sval.toLowerCase();
          if (low === 'title' || low === 'titel') return { level: 1, text };
          if (low === 'subtitle' || low === 'undertitel') return { level: 2, text };
          const mapped = styleMap.get(sval);
          if (mapped !== undefined) return { level: mapped, text };
        }
      }
    }
    for (const ch of childElements(pPr)) {
      if (ch.localName === 'outlineLvl') {
        const oval = getAttrExactOrLocal(ch, 'w', 'val');
        if (oval !== null) {
          const lvl = Number.parseInt(oval, 10);
          if (Number.isFinite(lvl) && lvl >= 0 && lvl <= 8) {
            return { level: lvl + 1, text };
          }
        }
      }
    }
  }

  if (text.length <= 120 && !text.endsWith('.') && !text.includes('\n')) {
    let runCount = 0;
    let boldRuns = 0;
    let maxSz = 0;

    for (const ch of childElements(pElem)) {
      if (ch.localName !== 'r') continue;
      let rText = '';
      for (const sub of iterElements(ch)) {
        if (sub.localName === 't') rText += getElementText(sub);
      }
      if (!rText.trim()) continue;
      runCount += 1;
      let isBold = false;
      for (const sub of childElements(ch)) {
        if (sub.localName !== 'rPr') continue;
        for (const rprop of childElements(sub)) {
          if (rprop.localName === 'b' && isBoolPropEnabled(rprop)) {
            isBold = true;
          } else if (rprop.localName === 'sz') {
            const szVal = getAttrExactOrLocal(rprop, 'w', 'val');
            if (szVal !== null) {
              const parsedSz = Number.parseInt(szVal, 10);
              if (Number.isFinite(parsedSz) && parsedSz > maxSz) {
                maxSz = parsedSz;
              }
            }
          }
        }
      }
      if (isBold) boldRuns += 1;
    }

    if (runCount > 0 && (boldRuns === runCount || maxSz >= 26)) {
      let lvl = 2;
      if (maxSz >= 32) lvl = 1;
      else if (NUMBERED_H3_RE.test(text)) lvl = 3;
      else if (NUMBERED_H2_RE.test(text)) lvl = 2;
      else if (NUMBERED_H1_RE.test(text)) lvl = 1;
      return { level: lvl, text };
    }
  }

  return null;
}

export function readCoreTitle(files: Record<string, Uint8Array>): string {
  const raw = files['docProps/core.xml'];
  if (!raw) return '';
  try {
    const root = parseXml(strFromU8(raw));
    for (const ch of childElements(root)) {
      if (ch.localName === 'title') {
        return getElementText(ch).trim();
      }
    }
  } catch {
    // ignore malformed coreProps
  }
  return '';
}

export function makeParagraphElement(
  wPrefix: string,
  text: string,
  style?: string,
  bold = false,
): XmlElement {
  const children: XmlNode[] = [];
  if (style) {
    children.push(
      makeElem(wTagName(wPrefix, 'pPr'), [], [
        makeElem(wTagName(wPrefix, 'pStyle'), [{ qname: wTagName(wPrefix, 'val'), value: style }]),
      ]),
    );
  }
  if (text || bold) {
    const rChildren: XmlNode[] = [];
    if (bold) {
      rChildren.push(makeElem(wTagName(wPrefix, 'rPr'), [], [makeElem(wTagName(wPrefix, 'b'))]));
    }
    rChildren.push(
      makeElem(
        wTagName(wPrefix, 't'),
        [{ qname: 'xml:space', value: 'preserve' }],
        text ? [{ kind: 'text', text }] : [],
      ),
    );
    children.push(makeElem(wTagName(wPrefix, 'r'), [], rChildren));
  }
  return makeElem(wTagName(wPrefix, 'p'), [], children);
}

export function makeTableElement(
  wPrefix: string,
  rows: readonly (readonly (string | number)[])[],
): XmlElement {
  const borderEdges = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'];
  const tblBorders = makeElem(
    wTagName(wPrefix, 'tblBorders'),
    [],
    borderEdges.map((edge) =>
      makeElem(wTagName(wPrefix, edge), [
        { qname: wTagName(wPrefix, 'val'), value: 'single' },
        { qname: wTagName(wPrefix, 'sz'), value: '4' },
        { qname: wTagName(wPrefix, 'space'), value: '0' },
        { qname: wTagName(wPrefix, 'color'), value: 'auto' },
      ]),
    ),
  );
  const tblPr = makeElem(wTagName(wPrefix, 'tblPr'), [], [tblBorders]);
  const trElems: XmlNode[] = rows.map((row) =>
    makeElem(
      wTagName(wPrefix, 'tr'),
      [],
      row.map((cell) =>
        makeElem(wTagName(wPrefix, 'tc'), [], [
          makeParagraphElement(wPrefix, cell !== null && cell !== undefined ? String(cell) : ''),
        ]),
      ),
    ),
  );
  return makeElem(wTagName(wPrefix, 'tbl'), [], [tblPr, ...trElems]);
}

export function buildDefaultStylesXml(): Uint8Array {
  const addStyle = (args: {
    styleId: string;
    name: string;
    basedOn?: string;
    outlineLvl?: number;
    bold?: boolean;
    sz?: number;
    isDefault?: boolean;
  }): XmlElement => {
    const attrs: XmlAttr[] = [
      { qname: 'w:type', value: 'paragraph' },
      { qname: 'w:styleId', value: args.styleId },
    ];
    if (args.isDefault) attrs.push({ qname: 'w:default', value: '1' });

    const children: XmlNode[] = [
      makeElem('w:name', [{ qname: 'w:val', value: args.name }]),
    ];
    if (args.basedOn) {
      children.push(makeElem('w:basedOn', [{ qname: 'w:val', value: args.basedOn }]));
    }
    if (args.outlineLvl !== undefined) {
      children.push(
        makeElem('w:pPr', [], [
          makeElem('w:outlineLvl', [{ qname: 'w:val', value: String(args.outlineLvl) }]),
        ]),
      );
    }
    if (args.bold || args.sz !== undefined) {
      const rprChildren: XmlNode[] = [];
      if (args.bold) rprChildren.push(makeElem('w:b'));
      if (args.sz !== undefined) {
        rprChildren.push(makeElem('w:sz', [{ qname: 'w:val', value: String(args.sz) }]));
      }
      children.push(makeElem('w:rPr', [], rprChildren));
    }
    return makeElem('w:style', attrs, children);
  };

  const root = makeElem(
    'w:styles',
    [{ qname: 'xmlns:w', value: W_NS }],
    [
      addStyle({ styleId: 'Normal', name: 'Normal', isDefault: true, sz: 22 }),
      addStyle({ styleId: 'Title', name: 'Title', basedOn: 'Normal', outlineLvl: 0, bold: true, sz: 36 }),
      addStyle({ styleId: 'Subtitle', name: 'Subtitle', basedOn: 'Normal', outlineLvl: 1, sz: 26 }),
      addStyle({ styleId: 'Heading1', name: 'heading 1', basedOn: 'Normal', outlineLvl: 0, bold: true, sz: 32 }),
      addStyle({ styleId: 'Heading2', name: 'heading 2', basedOn: 'Normal', outlineLvl: 1, bold: true, sz: 26 }),
      addStyle({ styleId: 'Heading3', name: 'heading 3', basedOn: 'Normal', outlineLvl: 2, bold: true, sz: 24 }),
      addStyle({ styleId: 'Heading4', name: 'heading 4', basedOn: 'Normal', outlineLvl: 3, bold: true, sz: 22 }),
    ],
  );
  return serializeXml(root);
}

export function ensureHeadingStyles(existingBytes: Uint8Array | undefined): Uint8Array {
  if (!existingBytes) return buildDefaultStylesXml();
  const root = parseXml(strFromU8(existingBytes));
  const wPrefix = resolvePrefixForNs(root, W_NS, 'w');
  const existingIds = new Set<string>();
  for (const ch of childElements(root)) {
    if (ch.localName === 'style') {
      const sid = getAttrExactOrLocal(ch, wPrefix, 'styleId');
      if (sid) existingIds.add(sid);
    }
  }

  for (const [styleId, name, lvl, sz] of [
    ['Heading1', 'heading 1', 0, 32],
    ['Heading2', 'heading 2', 1, 26],
  ] as const) {
    if (existingIds.has(styleId)) continue;
    root.children.push(
      makeElem(
        wTagName(wPrefix, 'style'),
        [
          { qname: wTagName(wPrefix, 'type'), value: 'paragraph' },
          { qname: wTagName(wPrefix, 'styleId'), value: styleId },
        ],
        [
          makeElem(wTagName(wPrefix, 'name'), [{ qname: wTagName(wPrefix, 'val'), value: name }]),
          makeElem(wTagName(wPrefix, 'pPr'), [], [
            makeElem(wTagName(wPrefix, 'outlineLvl'), [{ qname: wTagName(wPrefix, 'val'), value: String(lvl) }]),
          ]),
          makeElem(wTagName(wPrefix, 'rPr'), [], [
            makeElem(wTagName(wPrefix, 'b')),
            makeElem(wTagName(wPrefix, 'sz'), [{ qname: wTagName(wPrefix, 'val'), value: String(sz) }]),
          ]),
        ],
      ),
    );
  }
  return serializeXml(root);
}
