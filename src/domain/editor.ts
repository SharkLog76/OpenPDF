/**
 * Pure Domain models for full PDF editing, existing text modification, whiteout/redaction,
 * annotations, forms, watermarks, headers/footers, links, crop, and page operations.
 */
import type { DisplayRotation } from './viewer.ts';

export interface NormalizedRect {
  /** Left edge in [0..1] relative to page width */
  readonly x: number;
  /** Top edge in [0..1] relative to page height */
  readonly y: number;
  /** Width in [0..1] relative to page width */
  readonly width: number;
  /** Height in [0..1] relative to page height */
  readonly height: number;
}

export interface PdfPointRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Converts normalized top-left UI coordinates [0..1] to PDF bottom-left points (1/72").
 */
export function normalizedRectToPdfPoints(
  rect: NormalizedRect,
  pageWidthPt: number,
  pageHeightPt: number
): PdfPointRect {
  const width = Math.max(1, rect.width * pageWidthPt);
  const height = Math.max(1, rect.height * pageHeightPt);
  const x = rect.x * pageWidthPt;
  const y = pageHeightPt - rect.y * pageHeightPt - height;
  return { x, y, width, height };
}

export type PdfStandardFamily = 'Helvetica' | 'TimesRoman' | 'Courier';
export type TextAlign = 'left' | 'center' | 'right';
export type SystemFontBytesResolver = (
  family: string,
  bold: boolean,
  italic: boolean
) => Promise<Uint8Array | null>;

const PDF_FONT_ALIAS_MAP: Record<string, string> = {
  TimesNewRoman: 'Times New Roman',
  CourierNew: 'Courier New',
  SegoeUI: 'Segoe UI',
  ComicSansMS: 'Comic Sans MS',
  TrebuchetMS: 'Trebuchet MS',
  HelveticaNeue: 'Helvetica Neue',
  ArialMT: 'Arial',
  LiberationSans: 'Arial',
  LiberationSerif: 'Times New Roman',
  LiberationMono: 'Courier New',
  NimbusSans: 'Arial',
  NimbusRoman: 'Times New Roman',
  NimbusMono: 'Courier New',
  DejaVuSans: 'DejaVu Sans',
  DejaVuSerif: 'DejaVu Serif',
  DejaVuSansMono: 'DejaVu Sans Mono',
  NotoSans: 'Noto Sans',
  NotoSerif: 'Noto Serif',
  SegoePrint: 'Segoe Print',
  SegoeScript: 'Segoe Script',
  LucidaConsole: 'Lucida Console',
  LucidaSans: 'Lucida Sans',
  BookAntiqua: 'Book Antiqua',
  CenturyGothic: 'Century Gothic',
  FranklinGothic: 'Franklin Gothic',
};

/**
 * Single canonical normalizer for PDF font names (strips 6-letter subset tags,
 * PostScript/style suffixes like `-BoldMT`/`PSMT`/`PS`, and expands CamelCase families).
 */
export function normalizePdfFontName(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmedRaw = raw.trim().replace(/^[A-Z]{6}\+/, '');
  if (!trimmedRaw || /^g_d\d+_f\d+$/i.test(trimmedRaw)) {
    return undefined;
  }
  let cleaned = trimmedRaw.replace(/_/g, ' ').trim();

  let prev = '';
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned
      .replace(
        /[-,](?:BoldItalic|BoldOblique|Bold|Italic|Oblique|Regular|Roman|Medium|SemiBold|Semibold|DemiBold|ExtraBold|Black|Light|Thin|Book|Normal|MT|PSMT|PS)$/i,
        ''
      )
      .replace(/(?:PSMT|PS|MT)$/, '')
      .replace(/[-,]?(?:BoldItalic|BoldOblique|Bold|Italic|Oblique)$/, '')
      .replace(/[-,\s]+$/, '')
      .trim();
  }

  if (!cleaned) return undefined;

  const compact = cleaned.replace(/\s+/g, '');
  const mapped = PDF_FONT_ALIAS_MAP[compact];
  if (mapped) return mapped;

  if (!cleaned.includes(' ') && /^[A-Za-z]+$/.test(cleaned)) {
    return cleaned.replace(/([a-z])([A-Z])/g, '$1 $2');
  }
  return cleaned;
}

/**
 * Resolves a normalized Office font family name for Word (.docx) and PowerPoint (.pptx).
 */
export function resolveOfficeFontFamily(family?: string): string {
  if (!family) return 'Arial';
  const normalized = normalizePdfFontName(family) ?? family.trim();
  const lower = normalized.toLowerCase();
  if (lower === 'helvetica') return 'Arial';
  if (lower === 'timesroman') return 'Times New Roman';
  if (lower === 'courier') return 'Courier New';
  if (lower.includes('times') || lower.includes('serif')) return 'Times New Roman';
  if (lower.includes('courier') || lower.includes('mono')) return 'Courier New';
  return normalized || 'Arial';
}

export function buildCssFontStack(
  loadedFontFaceName: string | undefined,
  originalFontName: string | undefined,
  fallbackFamily: PdfStandardFamily
): string {
  const parts: string[] = [];
  const pushSafe = (name: string | undefined) => {
    if (!name) return;
    const clean = name.replace(/["\\]/g, '').trim();
    if (!clean) return;
    const quoted = `"${clean}"`;
    if (!parts.includes(quoted)) parts.push(quoted);
  };

  // Prefer the real system/normalized font family FIRST so newly typed characters in
  // `<textarea>` use full Unicode glyph coverage rather than subsetted PDF `@font-face` fonts.
  const normalizedOriginal = normalizePdfFontName(originalFontName);
  pushSafe(normalizedOriginal);

  switch (fallbackFamily) {
    case 'TimesRoman':
      parts.push("'Times New Roman'", 'Times', 'serif');
      break;
    case 'Courier':
      parts.push("'Courier New'", 'Courier', 'monospace');
      break;
    case 'Helvetica':
    default:
      parts.push('Arial', 'Helvetica', 'sans-serif');
      break;
  }

  if (!normalizedOriginal) {
    // Keep loaded synthetic face only as a trailing fallback when no real font name existed
    pushSafe(loadedFontFaceName);
  }
  return parts.join(', ');
}

export type AnnotationKind = 'highlight' | 'underline' | 'strikeout' | 'rect' | 'ellipse' | 'note' | 'freehand';

export interface TextOverlayItem {
  readonly id: string;
  readonly pageIndex: number;
  readonly rect: NormalizedRect;
  readonly text: string;
  readonly fontSizePt: number;
  readonly colorHex: string;
  readonly fontFamily: PdfStandardFamily;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly align?: TextAlign;
}

export interface RawTextRun {
  readonly text: string;
  readonly leftPt: number;
  readonly topPt: number;
  readonly baselineYPt: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly fontSizePt: number;
  readonly fontFamily: PdfStandardFamily;
  readonly originalFontName?: string;
  readonly loadedFontFaceName?: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly colorHex?: string;
  readonly isOcr?: boolean;
}

export interface ExistingTextBlock {
  readonly id: string;
  readonly sourcePageIndex: number;
  readonly rect: NormalizedRect;
  readonly text: string;
  readonly fontSizePt: number;
  readonly fontFamily: PdfStandardFamily;
  readonly originalFontName?: string;
  readonly loadedFontFaceName?: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly align?: TextAlign;
  readonly lineHeightRatio?: number;
  readonly textColorHex: string;
  readonly backgroundHex: string;
  readonly isOcr?: boolean;
}

export interface ExistingTextEdit {
  readonly key: string; // `${pageUid}:${blockId}`
  readonly pageUid: string;
  readonly blockId: string;
  readonly originalRect: NormalizedRect;
  readonly currentRect: NormalizedRect;
  readonly originalText: string;
  readonly currentText: string;
  readonly fontSizePt: number;
  readonly fontFamily: PdfStandardFamily;
  readonly originalFontName?: string;
  readonly loadedFontFaceName?: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly align?: TextAlign;
  readonly lineHeightRatio?: number;
  readonly colorHex: string;
  readonly backgroundHex: string;
  readonly deleted: boolean;
  readonly isOcr?: boolean;
  readonly styleModified?: boolean;
}

export function isExistingTextEditModified(edit: ExistingTextEdit): boolean {
  if (edit.deleted || edit.styleModified) return true;
  if (edit.currentText !== edit.originalText) return true;
  const eps = 0.001;
  return (
    Math.abs(edit.currentRect.x - edit.originalRect.x) > eps ||
    Math.abs(edit.currentRect.y - edit.originalRect.y) > eps ||
    Math.abs(edit.currentRect.width - edit.originalRect.width) > eps ||
    Math.abs(edit.currentRect.height - edit.originalRect.height) > eps
  );
}

/**
 * Pure deterministic algorithm that groups raw PDF text runs into editable lines/paragraphs
 * without merging separate columns or table cells.
 */
export function groupTextRunsIntoBlocks(
  runs: readonly RawTextRun[],
  sourcePageIndex: number,
  pageWidthPt: number,
  pageHeightPt: number
): ExistingTextBlock[] {
  const validRuns = runs.filter((r) => r.text.trim().length > 0);
  if (validRuns.length === 0 || pageWidthPt <= 0 || pageHeightPt <= 0) return [];

  const sorted = [...validRuns].sort((a, b) => {
    const dy = a.baselineYPt - b.baselineYPt;
    if (Math.abs(dy) > Math.max(2, Math.min(a.fontSizePt, b.fontSizePt) * 0.35)) {
      return dy;
    }
    return a.leftPt - b.leftPt;
  });

  interface LineGroup {
    runs: RawTextRun[];
    leftPt: number;
    rightPt: number;
    topPt: number;
    bottomPt: number;
    baselineYPt: number;
    fontSizePt: number;
    fontFamily: PdfStandardFamily;
    originalFontName?: string;
    loadedFontFaceName?: string;
    bold: boolean;
    italic: boolean;
    colorHex?: string;
    isOcr?: boolean;
    text: string;
    lineLefts: number[];
    lineRights: number[];
    lineBaselines: number[];
  }

  const lines: LineGroup[] = [];
  for (const run of sorted) {
    const last = lines[lines.length - 1];
    const sameBaseline =
      last &&
      Math.abs(run.baselineYPt - last.baselineYPt) <= Math.max(2.5, Math.min(run.fontSizePt, last.fontSizePt) * 0.4) &&
      Math.abs(run.fontSizePt - last.fontSizePt) <= 2.5;
    const horizontalGap = last ? run.leftPt - last.rightPt : 9999;

    // Do not merge widely separated table columns on the same line
    if (sameBaseline && horizontalGap < run.fontSizePt * 2.5) {
      const needsSpace = horizontalGap > run.fontSizePt * 0.16 && !last.text.endsWith(' ') && !run.text.startsWith(' ');
      last.runs.push(run);
      last.text = last.text + (needsSpace ? ' ' : '') + run.text;
      last.rightPt = Math.max(last.rightPt, run.leftPt + run.widthPt);
      last.leftPt = Math.min(last.leftPt, run.leftPt);
      last.topPt = Math.min(last.topPt, run.topPt);
      last.bottomPt = Math.max(last.bottomPt, run.topPt + run.heightPt);
      last.lineLefts[0] = last.leftPt;
      last.lineRights[0] = last.rightPt;
    } else {
      lines.push({
        runs: [run],
        leftPt: run.leftPt,
        rightPt: run.leftPt + run.widthPt,
        topPt: run.topPt,
        bottomPt: run.topPt + run.heightPt,
        baselineYPt: run.baselineYPt,
        fontSizePt: run.fontSizePt,
        fontFamily: run.fontFamily,
        originalFontName: run.originalFontName,
        loadedFontFaceName: run.loadedFontFaceName,
        bold: run.bold,
        italic: run.italic,
        colorHex: run.colorHex,
        isOcr: run.isOcr,
        text: run.text,
        lineLefts: [run.leftPt],
        lineRights: [run.leftPt + run.widthPt],
        lineBaselines: [run.baselineYPt],
      });
    }
  }

  // Merge consecutive lines into cohesive paragraph blocks when alignment & font properties match
  const paragraphs: LineGroup[] = [];
  for (const line of lines) {
    const prev = paragraphs[paragraphs.length - 1];
    const verticalGap = prev ? line.topPt - prev.bottomPt : 9999;
    const prevLastLeft = prev ? prev.lineLefts[prev.lineLefts.length - 1] : 0;
    const prevLastRight = prev ? prev.lineRights[prev.lineRights.length - 1] : 0;
    const prevCenter = (prevLastLeft + prevLastRight) / 2;
    const lineCenter = (line.leftPt + line.rightPt) / 2;
    const sameHorizontalAlignment =
      Math.abs(line.leftPt - prevLastLeft) <= 10 ||
      Math.abs(lineCenter - prevCenter) <= 8 ||
      Math.abs(line.rightPt - prevLastRight) <= 8;
    const sameFontName =
      !line.originalFontName ||
      !prev?.originalFontName ||
      line.originalFontName === prev.originalFontName;
    const canMergeParagraph =
      prev &&
      sameHorizontalAlignment &&
      Math.abs(line.fontSizePt - prev.fontSizePt) <= 1 &&
      line.fontFamily === prev.fontFamily &&
      sameFontName &&
      line.bold === prev.bold &&
      line.italic === prev.italic &&
      verticalGap >= -2 &&
      verticalGap <= line.fontSizePt * 0.85 &&
      !prev.text.trimEnd().endsWith(':') &&
      !/^[-•*\d+[.)]/.test(line.text.trimStart());

    if (canMergeParagraph) {
      prev.text = `${prev.text}\n${line.text}`;
      prev.leftPt = Math.min(prev.leftPt, line.leftPt);
      prev.rightPt = Math.max(prev.rightPt, line.rightPt);
      prev.topPt = Math.min(prev.topPt, line.topPt);
      prev.bottomPt = Math.max(prev.bottomPt, line.bottomPt);
      prev.lineLefts.push(line.leftPt);
      prev.lineRights.push(line.rightPt);
      prev.lineBaselines.push(line.baselineYPt);
    } else {
      paragraphs.push({
        ...line,
        lineLefts: [...line.lineLefts],
        lineRights: [...line.lineRights],
        lineBaselines: [...line.lineBaselines],
      });
    }
  }

  const padPt = 1;
  return paragraphs.map((p, idx) => {
    const xPt = Math.max(0, p.leftPt - padPt);
    const yPt = Math.max(0, p.topPt - padPt);
    const wPt = Math.min(pageWidthPt - xPt, Math.max(12, p.rightPt - p.leftPt + padPt * 2));
    const hPt = Math.min(pageHeightPt - yPt, Math.max(10, p.bottomPt - p.topPt + padPt * 2));

    let lineHeightRatio = 1.2;
    if (p.lineBaselines.length >= 2) {
      const deltas: number[] = [];
      for (let li = 1; li < p.lineBaselines.length; li++) {
        const d = p.lineBaselines[li] - p.lineBaselines[li - 1];
        if (d > p.fontSizePt * 0.8 && d < p.fontSizePt * 2.4) {
          deltas.push(d / Math.max(1, p.fontSizePt));
        }
      }
      if (deltas.length > 0) {
        const avg = deltas.reduce((s, v) => s + v, 0) / deltas.length;
        lineHeightRatio = Math.round(Math.min(2.0, Math.max(1.0, avg)) * 100) / 100;
      }
    }

    let align: TextAlign = 'left';
    if (p.lineLefts.length >= 2) {
      const leftSpread = Math.max(...p.lineLefts) - Math.min(...p.lineLefts);
      const rightSpread = Math.max(...p.lineRights) - Math.min(...p.lineRights);
      const centers = p.lineLefts.map((l, ci) => (l + p.lineRights[ci]) / 2);
      const centerSpread = Math.max(...centers) - Math.min(...centers);
      if (centerSpread < leftSpread * 0.5 && centerSpread <= 6) {
        align = 'center';
      } else if (rightSpread < leftSpread * 0.5 && rightSpread <= 6) {
        align = 'right';
      }
    }

    return {
      id: `blk-${sourcePageIndex}-${idx}`,
      sourcePageIndex,
      rect: {
        x: xPt / pageWidthPt,
        y: yPt / pageHeightPt,
        width: wPt / pageWidthPt,
        height: hPt / pageHeightPt,
      },
      text: p.text,
      fontSizePt: Math.round(p.fontSizePt * 10) / 10,
      fontFamily: p.fontFamily,
      originalFontName: p.originalFontName,
      loadedFontFaceName: p.loadedFontFaceName,
      bold: p.bold,
      italic: p.italic,
      align,
      lineHeightRatio,
      textColorHex: p.colorHex ?? '#0f172a',
      backgroundHex: '#ffffff',
      isOcr: p.isOcr,
    };
  });
}

export interface AnnotationOverlayItem {
  readonly id: string;
  readonly pageIndex: number;
  readonly kind: AnnotationKind;
  readonly rect: NormalizedRect;
  readonly colorHex: string;
  readonly opacity: number;
  readonly strokeWidthPt: number;
  readonly noteText?: string;
  /** Normalized [0..1] points for freehand stroke */
  readonly points?: readonly { readonly x: number; readonly y: number }[];
}

export interface ImageOverlayItem {
  readonly id: string;
  readonly pageIndex: number;
  readonly rect: NormalizedRect;
  readonly imageBytes: Uint8Array;
  readonly mimeType: 'image/png' | 'image/jpeg';
  readonly label: string;
}

export interface WhiteoutRectItem {
  readonly id: string;
  readonly pageIndex: number;
  readonly rect: NormalizedRect;
  readonly fillHex: string;
  readonly mode: 'whiteout' | 'redact';
}

export interface LinkAnnotationItem {
  readonly id: string;
  readonly pageIndex: number;
  readonly rect: NormalizedRect;
  readonly url: string;
}

export interface CreatedFormFieldItem {
  readonly id: string;
  readonly pageIndex: number;
  readonly rect: NormalizedRect;
  readonly fieldName: string;
  readonly kind: 'text' | 'checkbox';
  readonly defaultValue: string | boolean;
}

export interface WatermarkConfig {
  readonly enabled: boolean;
  readonly text: string;
  readonly fontSizePt: number;
  readonly colorHex: string;
  readonly opacity: number;
  readonly angleDeg: number;
}

export interface HeaderFooterConfig {
  readonly enabled: boolean;
  readonly headerLeft: string;
  readonly headerCenter: string;
  readonly headerRight: string;
  readonly footerLeft: string;
  readonly footerCenter: string;
  readonly footerRight: string;
  readonly fontSizePt: number;
  readonly colorHex: string;
}

export interface PageCropConfig {
  readonly enabled: boolean;
  readonly marginTopPt: number;
  readonly marginRightPt: number;
  readonly marginBottomPt: number;
  readonly marginLeftPt: number;
}

export interface PageBackgroundConfig {
  readonly enabled: boolean;
  readonly colorHex: string;
}

export interface AcroFormFieldDescriptor {
  readonly name: string;
  readonly kind: 'text' | 'checkbox' | 'radio' | 'dropdown' | 'unknown';
  readonly value: string | boolean;
  readonly options?: readonly string[];
  readonly readOnly: boolean;
}

export interface PageTransformState {
  /** Unique stable ID tracking the original, duplicated, or blank page across reorders */
  readonly uid: string;
  /** 'source' refers to a page in the opened source PDF; 'blank' is a newly inserted blank page */
  readonly kind?: 'source' | 'blank';
  /** 0-based index in the current source document */
  readonly sourceDocIndex: number;
  /** 0-based page index inside that source document (-1 for blank pages) */
  readonly sourcePageIndex: number;
  /** Additional permanent rotation applied in editor */
  readonly addedRotation: DisplayRotation;
  /** Page dimensions in PDF points for blank pages */
  readonly blankSizePt?: { readonly widthPt: number; readonly heightPt: number };
}

export type EditCommand =
  | { readonly type: 'ADD_TEXT'; readonly item: TextOverlayItem }
  | { readonly type: 'UPDATE_TEXT'; readonly id: string; readonly previous: TextOverlayItem; readonly next: TextOverlayItem }
  | { readonly type: 'DELETE_TEXT'; readonly item: TextOverlayItem }
  | { readonly type: 'UPSERT_EXISTING_TEXT_EDIT'; readonly previous: ExistingTextEdit | null; readonly next: ExistingTextEdit }
  | { readonly type: 'ADD_ANNOTATION'; readonly item: AnnotationOverlayItem }
  | { readonly type: 'DELETE_ANNOTATION'; readonly item: AnnotationOverlayItem }
  | { readonly type: 'INSERT_IMAGE'; readonly item: ImageOverlayItem }
  | { readonly type: 'UPDATE_IMAGE_RECT'; readonly id: string; readonly previousRect: NormalizedRect; readonly nextRect: NormalizedRect }
  | { readonly type: 'DELETE_IMAGE'; readonly item: ImageOverlayItem }
  | { readonly type: 'ADD_WHITEOUT'; readonly item: WhiteoutRectItem }
  | { readonly type: 'DELETE_WHITEOUT'; readonly item: WhiteoutRectItem }
  | { readonly type: 'ADD_LINK'; readonly item: LinkAnnotationItem }
  | { readonly type: 'DELETE_LINK'; readonly item: LinkAnnotationItem }
  | { readonly type: 'CREATE_FORM_FIELD'; readonly item: CreatedFormFieldItem }
  | { readonly type: 'DELETE_FORM_FIELD'; readonly item: CreatedFormFieldItem }
  | { readonly type: 'SET_WATERMARK'; readonly previous: WatermarkConfig | null; readonly next: WatermarkConfig | null }
  | { readonly type: 'SET_HEADER_FOOTER'; readonly previous: HeaderFooterConfig | null; readonly next: HeaderFooterConfig | null }
  | { readonly type: 'SET_PAGE_CROP'; readonly previous: PageCropConfig | null; readonly next: PageCropConfig | null }
  | { readonly type: 'SET_PAGE_BACKGROUND'; readonly previous: PageBackgroundConfig | null; readonly next: PageBackgroundConfig | null }
  | { readonly type: 'ROTATE_PAGE'; readonly pageUid: string; readonly delta: DisplayRotation }
  | { readonly type: 'DELETE_PAGE'; readonly pageUid: string; readonly removedIndex: number; readonly snapshot: PageTransformState }
  | { readonly type: 'DUPLICATE_PAGE'; readonly afterPageUid: string; readonly created: PageTransformState }
  | { readonly type: 'INSERT_BLANK_PAGE'; readonly insertAtIndex: number; readonly created: PageTransformState }
  | { readonly type: 'REORDER_PAGES'; readonly previousOrder: readonly PageTransformState[]; readonly nextOrder: readonly PageTransformState[] }
  | { readonly type: 'SET_FORM_FIELD'; readonly fieldName: string; readonly previousValue: string | boolean; readonly nextValue: string | boolean };

export interface EditorDocumentState {
  readonly pages: readonly PageTransformState[];
  readonly texts: readonly TextOverlayItem[];
  readonly existingTextEdits: Readonly<Record<string, ExistingTextEdit>>;
  readonly annotations: readonly AnnotationOverlayItem[];
  readonly images: readonly ImageOverlayItem[];
  readonly whiteouts: readonly WhiteoutRectItem[];
  readonly links: readonly LinkAnnotationItem[];
  readonly createdFormFields: readonly CreatedFormFieldItem[];
  readonly watermark: WatermarkConfig | null;
  readonly headerFooter: HeaderFooterConfig | null;
  readonly pageCrop: PageCropConfig | null;
  readonly pageBackground: PageBackgroundConfig | null;
  readonly formValues: Readonly<Record<string, string | boolean>>;
}
