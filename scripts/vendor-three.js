/**
 * Copy only the needed Three.js core and addon ES modules into vendor/three/
 * so the site works cleanly with no build step and minimal static asset footprint.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();
const THREE_ROOT = path.join(ROOT, 'node_modules', 'three');
const OUT_ROOT = path.join(ROOT, 'vendor', 'three');

const SEEDS = [
  'build/three.module.js',
  'build/three.core.js',
  'examples/jsm/controls/OrbitControls.js',
  'examples/jsm/loaders/GLTFLoader.js',
  'examples/jsm/loaders/RGBELoader.js',
  'examples/jsm/renderers/CSS3DRenderer.js',
  'examples/jsm/postprocessing/EffectComposer.js',
  'examples/jsm/postprocessing/RenderPass.js',
  'examples/jsm/postprocessing/GTAOPass.js',
  'examples/jsm/postprocessing/OutputPass.js',
];

const IMPORT_RE = /(?:from|import)\s+['"](\.[^'"]+)['"]/g;

async function main() {
  await fs.rm(OUT_ROOT, { recursive: true, force: true });
  const visited = new Set();
  const queue = [...SEEDS];

  while (queue.length > 0) {
    const rel = queue.shift().replace(/\\/g, '/');
    if (visited.has(rel)) continue;
    visited.add(rel);

    const src = path.join(THREE_ROOT, rel);
    const dst = path.join(OUT_ROOT, rel);
    const content = await fs.readFile(src, 'utf8');
    await fs.mkdir(path.dirname(dst), { recursive: true });
    await fs.writeFile(dst, content, 'utf8');

    let match;
    IMPORT_RE.lastIndex = 0;
    while ((match = IMPORT_RE.exec(content)) !== null) {
      const spec = match[1];
      if (!spec.startsWith('.')) continue;
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
      if (!visited.has(resolved)) queue.push(resolved);
    }
  }

  console.log(`Vendored ${visited.size} Three.js module files into vendor/three/`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

