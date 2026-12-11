/**
 * Untagged .docx builder, BFS 2020:8 round-trip SDT/customXml writer,
 * and draft Planbeskrivning .docx generator.
 */

import { zipSync } from 'fflate';
import {
  getBfs20208Taxonomy,
  type PlanSection,
} from '../../engine/planbeskrivningTaxonomy';
import type { PlanMetadata } from '../../engine/types';
import {
  allocateCustomXmlIndex,
  allocateWId,
  buildCustomXmlPayload,
  buildCustomXmlProps,
  buildCustomXmlRels,
  buildSdtElement,
  collectUsedWIds,
  formatAlias,
  generateUuidV4,
  metaToRecord,
  readNgpCustomXml,
  updateContentTypes,
  updateDocumentRels,
} from './customXml';
import {
  buildDefaultStylesXml,
  countUnwrappedBfsSdt,
  ensureHeadingStyles,
  extractParagraphText,
  formatWTag,
  getNgpStoreItemIds,
  isBfsSdt,
  makeParagraphElement,
  makeTableElement,
  parseWTag,
  unwrapBfsSdtElements,
} from './sdtAndStyles';
import {
  CORE_PROPS_CONTENT_TYPE,
  CORE_PROPS_REL_TYPE,
  CP_NS,
  CT_NS,
  DC_NS,
  DOCUMENT_CONTENT_TYPE,
  OFFICE_DOC_REL_TYPE,
  PKG_REL_NS,
  R_NS,
  STYLES_CONTENT_TYPE,
  STYLES_REL_TYPE,
  W_NS,
  type DocxBlock,
  type WriteTaggedDocxOptions,
} from './types';
import {
  childElements,
  cloneXmlElement,
  getAttrExactOrLocal,
  makeElem,
  openDocxArchive,
  readArchiveXml,
  resolvePrefixForNs,
  serializeXml,
  type XmlElement,
  type XmlNode,
} from './xmlAst';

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

      const kCount = countUnwrappedBfsSdt(ch, ngpStoreIds);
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
