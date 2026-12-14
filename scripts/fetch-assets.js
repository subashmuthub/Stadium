/**
 * Fetch CC0 assets from Poly Haven (HDRI sky, park textures, tree models)
 * and compress textures to WebP using sharp.
 *
 * Usage: node scripts/fetch-assets.js
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = process.cwd();
const ASSETS_DIR = path.join(ROOT, 'assets');
const SKY_DIR = path.join(ASSETS_DIR, 'sky');
const TEX_DIR = path.join(ASSETS_DIR, 'textures');
const RAW_DIR = path.join(ROOT, '.cache', 'polyhaven');

async function ensureDirs() {
  await fs.mkdir(SKY_DIR, { recursive: true });
  await fs.mkdir(TEX_DIR, { recursive: true });
  await fs.mkdir(RAW_DIR, { recursive: true });
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'MatchdayArena/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function downloadFile(url, destPath) {
  try {
    const stat = await fs.stat(destPath);
    if (stat.size > 1024) return destPath;
  } catch {}
  const res = await fetch(url, { headers: { 'User-Agent': 'MatchdayArena/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.writeFile(destPath, buf);
  return destPath;
}

/**
 * Parse Radiance .hdr file dimensions and RGBE pixels to locate the sun peak.
 */
function findSunInHdr(buffer) {
  // Parse ASCII header until empty line
  let offset = 0;
  let headerEnd = -1;
  for (let i = 0; i < Math.min(buffer.length, 4096); i++) {
    if (buffer[i] === 0x0a && buffer[i + 1] === 0x0a) {
      headerEnd = i + 2;
      break;
    }
  }
  if (headerEnd < 0) return { azimuthDeg: 135, elevationDeg: 42, dir: [-0.52, 0.67, 0.52] };
  const header = buffer.subarray(0, headerEnd).toString('ascii');
  const match = header.match(/-Y\s+(\d+)\s+\+X\s+(\d+)/);
  if (!match) return { azimuthDeg: 135, elevationDeg: 42, dir: [-0.52, 0.67, 0.52] };

  const height = parseInt(match[1], 10);
  const width = parseInt(match[2], 10);
  offset = headerEnd;

  // Decode Radiance RLE scanlines and track peak luminance
  let bestLum = -1;
  let bestX = Math.floor(width * 0.35);
  let bestY = Math.floor(height * 0.25);

  const scanline = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    if (offset + 4 > buffer.length) break;
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];
    const b2 = buffer[offset + 2];
    const b3 = buffer[offset + 3];
    if (b0 !== 2 || b1 !== 2 || ((b2 << 8) | b3) !== width) {
      // Uncompressed fallback
      break;
    }
    offset += 4;
    for (let ch = 0; ch < 4; ch++) {
      let ptr = 0;
      while (ptr < width && offset < buffer.length) {
        const code = buffer[offset++];
        if (code > 128) {
          const count = code - 128;
          const val = buffer[offset++];
          for (let k = 0; k < count && ptr < width; k++) {
            scanline[ptr * 4 + ch] = val;
            ptr++;
          }
        } else {
          const count = code;
          for (let k = 0; k < count && ptr < width; k++) {
            scanline[ptr * 4 + ch] = buffer[offset++];
            ptr++;
          }
        }
      }
    }
    // Check upper hemisphere only (y < height * 0.48) for sun
    if (y < height * 0.48) {
      for (let x = 0; x < width; x++) {
        const r = scanline[x * 4];
        const g = scanline[x * 4 + 1];
        const b = scanline[x * 4 + 2];
        const e = scanline[x * 4 + 3];
        if (e === 0) continue;
        const scale = Math.pow(2, e - 128 - 8);
        const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) * scale;
        if (lum > bestLum) {
          bestLum = lum;
          bestX = x;
          bestY = y;
        }
      }
    }
  }

  // Equirectangular mapping matching Three.js PMREMGenerator / scene.background
  const u = (bestX + 0.5) / width;
  const v = (bestY + 0.5) / height;
  const phi = (u - 0.5) * Math.PI * 2; // Three.js envMap equirect azimuth
  const theta = v * Math.PI;
  const dirX = -Math.sin(theta) * Math.sin(phi);
  const dirY = Math.cos(theta);
  const dirZ = -Math.sin(theta) * Math.cos(phi);
  const len = Math.hypot(dirX, dirY, dirZ) || 1;

  return {
    u,
    v,
    peakLum: Math.round(bestLum),
    dir: [
      Number((dirX / len).toFixed(5)),
      Number((dirY / len).toFixed(5)),
      Number((dirZ / len).toFixed(5)),
    ],
  };
}

async function pickFirstAvailable(candidates) {
  for (const id of candidates) {
    try {
      const files = await fetchJson(`https://api.polyhaven.com/files/${id}`);
      return { id, files };
    } catch (err) {
      console.warn(`Candidate ${id} unavailable: ${err.message}`);
    }
  }
  throw new Error(`No candidate found among: ${candidates.join(', ')}`);
}

async function fetchSky() {
  console.log('Fetching Poly Haven HDRI sky...');
  const { id, files } = await pickFirstAvailable([
    'kloofendal_48d_partly_cloudy_puresky',
    'kloppenheim_06_puresky',
    'sunflowers_puresky',
    'meadow_2',
  ]);
  console.log(`Selected sky: ${id}`);

  const url1k = files.hdri?.['1k']?.hdr?.url;
  const url2k = files.hdri?.['2k']?.hdr?.url;
  if (!url1k || !url2k) throw new Error(`Missing 1k/2k hdr URLs for ${id}`);

  const dest1k = path.join(SKY_DIR, 'sky_1k.hdr');
  const dest2k = path.join(SKY_DIR, 'sky_2k.hdr');
  await Promise.all([downloadFile(url1k, dest1k), downloadFile(url2k, dest2k)]);

  const buf1k = await fs.readFile(dest1k);
  const sun = findSunInHdr(buf1k);
  console.log(`Detected sun in ${id}:`, sun);

  await fs.writeFile(
    path.join(SKY_DIR, 'sky_meta.json'),
    JSON.stringify({ id, license: 'CC0', source: 'Poly Haven', sun }, null, 2)
  );
}

async function fetchPbrTexture(name, candidates, outPrefix, size = 512) {
  console.log(`Fetching Poly Haven texture (${name})...`);
  const { id, files } = await pickFirstAvailable(candidates);
  console.log(`Selected ${name}: ${id}`);

  const diffUrl =
    files.Diffuse?.['1k']?.jpg?.url ||
    files.Diffuse?.['1k']?.png?.url ||
    files.diff?.['1k']?.jpg?.url;
  const norUrl =
    files.nor_gl?.['1k']?.jpg?.url ||
    files.nor_gl?.['1k']?.png?.url ||
    files.nor_dx?.['1k']?.jpg?.url;
  const roughUrl =
    files.Rough?.['1k']?.jpg?.url ||
    files.rough?.['1k']?.jpg?.url;

  if (!diffUrl || !norUrl) {
    throw new Error(`Missing Diffuse/nor_gl 1k URLs for ${id}`);
  }

  const rawDiff = path.join(RAW_DIR, `${outPrefix}_diff.jpg`);
  const rawNor = path.join(RAW_DIR, `${outPrefix}_nor.jpg`);
  await Promise.all([downloadFile(diffUrl, rawDiff), downloadFile(norUrl, rawNor)]);

  await sharp(rawDiff)
    .resize(size, size)
    .webp({ quality: 82 })
    .toFile(path.join(TEX_DIR, `${outPrefix}_diff.webp`));

  await sharp(rawNor)
    .resize(size, size)
    .webp({ quality: 85 })
    .toFile(path.join(TEX_DIR, `${outPrefix}_nor.webp`));

  if (roughUrl) {
    const rawRough = path.join(RAW_DIR, `${outPrefix}_rough.jpg`);
    await downloadFile(roughUrl, rawRough);
    await sharp(rawRough)
      .resize(size, size)
      .webp({ quality: 80 })
      .toFile(path.join(TEX_DIR, `${outPrefix}_rough.webp`));
  }
  return id;
}

async function fetchTreeModel() {
  console.log('Fetching Poly Haven CC0 tree model for impostor baking...');
  const { id, files } = await pickFirstAvailable([
    'tree_small_02',
    'island_tree_01',
    'jacaranda_tree',
    'pine_tree_01',
    'dead_tree_trunk',
  ]);
  console.log(`Selected tree model: ${id}`);

  const gltfInfo = files.gltf?.['1k']?.gltf;
  if (!gltfInfo?.url) {
    throw new Error(`No 1k gltf found for ${id}`);
  }

  const treeDir = path.join(RAW_DIR, 'tree_model');
  await fs.mkdir(treeDir, { recursive: true });
  const gltfPath = path.join(treeDir, `${id}.gltf`);
  await downloadFile(gltfInfo.url, gltfPath);

  // Download included textures/bins referenced by gltfInfo.include
  if (gltfInfo.include) {
    const entries = Object.entries(gltfInfo.include);
    await Promise.all(
      entries.map(async ([relPath, info]) => {
        const dest = path.join(treeDir, relPath);
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await downloadFile(info.url, dest);
      })
    );
  }

  return { id, gltfPath };
}

async function main() {
  await ensureDirs();
  await fetchSky();
  const grassId = await fetchPbrTexture(
    'grass',
    ['leafy_grass', 'aerial_grass_rock', 'sparse_grass', 'forest_ground_01'],
    'grass',
    512
  );
  const asphaltId = await fetchPbrTexture(
    'asphalt',
    ['asphalt_02', 'asphalt_04', 'asphalt_pit_lane'],
    'asphalt',
    512
  );
  const pavingId = await fetchPbrTexture(
    'paving',
    ['cobblestone_paving', 'paving_stones_02', 'concrete_pavers', 'brick_pavement_02'],
    'paving',
    512
  );
  const treeInfo = await fetchTreeModel();

  await fs.writeFile(
    path.join(ASSETS_DIR, 'manifest.json'),
    JSON.stringify(
      {
        license: 'CC0 (Poly Haven)',
        textures: { grass: grassId, asphalt: asphaltId, paving: pavingId },
        treeModel: treeInfo.id,
        treeGltfPath: path.relative(ROOT, treeInfo.gltfPath).replace(/\\/g, '/'),
      },
      null,
      2
    )
  );
  console.log('Done fetching Poly Haven assets!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

