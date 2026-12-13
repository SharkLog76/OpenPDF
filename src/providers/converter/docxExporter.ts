/**
 * Word (.docx) OOXML Exporter Provider backed by `docx`.
 * Offers two export modes:
 * 1. 'exact-layout' (default): 100% geometric and visual fidelity matching the PDF:
 *    - Exact section page sizes in twips (1 pt = 20 twips) with zero margins.
 *    - Full-page high-resolution raster background anchored behind document (`behindDocument: true`, `wrap: NONE`).
 *    - Floating text boxes (`w:framePr`) positioned at exact coordinates (`anchor: 'page'`)
 *      preserving font families, font sizes, colors, bold, and italic.
 * 2. 'flowing-text': Continuous semantic document structure with headings, paragraphs, and detected tables
 *    for users who prefer a reflowable Word document.
 */
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  HorizontalPositionRelativeFrom,
  ImageRun,
  Packer,
  PageBreak,
  PageOrientation,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  TextWrappingType,
  VerticalPositionRelativeFrom,
  WidthType,
  type ISectionOptions,
} from 'docx';
import {
  analyzeExtractedPage,
  extractPageLayoutBoxes,
  sanitizeXmlText,
  segmentPageIntoFlowBlocks,
  type DocxExportMode,
  type PdfPageExtractedContent,
  type StructuredPageAnalysis,
} from '../../domain/converter.ts';
import { resolveOfficeFontFamily } from '../../domain/editor.ts';

function cleanColorHex(colorHex?: string): string {
  if (!colorHex) return '000000';
  const clean = colorHex.replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return clean.toUpperCase();
  }
  return '000000';
}

const resolveDocxFont = resolveOfficeFontFamily;

function resolveDocxAlign(align?: 'left' | 'center' | 'right') {
  if (align === 'center') return AlignmentType.CENTER;
  if (align === 'right') return AlignmentType.RIGHT;
  return AlignmentType.LEFT;
}

export async function exportPagesToDocx(
  pages: readonly PdfPageExtractedContent[],
  docTitle: string,
  modeOrIncludeVisual: boolean | DocxExportMode = 'flowing-text'
): Promise<{ readonly bytes: Uint8Array; readonly analyses: StructuredPageAnalysis[] }> {
  const analyses: StructuredPageAnalysis[] = pages.map((p) => analyzeExtractedPage(p));
  const mode: DocxExportMode =
    typeof modeOrIncludeVisual === 'boolean'
      ? modeOrIncludeVisual
        ? 'exact-layout'
        : 'flowing-text'
      : modeOrIncludeVisual;

  if (mode === 'exact-layout') {
    const sections: ISectionOptions[] = [];

    for (let i = 0; i < pages.length; i++) {
      const sourcePage = pages[i];
      const analysis = analyses[i];

      const widthPt = Math.max(10, sourcePage.widthPt);
      const heightPt = Math.max(10, sourcePage.heightPt);
      const widthTwips = Math.round(widthPt * 20);
      const heightTwips = Math.round(heightPt * 20);
      const isLandscape = widthPt > heightPt;

      const sectionChildren: (Paragraph | Table)[] = [];

      // 1. Only attach a TEXT-FREE graphics backdrop when text exists (never duplicate text in a screenshot),
      //    or fall back to full page raster only on pure scanned pages with zero extracted text.
      const backdropBytes = analysis.hasText
        ? sourcePage.graphicsOnlyPngBytes
        : sourcePage.graphicsOnlyPngBytes ?? sourcePage.rasterPngBytes;

      if (backdropBytes) {
        sectionChildren.push(
          new Paragraph({
            spacing: { before: 0, after: 0 },
            children: [
              new ImageRun({
                type: 'png',
                data: backdropBytes,
                transformation: {
                  width: Math.round(widthPt * (96 / 72)),
                  height: Math.round(heightPt * (96 / 72)),
                },
                floating: {
                  horizontalPosition: {
                    offset: 0,
                    relative: HorizontalPositionRelativeFrom.PAGE,
                  },
                  verticalPosition: {
                    offset: 0,
                    relative: VerticalPositionRelativeFrom.PAGE,
                  },
                  wrap: {
                    type: TextWrappingType.NONE,
                  },
                  behindDocument: true,
                },
              }),
            ],
          })
        );
      }

      // 2. Overlaid editable text boxes with exact coordinates and typography
      const boxes = extractPageLayoutBoxes(sourcePage);

      if (boxes.length > 0) {
        for (const box of boxes) {
          const textClean = sanitizeXmlText(box.text);
          if (!textClean.trim()) continue;

          const leftPt = Math.max(0, box.leftPt);
          const xTwips = Math.round(leftPt * 20);
          const yTwips = Math.round(Math.max(0, box.topPt) * 20);
          const slackWidthPt = Math.min(
            Math.max(20, widthPt - leftPt),
            Math.max(20, box.widthPt * 1.12 + 8)
          );
          const wTwips = Math.round(slackWidthPt * 20);
          const hTwips = Math.round(Math.max(12, box.heightPt * 1.06 + 2) * 20);
          const fontName = resolveDocxFont(box.originalFontName || box.fontFamily);
          const fontSizeHalfPt = Math.round(Math.max(6, Math.min(72, box.fontSizePt)) * 2);
          const color = cleanColorHex(box.colorHex);
          const lineTwips = Math.round(box.fontSizePt * (box.lineHeightRatio ?? 1.2) * 20);

          const textRuns: TextRun[] = [];
          const parts = textClean.split('\n');
          for (let pi = 0; pi < parts.length; pi++) {
            const part = parts[pi];
            if (pi > 0) {
              textRuns.push(new TextRun({ break: 1, font: fontName, size: fontSizeHalfPt }));
            }
            textRuns.push(
              new TextRun({
                text: part,
                font: fontName,
                size: fontSizeHalfPt,
                bold: box.bold,
                italics: box.italic,
                color,
              })
            );
          }

          if (textRuns.length > 0) {
            sectionChildren.push(
              new Paragraph({
                alignment: resolveDocxAlign(box.align),
                frame: {
                  type: 'absolute',
                  position: { x: xTwips, y: yTwips },
                  width: wTwips,
                  height: hTwips,
                  anchor: { horizontal: 'page', vertical: 'page' },
                  wrap: 'none',
                },
                spacing: { before: 0, after: 0, line: lineTwips },
                children: textRuns,
              })
            );
          }
        }
      } else if (analysis.lines.length > 0) {
        for (const line of analysis.lines) {
          const textClean = sanitizeXmlText(line.text);
          if (!textClean.trim()) continue;
          const leftPt = Math.max(0, line.leftPt);
          const xTwips = Math.round(leftPt * 20);
          const yTwips = Math.round(Math.max(0, line.topPt) * 20);
          const slackWidthPt = Math.min(
            Math.max(20, widthPt - leftPt),
            Math.max(20, line.widthPt * 1.12 + 8)
          );
          const wTwips = Math.round(slackWidthPt * 20);
          const hTwips = Math.round(Math.max(12, line.heightPt * 1.06 + 2) * 20);

          sectionChildren.push(
            new Paragraph({
              frame: {
                type: 'absolute',
                position: { x: xTwips, y: yTwips },
                width: wTwips,
                height: hTwips,
                anchor: { horizontal: 'page', vertical: 'page' },
                wrap: 'none',
              },
              spacing: { before: 0, after: 0 },
              children: [
                new TextRun({
                  text: textClean,
                  font: resolveDocxFont(line.originalFontName || line.fontFamily),
                  size: Math.round(Math.max(6, Math.min(72, line.fontSizePt)) * 2),
                  bold: line.bold,
                  italics: line.italic,
                  color: cleanColorHex(line.colorHex),
                }),
              ],
            })
          );
        }
      }

      // Every docx Section must have at least one child paragraph
      if (sectionChildren.length === 0) {
        sectionChildren.push(
          new Paragraph({
            children: [
              new TextRun({
                text: `[Page ${i + 1}]`,
                size: 18,
                color: '94A3B8',
              }),
            ],
          })
        );
      }

      sections.push({
        properties: {
          page: {
            size: {
              width: widthTwips,
              height: heightTwips,
              orientation: isLandscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
            },
            margin: {
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              header: 0,
              footer: 0,
            },
          },
        },
        children: sectionChildren,
      });
    }

    const doc = new Document({
      creator: 'OpenPDF',
      title: sanitizeXmlText(docTitle),
      description: 'Document converti en haute fidélité par OpenPDF',
      sections,
    });

    const arrayBuffer = await Packer.toArrayBuffer(doc);
    return { bytes: new Uint8Array(arrayBuffer), analyses };
  }

  // Structured native Word document mode (flowing paragraphs, real Word tables, preserved fonts, zero duplicate screenshots)
  const children: Array<Paragraph | Table> = [];

  for (let i = 0; i < analyses.length; i++) {
    const analysis = analyses[i];
    const sourcePage = pages[i];

    if (i > 0) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }

    if (analysis.hasText) {
      const flowBlocks = segmentPageIntoFlowBlocks(analysis.lines);
      const cellBorder = { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' };

      for (const block of flowBlocks) {
        if (block.kind === 'table') {
          const tableSizeHalfPt = Math.round(Math.min(32, Math.max(16, block.fontSizePt * 2)));
          const tableFont = resolveDocxFont(block.originalFontName || block.fontFamily);
          const tableColor = cleanColorHex(block.colorHex);
          const table = new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: {
              top: cellBorder,
              bottom: cellBorder,
              left: cellBorder,
              right: cellBorder,
              insideHorizontal: cellBorder,
              insideVertical: cellBorder,
            },
            rows: block.rows.map(
              (row, rIdx) =>
                new TableRow({
                  children: row.map(
                    (cellText, cIdx) =>
                      new TableCell({
                        width: {
                          size: block.columnWidthsPct[cIdx] ?? Math.round(100 / Math.max(1, block.columnCount)),
                          type: WidthType.PERCENTAGE,
                        },
                        children: [
                          new Paragraph({
                            spacing: { before: 40, after: 40 },
                            children: [
                              new TextRun({
                                text: sanitizeXmlText(cellText),
                                font: tableFont,
                                bold: rIdx === 0 && block.firstRowBold,
                                size: tableSizeHalfPt,
                                color: tableColor,
                              }),
                            ],
                          }),
                        ],
                      })
                  ),
                })
            ),
          });
          children.push(table);
        } else {
          for (const para of block.paragraphs) {
            const heading =
              para.headingLevel === 1
                ? HeadingLevel.HEADING_1
                : para.headingLevel === 2
                  ? HeadingLevel.HEADING_2
                  : para.headingLevel === 3
                    ? HeadingLevel.HEADING_3
                    : undefined;

            children.push(
              new Paragraph({
                heading,
                spacing: { after: 140 },
                children: [
                  new TextRun({
                    text: sanitizeXmlText(para.text),
                    font: resolveDocxFont(para.originalFontName || para.fontFamily),
                    bold: para.bold || para.headingLevel > 0,
                    italics: para.italic,
                    size: Math.round(Math.min(48, Math.max(16, para.fontSizePt * 2))),
                    color: cleanColorHex(para.colorHex),
                  }),
                ],
              })
            );
          }
        }
      }
    }

    if (!analysis.hasText && sourcePage.rasterPngBytes) {
      const maxWidthPx = 600;
      const ratio = sourcePage.heightPt / Math.max(1, sourcePage.widthPt);
      const targetW = maxWidthPx;
      const targetH = Math.round(maxWidthPx * ratio);
      children.push(
        new Paragraph({
          spacing: { before: 120, after: 160 },
          children: [
            new ImageRun({
              type: 'png',
              data: sourcePage.rasterPngBytes,
              transformation: { width: targetW, height: targetH },
            }),
          ],
        })
      );
    } else if (!analysis.hasText) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: `[Page ${analysis.pageIndex + 1} : aucun texte extractible]`,
              italics: true,
              color: '64748B',
            }),
          ],
        })
      );
    }
  }

  const doc = new Document({
    creator: 'OpenPDF',
    title: sanitizeXmlText(docTitle),
    description: 'Document converti en flux continu par OpenPDF',
    sections: [{ children }],
  });

  const arrayBuffer = await Packer.toArrayBuffer(doc);
  return { bytes: new Uint8Array(arrayBuffer), analyses };
}
