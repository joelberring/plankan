/**
 * CustomXML payload, relationships, content-types, and SDT builders/readers
 * for BFS 2020:8 Planbeskrivning .docx files.
 */

import { strFromU8 } from 'fflate';
import { CATALOG_ATTRIBUTION } from '../../engine/catalog';
import type {
  Bfs20208Taxonomy,
  ClassificationSource,
  PlanSection,
  ProvisionLink,
} from '../../engine/planbeskrivningTaxonomy';
import type { PlanMetadata } from '../../engine/types';
import {
  CT_NS,
  CUSTOM_XML_PROPS_CONTENT_TYPE,
  CUSTOM_XML_PROPS_REL_TYPE,
  CUSTOM_XML_REL_TYPE,
  DS_NS,
  MAX_SDT_ID,
  NGP_PB_XML_NS,
  PKG_REL_NS,
  STYLES_CONTENT_TYPE,
  type CustomXmlSectionEntry,
} from './types';
import {
  childElements,
  getAttrByLocal,
  getAttrExactOrLocal,
  getElementText,
  iterElements,
  makeElem,
  parseXml,
  serializeXml,
  setAttr,
  wTagName,
  type XmlElement,
  type XmlNode,
} from './xmlAst';

export function generateUuidV4(): string {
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

export function collectUsedWIds(root: XmlElement): Set<number> {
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

export function allocateWId(usedIds: Set<number>, preferred?: number | null): number {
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

export function allocateCustomXmlIndex(files: Record<string, Uint8Array>): {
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

export function buildCustomXmlPayload(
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

export function buildCustomXmlProps(storeGuid: string): Uint8Array {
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

export function buildCustomXmlRels(itemN: number): Uint8Array {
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

export function updateDocumentRels(existingBytes: Uint8Array | undefined, itemN: number): Uint8Array {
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

export function updateContentTypes(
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

export function buildSdtElement(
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

export function formatAlias(sec: PlanSection, tax: Bfs20208Taxonomy): string {
  if (!sec.temaId) return 'Ej klassificerad';
  const [tLbl, gLbl, sgLbl] = tax.formatLabels(sec.temaId, sec.gruppId, sec.undergruppId);
  const parts = [tLbl, gLbl, sgLbl].filter(Boolean);
  return parts.length > 0 ? parts.join(' – ') : 'Ej klassificerad';
}

export function metaToRecord(
  meta: PlanMetadata | Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  if (!meta) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (v !== null && v !== undefined && v !== '') out[k] = v;
  }
  return out;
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

export function readNgpCustomXml(files: Record<string, Uint8Array>): {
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
