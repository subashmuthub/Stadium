import * as THREE from 'three';
import { CSS3DObject } from 'three/addons/renderers/CSS3DRenderer.js';
import { SCREEN_PLAYLISTS } from '../config/playlists.js';

const P_EXP = 3.2;
const RX0 = 50.0;
const RZ0 = 67.0;

function superellipsePoint(theta, offset) {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const exp = 2 / P_EXP;
  return [
    (RX0 + offset) * Math.sign(c) * Math.pow(Math.abs(c), exp),
    (RZ0 + offset) * Math.sign(s) * Math.pow(Math.abs(s), exp),
  ];
}

function superellipseInwardNormal(theta, offset) {
  const eps = 0.001;
  const [x1, z1] = superellipsePoint(theta - eps, offset);
  const [x2, z2] = superellipsePoint(theta + eps, offset);
  let nx = -(z2 - z1);
  let nz = x2 - x1;
  const [px, pz] = superellipsePoint(theta, offset);
  if (nx * -px + nz * -pz < 0) {
    nx = -nx;
    nz = -nz;
  }
  const len = Math.hypot(nx, nz) || 1;
  return [nx / len, nz / len];
}

function createPlaceholderTexture(label = 'MATCHDAY TV') {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 455;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  grad.addColorStop(0, '#170a0d');
  grad.addColorStop(0.5, '#2b0d14');
  grad.addColorStop(1, '#0d0f14');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle pitch line motif
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(canvas.width / 2, canvas.height * 0.52, 48, 0, Math.PI * 2);
  ctx.stroke();

  // Live pill
  ctx.fillStyle = '#e52e2d';
  ctx.beginPath();
  ctx.arc(canvas.width / 2 - 42, canvas.height * 0.44, 5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 18px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('MATCHDAY', canvas.width / 2 + 8, canvas.height * 0.44 + 6);

  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.font = '600 12px system-ui, -apple-system, sans-serif';
  ctx.fillText(label, canvas.width / 2, canvas.height * 0.56);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let ytApiPromise = null;
function loadYouTubeApi() {
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve) => {
    if (window.YT && window.YT.Player) {
      resolve(window.YT);
      return;
    }
    const prevReady = window.onYouTubeIframeAPIReady;
    const timeout = setTimeout(() => resolve(null), 6000);
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timeout);
      if (typeof prevReady === 'function') prevReady();
      resolve(window.YT || null);
    };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.async = true;
    tag.onerror = () => {
      clearTimeout(timeout);
      resolve(null);
    };
    document.head.appendChild(tag);
  });
  return ytApiPromise;
}

export function createLiveScreensSystem(scene, cssScene, preset, onNeedRender) {
  const placeholderTex = createPlaceholderTexture('LIVE SHORTS');
  const placeholderMat = new THREE.MeshBasicMaterial({
    map: placeholderTex,
    side: THREE.FrontSide,
  });
  const bezelMat = new THREE.MeshStandardMaterial({
    color: 0x111318,
    roughness: 0.45,
    metalness: 0.6,
  });
  const holeMat = new THREE.MeshBasicMaterial({
    color: 0x000000,
    opacity: 0,
    transparent: true,
    blending: THREE.NoBlending,
    depthWrite: true,
    side: THREE.FrontSide,
  });

  const screens = [];
  const webglGroup = new THREE.Group();
  webglGroup.name = 'LiveScreens';
  scene.add(webglGroup);

  const playlist = SCREEN_PLAYLISTS.footballShorts;
  const offsets = SCREEN_PLAYLISTS.screenOffsets;

  function addScreen(pos, quat, w, h, label) {
    const id = screens.length;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), placeholderMat);
    mesh.position.copy(pos);
    mesh.quaternion.copy(quat);
    mesh.renderOrder = 2;
    webglGroup.add(mesh);

    // Back plate & slim frame behind screen
    const back = new THREE.Mesh(new THREE.BoxGeometry(w + 0.35, h + 0.35, 0.28), bezelMat);
    back.position.copy(pos).addScaledVector(new THREE.Vector3(0, 0, -1).applyQuaternion(quat), 0.16);
    back.quaternion.copy(quat);
    webglGroup.add(back);

    // CSS3D container (360 x 640 px scaled to exact world meters)
    const domW = 360;
    const domH = 640;
    const el = document.createElement('div');
    el.className = 'css3d-screen';
    el.style.width = `${domW}px`;
    el.style.height = `${domH}px`;
    el.style.background = '#090a0e';
    el.style.overflow = 'hidden';
    el.style.pointerEvents = 'none';

    const playerHost = document.createElement('div');
    playerHost.id = `yt-screen-${id}`;
    playerHost.style.width = '100%';
    playerHost.style.height = '100%';
    el.appendChild(playerHost);

    const cssObj = new CSS3DObject(el);
    cssObj.position.copy(pos);
    cssObj.quaternion.copy(quat);
    cssObj.scale.set(w / domW, h / domH, 1);
    cssObj.visible = false;
    cssScene.add(cssObj);

    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(quat).normalize();
    screens.push({
      id,
      label,
      pos: pos.clone(),
      forward,
      mesh,
      cssObj,
      el,
      playerHost,
      player: null,
      videoIdx: (offsets[id] || id) % playlist.length,
      failedSet: new Set(),
      wantLive: false,
      isPlaying: false,
      isCreating: false,
      lastScore: 0,
    });
  }

  const _lookDummy = new THREE.Object3D();
  function uprightQuatForDir(faceDir) {
    _lookDummy.position.set(0, 0, 0);
    _lookDummy.up.set(0, 1, 0);
    _lookDummy.lookAt(faceDir);
    return _lookDummy.quaternion.clone();
  }

  // 1. Two giant overhead trusses above the pitch, 3 Shorts side by side each (6 total)
  const overheadSpecs = [
    { z: -24, faceDir: new THREE.Vector3(0, -0.22, 1).normalize(), name: 'North Overhead' },
    { z: 24, faceDir: new THREE.Vector3(0, -0.22, -1).normalize(), name: 'South Overhead' },
  ];
  for (const ov of overheadSpecs) {
    // Support frame box spanning the 3 Shorts
    const q = uprightQuatForDir(ov.faceDir);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(19.2, 10.6, 0.5), bezelMat);
    frame.position.set(0, 33.4, ov.z);
    frame.quaternion.copy(q);
    frame.position.addScaledVector(ov.faceDir, -0.32);
    frame.castShadow = true;
    webglGroup.add(frame);

    // Hanger struts up to overhead catwalk (y=39.5)
    for (const sx of [-7.5, 7.5]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.35, 7.0, 0.35), bezelMat);
      strut.position.set(sx, 36.8, ov.z);
      webglGroup.add(strut);
    }

    for (let s = -1; s <= 1; s++) {
      const p = new THREE.Vector3(s * 6.0, 33.4, ov.z);
      addScreen(p, q, 5.4, 9.6, `${ov.name} #${s + 2}`);
    }
  }

  // 2. Eight portrait screens on the hospitality ring (2 per stand)
  // North: sectors 2 & 5; East: sectors 10 & 13; South: sectors 18 & 21; West: sectors 26 & 29
  const ringSectors = [2, 5, 10, 13, 18, 21, 26, 29];
  const thetaStart = Math.PI * 1.25;
  const sectorSpan = (Math.PI * 2) / 32;
  for (let i = 0; i < ringSectors.length; i++) {
    const theta = thetaStart + (ringSectors[i] + 0.5) * sectorSpan;
    const [rx, rz] = superellipsePoint(theta, 22.8);
    const [nx, nz] = superellipseInwardNormal(theta, 22.8);
    const pos = new THREE.Vector3(rx, 15.6, rz);
    const face = new THREE.Vector3(nx, -0.08, nz).normalize();
    const q = uprightQuatForDir(face);
    addScreen(pos, q, 2.35, 4.18, `Ring Screen ${i + 1}`);
  }

  let soundEnabled = false;
  let activeAudioScreenId = -1;
  let lastCameraMoveTime = performance.now();
  let pointerDown = false;
  let lastSwapCheck = 0;
  let nextCreateTime = 0;
  let ytApi = null;
  let ytLoadingStarted = false;

  const camDir = new THREE.Vector3();
  const toScreen = new THREE.Vector3();

  function setScreenPlaying(scr, playing) {
    if (scr.isPlaying === playing) return;
    scr.isPlaying = playing;
    scr.mesh.material = playing ? holeMat : placeholderMat;
    scr.cssObj.visible = playing;
    onNeedRender();
  }

  function mountPlayer(scr) {
    if (scr.player || scr.isCreating) return;
    if (!ytApi || !ytApi.Player) return;
    scr.isCreating = true;

    const vid = playlist[scr.videoIdx % playlist.length];
    try {
      scr.player = new ytApi.Player(scr.playerHost.id, {
        width: '360',
        height: '640',
        videoId: vid,
        playerVars: {
          autoplay: 1,
          mute: 1,
          controls: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
          loop: 1,
          playlist: vid,
        },
        events: {
          onReady: (ev) => {
            scr.isCreating = false;
            if (!scr.wantLive) return;
            ev.target.mute();
            ev.target.playVideo();
          },
          onStateChange: (ev) => {
            const st = ev.data;
            if (st === 1) {
              // PLAYING
              if (scr.wantLive) {
                setScreenPlaying(scr, true);
                syncAudioSelection();
              }
            } else if (st === 0) {
              // ENDED -> advance playlist
              scr.videoIdx = (scr.videoIdx + 1) % playlist.length;
              const nextVid = playlist[scr.videoIdx];
              ev.target.loadVideoById(nextVid);
            } else if (st === 2 && scr.wantLive) {
              // Never stay paused while live
              setTimeout(() => {
                if (scr.wantLive && scr.player) {
                  try { scr.player.playVideo(); } catch {}
                }
              }, 120);
            }
          },
          onError: () => {
            scr.isCreating = false;
            scr.failedSet.add(scr.videoIdx);
            setScreenPlaying(scr, false);
            if (scr.failedSet.size >= playlist.length) return;
            for (let k = 1; k <= playlist.length; k++) {
              const cand = (scr.videoIdx + k) % playlist.length;
              if (!scr.failedSet.has(cand)) {
                scr.videoIdx = cand;
                if (scr.player && scr.wantLive) {
                  try { scr.player.loadVideoById(playlist[cand]); } catch {}
                }
                break;
              }
            }
          },
        },
      });
    } catch {
      scr.isCreating = false;
    }
  }

  function pauseScreen(scr) {
    scr.wantLive = false;
    setScreenPlaying(scr, false);
    if (scr.player) {
      try {
        scr.player.mute();
        scr.player.pauseVideo();
      } catch {}
    }
  }

  function syncAudioSelection() {
    let bestId = -1;
    if (soundEnabled) {
      let bestDist = Infinity;
      for (const s of screens) {
        if (s.wantLive && s.isPlaying && s.lastDist < bestDist) {
          bestDist = s.lastDist;
          bestId = s.id;
        }
      }
    }
    if (bestId === activeAudioScreenId) return;
    if (activeAudioScreenId !== -1 && screens[activeAudioScreenId]?.player) {
      try { screens[activeAudioScreenId].player.mute(); } catch {}
    }
    activeAudioScreenId = bestId;
    if (bestId !== -1 && screens[bestId]?.player) {
      try {
        screens[bestId].player.unMute();
        screens[bestId].player.setVolume(85);
      } catch {}
    }
  }

  function update(camera, now, cameraMoved, isPointerDown) {
    if (cameraMoved) {
      lastCameraMoveTime = now;
    }
    pointerDown = isPointerDown;

    // Wait until camera has been still for 1s (laptop) / 2s (phone) and no finger down
    if (pointerDown || now - lastCameraMoveTime < preset.screenSwapIdleMs) {
      return;
    }
    if (now - lastSwapCheck < 450) return;
    lastSwapCheck = now;

    if (!ytLoadingStarted) {
      ytLoadingStarted = true;
      loadYouTubeApi().then((api) => {
        ytApi = api;
      });
    }

    camera.getWorldDirection(camDir);
    for (const s of screens) {
      toScreen.subVectors(s.pos, camera.position);
      const dist = toScreen.length();
      s.lastDist = dist;
      toScreen.divideScalar(Math.max(dist, 0.001));

      const inFront = toScreen.dot(camDir); // > 0 means in front of camera
      const facingCam = s.forward.dot(toScreen.clone().negate()); // > 0 means screen faces camera
      let score = -1000;
      if (inFront > 0.15 && facingCam > -0.1) {
        score = (inFront * 120 + facingCam * 60) - dist * 0.45;
        if (s.wantLive) score += 18; // hysteresis to avoid flickering
      }
      s.lastScore = score;
    }

    const ranked = [...screens]
      .filter((s) => s.lastScore > -500)
      .sort((a, b) => b.lastScore - a.lastScore);

    const targetIds = new Set(ranked.slice(0, preset.maxLiveScreens).map((s) => s.id));

    for (const s of screens) {
      if (!targetIds.has(s.id) && s.wantLive) {
        pauseScreen(s);
      }
    }

    // Stagger activation of new players ~900 ms apart
    for (const s of ranked) {
      if (!targetIds.has(s.id)) continue;
      if (!s.wantLive) {
        if (now < nextCreateTime) break;
        s.wantLive = true;
        nextCreateTime = now + 900;
        if (s.player) {
          try {
            s.player.mute();
            s.player.playVideo();
            setScreenPlaying(s, true);
          } catch {}
        } else if (ytApi) {
          mountPlayer(s);
        }
        break; // one new player per stagger window
      }
    }

    if (soundEnabled) syncAudioSelection();
  }

  function toggleSound() {
    soundEnabled = !soundEnabled;
    syncAudioSelection();
    return soundEnabled;
  }

  return {
    screens,
    update,
    toggleSound,
    isSoundOn: () => soundEnabled,
    notifyUserActive: () => {
      lastCameraMoveTime = performance.now();
    },
  };
}
