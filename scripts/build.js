/**
 * Copies only the runtime files needed to serve Matchday Arena into dist/
 * and generates Cloudflare static asset _headers with long cache lifetimes.
 *
 * Usage: node scripts/build.js
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');

const COPY_PATHS = [
  'index.html',
  'styles',
  'src',
  'vendor',
  'assets/manifest.json',
  'assets/data',
  'assets/models',
  'assets/sky',
  'assets/textures',
];

async function copyEntry(rel) {
  const src = path.join(ROOT, rel);
  const dst = path.join(DIST, rel);
  await fs.mkdir(path.dirname(dst), { recursive: true });
  await fs.cp(src, dst, { recursive: true });
}

async function dirSize(dir) {
  let total = 0;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await dirSize(p);
    else total += (await fs.stat(p)).size;
  }
  return total;
}

async function main() {
  await fs.rm(DIST, { recursive: true, force: true });
  await fs.mkdir(DIST, { recursive: true });

  for (const rel of COPY_PATHS) {
    await copyEntry(rel);
  }

  // Cloudflare Pages / Workers Static Assets _headers file
  const headers = `/index.html
  Cache-Control: public, max-age=0, must-revalidate

/src/*
  Cache-Control: public, max-age=3600

/styles/*
  Cache-Control: public, max-age=3600

/vendor/*
  Cache-Control: public, max-age=31536000, immutable

/assets/models/*
  Cache-Control: public, max-age=31536000, immutable

/assets/data/*
  Cache-Control: public, max-age=31536000, immutable

/assets/sky/*
  Cache-Control: public, max-age=31536000, immutable

/assets/textures/*
  Cache-Control: public, max-age=31536000, immutable
`;
  await fs.writeFile(path.join(DIST, '_headers'), headers, 'utf8');

  const bytes = await dirSize(DIST);
  console.log(`Built dist/ (${(bytes / (1024 * 1024)).toFixed(2)} MB total static bundle)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

