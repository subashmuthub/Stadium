import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { CSS3DRenderer } from 'three/addons/renderers/CSS3DRenderer.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { detectDeviceAndPreset } from './core/device.js';
import { installBroadcastToneMapping } from './core/colorGrade.js';
import { createPerfController } from './core/perf.js';
import { createSeatViewRenderer } from './core/viewPreview.js';
import { createParkWorld } from './world/park.js';
import { createSeatsSystem } from './world/seats.js';
import { createLiveScreensSystem } from './world/screens.js';
import { createUiOverlay } from './ui/overlay.js';

const preloaderEl = document.getElementById('preloader');
const preloaderBar = document.getElementById('preloader-bar');
function setProgress(p) {
  if (preloaderBar) {
    preloaderBar.style.transform = `scaleX(${Math.max(0.06, Math.min(1, p))})`;
  }
}

async function boot() {
  installBroadcastToneMapping();
  const preset = detectDeviceAndPreset();
  setProgress(0.12);

  const canvas = document.getElementById('webgl-canvas');
  const cssLayer = document.getElementById('css3d-layer');

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: preset.antialias,
    alpha: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });
  renderer.setPixelRatio(preset.pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.CustomToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.setClearColor(0x000000, 0);

  const cssRenderer = new CSS3DRenderer();
  cssRenderer.setSize(window.innerWidth, window.innerHeight);
  cssLayer.appendChild(cssRenderer.domElement);

  const scene = new THREE.Scene();
  const cssScene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.35, 1600);
  camera.position.set(0, 290, 320);

  // Subtle ambient fill + sun directional light
  const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x2b3e22, 0.55);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff6e6, 2.85);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
  sunLight.shadow.bias = -0.00035;
  sunLight.shadow.normalBias = 0.03;
  sunLight.userData.sunDir = new THREE.Vector3(0.553, 0.743, 0.377).normalize();
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Optional ?hq postprocessing (GTAO ambient occlusion)
  let composer = null;
  let gtaoPass = null;
  if (preset.ambientOcclusion) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    gtaoPass = new GTAOPass(scene, camera, window.innerWidth, window.innerHeight);
    gtaoPass.output = GTAOPass.OUTPUT.Default;
    composer.addPass(gtaoPass);
    composer.addPass(new OutputPass());
  }

  let envRT = null;
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  async function applySkyHdri(hdrTex) {
    if (envRT) envRT.dispose();
    envRT = pmrem.fromEquirectangular(hdrTex);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.92;
    scene.background = hdrTex;
    scene.backgroundBlurriness = 0.02;
    scene.fog = new THREE.FogExp2(0x8ea9c4, 0.00042);
  }

  // Parallel download of HDRI sky, stadium GLB, seat data, sky meta, and manifest
  const gltfLoader = new GLTFLoader();
  const rgbeLoader = new RGBELoader();

  let loadedCount = 0;
  const track = (promise) =>
    promise.then((res) => {
      loadedCount++;
      setProgress(0.15 + (loadedCount / 6) * 0.55);
      return res;
    });

  const [hdrTex, skyMeta, stadiumGltf, manifest, seatsSys] = await Promise.all([
    track(rgbeLoader.loadAsync(preset.skyUrl)),
    track(fetch('assets/sky/sky_meta.json').then((r) => r.json())),
    track(gltfLoader.loadAsync('assets/models/stadium.glb')),
    track(fetch('assets/manifest.json').then((r) => r.json())),
    track(createSeatsSystem(scene, preset)),
  ]);

  hdrTex.mapping = THREE.EquirectangularReflectionMapping;
  await applySkyHdri(hdrTex);

  // Align directional sunlight with the sun in the Poly Haven HDRI photo
  if (skyMeta?.sun) {
    const phi = (skyMeta.sun.u - 0.5) * Math.PI * 2;
    const theta = skyMeta.sun.v * Math.PI;
    const sx = Math.sin(theta) * Math.cos(phi);
    const sy = Math.max(0.45, Math.cos(theta));
    const sz = Math.sin(theta) * Math.sin(phi);
    sunLight.userData.sunDir.set(sx, sy, sz).normalize();
  }

  // Add stadium GLB to scene
  const stadiumRoot = stadiumGltf.scene;
  stadiumRoot.traverse((obj) => {
    if (!obj.isMesh) return;
    const name = (obj.material?.name || obj.name || '').toLowerCase();
    const isTransparent = name.includes('glass') || name.includes('skyboxwarm');
    obj.castShadow = !isTransparent;
    obj.receiveShadow = true;
    if (name.includes('pitchstripe')) {
      obj.material.roughness = 0.92;
    }
  });
  scene.add(stadiumRoot);
  setProgress(0.78);

  // Build park & 2,600 baked tree impostors
  await createParkWorld(scene, preset, manifest.treeImpostor);
  setProgress(0.88);

  const perf = createPerfController({
    renderer,
    cssRenderer,
    scene,
    cssScene,
    camera,
    sunLight,
    preset,
    composer,
    gtaoPass,
    onContextRestoredRebuildSky: async () => {
      const freshHdr = await rgbeLoader.loadAsync(preset.skyUrl);
      freshHdr.mapping = THREE.EquirectangularReflectionMapping;
      await applySkyHdri(freshHdr);
    },
  });

  perf.configureShadowArea(0, 0, 145);

  const screensSys = createLiveScreensSystem(scene, cssScene, preset, () => perf.markDirty());
  const viewPreview = createSeatViewRenderer(renderer, scene);

  // Orbit controls for AERIAL, STAND, BLOCK
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.46;
  controls.minDistance = 8;
  controls.maxDistance = 420;
  controls.target.set(0, 8, 0);
  controls.addEventListener('change', () => perf.markDirty());

  // Pre-compile all shaders & upload all textures (including hidden high-detail seat mesh)
  await perf.precompileAll([seatsSys.highDetailMesh]);
  setProgress(1.0);

  // State machine
  let mode = 'AERIAL';
  let currentStandId = -1;
  let currentBlockIdx = -1;
  let currentSeat = null;
  let isSkyboxActive = false;
  let phonePreviewTarget = null; // { kind, id } for two-tap mobile flow

  // First-person look state for VIEW mode
  const fpState = {
    active: false,
    yaw: 0,
    pitch: -0.08,
    fov: 50,
    dragging: false,
    lastX: 0,
    lastY: 0,
    pinchDist: 0,
  };

  function applyFirstPersonLook() {
    const dir = new THREE.Vector3(
      Math.sin(fpState.yaw) * Math.cos(fpState.pitch),
      Math.sin(fpState.pitch),
      Math.cos(fpState.yaw) * Math.cos(fpState.pitch)
    );
    const lookTarget = camera.position.clone().addScaledVector(dir, 30);
    camera.lookAt(lookTarget);
    if (Math.abs(camera.fov - fpState.fov) > 0.05) {
      camera.fov = fpState.fov;
      camera.updateProjectionMatrix();
    }
    perf.markDirty();
  }

  // Camera flight interpolator
  let flight = null;
  function flyTo(pos, target, duration = 950, onComplete = null) {
    const fromPos = camera.position.clone();
    const fromTarget = controls.target.clone();
    const fromFov = camera.fov;

    controls.enabled = false;
    fpState.active = false;
    perf.configureFlightShadowArea(fromTarget, target, 125);

    flight = {
      start: performance.now(),
      duration,
      fromPos,
      fromTarget,
      fromFov,
      toPos: pos.clone(),
      toTarget: target.clone(),
      toFov: 44,
      onComplete,
    };
    perf.markDirty();
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  // Camera poses for each flow step
  function getStandPose(standId) {
    // 0: North (-Z), 1: East (+X), 2: South (+Z), 3: West (-X)
    // Position inside the bowl clear of the overhead roof truss spine and screens
    if (standId === 0) {
      return { pos: new THREE.Vector3(0, 21, -8), target: new THREE.Vector3(0, 15, -76) };
    }
    if (standId === 2) {
      return { pos: new THREE.Vector3(0, 21, 8), target: new THREE.Vector3(0, 15, 76) };
    }
    if (standId === 1) {
      return { pos: new THREE.Vector3(-18, 25, 0), target: new THREE.Vector3(64, 14, 0) };
    }
    return { pos: new THREE.Vector3(18, 25, 0), target: new THREE.Vector3(-64, 14, 0) };
  }

  function getBlockPose(blockIdx) {
    const b = seatsSys.blocks[blockIdx];
    const c = new THREE.Vector3(...b.center);
    const [nx, nz] = b.inwardNormal;
    const dist = b.tier === 0 ? 22 : 25;
    const pos = new THREE.Vector3(c.x + nx * dist, c.y + 12.5, c.z + nz * dist);
    return { pos, target: c };
  }

  function getSeatClosePose(seat) {
    const b = seatsSys.blocks[seat.blockIdx];
    const [nx, nz] = b.inwardNormal;
    const pos = new THREE.Vector3(seat.x + nx * 3.1, seat.y + 2.05, seat.z + nz * 3.1);
    const target = new THREE.Vector3(seat.x, seat.y + 0.52, seat.z - nz * 0.2);
    return { pos, target };
  }

  function getSeatEyePose(seat) {
    const b = seatsSys.blocks[seat.blockIdx];
    const [nx, nz] = b.inwardNormal;
    const eye = new THREE.Vector3(seat.x + nx * 0.25, seat.y + 1.15, seat.z + nz * 0.25);
    const look = new THREE.Vector3(0, 1.8, 0);
    return { eye, look };
  }

  function getSkyboxClosePose() {
    const sb = seatsSys.skybox18;
    const s6 = sb.seats[5]; // Seat 6
    const [nx, nz] = sb.normal;
    const pos = new THREE.Vector3(s6.x + nx * 2.8, s6.y + 1.1, s6.z + nz * 2.8);
    const target = new THREE.Vector3(s6.x, s6.y - 0.15, s6.z);
    return { pos, target, seat6: s6 };
  }

  // Navigation actions
  function goAerial() {
    mode = 'AERIAL';
    currentStandId = -1;
    currentBlockIdx = -1;
    currentSeat = null;
    isSkyboxActive = false;
    phonePreviewTarget = null;
    seatsSys.setHoveredStand(-1);
    seatsSys.setHoveredBlock(-1);
    seatsSys.setSelectedSeat(-1);
    seatsSys.setActiveBlock(-1);
    ui.setMode('AERIAL');

    const pos = preset.isPhone ? new THREE.Vector3(0, 245, 290) : new THREE.Vector3(0, 210, 245);
    const target = new THREE.Vector3(0, 8, 0);
    flyTo(pos, target, 1000, () => {
      controls.minDistance = 80;
      controls.maxDistance = 420;
      controls.maxPolarAngle = Math.PI * 0.46;
      controls.enabled = true;
      perf.configureShadowArea(0, 0, 145);
    });
  }

  function goStand(standId) {
    mode = 'STAND';
    currentStandId = standId;
    currentBlockIdx = -1;
    currentSeat = null;
    isSkyboxActive = false;
    phonePreviewTarget = null;
    seatsSys.setHoveredStand(-1);
    seatsSys.setHoveredBlock(-1);
    seatsSys.setSelectedSeat(-1);
    seatsSys.setActiveBlock(-1);

    const stats = seatsSys.getStandStats(standId);
    ui.setMode('STAND', { standId, standName: stats.standName });

    const { pos, target } = getStandPose(standId);
    flyTo(pos, target, 900, () => {
      controls.minDistance = 24;
      controls.maxDistance = 200;
      controls.maxPolarAngle = Math.PI * 0.49;
      controls.enabled = true;
    });
  }

  function goBlock(blockIdx) {
    mode = 'BLOCK';
    currentBlockIdx = blockIdx;
    const b = seatsSys.blocks[blockIdx];
    currentStandId = b.standId;
    currentSeat = null;
    isSkyboxActive = false;
    phonePreviewTarget = null;
    seatsSys.setHoveredBlock(-1);
    seatsSys.setSelectedSeat(-1);
    seatsSys.setActiveBlock(blockIdx);

    ui.setMode('BLOCK', {
      standId: b.standId,
      standName: b.standName,
      blockIdx,
      blockCode: b.blockCode,
    });

    const { pos, target } = getBlockPose(blockIdx);
    flyTo(pos, target, 850, () => {
      controls.minDistance = 6;
      controls.maxDistance = 85;
      controls.enabled = true;
      perf.configureShadowArea(target.x, target.z, 72);
    });
  }

  async function goSeat(seat) {
    mode = 'SEAT';
    currentSeat = seat;
    isSkyboxActive = false;
    phonePreviewTarget = null;
    seatsSys.setSelectedSeat(seat.id);

    const b = seatsSys.blocks[seat.blockIdx];
    ui.setMode('SEAT', {
      standId: b.standId,
      standName: b.standName,
      blockIdx: b.blockIdx,
      blockCode: b.blockCode,
      row: seat.row,
      seat: seat.seatNum,
    });

    ui.showTicketCard({
      tierLabel: `${b.standName.toUpperCase()} · ${b.tierName.toUpperCase()}`,
      blockLabel: `Block ${b.blockCode}`,
      row: seat.row,
      seat: seat.seatNum,
      gate: b.gate,
      price: seat.price,
      upgradeDiff: 250 - seat.price,
      isSkybox: false,
      previewUrl: '',
    });

    const { eye, look } = getSeatEyePose(seat);
    viewPreview.captureFromPose(eye, look).then((url) => {
      if (mode === 'SEAT' && currentSeat?.id === seat.id && url) {
        ui.setTicketPreviewImage(url);
      }
    });

    const { pos, target } = getSeatClosePose(seat);
    flyTo(pos, target, 780, () => {
      controls.minDistance = 1.8;
      controls.maxDistance = 16;
      controls.enabled = true;
    });
  }

  function goSkybox() {
    mode = 'SKYBOX';
    isSkyboxActive = true;
    phonePreviewTarget = null;
    ui.setMode('SKYBOX');

    const { pos, target, seat6 } = getSkyboxClosePose();
    ui.showTicketCard({
      tierLabel: 'HOSPITALITY · SKYBOX 18',
      blockLabel: 'Skybox 18',
      row: 'Front row',
      seat: 6,
      gate: 'VIP',
      price: 250,
      upgradeDiff: 0,
      isSkybox: true,
      previewUrl: '',
    });

    viewPreview.captureFromPose(new THREE.Vector3(seat6.x, seat6.y + 0.1, seat6.z), new THREE.Vector3(0, 1.5, 0)).then((url) => {
      if (mode === 'SKYBOX' && url) {
        ui.setTicketPreviewImage(url);
      }
    });

    flyTo(pos, target, 850, () => {
      controls.minDistance = 2;
      controls.maxDistance = 16;
      controls.enabled = true;
    });
  }

  function goView() {
    mode = 'VIEW';
    phonePreviewTarget = null;

    let eye, look, ctx, summary;
    if (isSkyboxActive) {
      const s6 = seatsSys.skybox18.seats[5];
      eye = new THREE.Vector3(s6.x, s6.y + 0.15, s6.z);
      look = new THREE.Vector3(0, 1.5, 0);
      ctx = { isSkybox: true };
      summary = {
        subLabel: 'FROM SKYBOX 18 · FRONT ROW · SEAT 6',
        tierLabel: 'Hospitality Lounge · VIP',
        price: 250,
      };
    } else if (currentSeat) {
      const b = seatsSys.blocks[currentSeat.blockIdx];
      ({ eye, look } = getSeatEyePose(currentSeat));
      ctx = {
        isSkybox: false,
        standId: b.standId,
        standName: b.standName,
        blockIdx: b.blockIdx,
        blockCode: b.blockCode,
        row: currentSeat.row,
        seat: currentSeat.seatNum,
      };
      summary = {
        subLabel: `FROM BLOCK ${b.blockCode} · ROW ${currentSeat.row} · SEAT ${currentSeat.seatNum}`,
        tierLabel: `${b.standName} · ${b.tierName}`,
        price: currentSeat.price,
      };
    } else {
      return;
    }

    ui.setMode('VIEW', ctx);
    ui.showViewOverlay(summary);

    flyTo(eye, look, 900, () => {
      const d = look.clone().sub(eye).normalize();
      fpState.yaw = Math.atan2(d.x, d.z);
      fpState.pitch = Math.asin(Math.max(-0.6, Math.min(0.6, d.y)));
      fpState.fov = 50;
      fpState.active = true;
      applyFirstPersonLook();
      perf.configureShadowArea(0, 0, 120);
    });
  }

  function goBack() {
    if (mode === 'VIEW') {
      if (isSkyboxActive) goSkybox();
      else if (currentSeat) goSeat(currentSeat);
    } else if (mode === 'SKYBOX') {
      if (currentSeat) goSeat(currentSeat);
      else goAerial();
    } else if (mode === 'SEAT') {
      goBlock(currentBlockIdx);
    } else if (mode === 'BLOCK') {
      goStand(currentStandId);
    } else if (mode === 'STAND') {
      goAerial();
    }
  }

  const ui = createUiOverlay(preset, {
    onBack: goBack,
    goAerial,
    goStand,
    goBlock,
    onUpgrade: () => {
      if (mode === 'SKYBOX') goView();
      else goSkybox();
    },
    onKeepSeat: () => {
      if (mode === 'SKYBOX') goSeat(currentSeat);
      else goView();
    },
    onConfirmTicket: () => {
      if (isSkyboxActive) {
        ui.showConfirmModal({
          tierLabel: 'Hospitality · Skybox 18',
          blockLabel: 'Skybox 18',
          row: 'Front row',
          seat: 6,
          gate: 'VIP',
          price: 250,
        });
      } else if (currentSeat) {
        const b = seatsSys.blocks[currentSeat.blockIdx];
        ui.showConfirmModal({
          tierLabel: `${b.standName} · ${b.tierName}`,
          blockLabel: `Block ${b.blockCode}`,
          row: currentSeat.row,
          seat: currentSeat.seatNum,
          gate: b.gate,
          price: currentSeat.price,
        });
      }
    },
    onChooseAnother: () => {
      if (currentBlockIdx !== -1) goBlock(currentBlockIdx);
      else goAerial();
    },
    onConfirmDone: () => {
      ui.hideConfirmModal();
      if (!isSkyboxActive && currentSeat) {
        seatsSys.markSeatTaken(currentSeat.id);
      }
      goAerial();
    },
    onToggleSound: () => screensSys.toggleSound(),
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const modal = document.getElementById('confirm-modal');
      if (modal && !modal.hidden) {
        ui.hideConfirmModal();
        return;
      }
      goBack();
    }
  });

  // Pointer & touch interaction
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let pointerDown = false;
  let downX = 0;
  let downY = 0;

  function setPointerNdc(clientX, clientY) {
    pointer.x = (clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
  }

  function handleHoverOrPreview(clientX, clientY) {
    if (flight || mode === 'VIEW' || mode === 'SEAT' || mode === 'SKYBOX') return;
    setPointerNdc(clientX, clientY);

    if (mode === 'AERIAL') {
      const bIdx = seatsSys.pickBlockByRay(raycaster, -1);
      if (bIdx !== -1) {
        const standId = seatsSys.blocks[bIdx].standId;
        if (seatsSys.setHoveredStand(standId)) perf.markDirty();
        ui.showStandChip(seatsSys.getStandStats(standId), clientX, clientY);
      } else {
        if (seatsSys.setHoveredStand(-1)) perf.markDirty();
        ui.showStandChip(null);
      }
    } else if (mode === 'STAND') {
      const bIdx = seatsSys.pickBlockByRay(raycaster, -1);
      if (bIdx !== -1) {
        if (seatsSys.setHoveredBlock(bIdx)) perf.markDirty();
        ui.showBlockChip(seatsSys.blocks[bIdx], clientX, clientY);
      } else {
        if (seatsSys.setHoveredBlock(-1)) perf.markDirty();
        ui.showBlockChip(null);
      }
    } else if (mode === 'BLOCK') {
      const seat = seatsSys.pickSeatInActiveBlock(raycaster);
      if (seat) {
        ui.showSeatChip(seat, clientX, clientY);
      } else {
        ui.showSeatChip(null);
      }
    }
  }

  function handleTapOrClick(clientX, clientY) {
    if (flight || mode === 'VIEW') return;
    setPointerNdc(clientX, clientY);

    if (mode === 'AERIAL') {
      const bIdx = seatsSys.pickBlockByRay(raycaster, -1);
      if (bIdx === -1) return;
      const standId = seatsSys.blocks[bIdx].standId;
      if (preset.isPhone && (!phonePreviewTarget || phonePreviewTarget.kind !== 'stand' || phonePreviewTarget.id !== standId)) {
        phonePreviewTarget = { kind: 'stand', id: standId };
        if (seatsSys.setHoveredStand(standId)) perf.markDirty();
        ui.showStandChip(seatsSys.getStandStats(standId), clientX, clientY);
        return;
      }
      goStand(standId);
    } else if (mode === 'STAND') {
      const bIdx = seatsSys.pickBlockByRay(raycaster, -1);
      if (bIdx === -1) return;
      if (preset.isPhone && (!phonePreviewTarget || phonePreviewTarget.kind !== 'block' || phonePreviewTarget.id !== bIdx)) {
        phonePreviewTarget = { kind: 'block', id: bIdx };
        if (seatsSys.setHoveredBlock(bIdx)) perf.markDirty();
        ui.showBlockChip(seatsSys.blocks[bIdx], clientX, clientY);
        return;
      }
      goBlock(bIdx);
    } else if (mode === 'BLOCK') {
      const seat = seatsSys.pickSeatInActiveBlock(raycaster);
      if (seat) {
        if (seat.taken) {
          ui.showSeatChip(seat, clientX, clientY);
          return;
        }
        if (preset.isPhone && (!phonePreviewTarget || phonePreviewTarget.kind !== 'seat' || phonePreviewTarget.id !== seat.id)) {
          phonePreviewTarget = { kind: 'seat', id: seat.id };
          ui.showSeatChip(seat, clientX, clientY);
          return;
        }
        goSeat(seat);
        return;
      }
      // Clicking another block moves there
      const otherBlock = seatsSys.pickBlockByRay(raycaster, -1);
      if (otherBlock !== -1 && otherBlock !== currentBlockIdx) {
        goBlock(otherBlock);
      }
    }
  }

  canvas.addEventListener('pointerdown', (e) => {
    pointerDown = true;
    downX = e.clientX;
    downY = e.clientY;
    screensSys.notifyUserActive();
    if (fpState.active) {
      fpState.dragging = true;
      fpState.lastX = e.clientX;
      fpState.lastY = e.clientY;
    }
  });

  window.addEventListener('pointermove', (e) => {
    if (fpState.active && fpState.dragging) {
      const dx = e.clientX - fpState.lastX;
      const dy = e.clientY - fpState.lastY;
      fpState.lastX = e.clientX;
      fpState.lastY = e.clientY;
      fpState.yaw -= dx * 0.0038;
      fpState.pitch = Math.max(-0.55, Math.min(0.65, fpState.pitch + dy * 0.0032));
      applyFirstPersonLook();
      return;
    }
    if (!pointerDown && preset.hoverEnabled) {
      handleHoverOrPreview(e.clientX, e.clientY);
    }
  });

  window.addEventListener('pointerup', (e) => {
    const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
    const wasFp = fpState.dragging;
    fpState.dragging = false;
    pointerDown = false;
    if (!wasFp && moved < 6) {
      handleTapOrClick(e.clientX, e.clientY);
    }
  });

  canvas.addEventListener(
    'wheel',
    (e) => {
      if (fpState.active) {
        e.preventDefault();
        fpState.fov = Math.max(26, Math.min(76, fpState.fov + e.deltaY * 0.03));
        applyFirstPersonLook();
      }
    },
    { passive: false }
  );

  // Two-finger pinch zoom in VIEW mode on touch devices
  canvas.addEventListener(
    'touchstart',
    (e) => {
      if (fpState.active && e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        fpState.pinchDist = Math.hypot(dx, dy);
      }
    },
    { passive: true }
  );
  canvas.addEventListener(
    'touchmove',
    (e) => {
      if (fpState.active && e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        if (fpState.pinchDist > 0) {
          const delta = fpState.pinchDist - dist;
          fpState.fov = Math.max(26, Math.min(76, fpState.fov + delta * 0.12));
          applyFirstPersonLook();
        }
        fpState.pinchDist = dist;
      }
    },
    { passive: true }
  );

  // Initial aerial fly-in and fade out preloader
  ui.setMode('AERIAL');
  const startAerialPos = preset.isPhone ? new THREE.Vector3(0, 245, 290) : new THREE.Vector3(0, 210, 245);
  camera.position.set(0, 320, 355);
  controls.target.set(0, 8, 0);
  controls.update();

  if (preloaderEl) {
    preloaderEl.classList.add('is-hidden');
    setTimeout(() => {
      preloaderEl.style.display = 'none';
    }, 520);
  }

  flyTo(startAerialPos, new THREE.Vector3(0, 8, 0), 1150, () => {
    controls.minDistance = 80;
    controls.maxDistance = 420;
    controls.maxPolarAngle = Math.PI * 0.46;
    controls.enabled = true;
    perf.configureShadowArea(0, 0, 145);
  });

  // Expose lightweight telemetry/automation hook for browser verification
  window.__MATCHDAY__ = {
    getState: () => ({
      mode,
      preset: preset.mode,
      pixelRatio: perf.getPixelRatio(),
      seatCount: seatsSys.seats.length,
      blockCount: seatsSys.blocks.length,
      aoEnabled: perf.isAoEnabled(),
      currentStandId,
      currentBlockIdx,
      selectedSeatId: currentSeat?.id ?? null,
    }),
    goAerial,
    goStand,
    goBlock,
    goSeatByIndex: (idx) => {
      const s = seatsSys.seats[idx];
      if (s) goSeat(s);
    },
    goFirstFreeSeatInBlock: (blockIdx) => {
      const s =
        seatsSys.seats.find((item) => item.blockIdx === blockIdx && item.row >= 10 && !item.taken) ||
        seatsSys.seats.find((item) => item.blockIdx === blockIdx && !item.taken);
      if (s) goSeat(s);
    },
    goSkybox,
    goView,
  };

  // Render-on-demand loop
  const prevCamPos = camera.position.clone();
  const prevCamQuat = camera.quaternion.clone();

  function tick(now) {
    requestAnimationFrame(tick);
    perf.recordRafInterval(now);

    if (flight) {
      const elapsed = now - flight.start;
      const rawT = Math.min(1, elapsed / flight.duration);
      const t = easeInOutCubic(rawT);
      camera.position.lerpVectors(flight.fromPos, flight.toPos, t);
      controls.target.lerpVectors(flight.fromTarget, flight.toTarget, t);
      if (Math.abs(camera.fov - flight.toFov) > 0.05) {
        camera.fov = THREE.MathUtils.lerp(flight.fromFov, flight.toFov, t);
        camera.updateProjectionMatrix();
      }
      camera.lookAt(controls.target);
      perf.markDirty();
      if (rawT >= 1) {
        const doneCb = flight.onComplete;
        flight = null;
        if (doneCb) doneCb();
      }
    } else if (controls.enabled) {
      controls.update();
    }

    const camMoved =
      prevCamPos.distanceToSquared(camera.position) > 1e-6 ||
      Math.abs(prevCamQuat.dot(camera.quaternion)) < 0.999999;
    if (camMoved) {
      prevCamPos.copy(camera.position);
      prevCamQuat.copy(camera.quaternion);
      perf.markDirty();
    }

    screensSys.update(camera, now, camMoved || !!flight, pointerDown);

    if (perf.shouldRender(now)) {
      perf.renderNow();
    }
  }

  requestAnimationFrame(tick);
}

boot().catch((err) => {
  console.error('Matchday Arena failed to boot:', err);
});
