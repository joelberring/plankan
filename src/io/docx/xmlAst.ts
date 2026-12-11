/**
 * Pure TypeScript namespace-preserving XML AST parser, serializer, AST helpers,
 * and .docx ZIP archive helpers (using `fflate` only, zero DOMParser/XMLSerializer).
 */

import { strFromU8, strToU8, unzipSync } from 'fflate';
import { XML_DECLARATION, XML_NS } from './types';

export interface XmlAttr {
  qname: string;
  value: string;
}

export interface XmlElement {
  readonly kind: 'element';
  readonly qname: string;
  readonly prefix: string;
  readonly localName: string;
  attrs: XmlAttr[];
  children: XmlNode[];
  nsUri: string | null;
}

export type XmlNode =
  | XmlElement
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'cdata'; readonly text: string }
  | { readonly kind: 'comment'; readonly text: string }
  | { readonly kind: 'pi'; readonly target: string; readonly data: string };

export function splitQName(qname: string): { prefix: string; localName: string } {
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

export function parseXml(xmlInput: string): XmlElement {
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

export function serializeXml(root: XmlElement): Uint8Array {
  const chunks: string[] = [XML_DECLARATION];
  serializeElementToChunks(root, chunks);
  return strToU8(chunks.join(''));
}

export function makeElem(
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

export function cloneXmlElement(el: XmlElement): XmlElement {
  return cloneXmlNode(el) as XmlElement;
}

export function childElements(el: XmlElement): XmlElement[] {
  const out: XmlElement[] = [];
  for (const ch of el.children) {
    if (ch.kind === 'element') out.push(ch);
  }
  return out;
}

export function* iterElements(el: XmlElement): IterableIterator<XmlElement> {
  yield el;
  for (const ch of el.children) {
    if (ch.kind === 'element') {
      yield* iterElements(ch);
    }
  }
}

export function getElementText(el: XmlElement): string {
  const parts: string[] = [];
  for (const ch of el.children) {
    if (ch.kind === 'text' || ch.kind === 'cdata') {
      parts.push(ch.text);
    }
  }
  return parts.join('');
}

export function getAttrByLocal(el: XmlElement, local: string): string | null {
  for (const attr of el.attrs) {
    const { localName } = splitQName(attr.qname);
    if (localName === local) return attr.value;
  }
  return null;
}

export function getAttrExactOrLocal(
  el: XmlElement,
  preferredPrefix: string,
  local: string,
): string | null {
  const exact = preferredPrefix ? `${preferredPrefix}:${local}` : local;
  for (const attr of el.attrs) {
    if (attr.qname === exact) return attr.value;
  }
  return getAttrByLocal(el, local);
}

export function setAttr(el: XmlElement, qname: string, value: string): void {
  const existing = el.attrs.find((a) => a.qname === qname);
  if (existing) {
    existing.value = value;
  } else {
    el.attrs.push({ qname, value });
  }
}

export function resolvePrefixForNs(root: XmlElement, targetNs: string, fallback: string): string {
  for (const attr of root.attrs) {
    if (attr.qname.startsWith('xmlns:') && attr.value === targetNs) {
      return attr.qname.slice(6);
    }
  }
  return fallback;
}

export function wTagName(wPrefix: string, local: string): string {
  return wPrefix ? `${wPrefix}:${local}` : local;
}

export function openDocxArchive(bytes: Uint8Array): Record<string, Uint8Array> {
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

export function readArchiveXml(files: Record<string, Uint8Array>, partName: string): XmlElement {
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
