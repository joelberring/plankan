/**
 * Shared types and OOXML constants for BFS 2020:8 Planbeskrivning .docx reader/writer.
 *
 * Källa: Boverket, Planbestämmelsekatalogen
 */

import type {
  Bfs20208Taxonomy,
  ClassificationSource,
  PlanSection,
  ProvisionLink,
} from '../../engine/planbeskrivningTaxonomy';

export const NGP_PB_XML_NS = 'http://plankarta.se/ns/bfs2020_8/planbeskrivning/v2';

export const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
export const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const XML_NS = 'http://www.w3.org/XML/1998/namespace';
export const CT_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';
export const PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
export const DS_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/customXml';
export const CP_NS = 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties';
export const DC_NS = 'http://purl.org/dc/elements/1.1/';

export const CUSTOM_XML_REL_TYPE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml';
export const CUSTOM_XML_PROPS_REL_TYPE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXmlProps';
export const OFFICE_DOC_REL_TYPE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument';
export const STYLES_REL_TYPE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles';
export const CORE_PROPS_REL_TYPE =
  'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties';

export const CUSTOM_XML_PROPS_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.customXmlProperties+xml';
export const DOCUMENT_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
export const STYLES_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml';
export const CORE_PROPS_CONTENT_TYPE =
  'application/vnd.openxmlformats-package.core-properties+xml';

export const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const MAX_SDT_ID = 2147483647;

export const HEADING_STYLE_RE = /^(?:heading|rubrik)\s*(\d+)$/i;
export const NUMBERED_H3_RE = /^\d+\.\d+\.\d+\b/;
export const NUMBERED_H2_RE = /^\d+\.\d+\b/;
export const NUMBERED_H1_RE = /^\d+\.?\s+\S/;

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

export interface CustomXmlSectionEntry {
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
