import { PDFDocument } from 'pdf-lib';
import {
  pageDimensionsMm,
  type PlanProject,
  type SectionProfile,
} from '../../engine';
import { CanvasBackend } from '../../render/canvasBackend';
import { embedArimoFontSet, PdfBackend, PT_PER_MM } from '../../render/pdfBackend';
import { renderSectionSheetToPainter } from './renderSheet';
import { SvgBackend } from './svgBackend';
import {
  ILLUSTRATIVE_DISCLAIMER,
  LEGAL_SOURCE_TEXT,
  type SectionRenderOptions,
} from './types';

export function renderSectionCanvas(
  canvas: HTMLCanvasElement,
  profile: SectionProfile,
  options: SectionRenderOptions = {},
): void {
  const pageFormat = options.pageFormat ?? 'A3';
  const orientation = options.orientation ?? 'landscape';
  const [pageW, pageH] = pageDimensionsMm({ pageFormat, orientation });
  const pxPerMm = options.pxPerMm ?? 3.2;
  canvas.width = Math.max(120, Math.round(pageW * pxPerMm));
  canvas.height = Math.max(90, Math.round(pageH * pxPerMm));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const backend = new CanvasBackend(ctx, pxPerMm);
  renderSectionSheetToPainter(backend, profile, options);
}

export function exportSectionSvg(
  profile: SectionProfile,
  options: SectionRenderOptions = {},
): string {
  const pageFormat = options.pageFormat ?? 'A3';
  const orientation = options.orientation ?? 'landscape';
  const [pageW, pageH] = pageDimensionsMm({ pageFormat, orientation });
  const backend = new SvgBackend(pageW, pageH);
  renderSectionSheetToPainter(backend, profile, options);
  return backend.toSvgString();
}

export function exportSectionPngBytes(
  profile: SectionProfile,
  options: SectionRenderOptions = {},
): Uint8Array {
  const canvas = document.createElement('canvas');
  renderSectionCanvas(canvas, profile, options);
  const dataUrl = canvas.toDataURL('image/png');
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export async function exportSectionPdfBytes(
  profile: SectionProfile,
  project?: PlanProject | null,
  options: SectionRenderOptions = {},
): Promise<Uint8Array> {
  const merged: SectionRenderOptions = project !== undefined ? { ...options, project } : options;
  const mode = merged.mode ?? profile.mode;
  const pageFormat = merged.pageFormat ?? 'A3';
  const orientation = merged.orientation ?? 'landscape';
  const [pageW, pageH] = pageDimensionsMm({ pageFormat, orientation });

  const doc = await PDFDocument.create({ updateMetadata: false });
  const now = new Date();
  const planName = merged.project?.metadata?.plannamn || 'Detaljplan';
  doc.setTitle(`${planName} — Sektion ${profile.line.label}`);
  doc.setProducer('Planverktyget (pdf-lib)');
  doc.setCreator('Planverktyget');
  doc.setSubject(
    mode === 'illustrative'
      ? `Sektion ${profile.line.label}, ${ILLUSTRATIVE_DISCLAIMER}`
      : `Sektion ${profile.line.label}. ${LEGAL_SOURCE_TEXT}`,
  );
  doc.setCreationDate(now);
  doc.setModificationDate(now);

  const page = doc.addPage([pageW * PT_PER_MM, pageH * PT_PER_MM]);
  const fonts = await embedArimoFontSet(doc, page);
  const backend = new PdfBackend(doc, page, fonts, pageH);

  renderSectionSheetToPainter(backend, profile, merged);
  backend.flush();
  return doc.save();
}
