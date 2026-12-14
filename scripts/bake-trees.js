/**
 * Bake the downloaded Poly Haven CC0 tree GLTF model into a multi-angle
 * 4x2 (8-angle) impostor sprite atlas compressed to WebP.
 *
 * Usage: node scripts/bake-trees.js
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import sharp from 'sharp';

const ROOT = process.cwd();
const MANIFEST_PATH = path.join(ROOT, 'assets', 'manifest.json');
const OUT_WEBP = path.join(ROOT, 'assets', 'textures', 'tree_impostors.webp');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.gltf': 'model/gltf+json',
  '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function startStaticServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      if (urlPath === '/baker.html') {
        const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;background:transparent;">
<canvas id="c" width="1024" height="512"></canvas>
<script type="importmap">
{
  "imports": {
    "three": "/node_modules/three/build/three.module.js",
    "three/addons/": "/node_modules/three/examples/jsm/"
  }
}
</script>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

window.bakeTree = async function(gltfUrl) {
  const canvas = document.getElementById('c');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(1024, 512, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;

  const scene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight(0xdff0ff, 0x2a3b1f, 1.35);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff5e0, 2.2);
  sun.position.set(6, 10, 5);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xaecbff, 0.55);
  fill.position.set(-5, 4, -4);
  scene.add(fill);

  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(gltfUrl);
  const root = gltf.scene;
  scene.add(root);

  // Center X/Z and place base at y=0
  const box = new THREE.Box3().setFromObject(root);
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  root.position.set(-center.x, -box.min.y, -center.z);

  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const halfH = size.y * 0.56;
  const aspect = 1;
  const cam = new THREE.OrthographicCamera(-halfH * aspect, halfH * aspect, halfH, -halfH, 0.1, 100);

  renderer.setScissorTest(true);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();

  const cols = 4;
  const rows = 2;
  const tileW = 256;
  const tileH = 256;

  for (let i = 0; i < 8; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const angle = (i / 8) * Math.PI * 2;
    const dist = maxDim * 2.5;
    const elev = 0.24; // slight downward aerial look
    cam.position.set(
      Math.sin(angle) * Math.cos(elev) * dist,
      size.y * 0.5 + Math.sin(elev) * dist,
      Math.cos(angle) * Math.cos(elev) * dist
    );
    cam.lookAt(0, size.y * 0.48, 0);
    cam.updateProjectionMatrix();

    // Note WebGL viewport Y=0 is bottom
    const vpY = (rows - 1 - row) * tileH;
    renderer.setViewport(col * tileW, vpY, tileW, tileH);
    renderer.setScissor(col * tileW, vpY, tileW, tileH);
    renderer.clear();
    renderer.render(scene, cam);
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    aspect: Number((size.x / (size.y || 1)).toFixed(3)),
    heightMeters: Number(size.y.toFixed(2)),
  };
};
</script>
</body>
</html>`;
        res.writeHead(200, { 'Content-Type': MIME['.html'] });
        res.end(html);
        return;
      }

      const fullPath = path.join(ROOT, urlPath.replace(/^\/+/, ''));
      if (!fullPath.startsWith(ROOT)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      const data = await fs.readFile(fullPath);
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function main() {
  const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
  const gltfRel = manifest.treeGltfPath;
  if (!gltfRel) throw new Error('Missing treeGltfPath in assets/manifest.json');

  const { server, port } = await startStaticServer();
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });

  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 512 } });
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error('[baker console]', msg.text());
    });
    await page.goto(`http://127.0.0.1:${port}/baker.html`, { waitUntil: 'networkidle' });
    const result = await page.evaluate(async (url) => {
      return await window.bakeTree(url);
    }, `/${gltfRel}`);

    const base64 = result.dataUrl.split(',')[1];
    const pngBuf = Buffer.from(base64, 'base64');
    await sharp(pngBuf)
      .webp({ quality: 84, alphaQuality: 90 })
      .toFile(OUT_WEBP);

    const stat = await fs.stat(OUT_WEBP);
    console.log(`Baked 8-angle tree impostor atlas -> ${OUT_WEBP} (${Math.round(stat.size / 1024)} KB)`);

    manifest.treeImpostor = {
      cols: 4,
      rows: 2,
      angles: 8,
      aspect: result.aspect,
      heightMeters: result.heightMeters,
    };
    await fs.writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

