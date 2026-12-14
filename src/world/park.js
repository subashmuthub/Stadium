import * as THREE from 'three';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Compute superellipse distance factor for a world (x, z) point so park rings
 * hug the oval stadium silhouette naturally (matching aerial reference).
 */
function stadiumNormRadius(x, z) {
  const p = 3.0;
  const rx = 104.0;
  const rz = 121.0;
  return Math.pow(
    Math.pow(Math.abs(x) / rx, p) + Math.pow(Math.abs(z) / rz, p),
    1 / p
  );
}

/**
 * Returns [pavingWeight, asphaltWeight] in [0,1] for any (x, z) in the park.
 */
function sampleParkPathWeights(x, z) {
  const d = stadiumNormRadius(x, z);
  const r = Math.hypot(x, z);
  const ang = Math.atan2(z, x);

  let paving = 0;
  let asphalt = 0;

  // Stadium concrete/paving apron plaza (d <= 1.24)
  if (d < 1.25) {
    paving = d < 1.21 ? 1.0 : 1.0 - (d - 1.21) / 0.04;
  }

  // Outer park ring promenade / road (r ~ 162..172)
  const ringDist = Math.abs(r - 166);
  if (ringDist < 5.5) {
    asphalt = Math.max(asphalt, 1.0 - Math.max(0, ringDist - 3.6) / 1.9);
  }

  // Secondary outer ring path (r ~ 255..262)
  const outerRingDist = Math.abs(r - 258);
  if (outerRingDist < 4.5) {
    asphalt = Math.max(asphalt, 1.0 - Math.max(0, outerRingDist - 2.8) / 1.7);
  }

  // 8 curving radial footpaths radiating from plaza outward
  if (d > 1.15 && r < 460) {
    for (let i = 0; i < 8; i++) {
      const baseAng = (i / 8) * Math.PI * 2 + 0.18;
      const curveAng = baseAng + Math.sin(r * 0.012 + i * 1.4) * 0.16;
      let diff = Math.abs(((ang - curveAng + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      const arcDist = diff * r;
      const halfW = 3.2;
      if (arcDist < halfW + 1.4) {
        const w = 1.0 - Math.max(0, arcDist - halfW) / 1.4;
        asphalt = Math.max(asphalt, w * 0.92);
      }
    }
  }

  return [paving, asphalt];
}

function buildParkSplatTexture() {
  const size = 1024;
  const data = new Uint8Array(size * size * 4);
  const halfWorld = 480; // covers [-480, 480] meters

  for (let y = 0; y < size; y++) {
    const wz = ((y + 0.5) / size - 0.5) * 2 * halfWorld;
    for (let x = 0; x < size; x++) {
      const wx = ((x + 0.5) / size - 0.5) * 2 * halfWorld;
      const [paving, asphalt] = sampleParkPathWeights(wx, wz);
      // Subtle organic grass patch noise
      const patch =
        0.5 +
        0.25 * Math.sin(wx * 0.025 + wz * 0.017) +
        0.25 * Math.cos(wx * 0.013 - wz * 0.029);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(paving * 255);
      data[idx + 1] = Math.round(asphalt * 255);
      data[idx + 2] = Math.round(patch * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function loadTex(loader, url, srgb = false, repeat = 1) {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (tex) => {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(repeat, repeat);
        tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.anisotropy = 4;
        resolve(tex);
      },
      undefined,
      reject
    );
  });
}

export async function createParkWorld(scene, preset, treeMeta) {
  const texLoader = new THREE.TextureLoader();

  const [
    grassDiff,
    grassNor,
    pavingDiff,
    pavingNor,
    asphaltDiff,
    asphaltNor,
    treeAtlas,
  ] = await Promise.all([
    loadTex(texLoader, 'assets/textures/grass_diff.webp', true, 1),
    loadTex(texLoader, 'assets/textures/grass_nor.webp', false, 1),
    loadTex(texLoader, 'assets/textures/paving_diff.webp', true, 1),
    loadTex(texLoader, 'assets/textures/paving_nor.webp', false, 1),
    loadTex(texLoader, 'assets/textures/asphalt_diff.webp', true, 1),
    loadTex(texLoader, 'assets/textures/asphalt_nor.webp', false, 1),
    loadTex(texLoader, 'assets/textures/tree_impostors.webp', true, 1),
  ]);

  treeAtlas.wrapS = THREE.ClampToEdgeWrapping;
  treeAtlas.wrapT = THREE.ClampToEdgeWrapping;
  treeAtlas.flipY = true;

  const splatTex = buildParkSplatTexture();

  // 1. Park ground disc (radius 680 m)
  const groundGeo = new THREE.CircleGeometry(680, 96);
  groundGeo.rotateX(-Math.PI / 2);

  const groundMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.0,
    map: grassDiff,
    normalMap: grassNor,
    normalScale: new THREE.Vector2(0.85, 0.85),
  });

  groundMat.onBeforeCompile = (shader) => {
    shader.uniforms.uSplatTex = { value: splatTex };
    shader.uniforms.uGrassDiff = { value: grassDiff };
    shader.uniforms.uGrassNor = { value: grassNor };
    shader.uniforms.uPavingDiff = { value: pavingDiff };
    shader.uniforms.uPavingNor = { value: pavingNor };
    shader.uniforms.uAsphaltDiff = { value: asphaltDiff };
    shader.uniforms.uAsphaltNor = { value: asphaltNor };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;
        uniform sampler2D uSplatTex;
        uniform sampler2D uGrassDiff;
        uniform sampler2D uGrassNor;
        uniform sampler2D uPavingDiff;
        uniform sampler2D uPavingNor;
        uniform sampler2D uAsphaltDiff;
        uniform sampler2D uAsphaltNor;`
      )
      .replace(
        '#include <map_fragment>',
        `vec2 splatUv = vWorldPos.xz / 960.0 + 0.5;
        vec4 splat = texture2D(uSplatTex, clamp(splatUv, 0.001, 0.999));
        vec2 tileGrass = vWorldPos.xz * 0.085;
        vec2 tilePath = vWorldPos.xz * 0.14;

        vec3 gCol = texture2D(uGrassDiff, tileGrass).rgb;
        // Deep vivid lawn tint matching reference
        gCol = mix(gCol, vec3(0.16, 0.40, 0.09), 0.42) * mix(0.84, 1.12, splat.b);

        vec3 pCol = texture2D(uPavingDiff, tilePath).rgb * vec3(0.95, 0.92, 0.88);
        vec3 aCol = texture2D(uAsphaltDiff, tilePath).rgb * vec3(0.92, 0.91, 0.89);

        float wPaving = splat.r;
        float wAsphalt = splat.g * (1.0 - wPaving * 0.5);
        vec3 col = mix(gCol, aCol, wAsphalt);
        col = mix(col, pCol, wPaving);

        // Subtle horizon blend so park meets sky softly
        float distFade = smoothstep(380.0, 660.0, length(vWorldPos.xz));
        col = mix(col, vec3(0.24, 0.37, 0.18), distFade * 0.55);
        diffuseColor.rgb *= col;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `vec2 nSplatUv = vWorldPos.xz / 960.0 + 0.5;
        vec4 nSplat = texture2D(uSplatTex, clamp(nSplatUv, 0.001, 0.999));
        vec3 nG = texture2D(uGrassNor, vWorldPos.xz * 0.085).xyz * 2.0 - 1.0;
        vec3 nP = texture2D(uPavingNor, vWorldPos.xz * 0.14).xyz * 2.0 - 1.0;
        vec3 nA = texture2D(uAsphaltNor, vWorldPos.xz * 0.14).xyz * 2.0 - 1.0;
        vec3 mapN = mix(nG, nA, nSplat.g);
        mapN = mix(mapN, nP, nSplat.r);
        mapN.xy *= 0.85;
        normal = normalize(tbn * mapN);`
      );
  };

  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.receiveShadow = true;
  groundMesh.name = 'ParkGround';
  scene.add(groundMesh);

  // 2. Thousands of multi-angle baked impostor trees
  const treeCount = preset.treeCount || 2400;
  const aspect = treeMeta?.aspect || 0.85;
  const baseH = Math.max(15.0, (treeMeta?.heightMeters || 9.5) * 1.65);
  const geo = new THREE.PlaneGeometry(baseH * aspect, baseH);
  geo.translate(0, baseH * 0.5, 0);

  // Store per-instance random yaw in an instanced attribute for 8-angle lookup
  const rng = mulberry32(99173);
  const placements = [];
  let attempts = 0;
  while (placements.length < treeCount && attempts < treeCount * 10) {
    attempts++;
    // Mix radial clusters around park + avenues along paths
    const u = rng();
    const r = 138 + Math.pow(u, 0.72) * 320;
    const ang = rng() * Math.PI * 2;
    const x = Math.cos(ang) * r;
    const z = Math.sin(ang) * r;

    if (stadiumNormRadius(x, z) < 1.32) continue;
    const [paving, asphalt] = sampleParkPathWeights(x, z);
    if (paving > 0.15 || asphalt > 0.18) continue;

    // Clumping noise so trees form natural park groves (as in 01-aerial.jpg)
    const grove =
      Math.sin(x * 0.032) * Math.cos(z * 0.028) +
      Math.sin((x + z) * 0.019) * 0.6;
    if (grove < -0.25 && rng() < 0.78) continue;

    const scale = 0.72 + rng() * 0.75;
    const yaw = rng() * Math.PI * 2;
    placements.push({ x, z, scale, yaw, tint: rng() });
  }

  const instCount = placements.length;
  const yaws = new Float32Array(instCount);
  geo.setAttribute('aInstYaw', new THREE.InstancedBufferAttribute(yaws, 1));

  const patchTreeShader = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aInstYaw;
        varying float vTreeAngleIdx;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float instScale = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
        vec3 toCam = cameraPosition - instPos;
        toCam.y = 0.0;
        float camLen = max(length(toCam), 0.001);
        vec3 fwd = toCam / camLen;
        vec3 right = vec3(fwd.z, 0.0, -fwd.x);

        // Compute which of the 8 baked azimuth angles matches view relative to instance yaw
        float viewAng = atan(fwd.x, fwd.z);
        float relAng = mod(viewAng - aInstYaw + 6.2831853, 6.2831853);
        vTreeAngleIdx = floor(mod(relAng / 0.78539816 + 0.5, 8.0));

        vec3 billboardPos = instPos + right * (position.x * instScale) + vec3(0.0, position.y * instScale, 0.0);`
      )
      .replace(
        '#include <project_vertex>',
        `vec4 mvPosition = viewMatrix * vec4(billboardPos, 1.0);
        gl_Position = projectionMatrix * mvPosition;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vTreeAngleIdx;`
      )
      .replace(
        '#include <map_fragment>',
        `float idx = floor(vTreeAngleIdx + 0.5);
        float col = mod(idx, 4.0);
        float row = floor(idx / 4.0);
        // Flip row because WebGL texture V=0 is bottom while atlas row 0 is top
        vec2 tileUv = vec2((col + vMapUv.x) * 0.25, ((1.0 - row) + vMapUv.y) * 0.5);
        vec4 sampledDiffuseColor = texture2D(map, tileUv);
        diffuseColor *= sampledDiffuseColor;`
      );
  };

  const treeMat = new THREE.MeshLambertMaterial({
    map: treeAtlas,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
  });
  treeMat.onBeforeCompile = patchTreeShader;

  const treeDepthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: treeAtlas,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
  });
  treeDepthMat.onBeforeCompile = patchTreeShader;

  const treesMesh = new THREE.InstancedMesh(geo, treeMat, instCount);
  treesMesh.customDepthMaterial = treeDepthMat;
  treesMesh.castShadow = true;
  treesMesh.receiveShadow = true;
  treesMesh.frustumCulled = false;
  treesMesh.name = 'ParkTrees';

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  for (let i = 0; i < instCount; i++) {
    const p = placements[i];
    dummy.position.set(p.x, 0, p.z);
    dummy.scale.setScalar(p.scale);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    treesMesh.setMatrixAt(i, dummy.matrix);
    yaws[i] = p.yaw;

    // Natural foliage variation (rich olive to deep forest green)
    color.setHSL(0.26 + (p.tint - 0.5) * 0.05, 0.45, 0.92 + (p.tint - 0.5) * 0.16);
    treesMesh.setColorAt(i, color);
  }
  treesMesh.instanceMatrix.needsUpdate = true;
  if (treesMesh.instanceColor) treesMesh.instanceColor.needsUpdate = true;

  scene.add(treesMesh);

  return { groundMesh, treesMesh, treeCount: instCount };
}
