import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADMISSION_LIMITS, validatePdfAdmission } from '../src/contracts/schemas.ts';
import { clampZoom, rotateDisplayCW } from '../src/domain/viewer.ts';
import { admitPdfBytes, createSamplePdfBytes } from '../src/providers/filesystem/boundedFileSystem.ts';
import { inspectAcroFormFields } from '../src/providers/mutator/pdfLibMutator.ts';
import { resolvePdfJsAssetUrls } from '../src/providers/renderer/pdfJsRenderer.ts';
import { convertOcrWordsToTextRuns, resolveOcrAssetPaths } from '../src/providers/ocr/tesseractOcrProvider.ts';

describe('viewer/pdf-reading — Admission, Identité & Métadonnées', () => {
  it('admet un PDF de démonstration multi-pages et calcule son empreinte SHA-256 sans altérer les octets', async () => {
    const sampleBytes = await createSamplePdfBytes();
    const snapshot = new Uint8Array(sampleBytes);

    const res = await admitPdfBytes(sampleBytes, 'demo.pdf');
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.identity.displayName).toBe('demo.pdf');
    expect(res.value.identity.byteLength).toBe(sampleBytes.byteLength);
    expect(res.value.identity.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(res.value.identity.headerVersion).toMatch(/^\d+\.\d+$/);

    // Source bytes remain byte-for-byte identical
    expect(sampleBytes).toEqual(snapshot);

    // AcroForm fields are detected cleanly
    const formRes = await inspectAcroFormFields(res.value.bytes);
    expect(formRes.ok).toBe(true);
    if (!formRes.ok) return;
    expect(formRes.value.fields.some((f) => f.name === 'signer_full_name')).toBe(true);
    expect(formRes.value.fields.some((f) => f.name === 'approved_terms' && f.kind === 'checkbox')).toBe(true);
  });

  it('rejette un fichier vide (EmptyFile)', () => {
    const res = validatePdfAdmission(new Uint8Array(0));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('EmptyFile');
  });

  it('rejette un fichier texte renommé en .pdf (InvalidPdfHeader)', () => {
    const fakePdf = new TextEncoder().encode('Ceci est un fichier texte banal, pas un PDF.');
    const res = validatePdfAdmission(fakePdf);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('InvalidPdfHeader');
  });

  it('rejette un fichier dépassant le budget d’admission (FileTooLarge)', () => {
    const bytes = new TextEncoder().encode('%PDF-1.7\n...');
    const res = validatePdfAdmission(bytes, 5);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('FileTooLarge');
      expect(ADMISSION_LIMITS.MAX_PDF_BYTES).toBe(256 * 1024 * 1024);
    }
  });

  it('borne correctement le zoom et la rotation d’affichage', () => {
    expect(clampZoom(0.05)).toBe(0.25);
    expect(clampZoom(10)).toBe(4);
    expect(rotateDisplayCW(270)).toBe(0);
    expect(rotateDisplayCW(90)).toBe(180);
  });

  it('résout les URLs des décodeurs WASM (JBIG2/CCITTFax/OpenJPEG/QCMS), CMaps et polices PDF.js avec slash final', () => {
    const urls = resolvePdfJsAssetUrls();
    expect(urls).toBeDefined();
    if (!urls) return;

    expect(urls.cMapPacked).toBe(true);
    for (const key of ['cMapUrl', 'standardFontDataUrl', 'wasmUrl', 'iccUrl'] as const) {
      expect(urls[key].endsWith('/')).toBe(true);
    }

    expect(fs.existsSync(path.join(urls.wasmUrl, 'jbig2.wasm'))).toBe(true);
    expect(fs.existsSync(path.join(urls.wasmUrl, 'openjpeg.wasm'))).toBe(true);
    expect(fs.existsSync(path.join(urls.wasmUrl, 'qcms_bg.wasm'))).toBe(true);
    expect(fs.existsSync(path.join(urls.wasmUrl, 'jbig2_nowasm_fallback.js'))).toBe(true);
    expect(fs.existsSync(path.join(urls.iccUrl, 'CGATS001Compat-v2-micro.icc'))).toBe(true);
  });

  it('décode une image PDF compressée /CCITTFaxDecode sans Jbig2Error lorsque les actifs WASM PDF.js sont configurés', async () => {
    // Minimal 1-page PDF containing a 16x4 Group 4 (/CCITTFaxDecode, /K -1) monochrome image
    // Hex 00 00 00 00 with /EndOfBlock false decodes cleanly as white/black CCITT raster without throwing Jbig2Error
    const ccittBytes = new Uint8Array([0xff, 0xff, 0xff, 0xff]);
    const header = '%PDF-1.4\n';
    const obj1 = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
    const obj2 = '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n';
    const obj3 =
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n';
    const obj4Head =
      '4 0 obj\n<< /Type /XObject /Subtype /Image /Width 16 /Height 4 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns 16 /Rows 4 /EndOfBlock false >> /Length 4 >>\nstream\n';
    const obj4Tail = '\nendstream\nendobj\n';
    const contentStream = 'q 200 0 0 200 0 0 cm /Im1 Do Q\n';
    const obj5 = `5 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`;

    const enc = new TextEncoder();
    const parts: Uint8Array[] = [];
    const offsets: number[] = [0];
    let pos = 0;
    const pushBytes = (b: Uint8Array) => {
      parts.push(b);
      pos += b.length;
    };
    const pushStr = (s: string) => pushBytes(enc.encode(s));

    pushStr(header);
    offsets.push(pos);
    pushStr(obj1);
    offsets.push(pos);
    pushStr(obj2);
    offsets.push(pos);
    pushStr(obj3);
    offsets.push(pos);
    pushStr(obj4Head);
    pushBytes(ccittBytes);
    pushStr(obj4Tail);
    offsets.push(pos);
    pushStr(obj5);

    const xrefStart = pos;
    let xref = `xref\n0 6\n0000000000 65535 f \n`;
    for (let i = 1; i <= 5; i++) {
      xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    xref += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
    pushStr(xref);

    const pdfBytes = new Uint8Array(pos);
    let offset = 0;
    for (const p of parts) {
      pdfBytes.set(p, offset);
      offset += p.length;
    }

    const pdfjsLegacy = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const urls = resolvePdfJsAssetUrls()!;
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };
    try {
      const doc = await pdfjsLegacy.getDocument({
        data: pdfBytes,
        enableXfa: false,
        ...urls,
      }).promise;
      const page = await doc.getPage(1);
      const ops = await page.getOperatorList();
      expect(ops.fnArray.length).toBeGreaterThan(0);
      await doc.cleanup(false);
    } finally {
      console.warn = origWarn;
    }

    expect(warnings.some((w) => w.includes('Jbig2Error') || w.includes('wasmUrl'))).toBe(false);
  });

  it('résout les actifs OCR locaux (worker, core WASM, langues fra/eng) et convertit les boîtes OCR en points PDF', () => {
    const ocrPaths = resolveOcrAssetPaths();
    expect(ocrPaths).toBeDefined();
    if (!ocrPaths) return;

    expect(fs.existsSync(path.join('node_modules', 'tesseract.js', 'dist', 'worker.min.js'))).toBe(true);
    expect(fs.existsSync(path.join('node_modules', 'tesseract.js-core', 'tesseract-core-lstm.wasm.js'))).toBe(true);
    expect(fs.existsSync(path.join('node_modules', '@tesseract.js-data', 'fra', '4.0.0_best_int', 'fra.traineddata.gz'))).toBe(true);
    expect(fs.existsSync(path.join('node_modules', '@tesseract.js-data', 'eng', '4.0.0_best_int', 'eng.traineddata.gz'))).toBe(true);

    const runs = convertOcrWordsToTextRuns(
      [
        {
          text: 'FACTURE',
          bbox: { x0: 100, y0: 50, x1: 260, y1: 90 },
          confidence: 92,
          isBold: true,
        },
        {
          text: 'bruit',
          bbox: { x0: 10, y0: 10, x1: 20, y1: 20 },
          confidence: 12,
        },
      ],
      1000,
      1414,
      595.28,
      841.89
    );

    expect(runs).toHaveLength(1);
    expect(runs[0].text).toBe('FACTURE');
    expect(runs[0].isOcr).toBe(true);
    expect(runs[0].bold).toBe(true);
    expect(runs[0].leftPt).toBeCloseTo(59.528, 1);
  });
});
