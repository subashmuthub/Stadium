/**
 * Build the Matchday Arena 3D stadium model (assets/models/stadium.glb),
 * 50,000-seat instancing layout (assets/data/seats.bin), and block metadata (assets/data/blocks.json).
 *
 * Coordinate system:
 *   Y-up, meters. Pitch centered at (0, 0, 0).
 *   North = -Z, South = +Z, East = +X, West = -X.
 *
 * Usage: node scripts/build-stadium.js
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();
const OUT_GLB = path.join(ROOT, 'assets', 'models', 'stadium.glb');
const OUT_SEATS = path.join(ROOT, 'assets', 'data', 'seats.bin');
const OUT_BLOCKS = path.join(ROOT, 'assets', 'data', 'blocks.json');

// Superellipse bowl shape parameter
const P_EXP = 3.2;
const RX0 = 50.0;
const RZ0 = 67.0;

function superellipsePoint(theta, offset) {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const exp = 2 / P_EXP;
  const rx = RX0 + offset;
  const rz = RZ0 + offset;
  const x = rx * Math.sign(c) * Math.pow(Math.abs(c), exp);
  const z = rz * Math.sign(s) * Math.pow(Math.abs(s), exp);
  return [x, z];
}

function superellipseInwardNormal(theta, offset) {
  const eps = 0.001;
  const [x1, z1] = superellipsePoint(theta - eps, offset);
  const [x2, z2] = superellipsePoint(theta + eps, offset);
  // Tangent along increasing theta (clockwise in X-Z since +X=0, +Z=pi/2)
  const tx = x2 - x1;
  const tz = z2 - z1;
  // Inward normal points toward origin
  let nx = -tz;
  let nz = tx;
  const [px, pz] = superellipsePoint(theta, offset);
  if (nx * -px + nz * -pz < 0) {
    nx = -nx;
    nz = -nz;
  }
  const len = Math.hypot(nx, nz) || 1;
  return [nx / len, nz / len];
}

// Deterministic PRNG (Mulberry32) so seat availability & layout are reproducible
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

// Simple mesh builder accumulating triangles per material
class MeshBuilder {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.uvs = [];
    this.indices = [];
  }

  addVertex(x, y, z, nx, ny, nz, u = 0, v = 0) {
    const idx = this.positions.length / 3;
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.uvs.push(u, v);
    return idx;
  }

  addQuad(p0, p1, p2, p3, uv0 = [0, 0], uv1 = [1, 0], uv2 = [1, 1], uv3 = [0, 1]) {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p3[0] - p0[0], vy = p3[1] - p0[1], vz = p3[2] - p0[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;

    const i0 = this.addVertex(p0[0], p0[1], p0[2], nx, ny, nz, uv0[0], uv0[1]);
    const i1 = this.addVertex(p1[0], p1[1], p1[2], nx, ny, nz, uv1[0], uv1[1]);
    const i2 = this.addVertex(p2[0], p2[1], p2[2], nx, ny, nz, uv2[0], uv2[1]);
    const i3 = this.addVertex(p3[0], p3[1], p3[2], nx, ny, nz, uv3[0], uv3[1]);
    this.indices.push(i0, i1, i2, i0, i2, i3);
  }

  addBox(cx, cy, cz, sx, sy, sz, rotY = 0) {
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const c = Math.cos(rotY), s = Math.sin(rotY);
    const xf = (x, y, z) => [cx + x * c + z * s, cy + y, cz - x * s + z * c];

    const p000 = xf(-hx, -hy, -hz);
    const p100 = xf(hx, -hy, -hz);
    const p110 = xf(hx, hy, -hz);
    const p010 = xf(-hx, hy, -hz);
    const p001 = xf(-hx, -hy, hz);
    const p101 = xf(hx, -hy, hz);
    const p111 = xf(hx, hy, hz);
    const p011 = xf(-hx, hy, hz);

    // +Z, -Z, +X, -X, +Y, -Y (CCW outside)
    this.addQuad(p001, p101, p111, p011);
    this.addQuad(p100, p000, p010, p110);
    this.addQuad(p101, p100, p110, p111);
    this.addQuad(p000, p001, p011, p010);
    this.addQuad(p011, p111, p110, p010);
    this.addQuad(p000, p100, p101, p001);
  }

  addBeam(a, b, thickness, height) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return;
    // Build orthonormal basis around beam axis
    const fx = dx / len, fy = dy / len, fz = dz / len;
    let ux = 0, uy = 1, uz = 0;
    if (Math.abs(fy) > 0.95) { ux = 1; uy = 0; uz = 0; }
    // right = f x u
    let rx = fy * uz - fz * uy;
    let ry = fz * ux - fx * uz;
    let rz = fx * uy - fy * ux;
    const rlen = Math.hypot(rx, ry, rz) || 1;
    rx /= rlen; ry /= rlen; rz /= rlen;
    // up = r x f
    const vx = ry * fz - rz * fy;
    const vy = rz * fx - rx * fz;
    const vz = rx * fy - ry * fx;

    const hw = thickness * 0.5;
    const hh = height * 0.5;
    const pt = (end, sr, sv) => [
      end[0] + rx * sr * hw + vx * sv * hh,
      end[1] + ry * sr * hw + vy * sv * hh,
      end[2] + rz * sr * hw + vz * sv * hh,
    ];

    const a00 = pt(a, -1, -1), a10 = pt(a, 1, -1), a11 = pt(a, 1, 1), a01 = pt(a, -1, 1);
    const b00 = pt(b, -1, -1), b10 = pt(b, 1, -1), b11 = pt(b, 1, 1), b01 = pt(b, -1, 1);

    this.addQuad(a00, b00, b01, a01);
    this.addQuad(b10, a10, a11, b11);
    this.addQuad(a01, b01, b11, a11);
    this.addQuad(b00, a00, a10, b10);
    this.addQuad(a00, a01, a11, a10);
    this.addQuad(b10, b11, b01, b00);
  }

  addCylinder(cx, yBottom, yTop, radius, segments = 16) {
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const x0 = cx[0] + Math.cos(a0) * radius;
      const z0 = cx[1] + Math.sin(a0) * radius;
      const x1 = cx[0] + Math.cos(a1) * radius;
      const z1 = cx[1] + Math.sin(a1) * radius;
      this.addQuad([x0, yBottom, z0], [x1, yBottom, z1], [x1, yTop, z1], [x0, yTop, z0]);
    }
    // Top cap
    for (let i = 1; i < segments - 1; i++) {
      const a0 = 0;
      const a1 = (i / segments) * Math.PI * 2;
      const a2 = ((i + 1) / segments) * Math.PI * 2;
      const i0 = this.addVertex(cx[0] + Math.cos(a0) * radius, yTop, cx[1] + Math.sin(a0) * radius, 0, 1, 0);
      const i1 = this.addVertex(cx[0] + Math.cos(a2) * radius, yTop, cx[1] + Math.sin(a2) * radius, 0, 1, 0);
      const i2 = this.addVertex(cx[0] + Math.cos(a1) * radius, yTop, cx[1] + Math.sin(a1) * radius, 0, 1, 0);
      this.indices.push(i0, i1, i2);
    }
  }

  addCone(cx, yBottom, yTop, rBottom, rTop, segments = 16) {
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      this.addQuad(
        [cx[0] + Math.cos(a0) * rBottom, yBottom, cx[1] + Math.sin(a0) * rBottom],
        [cx[0] + Math.cos(a1) * rBottom, yBottom, cx[1] + Math.sin(a1) * rBottom],
        [cx[0] + Math.cos(a1) * rTop, yTop, cx[1] + Math.sin(a1) * rTop],
        [cx[0] + Math.cos(a0) * rTop, yTop, cx[1] + Math.sin(a0) * rTop]
      );
    }
  }
}

/**
 * Stand assignment for 32 sectors.
 * Theta: 0 = +X (East), pi/2 = +Z (South), pi = -X (West), 3pi/2 = -Z (North).
 * Sector s runs across theta centered so each stand has 8 contiguous sectors:
 *   North (-Z): sectors 20..27 -> blocks 101..108, 201..208 (so Block 107 is North Stand Lower!)
 *   East  (+X): sectors 28..31, 0..3 -> mapped nicely!
 * Actually, let's map sector index directly clockwise starting at North-West (-225 deg) so:
 *   North Stand (-Z): s = 0..7   -> Lower 101..108, Upper 201..208
 *   East  Stand (+X): s = 8..15  -> Lower 109..116, Upper 209..216 (or alias/display block numbers)
 *   South Stand (+Z): s = 16..23 -> Lower 117..124, Upper 217..224
 *   West  Stand (-X): s = 24..31 -> Lower 125..132, Upper 225..232
 * Wait: Prompt 1 mentions "East Stand · Upper tier · Block 231". If we start sector 0 at North-East or label East with 225..232 or rotate sector 0 to South-West:
 * Let's check! If North = 0..7 (101..108, 201..208 -> matches screenshot "North Stand · Block 107"!),
 * and West = 8..15, South = 16..23, East = 24..31 (counter-clockwise from North!) -> then East Stand Upper is 225..232, which includes Block 231!
 * Let's verify:
 *   North (-Z): theta in [5pi/4, 7pi/4] -> s = 0..7 (left-to-right when facing North from pitch: West->East, so 107 is center-right of North Stand, EXACTLY as in screenshot 02-stand.jpg!)
 *   Wait: in screenshot 02-stand.jpg, Block 107 is center-right of North Stand!
 *   From the pitch looking North (-Z), left is West (-X, theta=pi) and right is East (+X, theta=0 / 2pi).
 *   Increasing theta from 5pi/4 (-X, -Z) through 3pi/2 (-Z) to 7pi/4 (+X, -Z) goes left-to-right across North Stand!
 *   AND continuing increasing theta:
 *     - theta in [7pi/4, 9pi/4] (wrapping 2pi = +X) is EAST STAND -> Wait: if s = 24..31 is East Stand, let's check order!
 *     Wait: North (0..7: 5pi/4 -> 7pi/4), East (8..15: 7pi/4 -> pi/4), South (16..23: pi/4 -> 3pi/4), West (24..31: 3pi/4 -> 5pi/4).
 *     What if East is 225..232? We can give each block its sequential sector index `0..31` AND a stadium block code (e.g. North `101..108 / 201..208`, East `125..132 / 225..232` or `109..116 / 209..216`). Even cleaner: use North `101..108 / 201..208`, South `109..116 / 209..216`, West `117..124 / 217..224`, East `125..132 / 225..232` — then BOTH `Block 107` (North Lower) AND `Block 231` (East Upper) exist naturally!
 */
function getStandInfo(sector) {
  if (sector < 8) {
    return { standId: 0, standName: 'North Stand', gatePrefix: 'N', displayNum: 1 + sector };
  }
  if (sector < 16) {
    return { standId: 1, standName: 'East Stand', gatePrefix: 'E', displayNum: 25 + (sector - 8) };
  }
  if (sector < 24) {
    return { standId: 2, standName: 'South Stand', gatePrefix: 'S', displayNum: 9 + (sector - 16) };
  }
  return { standId: 3, standName: 'West Stand', gatePrefix: 'W', displayNum: 17 + (sector - 24) };
}

async function buildStadium() {
  const rng = mulberry32(20260523);

  // Materials bucket
  const mats = {
    concrete: new MeshBuilder(),
    concreteDark: new MeshBuilder(),
    facade: new MeshBuilder(),
    glass: new MeshBuilder(),
    roofSteel: new MeshBuilder(),
    roofGlass: new MeshBuilder(),
    pitchStripeA: new MeshBuilder(),
    pitchStripeB: new MeshBuilder(),
    pitchLines: new MeshBuilder(),
    goalWhite: new MeshBuilder(),
    ledRed: new MeshBuilder(),
    whiteTent: new MeshBuilder(),
    leatherBrown: new MeshBuilder(),
    skyboxWarm: new MeshBuilder(),
  };

  // 1. PITCH & SURROUNDING APRON
  // Outer asphalt/concrete pitch apron (-51..51, -68..68) - CCW winding for +Y upward normal
  mats.concreteDark.addQuad(
    [-51, 0.02, 68], [51, 0.02, 68], [51, 0.02, -68], [-51, 0.02, -68]
  );
  // Grass apron outside touchlines
  mats.pitchStripeA.addQuad(
    [-39, 0.04, 57.5], [39, 0.04, 57.5], [39, 0.04, -57.5], [-39, 0.04, -57.5]
  );
  // 18 mowed grass stripes across Z (-52.5 to +52.5)
  const stripeCount = 18;
  const pitchLen = 105;
  const stripeLen = pitchLen / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    const z0 = -52.5 + i * stripeLen;
    const z1 = z0 + stripeLen;
    const b = i % 2 === 0 ? mats.pitchStripeA : mats.pitchStripeB;
    b.addQuad([-34, 0.055, z1], [34, 0.055, z1], [34, 0.055, z0], [-34, 0.055, z0]);
  }

  // White pitch markings (y = 0.075)
  const lw = 0.16;
  const addLine = (x0, z0, x1, z1) => {
    const dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return;
    const nx = (-dz / len) * (lw * 0.5);
    const nz = (dx / len) * (lw * 0.5);
    mats.pitchLines.addQuad(
      [x0 - nx, 0.075, z0 - nz],
      [x0 + nx, 0.075, z0 + nz],
      [x1 + nx, 0.075, z1 + nz],
      [x1 - nx, 0.075, z1 - nz]
    );
  };
  const addCircle = (cx, cz, r, segs = 48, a0 = 0, a1 = Math.PI * 2) => {
    for (let i = 0; i < segs; i++) {
      const t0 = a0 + (i / segs) * (a1 - a0);
      const t1 = a0 + ((i + 1) / segs) * (a1 - a0);
      addLine(cx + Math.cos(t0) * r, cz + Math.sin(t0) * r, cx + Math.cos(t1) * r, cz + Math.sin(t1) * r);
    }
  };
  // Outer touchlines & halfway line
  addLine(-34, -52.5, 34, -52.5);
  addLine(-34, 52.5, 34, 52.5);
  addLine(-34, -52.5, -34, 52.5);
  addLine(34, -52.5, 34, 52.5);
  addLine(-34, 0, 34, 0);
  addCircle(0, 0, 9.15, 56);
  // Center spot
  addCircle(0, 0, 0.28, 12);
  // Penalty areas & 6-yard boxes (both ends)
  for (const s of [-1, 1]) {
    const gz = s * 52.5;
    const dir = -s;
    addLine(-20.16, gz, -20.16, gz + dir * 16.5);
    addLine(20.16, gz, 20.16, gz + dir * 16.5);
    addLine(-20.16, gz + dir * 16.5, 20.16, gz + dir * 16.5);
    addLine(-9.16, gz, -9.16, gz + dir * 5.5);
    addLine(9.16, gz, 9.16, gz + dir * 5.5);
    addLine(-9.16, gz + dir * 5.5, 9.16, gz + dir * 5.5);
    // Penalty arc
    const pcz = gz + dir * 11.0;
    const arcHalf = Math.acos(5.5 / 9.15);
    const baseAngle = s === -1 ? Math.PI / 2 : -Math.PI / 2;
    addCircle(0, pcz, 9.15, 20, baseAngle - arcHalf, baseAngle + arcHalf);
    // Corner arcs
    addCircle(-34, gz, 1.0, 8, s === -1 ? 0 : -Math.PI / 2, s === -1 ? Math.PI / 2 : 0);
    addCircle(34, gz, 1.0, 8, s === -1 ? Math.PI / 2 : Math.PI, s === -1 ? Math.PI : Math.PI * 1.5);

    // 3D Goal frame + net lines
    const gw = 3.66, gh = 2.44, gd = 2.0;
    const bz = gz + s * gd;
    mats.goalWhite.addBeam([-gw, 0, gz], [-gw, gh, gz], 0.12, 0.12);
    mats.goalWhite.addBeam([gw, 0, gz], [gw, gh, gz], 0.12, 0.12);
    mats.goalWhite.addBeam([-gw, gh, gz], [gw, gh, gz], 0.12, 0.12);
    mats.goalWhite.addBeam([-gw, gh, gz], [-gw, gh, bz], 0.08, 0.08);
    mats.goalWhite.addBeam([gw, gh, gz], [gw, gh, bz], 0.08, 0.08);
    mats.goalWhite.addBeam([-gw, 0, bz], [-gw, gh, bz], 0.08, 0.08);
    mats.goalWhite.addBeam([gw, 0, bz], [gw, gh, bz], 0.08, 0.08);
    mats.goalWhite.addBeam([-gw, 0, bz], [gw, 0, bz], 0.08, 0.08);
    mats.goalWhite.addBeam([-gw, gh, bz], [gw, gh, bz], 0.08, 0.08);
    // Net grid
    for (let nx = -3.2; nx <= 3.21; nx += 0.45) {
      mats.goalWhite.addBeam([nx, 0, bz], [nx, gh, bz], 0.018, 0.018);
      mats.goalWhite.addBeam([nx, gh, bz], [nx, gh, gz], 0.018, 0.018);
    }
    for (let ny = 0.4; ny <= gh; ny += 0.4) {
      mats.goalWhite.addBeam([-gw, ny, bz], [gw, ny, bz], 0.018, 0.018);
      mats.goalWhite.addBeam([-gw, ny, gz], [-gw, ny, bz], 0.018, 0.018);
      mats.goalWhite.addBeam([gw, ny, gz], [gw, ny, bz], 0.018, 0.018);
    }
  }

  // Red perimeter LED advertising boards around pitch (segmented panels as in screenshot 05)
  for (let z = -55; z <= 55; z += 6) {
    if (Math.abs(z) < 52) {
      mats.ledRed.addBox(-37.5, 0.6, z, 0.3, 1.1, 5.4, 0);
      mats.ledRed.addBox(37.5, 0.6, z, 0.3, 1.1, 5.4, 0);
    }
  }
  for (let x = -33; x <= 33; x += 6) {
    mats.ledRed.addBox(x, 0.6, -57.2, 5.4, 1.1, 0.3, 0);
    mats.ledRed.addBox(x, 0.6, 57.2, 5.4, 1.1, 0.3, 0);
  }
  // Team dugouts on East/West sideline
  mats.concreteDark.addBox(40.5, 1.1, -14, 2.2, 2.2, 11.0, 0);
  mats.concreteDark.addBox(40.5, 1.1, 14, 2.2, 2.2, 11.0, 0);

  // 2. BOWL TIERS, HOSPITALITY RING, OUTER FACADE & 50,000 SEATS
  const NUM_SECTORS = 32;
  const LOWER_ROWS = 24;
  const UPPER_ROWS = 30;
  const LOWER_D0 = 0.8;
  const LOWER_DR = 0.92;
  const LOWER_Y0 = 2.0;
  const LOWER_DY = 0.46;

  const HOSP_D0 = 23.2;
  const HOSP_D1 = 29.2;
  const HOSP_Y0 = 13.4;
  const HOSP_Y1 = 17.8;

  const UPPER_D0 = 26.8;
  const UPPER_DR = 0.88;
  const UPPER_Y0 = 18.2;
  const UPPER_DY = 0.60;

  const OUTER_D = 54.5;
  const ROOF_Y = 39.0;

  const seatsList = []; // { x, y, z, yaw, standId, tier, sector, blockIdx, row, seatNum, price, taken }
  const blocksMeta = [];

  // Build concrete bowl rings per sector & collect seats
  const ringSegs = 64;
  const addBowlStepRing = (dIn, dOut, yBottom, yTop, builder) => {
    for (let i = 0; i < ringSegs; i++) {
      const t0 = (i / ringSegs) * Math.PI * 2;
      const t1 = ((i + 1) / ringSegs) * Math.PI * 2;
      const [ix0, iz0] = superellipsePoint(t0, dIn);
      const [ix1, iz1] = superellipsePoint(t1, dIn);
      const [ox0, oz0] = superellipsePoint(t0, dOut);
      const [ox1, oz1] = superellipsePoint(t1, dOut);
      // Top tread
      builder.addQuad([ix0, yTop, iz0], [ix1, yTop, iz1], [ox1, yTop, oz1], [ox0, yTop, oz0]);
      // Front riser
      builder.addQuad([ix0, yBottom, iz0], [ix1, yBottom, iz1], [ix1, yTop, iz1], [ix0, yTop, iz0]);
    }
  };

  // Front parapet wall around pitch
  addBowlStepRing(-0.2, LOWER_D0, 0.0, LOWER_Y0, mats.concreteDark);

  // Lower tier concrete steps
  for (let r = 0; r < LOWER_ROWS; r++) {
    const d0 = LOWER_D0 + r * LOWER_DR;
    const d1 = d0 + LOWER_DR;
    const y0 = LOWER_Y0 + r * LOWER_DY;
    const y1 = y0 + LOWER_DY;
    addBowlStepRing(d0, d1, y0, y1, mats.concrete);
  }

  // Hospitality ring floor, glass curtain wall, mullions & soffit
  addBowlStepRing(HOSP_D0, HOSP_D1, HOSP_Y0 - 0.5, HOSP_Y0, mats.concreteDark);
  addBowlStepRing(HOSP_D0, HOSP_D1, HOSP_Y1 - 0.4, HOSP_Y1, mats.concreteDark);
  // Glass band
  for (let i = 0; i < ringSegs; i++) {
    const t0 = (i / ringSegs) * Math.PI * 2;
    const t1 = ((i + 1) / ringSegs) * Math.PI * 2;
    const [gx0, gz0] = superellipsePoint(t0, HOSP_D0 + 1.2);
    const [gx1, gz1] = superellipsePoint(t1, HOSP_D0 + 1.2);
    mats.glass.addQuad([gx0, HOSP_Y0, gz0], [gx1, HOSP_Y0, gz1], [gx1, HOSP_Y1 - 0.4, gz1], [gx0, HOSP_Y1 - 0.4, gz0]);
    // Mullion post
    mats.roofSteel.addBeam([gx0, HOSP_Y0, gz0], [gx0, HOSP_Y1 - 0.4, gz0], 0.14, 0.14);
  }

  // Upper tier concrete steps
  for (let r = 0; r < UPPER_ROWS; r++) {
    const d0 = UPPER_D0 + r * UPPER_DR;
    const d1 = d0 + UPPER_DR;
    const y0 = UPPER_Y0 + r * UPPER_DY;
    const y1 = y0 + UPPER_DY;
    addBowlStepRing(d0, d1, y0, y1, mats.concrete);
  }

  // Outer drum facade + concrete columns
  for (let i = 0; i < ringSegs; i++) {
    const t0 = (i / ringSegs) * Math.PI * 2;
    const t1 = ((i + 1) / ringSegs) * Math.PI * 2;
    const [ox0, oz0] = superellipsePoint(t0, OUTER_D);
    const [ox1, oz1] = superellipsePoint(t1, OUTER_D);
    mats.facade.addQuad([ox0, 0, oz0], [ox1, 0, oz1], [ox1, ROOF_Y - 1.0, oz1], [ox0, ROOF_Y - 1.0, oz0]);
    if (i % 2 === 0) {
      const [px0, pz0] = superellipsePoint(t0, OUTER_D + 1.4);
      mats.concrete.addBox(px0, ROOF_Y * 0.5, pz0, 1.4, ROOF_Y, 1.4, -t0);
      // Red pinnacle tip on outer column (matches 02-stand.jpg!)
      mats.ledRed.addBox(px0, ROOF_Y + 1.2, pz0, 0.9, 2.4, 0.9, -t0);
    }
  }
  // Upper outer parapet ring
  addBowlStepRing(UPPER_D0 + UPPER_ROWS * UPPER_DR, OUTER_D + 0.5, ROOF_Y - 2.0, ROOF_Y - 1.0, mats.concreteDark);

  // 4 Corner Stair Towers + Floodlight Pylons + Conical White Canopies (matches 01-aerial.jpg!)
  const cornerAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
  for (const ang of cornerAngles) {
    const [tx, tz] = superellipsePoint(ang, OUTER_D + 14.0);
    const [bx, bz] = superellipsePoint(ang, OUTER_D);
    // Skybridge from stadium to corner tower
    mats.concrete.addBeam([bx, 18.0, bz], [tx, 18.0, tz], 4.2, 2.8);
    // Corner tower drum & floodlight mast
    mats.concreteDark.addCylinder([tx, tz], 0, 24.0, 5.2, 20);
    mats.concrete.addCylinder([tx, tz], 24.0, 32.0, 3.6, 16);
    mats.facade.addCylinder([tx, tz], 32.0, 48.0, 2.2, 16);
    mats.whiteTent.addCone([tx, tz], 0.2, 5.5, 9.0, 1.2, 16);
  }

  // South Main Entrance Pavilion (bottom of 01-aerial.jpg)
  mats.concrete.addBox(0, 13.0, RZ0 + OUTER_D + 7.5, 30.0, 26.0, 14.0, 0);
  mats.glass.addBox(0, 15.0, RZ0 + OUTER_D + 14.6, 22.0, 18.0, 0.5, 0);
  mats.ledRed.addBox(0, 7.0, RZ0 + OUTER_D + 14.9, 12.0, 3.2, 0.3, 0);
  // Diagonal tubular escalator bridges on South-East side
  mats.glass.addBeam([14, 16, RZ0 + OUTER_D + 10], [42, 4, RZ0 + OUTER_D + 16], 3.2, 3.2);
  mats.glass.addBeam([14, 24, RZ0 + OUTER_D + 6], [42, 18, RZ0 + OUTER_D + 12], 3.0, 3.0);

  // 3. STEEL ROOF TRUSSES & POLYCARBONATE CANOPY
  // 32 radial trusses + 4 concentric purlin rings + central catwalk spine (throws crisp striped shadows!)
  const roofDInner = -3.0; // overhangs pitch touchline slightly
  const roofDOuter = OUTER_D + 2.0;
  for (let s = 0; s < NUM_SECTORS; s++) {
    const theta = (s / NUM_SECTORS) * Math.PI * 2;
    const [ix, iz] = superellipsePoint(theta, roofDInner);
    const [ox, oz] = superellipsePoint(theta, roofDOuter);
    // Top chord & bottom chord of radial truss
    mats.roofSteel.addBeam([ix, ROOF_Y + 1.8, iz], [ox, ROOF_Y + 2.6, oz], 0.45, 0.55);
    mats.roofSteel.addBeam([ix, ROOF_Y - 0.6, iz], [ox, ROOF_Y + 0.2, oz], 0.45, 0.55);
    // Diagonal web struts along the radial truss
    const steps = 6;
    for (let k = 0; k < steps; k++) {
      const f0 = k / steps;
      const f1 = (k + 1) / steps;
      const x0 = ix + (ox - ix) * f0, z0 = iz + (oz - iz) * f0;
      const x1 = ix + (ox - ix) * f1, z1 = iz + (oz - iz) * f1;
      const yB0 = ROOF_Y - 0.6 + 0.8 * f0, yT0 = ROOF_Y + 1.8 + 0.8 * f0;
      const yB1 = ROOF_Y - 0.6 + 0.8 * f1, yT1 = ROOF_Y + 1.8 + 0.8 * f1;
      mats.roofSteel.addBeam([x0, yB0, z0], [x0, yT0, z0], 0.25, 0.25);
      mats.roofSteel.addBeam([x0, yB0, z0], [x1, yT1, z1], 0.22, 0.22);
    }
  }

  // Concentric roof purlin rings + translucent roof glass over upper tier
  const purlinOffsets = [roofDInner, 10.0, 24.0, 39.0, roofDOuter];
  for (const dOff of purlinOffsets) {
    for (let i = 0; i < ringSegs; i++) {
      const t0 = (i / ringSegs) * Math.PI * 2;
      const t1 = ((i + 1) / ringSegs) * Math.PI * 2;
      const [x0, z0] = superellipsePoint(t0, dOff);
      const [x1, z1] = superellipsePoint(t1, dOff);
      const frac = (dOff - roofDInner) / (roofDOuter - roofDInner);
      const y = ROOF_Y + 1.8 + frac * 0.8;
      mats.roofSteel.addBeam([x0, y, z0], [x1, y, z1], 0.42, 0.42);
    }
  }
  // Translucent roof skin over outer 65% of roof (leaves inner truss open for crisp truss shadows!)
  for (let i = 0; i < ringSegs; i++) {
    const t0 = (i / ringSegs) * Math.PI * 2;
    const t1 = ((i + 1) / ringSegs) * Math.PI * 2;
    const [ix0, iz0] = superellipsePoint(t0, 24.0);
    const [ix1, iz1] = superellipsePoint(t1, 24.0);
    const [ox0, oz0] = superellipsePoint(t0, roofDOuter);
    const [ox1, oz1] = superellipsePoint(t1, roofDOuter);
    mats.roofGlass.addQuad([ix0, ROOF_Y + 2.2, iz0], [ix1, ROOF_Y + 2.2, iz1], [ox1, ROOF_Y + 2.7, oz1], [ox0, ROOF_Y + 2.7, oz0]);
  }

  // Central longitudinal overhead catwalk / scoreboard truss spine (North-South across pitch, matches 01-aerial.jpg!)
  const spineZ0 = -(RZ0 + roofDInner);
  const spineZ1 = RZ0 + roofDInner;
  mats.roofSteel.addBeam([-1.6, ROOF_Y + 1.2, spineZ0], [-1.6, ROOF_Y + 1.2, spineZ1], 0.45, 0.45);
  mats.roofSteel.addBeam([1.6, ROOF_Y + 1.2, spineZ0], [1.6, ROOF_Y + 1.2, spineZ1], 0.45, 0.45);
  mats.roofSteel.addBeam([-1.6, ROOF_Y + 3.0, spineZ0], [-1.6, ROOF_Y + 3.0, spineZ1], 0.45, 0.45);
  mats.roofSteel.addBeam([1.6, ROOF_Y + 3.0, spineZ0], [1.6, ROOF_Y + 3.0, spineZ1], 0.45, 0.45);
  for (let z = spineZ0; z <= spineZ1; z += 5.0) {
    mats.roofSteel.addBeam([-1.6, ROOF_Y + 1.2, z], [1.6, ROOF_Y + 1.2, z], 0.28, 0.28);
    mats.roofSteel.addBeam([-1.6, ROOF_Y + 3.0, z], [1.6, ROOF_Y + 3.0, z], 0.28, 0.28);
    mats.roofSteel.addBeam([-1.6, ROOF_Y + 1.2, z], [-1.6, ROOF_Y + 3.0, z], 0.25, 0.25);
    mats.roofSteel.addBeam([1.6, ROOF_Y + 1.2, z], [1.6, ROOF_Y + 3.0, z], 0.25, 0.25);
    if (z + 5.0 <= spineZ1) {
      mats.roofSteel.addBeam([-1.6, ROOF_Y + 1.2, z], [1.6, ROOF_Y + 3.0, z + 5.0], 0.2, 0.2);
      mats.roofSteel.addBeam([1.6, ROOF_Y + 1.2, z], [-1.6, ROOF_Y + 3.0, z + 5.0], 0.2, 0.2);
    }
  }

  // Cross catwalk truss (East-West)
  const crossX0 = -(RX0 + roofDInner);
  const crossX1 = RX0 + roofDInner;
  mats.roofSteel.addBeam([crossX0, ROOF_Y + 1.4, -1.2], [crossX1, ROOF_Y + 1.4, -1.2], 0.35, 0.35);
  mats.roofSteel.addBeam([crossX0, ROOF_Y + 1.4, 1.2], [crossX1, ROOF_Y + 1.4, 1.2], 0.35, 0.35);
  for (let x = crossX0; x <= crossX1; x += 6.0) {
    mats.roofSteel.addBeam([x, ROOF_Y + 1.4, -1.2], [x, ROOF_Y + 1.4, 1.2], 0.25, 0.25);
  }

  // 4. SKYBOX 18 (Hospitality Ring glass VIP box on East/North-East side)
  // Place Skybox 18 at theta = -0.35 rad (North-East hospitality ring)
  const skyboxTheta = -Math.PI * 0.25;
  const [sbx, sbz] = superellipsePoint(skyboxTheta, HOSP_D0 + 2.8);
  const [sbnx, sbnz] = superellipseInwardNormal(skyboxTheta, HOSP_D0 + 2.8);
  const skyboxYaw = Math.atan2(sbnx, sbnz);
  const sbY = HOSP_Y0 + 0.15;
  // Warm floor & lounge backdrop inside Skybox 18
  mats.skyboxWarm.addBox(sbx, sbY + 1.8, sbz, 8.2, 3.6, 4.4, skyboxYaw);
  // 6 leather armchairs in front row of Skybox 18
  const sbRightX = Math.cos(skyboxYaw);
  const sbRightZ = -Math.sin(skyboxYaw);
  const skyboxSeats = [];
  for (let k = 0; k < 6; k++) {
    const off = (k - 2.5) * 1.15;
    const ax = sbx + sbRightX * off + sbnx * 0.9;
    const az = sbz + sbRightZ * off + sbnz * 0.9;
    // Armchair base, backrest & armrests
    mats.leatherBrown.addBox(ax, sbY + 0.38, az, 0.72, 0.38, 0.68, skyboxYaw);
    mats.leatherBrown.addBox(ax - sbnx * 0.28, sbY + 0.78, az - sbnz * 0.28, 0.72, 0.72, 0.18, skyboxYaw);
    mats.leatherBrown.addBox(ax - sbRightX * 0.34, sbY + 0.56, az - sbRightZ * 0.34, 0.14, 0.34, 0.64, skyboxYaw);
    mats.leatherBrown.addBox(ax + sbRightX * 0.34, sbY + 0.56, az + sbRightZ * 0.34, 0.14, 0.34, 0.64, skyboxYaw);
    skyboxSeats.push({
      seatNum: k + 1,
      x: Number(ax.toFixed(3)),
      y: Number((sbY + 1.15).toFixed(3)),
      z: Number(az.toFixed(3)),
      yaw: Number(skyboxYaw.toFixed(4)),
    });
  }

  // 5. GENERATE ~50,000 INDIVIDUAL SEATS ACROSS 64 BLOCKS (32 sectors x 2 tiers)
  // North: sectors 0..7 (theta 5pi/4 .. 7pi/4)
  // East:  sectors 8..15 (theta 7pi/4 .. 9pi/4)
  // South: sectors 16..23 (theta pi/4 .. 3pi/4)
  // West:  sectors 24..31 (theta 3pi/4 .. 5pi/4)
  const THETA_START = Math.PI * 1.25;
  const SECTOR_SPAN = (Math.PI * 2) / NUM_SECTORS;

  for (let tier = 0; tier < 2; tier++) {
    const numRows = tier === 0 ? LOWER_ROWS : UPPER_ROWS;
    const d0 = tier === 0 ? LOWER_D0 : UPPER_D0;
    const dr = tier === 0 ? LOWER_DR : UPPER_DR;
    const y0 = tier === 0 ? LOWER_Y0 : UPPER_Y0;
    const dy = tier === 0 ? LOWER_DY : UPPER_DY;

    for (let sector = 0; sector < NUM_SECTORS; sector++) {
      const stand = getStandInfo(sector);
      const blockCode = (tier === 0 ? 100 : 200) + stand.displayNum;
      const blockIdx = tier * NUM_SECTORS + sector;

      // Price matches prompt & screenshots:
      // Upper tier = €45; North/South Lower = €55; East/West Lower = €75
      let price = 45;
      if (tier === 0) {
        price = (stand.standId === 1 || stand.standId === 3) ? 75 : 55;
      }

      const tStart = THETA_START + sector * SECTOR_SPAN;
      const tEnd = tStart + SECTOR_SPAN;

      let totalInBlock = 0;
      let leftInBlock = 0;
      let sumX = 0, sumY = 0, sumZ = 0;
      let sumNx = 0, sumNz = 0;

      for (let r = 0; r < numRows; r++) {
        const d = d0 + r * dr + dr * 0.48;
        const y = y0 + (r + 1) * dy;

        // Compute arc length of this sector at row radius d
        const samples = 4;
        let arcLen = 0;
        let [px, pz] = superellipsePoint(tStart, d);
        for (let k = 1; k <= samples; k++) {
          const tt = tStart + (k / samples) * (tEnd - tStart);
          const [qx, qz] = superellipsePoint(tt, d);
          arcLen += Math.hypot(qx - px, qz - pz);
          px = qx; pz = qz;
        }

        // Leave 1.15m concrete aisle margin on each side of the block
        const usableArc = Math.max(2.0, arcLen - 1.35);
        const seatPitch = 0.56;
        const seatsInRow = Math.max(8, Math.floor(usableArc / seatPitch));
        const marginFrac = 0.675 / arcLen;

        for (let sIdx = 0; sIdx < seatsInRow; sIdx++) {
          const u = seatsInRow === 1 ? 0.5 : sIdx / (seatsInRow - 1);
          const theta = tStart + (marginFrac + u * (1 - 2 * marginFrac)) * (tEnd - tStart);
          const [sx, sz] = superellipsePoint(theta, d);
          const [nx, nz] = superellipseInwardNormal(theta, d);
          const yaw = Math.atan2(nx, nz);

          // ~30% taken at random (with realistic small clusters of 2-4 friends!)
          const clusterNoise = Math.sin(sector * 3.1 + r * 0.7 + Math.floor(sIdx / 3) * 1.9);
          const prob = 0.27 + 0.08 * clusterNoise;
          const taken = rng() < prob ? 1 : 0;

          seatsList.push({
            x: sx,
            y,
            z: sz,
            yaw,
            standId: stand.standId,
            tier,
            sector,
            blockIdx,
            row: r + 1,
            seatNum: sIdx + 1,
            price,
            taken,
          });

          totalInBlock++;
          if (!taken) leftInBlock++;
          sumX += sx; sumY += y; sumZ += sz;
          sumNx += nx; sumNz += nz;
        }
      }

      const nLen = Math.hypot(sumNx, sumNz) || 1;
      blocksMeta.push({
        blockIdx,
        blockCode,
        standId: stand.standId,
        standName: stand.standName,
        tier,
        tierName: tier === 0 ? 'Lower tier' : 'Upper tier',
        sector,
        gate: `${stand.gatePrefix}${((stand.displayNum - 1) % 8) + 1}`,
        price,
        totalSeats: totalInBlock,
        availableSeats: leftInBlock,
        center: [
          Number((sumX / totalInBlock).toFixed(2)),
          Number((sumY / totalInBlock).toFixed(2)),
          Number((sumZ / totalInBlock).toFixed(2)),
        ],
        inwardNormal: [
          Number((sumNx / nLen).toFixed(4)),
          Number((sumNz / nLen).toFixed(4)),
        ],
      });
    }
  }

  console.log(`Generated ${seatsList.length} seats across ${blocksMeta.length} blocks.`);

  // Write compact binary seats.bin:
  // Header: uint32 count (4 bytes)
  // Per seat (24 bytes):
  //   float32 x, y, z, yaw (16 bytes)
  //   uint8 standId, tier, blockIdx, row, seatNum, taken (6 bytes)
  //   uint16 price (2 bytes)
  const stride = 24;
  const seatBuf = Buffer.alloc(4 + seatsList.length * stride);
  seatBuf.writeUInt32LE(seatsList.length, 0);
  for (let i = 0; i < seatsList.length; i++) {
    const s = seatsList[i];
    const off = 4 + i * stride;
    seatBuf.writeFloatLE(s.x, off);
    seatBuf.writeFloatLE(s.y, off + 4);
    seatBuf.writeFloatLE(s.z, off + 8);
    seatBuf.writeFloatLE(s.yaw, off + 12);
    seatBuf.writeUInt8(s.standId, off + 16);
    seatBuf.writeUInt8(s.tier, off + 17);
    seatBuf.writeUInt8(s.blockIdx, off + 18);
    seatBuf.writeUInt8(s.row, off + 19);
    seatBuf.writeUInt8(s.seatNum, off + 20);
    seatBuf.writeUInt8(s.taken, off + 21);
    seatBuf.writeUInt16LE(s.price, off + 22);
  }

  await fs.mkdir(path.dirname(OUT_SEATS), { recursive: true });
  await fs.writeFile(OUT_SEATS, seatBuf);
  await fs.writeFile(
    OUT_BLOCKS,
    JSON.stringify({ blocks: blocksMeta, skybox18: { seats: skyboxSeats, price: 250, center: [sbx, sbY + 1.2, sbz], normal: [sbnx, sbnz] } }, null, 2)
  );

  // 6. EXPORT GLB
  const glbBuffer = encodeGlb(mats);
  await fs.mkdir(path.dirname(OUT_GLB), { recursive: true });
  await fs.writeFile(OUT_GLB, glbBuffer);
  console.log(`Saved ${OUT_GLB} (${(glbBuffer.length / 1024).toFixed(1)} KB)`);
  console.log(`Saved ${OUT_SEATS} (${(seatBuf.length / 1024).toFixed(1)} KB)`);
}

function encodeGlb(mats) {
  const materialDefs = {
    concrete: { name: 'Concrete', baseColorFactor: [0.44, 0.43, 0.41, 1], metallicFactor: 0.0, roughnessFactor: 0.88 },
    concreteDark: { name: 'ConcreteDark', baseColorFactor: [0.22, 0.23, 0.26, 1], metallicFactor: 0.05, roughnessFactor: 0.85 },
    facade: { name: 'Facade', baseColorFactor: [0.64, 0.66, 0.69, 1], metallicFactor: 0.55, roughnessFactor: 0.42 },
    glass: { name: 'Glass', baseColorFactor: [0.16, 0.24, 0.30, 0.55], metallicFactor: 0.25, roughnessFactor: 0.12, alphaMode: 'BLEND' },
    roofSteel: { name: 'RoofSteel', baseColorFactor: [0.28, 0.30, 0.33, 1], metallicFactor: 0.75, roughnessFactor: 0.38 },
    roofGlass: { name: 'RoofGlass', baseColorFactor: [0.22, 0.26, 0.32, 0.42], metallicFactor: 0.15, roughnessFactor: 0.22, alphaMode: 'BLEND' },
    pitchStripeA: { name: 'PitchStripeA', baseColorFactor: [0.09, 0.36, 0.09, 1], metallicFactor: 0.0, roughnessFactor: 0.90 },
    pitchStripeB: { name: 'PitchStripeB', baseColorFactor: [0.13, 0.44, 0.12, 1], metallicFactor: 0.0, roughnessFactor: 0.88 },
    pitchLines: { name: 'PitchLines', baseColorFactor: [0.95, 0.96, 0.95, 1], metallicFactor: 0.0, roughnessFactor: 0.75 },
    goalWhite: { name: 'GoalWhite', baseColorFactor: [0.95, 0.96, 0.97, 1], metallicFactor: 0.2, roughnessFactor: 0.35 },
    ledRed: { name: 'LedRed', baseColorFactor: [0.76, 0.10, 0.14, 1], metallicFactor: 0.1, roughnessFactor: 0.48 },
    whiteTent: { name: 'WhiteTent', baseColorFactor: [0.92, 0.92, 0.90, 1], metallicFactor: 0.0, roughnessFactor: 0.65 },
    leatherBrown: { name: 'LeatherBrown', baseColorFactor: [0.36, 0.19, 0.11, 1], metallicFactor: 0.05, roughnessFactor: 0.42 },
    skyboxWarm: { name: 'SkyboxWarm', baseColorFactor: [0.25, 0.22, 0.20, 0.35], metallicFactor: 0.1, roughnessFactor: 0.5, alphaMode: 'BLEND' },
  };

  const bufferChunks = [];
  let byteOffset = 0;
  const bufferViews = [];
  const accessors = [];
  const meshes = [];
  const nodes = [];
  const materials = [];

  const pushChunk = (typedArray, target) => {
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const pad = (4 - (raw.length % 4)) % 4;
    const padded = pad ? Buffer.concat([raw, Buffer.alloc(pad)]) : raw;
    const bvIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: raw.length,
      ...(target ? { target } : {}),
    });
    bufferChunks.push(padded);
    byteOffset += padded.length;
    return bvIdx;
  };

  for (const [key, builder] of Object.entries(mats)) {
    if (builder.indices.length === 0) continue;
    const matIdx = materials.length;
    const def = materialDefs[key];
    materials.push({
      name: def.name,
      pbrMetallicRoughness: {
        baseColorFactor: def.baseColorFactor,
        metallicFactor: def.metallicFactor,
        roughnessFactor: def.roughnessFactor,
      },
      ...(def.alphaMode ? { alphaMode: def.alphaMode } : {}),
      doubleSided: key === 'glass' || key === 'roofGlass' || key === 'whiteTent',
    });

    const posArr = new Float32Array(builder.positions);
    const normArr = new Float32Array(builder.normals);
    const uvArr = new Float32Array(builder.uvs);
    const idxArr = new Uint32Array(builder.indices);

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < posArr.length; i += 3) {
      const x = posArr[i], y = posArr[i + 1], z = posArr[i + 2];
      if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
      if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
    }

    const posBv = pushChunk(posArr, 34962);
    const normBv = pushChunk(normArr, 34962);
    const uvBv = pushChunk(uvArr, 34962);
    const idxBv = pushChunk(idxArr, 34963);

    const posAcc = accessors.length;
    accessors.push({ bufferView: posBv, componentType: 5126, count: posArr.length / 3, type: 'VEC3', min: [minX, minY, minZ], max: [maxX, maxY, maxZ] });
    const normAcc = accessors.length;
    accessors.push({ bufferView: normBv, componentType: 5126, count: normArr.length / 3, type: 'VEC3' });
    const uvAcc = accessors.length;
    accessors.push({ bufferView: uvBv, componentType: 5126, count: uvArr.length / 2, type: 'VEC2' });
    const idxAcc = accessors.length;
    accessors.push({ bufferView: idxBv, componentType: 5125, count: idxArr.length, type: 'SCALAR' });

    const meshIdx = meshes.length;
    meshes.push({
      name: def.name,
      primitives: [{
        attributes: { POSITION: posAcc, NORMAL: normAcc, TEXCOORD_0: uvAcc },
        indices: idxAcc,
        material: matIdx,
      }],
    });
    nodes.push({ name: def.name, mesh: meshIdx });
  }

  const gltf = {
    asset: { version: '2.0', generator: 'MatchdayArena-StadiumBuilder' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: byteOffset }],
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

  const binBuf = Buffer.concat(bufferChunks);
  const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // glTF
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonChunkHdr = Buffer.alloc(8);
  jsonChunkHdr.writeUInt32LE(jsonBuf.length, 0);
  jsonChunkHdr.writeUInt32LE(0x4e4f534a, 4);

  const binChunkHdr = Buffer.alloc(8);
  binChunkHdr.writeUInt32LE(binBuf.length, 0);
  binChunkHdr.writeUInt32LE(0x004e4942, 4);

  return Buffer.concat([header, jsonChunkHdr, jsonBuf, binChunkHdr, binBuf]);
}

buildStadium().catch((err) => {
  console.error(err);
  process.exit(1);
});
