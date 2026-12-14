import * as THREE from 'three';

/**
 * Render-on-demand, cached shadow maps, cadence-aware dynamic resolution,
 * shader/texture pre-compilation, and black-screen recovery.
 */
export function createPerfController({
  renderer,
  cssRenderer,
  scene,
  cssScene,
  camera,
  sunLight,
  preset,
  composer = null,
  gtaoPass = null,
  onContextRestoredRebuildSky,
}) {
  let dirty = true;
  let shadowStale = true;
  let lastRenderTime = 0;
  let currentPixelRatio = preset.pixelRatio;
  let lastWidth = 0;
  let lastHeight = 0;

  // Cadence-aware adaptive quality state
  const rafSamples = [];
  const workSamples = [];
  let lastRafTimestamp = 0;
  let slowWindows = 0;
  let aoEnabled = preset.ambientOcclusion;

  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = preset.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = false;

  function markDirty() {
    dirty = true;
  }

  function markShadowStale() {
    shadowStale = true;
    dirty = true;
  }

  function configureShadowArea(centerX, centerZ, halfExtent) {
    const cam = sunLight.shadow.camera;
    const changed =
      Math.abs(sunLight.target.position.x - centerX) > 4 ||
      Math.abs(sunLight.target.position.z - centerZ) > 4 ||
      Math.abs(cam.right - halfExtent) > 6;

    if (!changed) return;

    sunLight.target.position.set(centerX, 0, centerZ);
    sunLight.target.updateMatrixWorld();

    const sunDir = sunLight.userData.sunDir;
    sunLight.position.set(
      centerX + sunDir.x * 260,
      sunDir.y * 260,
      centerZ + sunDir.z * 260
    );

    cam.left = -halfExtent;
    cam.right = halfExtent;
    cam.top = halfExtent;
    cam.bottom = -halfExtent;
    cam.near = 20;
    cam.far = 560;
    cam.updateProjectionMatrix();
    markShadowStale();
  }

  function configureFlightShadowArea(fromTarget, toTarget, extraRadius = 110) {
    const cx = (fromTarget.x + toTarget.x) * 0.5;
    const cz = (fromTarget.z + toTarget.z) * 0.5;
    const span = Math.hypot(toTarget.x - fromTarget.x, toTarget.z - fromTarget.z) * 0.5 + extraRadius;
    configureShadowArea(cx, cz, Math.min(Math.max(span, 95), 240));
  }

  function handleResize(forceRedraw = false) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w === 0 || h === 0) return;

    const targetPr = currentPixelRatio;
    const sizeChanged = w !== lastWidth || h !== lastHeight || Math.abs(renderer.getPixelRatio() - targetPr) > 0.01;
    if (!sizeChanged && !forceRedraw) return;

    lastWidth = w;
    lastHeight = h;
    renderer.setPixelRatio(targetPr);
    renderer.setSize(w, h, false);
    if (cssRenderer) cssRenderer.setSize(w, h);
    if (composer) composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dirty = true;
    renderNow();
  }

  function renderNow() {
    const t0 = performance.now();
    if (shadowStale) {
      renderer.shadowMap.needsUpdate = true;
      shadowStale = false;
    }

    if (composer && aoEnabled) {
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
    if (cssRenderer && cssScene) {
      cssRenderer.render(cssScene, camera);
    }
    dirty = false;
    lastRenderTime = performance.now();

    const workMs = lastRenderTime - t0;
    workSamples.push(workMs);
    if (workSamples.length >= 24) {
      evaluateQualityWindow();
    }
  }

  function recordRafInterval(now) {
    if (lastRafTimestamp > 0) {
      const dt = now - lastRafTimestamp;
      if (dt > 5 && dt < 120) {
        rafSamples.push(dt);
        if (rafSamples.length > 60) rafSamples.shift();
      }
    }
    lastRafTimestamp = now;
  }

  function evaluateQualityWindow() {
    if (rafSamples.length < 10 || workSamples.length < 24) {
      workSamples.length = 0;
      return;
    }

    // Estimate browser's own frame cadence (median rAF delta: ~16.7ms or ~33.3ms on 30fps cap)
    const sortedRaf = [...rafSamples].sort((a, b) => a - b);
    const cadence = sortedRaf[Math.floor(sortedRaf.length * 0.5)];
    const budget = Math.max(21, cadence * 1.35);

    const sortedWork = [...workSamples].sort((a, b) => a - b);
    const p75Work = sortedWork[Math.floor(sortedWork.length * 0.75)];
    workSamples.length = 0;

    if (p75Work > budget) {
      slowWindows++;
      if (slowWindows >= 2) {
        slowWindows = 0;
        if (aoEnabled && gtaoPass) {
          aoEnabled = false;
          gtaoPass.enabled = false;
          dirty = true;
        } else if (currentPixelRatio > preset.minPixelRatio + 0.05) {
          currentPixelRatio = Math.max(
            preset.minPixelRatio,
            Number((currentPixelRatio - 0.2).toFixed(2))
          );
          handleResize(true);
        }
      }
    } else {
      slowWindows = 0;
    }
  }

  async function precompileAll(hiddenObjects = []) {
    const prevStates = hiddenObjects.map((obj) => obj.visible);
    for (const obj of hiddenObjects) obj.visible = true;

    // Upload all textures found on scene materials
    scene.traverse((node) => {
      const mats = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
      for (const m of mats) {
        for (const key of ['map', 'normalMap', 'roughnessMap', 'aoMap', 'envMap']) {
          if (m[key] && m[key].isTexture) {
            renderer.initTexture(m[key]);
          }
        }
      }
    });

    if (typeof renderer.compileAsync === 'function') {
      await renderer.compileAsync(scene, camera);
    } else {
      renderer.compile(scene, camera);
    }

    // Warm-up shadow + main pass
    shadowStale = true;
    renderNow();

    hiddenObjects.forEach((obj, i) => {
      obj.visible = prevStates[i];
    });
    dirty = true;
  }

  // Robustness listeners: resize, visibility, focus, WebGL context lost/restored
  const canvas = renderer.domElement;
  window.addEventListener('resize', () => handleResize(false), { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      dirty = true;
      renderNow();
    }
  });
  window.addEventListener('pageshow', () => {
    dirty = true;
    renderNow();
  });
  window.addEventListener('focus', () => {
    dirty = true;
    renderNow();
  });

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
  });
  canvas.addEventListener('webglcontextrestored', async () => {
    if (onContextRestoredRebuildSky) {
      await onContextRestoredRebuildSky();
    }
    markShadowStale();
    dirty = true;
    renderNow();
  });

  return {
    markDirty,
    markShadowStale,
    configureShadowArea,
    configureFlightShadowArea,
    handleResize,
    precompileAll,
    recordRafInterval,
    shouldRender: (now) => dirty || shadowStale || now - lastRenderTime >= 1000,
    renderNow,
    getPixelRatio: () => currentPixelRatio,
    isAoEnabled: () => aoEnabled,
  };
}

