import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vitest/config';
import react from '@vitejs/plugin-react';

const PDFJS_ASSET_DIRS = ['wasm', 'cmaps', 'standard_fonts', 'iccs'] as const;
const PDFJS_MIME_TYPES: Record<string, string> = {
  '.wasm': 'application/wasm',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.bcmap': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.pfb': 'application/octet-stream',
  '.icc': 'application/vnd.iccprofile',
};

/**
 * Exposes pdfjs-dist runtime assets (WASM decoders for JBIG2/CCITTFax/OpenJPEG/QCMS,
 * CMaps, standard fonts, ICC profiles) under `/pdfjs/<dir>/` in dev and build outputs.
 */
function pdfjsStaticAssetsPlugin(): Plugin {
  const pdfjsRoot = fileURLToPath(new URL('./node_modules/pdfjs-dist', import.meta.url));

  return {
    name: 'openpdf-pdfjs-static-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url ?? '').split('?')[0];
        const match = /^\/pdfjs\/(wasm|cmaps|standard_fonts|iccs)\/([^/\\]+)$/.exec(cleanUrl);
        if (!match) {
          next();
          return;
        }
        const [, dir, rawName] = match;
        const fileName = decodeURIComponent(rawName);
        if (!fileName || fileName.includes('..') || fileName.includes('/') || fileName.includes('\\')) {
          res.statusCode = 400;
          res.end('Bad Request');
          return;
        }
        const baseDir = path.resolve(pdfjsRoot, dir);
        const filePath = path.resolve(baseDir, fileName);
        if (!filePath.startsWith(baseDir + path.sep) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
          next();
          return;
        }
        const ext = path.extname(fileName).toLowerCase();
        res.setHeader('Content-Type', PDFJS_MIME_TYPES[ext] ?? 'application/octet-stream');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        fs.createReadStream(filePath).pipe(res);
      });
    },
    generateBundle() {
      for (const dir of PDFJS_ASSET_DIRS) {
        const srcDir = path.join(pdfjsRoot, dir);
        if (!fs.existsSync(srcDir)) continue;
        for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
          if (!entry.isFile()) continue;
          this.emitFile({
            type: 'asset',
            fileName: `pdfjs/${dir}/${entry.name}`,
            source: fs.readFileSync(path.join(srcDir, entry.name)),
          });
        }
      }
    },
  };
}

const pkgJson = JSON.parse(
  fs.readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf-8')
) as { version: string };

export default defineConfig({
  plugins: [react(), pdfjsStaticAssetsPlugin()],
  define: {
    __OPENPDF_APP_VERSION__: JSON.stringify(pkgJson.version),
  },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
  },
  optimizeDeps: {
    include: ['pdfjs-dist', 'pdf-lib', 'node-forge'],
  },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['tests/**/*.test.{ts,tsx}'],
  },
});
