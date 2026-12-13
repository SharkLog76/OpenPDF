/**
 * Local Offline OCR Provider powered by `tesseract.js`.
 * Serves worker, core WASM, and `fra+eng` traineddata strictly from local same-origin `/ocr/` assets
 * (zero remote CDN calls, compatible with Tauri WebView2 CSP `'self'`).
 */
import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';
import type { PdfStandardFamily, RawTextRun } from '../../domain/editor.ts';

export interface OcrAssetPaths {
  readonly workerPath: string;
  readonly corePath: string;
  readonly langPath: string;
}

function isNodeProcess(): boolean {
  return (
    typeof process === 'object' &&
    process !== null &&
    Object.prototype.toString.call(process) === '[object process]'
  );
}

export function resolveOcrAssetPaths(): OcrAssetPaths | undefined {
  if (isNodeProcess()) {
    const cwd = typeof process.cwd === 'function' ? process.cwd().replace(/\\/g, '/').replace(/\/+$/, '') : '';
    if (!cwd) return undefined;
    return {
      workerPath: `${cwd}/node_modules/tesseract.js/src/worker-script/node/index.js`,
      corePath: `${cwd}/node_modules/tesseract.js-core/`,
      langPath: `${cwd}/node_modules/@tesseract.js-data/fra/4.0.0_best_int/`,
    };
  }

  if (typeof window === 'undefined') return undefined;
  try {
    const baseHref = typeof document !== 'undefined' && document.baseURI ? document.baseURI : window.location.href;
    const envBase = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
    const appBase = new URL(envBase, baseHref).href;
    return {
      workerPath: new URL('ocr/worker.min.js', appBase).href,
      corePath: new URL('ocr/core/', appBase).href,
      langPath: new URL('ocr/lang/', appBase).href,
    };
  } catch {
    return undefined;
  }
}

export interface OcrWordBox {
  readonly text: string;
  readonly bbox: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
  readonly confidence: number;
  readonly fontSizePt?: number;
  readonly isBold?: boolean;
  readonly isItalic?: boolean;
  readonly isSerif?: boolean;
  readonly isMonospace?: boolean;
}

/**
 * Pure converter from OCR word boxes (pixel coordinates on rendered page) to PDF point RawTextRun[].
 */
export function convertOcrWordsToTextRuns(
  words: readonly OcrWordBox[],
  canvasWidthPx: number,
  canvasHeightPx: number,
  pageWidthPt: number,
  pageHeightPt: number
): RawTextRun[] {
  if (canvasWidthPx <= 0 || canvasHeightPx <= 0 || pageWidthPt <= 0 || pageHeightPt <= 0) {
    return [];
  }
  const scaleX = pageWidthPt / canvasWidthPx;
  const scaleY = pageHeightPt / canvasHeightPx;
  const runs: RawTextRun[] = [];

  for (const w of words) {
    const clean = w.text.trim();
    if (!clean || w.confidence < 35) continue;

    const leftPt = Math.max(0, w.bbox.x0 * scaleX);
    const topPt = Math.max(0, w.bbox.y0 * scaleY);
    const widthPt = Math.max(2, (w.bbox.x1 - w.bbox.x0) * scaleX);
    const heightPt = Math.max(6, (w.bbox.y1 - w.bbox.y0) * scaleY);
    const fontSizePt = Math.min(48, Math.max(6, w.fontSizePt ?? heightPt * 0.78));
    const baselineYPt = topPt + heightPt * 0.85;

    let fontFamily: PdfStandardFamily = 'Helvetica';
    if (w.isMonospace) fontFamily = 'Courier';
    else if (w.isSerif) fontFamily = 'TimesRoman';

    runs.push({
      text: clean,
      leftPt,
      topPt,
      baselineYPt,
      widthPt,
      heightPt,
      fontSizePt,
      fontFamily,
      bold: Boolean(w.isBold),
      italic: Boolean(w.isItalic),
      isOcr: true,
    });
  }

  return runs;
}

let sharedWorkerPromise: Promise<Worker> | null = null;

async function getSharedOcrWorker(): Promise<Worker> {
  if (sharedWorkerPromise) return sharedWorkerPromise;

  const paths = resolveOcrAssetPaths();
  sharedWorkerPromise = (async () => {
    const worker = await createWorker(['fra', 'eng'], OEM.LSTM_ONLY, {
      workerBlobURL: false,
      ...(paths
        ? {
            workerPath: paths.workerPath,
            corePath: paths.corePath,
            langPath: paths.langPath,
          }
        : {}),
      cacheMethod: 'write',
    });
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.AUTO,
      preserve_interword_spaces: '1',
    });
    return worker;
  })().catch((err) => {
    sharedWorkerPromise = null;
    throw err;
  });

  return sharedWorkerPromise;
}

export async function disposeSharedOcrWorker(): Promise<void> {
  if (!sharedWorkerPromise) return;
  const pending = sharedWorkerPromise;
  sharedWorkerPromise = null;
  try {
    const w = await pending;
    await w.terminate();
  } catch {
    // Ignore termination errors during teardown
  }
}

/**
 * Runs local offline OCR on a rendered PDF page canvas and extracts geometric RawTextRun[].
 */
export async function recognizeCanvasTextRuns(
  canvas: HTMLCanvasElement,
  pageWidthPt: number,
  pageHeightPt: number
): Promise<RawTextRun[]> {
  if (canvas.width <= 0 || canvas.height <= 0) return [];
  const worker = await getSharedOcrWorker();
  const result = await worker.recognize(canvas, {}, { blocks: true });

  const words: OcrWordBox[] = [];
  const blocks = result.data.blocks ?? [];
  const scaleY = pageHeightPt / Math.max(1, canvas.height);
  for (const blk of blocks) {
    for (const para of blk.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        const lineHeightPt = line.rowAttributes?.rowHeight
          ? line.rowAttributes.rowHeight * scaleY
          : undefined;
        for (const word of line.words ?? []) {
          const fname = word.font_name ?? '';
          words.push({
            text: word.text,
            bbox: word.bbox,
            confidence: word.confidence,
            fontSizePt: lineHeightPt ? lineHeightPt * 0.78 : undefined,
            isBold: /bold|black|heavy/i.test(fname),
            isItalic: /italic|oblique/i.test(fname),
            isSerif: /serif|times|georgia|garamond/i.test(fname),
            isMonospace: /mono|courier|consolas/i.test(fname),
          });
        }
      }
    }
  }

  return convertOcrWordsToTextRuns(words, canvas.width, canvas.height, pageWidthPt, pageHeightPt);
}
