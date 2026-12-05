#!/usr/bin/env node
'use strict';
// Publishes the built frontend (dist/, from `npm run build`) into a web root and pre-compresses it
// (.gz and .br) so Nginx can serve it with gzip_static / brotli_static at zero CPU cost.
// Usage: npm run build && node scripts/build.js /var/www/tv
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const dest = path.resolve(process.argv[2] || process.env.WEB_ROOT || '');
if (!process.argv[2] && !process.env.WEB_ROOT) {
  console.error('usage: node scripts/build.js <web-root>');
  process.exit(1);
}
const src = path.join(__dirname, '..', 'dist');
if (!fs.existsSync(path.join(src, 'index.html'))) {
  console.error('dist/ is missing — run `npm run build` first');
  process.exit(1);
}

const COMPRESS = /\.(html|js|css|svg|json|webmanifest)$/;
function put(file, buf) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf, { mode: 0o644 });
  if (COMPRESS.test(file) && buf.length > 512) {
    fs.writeFileSync(file + '.gz', zlib.gzipSync(buf, { level: 9 }), { mode: 0o644 });
    fs.writeFileSync(file + '.br', zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }), { mode: 0o644 });
  }
}
function walk(dir, rel = '') {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) walk(abs, path.join(rel, e.name));
    else put(path.join(dest, rel, e.name), fs.readFileSync(abs));
  }
}

walk(src);
console.log(`Frontend published to ${dest}`);
