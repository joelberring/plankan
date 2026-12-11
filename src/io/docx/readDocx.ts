/**
 * Untagged and BFS 2020:8 tagged .docx readers.
 */

import type { PlanSection, ProvisionLink } from '../../engine/planbeskrivningTaxonomy';
import { readNgpCustomXml } from './customXml';
import {
  countUnwrappedBfsSdt,
  detectHeading,
  extractBlockTextAndTableFlag,
  getNgpStoreItemIds,
  isBfsSdt,
  loadStyleHeadingMap,
  parseWTag,
  readCoreTitle,
  unwrapBfsSdtElements,
} from './sdtAndStyles';
import type { CustomXmlSectionEntry, ParsedDocx } from './types';
import {
  childElements,
  getAttrExactOrLocal,
  openDocxArchive,
  readArchiveXml,
  type XmlElement,
} from './xmlAst';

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

  for (const ch of childElements(body)) {
    if (isBfsSdt(ch, ngpStoreIds)) {
      const kCount = countUnwrappedBfsSdt(ch, ngpStoreIds);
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
