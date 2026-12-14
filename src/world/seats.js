import * as THREE from 'three';

const COL_RED = new THREE.Color(0xd6242a);
const COL_RED_LIT = new THREE.Color(0xff4a36);
const COL_BLUE = new THREE.Color(0x1e4ed8);
const COL_ORANGE = new THREE.Color(0xec6a1a);
const COL_SELECTED = new THREE.Color(0xf25816);
const COL_GREY = new THREE.Color(0xe3e7ee);
const COL_TAKEN_DIM = new THREE.Color(0xb4c2dc);

function mergeBufferGeometries(geos) {
  let totalVerts = 0;
  let totalIdx = 0;
  for (const g of geos) {
    totalVerts += g.attributes.position.count;
    totalIdx += g.index ? g.index.count : g.attributes.position.count;
  }
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const indices = new Uint32Array(totalIdx);

  let vOff = 0;
  let iOff = 0;
  for (const g of geos) {
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const col = g.attributes.color;
    const count = pos.count;

    positions.set(pos.array, vOff * 3);
    normals.set(norm.array, vOff * 3);
    if (col) {
      colors.set(col.array, vOff * 3);
    } else {
      colors.fill(1, vOff * 3, (vOff + count) * 3);
    }

    if (g.index) {
      const src = g.index.array;
      for (let i = 0; i < src.length; i++) {
        indices[iOff + i] = src[i] + vOff;
      }
      iOff += src.length;
    } else {
      for (let i = 0; i < count; i++) {
        indices[iOff + i] = vOff + i;
      }
      iOff += count;
    }
    vOff += count;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  out.setIndex(new THREE.BufferAttribute(indices, 1));
  out.computeBoundingSphere();
  return out;
}

function setVertexColor(geo, r, g, b) {
  const count = geo.attributes.position.count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = r;
    arr[i * 3 + 1] = g;
    arr[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/**
 * Low-poly distant seat (~10-12 triangles total: folded pan + angled backrest).
 */
function createLowPolySeatGeometry() {
  // Single L-shaped 2-quad prism (~10-12 triangles)
  const pan = new THREE.BoxGeometry(0.46, 0.08, 0.42);
  pan.translate(0, 0.28, 0.05);
  setVertexColor(pan, 1, 1, 1);

  const back = new THREE.BoxGeometry(0.46, 0.50, 0.08);
  back.rotateX(-0.12);
  back.translate(0, 0.56, -0.15);
  setVertexColor(back, 1, 1, 1);

  // Strip bottom/hidden faces? Two simple boxes = 24 tris; or ultra-lean wedges = 10 tris!
  // Let's build an exact 10-triangle custom geometry (top+front of pan, front+top+sides of backrest)
  pan.dispose();
  back.dispose();

  const geo = new THREE.BufferGeometry();
  // Vertices for clean low-poly 10-triangle seat
  const v = [
    // Pan top (2 tris)
    -0.23, 0.30, -0.13,   0.23, 0.30, -0.13,   0.23, 0.30,  0.26,  -0.23, 0.30,  0.26,
    // Pan front lip (2 tris)
    -0.23, 0.21,  0.26,   0.23, 0.21,  0.26,   0.23, 0.30,  0.26,  -0.23, 0.30,  0.26,
    // Backrest front (2 tris)
    -0.23, 0.30, -0.13,   0.23, 0.30, -0.13,   0.23, 0.80, -0.20,  -0.23, 0.80, -0.20,
    // Backrest back (2 tris)
     0.23, 0.26, -0.21,  -0.23, 0.26, -0.21,  -0.23, 0.80, -0.26,   0.23, 0.80, -0.26,
    // Backrest top cap (2 tris)
    -0.23, 0.80, -0.20,   0.23, 0.80, -0.20,   0.23, 0.80, -0.26,  -0.23, 0.80, -0.26,
  ];
  const idx = [
    0, 3, 2,  0, 2, 1,
    4, 5, 6,  4, 6, 7,
    8, 9, 10, 8, 10, 11,
    12, 13, 14, 12, 14, 15,
    16, 17, 18, 16, 18, 19,
  ];
  geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  setVertexColor(geo, 1, 1, 1);
  geo.computeBoundingSphere();
  return geo; // Exactly 10 triangles!
}

/**
 * Rounded, high-detail close-up seat matching 04-seat-ticket.jpg:
 * chamfered seat pan, rounded ergonomic backrest, and dark pedestal post.
 */
function createRoundedSeatGeometry() {
  const makeRoundedRectShape = (w, h, r) => {
    const shape = new THREE.Shape();
    const hw = w / 2, hh = h / 2;
    shape.moveTo(-hw + r, -hh);
    shape.lineTo(hw - r, -hh);
    shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
    shape.lineTo(hw, hh - r);
    shape.quadraticCurveTo(hw, hh, hw - r, hh);
    shape.lineTo(-hw + r, hh);
    shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
    shape.lineTo(-hw, -hh + r);
    shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
    return shape;
  };

  // Rounded seat cushion
  const panShape = makeRoundedRectShape(0.41, 0.36, 0.06);
  const pan = new THREE.ExtrudeGeometry(panShape, {
    depth: 0.05,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.025,
    bevelSegments: 3,
    curveSegments: 4,
  });
  pan.rotateX(Math.PI / 2);
  pan.translate(0, 0.32, 0.08);
  setVertexColor(pan, 1, 1, 1);

  // Rounded backrest
  const backShape = makeRoundedRectShape(0.41, 0.45, 0.06);
  const back = new THREE.ExtrudeGeometry(backShape, {
    depth: 0.045,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.022,
    bevelSegments: 3,
    curveSegments: 4,
  });
  back.translate(0, 0.59, -0.17);
  back.rotateX(-0.11);
  setVertexColor(back, 1, 1, 1);

  // Dark pedestal leg + bracket
  const leg = new THREE.BoxGeometry(0.065, 0.30, 0.075);
  leg.translate(0, 0.14, 0.02);
  setVertexColor(leg, 0.16, 0.17, 0.19);

  return mergeBufferGeometries([pan, back, leg]);
}

export async function createSeatsSystem(scene, preset) {
  const [seatsBuf, blocksData] = await Promise.all([
    fetch('assets/data/seats.bin').then((r) => r.arrayBuffer()),
    fetch('assets/data/blocks.json').then((r) => r.json()),
  ]);

  const view = new DataView(seatsBuf);
  const count = view.getUint32(0, true);
  const stride = 24;

  const seats = new Array(count);
  const blockSeatIndices = Array.from({ length: 64 }, () => []);

  for (let i = 0; i < count; i++) {
    const off = 4 + i * stride;
    const seat = {
      id: i,
      x: view.getFloat32(off, true),
      y: view.getFloat32(off + 4, true),
      z: view.getFloat32(off + 8, true),
      yaw: view.getFloat32(off + 12, true),
      standId: view.getUint8(off + 16),
      tier: view.getUint8(off + 17),
      blockIdx: view.getUint8(off + 18),
      row: view.getUint8(off + 19),
      seatNum: view.getUint8(off + 20),
      taken: view.getUint8(off + 21) === 1,
      price: view.getUint16(off + 22, true),
    };
    seats[i] = seat;
    blockSeatIndices[seat.blockIdx].push(i);
  }

  const blocks = blocksData.blocks;
  const skybox18 = blocksData.skybox18;

  // Material (with clearcoat in ?hq mode)
  const MatClass = preset.clearcoatSeats ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  const seatMat = new MatClass({
    color: 0xffffff,
    vertexColors: true,
    roughness: preset.clearcoatSeats ? 0.35 : 0.48,
    metalness: 0.06,
    ...(preset.clearcoatSeats ? { clearcoat: 0.55, clearcoatRoughness: 0.25 } : {}),
  });

  const lowGeo = createLowPolySeatGeometry();
  const highGeo = createRoundedSeatGeometry();

  const group = new THREE.Group();
  group.name = 'SeatsRoot';
  scene.add(group);

  const dummy = new THREE.Object3D();
  const blockMeshes = new Array(64);
  const blockMinBounds = new Array(64);

  for (let b = 0; b < 64; b++) {
    const indices = blockSeatIndices[b];
    const mesh = new THREE.InstancedMesh(lowGeo, seatMat, indices.length);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { blockIdx: b, standId: blocks[b].standId };

    const box = new THREE.Box3();
    for (let j = 0; j < indices.length; j++) {
      const s = seats[indices[j]];
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      mesh.setMatrixAt(j, dummy.matrix);
      mesh.setColorAt(j, s.taken ? COL_BLUE : COL_RED);
      box.expandByPoint(dummy.position);
    }
    box.expandByScalar(1.2);
    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);
    mesh.boundingSphere = sphere;
    mesh.boundingBox = box;
    mesh.frustumCulled = true;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    blockMeshes[b] = mesh;
    blockMinBounds[b] = sphere;
    group.add(mesh);
  }

  // Single high-detail rounded seat mesh reused for whichever block is zoomed in
  const maxBlockSize = Math.max(...blockSeatIndices.map((arr) => arr.length));
  const highDetailMesh = new THREE.InstancedMesh(highGeo, seatMat, maxBlockSize);
  highDetailMesh.castShadow = true;
  highDetailMesh.receiveShadow = true;
  highDetailMesh.frustumCulled = false;
  highDetailMesh.visible = false;
  highDetailMesh.count = 0;
  group.add(highDetailMesh);

  let activeBlockIdx = -1;
  let hoveredStandId = -1;
  let hoveredBlockIdx = -1;
  let selectedSeatId = -1;

  function paintBlock(b) {
    const indices = blockSeatIndices[b];
    const isStandLit = hoveredStandId === blocks[b].standId && activeBlockIdx === -1;
    const isBlockLit = hoveredBlockIdx === b || activeBlockIdx === b;
    const targetMesh = activeBlockIdx === b ? highDetailMesh : blockMeshes[b];
    const hasSelectedHere = selectedSeatId !== -1 && seats[selectedSeatId].blockIdx === b;

    for (let j = 0; j < indices.length; j++) {
      const s = seats[indices[j]];
      let col;
      if (hasSelectedHere) {
        if (s.id === selectedSeatId) {
          col = COL_SELECTED;
        } else if (s.taken) {
          col = COL_TAKEN_DIM;
        } else {
          col = COL_GREY;
        }
      } else if (s.taken) {
        col = COL_BLUE;
      } else if (isBlockLit) {
        col = COL_ORANGE;
      } else if (isStandLit) {
        col = COL_RED_LIT;
      } else {
        col = COL_RED;
      }
      targetMesh.setColorAt(j, col);
    }
    if (targetMesh.instanceColor) targetMesh.instanceColor.needsUpdate = true;
  }

  function setHoveredStand(standId) {
    if (hoveredStandId === standId) return false;
    const prev = hoveredStandId;
    hoveredStandId = standId;
    for (let b = 0; b < 64; b++) {
      if (blocks[b].standId === prev || blocks[b].standId === standId) {
        paintBlock(b);
      }
    }
    return true;
  }

  function setHoveredBlock(blockIdx) {
    if (hoveredBlockIdx === blockIdx) return false;
    const prev = hoveredBlockIdx;
    hoveredBlockIdx = blockIdx;
    if (prev !== -1) paintBlock(prev);
    if (blockIdx !== -1) paintBlock(blockIdx);
    return true;
  }

  function setActiveBlock(blockIdx) {
    if (activeBlockIdx === blockIdx) return false;
    const prev = activeBlockIdx;
    if (prev !== -1) {
      blockMeshes[prev].visible = true;
    }
    activeBlockIdx = blockIdx;
    if (blockIdx === -1) {
      highDetailMesh.visible = false;
      highDetailMesh.count = 0;
      if (prev !== -1) paintBlock(prev);
      return true;
    }

    blockMeshes[blockIdx].visible = false;
    const indices = blockSeatIndices[blockIdx];
    highDetailMesh.count = indices.length;
    for (let j = 0; j < indices.length; j++) {
      const s = seats[indices[j]];
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      highDetailMesh.setMatrixAt(j, dummy.matrix);
    }
    highDetailMesh.instanceMatrix.needsUpdate = true;
    highDetailMesh.computeBoundingSphere();
    highDetailMesh.visible = true;
    paintBlock(blockIdx);
    if (prev !== -1) paintBlock(prev);
    return true;
  }

  function setSelectedSeat(seatId) {
    if (selectedSeatId === seatId) return false;
    const prevBlock = selectedSeatId !== -1 ? seats[selectedSeatId].blockIdx : -1;
    selectedSeatId = seatId;
    if (prevBlock !== -1) paintBlock(prevBlock);
    if (seatId !== -1) paintBlock(seats[seatId].blockIdx);
    return true;
  }

  function markSeatTaken(seatId) {
    const s = seats[seatId];
    if (!s || s.taken) return;
    s.taken = true;
    blocks[s.blockIdx].availableSeats = Math.max(0, blocks[s.blockIdx].availableSeats - 1);
    paintBlock(s.blockIdx);
  }

  function getStandStats(standId) {
    let left = 0;
    let minPrice = Infinity;
    let name = '';
    for (const b of blocks) {
      if (b.standId === standId) {
        left += b.availableSeats;
        if (b.price < minPrice) minPrice = b.price;
        name = b.standName;
      }
    }
    return { standId, standName: name, availableSeats: left, minPrice };
  }

  function pickBlockByRay(raycaster, standFilter = -1) {
    let bestBlock = -1;
    let bestDist = Infinity;
    for (let b = 0; b < 64; b++) {
      if (standFilter !== -1 && blocks[b].standId !== standFilter) continue;
      if (!raycaster.ray.intersectsSphere(blockMinBounds[b])) continue;
      const mesh = activeBlockIdx === b ? highDetailMesh : blockMeshes[b];
      const wasVisible = mesh.visible;
      mesh.visible = true;
      const hits = raycaster.intersectObject(mesh, false);
      mesh.visible = wasVisible;
      if (hits.length > 0 && hits[0].distance < bestDist) {
        bestDist = hits[0].distance;
        bestBlock = b;
      }
    }
    return bestBlock;
  }

  function pickSeatInActiveBlock(raycaster) {
    if (activeBlockIdx === -1) return null;
    const hits = raycaster.intersectObject(highDetailMesh, false);
    if (hits.length === 0) return null;
    const instId = hits[0].instanceId;
    if (instId === undefined) return null;
    const seatIdx = blockSeatIndices[activeBlockIdx][instId];
    return seats[seatIdx] || null;
  }

  return {
    seats,
    blocks,
    skybox18,
    blockMeshes,
    highDetailMesh,
    setHoveredStand,
    setHoveredBlock,
    setActiveBlock,
    setSelectedSeat,
    markSeatTaken,
    getStandStats,
    pickBlockByRay,
    pickSeatInActiveBlock,
    getActiveBlockIdx: () => activeBlockIdx,
  };
}

