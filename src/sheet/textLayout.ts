import fontkit, { type Font as FontkitFont } from '@pdf-lib/fontkit';
import { gunzipSync } from 'fflate';
import arimoBoldGzBase64 from '../assets/fonts/Arimo-Bold.ttf.gz?base64';
import arimoBoldItalicGzBase64 from '../assets/fonts/Arimo-BoldItalic.ttf.gz?base64';
import arimoItalicGzBase64 from '../assets/fonts/Arimo-Italic.ttf.gz?base64';
import arimoRegularGzBase64 from '../assets/fonts/Arimo-Regular.ttf.gz?base64';
import {
  toSubscript,
  wrapParagraphLines,
  type TextMeasurer,
  type TextMeasureOptions,
} from '../engine';

const PT_TO_MM = 25.4 / 72.0;

export type ArimoVariant = 'regular' | 'bold' | 'italic' | 'boldItalic';

export interface ArimoFontBytes {
  readonly regular: Uint8Array;
  readonly bold: Uint8Array;
  readonly italic: Uint8Array;
  readonly boldItalic: Uint8Array;
}

export interface RichTextRun {
  readonly text: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly subscript?: boolean;
}

export interface RichTextLine {
  readonly runs: readonly RichTextRun[];
  readonly widthMm: number;
}

let cachedFontBytes: ArimoFontBytes | null = null;
const cachedFontkitFonts = new Map<ArimoVariant, FontkitFont>();

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function getArimoFontBytes(): ArimoFontBytes {
  if (cachedFontBytes) return cachedFontBytes;
  cachedFontBytes = {
    regular: gunzipSync(decodeBase64(arimoRegularGzBase64)),
    bold: gunzipSync(decodeBase64(arimoBoldGzBase64)),
    italic: gunzipSync(decodeBase64(arimoItalicGzBase64)),
    boldItalic: gunzipSync(decodeBase64(arimoBoldItalicGzBase64)),
  };
  return cachedFontBytes;
}

export function resolveArimoVariant(opts?: {
  readonly bold?: boolean;
  readonly italic?: boolean;
}): ArimoVariant {
  if (opts?.bold && opts?.italic) return 'boldItalic';
  if (opts?.bold) return 'bold';
  if (opts?.italic) return 'italic';
  return 'regular';
}

export function getFontkitFont(variant: ArimoVariant = 'regular'): FontkitFont {
  const existing = cachedFontkitFonts.get(variant);
  if (existing) return existing;
  const bytes = getArimoFontBytes()[variant];
  const parsed = fontkit.create(bytes);
  cachedFontkitFonts.set(variant, parsed);
  return parsed;
}

export function getArimoAscentDescent(variant: ArimoVariant = 'regular'): {
  readonly ascent: number;
  readonly descent: number;
} {
  const font = getFontkitFont(variant);
  return {
    ascent: font.ascent / font.unitsPerEm,
    descent: font.descent / font.unitsPerEm,
  };
}

export function sanitizePrintableText(text: string, variant: ArimoVariant = 'regular'): string {
  const font = getFontkitFont(variant);
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp === undefined || cp < 32 || cp === 127) {
      out += ' ';
      continue;
    }
    if (font.hasGlyphForCodePoint(cp)) {
      out += ch;
    } else {
      out += ' ';
    }
  }
  return out;
}

export function measureTextMm(
  text: string,
  familyOrVariant: string | { readonly bold?: boolean; readonly italic?: boolean; readonly letterSpacingPt?: number } = 'regular',
  sizePt = 10,
): number {
  if (!text) return 0;
  let variant: ArimoVariant = 'regular';
  let letterSpacingPt = 0;

  if (typeof familyOrVariant === 'string') {
    const lower = familyOrVariant.toLowerCase();
    if (lower === 'bolditalic' || (lower.includes('bold') && lower.includes('italic'))) {
      variant = 'boldItalic';
    } else if (lower === 'bold' || lower.includes('bold')) {
      variant = 'bold';
    } else if (lower === 'italic' || lower.includes('italic')) {
      variant = 'italic';
    }
  } else {
    variant = resolveArimoVariant(familyOrVariant);
    letterSpacingPt = familyOrVariant.letterSpacingPt ?? 0;
  }

  const font = getFontkitFont(variant);
  const clean = sanitizePrintableText(text, variant);
  const run = font.layout(clean);
  let totalAdvance = 0;
  for (const pos of run.positions) {
    totalAdvance += pos.xAdvance;
  }
  const baseWidthMm = (totalAdvance / font.unitsPerEm) * sizePt * PT_TO_MM;
  const charCount = Array.from(clean).length;
  const spacingMm =
    letterSpacingPt > 0 && charCount > 1 ? letterSpacingPt * PT_TO_MM * (charCount - 1) : 0;
  return baseWidthMm + spacingMm;
}

export function createFontkitTextMeasurer(): TextMeasurer {
  return {
    measureWidthMm(text: string, sizePt: number, opts?: TextMeasureOptions): number {
      return measureTextMm(
        text,
        {
          bold: opts?.bold,
          italic: opts?.italic,
          letterSpacingPt: opts?.letterSpacingPt,
        },
        sizePt,
      );
    },
  };
}

const HASH_SUB_RE = /#([0-9]+)/g;

export function parseRichRuns(
  text: string,
  opts?: { readonly bold?: boolean; readonly italic?: boolean },
): RichTextRun[] {
  const normalized = text.replace(HASH_SUB_RE, (_m, digits: string) => toSubscript(digits));
  const runs: RichTextRun[] = [];
  let buffer = '';
  let inSub = false;

  const flush = (): void => {
    if (!buffer) return;
    runs.push({
      text: buffer,
      bold: opts?.bold,
      italic: opts?.italic,
      subscript: inSub || undefined,
    });
    buffer = '';
  };

  for (const ch of normalized) {
    const cp = ch.codePointAt(0) ?? 0;
    const isSubChar = cp >= 0x2080 && cp <= 0x2089;
    if (isSubChar !== inSub) {
      flush();
      inSub = isSubChar;
    }
    buffer += ch;
  }
  flush();
  return runs.length > 0 ? runs : [{ text: '', bold: opts?.bold, italic: opts?.italic }];
}

export function wrapTextLines(
  text: string,
  maxWidthMm: number,
  sizePt: number,
  opts?: TextMeasureOptions,
  measurer: TextMeasurer = createFontkitTextMeasurer(),
): string[] {
  return wrapParagraphLines(text, maxWidthMm, sizePt, measurer, opts);
}

export function wrapRichTextLines(
  runsOrText: string | readonly RichTextRun[],
  maxWidthMm: number,
  sizePt: number,
  opts?: { readonly bold?: boolean; readonly italic?: boolean },
  measurer: TextMeasurer = createFontkitTextMeasurer(),
): RichTextLine[] {
  const inputRuns =
    typeof runsOrText === 'string' ? parseRichRuns(runsOrText, opts) : runsOrText;

  // Preserve bold/italic/subscript runs across word-wrapped lines
  interface Token {
    readonly word: string;
    readonly bold?: boolean;
    readonly italic?: boolean;
    readonly subscript?: boolean;
    readonly leadingSpace: boolean;
    readonly newline?: boolean;
  }

  const tokens: Token[] = [];
  for (const run of inputRuns) {
    const parts = run.text.replace(/\r\n/g, '\n').split('\n');
    for (let pi = 0; pi < parts.length; pi++) {
      if (pi > 0) {
        tokens.push({
          word: '',
          bold: run.bold,
          italic: run.italic,
          subscript: run.subscript,
          leadingSpace: false,
          newline: true,
        });
      }
      const seg = parts[pi];
      let idx = 0;
      while (idx < seg.length) {
        const hadSpace = /\s/.test(seg[idx]);
        while (idx < seg.length && /\s/.test(seg[idx])) idx++;
        if (idx >= seg.length) break;
        const start = idx;
        while (idx < seg.length && !/\s/.test(seg[idx])) idx++;
        tokens.push({
          word: seg.slice(start, idx),
          bold: run.bold,
          italic: run.italic,
          subscript: run.subscript,
          leadingSpace: hadSpace || tokens.length > 0 && !tokens[tokens.length - 1].newline && start === 0 ? hadSpace : false,
        });
      }
    }
  }

  const lines: RichTextLine[] = [];
  let currentRuns: RichTextRun[] = [];
  let currentWidth = 0;
  const limit = Math.max(5.0, maxWidthMm);

  const pushLine = (): void => {
    lines.push({ runs: currentRuns, widthMm: currentWidth });
    currentRuns = [];
    currentWidth = 0;
  };

  for (const tok of tokens) {
    if (tok.newline) {
      pushLine();
      continue;
    }
    const pieceText = currentRuns.length > 0 && tok.leadingSpace ? ` ${tok.word}` : tok.word;
    const pieceW = measurer.measureWidthMm(pieceText, sizePt, {
      bold: tok.bold,
      italic: tok.italic,
    });

    if (currentRuns.length > 0 && currentWidth + pieceW > limit) {
      pushLine();
      const freshW = measurer.measureWidthMm(tok.word, sizePt, {
        bold: tok.bold,
        italic: tok.italic,
      });
      currentRuns.push({
        text: tok.word,
        bold: tok.bold,
        italic: tok.italic,
        subscript: tok.subscript,
      });
      currentWidth = freshW;
    } else {
      const last = currentRuns[currentRuns.length - 1];
      if (
        last &&
        Boolean(last.bold) === Boolean(tok.bold) &&
        Boolean(last.italic) === Boolean(tok.italic) &&
        Boolean(last.subscript) === Boolean(tok.subscript)
      ) {
        currentRuns[currentRuns.length - 1] = {
          ...last,
          text: last.text + pieceText,
        };
      } else {
        currentRuns.push({
          text: pieceText,
          bold: tok.bold,
          italic: tok.italic,
          subscript: tok.subscript,
        });
      }
      currentWidth += pieceW;
    }
  }

  if (currentRuns.length > 0 || lines.length === 0) {
    lines.push({ runs: currentRuns, widthMm: currentWidth });
  }
  return lines;
}
