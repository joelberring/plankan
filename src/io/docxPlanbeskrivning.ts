/**
 * Pure TypeScript OOXML (.docx) reader, BFS 2020:8 classifier-compatible tagger,
 * and round-trip <w:sdt> / customXml writer using `fflate` only (zero DOMParser/XMLSerializer).
 *
 * Works identically in Node (Vitest) and browser environments.
 * Preserves decided document form per 3 kap. 1 § BFS 2020:8 (`reorganizeToStandard = false` default).
 *
 * Källa: Boverket, Planbestämmelsekatalogen
 */

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { CATALOG_ATTRIBUTION } from '../engine/catalog';
import {
  type Bfs20208Taxonomy,
  type ClassificationSource,
  type PlanSection,
  type ProvisionLink,
  getBfs20208Taxonomy,
} from '../engine/planbeskrivningTaxonomy';
import type { PlanMetadata } from '../engine/types';

export const NGP_PB_XML_NS = 'http://plankarta.se/ns/bfs2020_8/planbeskrivning/v2';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const CT_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';
const PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const DS_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/customXml';
const CP_NS = 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties';
const DC_NS = 'http://purl.org/dc/elements/1.1/';

const CUSTOM_XML_REL_TYPE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml';
const CUSTOM_XML_PROPS_REL_TYPE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXmlProps';
const OFFICE_DOC_REL_TYPE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument';
const STYLES_REL_TYPE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles';
const CORE_PROPS_REL_TYPE =
  'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties';

const CUSTOM_XML_PROPS_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.customXmlProperties+xml';
const DOCUMENT_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
const STYLES_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml';
const CORE_PROPS_CONTENT_TYPE =
  'application/vnd.openxmlformats-package.core-properties+xml';

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAX_SDT_ID = 2147483647;

const HEADING_STYLE_RE = /^(?:heading|rubrik)\s*(\d+)$/i;
const NUMBERED_H3_RE = /^\d+\.\d+\.\d+\b/;
const NUMBERED_H2_RE = /^\d+\.\d+\b/;
const NUMBERED_H1_RE = /^\d+\.?\s+\S/;

export interface ParsedDocx {
  readonly sections: PlanSection[];
  readonly metadata: Record<string, unknown>;
  readonly isTagged: boolean;
}

export type DocxBlock =
  | { readonly type: 'heading'; readonly level?: number; readonly text: string }
  | { readonly type: 'paragraph'; readonly text: string; readonly bold?: boolean }
  | { readonly type: 'table'; readonly rows: readonly (readonly (string | number)[])[] };

export interface WriteTaggedDocxOptions {
  readonly reorganizeToStandard?: boolean;
  readonly taxonomy?: Bfs20208Taxonomy;
}

// ---------------------------------------------------------------------------
// Pure TypeScript Namespace-Preserving XML AST Parser & Serializer
// ---------------------------------------------------------------------------

interface XmlAttr {
  qname: string;
  value: string;
}

interface XmlElement {
  readonly kind: 'element';
  readonly qname: string;
  readonly prefix: string;
  readonly localName: string;
  attrs: XmlAttr[];
  children: XmlNode[];
  nsUri: string | null;
}

type XmlNode =
  | XmlElement
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'cdata'; readonly text: string }
  | { readonly kind: 'comment'; readonly text: string }
  | { readonly kind: 'pi'; readonly target: string; readonly data: string };

function splitQName(qname: string): { prefix: string; localName: string } {
  const idx = qname.indexOf(':');
  if (idx === -1) return { prefix: '', localName: qname };
  return { prefix: qname.slice(0, idx), localName: qname.slice(idx + 1) };
}

function decodeXmlEntities(raw: string): string {
  if (!raw.includes('&')) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (full, ent: string) => {
    switch (ent) {
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'amp':
        return '&';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default:
        if (ent.startsWith('#x')) {
          const cp = Number.parseInt(ent.slice(2), 16);
          return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
        }
        if (ent.startsWith('#')) {
          const cp = Number.parseInt(ent.slice(1), 10);
          return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
        }
        return full;
    }
  });
}

function escapeXmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeXmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\r/g, '&#13;')
    .replace(/\n/g, '&#10;')
    .replace(/\t/g, '&#9;');
}

function isNameChar(ch: string): boolean {
  return /[A-Za-z0-9_.:-]/.test(ch) || ch.charCodeAt(0) >= 0x80;
}

function isWs(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function parseXml(xmlInput: string): XmlElement {
  let src = xmlInput;
  if (src.charCodeAt(0) === 0xfeff) {
    src = src.slice(1);
  }
  const len = src.length;
  let pos = 0;

  interface StackFrame {
    elem: XmlElement;
    nsMap: Map<string, string>;
  }

  const stack: StackFrame[] = [];
  let root: XmlElement | null = null;

  const baseNs = new Map<string, string>();
  baseNs.set('xml', XML_NS);

  const currentNsMap = (): Map<string, string> =>
    stack.length > 0 ? stack[stack.length - 1].nsMap : baseNs;

  const skipWs = (): void => {
    while (pos < len && isWs(src[pos])) pos += 1;
  };

  const readName = (): string => {
    const start = pos;
    while (pos < len && isNameChar(src[pos])) pos += 1;
    if (pos === start) {
      throw new Error(`Ogiltig XML: förväntade tagg-/attributnamn vid position ${pos}`);
    }
    return src.slice(start, pos);
  };

  const appendChild = (node: XmlNode): void => {
    if (stack.length > 0) {
      stack[stack.length - 1].elem.children.push(node);
    }
  };

  while (pos < len) {
    const ltIdx = src.indexOf('<', pos);
    if (ltIdx === -1) {
      const tail = src.slice(pos);
      if (tail.trim() !== '') {
        if (stack.length === 0) {
          throw new Error('Ogiltig XML: text utanför rotelementet');
        }
        appendChild({ kind: 'text', text: decodeXmlEntities(tail) });
      }
      pos = len;
      break;
    }

    if (ltIdx > pos) {
      const rawText = src.slice(pos, ltIdx);
      if (stack.length > 0) {
        appendChild({ kind: 'text', text: decodeXmlEntities(rawText) });
      } else if (rawText.trim() !== '') {
        throw new Error('Ogiltig XML: text före/efter rotelementet');
      }
      pos = ltIdx;
    }

    // Now src[pos] === '<'
    if (src.startsWith('<!--', pos)) {
      const endIdx = src.indexOf('-->', pos + 4);
      if (endIdx === -1) throw new Error('Ogiltig XML: oavslutad kommentar');
      const ctext = src.slice(pos + 4, endIdx);
      appendChild({ kind: 'comment', text: ctext });
      pos = endIdx + 3;
      continue;
    }

    if (src.startsWith('<![CDATA[', pos)) {
      const endIdx = src.indexOf(']]>', pos + 9);
      if (endIdx === -1) throw new Error('Ogiltig XML: oavslutad CDATA-sektion');
      if (stack.length === 0) throw new Error('Ogiltig XML: CDATA utanför rotelement');
      appendChild({ kind: 'cdata', text: src.slice(pos + 9, endIdx) });
      pos = endIdx + 3;
      continue;
    }

    if (src.startsWith('<?', pos)) {
      const endIdx = src.indexOf('?>', pos + 2);
      if (endIdx === -1) throw new Error('Ogiltig XML: oavslutad bearbetningsinstruktion');
      const inner = src.slice(pos + 2, endIdx);
      if (stack.length > 0) {
        const sp = inner.search(/\s/);
        const target = sp === -1 ? inner : inner.slice(0, sp);
        const data = sp === -1 ? '' : inner.slice(sp + 1);
        appendChild({ kind: 'pi', target, data });
      }
      pos = endIdx + 2;
      continue;
    }

    if (src.startsWith('<!DOCTYPE', pos)) {
      let depth = 1;
      pos += 9;
      let inQuote: string | null = null;
      while (pos < len && depth > 0) {
        const ch = src[pos];
        if (inQuote) {
          if (ch === inQuote) inQuote = null;
        } else if (ch === '"' || ch === "'") {
          inQuote = ch;
        } else if (ch === '[') {
          depth += 1;
        } else if (ch === ']') {
          depth -= 1;
        } else if (ch === '>' && depth === 1) {
          depth = 0;
          pos += 1;
          break;
        }
        pos += 1;
      }
      if (depth !== 0) throw new Error('Ogiltig XML: oavslutad DOCTYPE');
      continue;
    }

    if (src.startsWith('</', pos)) {
      pos += 2;
      const closeName = readName();
      skipWs();
      if (pos >= len || src[pos] !== '>') {
        throw new Error(`Ogiltig XML: saknar '>' i sluttagg </${closeName}>`);
      }
      pos += 1;
      const frame = stack.pop();
      if (!frame || frame.elem.qname !== closeName) {
        throw new Error(
          `Ogiltig XML: sluttagg </${closeName}> matchar inte <${frame?.elem.qname ?? 'EOF'}>`,
        );
      }
      continue;
    }

    // Start tag '<'
    pos += 1;
    const qname = readName();
    const { prefix, localName } = splitQName(qname);
    const attrs: XmlAttr[] = [];
    let selfClosing = false;

    while (pos < len) {
      skipWs();
      if (pos >= len) {
        throw new Error(`Ogiltig XML: oavslutad starttagg <${qname}>`);
      }
      if (src.startsWith('/>', pos)) {
        selfClosing = true;
        pos += 2;
        break;
      }
      if (src[pos] === '>') {
        pos += 1;
        break;
      }
      const attrName = readName();
      skipWs();
      if (pos >= len || src[pos] !== '=') {
        throw new Error(`Ogiltig XML: saknar '=' efter attribut '${attrName}'`);
      }
      pos += 1;
      skipWs();
      if (pos >= len || (src[pos] !== '"' && src[pos] !== "'")) {
        throw new Error(`Ogiltig XML: saknar citattecken för attribut '${attrName}'`);
      }
      const quote = src[pos];
      pos += 1;
      const valEnd = src.indexOf(quote, pos);
      if (valEnd === -1) {
        throw new Error(`Ogiltig XML: oavslutat attributvärde för '${attrName}'`);
      }
      const rawVal = src.slice(pos, valEnd);
      pos = valEnd + 1;
      attrs.push({ qname: attrName, value: decodeXmlEntities(rawVal) });
    }

    const parentNs = currentNsMap();
    let nsMap = parentNs;
    let copiedNs = false;
    for (const attr of attrs) {
      if (attr.qname === 'xmlns') {
        if (!copiedNs) {
          nsMap = new Map(parentNs);
          copiedNs = true;
        }
        if (attr.value) {
          nsMap.set('', attr.value);
        } else {
          nsMap.delete('');
        }
      } else if (attr.qname.startsWith('xmlns:')) {
        if (!copiedNs) {
          nsMap = new Map(parentNs);
          copiedNs = true;
        }
        const pfx = attr.qname.slice(6);
        if (attr.value) {
          nsMap.set(pfx, attr.value);
        } else {
          nsMap.delete(pfx);
        }
      }
    }

    const nsUri = nsMap.get(prefix) ?? null;
    const elem: XmlElement = {
      kind: 'element',
      qname,
      prefix,
      localName,
      attrs,
      children: [],
      nsUri,
    };

    if (stack.length === 0) {
      if (root !== null) {
        throw new Error('Ogiltig XML: flera rotelement');
      }
      root = elem;
    } else {
      stack[stack.length - 1].elem.children.push(elem);
    }

    if (!selfClosing) {
      stack.push({ elem, nsMap });
    }
  }

  if (stack.length > 0) {
    throw new Error(`Ogiltig XML: oavslutat element <${stack[stack.length - 1].elem.qname}>`);
  }
  if (!root) {
    throw new Error('Ogiltig XML: tomt XML-dokument');
  }
  return root;
}

function serializeElementToChunks(el: XmlElement, chunks: string[]): void {
  chunks.push('<', el.qname);
  for (const attr of el.attrs) {
    chunks.push(' ', attr.qname, '="', escapeXmlAttr(attr.value), '"');
  }
  if (el.children.length === 0) {
    chunks.push('/>');
    return;
  }
  chunks.push('>');
  for (const ch of el.children) {
    if (ch.kind === 'element') {
      serializeElementToChunks(ch, chunks);
    } else if (ch.kind === 'text') {
      chunks.push(escapeXmlText(ch.text));
    } else if (ch.kind === 'cdata') {
      chunks.push('<![CDATA[', ch.text, ']]>');
    } else if (ch.kind === 'comment') {
      chunks.push('<!--', ch.text, '-->');
    } else if (ch.kind === 'pi') {
      chunks.push('<?', ch.target, ch.data ? ` ${ch.data}` : '', '?>');
    }
  }
  chunks.push('</', el.qname, '>');
}

function serializeXml(root: XmlElement): Uint8Array {
  const chunks: string[] = [XML_DECLARATION];
  serializeElementToChunks(root, chunks);
  return strToU8(chunks.join(''));
}

// ---------------------------------------------------------------------------
// XML AST Helpers
// ---------------------------------------------------------------------------

function makeElem(
  qname: string,
  attrs: XmlAttr[] = [],
  children: XmlNode[] = [],
  nsUri: string | null = null,
): XmlElement {
  const { prefix, localName } = splitQName(qname);
  return { kind: 'element', qname, prefix, localName, attrs, children, nsUri };
}

function cloneXmlNode(node: XmlNode): XmlNode {
  if (node.kind === 'element') {
    return {
      kind: 'element',
      qname: node.qname,
      prefix: node.prefix,
      localName: node.localName,
      attrs: node.attrs.map((a) => ({ qname: a.qname, value: a.value })),
      children: node.children.map(cloneXmlNode),
      nsUri: node.nsUri,
    };
  }
  return { ...node };
}

function cloneXmlElement(el: XmlElement): XmlElement {
  return cloneXmlNode(el) as XmlElement;
}

function childElements(el: XmlElement): XmlElement[] {
  const out: XmlElement[] = [];
  for (const ch of el.children) {
    if (ch.kind === 'element') out.push(ch);
  }
  return out;
}

function* iterElements(el: XmlElement): IterableIterator<XmlElement> {
  yield el;
  for (const ch of el.children) {
    if (ch.kind === 'element') {
      yield* iterElements(ch);
    }
  }
}

function getElementText(el: XmlElement): string {
  const parts: string[] = [];
  for (const ch of el.children) {
    if (ch.kind === 'text' || ch.kind === 'cdata') {
      parts.push(ch.text);
    }
  }
  return parts.join('');
}

function getAttrByLocal(el: XmlElement, local: string): string | null {
  for (const attr of el.attrs) {
    const { localName } = splitQName(attr.qname);
    if (localName === local) return attr.value;
  }
  return null;
}

function getAttrExactOrLocal(el: XmlElement, preferredPrefix: string, local: string): string | null {
  const exact = preferredPrefix ? `${preferredPrefix}:${local}` : local;
  for (const attr of el.attrs) {
    if (attr.qname === exact) return attr.value;
  }
  return getAttrByLocal(el, local);
}

function setAttr(el: XmlElement, qname: string, value: string): void {
  const existing = el.attrs.find((a) => a.qname === qname);
  if (existing) {
    existing.value = value;
  } else {
    el.attrs.push({ qname, value });
  }
}

function resolvePrefixForNs(root: XmlElement, targetNs: string, fallback: string): string {
  for (const attr of root.attrs) {
    if (attr.qname.startsWith('xmlns:') && attr.value === targetNs) {
      return attr.qname.slice(6);
    }
  }
  return fallback;
}

function wTagName(wPrefix: string, local: string): string {
  return wPrefix ? `${wPrefix}:${local}` : local;
}

// ---------------------------------------------------------------------------
// ZIP / .docx Validation Helpers
// ---------------------------------------------------------------------------

function openDocxArchive(bytes: Uint8Array): Record<string, Uint8Array> {
  if (!bytes || bytes.byteLength === 0) {
    throw new Error('Word-filen är tom.');
  }
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  ) {
    throw new Error(
      'Filen är ett äldre binärt Word-dokument (.doc / OLE2) och stöds inte. ' +
        'Spara om filen i .docx-format (OOXML).',
    );
  }
  try {
    return unzipSync(bytes);
  } catch (exc) {
    const msg = exc instanceof Error ? exc.message : String(exc);
    throw new Error(`Ogiltig eller skadad .docx-fil (ogiltigt ZIP-arkiv): ${msg}`);
  }
}

function readArchiveXml(files: Record<string, Uint8Array>, partName: string): XmlElement {
  const raw = files[partName];
  if (!raw) {
    throw new Error(`Ogiltig .docx-fil: '${partName}' saknas.`);
  }
  try {
    return parseXml(strFromU8(raw));
  } catch (exc) {
    const msg = exc instanceof Error ? exc.message : String(exc);
    throw new Error(`Ogiltig XML i '${partName}': ${msg}`);
  }
}

// ---------------------------------------------------------------------------
// <w:tag> Escaping / Unescaping & BFS SDT Detection
// ---------------------------------------------------------------------------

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

function formatWTag(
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

function parseWTag(tagVal: string): Record<string, string> {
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

function getNgpStoreItemIds(files: Record<string, Uint8Array>): Set<string> {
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

function isBfsSdt(elem: XmlElement, ngpStoreIds?: ReadonlySet<string>): boolean {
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

function unwrapBfsSdtElements(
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

// ---------------------------------------------------------------------------
// Paragraph / Table Text & Heading Extraction
// ---------------------------------------------------------------------------

function extractParagraphText(pElem: XmlElement): string {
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

function extractBlockTextAndTableFlag(elem: XmlElement): { text: string; hasTable: boolean } {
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

function loadStyleHeadingMap(files: Record<string, Uint8Array>): Map<string, number> {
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

function detectHeading(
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

function readCoreTitle(files: Record<string, Uint8Array>): string {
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

// ---------------------------------------------------------------------------
// 1. parseUntaggedDocx
// ---------------------------------------------------------------------------

export function parseUntaggedDocx(bytes: Uint8Array): ParsedDocx {
  const files = openDocxArchive(bytes);
  const docRoot = readArchiveXml(files, 'word/document.xml');
  const styleMap = loadStyleHeadingMap(files);
  const ngpStoreIds = getNgpStoreItemIds(files);
  const docTitle = readCoreTitle(files);

  const body = childElements(docRoot).find((c) => c.localName === 'body');
  if (!body) {
    throw new Error('Ogiltig .docx-fil: <w:body> saknas.');
  }

  const { flat: flatElements } = unwrapBfsSdtElements(body, ngpStoreIds);

  const sections: PlanSection[] = [];
  const pathStack: Array<{ level: number; heading: string }> = [];

  let preambleIndices: number[] = [];
  let preambleTexts: string[] = [];
  let preambleHasTable = false;
  let preambleHasMeaningful = false;

  let currentHeading: string | null = null;
  let currentLevel: number | null = null;
  let currentPath: string[] = [];
  let currentIndices: number[] = [];
  let currentTexts: string[] = [];
  let currentHasTable = false;
  let pendingNonContent: number[] = [];

  const flushCurrent = (): void => {
    if (currentHeading === null) return;
    const idx = sections.length + 1;
    sections.push({
      sectionId: `sec_${String(idx).padStart(3, '0')}`,
      orderIndex: idx,
      heading: currentHeading,
      headingLevel: currentLevel,
      headingPath: [...currentPath],
      text: currentTexts.filter(Boolean).join('\n'),
      blockIndices: [...currentIndices],
      hasTable: currentHasTable,
      temaId: null,
      gruppId: null,
      undergruppId: null,
      confidence: 0,
      explanation: '',
      classificationSource: 'unclassified',
      provisionLinks: [],
    });
    currentHeading = null;
    currentLevel = null;
    currentPath = [];
    currentIndices = [];
    currentTexts = [];
    currentHasTable = false;
    pendingNonContent = [];
  };

  const flushPreamble = (): void => {
    if (preambleHasMeaningful && preambleIndices.length > 0) {
      const idx = sections.length + 1;
      sections.push({
        sectionId: `sec_${String(idx).padStart(3, '0')}`,
        orderIndex: idx,
        heading: '',
        headingLevel: null,
        headingPath: [],
        text: preambleTexts.filter(Boolean).join('\n'),
        blockIndices: [...preambleIndices],
        hasTable: preambleHasTable,
        temaId: null,
        gruppId: null,
        undergruppId: null,
        confidence: 0,
        explanation: '',
        classificationSource: 'unclassified',
        provisionLinks: [],
      });
    }
    preambleIndices = [];
    preambleTexts = [];
    preambleHasTable = false;
    preambleHasMeaningful = false;
    pendingNonContent = [];
  };

  for (let bIdx = 0; bIdx < flatElements.length; bIdx += 1) {
    const elem = flatElements[bIdx];
    const lname = elem.localName;
    if (lname !== 'p' && lname !== 'tbl' && lname !== 'sdt') {
      if (currentHeading !== null || preambleHasMeaningful) {
        pendingNonContent.push(bIdx);
      }
      continue;
    }

    const headingInfo = lname === 'p' ? detectHeading(elem, styleMap) : null;
    if (headingInfo !== null) {
      flushPreamble();
      flushCurrent();
      while (pathStack.length > 0 && pathStack[pathStack.length - 1].level >= headingInfo.level) {
        pathStack.pop();
      }
      pathStack.push({ level: headingInfo.level, heading: headingInfo.text });
      currentHeading = headingInfo.text;
      currentLevel = headingInfo.level;
      currentPath = pathStack.map((x) => x.heading);
      currentIndices = [bIdx];
      currentTexts = [];
      currentHasTable = false;
      pendingNonContent = [];
    } else {
      const { text: btext, hasTable: isTbl } = extractBlockTextAndTableFlag(elem);
      if (currentHeading !== null) {
        if (pendingNonContent.length > 0) {
          currentIndices.push(...pendingNonContent);
          pendingNonContent = [];
        }
        currentIndices.push(bIdx);
        if (btext) currentTexts.push(btext);
        if (isTbl) currentHasTable = true;
      } else {
        if (preambleHasMeaningful && pendingNonContent.length > 0) {
          preambleIndices.push(...pendingNonContent);
        }
        pendingNonContent = [];
        preambleIndices.push(bIdx);
        if (btext) {
          preambleTexts.push(btext);
          preambleHasMeaningful = true;
        }
        if (isTbl) {
          preambleHasTable = true;
          preambleHasMeaningful = true;
        }
      }
    }
  }

  flushPreamble();
  flushCurrent();

  const metadata: Record<string, unknown> = {};
  if (docTitle) metadata.title = docTitle;

  return {
    sections,
    metadata,
    isTagged: false,
  };
}

// ---------------------------------------------------------------------------
// 2. Untagged .docx Builder & Styles Helpers
// ---------------------------------------------------------------------------

function makeParagraphElement(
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

function makeTableElement(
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

function buildDefaultStylesXml(): Uint8Array {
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

export function buildUntaggedDocxBytes(
  title: string,
  blocks: readonly DocxBlock[],
): Uint8Array {
  const bodyChildren: XmlNode[] = [];
  for (const block of blocks) {
    if (block.type === 'heading') {
      const lvl = Math.max(1, Math.min(9, Math.trunc(block.level ?? 1)));
      bodyChildren.push(makeParagraphElement('w', block.text, `Heading${lvl}`));
    } else if (block.type === 'table') {
      bodyChildren.push(makeTableElement('w', block.rows));
    } else {
      bodyChildren.push(makeParagraphElement('w', block.text, undefined, Boolean(block.bold)));
    }
  }
  bodyChildren.push(
    makeElem('w:sectPr', [], [
      makeElem('w:pgSz', [
        { qname: 'w:w', value: '11906' },
        { qname: 'w:h', value: '16838' },
      ]),
    ]),
  );

  const docRoot = makeElem(
    'w:document',
    [
      { qname: 'xmlns:w', value: W_NS },
      { qname: 'xmlns:r', value: R_NS },
    ],
    [makeElem('w:body', [], bodyChildren)],
  );

  const ctRoot = makeElem(
    'Types',
    [{ qname: 'xmlns', value: CT_NS }],
    [
      makeElem('Default', [
        { qname: 'Extension', value: 'rels' },
        { qname: 'ContentType', value: 'application/vnd.openxmlformats-package.relationships+xml' },
      ]),
      makeElem('Default', [
        { qname: 'Extension', value: 'xml' },
        { qname: 'ContentType', value: 'application/xml' },
      ]),
      makeElem('Override', [
        { qname: 'PartName', value: '/word/document.xml' },
        { qname: 'ContentType', value: DOCUMENT_CONTENT_TYPE },
      ]),
      makeElem('Override', [
        { qname: 'PartName', value: '/word/styles.xml' },
        { qname: 'ContentType', value: STYLES_CONTENT_TYPE },
      ]),
      makeElem('Override', [
        { qname: 'PartName', value: '/docProps/core.xml' },
        { qname: 'ContentType', value: CORE_PROPS_CONTENT_TYPE },
      ]),
    ],
  );

  const pkgRelsRoot = makeElem(
    'Relationships',
    [{ qname: 'xmlns', value: PKG_REL_NS }],
    [
      makeElem('Relationship', [
        { qname: 'Id', value: 'rId1' },
        { qname: 'Type', value: OFFICE_DOC_REL_TYPE },
        { qname: 'Target', value: 'word/document.xml' },
      ]),
      makeElem('Relationship', [
        { qname: 'Id', value: 'rId2' },
        { qname: 'Type', value: CORE_PROPS_REL_TYPE },
        { qname: 'Target', value: 'docProps/core.xml' },
      ]),
    ],
  );

  const docRelsRoot = makeElem(
    'Relationships',
    [{ qname: 'xmlns', value: PKG_REL_NS }],
    [
      makeElem('Relationship', [
        { qname: 'Id', value: 'rId1' },
        { qname: 'Type', value: STYLES_REL_TYPE },
        { qname: 'Target', value: 'styles.xml' },
      ]),
    ],
  );

  const coreRoot = makeElem(
    'cp:coreProperties',
    [
      { qname: 'xmlns:cp', value: CP_NS },
      { qname: 'xmlns:dc', value: DC_NS },
    ],
    [
      makeElem('dc:title', [], title ? [{ kind: 'text', text: title }] : []),
    ],
  );

  return zipSync({
    '[Content_Types].xml': serializeXml(ctRoot),
    '_rels/.rels': serializeXml(pkgRelsRoot),
    'word/_rels/document.xml.rels': serializeXml(docRelsRoot),
    'word/styles.xml': buildDefaultStylesXml(),
    'word/document.xml': serializeXml(docRoot),
    'docProps/core.xml': serializeXml(coreRoot),
  });
}

// ---------------------------------------------------------------------------
// 3. writeTaggedDocx
// ---------------------------------------------------------------------------

function generateUuidV4(): string {
  const bytes = new Uint8Array(16);
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => void } }).crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
}

function collectUsedWIds(root: XmlElement): Set<number> {
  const used = new Set<number>();
  for (const el of iterElements(root)) {
    if (el.localName === 'id') {
      const raw = getAttrExactOrLocal(el, 'w', 'val');
      if (raw !== null) {
        const val = Number.parseInt(raw, 10);
        if (Number.isFinite(val) && val >= 1 && val <= MAX_SDT_ID) {
          used.add(val);
        }
      }
    }
  }
  return used;
}

function allocateWId(usedIds: Set<number>, preferred?: number | null): number {
  if (
    preferred !== null &&
    preferred !== undefined &&
    Number.isInteger(preferred) &&
    preferred >= 1 &&
    preferred <= MAX_SDT_ID &&
    !usedIds.has(preferred)
  ) {
    usedIds.add(preferred);
    return preferred;
  }
  let cand = 1001;
  while (usedIds.has(cand) || cand > MAX_SDT_ID) {
    cand += 1;
    if (cand > MAX_SDT_ID) cand = 1;
  }
  usedIds.add(cand);
  return cand;
}

function allocateCustomXmlIndex(files: Record<string, Uint8Array>): {
  itemN: number;
  existingGuid: string | null;
} {
  const usedIndices = new Set<number>();
  let existingMatchN: number | null = null;
  let existingStoreGuid: string | null = null;

  for (const [name, data] of Object.entries(files)) {
    const mItem = /^customXml\/item(\d+)\.xml$/.exec(name);
    if (mItem) {
      const idx = Number.parseInt(mItem[1], 10);
      usedIndices.add(idx);
      try {
        const root = parseXml(strFromU8(data));
        if (root.nsUri === NGP_PB_XML_NS && existingMatchN === null) {
          existingMatchN = idx;
        }
      } catch {
        // ignore unreadable customXml item
      }
    }
    const mProps = /^customXml\/itemProps(\d+)\.xml$/.exec(name);
    if (mProps) usedIndices.add(Number.parseInt(mProps[1], 10));
    const mRels = /^customXml\/_rels\/item(\d+)\.xml\.rels$/.exec(name);
    if (mRels) usedIndices.add(Number.parseInt(mRels[1], 10));
  }

  if (existingMatchN !== null) {
    const propsRaw = files[`customXml/itemProps${existingMatchN}.xml`];
    if (propsRaw) {
      try {
        const proot = parseXml(strFromU8(propsRaw));
        existingStoreGuid = getAttrExactOrLocal(proot, 'ds', 'itemID');
      } catch {
        // ignore
      }
    }
    return { itemN: existingMatchN, existingGuid: existingStoreGuid };
  }

  let n = 1;
  while (usedIndices.has(n)) n += 1;
  return { itemN: n, existingGuid: null };
}

function buildCustomXmlPayload(
  writtenSections: ReadonlyArray<{ sec: PlanSection; orderIdx: number; sdtId: number }>,
  planMetadata: Record<string, unknown>,
  reorganizeToStandard: boolean,
): Uint8Array {
  const metaDict: Record<string, unknown> = { ...planMetadata };
  if (!metaDict.kalla) metaDict.kalla = CATALOG_ATTRIBUTION;

  const metaChildren: XmlNode[] = Object.keys(metaDict)
    .sort()
    .filter((k) => metaDict[k] !== null && metaDict[k] !== undefined && metaDict[k] !== '')
    .map((k) =>
      makeElem('falt', [{ qname: 'namn', value: k }], [
        { kind: 'text', text: String(metaDict[k]) },
      ]),
    );

  const avsnittChildren: XmlNode[] = writtenSections.map(({ sec, orderIdx, sdtId }) => {
    const rubrikNode = makeElem(
      'rubrik',
      [{ qname: 'niva', value: sec.headingLevel !== null ? String(sec.headingLevel) : '' }],
      sec.heading ? [{ kind: 'text', text: sec.heading }] : [],
    );
    const stigNode = makeElem(
      'rubrik_stig',
      [],
      sec.headingPath.map((step) =>
        makeElem('steg', [], step ? [{ kind: 'text', text: step }] : []),
      ),
    );
    const forklNode = makeElem(
      'forklaring',
      [],
      sec.explanation ? [{ kind: 'text', text: sec.explanation }] : [],
    );
    const linksNode = makeElem(
      'bestammelsekopplingar',
      [],
      sec.provisionLinks.map((lnk) =>
        makeElem(
          'bestammelse',
          [
            { qname: 'beteckning', value: lnk.beteckning ?? '' },
            { qname: 'katalog_uuid', value: lnk.katalogUuid ?? '' },
            { qname: 'bestammelsekod', value: lnk.bestammelsekod ?? '' },
            { qname: 'objekt_uuid', value: lnk.objektUuid ?? '' },
            { qname: 'bestammelse_uuid', value: lnk.bestammelseUuid ?? '' },
            { qname: 'match_reason', value: lnk.matchReason ?? '' },
          ],
          lnk.formulering ? [{ kind: 'text', text: lnk.formulering }] : [],
        ),
      ),
    );

    return makeElem(
      'avsnitt',
      [
        { qname: 'id', value: sec.sectionId },
        { qname: 'ordning', value: String(orderIdx) },
        { qname: 'sdt_id', value: String(sdtId) },
        { qname: 'tema_id', value: sec.temaId ?? '' },
        { qname: 'grupp_id', value: sec.gruppId ?? '' },
        { qname: 'undergrupp_id', value: sec.undergruppId ?? '' },
        { qname: 'konfidens', value: sec.confidence.toFixed(3) },
        { qname: 'klassificeringskalla', value: sec.classificationSource || 'unclassified' },
      ],
      [rubrikNode, stigNode, forklNode, linksNode],
    );
  });

  const root = makeElem(
    'planbeskrivning',
    [
      { qname: 'xmlns', value: NGP_PB_XML_NS },
      { qname: 'version', value: '2.0' },
      { qname: 'regelverk', value: 'BFS 2020:8' },
      { qname: 'kalla', value: CATALOG_ATTRIBUTION },
      { qname: 'reorganize_to_standard', value: reorganizeToStandard ? 'true' : 'false' },
    ],
    [
      makeElem('planmetadata', [], metaChildren),
      makeElem('avsnitt_lista', [], avsnittChildren),
    ],
    NGP_PB_XML_NS,
  );
  return serializeXml(root);
}

function buildCustomXmlProps(storeGuid: string): Uint8Array {
  const root = makeElem(
    'ds:datastoreItem',
    [
      { qname: 'xmlns:ds', value: DS_NS },
      { qname: 'ds:itemID', value: storeGuid },
    ],
    [
      makeElem('ds:schemaRefs', [], [
        makeElem('ds:schemaRef', [{ qname: 'ds:uri', value: NGP_PB_XML_NS }]),
      ]),
    ],
  );
  return serializeXml(root);
}

function buildCustomXmlRels(itemN: number): Uint8Array {
  const root = makeElem(
    'Relationships',
    [{ qname: 'xmlns', value: PKG_REL_NS }],
    [
      makeElem('Relationship', [
        { qname: 'Id', value: 'rId1' },
        { qname: 'Type', value: CUSTOM_XML_PROPS_REL_TYPE },
        { qname: 'Target', value: `itemProps${itemN}.xml` },
      ]),
    ],
  );
  return serializeXml(root);
}

function updateDocumentRels(existingBytes: Uint8Array | undefined, itemN: number): Uint8Array {
  const target = `../customXml/item${itemN}.xml`;
  const root = existingBytes
    ? parseXml(strFromU8(existingBytes))
    : makeElem('Relationships', [{ qname: 'xmlns', value: PKG_REL_NS }]);

  const prefix = root.prefix ? `${root.prefix}:` : '';
  const usedRids = new Set<number>();
  let alreadyLinked = false;

  for (const ch of childElements(root)) {
    if (ch.localName !== 'Relationship') continue;
    const rid = getAttrByLocal(ch, 'Id') ?? '';
    const m = /^rId(\d+)$/.exec(rid);
    if (m) usedRids.add(Number.parseInt(m[1], 10));
    if (
      getAttrByLocal(ch, 'Type') === CUSTOM_XML_REL_TYPE &&
      getAttrByLocal(ch, 'Target') === target
    ) {
      alreadyLinked = true;
    }
  }

  if (!alreadyLinked) {
    let nextM = 1;
    while (usedRids.has(nextM)) nextM += 1;
    root.children.push(
      makeElem(`${prefix}Relationship`, [
        { qname: 'Id', value: `rId${nextM}` },
        { qname: 'Type', value: CUSTOM_XML_REL_TYPE },
        { qname: 'Target', value: target },
      ]),
    );
  }

  return serializeXml(root);
}

function updateContentTypes(
  existingBytes: Uint8Array | undefined,
  itemN: number,
  ensureStyles: boolean,
): Uint8Array {
  const root = existingBytes
    ? parseXml(strFromU8(existingBytes))
    : makeElem('Types', [{ qname: 'xmlns', value: CT_NS }]);

  const prefix = root.prefix ? `${root.prefix}:` : '';
  const defaultsPresent = new Set<string>();
  const overridesByPart = new Map<string, XmlElement>();

  for (const ch of childElements(root)) {
    if (ch.localName === 'Default') {
      const ext = (getAttrByLocal(ch, 'Extension') ?? '').toLowerCase();
      if (ext) defaultsPresent.add(ext);
    } else if (ch.localName === 'Override') {
      const pname = getAttrByLocal(ch, 'PartName') ?? '';
      if (pname) overridesByPart.set(pname, ch);
    }
  }

  if (!defaultsPresent.has('rels')) {
    root.children.push(
      makeElem(`${prefix}Default`, [
        { qname: 'Extension', value: 'rels' },
        { qname: 'ContentType', value: 'application/vnd.openxmlformats-package.relationships+xml' },
      ]),
    );
  }
  if (!defaultsPresent.has('xml')) {
    root.children.push(
      makeElem(`${prefix}Default`, [
        { qname: 'Extension', value: 'xml' },
        { qname: 'ContentType', value: 'application/xml' },
      ]),
    );
  }

  const propsPart = `/customXml/itemProps${itemN}.xml`;
  const existingProps = overridesByPart.get(propsPart);
  if (existingProps) {
    setAttr(existingProps, 'ContentType', CUSTOM_XML_PROPS_CONTENT_TYPE);
  } else {
    root.children.push(
      makeElem(`${prefix}Override`, [
        { qname: 'PartName', value: propsPart },
        { qname: 'ContentType', value: CUSTOM_XML_PROPS_CONTENT_TYPE },
      ]),
    );
  }

  if (ensureStyles) {
    const stylesPart = '/word/styles.xml';
    if (!overridesByPart.has(stylesPart)) {
      root.children.push(
        makeElem(`${prefix}Override`, [
          { qname: 'PartName', value: stylesPart },
          { qname: 'ContentType', value: STYLES_CONTENT_TYPE },
        ]),
      );
    }
  }

  return serializeXml(root);
}

function ensureHeadingStyles(existingBytes: Uint8Array | undefined): Uint8Array {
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

function buildSdtElement(
  wPrefix: string,
  sdtId: number,
  tagVal: string,
  aliasVal: string,
  contentElements: readonly XmlElement[],
): XmlElement {
  const sdtPrChildren: XmlNode[] = [
    makeElem(wTagName(wPrefix, 'id'), [{ qname: wTagName(wPrefix, 'val'), value: String(sdtId) }]),
  ];
  if (aliasVal) {
    sdtPrChildren.push(
      makeElem(wTagName(wPrefix, 'alias'), [{ qname: wTagName(wPrefix, 'val'), value: aliasVal }]),
    );
  }
  sdtPrChildren.push(
    makeElem(wTagName(wPrefix, 'tag'), [{ qname: wTagName(wPrefix, 'val'), value: tagVal }]),
  );

  return makeElem(wTagName(wPrefix, 'sdt'), [], [
    makeElem(wTagName(wPrefix, 'sdtPr'), [], sdtPrChildren),
    makeElem(wTagName(wPrefix, 'sdtContent'), [], [...contentElements]),
  ]);
}

function formatAlias(sec: PlanSection, tax: Bfs20208Taxonomy): string {
  if (!sec.temaId) return 'Ej klassificerad';
  const [tLbl, gLbl, sgLbl] = tax.formatLabels(sec.temaId, sec.gruppId, sec.undergruppId);
  const parts = [tLbl, gLbl, sgLbl].filter(Boolean);
  return parts.length > 0 ? parts.join(' – ') : 'Ej klassificerad';
}

function metaToRecord(
  meta: PlanMetadata | Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  if (!meta) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (v !== null && v !== undefined && v !== '') out[k] = v;
  }
  return out;
}

export function writeTaggedDocx(
  sourceBytes: Uint8Array,
  sections: readonly PlanSection[],
  meta: PlanMetadata | Record<string, unknown> | null | undefined,
  opts: WriteTaggedDocxOptions = {},
): Uint8Array {
  const reorganizeToStandard = opts.reorganizeToStandard ?? false;
  const tax = opts.taxonomy ?? getBfs20208Taxonomy();
  const files = openDocxArchive(sourceBytes);
  const docRoot = readArchiveXml(files, 'word/document.xml');
  const wPrefix = resolvePrefixForNs(docRoot, W_NS, 'w');
  const ngpStoreIds = getNgpStoreItemIds(files);
  const usedWIds = collectUsedWIds(docRoot);
  const { itemN, existingGuid } = allocateCustomXmlIndex(files);
  const storeGuid = existingGuid ?? `{${generateUuidV4().toUpperCase()}}`;

  const body = childElements(docRoot).find((c) => c.localName === 'body');
  if (!body) {
    throw new Error('Ogiltig .docx-fil: <w:body> saknas.');
  }

  const { bySdtId: cxBySdtId, byOrder: cxByOrder } = readNgpCustomXml(files);

  // Map pre-existing bfs2020_8 SDTs to unwrapped flatElements ranges so re-tagging
  // sections with empty blockIndices / missing sdtId still matches 1-to-1 without duplicating.
  interface ExistingSdtRange {
    readonly sdtId: number | null;
    readonly tagOrder: number | null;
    readonly sectionId: string | null;
    readonly normalizedHeading: string;
    readonly indices: number[];
  }
  const existingSdtRanges: ExistingSdtRange[] = [];
  const existingSdtIndices = new Map<number, number[]>();
  let probePos = 0;

  const normalizeHeadingKey = (raw: string): string =>
    raw.trim().toLowerCase().replace(/\s+/g, ' ');

  const extractSdtFirstHeading = (sdtNode: XmlElement): string => {
    const sdtContent = childElements(sdtNode).find((c) => c.localName === 'sdtContent');
    if (!sdtContent) return '';
    for (const ce of childElements(sdtContent)) {
      if (ce.localName === 'p') {
        return normalizeHeadingKey(extractParagraphText(ce));
      }
      if (ce.localName === 'tbl' || ce.localName === 'sdt') break;
    }
    return '';
  };

  const countUnwrapped = (node: XmlElement): number => {
    if (node.localName === 'sectPr') return 0;
    if (isBfsSdt(node, ngpStoreIds)) {
      let cnt = 0;
      for (const subC of childElements(node)) {
        if (subC.localName === 'sdtContent') {
          for (const inner of childElements(subC)) {
            cnt += countUnwrapped(inner);
          }
        }
      }
      return cnt;
    }
    return 1;
  };

  for (const ch of childElements(body)) {
    if (isBfsSdt(ch, ngpStoreIds)) {
      let chSdtId: number | null = null;
      let tagRaw = '';
      for (const sc of childElements(ch)) {
        if (sc.localName === 'sdtPr') {
          for (const sp of childElements(sc)) {
            if (sp.localName === 'id') {
              const rawId = getAttrExactOrLocal(sp, wPrefix, 'val');
              if (rawId !== null) {
                const parsed = Number.parseInt(rawId, 10);
                if (Number.isFinite(parsed)) chSdtId = parsed;
              }
            } else if (sp.localName === 'tag') {
              tagRaw = getAttrExactOrLocal(sp, wPrefix, 'val') ?? '';
            }
          }
        }
      }
      const tagFields = parseWTag(tagRaw);
      const parsedOrder = Number.parseInt(tagFields.order ?? '', 10);
      const tagOrder = Number.isFinite(parsedOrder) ? parsedOrder : null;
      const cxEntry =
        (chSdtId !== null ? cxBySdtId.get(chSdtId) : undefined) ??
        (tagOrder !== null ? cxByOrder.get(tagOrder) : undefined);

      const kCount = countUnwrapped(ch);
      if (kCount > 0) {
        const range: number[] = [];
        for (let k = probePos; k < probePos + kCount; k += 1) range.push(k);
        if (chSdtId !== null) {
          existingSdtIndices.set(chSdtId, range);
        }
        existingSdtRanges.push({
          sdtId: chSdtId,
          tagOrder,
          sectionId: cxEntry?.sectionId ?? null,
          normalizedHeading: extractSdtFirstHeading(ch),
          indices: range,
        });
      }
      probePos += kCount;
    } else if (ch.localName !== 'sectPr') {
      probePos += 1;
    }
  }

  const { flat: flatElements, sectPrs } = unwrapBfsSdtElements(body, ngpStoreIds);
  body.children = [];

  const resolvedIndicesBySec = new Map<PlanSection, number[]>();
  const resolvedPreferredSdtIdBySec = new Map<PlanSection, number | null>();
  const claimedRanges = new Set<ExistingSdtRange>();

  // Pass 1: honor explicit blockIndices or explicit sdtId first
  for (const sec of sections) {
    if (sec.blockIndices.length > 0) {
      const explicit = [...sec.blockIndices];
      resolvedIndicesBySec.set(sec, explicit);
      resolvedPreferredSdtIdBySec.set(sec, sec.sdtId ?? null);
      for (const rng of existingSdtRanges) {
        if (rng.indices.some((idx) => explicit.includes(idx))) {
          claimedRanges.add(rng);
        }
      }
    } else if (
      sec.sdtId !== null &&
      sec.sdtId !== undefined &&
      existingSdtIndices.has(sec.sdtId)
    ) {
      const matchedRange = existingSdtRanges.find((r) => r.sdtId === sec.sdtId);
      const indices = [...(existingSdtIndices.get(sec.sdtId) as number[])];
      resolvedIndicesBySec.set(sec, indices);
      resolvedPreferredSdtIdBySec.set(sec, sec.sdtId);
      if (matchedRange) claimedRanges.add(matchedRange);
    }
  }

  // Pass 2: match remaining sections without blockIndices/sdtId to unclaimed pre-existing BFS SDTs
  for (const sec of sections) {
    if (resolvedIndicesBySec.has(sec)) continue;
    const normHead = sec.heading ? normalizeHeadingKey(sec.heading) : '';
    const match =
      existingSdtRanges.find(
        (r) => !claimedRanges.has(r) && sec.sectionId && r.sectionId === sec.sectionId,
      ) ??
      existingSdtRanges.find(
        (r) => !claimedRanges.has(r) && r.tagOrder !== null && r.tagOrder === sec.orderIndex,
      ) ??
      existingSdtRanges.find(
        (r) => !claimedRanges.has(r) && normHead !== '' && r.normalizedHeading === normHead,
      );

    if (match) {
      claimedRanges.add(match);
      resolvedIndicesBySec.set(sec, [...match.indices]);
      resolvedPreferredSdtIdBySec.set(sec, sec.sdtId ?? match.sdtId ?? null);
    } else {
      resolvedIndicesBySec.set(sec, []);
      resolvedPreferredSdtIdBySec.set(sec, sec.sdtId ?? null);
    }
  }

  const writtenSectionsMeta: Array<{ sec: PlanSection; orderIdx: number; sdtId: number }> = [];

  if (!reorganizeToStandard) {
    // 3 kap. 1 § BFS 2020:8 — Preserve exact reading order, styles, tables, non-BFS SDTs
    const idxToSec = new Map<number, PlanSection>();

    for (const sec of sections) {
      const effIndices = resolvedIndicesBySec.get(sec) ?? [];
      for (const bIdx of effIndices) {
        if (bIdx >= 0 && bIdx < flatElements.length && !idxToSec.has(bIdx)) {
          idxToSec.set(bIdx, sec);
        }
      }
    }

    const secPrimarySdt = new Map<PlanSection, number>();
    let pos = 0;
    while (pos < flatElements.length) {
      const sec = idxToSec.get(pos);
      if (!sec) {
        body.children.push(flatElements[pos]);
        pos += 1;
        continue;
      }

      const runElems: XmlElement[] = [flatElements[pos]];
      let endPos = pos + 1;
      while (endPos < flatElements.length && idxToSec.get(endPos) === sec) {
        runElems.push(flatElements[endPos]);
        endPos += 1;
      }

      const pref = !secPrimarySdt.has(sec)
        ? (resolvedPreferredSdtIdBySec.get(sec) ?? sec.sdtId)
        : null;
      const sdtId = allocateWId(usedWIds, pref);
      if (!secPrimarySdt.has(sec)) {
        secPrimarySdt.set(sec, sdtId);
        writtenSectionsMeta.push({ sec, orderIdx: sec.orderIndex, sdtId });
      }

      const tagVal = formatWTag(
        sec.temaId,
        sec.gruppId,
        sec.undergruppId,
        sec.orderIndex,
        sec.provisionLinks,
      );
      const aliasVal = formatAlias(sec, tax);
      body.children.push(buildSdtElement(wPrefix, sdtId, tagVal, aliasVal, runElems));
      pos = endPos;
    }

    // Synthetic sections (no blockIndices and no matching existing BFS SDT)
    for (const sec of sections) {
      const eff = resolvedIndicesBySec.get(sec) ?? [];
      if (!secPrimarySdt.has(sec) && eff.length === 0) {
        const sdtId = allocateWId(usedWIds, resolvedPreferredSdtIdBySec.get(sec) ?? sec.sdtId);
        const tagVal = formatWTag(
          sec.temaId,
          sec.gruppId,
          sec.undergruppId,
          sec.orderIndex,
          sec.provisionLinks,
        );
        const aliasVal = formatAlias(sec, tax);
        const synthElems: XmlElement[] = [];
        if (sec.heading) {
          const lvl = Math.max(1, Math.min(4, sec.headingLevel ?? 2));
          synthElems.push(makeParagraphElement(wPrefix, sec.heading, `Heading${lvl}`));
        }
        for (const line of (sec.text ?? '').split(/\r?\n/)) {
          if (line.trim()) synthElems.push(makeParagraphElement(wPrefix, line));
        }
        if (synthElems.length === 0) synthElems.push(makeParagraphElement(wPrefix, ''));
        body.children.push(buildSdtElement(wPrefix, sdtId, tagVal, aliasVal, synthElems));
        writtenSectionsMeta.push({ sec, orderIdx: sec.orderIndex, sdtId });
      }
    }
  } else {
    // Reorganize mode (optional for early rough drafts)
    const themeOrder = new Map(tax.listThemes().map((t) => [t.id, t]));
    const sectionsByTheme = new Map<string, PlanSection[]>();
    const unclassifiedSecs: PlanSection[] = [];

    const sortedSecs = [...sections].sort((a, b) => a.orderIndex - b.orderIndex);
    for (const sec of sortedSecs) {
      if (sec.temaId && themeOrder.has(sec.temaId)) {
        const arr = sectionsByTheme.get(sec.temaId) ?? [];
        arr.push(sec);
        sectionsByTheme.set(sec.temaId, arr);
      } else {
        unclassifiedSecs.push(sec);
      }
    }

    const usedElemIndices = new Set<number>();
    const elementsForSection = (s: PlanSection): XmlElement[] => {
      const elems: XmlElement[] = [];
      const eff = resolvedIndicesBySec.get(s) ?? s.blockIndices;
      for (const bIdx of eff) {
        if (bIdx >= 0 && bIdx < flatElements.length) {
          if (usedElemIndices.has(bIdx)) {
            elems.push(cloneXmlElement(flatElements[bIdx]));
          } else {
            usedElemIndices.add(bIdx);
            elems.push(flatElements[bIdx]);
          }
        }
      }
      if (elems.length === 0) {
        if (s.heading) {
          const lvl = Math.max(1, Math.min(4, s.headingLevel ?? 3));
          elems.push(makeParagraphElement(wPrefix, s.heading, `Heading${lvl}`));
        }
        for (const line of (s.text ?? '').split(/\r?\n/)) {
          if (line.trim()) elems.push(makeParagraphElement(wPrefix, line));
        }
        if (elems.length === 0) elems.push(makeParagraphElement(wPrefix, ''));
      }
      return elems;
    };

    let newOrder = 0;
    for (const theme of tax.listThemes()) {
      const tSecs = sectionsByTheme.get(theme.id);
      if (!tSecs || tSecs.length === 0) continue;
      body.children.push(
        makeParagraphElement(wPrefix, `${theme.ordning}. ${theme.namn}`, 'Heading1'),
      );

      const byGroup = new Map<string, PlanSection[]>();
      const UNGROUPED = '\0__NONE__';
      for (const s of tSecs) {
        const gKey =
          s.gruppId && tax.getGroup(theme.id, s.gruppId) ? s.gruppId : UNGROUPED;
        const arr = byGroup.get(gKey) ?? [];
        arr.push(s);
        byGroup.set(gKey, arr);
      }

      const orderedGroupKeys: string[] = theme.groups
        .map((g) => g.id)
        .filter((gid) => byGroup.has(gid));
      if (byGroup.has(UNGROUPED)) orderedGroupKeys.push(UNGROUPED);

      for (const gKey of orderedGroupKeys) {
        if (gKey !== UNGROUPED) {
          const grp = tax.getGroup(theme.id, gKey);
          if (grp) {
            body.children.push(makeParagraphElement(wPrefix, grp.namn, 'Heading2'));
          }
        }
        for (const s of byGroup.get(gKey) ?? []) {
          newOrder += 1;
          const sdtId = allocateWId(usedWIds, s.sdtId);
          const tagVal = formatWTag(
            s.temaId,
            s.gruppId,
            s.undergruppId,
            newOrder,
            s.provisionLinks,
          );
          const aliasVal = formatAlias(s, tax);
          const elems = elementsForSection(s);
          body.children.push(buildSdtElement(wPrefix, sdtId, tagVal, aliasVal, elems));
          writtenSectionsMeta.push({ sec: s, orderIdx: newOrder, sdtId });
        }
      }
    }

    if (unclassifiedSecs.length > 0) {
      body.children.push(
        makeParagraphElement(wPrefix, 'Övrigt / Ej klassificerat', 'Heading1'),
      );
      for (const s of unclassifiedSecs) {
        newOrder += 1;
        const sdtId = allocateWId(usedWIds, s.sdtId);
        const tagVal = formatWTag(null, null, null, newOrder, s.provisionLinks);
        const elems = elementsForSection(s);
        body.children.push(
          buildSdtElement(wPrefix, sdtId, tagVal, 'Övrigt / Ej klassificerat', elems),
        );
        writtenSectionsMeta.push({ sec: s, orderIdx: newOrder, sdtId });
      }
    }
  }

  for (const sp of sectPrs) {
    body.children.push(sp);
  }

  const planMetadata = metaToRecord(meta);
  const newFiles: Record<string, Uint8Array> = { ...files };
  newFiles['word/document.xml'] = serializeXml(docRoot);
  newFiles['word/_rels/document.xml.rels'] = updateDocumentRels(
    files['word/_rels/document.xml.rels'],
    itemN,
  );
  newFiles['[Content_Types].xml'] = updateContentTypes(
    files['[Content_Types].xml'],
    itemN,
    reorganizeToStandard,
  );
  newFiles[`customXml/item${itemN}.xml`] = buildCustomXmlPayload(
    writtenSectionsMeta,
    planMetadata,
    reorganizeToStandard,
  );
  newFiles[`customXml/itemProps${itemN}.xml`] = buildCustomXmlProps(storeGuid);
  newFiles[`customXml/_rels/item${itemN}.xml.rels`] = buildCustomXmlRels(itemN);

  if (reorganizeToStandard) {
    newFiles['word/styles.xml'] = ensureHeadingStyles(files['word/styles.xml']);
  }

  return zipSync(newFiles);
}

// ---------------------------------------------------------------------------
// 4. readTaggedDocx
// ---------------------------------------------------------------------------

interface CustomXmlSectionEntry {
  readonly sectionId: string;
  readonly ordning: number;
  readonly sdtId: number | null;
  readonly temaId: string | null;
  readonly gruppId: string | null;
  readonly undergruppId: string | null;
  readonly confidence: number;
  readonly classificationSource: ClassificationSource;
  readonly heading: string;
  readonly headingLevel: number | null;
  readonly headingPath: readonly string[];
  readonly explanation: string;
  readonly provisionLinks: readonly ProvisionLink[];
}

function normalizeClassificationSource(raw: string | null): ClassificationSource {
  switch (raw) {
    case 'offline':
    case 'offline_rules':
      return 'offline';
    case 'ai_llm':
      return 'ai_llm';
    case 'manual':
      return 'manual';
    case 'preserved_sdt':
    case 'existing_sdt':
      return 'preserved_sdt';
    default:
      return 'unclassified';
  }
}

function readNgpCustomXml(files: Record<string, Uint8Array>): {
  found: boolean;
  metadata: Record<string, unknown>;
  bySdtId: Map<number, CustomXmlSectionEntry>;
  bySecId: Map<string, CustomXmlSectionEntry>;
  byOrder: Map<number, CustomXmlSectionEntry>;
} {
  const metadata: Record<string, unknown> = {};
  const bySdtId = new Map<number, CustomXmlSectionEntry>();
  const bySecId = new Map<string, CustomXmlSectionEntry>();
  const byOrder = new Map<number, CustomXmlSectionEntry>();
  let found = false;

  const sortedNames = Object.keys(files).sort();
  for (const name of sortedNames) {
    if (!/^customXml\/item\d+\.xml$/.test(name)) continue;
    let root: XmlElement;
    try {
      root = parseXml(strFromU8(files[name]));
    } catch {
      continue;
    }
    if (root.nsUri !== NGP_PB_XML_NS) continue;
    found = true;

    const reorgAttr = getAttrByLocal(root, 'reorganize_to_standard');
    if (reorgAttr !== null) {
      metadata.reorganize_to_standard = reorgAttr.toLowerCase() === 'true';
    }
    const kallaAttr = getAttrByLocal(root, 'kalla');
    if (kallaAttr !== null) metadata.kalla = kallaAttr;

    for (const child of childElements(root)) {
      if (child.localName === 'planmetadata') {
        for (const falt of childElements(child)) {
          if (falt.localName !== 'falt') continue;
          const fname = getAttrByLocal(falt, 'namn') ?? '';
          const fval = getElementText(falt);
          if (fname) {
            if (fname === 'genomforandetid_ar') {
              const yr = Number.parseInt(fval, 10);
              metadata[fname] = Number.isFinite(yr) ? yr : fval;
            } else {
              metadata[fname] = fval;
            }
          }
        }
      } else if (child.localName === 'avsnitt_lista') {
        for (const av of childElements(child)) {
          if (av.localName !== 'avsnitt') continue;
          const secId = getAttrByLocal(av, 'id') ?? '';
          const ordStr = getAttrByLocal(av, 'ordning') ?? '';
          const sdtStr = getAttrByLocal(av, 'sdt_id') ?? '';
          const confStr = getAttrByLocal(av, 'konfidens') ?? '0.0';
          const ordning = Number.parseInt(ordStr, 10);
          const sdtParsed = Number.parseInt(sdtStr, 10);
          const konfParsed = Number.parseFloat(confStr);

          let heading = '';
          let headingLevel: number | null = null;
          const headingPath: string[] = [];
          let explanation = '';
          const links: ProvisionLink[] = [];

          for (const sub of childElements(av)) {
            if (sub.localName === 'rubrik') {
              heading = getElementText(sub);
              const niva = getAttrByLocal(sub, 'niva') ?? '';
              if (niva) {
                const lvl = Number.parseInt(niva, 10);
                if (Number.isFinite(lvl)) headingLevel = lvl;
              }
            } else if (sub.localName === 'rubrik_stig') {
              for (const steg of childElements(sub)) {
                if (steg.localName === 'steg') {
                  const stxt = getElementText(steg);
                  if (stxt) headingPath.push(stxt);
                }
              }
            } else if (sub.localName === 'forklaring') {
              explanation = getElementText(sub);
            } else if (sub.localName === 'bestammelsekopplingar') {
              for (const b of childElements(sub)) {
                if (b.localName !== 'bestammelse') continue;
                links.push({
                  beteckning: getAttrByLocal(b, 'beteckning') ?? '',
                  katalogUuid: getAttrByLocal(b, 'katalog_uuid') ?? '',
                  bestammelsekod: getAttrByLocal(b, 'bestammelsekod') ?? '',
                  objektUuid: getAttrByLocal(b, 'objekt_uuid') || null,
                  bestammelseUuid: getAttrByLocal(b, 'bestammelse_uuid') || null,
                  formulering: getElementText(b),
                  matchReason: getAttrByLocal(b, 'match_reason') ?? '',
                });
              }
            }
          }

          const entry: CustomXmlSectionEntry = {
            sectionId: secId,
            ordning: Number.isFinite(ordning) ? ordning : 0,
            sdtId: Number.isFinite(sdtParsed) ? sdtParsed : null,
            temaId: getAttrByLocal(av, 'tema_id') || null,
            gruppId: getAttrByLocal(av, 'grupp_id') || null,
            undergruppId: getAttrByLocal(av, 'undergrupp_id') || null,
            confidence: Number.isFinite(konfParsed) ? konfParsed : 0,
            classificationSource: normalizeClassificationSource(
              getAttrByLocal(av, 'klassificeringskalla') || 'preserved_sdt',
            ),
            heading,
            headingLevel,
            headingPath,
            explanation,
            provisionLinks: links,
          };

          if (entry.sdtId !== null) bySdtId.set(entry.sdtId, entry);
          if (entry.sectionId) bySecId.set(entry.sectionId, entry);
          if (entry.ordning > 0) byOrder.set(entry.ordning, entry);
        }
      }
    }
    break;
  }

  return { found, metadata, bySdtId, bySecId, byOrder };
}

export function readTaggedDocx(bytes: Uint8Array): ParsedDocx {
  const files = openDocxArchive(bytes);
  const docRoot = readArchiveXml(files, 'word/document.xml');
  const styleMap = loadStyleHeadingMap(files);
  const ngpStoreIds = getNgpStoreItemIds(files);
  const {
    found: hasCustomXml,
    metadata: customMeta,
    bySdtId,
    bySecId,
    byOrder,
  } = readNgpCustomXml(files);

  const body = childElements(docRoot).find((c) => c.localName === 'body');
  if (!body) {
    throw new Error('Ogiltig .docx-fil: <w:body> saknas.');
  }

  const bfsSdts: Array<{ sdt: XmlElement; indices: number[] }> = [];
  let flatPos = 0;

  const countUnwrapped = (node: XmlElement): number => {
    if (node.localName === 'sectPr') return 0;
    if (isBfsSdt(node, ngpStoreIds)) {
      let cnt = 0;
      for (const subC of childElements(node)) {
        if (subC.localName === 'sdtContent') {
          for (const inner of childElements(subC)) {
            cnt += countUnwrapped(inner);
          }
        }
      }
      return cnt;
    }
    return 1;
  };

  for (const ch of childElements(body)) {
    if (isBfsSdt(ch, ngpStoreIds)) {
      const kCount = countUnwrapped(ch);
      const indices: number[] = [];
      for (let k = flatPos; k < flatPos + kCount; k += 1) indices.push(k);
      bfsSdts.push({ sdt: ch, indices });
      flatPos += kCount;
    } else if (ch.localName !== 'sectPr') {
      flatPos += 1;
    }
  }

  if (bfsSdts.length === 0 && !hasCustomXml) {
    return parseUntaggedDocx(bytes);
  }

  const sections: PlanSection[] = [];
  const pathStack: Array<{ level: number; heading: string }> = [];

  for (let i = 0; i < bfsSdts.length; i += 1) {
    const idx = i + 1;
    const { sdt, indices: sdtBlockIndices } = bfsSdts[i];

    let sdtId: number | null = null;
    let tagRaw = '';
    for (const ch of childElements(sdt)) {
      if (ch.localName === 'sdtPr') {
        for (const p of childElements(ch)) {
          if (p.localName === 'id') {
            const idStr = getAttrExactOrLocal(p, 'w', 'val');
            if (idStr !== null) {
              const parsed = Number.parseInt(idStr, 10);
              if (Number.isFinite(parsed)) sdtId = parsed;
            }
          } else if (p.localName === 'tag') {
            tagRaw = getAttrExactOrLocal(p, 'w', 'val') ?? '';
          }
        }
      }
    }

    const tagFields = parseWTag(tagRaw);
    const tagTema = tagFields.tema || null;
    const tagGrupp = tagFields.grupp || null;
    const tagUndergrupp = tagFields.undergrupp || null;
    const tagOrderParsed = Number.parseInt(tagFields.order ?? '', 10);
    const tagOrder = Number.isFinite(tagOrderParsed) ? tagOrderParsed : idx;

    const sdtContent = childElements(sdt).find((c) => c.localName === 'sdtContent');
    const contentElems = sdtContent ? childElements(sdtContent) : [];

    let liveHeading = '';
    let liveLevel: number | null = null;
    const bodyTexts: string[] = [];
    let hasTable = false;
    let seenFirstContent = false;

    for (const ce of contentElems) {
      if (ce.localName !== 'p' && ce.localName !== 'tbl' && ce.localName !== 'sdt') {
        continue;
      }
      if (!seenFirstContent) {
        seenFirstContent = true;
        if (ce.localName === 'p') {
          const hinfo = detectHeading(ce, styleMap);
          if (hinfo !== null) {
            liveLevel = hinfo.level;
            liveHeading = hinfo.text;
            continue;
          }
        }
      }
      const { text: btxt, hasTable: isTbl } = extractBlockTextAndTableFlag(ce);
      if (btxt) bodyTexts.push(btxt);
      if (isTbl) hasTable = true;
    }

    let livePath: string[] = [];
    if (liveHeading && liveLevel !== null) {
      while (pathStack.length > 0 && pathStack[pathStack.length - 1].level >= liveLevel) {
        pathStack.pop();
      }
      pathStack.push({ level: liveLevel, heading: liveHeading });
      livePath = pathStack.map((x) => x.heading);
    }

    let cx: CustomXmlSectionEntry | undefined;
    if (sdtId !== null && bySdtId.has(sdtId)) {
      cx = bySdtId.get(sdtId);
    } else if (byOrder.has(tagOrder)) {
      cx = byOrder.get(tagOrder);
    } else if (byOrder.has(idx)) {
      cx = byOrder.get(idx);
    } else {
      const candId = `sec_${String(tagOrder).padStart(3, '0')}`;
      if (bySecId.has(candId)) cx = bySecId.get(candId);
    }

    const sectionId =
      cx && cx.sectionId ? cx.sectionId : `sec_${String(idx).padStart(3, '0')}`;
    const temaId = tagTema ?? (cx ? cx.temaId : null);
    const gruppId = tagGrupp ?? (cx ? cx.gruppId : null);
    const undergruppId = tagUndergrupp ?? (cx ? cx.undergruppId : null);
    const headingPath =
      cx && cx.headingPath.length > 0 && livePath.length === 0
        ? [...cx.headingPath]
        : livePath;

    let provisionLinks: ProvisionLink[];
    if (cx && cx.provisionLinks.length > 0) {
      provisionLinks = cx.provisionLinks.map((l) => ({ ...l }));
    } else {
      const bestStr = tagFields.best ?? '';
      provisionLinks = bestStr
        .split(',')
        .map((b) => b.trim())
        .filter((b) => b.length > 0 && b !== '...')
        .map((b) => ({
          beteckning: b,
          katalogUuid: '',
          bestammelsekod: '',
          objektUuid: null,
          bestammelseUuid: null,
          formulering: '',
          matchReason: 'w_tag',
        }));
    }

    sections.push({
      sectionId,
      orderIndex: idx,
      heading: liveHeading,
      headingLevel: liveLevel,
      headingPath,
      text: bodyTexts.join('\n'),
      blockIndices: [...sdtBlockIndices],
      hasTable,
      sdtId,
      temaId,
      gruppId,
      undergruppId,
      confidence: cx ? cx.confidence : 0,
      explanation: cx ? cx.explanation : '',
      classificationSource: cx ? cx.classificationSource : 'preserved_sdt',
      provisionLinks,
    });
  }

  return {
    sections,
    metadata: customMeta,
    isTagged: true,
  };
}

// ---------------------------------------------------------------------------
// 5. buildPlanbeskrivningDraftDocxBytes
// ---------------------------------------------------------------------------

function splitTextIntoBlocks(text: string): DocxBlock[] {
  const lines = (text ?? '').split(/\r?\n/);
  const blocks: DocxBlock[] = [];
  let tableBuffer: string[][] = [];

  const flushTable = (): void => {
    if (tableBuffer.length >= 2) {
      blocks.push({ type: 'table', rows: tableBuffer });
    } else {
      for (const row of tableBuffer) {
        blocks.push({ type: 'paragraph', text: row.join(' | ') });
      }
    }
    tableBuffer = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushTable();
      continue;
    }
    if (trimmed.includes(' | ')) {
      const cells = trimmed.split(' | ').map((c) => c.trim());
      if (
        tableBuffer.length === 0 ||
        cells.length === tableBuffer[0].length
      ) {
        tableBuffer.push(cells);
        continue;
      }
    }
    flushTable();
    blocks.push({ type: 'paragraph', text: trimmed });
  }
  flushTable();
  return blocks;
}

export function buildPlanbeskrivningDraftDocxBytes(
  sections: readonly PlanSection[],
  meta: PlanMetadata | Record<string, unknown> | null | undefined,
): Uint8Array {
  const metaRec = metaToRecord(meta);
  const title = String(metaRec.plannamn ?? metaRec.title ?? 'Planbeskrivning');

  const allBlocks: DocxBlock[] = [];
  const indexedSections: PlanSection[] = [];

  for (const sec of sections) {
    const secIndices: number[] = [];
    if (sec.heading) {
      const lvl = Math.max(1, Math.min(4, sec.headingLevel ?? 2));
      secIndices.push(allBlocks.length);
      allBlocks.push({ type: 'heading', level: lvl, text: sec.heading });
    }
    const contentBlocks = splitTextIntoBlocks(sec.text);
    if (contentBlocks.length === 0 && !sec.heading) {
      secIndices.push(allBlocks.length);
      allBlocks.push({ type: 'paragraph', text: '' });
    } else {
      for (const blk of contentBlocks) {
        secIndices.push(allBlocks.length);
        allBlocks.push(blk);
      }
    }
    indexedSections.push({
      ...sec,
      blockIndices: secIndices,
    });
  }

  const baseBytes = buildUntaggedDocxBytes(title, allBlocks);
  const hasAnyTagging = indexedSections.some(
    (s) => s.temaId !== null || s.provisionLinks.length > 0,
  );
  if (!hasAnyTagging) {
    return baseBytes;
  }
  return writeTaggedDocx(baseBytes, indexedSections, meta, {
    reorganizeToStandard: false,
  });
}
