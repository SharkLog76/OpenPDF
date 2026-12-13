import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  analyzeExtractedPage,
  buildStructuredLinesFromRuns,
  buildStructuredParagraphs,
  deriveExportFilename,
  escapeXml,
  extractTabularRowsAndColumns,
  sanitizeXmlText,
  segmentPageIntoFlowBlocks,
  type PdfPageExtractedContent,
} from '../src/domain/converter.ts';
import type { RawTextRun } from '../src/domain/editor.ts';
import { exportPagesToDocx } from '../src/providers/converter/docxExporter.ts';
import { exportPagesToPptx } from '../src/providers/converter/pptxExporter.ts';
import {
  exportPagesToHtml,
  exportPagesToImages,
  exportPagesToText,
} from '../src/providers/converter/webAndImageExporter.ts';
import { exportPagesToCsv, exportPagesToXlsx } from '../src/providers/converter/xlsxExporter.ts';

function run(
  text: string,
  leftPt: number,
  baselineYPt: number,
  fontSizePt = 11,
  widthPt = 75,
  bold = false
): RawTextRun {
  return {
    text,
    leftPt,
    topPt: baselineYPt - fontSizePt,
    baselineYPt,
    widthPt,
    heightPt: fontSizePt * 1.2,
    fontSizePt,
    fontFamily: 'Helvetica',
    bold,
    italic: false,
  };
}

const SAMPLE_PAGE_1: PdfPageExtractedContent = {
  pageIndex: 0,
  widthPt: 595.28,
  heightPt: 841.89,
  rasterPngBytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]),
  runs: [
    run('Rapport Trimestriel', 50, 80, 22, 180, true),
    run('Article', 50, 140, 11, 55, true),
    run('Quantite', 210, 140, 11, 60, true),
    run('Total', 370, 140, 11, 45, true),
    run('Licence Pro', 50, 162, 11, 70),
    run('4', 210, 162, 11, 14),
    run('1250.50', 370, 162, 11, 50),
    run('Support', 50, 184, 11, 55),
    run('2', 210, 184, 11, 14),
    run('300', 370, 184, 11, 30),
  ],
};

const SCANNED_PAGE_WITH_PNG: PdfPageExtractedContent = {
  pageIndex: 1,
  widthPt: 595.28,
  heightPt: 841.89,
  runs: [],
  rasterPngBytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]),
  rasterWidthPx: 100,
  rasterHeightPx: 140,
};

describe('converter/pdf-export-formats — Analyse géométrique & Export Word/Excel/PPTX/CSV/Web/Images', () => {
  it('nettoie les caractères XML interdits et dérive les noms de fichiers exportés', () => {
    expect(sanitizeXmlText('Bon\x00jour\x07 !')).toBe('Bonjour !');
    expect(escapeXml(`A & B <C> "D"`)).toBe('A &amp; B &lt;C&gt; &quot;D&quot;');
    expect(deriveExportFilename('Contrat.PDF', 'docx')).toBe('Contrat.docx');
    expect(deriveExportFilename('Facture.pdf', 'png', true)).toBe('Facture_pages_png.zip');
  });

  it('reconstruit les lignes, titres et colonnes tabulaires depuis les positions PDF', () => {
    const lines = buildStructuredLinesFromRuns(SAMPLE_PAGE_1.runs);
    expect(lines.length).toBe(4);
    expect(lines[0].text).toBe('Rapport Trimestriel');
    expect(lines[0].widthPt).toBeGreaterThan(0);
    expect(lines[0].fontFamily).toBe('Helvetica');

    const paragraphs = buildStructuredParagraphs(lines);
    expect(paragraphs[0].headingLevel).toBe(1);

    const table = extractTabularRowsAndColumns(lines.slice(1));
    expect(table.columnCount).toBe(3);
    expect(table.rows).toEqual([
      ['Article', 'Quantite', 'Total'],
      ['Licence Pro', '4', '1250.50'],
      ['Support', '2', '300'],
    ]);

    const scanAnalysis = analyzeExtractedPage(SCANNED_PAGE_WITH_PNG);
    expect(scanAnalysis.hasText).toBe(false);
    expect(scanAnalysis.unknownReason).toContain('aucun flux texte extractible');
  });

  it('génère un fichier Word (.docx) sans capture d’écran en doublon et supporte exact-layout avec calque graphique sans texte', async () => {
    // 1. Default structured Word mode: real tables/paragraphs, zero behindDoc screenshot
    const resFlowing = await exportPagesToDocx([SAMPLE_PAGE_1], 'Rapport.pdf', 'flowing-text');
    const flowingXml = strFromU8(unzipSync(resFlowing.bytes)['word/document.xml']);
    expect(flowingXml).toContain('Licence Pro');
    expect(flowingXml).not.toContain('behindDoc="1"');

    // 2. Exact-layout when only rasterPngBytes (containing text) is present -> MUST NOT embed duplicate screenshot
    const resExactNoGfx = await exportPagesToDocx([SAMPLE_PAGE_1], 'Rapport.pdf', 'exact-layout');
    const exactNoGfxZip = unzipSync(resExactNoGfx.bytes);
    const exactNoGfxXml = strFromU8(exactNoGfxZip['word/document.xml']);
    expect(exactNoGfxXml).toContain('Licence Pro');
    expect(exactNoGfxXml).toContain('w:framePr');
    expect(exactNoGfxXml).not.toContain('behindDoc="1"');

    // 3. Exact-layout with explicit text-free graphicsOnlyPngBytes -> embeds graphics backdrop cleanly
    const pageWithTextFreeGfx: PdfPageExtractedContent = {
      ...SAMPLE_PAGE_1,
      graphicsOnlyPngBytes: SAMPLE_PAGE_1.rasterPngBytes,
      hasNonTextGraphics: true,
    };
    const resExactWithGfx = await exportPagesToDocx([pageWithTextFreeGfx], 'Rapport.pdf', 'exact-layout');
    const exactWithGfxXml = strFromU8(unzipSync(resExactWithGfx.bytes)['word/document.xml']);
    expect(exactWithGfxXml).toContain('w:framePr');
    expect(exactWithGfxXml).toContain('behindDoc="1"');
  });

  it('génère un classeur Excel (.xlsx) strict avec feuilles, types numériques et un CSV UTF-8 FR', () => {
    const xlsxRes = exportPagesToXlsx([SAMPLE_PAGE_1, SCANNED_PAGE_WITH_PNG]);
    const zip = unzipSync(xlsxRes.bytes);
    expect(Object.keys(zip)).toContain('[Content_Types].xml');
    expect(Object.keys(zip)).toContain('xl/workbook.xml');
    expect(Object.keys(zip)).toContain('xl/worksheets/sheet1.xml');
    expect(Object.keys(zip)).toContain('xl/worksheets/sheet2.xml');

    const sheet1 = strFromU8(zip['xl/worksheets/sheet1.xml']);
    expect(sheet1).toContain('<v>1250.5</v>');
    expect(sheet1).toContain('<t xml:space="preserve">Licence Pro</t>');

    const csvRes = exportPagesToCsv([SAMPLE_PAGE_1]);
    expect(Array.from(csvRes.bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const csvText = strFromU8(csvRes.bytes.slice(3));
    expect(csvText).toContain('Article;Quantite;Total');
    expect(csvText).toContain('Licence Pro;4;1250.50');

    // CSV Formula Injection neutralization & preserved negative numbers
    const formulaCsv = exportPagesToCsv([
      {
        pageIndex: 0,
        widthPt: 595,
        heightPt: 842,
        runs: [
          { text: '=CMD()', leftPt: 40, topPt: 40, baselineYPt: 50, fontSizePt: 10, widthPt: 60, heightPt: 12, fontFamily: 'Helvetica', bold: false, italic: false },
          { text: '-42.50', leftPt: 160, topPt: 40, baselineYPt: 50, fontSizePt: 10, widthPt: 60, heightPt: 12, fontFamily: 'Helvetica', bold: false, italic: false },
          { text: '@SUM(A1)', leftPt: 260, topPt: 40, baselineYPt: 50, fontSizePt: 10, widthPt: 60, heightPt: 12, fontFamily: 'Helvetica', bold: false, italic: false },
        ],
      },
    ]);
    const formulaText = strFromU8(formulaCsv.bytes.slice(3));
    expect(formulaText).toContain("'=CMD()");
    expect(formulaText).toContain("-42.50");
    expect(formulaText).toContain("'@SUM(A1)");
  });

  it('génère une présentation PowerPoint (.pptx) sans duplication de texte en exact-slides, editable-text et visual-slides', () => {
    // Mode exact-slides with text-only page (no graphicsOnlyPngBytes): must NOT embed duplicate raster screenshot
    const exactPptxNoGfx = exportPagesToPptx([SAMPLE_PAGE_1], 'exact-slides');
    const exactNoGfxZip = unzipSync(exactPptxNoGfx.bytes);
    expect(Object.keys(exactNoGfxZip)).toContain('ppt/slides/slide1.xml');
    expect(Object.keys(exactNoGfxZip)).not.toContain('ppt/media/image1.png');
    const exactNoGfxSlide1 = strFromU8(exactNoGfxZip['ppt/slides/slide1.xml']);
    expect(exactNoGfxSlide1).not.toContain('<p:pic>');
    expect(exactNoGfxSlide1).toContain('<p:sp>');
    expect(exactNoGfxSlide1).toContain('Rapport Trimestriel');

    // Mode exact-slides with text-free graphicsOnlyPngBytes: embeds graphic layer + text boxes
    const exactPptx = exportPagesToPptx(
      [{ ...SAMPLE_PAGE_1, graphicsOnlyPngBytes: SAMPLE_PAGE_1.rasterPngBytes, hasNonTextGraphics: true }],
      'exact-slides'
    );
    const exactZip = unzipSync(exactPptx.bytes);
    expect(Object.keys(exactZip)).toContain('ppt/media/image1.png');
    const exactSlide1 = strFromU8(exactZip['ppt/slides/slide1.xml']);
    expect(exactSlide1).toContain('<p:pic>');
    expect(exactSlide1).toContain('<p:sp>');

    const editablePptx = exportPagesToPptx([SAMPLE_PAGE_1], 'editable-text');
    const editZip = unzipSync(editablePptx.bytes);
    expect(Object.keys(editZip)).toContain('ppt/presentation.xml');
    expect(Object.keys(editZip)).toContain('ppt/slides/slide1.xml');
    const slide1 = strFromU8(editZip['ppt/slides/slide1.xml']);
    expect(slide1).toContain('Rapport Trimestriel');

    const visualPptx = exportPagesToPptx([SCANNED_PAGE_WITH_PNG], 'visual-slides');
    const visZip = unzipSync(visualPptx.bytes);
    expect(Object.keys(visZip)).toContain('ppt/media/image1.png');
    expect(Object.keys(visZip)).toContain('ppt/notesSlides/notesSlide1.xml');
  });

  it('génère des exports HTML conformes, TXT, PNG direct (1 page) et archive ZIP (multi-pages)', () => {
    const txtRes = exportPagesToText([SAMPLE_PAGE_1]);
    expect(strFromU8(txtRes.bytes)).toContain('Rapport Trimestriel');

    const htmlRes = exportPagesToHtml([SAMPLE_PAGE_1, SCANNED_PAGE_WITH_PNG], 'Rapport.pdf');
    const html = strFromU8(htmlRes.bytes);
    expect(html).toContain('Conforme OpenPDF');
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain('class="pdf-sheet"');
    expect(html).toContain('class="pdf-sheet-bg"');
    expect(html).toContain('class="pdf-text-box"');
    expect(html).toContain('Rapport Trimestriel');
    expect(html).toContain('@media print');

    const singlePng = exportPagesToImages(
      [{ ...SCANNED_PAGE_WITH_PNG, pageIndex: 0 }],
      'png'
    );
    expect(singlePng.isArchive).toBe(false);
    expect(Array.from(singlePng.bytes.slice(0, 4))).toEqual([137, 80, 78, 71]);

    const multiZip = exportPagesToImages(
      [
        { ...SCANNED_PAGE_WITH_PNG, pageIndex: 0 },
        { ...SCANNED_PAGE_WITH_PNG, pageIndex: 1 },
      ],
      'png'
    );
    expect(multiZip.isArchive).toBe(true);
    const imgZip = unzipSync(multiZip.bytes);
    expect(Object.keys(imgZip)).toEqual(['page-001.png', 'page-002.png']);
  });

  it('préserve les titres/paragraphes et segmente uniquement les tableaux en Word flowing-text', async () => {
    const mixedPage: PdfPageExtractedContent = {
      pageIndex: 0,
      widthPt: 595,
      heightPt: 842,
      runs: [
        { ...run('Devis Travaux Rénovation', 40, 60, 20, 260, true), originalFontName: 'TimesNewRomanPS-BoldMT' },
        { ...run('Client : Maison Martin — Chantier Lot B', 40, 96, 11, 240, false), originalFontName: 'Calibri' },
        run('Désignation', 40, 150, 10, 120, true),
        run('Qté', 320, 150, 10, 30, true),
        run('Total HT', 430, 150, 10, 60, true),
        run('Carrelage grès cérame 60x60', 40, 172, 10, 180, false),
        run('42', 320, 172, 10, 20, false),
        run('1890.00', 430, 172, 10, 50, false),
        run('Conditions générales : paiement à 30 jours.', 40, 235, 10.5, 240, false),
      ],
    };

    const lines = buildStructuredLinesFromRuns(mixedPage.runs);
    const blocks = segmentPageIntoFlowBlocks(lines);
    expect(blocks.some((b) => b.kind === 'paragraphs')).toBe(true);
    expect(blocks.some((b) => b.kind === 'table')).toBe(true);

    const docxFlow = await exportPagesToDocx([mixedPage], 'Devis', 'flowing-text');
    const zip = unzipSync(docxFlow.bytes);
    const docXml = strFromU8(zip['word/document.xml']);
    // Headings & paragraphs appear outside tables (not swallowed inside <w:tbl>)
    expect(docXml).toContain('<w:tbl>');
    expect(docXml).toContain('Devis Travaux Rénovation');
    expect(docXml).toContain('Times New Roman');
    expect(docXml).toContain('Conditions générales : paiement à 30 jours.');
  });
});
