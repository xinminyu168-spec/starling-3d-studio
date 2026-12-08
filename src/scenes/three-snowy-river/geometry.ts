import type { DisposableBag } from '@engine/core/disposable';
import * as THREE from 'three/webgpu';
import { buildGiantPandaAngler } from './pandaAnglerBuilder';

export const WATER_Y = 0.0;
export const SLAB_HALF_X = 6.3;
export const SLAB_HALF_Z = 6.1;
export const SLAB_CENTER_Z = 1.7;
export const SLAB_CORNER_R = 0.06;
export const SLAB_BOTTOM_Y = -2.55;

function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

function noise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash3(ix, 0, iz);
  const b = hash3(ix + 1, 0, iz);
  const c = hash3(ix, 0, iz + 1);
  const d = hash3(ix + 1, 0, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2D(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise2D(x * freq, z * freq) * amp;
    norm += amp;
    freq *= 2.04;
    amp *= 0.49;
  }
  return sum / norm;
}

function noise3D(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = hash3(ix, iy, iz);
  const n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz);
  const n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1);
  const n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1);
  const n111 = hash3(ix + 1, iy + 1, iz + 1);

  const nx00 = n000 + (n100 - n000) * ux;
  const nx10 = n010 + (n110 - n010) * ux;
  const nx01 = n001 + (n101 - n001) * ux;
  const nx11 = n011 + (n111 - n011) * ux;
  const nxy0 = nx00 + (nx10 - nx00) * uy;
  const nxy1 = nx01 + (nx11 - nx01) * uy;
  return nxy0 + (nxy1 - nxy0) * uz;
}

function fbm3D(x: number, y: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise3D(x * freq, y * freq, z * freq) * amp;
    norm += amp;
    freq *= 2.03;
    amp *= 0.49;
  }
  return sum / norm;
}

function ridged3D(x: number, y: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise3D(x * freq, y * freq, z * freq) * 2 - 1);
    sum += n * n * amp;
    norm += amp;
    freq *= 2.08;
    amp *= 0.48;
  }
  return sum / norm;
}

function smoothstepJS(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Signed distance to the organic rounded-rectangle vignette slab boundary (< 0 is inside).
 */
export function slabSignedDistance(x: number, z: number): number {
  const cz = z - SLAB_CENTER_Z;
  const qx = Math.abs(x) - (SLAB_HALF_X - SLAB_CORNER_R);
  const qz = Math.abs(cz) - (SLAB_HALF_Z - SLAB_CORNER_R);
  const outDist = Math.hypot(Math.max(qx, 0), Math.max(qz, 0));
  const inDist = Math.min(Math.max(qx, qz), 0);
  return outDist + inDist - SLAB_CORNER_R;
}

/**
 * Diagonal natural cove shoreline curve Z(x):
 * z < shoreZ(x) is elevated snowy riverbank; z > shoreZ(x) is the bounded mirror water cove!
 */
export function coveShorelineZ(x: number): number {
  // Left promontory sweeps forward to z ≈ +2.05, then curves gracefully back into the right bank at z ≈ -1.35
  const leftPromontory = 2.05 * smoothstepJS(0.4, -3.6, x);
  const rightCove = -1.25 * smoothstepJS(-1.5, 4.2, x);
  const bend = Math.sin(x * 0.58 + 0.4) * 0.34 + Math.cos(x * 1.15) * 0.14;
  return leftPromontory + rightCove + bend;
}

/**
 * Carved snow bootprints leading from the bankside firewood shelter down to the timber jetty!
 */
export const FOOTSTEP_POINTS: readonly { x: number; z: number; yaw: number }[] = [
  { x: -3.55, z: -1.15, yaw: 0.48 },
  { x: -3.32, z: -0.92, yaw: 0.52 },
  { x: -3.14, z: -0.78, yaw: 0.46 },
  { x: -2.92, z: -0.58, yaw: 0.42 },
  { x: -2.72, z: -0.45, yaw: 0.38 },
  { x: -2.48, z: -0.26, yaw: 0.35 },
  { x: -2.3, z: -0.14, yaw: 0.32 },
  { x: -2.06, z: 0.02, yaw: 0.34 },
  { x: -1.86, z: 0.12, yaw: 0.32 },
  // Side trail branching toward the ferry signpost & bank boulders
  { x: -1.62, z: -0.55, yaw: -0.18 },
  { x: -1.25, z: -0.72, yaw: -0.22 },
  { x: -0.84, z: -0.86, yaw: -0.25 },
  { x: -0.42, z: -1.04, yaw: -0.2 },
  { x: 0.04, z: -1.16, yaw: -0.18 },
  { x: 0.5, z: -1.28, yaw: -0.14 },
  { x: 0.98, z: -1.42, yaw: -0.12 },
];

export function sampleFootstepDepth(x: number, z: number): number {
  let maxDepth = 0;
  for (const fp of FOOTSTEP_POINTS) {
    const dx = x - fp.x;
    const dz = z - fp.z;
    const cosY = Math.cos(-fp.yaw);
    const sinY = Math.sin(-fp.yaw);
    const lx = dx * cosY - dz * sinY;
    const lz = dx * sinY + dz * cosY;
    // Elongated bootprint oval (~26cm × 13cm)
    const d = Math.hypot(lx / 0.14, lz / 0.078);
    if (d < 1.35) {
      const k = 1 - smoothstepJS(0.45, 1.35, d);
      if (k > maxDepth) maxDepth = k;
    }
  }
  return maxDepth;
}

/**
 * Single source-of-truth terrain height function for the entire snowy cove diorama slab.
 * Guarantees 100% grounded placement for every pine, shelter, stone lantern, boulder, and prop!
 */
export function sampleTerrainHeight(x: number, z: number): number {
  const shoreZ = coveShorelineZ(x);
  const distInland = shoreZ - z; // > 0 on land, < 0 in water cove

  // Deepened 2.10m crystal-clear optical quarry-cove basin for dramatic glass cutaway water walls!
  const deepBasin = smoothstepJS(-0.18, -2.65, distInland) * 1.68;
  const bankBlend = smoothstepJS(-0.78, 0.68, distInland);
  const baseElevation = -0.4 - deepBasin + bankBlend * (0.72 + deepBasin);

  // Rear-ridge snowy rise where the 7 tall snow-laden spruces stand
  const rearRidge = smoothstepJS(0.7, 4.1, distInland) * 0.96;
  const leftKnoll = smoothstepJS(2.4, 5.8, -x) * smoothstepJS(-1.5, 2.5, distInland) * 0.42;

  // Natural wind-blown snow drifts & gentle bank undulation
  const drift = (fbm2D(x * 0.42 + 3.1, z * 0.42 - 1.7, 4) - 0.5) * 0.24 * bankBlend;
  const microDrift = (fbm2D(x * 1.45 - 2.3, z * 1.45 + 4.1, 3) - 0.5) * 0.055 * bankBlend;
  const bedRelief = (fbm2D(x * 0.72 - 1.4, z * 0.72 + 2.6, 3) - 0.5) * 0.28 * (1 - bankBlend);

  // Flatten slightly around the firewood shelter (-3.8, -1.8) & jetty landing (-1.8, 0.1) so props sit flat
  const shelterFlat = 1 - smoothstepJS(0.4, 1.5, Math.hypot(x + 3.85, z + 1.85)) * 0.45;
  const landingFlat = 1 - smoothstepJS(0.4, 1.3, Math.hypot(x + 1.9, z - 0.05)) * 0.35;

  const h =
    baseElevation +
    (rearRidge + leftKnoll + drift) * shelterFlat * landingFlat +
    microDrift +
    bedRelief;

  // Carved bootprints pressed neatly into the soft snow!
  const footDip = sampleFootstepDepth(x, z) * 0.052 * smoothstepJS(0.08, 0.24, h);
  return h - footDip;
}

/**
 * Generates perimeter points along the organic rounded-rectangle slab contour.
 */
function sampleSlabPerimeter(segments = 180, inset = 0): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const dx = Math.cos(theta);
    const dz = Math.sin(theta);

    // Binary search exact boundary ray from (0, SLAB_CENTER_Z) where slabSignedDistance == -inset
    let lo = 1.0;
    let hi = 11.5;
    for (let iter = 0; iter < 18; iter++) {
      const mid = (lo + hi) * 0.5;
      if (slabSignedDistance(dx * mid, SLAB_CENTER_Z + dz * mid) < -inset) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    const r = (lo + hi) * 0.5;
    pts.push([dx * r, SLAB_CENTER_Z + dz * r]);
  }
  return pts;
}

/**
 * High-resolution sculpted snowy riverbank + recessed footprints + submerged riverbed mesh,
 * cleanly clipped to the organic rounded-square vignette boundary, plus vertex attribute `aFootstep`.
 */
export function createSculptedSlabTerrainGeometry(): THREE.BufferGeometry {
  const segX = 128;
  const segZ = 116;
  const spanX = SLAB_HALF_X * 2 + 0.4;
  const spanZ = SLAB_HALF_Z * 2 + 0.4;

  const positions: number[] = [];
  const uvs: number[] = [];
  const footsteps: number[] = [];
  const vertGrid = new Int32Array((segX + 1) * (segZ + 1)).fill(-1);

  for (let iz = 0; iz <= segZ; iz++) {
    const vz = iz / segZ;
    const zRaw = SLAB_CENTER_Z + (vz - 0.5) * spanZ;
    for (let ix = 0; ix <= segX; ix++) {
      const vx = ix / segX;
      const xRaw = (vx - 0.5) * spanX;
      const sd = slabSignedDistance(xRaw, zRaw);
      if (sd > 0.14) continue;

      // Snap near-boundary vertices cleanly onto the organic slab edge so silhouette is razor-smooth!
      let x = xRaw;
      let z = zRaw;
      if (sd > -0.02) {
        const eps = 0.02;
        const gx = slabSignedDistance(x + eps, z) - slabSignedDistance(x - eps, z);
        const gz = slabSignedDistance(x, z + eps) - slabSignedDistance(x, z - eps);
        const gLen = Math.hypot(gx, gz) || 1;
        x -= (gx / gLen) * sd;
        z -= (gz / gLen) * sd;
      }

      const y = sampleTerrainHeight(x, z);
      const idx = positions.length / 3;
      vertGrid[iz * (segX + 1) + ix] = idx;
      positions.push(x, y, z);
      uvs.push(x * 0.35, z * 0.35);
      footsteps.push(sampleFootstepDepth(x, z));
    }
  }

  const indices: number[] = [];
  const stride = segX + 1;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = vertGrid[iz * stride + ix] ?? -1;
      const b = vertGrid[iz * stride + ix + 1] ?? -1;
      const c = vertGrid[(iz + 1) * stride + ix] ?? -1;
      const d = vertGrid[(iz + 1) * stride + ix + 1] ?? -1;
      if (a >= 0 && b >= 0 && c >= 0 && d >= 0) {
        indices.push(a, c, b);
        indices.push(b, c, d);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setAttribute('aFootstep', new THREE.Float32BufferAttribute(footsteps, 1));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Substantial (~1.52m–1.85m) sculpted natural geological earth & fractured-bedrock cutaway block
 * supporting BOTH the snowy riverbank AND the submerged cove riverbed, with organic strata relief
 * and a solid closed rocky underside (zero hollow holes from any low side orbit!).
 */
export function createSlabCutawaySkirtGeometry(): THREE.BufferGeometry {
  const segs = 240;
  const vBands = 18;
  const ring = sampleSlabPerimeter(segs, -0.01);

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const pt = ring[i % segs];
    if (!pt) continue;
    const [x, z] = pt;
    const tY = sampleTerrainHeight(x, z);
    // On land side, soil wall rises seamlessly to terrain surface; on water side, rises to riverbed height
    // (leaving room for the translucent dark-teal water cross-section ribbon resting cleanly on top!)
    const topY = tY;
    const u = (i / segs) * 18.0;

    const rLen = Math.hypot(x, z - SLAB_CENTER_Z) || 1;
    const nx = x / rLen;
    const nz = (z - SLAB_CENTER_Z) / rLen;

    for (let j = 0; j <= vBands; j++) {
      const f = j / vBands; // 0 = top edge, 1 = bottom bedrock edge
      const y = topY + (SLAB_BOTTOM_Y - topY) * f;

      // Natural geological wall profile: slight frozen-soil overhang near top,
      // stratified clay/gravel ledges in middle, fractured slate taper toward bottom base!
      const smoothTaper = -0.18 * f * f + Math.sin(f * Math.PI) * 0.035;
      const strataLedge =
        (fbm3D(x * 0.95, y * 2.4, z * 0.95, 3) - 0.5) * 0.12 * Math.sin(f * Math.PI);
      const bedrockFracture =
        (ridged3D(x * 1.45, y * 1.85, z * 1.45, 3) - 0.45) * 0.13 * smoothstepJS(0.42, 0.92, f);
      const outOff = (smoothTaper + strataLedge + bedrockFracture) * smoothstepJS(0.0, 0.09, f);

      positions.push(x + nx * outOff, y, z + nz * outOff);
      uvs.push(u, 1.0 - f);
    }
  }

  const stride = vBands + 1;
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < vBands; j++) {
      const a0 = i * stride + j;
      const a1 = a0 + 1;
      const b0 = (i + 1) * stride + j;
      const b1 = b0 + 1;
      // Perimeter advances CW from +Y (cos(theta), sin(theta)), so (a0 -> b0 -> a1) yields OUTWARD normals!
      indices.push(a0, b0, a1, b0, b1, a1);
    }
  }

  // Solid sculpted rocky bedrock underside cap (3 concentric rings -> center) with DOWNWARD (-Y) outward normals!
  const capRings = 3;
  const ringStarts: number[] = [];
  for (let cr = 1; cr <= capRings; cr++) {
    const scale = 1 - cr / (capRings + 1);
    ringStarts.push(positions.length / 3);
    for (let i = 0; i < segs; i++) {
      const baseIdx = (i * stride + vBands) * 3;
      const bx = (positions[baseIdx] ?? 0) * scale;
      const bz =
        SLAB_CENTER_Z + ((positions[baseIdx + 2] ?? SLAB_CENTER_Z) - SLAB_CENTER_Z) * scale;
      const relief = (fbm2D(bx * 0.75 + 2.3, bz * 0.75 - 1.9, 3) - 0.5) * 0.14 * (1 - scale * 0.5);
      const dip = -(1 - scale) * 0.08;
      positions.push(bx, SLAB_BOTTOM_Y + dip + relief, bz);
      uvs.push(bx * 0.25, bz * 0.25);
    }
  }
  const centerIdx = positions.length / 3;
  positions.push(0, SLAB_BOTTOM_Y - 0.11, SLAB_CENTER_Z);
  uvs.push(0, 0);

  // Connect outer bottom edge -> ring 0 -> ring 1 -> ring 2 -> center (downward -Y outward winding!)
  for (let i = 0; i < segs; i++) {
    const ni = (i + 1) % segs;
    const outerA = i * stride + vBands;
    const outerB = ni * stride + vBands;
    const r0 = ringStarts[0] ?? 0;
    indices.push(outerA, outerB, r0 + i, outerB, r0 + ni, r0 + i);
  }
  for (let cr = 0; cr < capRings - 1; cr++) {
    const ra = ringStarts[cr] ?? 0;
    const rb = ringStarts[cr + 1] ?? 0;
    for (let i = 0; i < segs; i++) {
      const ni = (i + 1) % segs;
      indices.push(ra + i, ra + ni, rb + i, ra + ni, rb + ni, rb + i);
    }
  }
  const innerRing = ringStarts[capRings - 1] ?? 0;
  for (let i = 0; i < segs; i++) {
    const ni = (i + 1) % segs;
    // Outward downward (-Y) winding matching the outer concentric cap rings!
    indices.push(centerIdx, innerRing + i, innerRing + ni);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Sleek glossy dark-teal river-water cross-section ribbon along the front/right water perimeter
 * (where sampleTerrainHeight < WATER_Y), resting cleanly ON TOP of the riverbed earth strata!
 */
export function createWaterEdgeCrossSectionGeometry(): THREE.BufferGeometry {
  const segs = 240;
  const ring = sampleSlabPerimeter(segs, 0.008);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < segs; i++) {
    const p0 = ring[i];
    const p1 = ring[(i + 1) % segs];
    if (!p0 || !p1) continue;
    const y0 = sampleTerrainHeight(p0[0], p0[1]);
    const y1 = sampleTerrainHeight(p1[0], p1[1]);
    if (y0 >= WATER_Y - 0.004 && y1 >= WATER_Y - 0.004) continue;

    const top0 = WATER_Y;
    const top1 = WATER_Y;
    const bot0 = Math.min(WATER_Y - 0.008, y0 - 0.025);
    const bot1 = Math.min(WATER_Y - 0.008, y1 - 0.025);

    const base = positions.length / 3;
    const u0 = (i / segs) * 14.0;
    const u1 = ((i + 1) / segs) * 14.0;
    positions.push(p0[0], top0, p0[1], p0[0], bot0, p0[1], p1[0], top1, p1[1], p1[0], bot1, p1[1]);
    uvs.push(u0, 1, u0, 0, u1, 1, u1, 0);
    // Outward-facing normals along CW perimeter!
    indices.push(base, base + 2, base + 1, base + 2, base + 3, base + 1);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Extracts contiguous `[x, z]` water-edge perimeter polylines where `sampleTerrainHeight < WATER_Y`
 * for `createAquariumSideWalls()`. Starts walking from the dry rear shore (`theta = 270°`) so the
 * entire front/right water-cutaway boundary forms a single uninterrupted seamless ribbon.
 */
export function getWaterPerimeterPaths(segments = 180): [number, number][][] {
  const ring = sampleSlabPerimeter(segments, 0.008);
  const startIdx = Math.floor(segments * 0.75); // back snowy ridge (guaranteed land)
  const paths: [number, number][][] = [];
  let current: [number, number][] = [];

  for (let k = 0; k <= segments; k++) {
    const pt = ring[(startIdx + k) % segments];
    if (!pt) continue;
    const h = sampleTerrainHeight(pt[0], pt[1]);
    if (h < WATER_Y - 0.004) {
      current.push([pt[0], pt[1]]);
    } else if (current.length > 0) {
      if (current.length >= 2) paths.push(current);
      current = [];
    }
  }
  if (current.length >= 2) {
    paths.push(current);
  }
  return paths;
}

/**
 * Real 3D geological cross-section storytelling details:
 * 1) ~76 half-embedded alluvial river cobbles & pebbles protruding from the clay-gravel stratum;
 * 2) ~32 fine gnarled dark pine roots peeking organically out of the upper frozen humus topsoil;
 * 3) ~44 smooth submerged riverbed pebbles scattered across the shallow cove floor under the water!
 */
export function buildCutawayGeologicalDetails(
  cobbleMat: THREE.Material,
  rootMat: THREE.Material,
  disposables: DisposableBag,
): THREE.Group {
  const group = new THREE.Group();
  const ring = sampleSlabPerimeter(180, -0.01);
  const dummy = new THREE.Object3D();

  // 1. Half-embedded smooth geological cobbles along the cutaway soil wall + submerged riverbed pebbles
  const cobbleGeo = disposables.track(createOrganicBoulderGeometry(0.085, 0.058, 0.072, 13.7, 3));
  const cobbleMatrices: THREE.Matrix4[] = [];

  for (let i = 0; i < 76; i++) {
    const idx = Math.floor(hash3(i * 3.7, 1.9, 5.3) * ring.length) % ring.length;
    const pt = ring[idx];
    if (!pt) continue;
    const [x, z] = pt;
    const topY = sampleTerrainHeight(x, z);
    const h1 = hash3(i * 7.1, 2.3, 4.9);
    const h2 = hash3(i * 5.9, 8.7, 1.3);
    const h3 = hash3(i * 11.3, 4.1, 6.7);

    // Concentrate in B-horizon clay-gravel stratum & upper C-horizon transition
    const depthFrac = 0.24 + h1 * 0.54;
    const y = topY + (SLAB_BOTTOM_Y - topY) * depthFrac;
    const rLen = Math.hypot(x, z - SLAB_CENTER_Z) || 1;
    const nx = x / rLen;
    const nz = (z - SLAB_CENTER_Z) / rLen;
    const wallTaper = -0.18 * depthFrac * depthFrac + Math.sin(depthFrac * Math.PI) * 0.035;
    const sc = 0.55 + h2 * 1.15;

    dummy.position.set(x + nx * (wallTaper + 0.015), y, z + nz * (wallTaper + 0.015));
    dummy.rotation.set(h1 * Math.PI, h2 * Math.PI * 2, h3 * Math.PI);
    dummy.scale.set(sc * (0.85 + h3 * 0.45), sc * 0.72, sc * (0.85 + h1 * 0.35));
    dummy.updateMatrix();
    cobbleMatrices.push(dummy.matrix.clone());
  }

  // Submerged smooth riverbed pebbles scattered across the expanded translucent winter cove floor!
  for (let p = 0; p < 76; p++) {
    const px = -5.4 + hash3(p * 4.3, 1.7, 9.1) * 10.8;
    const pz = -1.2 + hash3(p * 6.9, 5.1, 2.7) * 8.4;
    if (slabSignedDistance(px, pz) > -0.35) continue;
    const py = sampleTerrainHeight(px, pz);
    if (py > WATER_Y - 0.07) continue;
    const h1 = hash3(p * 8.3, 3.1, 7.7);
    const h2 = hash3(p * 2.9, 6.3, 4.5);
    const sc = 0.55 + h1 * 1.05;
    dummy.position.set(px, py + 0.018, pz);
    dummy.rotation.set(0.15 * h2, h1 * Math.PI * 2, 0.12 * h1);
    dummy.scale.set(sc * 1.15, sc * 0.55, sc * 0.95);
    dummy.updateMatrix();
    cobbleMatrices.push(dummy.matrix.clone());
  }

  const cobbleInst = new THREE.InstancedMesh(cobbleGeo, cobbleMat, cobbleMatrices.length);
  for (const [i, m] of cobbleMatrices.entries()) cobbleInst.setMatrixAt(i, m);
  cobbleInst.instanceMatrix.needsUpdate = true;
  cobbleInst.castShadow = true;
  cobbleInst.receiveShadow = true;
  group.add(cobbleInst);

  // 2. Exposed fine gnarled dark pine roots peeking out of the upper O/A humus band under the snowy riverbank!
  const rootCurvePts = [
    new THREE.Vector3(0, 0, -0.06),
    new THREE.Vector3(0.018, -0.04, 0.04),
    new THREE.Vector3(-0.014, -0.11, 0.095),
    new THREE.Vector3(0.008, -0.19, 0.078),
  ];
  const rootGeo = disposables.track(
    createTaperedBranchGeometry(rootCurvePts, 0.016, 0.003, 14, 10, 0.08),
  );
  const rootMatrices: THREE.Matrix4[] = [];
  for (let i = 0; i < 42; i++) {
    const idx = Math.floor(hash3(i * 5.3, 9.1, 2.7) * ring.length) % ring.length;
    const pt = ring[idx];
    if (!pt) continue;
    const [x, z] = pt;
    const topY = sampleTerrainHeight(x, z);
    // Only grow exposed roots along elevated snowy riverbank (where pines & vegetation live!)
    if (topY < WATER_Y + 0.16) continue;

    const h1 = hash3(i * 9.7, 3.3, 6.1);
    const h2 = hash3(i * 4.1, 7.9, 1.7);
    const rLen = Math.hypot(x, z - SLAB_CENTER_Z) || 1;
    const nx = x / rLen;
    const nz = (z - SLAB_CENTER_Z) / rLen;
    const outYaw = Math.atan2(nx, nz);

    dummy.position.set(x + nx * 0.01, topY - 0.09 - h1 * 0.22, z + nz * 0.01);
    dummy.rotation.set((h2 - 0.5) * 0.35, outYaw + (h1 - 0.5) * 0.55, (h1 - 0.5) * 0.45);
    const sc = 0.75 + h2 * 1.15;
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    rootMatrices.push(dummy.matrix.clone());
  }

  if (rootMatrices.length > 0) {
    const rootInst = new THREE.InstancedMesh(rootGeo, rootMat, rootMatrices.length);
    for (const [i, m] of rootMatrices.entries()) rootInst.setMatrixAt(i, m);
    rootInst.instanceMatrix.needsUpdate = true;
    rootInst.castShadow = true;
    group.add(rootInst);
  }

  return group;
}

/**
 * Subdivided bounded optical water mesh shaped strictly to the organic rounded-rectangle slab perimeter!
 * Built in local XY plane (x = worldX, y = -worldZ) so rotating mesh.rotation.x = -Math.PI/2
 * aligns world (x, WATER_Y, z) AND points reflector.target local +Z straight UP (+Y)!
 * Includes `aBedY` per-vertex terrain elevation for exact analytical depth & smooth 3D vertex wave swells.
 */
export function createBoundedCoveWaterGeometry(segX = 84, segZ = 80): THREE.BufferGeometry {
  const inset = 0.025;
  const minX = -(SLAB_HALF_X - inset);
  const maxX = SLAB_HALF_X - inset;
  const minZ = SLAB_CENTER_Z - (SLAB_HALF_Z - inset);
  const maxZ = SLAB_CENTER_Z + (SLAB_HALF_Z - inset);

  const positions: number[] = [];
  const uvs: number[] = [];
  const bedYs: number[] = [];
  const indices: number[] = [];

  for (let iz = 0; iz <= segZ; iz++) {
    const vz = iz / segZ;
    const zRaw = minZ + (maxZ - minZ) * vz;
    for (let ix = 0; ix <= segX; ix++) {
      const vx = ix / segX;
      const xRaw = minX + (maxX - minX) * vx;

      let x = xRaw;
      let z = zRaw;
      const sd = slabSignedDistance(x, z);
      if (sd > -inset) {
        // Pull rounded-corner vertices cleanly onto the exact aquarium wall perimeter (`sd == -inset`)
        const eps = 0.015;
        const gx = slabSignedDistance(x + eps, z) - slabSignedDistance(x - eps, z);
        const gz = slabSignedDistance(x, z + eps) - slabSignedDistance(x, z - eps);
        const gLen = Math.hypot(gx, gz) || 1;
        const push = sd + inset;
        x -= (gx / gLen) * push;
        z -= (gz / gLen) * push;
      }

      // RotateX(-PI/2) maps local (x, y, z) -> world (x, z, -y), so set local y = -worldZ!
      positions.push(x, -z, 0);
      uvs.push(vx, vz);
      bedYs.push(sampleTerrainHeight(x, z));
    }
  }

  const stride = segX + 1;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * stride + ix;
      const b = a + 1;
      const c = (iz + 1) * stride + ix;
      const d = c + 1;
      // Local +Z normal (becomes world +Y after rotation.x = -PI/2)
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setAttribute('aBedY', new THREE.Float32BufferAttribute(bedYs, 1));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Dense instanced 3D river cobbles & gravel pebble clusters scattered across the submerged riverbed
 * and shallow rocky bank slope so BOTH crystal-refracted underwater views and drained-bed views
 * read as richly stony alpine gravel rather than bare smooth silt!
 */
export function buildRiverbedGravelScatter(
  pebbleMat: THREE.Material,
  disposables: DisposableBag,
): THREE.InstancedMesh {
  const pebbleGeo = disposables.track(createOrganicBoulderGeometry(0.115, 0.056, 0.095, 73.1, 2));
  // Bake subtle underside-to-crown vertex AO into `color` attribute so riverbedStoneMat shades cleanly!
  const pPos = pebbleGeo.attributes.position as THREE.BufferAttribute;
  const pCols = new Float32Array(pPos.count * 3);
  for (let i = 0; i < pPos.count; i++) {
    const py = pPos.getY(i);
    const ao = Math.max(0.48, Math.min(1.0, 0.76 + py * 3.8));
    pCols[i * 3] = ao;
    pCols[i * 3 + 1] = ao;
    pCols[i * 3 + 2] = ao;
  }
  pebbleGeo.setAttribute('color', new THREE.BufferAttribute(pCols, 3));

  const dummy = new THREE.Object3D();
  const matrices: THREE.Matrix4[] = [];

  const pushPebble = (x: number, z: number, scale: number, seed: number) => {
    if (slabSignedDistance(x, z) > -0.2) return;
    const bedY = sampleTerrainHeight(x, z);
    if (bedY > WATER_Y + 0.08) return;
    // Keep resting skiff hull keel footprint free of oversized cobbles so grounded boat sits cleanly
    const dxBoat = x - 2.15;
    const dzBoat = z - 1.95;
    const nearBoat = Math.hypot(dxBoat, dzBoat) < 1.25;
    const effScale = nearBoat ? Math.min(scale, 0.52) : scale;

    const h1 = hash3(seed, 2.3, 9.1);
    const h2 = hash3(seed, 6.7, 3.4);
    const h3 = hash3(seed, 4.1, 8.2);
    const sx = effScale * (0.72 + h1 * 0.72);
    const sy = effScale * (0.48 + h2 * 0.52);
    const sz = effScale * (0.72 + h3 * 0.68);
    // Seat pebble snugly ~35% embedded into the riverbed silt/gravel
    dummy.position.set(x, bedY + sy * 0.016, z);
    dummy.rotation.set((h1 - 0.5) * 0.42, h2 * Math.PI * 2, (h3 - 0.5) * 0.42);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    matrices.push(dummy.matrix.clone());
  };

  // 1. Dense shoreline gravel-shoal belt right along the shallow transition slope (high visibility in drained & hero views!)
  for (let i = 0; i < 165; i++) {
    const s = 1400 + i * 19.3;
    const x = -5.85 + hash3(s, 1.1, 4.7) * 11.7;
    const shoreZ = coveShorelineZ(x);
    const z = shoreZ - 0.15 + hash3(s, 3.7, 8.9) * 3.1;
    const isCobble = hash3(s, 7.3, 2.5) > 0.68;
    const sc = isCobble ? 0.85 + hash3(s, 5.1, 9.3) * 1.15 : 0.34 + hash3(s, 5.1, 9.3) * 0.55;
    pushPebble(x, z, sc, s);
  }

  // 2. Deep cove basin scattered cobble & pebble clusters (catching Voronoi caustics through crystal water!)
  for (let i = 0; i < 215; i++) {
    const s = 2600 + i * 23.7;
    const x = -5.95 + hash3(s, 2.9, 6.1) * 11.9;
    const z = 0.2 + hash3(s, 8.3, 1.7) * 7.35;
    const isCobble = hash3(s, 4.9, 7.1) > 0.72;
    const sc = isCobble ? 0.92 + hash3(s, 9.7, 3.3) * 1.35 : 0.36 + hash3(s, 9.7, 3.3) * 0.58;
    pushPebble(x, z, sc, s);
  }

  const inst = new THREE.InstancedMesh(pebbleGeo, pebbleMat, matrices.length);
  for (const [i, m] of matrices.entries()) {
    inst.setMatrixAt(i, m);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.castShadow = true;
  inst.receiveShadow = true;
  disposables.add(() => inst.dispose());
  return inst;
}

/**
 * Welds a non-indexed IcosahedronGeometry into a seamless indexed unit sphere
 * with uniform isotropic triangles and smooth shared vertex normals.
 */
function createWeldedIcoSphere(detail: number): THREE.BufferGeometry {
  const raw = new THREE.IcosahedronGeometry(1, detail);
  const rawPos = raw.attributes.position as THREE.BufferAttribute;

  const vertMap = new Map<string, number>();
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < rawPos.count; i++) {
    const x = rawPos.getX(i);
    const y = rawPos.getY(i);
    const z = rawPos.getZ(i);
    const key = `${Math.round(x * 10000)},${Math.round(y * 10000)},${Math.round(z * 10000)}`;
    let idx = vertMap.get(key);
    if (idx === undefined) {
      idx = positions.length / 3;
      vertMap.set(key, idx);
      positions.push(x, y, z);
    }
    indices.push(idx);
  }
  raw.dispose();

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  return geom;
}

/**
 * Craggy, angular fractured basalt/granite shoreline boulder with crisp mineral cleavage planes
 * and stepped geological shelves (zero pillowy roundness!).
 */
export function createOrganicBoulderGeometry(
  rx: number,
  ry: number,
  rz: number,
  seed: number,
  detail = 4,
): THREE.BufferGeometry {
  const geom = createWeldedIcoSphere(detail);
  const pos = geom.attributes.position as THREE.BufferAttribute;

  const shearX = (hash3(seed, 1.7, 3.1) - 0.5) * 0.44;
  const shearZ = (hash3(seed, 5.3, 2.9) - 0.5) * 0.44;
  const cutYaw = hash3(seed, 9.1, 4.7) * Math.PI * 2;
  const cutCos = Math.cos(cutYaw);
  const cutSin = Math.sin(cutYaw);
  const cutYaw2 = cutYaw + 1.15;
  const cutCos2 = Math.cos(cutYaw2);
  const cutSin2 = Math.sin(cutYaw2);

  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);

    const rotX = ux * cutCos - uz * cutSin;
    const rotZ = ux * cutSin + uz * cutCos;
    const rotX2 = ux * cutCos2 - uz * cutSin2;
    // 4 intersecting flat angular mineral cleavage planes -> crisp faceted basalt/granite edges!
    const cut1 = Math.max(0, rotX * 0.84 + uy * 0.44 - 0.22);
    const cut2 = Math.max(0, -rotZ * 0.8 + uy * 0.42 - 0.22);
    const cut3 = Math.max(0, -rotX2 * 0.78 + uy * 0.36 - 0.26);
    const cut4 = Math.max(0, rotZ * 0.76 - uy * 0.25 - 0.32);
    const flatTop = Math.max(0, uy - 0.48) * 0.62;

    let x = (ux - cut1 * 0.58 * cutCos + cut3 * 0.42 * cutCos2) * rx + uy * shearX * rx;
    let y = (uy - flatTop) * ry;
    let z = (uz - cut2 * 0.56 * cutCos - cut4 * 0.38 * cutSin) * rz + uy * shearZ * rz;

    // Stepped angular basalt terrace shelves + sharp ridged fracture creases
    const ridge = ridged3D(ux * 2.8 + seed, uy * 2.1 + seed * 0.4, uz * 2.8 - seed, 4) ** 1.65;
    const strataRaw = fbm3D(ux * 1.5 - seed, uy * 3.4 + seed, uz * 1.5 + seed, 3);
    const terrace = (Math.floor(strataRaw * 4.5) / 4.5) * 0.42 + strataRaw * 0.58;
    const chip = ridged3D(ux * 6.2 + seed, uy * 6.2, uz * 6.2 - seed, 2) - 0.5;

    const scale = 0.68 + ridge * 0.44 + (terrace - 0.5) * 0.28 + chip * 0.14;
    x *= scale;
    z *= scale;
    y += (terrace - 0.5) * 0.18 + chip * 0.065;
    if (y < -ry * 0.72) y = -ry * 0.72;

    pos.setXYZ(i, x, y, z);
  }

  const uvArr = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uvArr[i * 2] = (pos.getX(i) + pos.getZ(i)) * 0.6;
    uvArr[i * 2 + 1] = pos.getY(i) * 0.6;
  }
  geom.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Photorealism micro-grounding details (#62):
 * 1) ~118 tiny angular dark stone crumbs / scree pebbles (2.5–7.5cm) scattered around boulder bases,
 *    cottage stone plinth edges, stepping stones & snow-to-shore transitions (zero floating seams!);
 * 2) 18 thin translucent pale-cyan glacial ice-crust shelf wedges clinging along the cold rocky waterline!
 */
export function buildScatteredBankScreeAndIceRim(
  screeMat: THREE.Material,
  iceRimMat: THREE.Material,
  boulderSpecs: readonly [number, number, number, number, number, number][],
  cottageOrigin: [number, number],
  disposables: DisposableBag,
): THREE.Group {
  const group = new THREE.Group();
  const dummy = new THREE.Object3D();

  // 1. Crisp angular chipped basalt scree crumbs (InstancedMesh)
  const crumbGeo = disposables.track(createOrganicBoulderGeometry(0.048, 0.032, 0.042, 41.3, 2));
  const crumbMatrices: THREE.Matrix4[] = [];

  const pushCrumb = (x: number, z: number, scale: number, seed: number) => {
    if (slabSignedDistance(x, z) > -0.22) return;
    const y = sampleTerrainHeight(x, z);
    if (y < WATER_Y - 0.04) return;
    const h1 = hash3(seed, 1.3, 7.9);
    const h2 = hash3(seed, 5.7, 2.1);
    const h3 = hash3(seed, 9.1, 4.3);
    dummy.position.set(x, y + scale * 0.008, z);
    dummy.rotation.set(h1 * Math.PI, h2 * Math.PI * 2, h3 * Math.PI);
    dummy.scale.set(
      scale * (0.75 + h1 * 0.7),
      scale * (0.55 + h2 * 0.55),
      scale * (0.75 + h3 * 0.7),
    );
    dummy.updateMatrix();
    crumbMatrices.push(dummy.matrix.clone());
  };

  // Cluster 8 tiny angular rock crumbs around each shoreline boulder base
  for (const [bi, [bx, bz, rx, , rz]] of boulderSpecs.entries()) {
    for (let k = 0; k < 8; k++) {
      const s = bi * 31 + k * 7.3 + 2.1;
      const ang = hash3(s, 2.7, 8.3) * Math.PI * 2;
      const dist = (0.78 + hash3(s, 4.9, 1.7) * 0.58) * Math.max(rx, rz);
      pushCrumb(
        bx + Math.cos(ang) * dist,
        bz + Math.sin(ang) * dist,
        0.55 + hash3(s, 6.1, 3.5) * 1.15,
        s,
      );
    }
  }

  // Cluster 28 scattered scree pebbles along the cottage plinth perimeter, stoop & footstep path
  for (let i = 0; i < 28; i++) {
    const s = 300 + i * 11.7;
    const ang = (i / 28) * Math.PI * 2 + hash3(s, 1.9, 5.3) * 0.25;
    const rx = 1.15 + hash3(s, 3.7, 8.1) * 0.65;
    const rz = 0.88 + hash3(s, 7.1, 2.9) * 0.58;
    pushCrumb(
      cottageOrigin[0] + Math.cos(ang) * rx,
      cottageOrigin[1] + Math.sin(ang) * rz,
      0.48 + hash3(s, 4.3, 9.7) * 0.95,
      s,
    );
  }

  // Cluster 32 dark stone crumbs & scree flecks along the snow-to-shoreline transition & stone lantern plinth
  for (let i = 0; i < 32; i++) {
    const s = 600 + i * 13.3;
    const x = -5.1 + (i / 31) * 9.8 + (hash3(s, 2.1, 6.7) - 0.5) * 0.45;
    const shoreZ = coveShorelineZ(x);
    const z = shoreZ - 0.12 - hash3(s, 5.3, 1.9) * 0.95;
    pushCrumb(x, z, 0.45 + hash3(s, 8.9, 3.1) * 1.05, s);
  }

  if (crumbMatrices.length > 0) {
    const crumbInst = new THREE.InstancedMesh(crumbGeo, screeMat, crumbMatrices.length);
    for (const [i, m] of crumbMatrices.entries()) crumbInst.setMatrixAt(i, m);
    crumbInst.instanceMatrix.needsUpdate = true;
    crumbInst.castShadow = true;
    crumbInst.receiveShadow = true;
    group.add(crumbInst);
  }

  // 2. Delicate thin frosted skim-ice wedges hugging flush along the cold rocky cove waterline!
  const icePlateShape = new THREE.Shape();
  icePlateShape.moveTo(-0.24, -0.05);
  icePlateShape.lineTo(-0.13, 0.1);
  icePlateShape.lineTo(0.06, 0.13);
  icePlateShape.lineTo(0.22, 0.05);
  icePlateShape.lineTo(0.17, -0.08);
  icePlateShape.lineTo(-0.06, -0.1);
  icePlateShape.closePath();
  const iceShelfGeo = disposables.track(
    new THREE.ExtrudeGeometry(icePlateShape, {
      depth: 0.008,
      bevelEnabled: true,
      bevelThickness: 0.003,
      bevelSize: 0.006,
      bevelSegments: 2,
    }),
  );
  iceShelfGeo.rotateX(Math.PI / 2);

  const iceMatrices: THREE.Matrix4[] = [];
  for (let i = 0; i < 14; i++) {
    const s = 900 + i * 17.1;
    const x = -5.1 + (i / 13) * 9.6 + (hash3(s, 1.7, 4.3) - 0.5) * 0.25;
    // Skip the entire jetty & mooring approach footprint so skim-ice frames natural rocky coves cleanly!
    if (x > -2.35 && x < 0.95) continue;
    const shoreZ = coveShorelineZ(x);
    const z = shoreZ + 0.02 + hash3(s, 3.3, 7.1) * 0.1;
    if (slabSignedDistance(x, z) > -0.3) continue;
    const sc = 0.34 + hash3(s, 6.7, 2.9) * 0.38;
    dummy.position.set(x, WATER_Y + 0.005, z);
    dummy.rotation.set(0, hash3(s, 8.1, 5.3) * Math.PI * 2, 0);
    dummy.scale.set(sc * 0.95, 1.0, sc * 0.65);
    dummy.updateMatrix();
    iceMatrices.push(dummy.matrix.clone());
  }

  if (iceMatrices.length > 0) {
    const iceInst = new THREE.InstancedMesh(iceShelfGeo, iceRimMat, iceMatrices.length);
    for (const [i, m] of iceMatrices.entries()) iceInst.setMatrixAt(i, m);
    iceInst.instanceMatrix.needsUpdate = true;
    iceInst.renderOrder = 5;
    group.add(iceInst);
  }

  return group;
}

/**
 * Custom tapered organic branch/tube along a 3D spline
 */
function createTaperedBranchGeometry(
  points: THREE.Vector3[],
  rStart: number,
  rEnd: number,
  tubularSegs: number,
  radialSegs: number,
  knurlAmp = 0.06,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(tubularSegs, false);

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    const center = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    if (!N || !B) continue;

    const rootFlare = t < 0.15 ? 1 + ((0.15 - t) / 0.15) ** 2 * 0.45 : 1;
    const baseR = (rStart + (rEnd - rStart) * t ** 0.85) * rootFlare;

    for (let j = 0; j <= radialSegs; j++) {
      const v = j / radialSegs;
      const theta = v * Math.PI * 2;
      const knurl =
        1 +
        Math.sin(theta * 3 + t * 12) * knurlAmp +
        Math.cos(theta * 5 - t * 20) * (knurlAmp * 0.5);
      const r = baseR * knurl;

      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      positions.push(
        center.x + r * (cosT * N.x + sinT * B.x),
        center.y + r * (cosT * N.y + sinT * B.y),
        center.z + r * (cosT * N.z + sinT * B.z),
      );
      uvs.push(v, t * 3.5);
    }
  }

  const stride = radialSegs + 1;
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * High-polygon botanical 3D drooping evergreen spruce bough frond:
 * 15 layered multi-angled curved sub-twigs & feathery needlelet side-fans
 * with 10-segment smooth gravity-droop Bézier spines, 5-vertex arched cross-sections,
 * and serrated organic pine-needle tuft silhouettes (zero low-poly faceted wedges!).
 */
function createSpruceBoughEvergreenGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const sprigs: {
    z0: number;
    yaw: number;
    roll: number;
    len: number;
    width: number;
    droop: number;
    yOff: number;
    tuftFreq: number;
  }[] = [
    // Inner basal bough sub-fronds (dense shadow depth near trunk)
    {
      z0: 0.04,
      yaw: -0.92,
      roll: -0.22,
      len: 0.36,
      width: 0.135,
      droop: 0.12,
      yOff: -0.015,
      tuftFreq: 5,
    },
    {
      z0: 0.04,
      yaw: 0.92,
      roll: 0.22,
      len: 0.36,
      width: 0.135,
      droop: 0.12,
      yOff: -0.015,
      tuftFreq: 5,
    },
    {
      z0: 0.14,
      yaw: -0.72,
      roll: -0.18,
      len: 0.48,
      width: 0.155,
      droop: 0.16,
      yOff: -0.025,
      tuftFreq: 6,
    },
    {
      z0: 0.14,
      yaw: 0.72,
      roll: 0.18,
      len: 0.48,
      width: 0.155,
      droop: 0.16,
      yOff: -0.025,
      tuftFreq: 6,
    },
    // Mid-bough lush drooping feathery lateral twigs (upper + lower staggered pairs)
    {
      z0: 0.28,
      yaw: -0.58,
      roll: -0.14,
      len: 0.52,
      width: 0.16,
      droop: 0.21,
      yOff: -0.04,
      tuftFreq: 7,
    },
    {
      z0: 0.28,
      yaw: 0.58,
      roll: 0.14,
      len: 0.52,
      width: 0.16,
      droop: 0.21,
      yOff: -0.04,
      tuftFreq: 7,
    },
    {
      z0: 0.36,
      yaw: -0.44,
      roll: 0.08,
      len: 0.46,
      width: 0.145,
      droop: 0.23,
      yOff: -0.08,
      tuftFreq: 6,
    },
    {
      z0: 0.36,
      yaw: 0.44,
      roll: -0.08,
      len: 0.46,
      width: 0.145,
      droop: 0.23,
      yOff: -0.08,
      tuftFreq: 6,
    },
    // Outer distal needlelet fans curving gently up at tips
    {
      z0: 0.52,
      yaw: -0.42,
      roll: -0.12,
      len: 0.44,
      width: 0.135,
      droop: 0.24,
      yOff: -0.1,
      tuftFreq: 6,
    },
    {
      z0: 0.52,
      yaw: 0.42,
      roll: 0.12,
      len: 0.44,
      width: 0.135,
      droop: 0.24,
      yOff: -0.1,
      tuftFreq: 6,
    },
    {
      z0: 0.68,
      yaw: -0.32,
      roll: -0.08,
      len: 0.34,
      width: 0.11,
      droop: 0.2,
      yOff: -0.16,
      tuftFreq: 5,
    },
    {
      z0: 0.68,
      yaw: 0.32,
      roll: 0.08,
      len: 0.34,
      width: 0.11,
      droop: 0.2,
      yOff: -0.16,
      tuftFreq: 5,
    },
    // Lower hanging under-curtain twigs for rich silhouette depth from below
    {
      z0: 0.22,
      yaw: -0.24,
      roll: -0.16,
      len: 0.54,
      width: 0.15,
      droop: 0.32,
      yOff: -0.075,
      tuftFreq: 6,
    },
    {
      z0: 0.22,
      yaw: 0.24,
      roll: 0.16,
      len: 0.54,
      width: 0.15,
      droop: 0.32,
      yOff: -0.075,
      tuftFreq: 6,
    },
    // Primary central arched main bough spine
    { z0: 0.0, yaw: 0.0, roll: 0.0, len: 1.06, width: 0.22, droop: 0.31, yOff: 0.0, tuftFreq: 9 },
  ];

  const lenSegs = 8;
  const crossPts = 5;

  for (const sp of sprigs) {
    const cosY = Math.cos(sp.yaw);
    const sinY = Math.sin(sp.yaw);
    const dirX = sinY;
    const dirZ = cosY;
    const sideX = cosY;
    const sideZ = -sinY;

    const baseIdx = positions.length / 3;
    for (let s = 0; s <= lenSegs; s++) {
      const t = s / lenSegs;
      const dist = t * sp.len;
      const cx = dirX * dist;
      const cz = sp.z0 + dirZ * dist;
      const cy =
        sp.yOff -
        sp.droop * (t * t * (1.08 - 0.14 * t)) +
        Math.sin(t * Math.PI) * 0.032 +
        Math.max(0, t - 0.72) * 0.065;
      const needleNotch = 1.0 + Math.sin(t * Math.PI * sp.tuftFreq) * 0.16 * (1 - t * 0.4);
      const w = sp.width * Math.sin(t * Math.PI * 0.9 + 0.12) * (1 - t * 0.52) * needleNotch;
      const crownLift = 0.048 * (1 - t * 0.62);

      for (let c = 0; c < crossPts; c++) {
        const u = c / (crossPts - 1);
        const f = u * 2 - 1;
        const archY = (1 - f * f) * crownLift - Math.abs(f) * 0.044;
        const rollY = f * sp.roll * w * 0.45;
        const sweepBack = -Math.abs(f) * w * 0.48;
        const px = cx + sideX * f * w + dirX * sweepBack;
        const py = cy + archY + rollY;
        const pz = cz + sideZ * f * w + dirZ * sweepBack;
        positions.push(px, py, pz);
        uvs.push(u, t);
      }
    }

    for (let s = 0; s < lenSegs; s++) {
      const r0 = baseIdx + s * crossPts;
      const r1 = r0 + crossPts;
      for (let c = 0; c < crossPts - 1; c++) {
        const a = r0 + c;
        const b = r1 + c;
        const d = r0 + c + 1;
        const e = r1 + c + 1;
        indices.push(a, b, d, d, b, e);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * High-polygon sculpted thick pillowy snow drift resting atop each drooping spruce bough!
 * 18×12 smooth curved manifold cushion (rounded top dome + tucked under-curled snow lip +
 * multi-lobed organic puff undulation wrapping over side twigs — zero flat faceted lozenges!).
 */
function createSpruceBoughSnowCapGeometry(): THREE.BufferGeometry {
  const lenSegs = 14;
  const ringSegs = 10;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let il = 0; il <= lenSegs; il++) {
    const t = il / lenSegs;
    const z = 0.03 + t * 0.94;
    const spineY =
      0.022 -
      0.295 * (t * t * (1.06 - 0.12 * t)) +
      Math.sin(t * Math.PI) * 0.034 +
      Math.max(0, t - 0.74) * 0.052;
    const lobe =
      1.0 + Math.sin(t * Math.PI * 3.0) * 0.14 + Math.sin(t * Math.PI * 6.0 + 0.8) * 0.05;
    const endTaper = Math.sin(t * Math.PI) ** 0.58;
    const halfW = 0.275 * endTaper * (1 - t * 0.26) * lobe;
    const domeH = 0.108 * endTaper * (1 - t * 0.24) * (0.92 + 0.12 * Math.cos(t * Math.PI * 4.0));
    const underDrop = 0.026 * endTaper;

    for (let ir = 0; ir <= ringSegs; ir++) {
      const u = ir / ringSegs;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const x = cosT * halfW;
      const puff =
        sinT > 0
          ? (Math.sin(t * 14.0 + cosT * 2.8) * 0.011 + Math.cos(t * 21.0 - cosT * 4.2) * 0.005) *
            sinT *
            endTaper
          : 0;
      const yOff = sinT >= 0 ? sinT ** 0.78 * domeH + puff : sinT * underDrop;
      const zOff = -Math.abs(cosT) * halfW * 0.22;

      positions.push(x, spineY + yOff, z + zOff);
      uvs.push(u, t);
    }
  }

  const stride = ringSegs + 1;
  for (let il = 0; il < lenSegs; il++) {
    for (let ir = 0; ir < ringSegs; ir++) {
      const a = il * stride + ir;
      const b = (il + 1) * stride + ir;
      const c = (il + 1) * stride + (ir + 1);
      const d = il * stride + (ir + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

export interface SpruceTreeSpec {
  x: number;
  z: number;
  height: number;
  baseRadius: number;
  tiers: number;
  seed: number;
}

export interface ShudderableSpruceTree {
  index: number;
  pivot: THREE.Group;
  upperPivot: THREE.Group;
  hitProxy: THREE.Mesh;
  origin: THREE.Vector3;
  height: number;
  baseRadius: number;
  perchPointWorld: THREE.Vector3;
  shudderAmp: number;
  shudderTimer: number;
  shudderAxis: number;
}

export interface SpruceForestResult {
  group: THREE.Group;
  trees: ShudderableSpruceTree[];
}

/**
 * Builds 7 independently shudderable multi-tiered snow-laden spruce/conifer pines!
 * Each tree has a root pivot + nested upper canopy whip pivot, its own batched evergreen/snow InstancedMeshes,
 * a click hitProxy, and an exact upper-mid perch point for the Hero Perching Night Heron!
 */
export function buildSnowLadenSpruceForest(
  specs: SpruceTreeSpec[],
  barkMat: THREE.Material,
  evergreenMat: THREE.Material,
  snowCapMat: THREE.Material,
  disposables: DisposableBag,
): SpruceForestResult {
  const group = new THREE.Group();
  const boughGeo = disposables.track(createSpruceBoughEvergreenGeometry());
  const snowGeo = disposables.track(createSpruceBoughSnowCapGeometry());
  const hitProxyMat = disposables.track(new THREE.MeshBasicMaterial({ visible: false }));
  const trees: ShudderableSpruceTree[] = [];
  const dummy = new THREE.Object3D();

  for (const [treeIdx, spec] of specs.entries()) {
    const groundY = sampleTerrainHeight(spec.x, spec.z);
    const pivot = new THREE.Group();
    pivot.position.set(spec.x, groundY, spec.z);
    group.add(pivot);

    const splitY = spec.height * 0.46;
    const upperPivot = new THREE.Group();
    upperPivot.position.set(0, splitY, 0);
    pivot.add(upperPivot);

    const trunkR = 0.085 + spec.height * 0.014;
    const midOffX = (hash3(spec.seed, 1, 2) - 0.5) * 0.08;
    const midOffZ = (hash3(spec.seed, 3, 4) - 0.5) * 0.08;

    const lowerTrunkGeo = disposables.track(
      createTaperedBranchGeometry(
        [
          new THREE.Vector3(0, -0.14, 0),
          new THREE.Vector3(midOffX * 0.5, splitY * 0.55, midOffZ * 0.5),
          new THREE.Vector3(midOffX, splitY + 0.06, midOffZ),
        ],
        trunkR,
        trunkR * 0.58,
        14,
        14,
        0.06,
      ),
    );
    const lowerTrunk = new THREE.Mesh(lowerTrunkGeo, barkMat);
    lowerTrunk.castShadow = true;
    lowerTrunk.receiveShadow = true;
    pivot.add(lowerTrunk);

    const upperTrunkGeo = disposables.track(
      createTaperedBranchGeometry(
        [
          new THREE.Vector3(midOffX, -0.04, midOffZ),
          new THREE.Vector3(midOffX * 0.4, (spec.height - splitY) * 0.5, midOffZ * 0.4),
          new THREE.Vector3(0, spec.height * 0.96 - splitY, 0),
        ],
        trunkR * 0.6,
        0.014,
        14,
        12,
        0.05,
      ),
    );
    const upperTrunk = new THREE.Mesh(upperTrunkGeo, barkMat);
    upperTrunk.castShadow = true;
    upperTrunk.receiveShadow = true;
    upperPivot.add(upperTrunk);

    const lowerBoughs: THREE.Matrix4[] = [];
    const lowerSnow: THREE.Matrix4[] = [];
    const upperBoughs: THREE.Matrix4[] = [];
    const upperSnow: THREE.Matrix4[] = [];

    // 13–16 lush stacked drooping whorls split cleanly across lower root pivot & elastic upper whip pivot!
    const denseTiers = Math.round(spec.tiers * 1.15);
    for (let tier = 0; tier < denseTiers; tier++) {
      const frac = tier / (denseTiers - 1);
      const localY = spec.height * (0.1 + frac * 0.86);
      const isUpper = localY >= splitY;
      const relY = isUpper ? localY - splitY : localY;

      const tierRad = spec.baseRadius * (1 - frac ** 0.88 * 0.84);
      const boughsInWhorl = Math.max(5, Math.round(10 - frac * 4.2));
      const goldenTwist = tier * 2.39996 + spec.seed;

      for (let b = 0; b < boughsInWhorl; b++) {
        const h1 = hash3(spec.seed + tier * 13, b * 17, 1.1);
        const h2 = hash3(spec.seed + tier * 29, b * 23, 5.7);
        const yaw = goldenTwist + (b / boughsInWhorl) * Math.PI * 2 + (h1 - 0.5) * 0.35;

        const lenScale = tierRad * (0.85 + h2 * 0.32);
        const wScale = tierRad * (0.78 + h1 * 0.28);
        const pitch = 0.14 + (1 - frac) * 0.18 + (h1 - 0.5) * 0.1;

        dummy.position.set(0, relY + (h2 - 0.5) * 0.06, 0);
        dummy.rotation.set(pitch, yaw, (h1 - 0.5) * 0.14);
        dummy.scale.set(wScale, 0.85 + (1 - frac) * 0.35, lenScale);
        dummy.updateMatrix();
        (isUpper ? upperBoughs : lowerBoughs).push(dummy.matrix.clone());

        if (h2 > 0.08) {
          dummy.scale.set(
            wScale * 0.96,
            (0.85 + (1 - frac) * 0.45) * (0.82 + h1 * 0.36),
            lenScale * 0.95,
          );
          dummy.updateMatrix();
          (isUpper ? upperSnow : lowerSnow).push(dummy.matrix.clone());
        }
      }
    }

    // Pointed spire tip cap on upperPivot
    dummy.position.set(0, spec.height * 0.96 - splitY, 0);
    dummy.rotation.set(-Math.PI * 0.42, spec.seed, 0);
    dummy.scale.set(0.18, 0.24, 0.36);
    dummy.updateMatrix();
    upperBoughs.push(dummy.matrix.clone());
    upperSnow.push(dummy.matrix.clone());

    const addInst = (
      parent: THREE.Group,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      mats: THREE.Matrix4[],
    ) => {
      if (mats.length === 0) return;
      const inst = new THREE.InstancedMesh(geo, mat, mats.length);
      for (const [i, m] of mats.entries()) inst.setMatrixAt(i, m);
      inst.instanceMatrix.needsUpdate = true;
      inst.castShadow = true;
      inst.receiveShadow = true;
      parent.add(inst);
    };

    addInst(pivot, boughGeo, evergreenMat, lowerBoughs);
    addInst(pivot, snowGeo, snowCapMat, lowerSnow);
    addInst(upperPivot, boughGeo, evergreenMat, upperBoughs);
    addInst(upperPivot, snowGeo, snowCapMat, upperSnow);

    // Invisible click hit proxy so clicking ANY pine tree triggers elastic shudder + 320-particle snow cascade!
    const hitProxy = new THREE.Mesh(
      disposables.track(new THREE.ConeGeometry(spec.baseRadius * 1.05, spec.height * 0.95, 8)),
      hitProxyMat,
    );
    hitProxy.position.y = spec.height * 0.5;
    hitProxy.userData.pineTreeIndex = treeIdx;
    pivot.add(hitProxy);

    // Exposed front-facing upper-mid snowy bough perch point (facing +X/+Z toward the pier & mirror river!)
    const perchY = groundY + spec.height * 0.62;
    const perchOut = spec.baseRadius * 0.46;
    const perchPointWorld = new THREE.Vector3(
      spec.x + perchOut * 0.65,
      perchY,
      spec.z + perchOut * 0.78,
    );

    trees.push({
      index: treeIdx,
      pivot,
      upperPivot,
      hitProxy,
      origin: new THREE.Vector3(spec.x, groundY, spec.z),
      height: spec.height,
      baseRadius: spec.baseRadius,
      perchPointWorld,
      shudderAmp: 0,
      shudderTimer: 0,
      shudderAxis: 0.4,
    });
  }

  return { group, trees };
}

/**
 * Weathered Timber Plank Jetty (木栈桥) jutting into the dark mirror cove!
 * 16 individually beveled & varied planks, 64 forged iron nail heads, stringers,
 * 8 mossy wet pilings, heavy mooring bollard with wrapped rope, and coiled spare rope!
 */
export interface JettyBuildResult {
  group: THREE.Group;
  bollardRopeAnchorWorld: THREE.Vector3;
  coiledRopePos: THREE.Vector3;
}

export function buildWeatheredTimberJetty(
  origin: [number, number, number],
  yaw: number,
  materials: {
    plankMat: THREE.Material;
    pilingMat: THREE.Material;
    ironMat: THREE.Material;
    ropeMat: THREE.Material;
    snowCapMat: THREE.Material;
    icicleMat: THREE.Material;
  },
  disposables: DisposableBag,
): JettyBuildResult {
  const group = new THREE.Group();
  group.position.set(...origin);
  group.rotation.y = yaw;

  const deckY = 0.34;
  const jettyLen = 2.68;
  const jettyW = 1.24;

  // Dual longitudinal heavy cedar stringer beams supporting the planks
  const stringerGeo = disposables.track(new THREE.BoxGeometry(jettyLen, 0.085, 0.095));
  for (const zOff of [-0.42, 0.42]) {
    const beam = new THREE.Mesh(stringerGeo, materials.pilingMat);
    beam.position.set(jettyLen * 0.5, deckY - 0.068, zOff);
    beam.castShadow = true;
    beam.receiveShadow = true;
    group.add(beam);
  }

  // Cross-brace ties underneath stringers
  const braceGeo = disposables.track(new THREE.BoxGeometry(0.08, 0.075, jettyW - 0.14));
  for (const xPos of [0.35, 1.15, 1.95, 2.52]) {
    const brace = new THREE.Mesh(braceGeo, materials.pilingMat);
    brace.position.set(xPos, deckY - 0.125, 0);
    brace.castShadow = true;
    group.add(brace);
  }

  // 8 Wet mossy submerged cedar pilings driven cleanly into the cove riverbed
  const pilingGeo = disposables.track(new THREE.CylinderGeometry(0.064, 0.074, 0.96, 24));
  for (const xPos of [0.35, 1.15, 1.95, 2.52]) {
    for (const zOff of [-0.52, 0.52]) {
      const piling = new THREE.Mesh(pilingGeo, materials.pilingMat);
      piling.position.set(xPos, deckY - 0.44, zOff);
      piling.rotation.z = (hash3(xPos, zOff, 1.2) - 0.5) * 0.05;
      piling.castShadow = true;
      piling.receiveShadow = true;
      group.add(piling);
    }
  }

  // 16 individual weathered beveled cedar planks with slight organic variation + 64 forged iron nail heads!
  const plankCount = 16;
  const plankStep = jettyLen / plankCount;
  const nailGeo = disposables.track(new THREE.CylinderGeometry(0.008, 0.008, 0.012, 10));
  const nailMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  for (let i = 0; i < plankCount; i++) {
    const h1 = hash3(i, 3.1, 7.2);
    const h2 = hash3(i, 8.4, 2.5);
    const pW = plankStep * (0.82 + h1 * 0.08);
    const pL = jettyW + (h2 - 0.5) * 0.08;
    const pH = 0.044 + (h1 - 0.5) * 0.008;

    const pGeo = disposables.track(new THREE.BoxGeometry(pW, pH, pL));
    const plank = new THREE.Mesh(pGeo, materials.plankMat);
    const px = (i + 0.5) * plankStep;
    const pz = (h1 - 0.5) * 0.025;
    plank.position.set(px, deckY + (h2 - 0.5) * 0.006, pz);
    plank.rotation.y = (h1 - 0.5) * 0.028;
    plank.rotation.x = (h2 - 0.5) * 0.016;
    plank.castShadow = true;
    plank.receiveShadow = true;
    group.add(plank);

    // 4 forged dark iron nail heads per plank (2 at each stringer intersection)
    for (const nz of [-0.46, -0.38, 0.38, 0.46]) {
      dummy.position.set(px + (h1 - 0.5) * 0.015, deckY + pH * 0.5 + 0.003, nz);
      dummy.rotation.set(0, h2 * Math.PI, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      nailMatrices.push(dummy.matrix.clone());
    }
  }

  const nailsInst = new THREE.InstancedMesh(nailGeo, materials.ironMat, nailMatrices.length);
  for (const [i, m] of nailMatrices.entries()) nailsInst.setMatrixAt(i, m);
  nailsInst.instanceMatrix.needsUpdate = true;
  group.add(nailsInst);

  // Heavy Timber Mooring Bollard rising at the front-right corner of the jetty head
  const bollard = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.072, 0.082, 0.98, 28)),
    materials.pilingMat,
  );
  bollard.position.set(2.54, deckY - 0.16, 0.54);
  bollard.castShadow = true;
  bollard.receiveShadow = true;
  group.add(bollard);

  // Tiny snow pillow cap resting on top of the mooring bollard
  const cap = new THREE.Mesh(
    disposables.track(new THREE.SphereGeometry(0.074, 24, 18)),
    materials.snowCapMat,
  );
  cap.scale.set(1.0, 0.38, 1.0);
  cap.position.set(2.54, deckY + 0.33, 0.54);
  group.add(cap);

  // 5 turns of braided hemp mooring rope wrapped cleanly around the bollard
  const wrapGeo = disposables.track(new THREE.TorusGeometry(0.082, 0.013, 14, 36));
  wrapGeo.rotateX(Math.PI / 2);
  for (let w = 0; w < 5; w++) {
    const wrap = new THREE.Mesh(wrapGeo, materials.ropeMat);
    wrap.position.set(2.54, deckY + 0.12 + w * 0.025, 0.54);
    wrap.rotation.z = (w % 2 === 0 ? 1 : -1) * 0.04;
    wrap.castShadow = true;
    group.add(wrap);
  }

  // Coiled spare hemp mooring rope resting neatly on the jetty planks!
  const coilLocal = new THREE.Vector3(1.82, deckY + 0.028, 0.28);
  for (let c = 0; c < 5; c++) {
    const cGeo = disposables.track(new THREE.TorusGeometry(0.068 + c * 0.022, 0.012, 14, 40));
    cGeo.rotateX(Math.PI / 2);
    const ring = new THREE.Mesh(cGeo, materials.ropeMat);
    ring.position.set(coilLocal.x, coilLocal.y + (c % 2) * 0.008, coilLocal.z);
    ring.castShadow = true;
    ring.receiveShadow = true;
    group.add(ring);
  }

  // Delicate, organically clustered slender crystal icicles hanging beneath wet jetty plank edges
  // (varied tiny clusters with natural gaps — ZERO uniform spiky sawtooth reflection line!)
  const icicleGeo = disposables.track(new THREE.ConeGeometry(0.0055, 1.0, 10));
  icicleGeo.rotateX(Math.PI);
  icicleGeo.translate(0, -0.5, 0);
  const icicleMatrices: THREE.Matrix4[] = [];
  const jettyClusters: readonly [number, number, number][] = [
    [0.42, 1, 0.068],
    [0.47, 1, 0.044],
    [1.08, 1, 0.082],
    [1.14, 1, 0.052],
    [1.21, 1, 0.036],
    [1.86, 1, 0.074],
    [1.92, 1, 0.046],
    [2.44, 1, 0.064],
    [0.58, -1, 0.072],
    [0.64, -1, 0.045],
    [1.36, -1, 0.086],
    [1.42, -1, 0.054],
    [2.16, -1, 0.066],
    [2.22, -1, 0.042],
  ];
  for (const [idx, [ix, side, len]] of jettyClusters.entries()) {
    const h1 = hash3(idx * 5.1, 2.3, 9.7);
    const iz = side * (jettyW * 0.5 - 0.02);
    dummy.position.set(ix, deckY - 0.018, iz);
    dummy.rotation.set(0, h1 * Math.PI * 2, (h1 - 0.5) * 0.04);
    dummy.scale.set(0.65 + h1 * 0.45, len, 0.65 + h1 * 0.45);
    dummy.updateMatrix();
    icicleMatrices.push(dummy.matrix.clone());
  }
  const jettyIcicles = new THREE.InstancedMesh(
    icicleGeo,
    materials.icicleMat,
    icicleMatrices.length,
  );
  for (const [i, m] of icicleMatrices.entries()) jettyIcicles.setMatrixAt(i, m);
  jettyIcicles.instanceMatrix.needsUpdate = true;
  jettyIcicles.renderOrder = 5;
  group.add(jettyIcicles);

  group.updateMatrixWorld(true);
  const bollardRopeAnchorWorld = new THREE.Vector3(2.54, deckY + 0.21, 0.54).applyMatrix4(
    group.matrixWorld,
  );
  const coiledRopePos = coilLocal.clone().applyMatrix4(group.matrixWorld);

  return { group, bollardRopeAnchorWorld, coiledRopePos };
}

/**
 * Carved Weathered Granite Stone Lantern (古石灯笼) at the pier head!
 * Stepped hexagonal foundation, lotus-collared shaft, flared platform, hollowed 6-mullion firebox
 * with flickering warm oil candle & practical golden PointLight, snow-laden curved pagoda roof + finial!
 */
export interface StoneLanternParts {
  group: THREE.Group;
  candleFlame: THREE.Mesh;
  light: THREE.SpotLight;
  fireboxGlow: THREE.PointLight;
}

export function buildCarvedStoneLantern(
  graniteMat: THREE.Material,
  snowMat: THREE.Material,
  flameMat: THREE.Material,
  disposables: DisposableBag,
): StoneLanternParts {
  const group = new THREE.Group();

  // 1. Stepped hexagonal granite base (基础)
  const base1 = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.28, 0.34, 0.1, 6)),
    graniteMat,
  );
  base1.position.y = 0.05;
  const base2 = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.21, 0.26, 0.075, 6)),
    graniteMat,
  );
  base2.position.y = 0.135;

  // 2. Sculpted tapered stone column shaft (竿) with carved rings
  const shaftProfile = [
    new THREE.Vector2(0.125, 0.0),
    new THREE.Vector2(0.105, 0.06),
    new THREE.Vector2(0.088, 0.28),
    new THREE.Vector2(0.112, 0.31),
    new THREE.Vector2(0.086, 0.34),
    new THREE.Vector2(0.095, 0.56),
    new THREE.Vector2(0.135, 0.62),
  ];
  const shaft = new THREE.Mesh(
    disposables.track(new THREE.LatheGeometry(shaftProfile, 28)),
    graniteMat,
  );
  shaft.position.y = 0.17;

  // 3. Flared hexagonal firebox hearth platform (中台)
  const hearth = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.24, 0.15, 0.1, 6)),
    graniteMat,
  );
  hearth.position.y = 0.83;

  // 4. Hollowed firebox (火袋) with 6 carved stone corner mullions
  const mullionGeo = disposables.track(new THREE.CylinderGeometry(0.02, 0.022, 0.26, 6));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const m = new THREE.Mesh(mullionGeo, graniteMat);
    m.position.set(Math.cos(a) * 0.155, 1.01, Math.sin(a) * 0.155);
    m.castShadow = true;
    group.add(m);
  }

  // Carved stone candle saucer + glowing warm flickering oil flame core
  const saucer = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.068, 0.052, 0.025, 24)),
    graniteMat,
  );
  saucer.position.y = 0.895;
  const candleFlame = new THREE.Mesh(
    disposables.track(new THREE.SphereGeometry(0.042, 24, 18)),
    flameMat,
  );
  candleFlame.scale.set(0.85, 1.45, 0.85);
  candleFlame.position.y = 0.96;

  // 5. Thick dark carved hexagonal granite pagoda roof (笠) + sculpted snow pillow + lotus finial (宝珠)
  const roofProfile = [
    new THREE.Vector2(0.02, 0.25),
    new THREE.Vector2(0.12, 0.2),
    new THREE.Vector2(0.25, 0.12),
    new THREE.Vector2(0.4, 0.025),
    new THREE.Vector2(0.42, -0.022),
    new THREE.Vector2(0.18, -0.022),
  ];
  const roof = new THREE.Mesh(
    disposables.track(new THREE.LatheGeometry(roofProfile, 6)),
    graniteMat,
  );
  roof.position.y = 1.16;

  // Crisp cool snow cap resting atop the dark granite pagoda roof
  const snowRoofProfile = [
    new THREE.Vector2(0.018, 0.275),
    new THREE.Vector2(0.118, 0.226),
    new THREE.Vector2(0.245, 0.145),
    new THREE.Vector2(0.365, 0.055),
    new THREE.Vector2(0.372, 0.032),
  ];
  const snowRoof = new THREE.Mesh(
    disposables.track(new THREE.LatheGeometry(snowRoofProfile, 6)),
    snowMat,
  );
  snowRoof.position.y = 1.165;

  const finialProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.058, 0.02),
    new THREE.Vector2(0.048, 0.065),
    new THREE.Vector2(0.018, 0.125),
    new THREE.Vector2(0.0, 0.145),
  ];
  const finial = new THREE.Mesh(
    disposables.track(new THREE.LatheGeometry(finialProfile, 28)),
    graniteMat,
  );
  finial.position.y = 1.4;

  for (const part of [base1, base2, shaft, hearth, saucer, roof, snowRoof, finial]) {
    part.castShadow = true;
    part.receiveShadow = true;
    group.add(part);
  }
  group.add(candleFlame);

  // Downward-aimed golden SpotLight underneath the thick granite roof (ZERO light bleed through stone cap!)
  const light = new THREE.SpotLight('#ff9a36', 9.5, 6.8, 1.18, 0.72, 1.8);
  light.position.set(0, 1.07, 0);
  light.target.position.set(0, 0.0, 0);
  group.add(light, light.target);

  // Subtle warm local firebox fill lighting the 6 stone mullions without blowing out the granite roof!
  const fireboxGlow = new THREE.PointLight('#ff9430', 1.15, 2.2, 2.0);
  fireboxGlow.position.set(0, 0.94, 0);
  group.add(fireboxGlow);

  return { group, candleFlame, light, fireboxGlow };
}

export interface RiversideCottageParts {
  group: THREE.Group;
  chimneyTopLocal: THREE.Vector3;
  porchLight: THREE.PointLight;
  windowLight: THREE.PointLight;
  eaveLanternPivot: THREE.Group;
}

/**
 * Helper: Builds a traditional Chinese glowing carved wooden lattice window (花格木窗)
 * with backlit mulberry rice-paper glow and 3D dark cedar frame + geometric muntin bars.
 */
function buildChineseLatticeWindow(
  width: number,
  height: number,
  frameMat: THREE.Material,
  windowGlowMat: THREE.Material,
  disposables: DisposableBag,
): THREE.Group {
  const win = new THREE.Group();
  const pane = new THREE.Mesh(
    disposables.track(new THREE.PlaneGeometry(width - 0.04, height - 0.04)),
    windowGlowMat,
  );
  pane.position.z = 0.004;
  win.add(pane);

  const frameT = 0.032;
  const frameD = 0.038;
  // Outer surround rails
  const topBotGeo = disposables.track(new THREE.BoxGeometry(width + 0.03, frameT, frameD));
  const leftRightGeo = disposables.track(new THREE.BoxGeometry(frameT, height, frameD));
  for (const sy of [-1, 1]) {
    const bar = new THREE.Mesh(topBotGeo, frameMat);
    bar.position.set(0, sy * (height * 0.5), 0.012);
    win.add(bar);
  }
  for (const sx of [-1, 1]) {
    const bar = new THREE.Mesh(leftRightGeo, frameMat);
    bar.position.set(sx * (width * 0.5), 0, 0.012);
    win.add(bar);
  }

  // Carved Chinese 井/田 geometric lattice muntins (inner square + cross + corner frets)
  const mT = 0.014;
  const mD = 0.022;
  const cols = width > 0.62 ? 4 : 3;
  const rows = 3;
  const vGeo = disposables.track(new THREE.BoxGeometry(mT, height - 0.02, mD));
  for (let c = 1; c < cols; c++) {
    const x = -width * 0.5 + (c / cols) * width;
    const vBar = new THREE.Mesh(vGeo, frameMat);
    vBar.position.set(x, 0, 0.014);
    win.add(vBar);
  }
  const hGeo = disposables.track(new THREE.BoxGeometry(width - 0.02, mT, mD));
  for (let r = 1; r < rows; r++) {
    const y = -height * 0.5 + (r / rows) * height;
    const hBar = new THREE.Mesh(hGeo, frameMat);
    hBar.position.set(0, y, 0.014);
    win.add(hBar);
  }

  // Subtle snow-frosted wooden sill beneath window
  const sill = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(width + 0.08, 0.036, 0.075)),
    frameMat,
  );
  sill.position.set(0, -height * 0.5 - 0.02, 0.024);
  sill.castShadow = true;
  win.add(sill);

  return win;
}

/**
 * Cozy Snowy Jiangnan Winter Riverside Angler's Cottage (江畔雪屋):
 * Dark fieldstone plinth, weathered cedar plank walls & corner posts, swept overhanging dark clay-tile (黛瓦)
 * gable roof blanketed in thick sculpted snow with 24 hanging crystal icicles, warm glowing Chinese lattice
 * windows (花格木窗), weathered double timber door + wooden stoop + glowing eave lantern, rustic stone chimney
 * for curling woodsmoke, neatly stacked split firewood under the side eave, chopping block & forged steel hatchet!
 */
export function buildRiversideSnowCottage(
  materials: {
    timberMat: THREE.Material;
    darkTrimMat: THREE.Material;
    stoneMat: THREE.Material;
    clayTileMat: THREE.Material;
    windowGlowMat: THREE.Material;
    lanternPaperMat: THREE.Material;
    barkMat: THREE.Material;
    splitWoodMat: THREE.Material;
    ironMat: THREE.Material;
    snowMat: THREE.Material;
    icicleMat: THREE.Material;
  },
  disposables: DisposableBag,
): RiversideCottageParts {
  const group = new THREE.Group();
  const bodyW = 2.08;
  const bodyD = 1.48;
  const plinthH = 0.28;
  const wallH = 1.12;
  const eaveY = plinthH + wallH; // 1.40
  const ridgeY = eaveY + 0.64; // 2.04

  // 1. Dark Fieldstone Foundation Plinth (石基 — extends -0.34 below local y=0 so zero floating on snow slope!)
  const plinth = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(bodyW + 0.14, plinthH + 0.34, bodyD + 0.14)),
    materials.stoneMat,
  );
  plinth.position.set(0, (plinthH - 0.34) * 0.5, 0);
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  group.add(plinth);

  // 2. Weathered Dark Cedar Plank Walls + Gable End Triangles
  const wallBox = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(bodyW, wallH, bodyD)),
    materials.timberMat,
  );
  wallBox.position.set(0, plinthH + wallH * 0.5, 0);
  wallBox.castShadow = true;
  wallBox.receiveShadow = true;
  group.add(wallBox);

  // Left & right gable end triangles closing under the pitched roof
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-bodyD * 0.5, 0);
  gableShape.lineTo(bodyD * 0.5, 0);
  gableShape.lineTo(0, ridgeY - eaveY);
  gableShape.closePath();
  const gableGeo = disposables.track(
    new THREE.ExtrudeGeometry(gableShape, { depth: bodyW - 0.02, bevelEnabled: false }),
  );
  gableGeo.rotateY(Math.PI / 2);
  gableGeo.translate(-(bodyW - 0.02) * 0.5, eaveY - 0.01, 0);
  const gableMesh = new THREE.Mesh(gableGeo, materials.timberMat);
  gableMesh.castShadow = true;
  gableMesh.receiveShadow = true;
  group.add(gableMesh);

  // 6 Structural Corner & Mid-Bay Timber Posts + Horizontal Wall Beams (穿斗木构)
  const postGeo = disposables.track(new THREE.BoxGeometry(0.082, wallH + 0.08, 0.082));
  for (const px of [-bodyW * 0.5, 0.02, bodyW * 0.5]) {
    for (const pz of [-bodyD * 0.5, bodyD * 0.5]) {
      const post = new THREE.Mesh(postGeo, materials.darkTrimMat);
      post.position.set(px, plinthH + wallH * 0.5, pz);
      post.castShadow = true;
      group.add(post);
    }
  }
  const frontBeamGeo = disposables.track(new THREE.BoxGeometry(bodyW + 0.14, 0.072, 0.076));
  for (const pz of [-bodyD * 0.5, bodyD * 0.5]) {
    for (const by of [plinthH + 0.03, eaveY - 0.03]) {
      const beam = new THREE.Mesh(frontBeamGeo, materials.darkTrimMat);
      beam.position.set(0, by, pz);
      beam.castShadow = true;
      group.add(beam);
    }
  }
  const sideBeamGeo = disposables.track(new THREE.BoxGeometry(0.076, 0.072, bodyD + 0.14));
  for (const px of [-bodyW * 0.5, bodyW * 0.5]) {
    const beam = new THREE.Mesh(sideBeamGeo, materials.darkTrimMat);
    beam.position.set(px, eaveY - 0.03, 0);
    beam.castShadow = true;
    group.add(beam);
  }

  // 3. Swept Overhanging Jiangnan Dark Clay-Tile (黛瓦) Gable Roof + Thick Sculpted Snow Cap + Exposed Rafters!
  const roofLen = bodyW + 0.58;
  const slopeRun = bodyD * 0.5 + 0.42; // generous overhanging eaves
  const slopeRise = ridgeY - eaveY + 0.06;

  // Build gently concave swept roof panel along both front (+Z) & back (-Z) slopes!
  const buildSweptRoofSlope = (
    zSign: 1 | -1,
    thickness: number,
    yLift: number,
    mat: THREE.Material,
    snowMode = false,
  ) => {
    const segX = 16;
    const segS = 10;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const spanX = snowMode ? roofLen - 0.04 : roofLen;

    for (let ix = 0; ix <= segX; ix++) {
      const ux = ix / segX;
      const x = (ux - 0.5) * spanX;
      // Subtle traditional Jiangnan upturned gable corner sweep!
      const edgeT = Math.abs(ux * 2 - 1);
      const cornerLift = edgeT * edgeT * edgeT * 0.075;

      for (let is = 0; is <= segS; is++) {
        const s = is / segS; // 0 = ridge, 1 = eave drip edge
        const z = zSign * s * slopeRun;
        // Classic concave Chinese roof curve (举折)
        const curveDip = Math.sin(s * Math.PI) * 0.065;
        const snowPuff = snowMode
          ? Math.sin(ux * Math.PI) ** 0.25 *
            Math.sin(s * Math.PI * 0.92 + 0.08) *
            (0.065 + (fbm2D(x * 2.1 + 1.3, z * 2.1 - 0.7, 3) - 0.5) * 0.035)
          : 0;
        const y = ridgeY + yLift - s * slopeRise - curveDip + cornerLift * s + snowPuff;
        positions.push(x, y + thickness, z);
        uvs.push(ux * 2.4, s * 1.4);
      }
    }

    const stride = segS + 1;
    for (let ix = 0; ix < segX; ix++) {
      for (let is = 0; is < segS; is++) {
        const a = ix * stride + is;
        const b = (ix + 1) * stride + is;
        const c = (ix + 1) * stride + (is + 1);
        const d = ix * stride + (is + 1);
        if (zSign > 0) {
          indices.push(a, d, b, b, d, c);
        } else {
          indices.push(a, b, d, b, c, d);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(disposables.track(g), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };

  // Dark clay tile underside + top slope + sculpted curved powdery snow blanket!
  for (const zSign of [1, -1] as const) {
    // Underside timber roof deck board (visible looking up under eaves!)
    group.add(buildSweptRoofSlope(zSign, 0.0, -0.025, materials.darkTrimMat, false));
    // Ribbed dark Jiangnan clay tiles (黛瓦)
    group.add(buildSweptRoofSlope(zSign, 0.028, 0.0, materials.clayTileMat, false));
    // Thick curved snow blanket draped over the clay tiles (leaving dark clay tile drip rim peeking cleanly!)
    group.add(buildSweptRoofSlope(zSign, 0.062, 0.012, materials.snowMat, true));
  }

  // Exposed wooden rafters peeking cleanly under the front & back overhanging eaves
  const rafterGeo = disposables.track(new THREE.BoxGeometry(0.042, 0.052, slopeRun + 0.08));
  const roofPitch = Math.atan2(slopeRise, slopeRun);
  for (let i = 0; i < 9; i++) {
    const rx = -roofLen * 0.45 + (i / 8) * roofLen * 0.9;
    for (const zSign of [1, -1] as const) {
      const rafter = new THREE.Mesh(rafterGeo, materials.darkTrimMat);
      rafter.position.set(rx, eaveY + slopeRise * 0.44, zSign * slopeRun * 0.5);
      rafter.rotation.x = zSign * roofPitch;
      rafter.castShadow = true;
      group.add(rafter);
    }
  }

  // Clay ridge beam + snow-dusted crest + upturned Jiangnan gable ridge ornaments (正脊翘角)
  const ridgeBeam = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(roofLen + 0.06, 0.1, 0.11)),
    materials.clayTileMat,
  );
  ridgeBeam.position.set(0, ridgeY + 0.045, 0);
  ridgeBeam.castShadow = true;
  group.add(ridgeBeam);

  const ridgeSnow = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.058, 0.068, roofLen - 0.06, 20)),
    materials.snowMat,
  );
  ridgeSnow.rotation.z = Math.PI / 2;
  ridgeSnow.scale.set(0.68, 1.0, 1.05);
  ridgeSnow.position.set(0, ridgeY + 0.108, 0);
  ridgeSnow.castShadow = true;
  group.add(ridgeSnow);

  for (const sx of [-1, 1]) {
    const ornament = new THREE.Mesh(
      disposables.track(new THREE.ConeGeometry(0.055, 0.14, 4)),
      materials.clayTileMat,
    );
    ornament.position.set(sx * (roofLen * 0.5 + 0.01), ridgeY + 0.11, 0);
    ornament.rotation.z = -sx * 0.32;
    group.add(ornament);
  }

  // 18 Delicate, organically clustered slender crystal icicles hanging beneath the cottage overhanging eave!
  const icicleGeo = disposables.track(new THREE.ConeGeometry(0.0068, 1.0, 10));
  icicleGeo.rotateX(Math.PI);
  icicleGeo.translate(0, -0.5, 0);
  const icicleDummy = new THREE.Object3D();
  const icicleMats: THREE.Matrix4[] = [];
  const eaveFracs = [
    0.04, 0.08, 0.11, 0.22, 0.26, 0.38, 0.42, 0.46, 0.56, 0.61, 0.72, 0.75, 0.79, 0.88, 0.92, 0.96,
  ];
  for (const [i, frac] of eaveFracs.entries()) {
    const h1 = hash3(i * 4.3, 1.7, 9.1);
    const h2 = hash3(i * 7.1, 3.9, 5.2);
    const ex = (frac - 0.5) * (roofLen - 0.14) + (h1 - 0.5) * 0.018;
    const edgeT = Math.abs(frac * 2 - 1);
    const cornerLift = edgeT * edgeT * edgeT * 0.075;
    const eaveEdgeY = ridgeY - slopeRise + cornerLift + 0.008;
    const len = 0.048 + h2 * 0.095;
    icicleDummy.position.set(ex, eaveEdgeY, slopeRun - 0.02);
    icicleDummy.rotation.set(0, h1 * Math.PI * 2, 0);
    icicleDummy.scale.set(0.65 + h1 * 0.48, len, 0.65 + h1 * 0.48);
    icicleDummy.updateMatrix();
    icicleMats.push(icicleDummy.matrix.clone());
  }
  const eaveIcicles = new THREE.InstancedMesh(icicleGeo, materials.icicleMat, icicleMats.length);
  for (const [i, m] of icicleMats.entries()) eaveIcicles.setMatrixAt(i, m);
  eaveIcicles.instanceMatrix.needsUpdate = true;
  eaveIcicles.renderOrder = 5;
  group.add(eaveIcicles);

  // 4. Weathered Double-Panel Timber Door + Forged Iron Rings + 2-Step Wooden Porch Stoop!
  const doorX = -0.34;
  const doorW = 0.62;
  const doorH = 0.96;
  const doorFrame = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(doorW + 0.09, doorH + 0.06, 0.06)),
    materials.darkTrimMat,
  );
  doorFrame.position.set(doorX, plinthH + doorH * 0.5, bodyD * 0.5 + 0.015);
  group.add(doorFrame);

  for (const side of [-1, 1]) {
    const leaf = new THREE.Mesh(
      disposables.track(new THREE.BoxGeometry(doorW * 0.48, doorH - 0.02, 0.032)),
      materials.timberMat,
    );
    leaf.position.set(doorX + side * (doorW * 0.245), plinthH + doorH * 0.5, bodyD * 0.5 + 0.03);
    leaf.castShadow = true;
    group.add(leaf);

    // Subtle warm crack-of-light glowing transom pane above door + forged iron pull ring
    const ring = new THREE.Mesh(
      disposables.track(new THREE.TorusGeometry(0.022, 0.005, 6, 12)),
      materials.ironMat,
    );
    ring.position.set(doorX + side * 0.055, plinthH + doorH * 0.46, bodyD * 0.5 + 0.055);
    group.add(ring);
  }
  const transomGlow = new THREE.Mesh(
    disposables.track(new THREE.PlaneGeometry(doorW - 0.08, 0.14)),
    materials.windowGlowMat,
  );
  transomGlow.position.set(doorX, plinthH + doorH - 0.12, bodyD * 0.5 + 0.05);
  group.add(transomGlow);

  // 3-Step Grounded Fieldstone & Cedar Stoop (solid masonry risers buried -0.32 into the snowy slope — zero floating!)
  const stoopSteps = [
    { w: 0.88, d: 0.36, topY: plinthH + 0.01, z: bodyD * 0.5 + 0.2 },
    { w: 0.94, d: 0.3, topY: plinthH - 0.12, z: bodyD * 0.5 + 0.44 },
    { w: 1.0, d: 0.28, topY: plinthH - 0.25, z: bodyD * 0.5 + 0.66 },
  ];
  const stoopBaseY = -0.32;
  for (const s of stoopSteps) {
    const treadH = 0.052;
    const riserTop = s.topY - treadH;
    const riserH = Math.max(0.08, riserTop - stoopBaseY);
    const riser = new THREE.Mesh(
      disposables.track(new THREE.BoxGeometry(s.w - 0.04, riserH, s.d - 0.03)),
      materials.stoneMat,
    );
    riser.position.set(doorX, stoopBaseY + riserH * 0.5, s.z - 0.015);
    riser.castShadow = true;
    riser.receiveShadow = true;

    const tread = new THREE.Mesh(
      disposables.track(new THREE.BoxGeometry(s.w, treadH, s.d + 0.025)),
      materials.timberMat,
    );
    tread.position.set(doorX, s.topY - treadH * 0.5, s.z);
    tread.castShadow = true;
    tread.receiveShadow = true;

    group.add(riser, tread);
  }

  // 5. Warm Glowing Chinese Lattice Windows (花格木窗) on BOTH Front (+Z) & Right (+X) Walls!
  const frontWin = buildChineseLatticeWindow(
    0.66,
    0.56,
    materials.darkTrimMat,
    materials.windowGlowMat,
    disposables,
  );
  frontWin.position.set(0.52, plinthH + 0.62, bodyD * 0.5 + 0.01);
  group.add(frontWin);

  const rightWin = buildChineseLatticeWindow(
    0.72,
    0.54,
    materials.darkTrimMat,
    materials.windowGlowMat,
    disposables,
  );
  rightWin.position.set(bodyW * 0.5 + 0.01, plinthH + 0.62, 0.04);
  rightWin.rotation.y = Math.PI / 2;
  group.add(rightWin);

  // 6. Tiny Hanging Glowing Red-Amber Doorway Eave Lantern + Warm Porch & Window PointLights!
  const eaveLanternPivot = new THREE.Group();
  eaveLanternPivot.position.set(doorX + 0.42, eaveY - 0.06, bodyD * 0.5 + 0.28);
  group.add(eaveLanternPivot);

  const eCord = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.004, 0.004, 0.12, 6)),
    materials.ironMat,
  );
  eCord.position.y = -0.06;
  const eCap = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.055, 0.072, 0.024, 6)),
    materials.darkTrimMat,
  );
  eCap.position.y = -0.125;
  const eCore = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.058, 0.054, 0.145, 6)),
    materials.lanternPaperMat,
  );
  eCore.position.y = -0.205;
  const eBot = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.064, 0.048, 0.022, 6)),
    materials.darkTrimMat,
  );
  eBot.position.y = -0.285;
  eaveLanternPivot.add(eCord, eCap, eCore, eBot);

  const porchLight = new THREE.PointLight('#ff9a38', 3.4, 5.2, 1.8);
  porchLight.position.set(doorX + 0.38, plinthH + 0.78, bodyD * 0.5 + 0.52);
  group.add(porchLight);

  const windowLight = new THREE.PointLight('#ff9e3c', 2.4, 4.4, 1.9);
  windowLight.position.set(bodyW * 0.5 + 0.42, plinthH + 0.64, 0.08);
  group.add(windowLight);

  // 7. Rustic Fieldstone / Brick Chimney rising cleanly through the left-rear roof slope!
  const chimX = -0.66;
  const chimZ = -0.28;
  const chimney = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(0.32, 0.88, 0.32)),
    materials.stoneMat,
  );
  chimney.position.set(chimX, ridgeY - 0.06, chimZ);
  chimney.castShadow = true;
  chimney.receiveShadow = true;
  group.add(chimney);

  const chimneyRim = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(0.38, 0.075, 0.38)),
    materials.stoneMat,
  );
  chimneyRim.position.set(chimX, ridgeY + 0.38, chimZ);
  chimneyRim.castShadow = true;
  group.add(chimneyRim);

  const chimneyFlue = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(0.22, 0.03, 0.22)),
    materials.darkTrimMat,
  );
  chimneyFlue.position.set(chimX, ridgeY + 0.415, chimZ);
  group.add(chimneyFlue);
  const chimneyTopLocal = new THREE.Vector3(chimX, ridgeY + 0.46, chimZ);

  // 8. Neatly Stacked Split Firewood tucked under the cottage's right-front eave + Chopping Stump & Hatchet!
  const logGeo = disposables.track(new THREE.CylinderGeometry(0.052, 0.056, 0.46, 18));
  logGeo.rotateZ(Math.PI / 2);
  const logMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  for (let row = 0; row < 3; row++) {
    const cols = 5 - (row % 2);
    for (let col = 0; col < cols; col++) {
      const h1 = hash3(row * 7, col * 11, 2.3);
      const lx = bodyW * 0.5 + 0.22 + (h1 - 0.5) * 0.04;
      const ly = 0.08 + row * 0.095;
      const lz = -0.42 + (col + (row % 2) * 0.45) * 0.145 + (h1 - 0.5) * 0.02;
      dummy.position.set(lx, ly, lz);
      dummy.rotation.set(h1 * Math.PI * 2, (h1 - 0.5) * 0.07, (h1 - 0.5) * 0.05);
      dummy.scale.set(0.92 + h1 * 0.16, 0.85 + h1 * 0.22, 0.85 + h1 * 0.22);
      dummy.updateMatrix();
      logMatrices.push(dummy.matrix.clone());
    }
  }
  const logsInst = new THREE.InstancedMesh(logGeo, materials.splitWoodMat, logMatrices.length);
  for (const [i, m] of logMatrices.entries()) logsInst.setMatrixAt(i, m);
  logsInst.instanceMatrix.needsUpdate = true;
  logsInst.castShadow = true;
  logsInst.receiveShadow = true;
  group.add(logsInst);

  // Grounded stone skirt under the side firewood stack so logs never hover on the slope
  const woodBase = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(0.54, 0.3, 0.88)),
    materials.stoneMat,
  );
  woodBase.position.set(bodyW * 0.5 + 0.22, -0.1, -0.05);
  woodBase.castShadow = true;
  woodBase.receiveShadow = true;
  group.add(woodBase);

  // Chopping block & forged steel hatchet right beside the front-right cottage corner (rooted -0.26 into slope!)
  const stumpX = bodyW * 0.5 + 0.36;
  const stumpZ = bodyD * 0.5 + 0.12;
  const stump = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.15, 0.19, 0.58, 28)),
    materials.barkMat,
  );
  stump.position.set(stumpX, 0.03, stumpZ);
  stump.castShadow = true;
  stump.receiveShadow = true;
  group.add(stump);

  const stumpTop = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.145, 0.145, 0.014, 28)),
    materials.splitWoodMat,
  );
  stumpTop.position.set(stumpX, 0.32, stumpZ);
  group.add(stumpTop);

  const axeGroup = new THREE.Group();
  axeGroup.position.set(stumpX - 0.02, 0.35, stumpZ);
  axeGroup.rotation.set(0.15, 0.45, -0.5);
  const axeHead = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(0.135, 0.08, 0.024)),
    materials.ironMat,
  );
  const axeHandle = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.014, 0.017, 0.42, 8)),
    materials.splitWoodMat,
  );
  axeHandle.position.set(-0.02, 0.18, 0);
  axeHead.castShadow = true;
  axeHandle.castShadow = true;
  axeGroup.add(axeHead, axeHandle);
  group.add(axeGroup);

  return {
    group,
    chimneyTopLocal,
    porchLight,
    windowLight,
    eaveLanternPivot,
  };
}

/**
 * Weathered Ferry Signpost + Leaning Wooden Snow Shovel & Segmented Bamboo Punt Pole
 * (Direct homage to the roadside sign & leaning shovel in media_1796444902320_1d7f37f1.jpg!)
 */
export function buildFerrySignpostAndTools(
  materials: {
    timberMat: THREE.Material;
    signFaceMat: THREE.Material;
    ironMat: THREE.Material;
    bambooMat: THREE.Material;
    snowMat: THREE.Material;
  },
  disposables: DisposableBag,
): THREE.Group {
  const group = new THREE.Group();

  // Main weathered cedar signpost
  const post = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.044, 0.052, 1.48, 20)),
    materials.timberMat,
  );
  post.position.y = 0.72;
  post.castShadow = true;
  post.receiveShadow = true;
  group.add(post);

  // Carved horizontal wooden ferry signboard with painted Kanji calligraphy (`寒江渡`) on front & back faces!
  const board = new THREE.Mesh(disposables.track(new THREE.BoxGeometry(0.86, 0.34, 0.042)), [
    materials.timberMat,
    materials.timberMat,
    materials.timberMat,
    materials.timberMat,
    materials.signFaceMat,
    materials.signFaceMat,
  ]);
  board.position.set(0, 1.24, 0.03);
  board.castShadow = true;
  board.receiveShadow = true;
  group.add(board);

  // Subtle carved wooden top/bottom trim battens & forged iron mounting bolts
  const trimGeo = disposables.track(new THREE.BoxGeometry(0.9, 0.032, 0.058));
  for (const ty of [1.07, 1.41]) {
    const trim = new THREE.Mesh(trimGeo, materials.timberMat);
    trim.position.set(0, ty, 0.03);
    group.add(trim);
  }
  const boltGeo = disposables.track(new THREE.CylinderGeometry(0.01, 0.01, 0.06, 10));
  boltGeo.rotateX(Math.PI / 2);
  for (const by of [1.14, 1.34]) {
    const bolt = new THREE.Mesh(boltGeo, materials.ironMat);
    bolt.position.set(0, by, 0.03);
    group.add(bolt);
  }

  // Sculpted organic rounded snow drift pillow atop signboard (zero harsh rectangular box!)
  const boardSnowGeo = disposables.track(new THREE.SphereGeometry(1, 24, 14));
  const bsPos = boardSnowGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < bsPos.count; i++) {
    const ux = bsPos.getX(i);
    const uy = bsPos.getY(i);
    const uz = bsPos.getZ(i);
    const wave = Math.sin(ux * 3.8 + 0.4) * 0.008;
    bsPos.setXYZ(i, ux * 0.47, (uy > 0 ? uy ** 0.72 * 0.052 : uy * 0.018) + wave, uz * 0.058);
  }
  boardSnowGeo.computeVertexNormals();
  const boardSnow = new THREE.Mesh(boardSnowGeo, materials.snowMat);
  boardSnow.position.set(0, 1.435, 0.03);
  boardSnow.castShadow = true;
  group.add(boardSnow);

  // Leaning wooden snow shovel resting naturally against the signpost!
  const shovelGroup = new THREE.Group();
  shovelGroup.position.set(-0.24, 0.0, 0.2);
  shovelGroup.rotation.set(-0.26, 0.32, -0.14);
  const shovelShaft = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.015, 0.017, 1.08, 16)),
    materials.timberMat,
  );
  shovelShaft.position.y = 0.64;
  const shovelHandle = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.014, 0.014, 0.13, 16)),
    materials.timberMat,
  );
  shovelHandle.rotation.z = Math.PI / 2;
  shovelHandle.position.y = 1.18;
  const shovelCollar = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.02, 0.022, 0.07, 14)),
    materials.ironMat,
  );
  shovelCollar.position.y = 0.28;
  const shovelBlade = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(0.24, 0.28, 0.018)),
    materials.ironMat,
  );
  shovelBlade.position.set(0, 0.14, 0.01);
  shovelShaft.castShadow = true;
  shovelBlade.castShadow = true;
  shovelGroup.add(shovelShaft, shovelHandle, shovelCollar, shovelBlade);
  group.add(shovelGroup);

  // Long segmented bamboo punt pole (竹篙) leaning cleanly OUTSIDE the right edge of the signboard (ZERO clipping!)
  const poleGroup = new THREE.Group();
  poleGroup.position.set(0.56, 1.04, 0.14);
  poleGroup.rotation.set(-0.14, -0.08, 0.11);
  const pole = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.015, 0.02, 2.18, 16)),
    materials.bambooMat,
  );
  pole.castShadow = true;
  poleGroup.add(pole);
  const poleNodeGeo = disposables.track(new THREE.TorusGeometry(0.02, 0.0032, 8, 18));
  poleNodeGeo.rotateX(Math.PI / 2);
  for (let ni = -3; ni <= 3; ni++) {
    const nr = new THREE.Mesh(poleNodeGeo, materials.bambooMat);
    nr.position.y = ni * 0.3;
    nr.scale.setScalar(1.0 - (ni + 3) * 0.035);
    poleGroup.add(nr);
  }
  group.add(poleGroup);

  return group;
}

/**
 * Iron-hooped wooden water/bait bucket + wooden supply crate + woven bamboo fish creel
 */
export function buildDocksideProps(
  materials: {
    timberMat: THREE.Material;
    ironMat: THREE.Material;
    bambooMat: THREE.Material;
    snowMat: THREE.Material;
  },
  disposables: DisposableBag,
): THREE.Group {
  const group = new THREE.Group();

  // Iron-hooped wooden bait bucket (木桶)
  const bucket = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.135, 0.105, 0.26, 28)),
    materials.timberMat,
  );
  bucket.position.set(0, 0.13, 0);
  bucket.castShadow = true;
  bucket.receiveShadow = true;
  group.add(bucket);

  for (const [ry, rr] of [
    [0.06, 0.114],
    [0.2, 0.13],
  ] as const) {
    const hoop = new THREE.Mesh(
      disposables.track(new THREE.TorusGeometry(rr, 0.006, 12, 32)),
      materials.ironMat,
    );
    hoop.rotation.x = Math.PI / 2;
    hoop.position.y = ry;
    group.add(hoop);
  }
  const bail = new THREE.Mesh(
    disposables.track(new THREE.TorusGeometry(0.13, 0.005, 10, 28, Math.PI)),
    materials.ironMat,
  );
  bail.position.y = 0.25;
  bail.rotation.x = 0.4;
  group.add(bail);

  // Slatted wooden fishing crate beside bucket
  const crate = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(0.36, 0.24, 0.26)),
    materials.timberMat,
  );
  crate.position.set(-0.34, 0.12, -0.08);
  crate.rotation.y = 0.28;
  crate.castShadow = true;
  crate.receiveShadow = true;
  group.add(crate);

  // Soft pillowy snow drift cushion resting on crate lid (zero flat box!)
  const crateSnow = new THREE.Mesh(
    disposables.track(new THREE.SphereGeometry(0.18, 22, 14)),
    materials.snowMat,
  );
  crateSnow.scale.set(1.02, 0.19, 0.74);
  crateSnow.position.set(-0.34, 0.244, -0.08);
  crateSnow.rotation.y = 0.28;
  group.add(crateSnow);

  // Woven bamboo fish creel (鱼篓) resting next to crate
  const creelProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.075, 0.0),
    new THREE.Vector2(0.125, 0.08),
    new THREE.Vector2(0.112, 0.165),
    new THREE.Vector2(0.058, 0.225),
    new THREE.Vector2(0.078, 0.258),
  ];
  const creel = new THREE.Mesh(
    disposables.track(new THREE.LatheGeometry(creelProfile, 32)),
    materials.bambooMat,
  );
  creel.position.set(0.24, 0.0, -0.14);
  creel.rotation.z = -0.1;
  creel.castShadow = true;
  creel.receiveShadow = true;
  group.add(creel);

  return group;
}

/**
 * Slender accent winter bamboo stalks + delicate drooping lance-shaped leaves
 */
export function buildAccentBambooCluster(
  specs: {
    pos: [number, number, number];
    height: number;
    radius: number;
    leanX: number;
    leanZ: number;
    seed: number;
  }[],
  culmMat: THREE.Material,
  nodeMat: THREE.Material,
  leafMat: THREE.Material,
  disposables: DisposableBag,
): THREE.Group {
  const group = new THREE.Group();
  const nodeRingGeo = disposables.track(new THREE.TorusGeometry(1, 0.16, 10, 20));

  // Drooping 7-leaf lanceolate spray
  const lPos: number[] = [];
  const lNorm: number[] = [];
  const lUv: number[] = [];
  const lIdx: number[] = [];
  const leaves = [
    { yaw: -0.45, droop: 0.72, len: 0.22, w: 0.016, yOff: 0.01 },
    { yaw: -0.18, droop: 0.62, len: 0.26, w: 0.017, yOff: 0.025 },
    { yaw: 0.05, droop: 0.56, len: 0.28, w: 0.018, yOff: 0.032 },
    { yaw: 0.28, droop: 0.66, len: 0.25, w: 0.017, yOff: 0.02 },
    { yaw: 0.52, droop: 0.78, len: 0.21, w: 0.015, yOff: 0.005 },
    { yaw: -0.25, droop: 0.88, len: 0.2, w: 0.015, yOff: -0.01 },
    { yaw: 0.2, droop: 0.9, len: 0.19, w: 0.014, yOff: -0.012 },
  ];
  for (const lf of leaves) {
    const c = Math.cos(lf.yaw);
    const s = Math.sin(lf.yaw);
    const base = lPos.length / 3;
    const m1 = lf.len * 0.35;
    const m2 = lf.len * 0.7;
    lPos.push(
      0,
      lf.yOff,
      0,
      c * m1 - s * lf.w,
      lf.yOff - lf.droop * m1 * 0.55,
      s * m1 + c * lf.w,
      c * m1 + s * lf.w,
      lf.yOff - lf.droop * m1 * 0.55,
      s * m1 - c * lf.w,
      c * m2 - s * lf.w * 0.55,
      lf.yOff - lf.droop * m2 * 1.05,
      s * m2 + c * lf.w * 0.55,
      c * m2 + s * lf.w * 0.55,
      lf.yOff - lf.droop * m2 * 1.05,
      s * m2 - c * lf.w * 0.55,
      c * lf.len,
      lf.yOff - lf.droop * lf.len * 1.38,
      s * lf.len,
    );
    for (let k = 0; k < 6; k++) lNorm.push(c * 0.25, 0.94, s * 0.25);
    lUv.push(0.5, 0, 0, 0.35, 1, 0.35, 0, 0.7, 1, 0.7, 0.5, 1);
    lIdx.push(
      base,
      base + 1,
      base + 2,
      base + 1,
      base + 3,
      base + 2,
      base + 2,
      base + 3,
      base + 4,
      base + 3,
      base + 5,
      base + 4,
    );
  }
  const leafGeo = disposables.track(new THREE.BufferGeometry());
  leafGeo.setAttribute('position', new THREE.Float32BufferAttribute(lPos, 3));
  leafGeo.setAttribute('normal', new THREE.Float32BufferAttribute(lNorm, 3));
  leafGeo.setAttribute('uv', new THREE.Float32BufferAttribute(lUv, 2));
  leafGeo.setIndex(lIdx);

  const nodeMatrices: THREE.Matrix4[] = [];
  const leafMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  const upVec = new THREE.Vector3(0, 0, 1);

  for (const [cIdx, sp] of specs.entries()) {
    const [ox, oy, oz] = sp.pos;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      pts.push(new THREE.Vector3(ox + sp.leanX * t * t, oy + sp.height * t, oz + sp.leanZ * t * t));
    }
    const culm = new THREE.Mesh(
      disposables.track(
        createTaperedBranchGeometry(pts, sp.radius, sp.radius * 0.42, 24, 14, 0.015),
      ),
      culmMat,
    );
    culm.castShadow = true;
    group.add(culm);

    const curve = new THREE.CatmullRomCurve3(pts);
    const joints = Math.max(5, Math.round(sp.height * 2.5));
    for (let j = 1; j < joints; j++) {
      const frac = j / joints;
      const pt = curve.getPointAt(frac);
      const tan = curve.getTangentAt(frac);
      const rAt = sp.radius * (1 - frac * 0.55);
      dummy.position.copy(pt);
      dummy.quaternion.setFromUnitVectors(upVec, tan);
      dummy.scale.setScalar(rAt * 1.08);
      dummy.updateMatrix();
      nodeMatrices.push(dummy.matrix.clone());

      if (frac > 0.44) {
        for (let k = 0; k < 2; k++) {
          const h1 = hash3(sp.seed + cIdx * 11, j * 17, k * 23);
          const h2 = hash3(sp.seed + cIdx * 19, j * 29, k * 31);
          const yaw = h1 * Math.PI * 2;
          dummy.position.set(pt.x + Math.cos(yaw) * 0.07, pt.y + 0.02, pt.z + Math.sin(yaw) * 0.07);
          dummy.rotation.set((h2 - 0.5) * 0.25, yaw, (h1 - 0.5) * 0.25);
          dummy.scale.setScalar(0.75 + h2 * 0.5);
          dummy.updateMatrix();
          leafMatrices.push(dummy.matrix.clone());
        }
      }
    }
  }

  const nodesInst = new THREE.InstancedMesh(nodeRingGeo, nodeMat, nodeMatrices.length);
  for (const [i, m] of nodeMatrices.entries()) nodesInst.setMatrixAt(i, m);
  nodesInst.instanceMatrix.needsUpdate = true;
  group.add(nodesInst);

  const leavesInst = new THREE.InstancedMesh(leafGeo, leafMat, leafMatrices.length);
  for (const [i, m] of leafMatrices.entries()) leavesInst.setMatrixAt(i, m);
  leavesInst.instanceMatrix.needsUpdate = true;
  leavesInst.castShadow = true;
  group.add(leavesInst);

  return group;
}

/**
 * Dry shoreline winter sedge grass tufts (muted olive-ochre arching blades — zero cones!)
 */
export function buildShorelineSedgeTufts(
  clusters: { pos: [number, number, number]; count: number; scale: number; seed: number }[],
  bladeMat: THREE.Material,
  disposables: DisposableBag,
): THREE.Group {
  const group = new THREE.Group();
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const blades = [
    { yaw: 0.0, arch: 0.2, height: 0.58, width: 0.012 },
    { yaw: 1.05, arch: 0.26, height: 0.48, width: 0.011 },
    { yaw: 2.1, arch: 0.16, height: 0.64, width: 0.013 },
    { yaw: 3.18, arch: 0.24, height: 0.44, width: 0.011 },
    { yaw: 4.25, arch: 0.22, height: 0.54, width: 0.012 },
    { yaw: 5.32, arch: 0.28, height: 0.4, width: 0.01 },
  ];
  const segs = 4;
  for (const b of blades) {
    const cosY = Math.cos(b.yaw);
    const sinY = Math.sin(b.yaw);
    const sideX = -sinY;
    const sideZ = cosY;
    const base = positions.length / 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const rOut = t * t * b.arch;
      const y = b.height * (t - 0.16 * t * t * t);
      const w = b.width * (1 - t * 0.92);
      const cx = cosY * rOut;
      const cz = sinY * rOut;
      positions.push(cx + sideX * w, y, cz + sideZ * w, cx - sideX * w, y, cz - sideZ * w);
      normals.push(cosY * 0.3, 0.9, sinY * 0.3, cosY * 0.3, 0.9, sinY * 0.3);
      uvs.push(0, t, 1, t);
    }
    for (let s = 0; s < segs; s++) {
      const a = base + s * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const tuftGeo = disposables.track(new THREE.BufferGeometry());
  tuftGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  tuftGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  tuftGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  tuftGeo.setIndex(indices);

  const matrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  for (const [cIdx, cl] of clusters.entries()) {
    for (let i = 0; i < cl.count; i++) {
      const h1 = hash3(cl.seed + cIdx * 7, i * 13, 1.3);
      const h2 = hash3(cl.seed + cIdx * 11, i * 19, 5.7);
      const h3 = hash3(cl.seed + cIdx * 17, i * 29, 9.1);
      const r = Math.sqrt(h1) * 0.38 * cl.scale;
      const theta = h2 * Math.PI * 2;
      dummy.position.set(
        cl.pos[0] + Math.cos(theta) * r,
        cl.pos[1],
        cl.pos[2] + Math.sin(theta) * r,
      );
      dummy.rotation.set((h3 - 0.5) * 0.15, theta + h1 * 3.14, (h2 - 0.5) * 0.15);
      const sc = cl.scale * (0.65 + h3 * 0.55);
      dummy.scale.set(sc, sc * (0.8 + h1 * 0.38), sc);
      dummy.updateMatrix();
      matrices.push(dummy.matrix.clone());
    }
  }
  const inst = new THREE.InstancedMesh(tuftGeo, bladeMat, matrices.length);
  for (const [i, m] of matrices.entries()) inst.setMatrixAt(i, m);
  inst.instanceMatrix.needsUpdate = true;
  inst.castShadow = true;
  group.add(inst);
  return group;
}

/**
 * True Clinker / Lapstrake Planked Jiangnan Fishing Skiff Hull (乌篷船)
 * Features authentic stepped overlapping horizontal plank strakes along the outer hull!
 */
function buildClinkerSkiffHullGeometry(): THREE.BufferGeometry {
  const lengthSegs = 52;
  const widthSegs = 28;
  const hullLen = 2.74;
  const maxHalfBeam = 0.47;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let ix = 0; ix <= lengthSegs; ix++) {
    const u = ix / lengthSegs;
    const t = u * 2 - 1;
    const x = t * (hullLen * 0.5);
    const beamFactor = Math.max(0.22, Math.sin(u * Math.PI) ** 0.54);
    const halfBeam = maxHalfBeam * beamFactor;

    const sheerLift = 0.19 * t * t + (t > 0 ? 0.11 * t * t * t : 0.055 * t * t);
    const keelLift = 0.16 * t * t;

    for (let iz = 0; iz <= widthSegs; iz++) {
      const v = iz / widthSegs;
      const s = v * 2 - 1;
      const absS = Math.abs(s);

      // Clinker lapstrake step ridges along topsides (absS > 0.38)
      const strakePhase = ((absS - 0.38) / 0.62) * 4.0;
      const strakeStep = absS > 0.38 ? (strakePhase - Math.floor(strakePhase)) * 0.018 : 0;

      const flare = absS < 0.38 ? absS * 0.72 : 0.2736 + (absS - 0.38) * 1.17;
      const z = Math.sign(s) * (flare * halfBeam + strakeStep);

      const sideY = absS < 0.38 ? 0 : ((absS - 0.38) / 0.62) ** 1.24 * 0.305;
      const y = -0.075 + keelLift * (1 - absS * 0.3) + sideY + sheerLift * (0.36 + 0.64 * absS);

      positions.push(x, y, z);
      uvs.push(u * 2.2, v);
    }
  }

  const stride = widthSegs + 1;
  for (let ix = 0; ix < lengthSegs; ix++) {
    for (let iz = 0; iz < widthSegs; iz++) {
      const a = ix * stride + iz;
      const b = (ix + 1) * stride + iz;
      const c = (ix + 1) * stride + (iz + 1);
      const d = ix * stride + (iz + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Arched matte soot-cured woven bamboo canopy (乌篷)
 */
function buildDetailedAwningGeometry(): THREE.BufferGeometry {
  const lenSegs = 26;
  const archSegs = 34;
  const awningLen = 0.98;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let ix = 0; ix <= lenSegs; ix++) {
    const u = ix / lenSegs;
    const x = -0.51 + u * awningLen;
    const crownSwell = Math.sin(u * Math.PI) * 0.018;
    for (let ia = 0; ia <= archSegs; ia++) {
      const v = ia / archSegs;
      const angle = (v - 0.5) * Math.PI * 1.07;
      const z = Math.sin(angle) * 0.43;
      const y = 0.225 + Math.cos(angle) * (0.46 + crownSwell);
      positions.push(x, y, z);
      uvs.push(u * 1.8, v * 2.0);
    }
  }

  const stride = archSegs + 1;
  for (let ix = 0; ix < lenSegs; ix++) {
    for (let ia = 0; ia < archSegs; ia++) {
      const a = ix * stride + ia;
      const b = (ix + 1) * stride + ia;
      const c = (ix + 1) * stride + (ia + 1);
      const d = ix * stride + (ia + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

export interface HeroBoatParts {
  boatGroup: THREE.Group;
  lanternPivot: THREE.Group;
  lanternCoreMesh: THREE.Mesh;
  lanternLight: THREE.PointLight;
  brazierEmberMesh: THREE.Mesh;
  brazierLight: THREE.PointLight;
  steamOriginLocal: THREE.Vector3;
  bowRingLocal: THREE.Vector3;
  rodPivot: THREE.Group;
  rodTipInPivot: THREE.Vector3;
  lineMesh: THREE.Mesh;
  bobberMesh: THREE.Mesh;
  baitPivot: THREE.Group;
  pandaHead: THREE.Object3D | null;
  hitProxy: THREE.Mesh;
}

/**
 * Museum-grade Clinker-Planked Cedar Skiff (乌篷船), Rolled Indigo Curtains, Glowing Clay Stove,
 * Celadon Wine Kettle + 2 Cups on Lacquer Tray, Folded Blanket, Forged Iron Lantern Crane,
 * Angler (蓑笠翁), Multi-Node Bamboo Rod, Silk Line & Cork Bobber!
 */
export function buildHeroBoatAndAngler(
  materials: {
    cedarWood: THREE.Material;
    darkTrimWood: THREE.Material;
    forgedIron: THREE.Material;
    antiqueBrass: THREE.Material;
    bambooAwning: THREE.Material;
    indigoCurtain: THREE.Material;
    strawCloak: THREE.Material;
    bambooHat: THREE.Material;
    bambooRod: THREE.Material;
    lanternPaper: THREE.Material;
    ropeHemp: THREE.Material;
    celadonCeramic: THREE.Material;
    lacquerTray: THREE.Material;
    clayBrazier: THREE.Material;
    emberGlow: THREE.Material;
    crimsonSilk: THREE.Material;
    snowPillow?: THREE.Material;
  },
  disposables: DisposableBag,
): HeroBoatParts {
  const boatGroup = new THREE.Group();

  // 1. True Clinker-Planked Cedar Skiff Hull
  const hullMesh = new THREE.Mesh(
    disposables.track(buildClinkerSkiffHullGeometry()),
    materials.cedarWood,
  );
  hullMesh.castShadow = true;
  hullMesh.receiveShadow = true;
  boatGroup.add(hullMesh);

  // Port & Starboard curved gunwale rubbing strakes
  for (const side of [-1, 1]) {
    const gunwalePts: THREE.Vector3[] = [];
    for (let i = 0; i <= 20; i++) {
      const u = i / 20;
      const t = u * 2 - 1;
      const x = t * 1.37;
      const halfBeam = 0.47 * Math.max(0.22, Math.sin(u * Math.PI) ** 0.54);
      const sheer = 0.19 * t * t + (t > 0 ? 0.11 * t * t * t : 0.055 * t * t);
      gunwalePts.push(new THREE.Vector3(x, 0.235 + sheer, side * halfBeam * 1.01));
    }
    const gMesh = new THREE.Mesh(
      disposables.track(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(gunwalePts), 52, 0.024, 14, false),
      ),
      materials.darkTrimWood,
    );
    gMesh.castShadow = true;
    gMesh.receiveShadow = true;
    boatGroup.add(gMesh);
  }

  // 13 Interior Curved Structural Hull Ribs
  for (let r = 0; r < 13; r++) {
    const u = 0.12 + (r / 12) * 0.76;
    const t = u * 2 - 1;
    const x = t * 1.37;
    const halfBeam = 0.44 * Math.max(0.24, Math.sin(u * Math.PI) ** 0.54);
    const keelLift = 0.16 * t * t;
    const sheer = 0.19 * t * t + (t > 0 ? 0.11 * t * t * t : 0.055 * t * t);
    const ribPts = [
      new THREE.Vector3(x, 0.22 + sheer, -halfBeam * 0.94),
      new THREE.Vector3(x, 0.045 + keelLift * 0.8, -halfBeam * 0.46),
      new THREE.Vector3(x, -0.02 + keelLift, 0),
      new THREE.Vector3(x, 0.045 + keelLift * 0.8, halfBeam * 0.46),
      new THREE.Vector3(x, 0.22 + sheer, halfBeam * 0.94),
    ];
    const ribMesh = new THREE.Mesh(
      disposables.track(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ribPts), 24, 0.011, 10, false),
      ),
      materials.darkTrimWood,
    );
    ribMesh.receiveShadow = true;
    boatGroup.add(ribMesh);
  }

  // 9 Slatted Removable Cedar Deck Floorboards
  const slatGeo = disposables.track(new THREE.BoxGeometry(1.66, 0.022, 0.042));
  for (let s = -4; s <= 4; s++) {
    const slat = new THREE.Mesh(slatGeo, materials.cedarWood);
    slat.position.set(0.0, 0.058, s * 0.048);
    slat.receiveShadow = true;
    boatGroup.add(slat);
  }

  // Thwarts, widened bow seat bench + under-bench cedar supports + woven straw cushion (zero floating!), bow deck & mooring ring!
  const sternBenchGeo = disposables.track(new THREE.BoxGeometry(0.21, 0.036, 0.66));
  const sternBench = new THREE.Mesh(sternBenchGeo, materials.cedarWood);
  sternBench.position.set(-0.76, 0.23, 0);
  sternBench.castShadow = true;
  sternBench.receiveShadow = true;

  // Hull-fitted tapered sturdy bow thwart seat bench spanning x ∈ [0.46, 0.88], top at y = 0.233.
  // Tapers cleanly inside the curved clinker hull strakes (halfZ: 0.35 at x=0.46 -> 0.205 at x=0.88)
  // so ZERO wood ever protrudes outside the boat hull while 100% supporting cushion & panda hind paws!
  const bowBenchTopY = 0.233;
  const bowBenchShape = new THREE.Shape();
  bowBenchShape.moveTo(0.46, -0.35);
  bowBenchShape.lineTo(0.88, -0.205);
  bowBenchShape.lineTo(0.88, 0.205);
  bowBenchShape.lineTo(0.46, 0.35);
  bowBenchShape.closePath();
  const bowBenchGeo = disposables.track(
    new THREE.ExtrudeGeometry(bowBenchShape, {
      depth: 0.036,
      bevelEnabled: false,
    }),
  );
  // RotateX(+PI/2) maps local (x, y, z) -> (x, -z, y), so z ∈ [0, 0.036] -> y ∈ [0, -0.036]
  bowBenchGeo.rotateX(Math.PI / 2);
  const bowBench = new THREE.Mesh(bowBenchGeo, materials.cedarWood);
  bowBench.position.set(0, bowBenchTopY, 0);
  bowBench.castShadow = true;
  bowBench.receiveShadow = true;

  const benchSupportGeo = disposables.track(new THREE.BoxGeometry(0.055, 0.148, 0.048));
  for (const sz of [-0.165, 0.165]) {
    const sup = new THREE.Mesh(benchSupportGeo, materials.darkTrimWood);
    sup.position.set(0.64, 0.132, sz);
    sup.castShadow = true;
    sup.receiveShadow = true;
    boatGroup.add(sup);
  }

  // Thick plush round woven straw seat cushion (`蒲团`) solidly resting flush on bowBench (y = 0.233..0.269)
  const cushionGroup = new THREE.Group();
  cushionGroup.position.set(0.63, bowBenchTopY, 0.02);
  const cushionCore = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.155, 0.162, 0.036, 32)),
    materials.bambooHat,
  );
  cushionCore.position.y = 0.018;
  cushionCore.castShadow = true;
  cushionCore.receiveShadow = true;
  cushionGroup.add(cushionCore);
  const cushionEdge = new THREE.Mesh(
    disposables.track(new THREE.TorusGeometry(0.153, 0.018, 12, 32)),
    materials.strawCloak,
  );
  cushionEdge.rotation.x = Math.PI / 2;
  cushionEdge.position.y = 0.018;
  cushionEdge.castShadow = true;
  cushionEdge.receiveShadow = true;
  cushionGroup.add(cushionEdge);
  boatGroup.add(cushionGroup);

  const bowDeck = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(0.38, 0.032, 0.36)),
    materials.cedarWood,
  );
  bowDeck.position.set(1.08, 0.32, 0);
  bowDeck.rotation.z = 0.16;
  bowDeck.receiveShadow = true;

  const transomGeo = disposables.track(new THREE.BoxGeometry(0.045, 0.25, 0.25));
  const bowTransom = new THREE.Mesh(transomGeo, materials.darkTrimWood);
  bowTransom.position.set(1.34, 0.36, 0);
  bowTransom.rotation.z = -0.36;
  const sternTransom = new THREE.Mesh(transomGeo, materials.darkTrimWood);
  sternTransom.position.set(-1.34, 0.3, 0);
  sternTransom.rotation.z = 0.34;

  // Forged iron STERN mooring ring (ties via slack catenary hemp rope to the timber jetty behind the skiff!)
  const bowRingLocal = new THREE.Vector3(-1.36, 0.34, 0.0);
  const bowRing = new THREE.Mesh(
    disposables.track(new THREE.TorusGeometry(0.032, 0.007, 8, 16)),
    materials.forgedIron,
  );
  bowRing.position.copy(bowRingLocal);
  bowRing.rotation.y = Math.PI / 2;
  boatGroup.add(sternBench, bowBench, bowDeck, bowTransom, sternTransom, bowRing);

  // 2. Matte Soot-Cured Woven Bamboo Canopy (乌篷) shifted mid-aft so Angler sits on the OPEN bow facing deep river!
  const awningGroup = new THREE.Group();
  awningGroup.position.set(-0.28, 0, 0);
  boatGroup.add(awningGroup);

  const awningMesh = new THREE.Mesh(
    disposables.track(buildDetailedAwningGeometry()),
    materials.bambooAwning,
  );
  awningMesh.castShadow = true;
  awningMesh.receiveShadow = true;
  awningGroup.add(awningMesh);

  // Soft drifted snow cap resting along the arched crown of the woven bamboo canopy (c5 snow consistency!)
  if (materials.snowPillow) {
    const lenSegs = 16;
    const archSegs = 12;
    const sPos: number[] = [];
    const sUvs: number[] = [];
    const sIdx: number[] = [];
    for (let ix = 0; ix <= lenSegs; ix++) {
      const u = ix / lenSegs;
      const x = -0.46 + u * 0.88;
      const edgeU = Math.sin(u * Math.PI);
      const crown = edgeU * 0.018;
      for (let ia = 0; ia <= archSegs; ia++) {
        const v = ia / archSegs;
        const archFrac = v * 2 - 1; // -1..1 across top crown
        const ang = archFrac * 0.62; // hugs upper ~70° roof arch
        const z = Math.sin(ang) * 0.44;
        const edgeV = Math.cos(archFrac * Math.PI * 0.5);
        const drift =
          (Math.sin(u * 9.5 + archFrac * 3.2) * 0.5 + 0.5) * 0.012 +
          Math.cos(u * 5.2 - 0.8) * 0.008;
        const thick = (0.018 + 0.032 * edgeU * edgeV + drift * edgeU) * Math.max(0.12, edgeV);
        const y = 0.225 + Math.cos(ang) * (0.492 + crown) + thick;
        sPos.push(x, y, z);
        sUvs.push(u, v);
      }
    }
    const stride = archSegs + 1;
    for (let ix = 0; ix < lenSegs; ix++) {
      for (let ia = 0; ia < archSegs; ia++) {
        const a = ix * stride + ia;
        const b = (ix + 1) * stride + ia;
        const c = (ix + 1) * stride + (ia + 1);
        const d = ix * stride + (ia + 1);
        sIdx.push(a, b, d, b, c, d);
      }
    }
    const awningSnowGeo = new THREE.BufferGeometry();
    awningSnowGeo.setAttribute('position', new THREE.Float32BufferAttribute(sPos, 3));
    awningSnowGeo.setAttribute('uv', new THREE.Float32BufferAttribute(sUvs, 2));
    awningSnowGeo.setIndex(sIdx);
    awningSnowGeo.computeVertexNormals();
    const awningSnowMesh = new THREE.Mesh(disposables.track(awningSnowGeo), materials.snowPillow);
    awningSnowMesh.castShadow = true;
    awningSnowMesh.receiveShadow = true;
    awningGroup.add(awningSnowMesh);
  }

  for (const xPos of [-0.5, -0.31, -0.11, 0.09, 0.28, 0.46]) {
    const hoopPts: THREE.Vector3[] = [];
    for (let ia = 0; ia <= 18; ia++) {
      const a = (ia / 18 - 0.5) * Math.PI * 1.07;
      hoopPts.push(new THREE.Vector3(xPos, 0.225 + Math.cos(a) * 0.474, Math.sin(a) * 0.44));
    }
    const hoop = new THREE.Mesh(
      disposables.track(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hoopPts), 36, 0.015, 14, false),
      ),
      materials.darkTrimWood,
    );
    hoop.castShadow = true;
    awningGroup.add(hoop);
  }

  const sideRailGeo = disposables.track(new THREE.CylinderGeometry(0.011, 0.011, 1.0, 14));
  sideRailGeo.rotateZ(Math.PI / 2);
  for (const side of [-1, 1]) {
    for (const [hOff, zOff] of [
      [0.295, 0.43],
      [0.44, 0.402],
    ] as const) {
      const rail = new THREE.Mesh(sideRailGeo, materials.darkTrimWood);
      rail.position.set(-0.02, hOff, side * zOff);
      awningGroup.add(rail);
    }

    // Rolled-up dark indigo canvas side curtain tied neatly with 3 hemp cords along each canopy eave!
    const curtainRoll = new THREE.Mesh(
      disposables.track(new THREE.CylinderGeometry(0.036, 0.038, 0.94, 12)),
      materials.indigoCurtain,
    );
    curtainRoll.rotation.z = Math.PI / 2;
    curtainRoll.position.set(-0.02, 0.255, side * 0.448);
    curtainRoll.castShadow = true;
    awningGroup.add(curtainRoll);

    const tieGeo = disposables.track(new THREE.TorusGeometry(0.04, 0.005, 6, 14));
    tieGeo.rotateY(Math.PI / 2);
    for (const tx of [-0.36, -0.02, 0.32]) {
      const tie = new THREE.Mesh(tieGeo, materials.ropeHemp);
      tie.position.set(tx, 0.255, side * 0.448);
      awningGroup.add(tie);
    }
  }

  // 3. Rich Interior Storytelling Props sheltered under the mid-aft woven canopy (visible from front 3/4!)
  const tray = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(0.32, 0.016, 0.24)),
    materials.lacquerTray,
  );
  tray.position.set(-0.04, 0.078, 0.12);
  tray.rotation.y = -0.18;
  tray.receiveShadow = true;
  boatGroup.add(tray);

  // Glowing Red-Clay Charcoal Stove (红泥小火炉) + Live Embers
  const brazierProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.06, 0.0),
    new THREE.Vector2(0.076, 0.058),
    new THREE.Vector2(0.068, 0.115),
    new THREE.Vector2(0.08, 0.132),
    new THREE.Vector2(0.058, 0.132),
    new THREE.Vector2(0.05, 0.092),
  ];
  const brazier = new THREE.Mesh(
    disposables.track(new THREE.LatheGeometry(brazierProfile, 36)),
    materials.clayBrazier,
  );
  brazier.position.set(-0.28, 0.07, 0.16);
  brazier.castShadow = true;
  brazier.receiveShadow = true;
  boatGroup.add(brazier);

  const brazierEmberMesh = new THREE.Mesh(
    disposables.track(new THREE.SphereGeometry(0.046, 12, 8)),
    materials.emberGlow,
  );
  brazierEmberMesh.scale.set(1, 0.45, 1);
  brazierEmberMesh.position.set(-0.28, 0.174, 0.16);
  boatGroup.add(brazierEmberMesh);

  const brazierLight = new THREE.PointLight('#ff5a1c', 1.45, 0.95, 2.0);
  brazierLight.position.set(-0.28, 0.24, 0.16);
  boatGroup.add(brazierLight);

  // Celadon Glazed Wine Kettle (青瓷温酒壶) warming atop the charcoal stove + 2 tiny porcelain cups on tray!
  const potProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.034, 0.0),
    new THREE.Vector2(0.052, 0.045),
    new THREE.Vector2(0.046, 0.092),
    new THREE.Vector2(0.019, 0.122),
    new THREE.Vector2(0.026, 0.136),
  ];
  const winePot = new THREE.Mesh(
    disposables.track(new THREE.LatheGeometry(potProfile, 32)),
    materials.celadonCeramic,
  );
  winePot.position.set(-0.28, 0.192, 0.16);
  winePot.castShadow = true;
  boatGroup.add(winePot);

  const steamOriginLocal = new THREE.Vector3(-0.28, 0.33, 0.16);

  const cupGeo = disposables.track(new THREE.CylinderGeometry(0.021, 0.013, 0.03, 12));
  const cup1 = new THREE.Mesh(cupGeo, materials.celadonCeramic);
  cup1.position.set(-0.08, 0.1, 0.14);
  const cup2 = new THREE.Mesh(cupGeo, materials.celadonCeramic);
  cup2.position.set(0.03, 0.1, 0.09);
  boatGroup.add(cup1, cup2);

  // Folded Quilted Indigo Winter Blanket resting inside the sheltered canopy
  const blanket = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(0.28, 0.085, 0.2)),
    materials.indigoCurtain,
  );
  blanket.position.set(-0.34, 0.115, -0.18);
  blanket.rotation.y = 0.22;
  blanket.castShadow = true;
  blanket.receiveShadow = true;
  boatGroup.add(blanket);

  // Woven Bamboo Fish Creel (鱼篓) + Coiled Stern Rope + Spare Cedar Sculling Oar (摇橹)
  const creelProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.072, 0.0),
    new THREE.Vector2(0.118, 0.075),
    new THREE.Vector2(0.108, 0.155),
    new THREE.Vector2(0.056, 0.215),
    new THREE.Vector2(0.074, 0.245),
  ];
  const creel = new THREE.Mesh(
    disposables.track(new THREE.LatheGeometry(creelProfile, 34)),
    materials.bambooHat,
  );
  creel.position.set(-1.02, 0.078, 0.12);
  creel.rotation.z = 0.12;
  creel.castShadow = true;
  boatGroup.add(creel);

  for (let c = 0; c < 4; c++) {
    const coilGeo = disposables.track(new THREE.TorusGeometry(0.058 + c * 0.015, 0.0085, 7, 22));
    coilGeo.rotateX(Math.PI / 2);
    const coil = new THREE.Mesh(coilGeo, materials.ropeHemp);
    coil.position.set(-1.02, 0.072 + (c % 2) * 0.006, -0.14);
    boatGroup.add(coil);
  }

  const oarShaft = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.015, 0.018, 1.62, 8)),
    materials.darkTrimWood,
  );
  oarShaft.rotation.z = Math.PI / 2 - 0.05;
  oarShaft.position.set(-0.18, 0.29, -0.44);
  oarShaft.castShadow = true;
  const oarBlade = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(0.44, 0.014, 0.098)),
    materials.cedarWood,
  );
  oarBlade.position.set(-1.02, 0.33, -0.43);
  oarBlade.rotation.set(0.32, 0.05, -0.05);
  boatGroup.add(oarShaft, oarBlade);

  // 4 & 5. Articulated Segmented Bamboo Fishing Rod + Hero-Asset Sculpted Giant Panda (`大熊猫`) wearing `斗笠` & `蓑衣`!
  //        Positioned SOLIDLY atop the widened wooden thwart bench & straw cushion (100% contact, ZERO floating!)
  const rodPts = [
    new THREE.Vector3(0.81, 0.455, 0.03),
    new THREE.Vector3(1.28, 0.94, 0.14),
    new THREE.Vector3(1.82, 1.24, 0.26),
    new THREE.Vector3(2.34, 1.22, 0.38),
    new THREE.Vector3(2.74, 0.98, 0.48),
  ];
  const rodCurve = new THREE.CatmullRomCurve3(rodPts);

  // Anchor rod pivot right at the panda's gripping paws so stowing/casting rotates smoothly through the hands!
  const rodPivotPos = new THREE.Vector3(0.84, 0.485, 0.036);
  const rodPivot = new THREE.Group();
  rodPivot.position.copy(rodPivotPos);
  boatGroup.add(rodPivot);

  const rodPtsInPivot = rodPts.map((p) => p.clone().sub(rodPivotPos));
  const rodTipInPivot = rodPtsInPivot[rodPtsInPivot.length - 1]!.clone();
  const rodMesh = new THREE.Mesh(
    disposables.track(createTaperedBranchGeometry(rodPtsInPivot, 0.015, 0.0042, 32, 8, 0.02)),
    materials.bambooRod,
  );
  rodMesh.castShadow = true;
  rodPivot.add(rodMesh);

  // Seat Giant Panda squarely on top of the straw cushion (`y = 0.264`, pressed 5mm into cushion top `0.269`)
  const pandaOrigin = new THREE.Vector3(0.63, 0.264, 0.02);
  const rodLowerGripLocal = rodCurve.getPointAt(0.014).sub(pandaOrigin);
  const rodUpperGripLocal = rodCurve.getPointAt(0.044).sub(pandaOrigin);
  const pandaAngler = buildGiantPandaAngler(
    {
      strawCloak: materials.strawCloak,
      bambooHat: materials.bambooHat,
      darkTrimWood: materials.darkTrimWood,
      ropeHemp: materials.ropeHemp,
    },
    rodLowerGripLocal,
    rodUpperGripLocal,
    bowBenchTopY - pandaOrigin.y,
    disposables,
  );
  pandaAngler.position.copy(pandaOrigin);
  boatGroup.add(pandaAngler);
  const pandaHead = pandaAngler.getObjectByName('panda-head') ?? null;

  const nodeGeo = disposables.track(new THREE.TorusGeometry(0.012, 0.0032, 6, 12));
  for (const frac of [0.14, 0.28, 0.42, 0.56, 0.7, 0.84]) {
    const pt = rodCurve.getPointAt(frac).sub(rodPivotPos);
    const tangent = rodCurve.getTangentAt(frac);
    const ring = new THREE.Mesh(nodeGeo, materials.darkTrimWood);
    ring.position.copy(pt);
    ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);
    ring.scale.setScalar(1.06 - frac * 0.58);
    rodPivot.add(ring);
  }

  // Dynamic unit-length silk fishing line stretched smoothly every frame from live rod tip to live bobber!
  const lineMesh = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.0022, 0.0022, 1.0, 5)),
    disposables.track(
      new THREE.MeshBasicMaterial({ color: '#dce6f2', transparent: true, opacity: 0.74 }),
    ),
  );
  lineMesh.renderOrder = 5;
  boatGroup.add(lineMesh);

  const bobberMesh = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.015, 0.019, 0.098, 12)),
    disposables.track(
      new THREE.MeshStandardMaterial({
        color: '#e6392c',
        emissive: '#80150c',
        emissiveIntensity: 0.68,
        roughness: 0.24,
      }),
    ),
  );
  bobberMesh.position.set(2.8, 0.015, 0.52);
  boatGroup.add(bobberMesh);

  // Underwater fishing line extending beneath the floating crimson bobber (y = 0 -> -0.15m)
  // ending in a tiny lead split-shot sinker, miniature curved metallic hook, and swaying pale-amber/pink bait pellet (鱼饵)!
  const baitPivot = new THREE.Group();
  baitPivot.position.set(0, -0.045, 0);
  bobberMesh.add(baitPivot);

  const subLineMat = disposables.track(
    new THREE.MeshBasicMaterial({ color: '#cfdbe8', transparent: true, opacity: 0.72 }),
  );
  const subLine = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.0022, 0.0018, 0.13, 5)),
    subLineMat,
  );
  subLine.position.y = -0.065;
  baitPivot.add(subLine);

  // Tiny dark lead split-shot sinker halfway down the underwater leader
  const sinker = new THREE.Mesh(
    disposables.track(new THREE.SphereGeometry(0.0075, 8, 6)),
    materials.forgedIron,
  );
  sinker.position.y = -0.075;
  baitPivot.add(sinker);

  // Miniature curved metallic hook (J-curve) at y = -0.135m
  const hookPts = [
    new THREE.Vector3(0, -0.115, 0),
    new THREE.Vector3(0, -0.145, 0),
    new THREE.Vector3(0.012, -0.155, 0),
    new THREE.Vector3(0.02, -0.138, 0),
  ];
  const hookMesh = new THREE.Mesh(
    disposables.track(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hookPts), 10, 0.0024, 5, false),
    ),
    materials.antiqueBrass,
  );
  baitPivot.add(hookMesh);

  // Natural pale-amber/pink glowing-lit winter bait pellet (鱼饵) gently swaying beneath the surface!
  const baitPellet = new THREE.Mesh(
    disposables.track(new THREE.SphereGeometry(0.016, 10, 8)),
    disposables.track(
      new THREE.MeshStandardMaterial({
        color: '#f2b8a2',
        emissive: '#d87654',
        emissiveIntensity: 0.45,
        roughness: 0.48,
      }),
    ),
  );
  baitPellet.scale.set(1.15, 0.85, 0.9);
  baitPellet.position.set(0.01, -0.148, 0);
  baitPivot.add(baitPellet);

  // 6. Forged Iron Curved Bow Crane mounted on port-bow gunwale (completely clear of the angler's rod & line!)
  const cranePts = [
    new THREE.Vector3(0.96, 0.26, -0.26),
    new THREE.Vector3(1.05, 0.78, -0.32),
    new THREE.Vector3(1.22, 1.08, -0.36),
    new THREE.Vector3(1.38, 1.04, -0.38),
  ];
  const craneMesh = new THREE.Mesh(
    disposables.track(createTaperedBranchGeometry(cranePts, 0.018, 0.011, 20, 8, 0.02)),
    materials.forgedIron,
  );
  craneMesh.castShadow = true;
  boatGroup.add(craneMesh);

  const lanternPivot = new THREE.Group();
  lanternPivot.position.set(1.38, 1.03, -0.38);
  boatGroup.add(lanternPivot);

  const cord = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.004, 0.004, 0.13, 6)),
    materials.forgedIron,
  );
  cord.position.y = -0.065;
  lanternPivot.add(cord);

  const capGeo = disposables.track(new THREE.CylinderGeometry(0.092, 0.125, 0.036, 6));
  const topCap = new THREE.Mesh(capGeo, materials.darkTrimWood);
  topCap.position.y = -0.14;
  const botCap = new THREE.Mesh(capGeo, materials.darkTrimWood);
  botCap.position.y = -0.39;
  botCap.rotation.x = Math.PI;
  const finial = new THREE.Mesh(
    disposables.track(new THREE.SphereGeometry(0.02, 10, 8)),
    materials.antiqueBrass,
  );
  finial.position.y = -0.112;
  const brassCollar = new THREE.Mesh(
    disposables.track(new THREE.TorusGeometry(0.098, 0.006, 6, 12)),
    materials.antiqueBrass,
  );
  brassCollar.rotation.x = Math.PI / 2;
  brassCollar.position.y = -0.156;
  const brassBaseRing = new THREE.Mesh(
    disposables.track(new THREE.TorusGeometry(0.095, 0.006, 6, 12)),
    materials.antiqueBrass,
  );
  brassBaseRing.rotation.x = Math.PI / 2;
  brassBaseRing.position.y = -0.372;
  lanternPivot.add(topCap, botCap, finial, brassCollar, brassBaseRing);

  // 6 carved wooden ribs + ornate brass corner tip caps on hexagonal eaves
  const ribGeo = disposables.track(new THREE.CylinderGeometry(0.006, 0.006, 0.24, 6));
  const cornerBeadGeo = disposables.track(new THREE.SphereGeometry(0.011, 7, 6));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const rib = new THREE.Mesh(ribGeo, materials.darkTrimWood);
    rib.position.set(Math.cos(a) * 0.106, -0.265, Math.sin(a) * 0.106);
    const tipTop = new THREE.Mesh(cornerBeadGeo, materials.antiqueBrass);
    tipTop.position.set(Math.cos(a) * 0.122, -0.154, Math.sin(a) * 0.122);
    const tipBot = new THREE.Mesh(cornerBeadGeo, materials.antiqueBrass);
    tipBot.position.set(Math.cos(a) * 0.12, -0.376, Math.sin(a) * 0.12);
    lanternPivot.add(rib, tipTop, tipBot);
  }

  const lanternCoreMesh = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.098, 0.092, 0.22, 6)),
    materials.lanternPaper,
  );
  lanternCoreMesh.position.y = -0.265;
  lanternPivot.add(lanternCoreMesh);

  // Ornate brass bead + multi-strand crimson silk tassel hanging beneath the hexagonal lantern
  const tasselBead = new THREE.Mesh(
    disposables.track(new THREE.SphereGeometry(0.013, 8, 8)),
    materials.antiqueBrass,
  );
  tasselBead.position.y = -0.415;
  const tasselKnot = new THREE.Mesh(
    disposables.track(new THREE.SphereGeometry(0.012, 8, 8)),
    materials.crimsonSilk,
  );
  tasselKnot.position.y = -0.432;
  const strandGeo = disposables.track(new THREE.CylinderGeometry(0.0032, 0.002, 0.098, 5));
  for (let s = 0; s < 5; s++) {
    const sa = (s / 5) * Math.PI * 2;
    const strand = new THREE.Mesh(strandGeo, materials.crimsonSilk);
    strand.position.set(Math.cos(sa) * 0.007, -0.482, Math.sin(sa) * 0.007);
    strand.rotation.z = Math.cos(sa) * 0.08;
    strand.rotation.x = Math.sin(sa) * 0.08;
    lanternPivot.add(strand);
  }
  lanternPivot.add(tasselBead, tasselKnot);

  const lanternLight = new THREE.PointLight('#ff9c38', 6.4, 8.8, 1.75);
  lanternLight.position.set(0, -0.265, 0);
  lanternPivot.add(lanternLight);

  const hitProxy = new THREE.Mesh(
    disposables.track(new THREE.BoxGeometry(3.1, 1.48, 1.3)),
    disposables.track(new THREE.MeshBasicMaterial({ visible: false })),
  );
  hitProxy.position.set(0.12, 0.58, 0);
  boatGroup.add(hitProxy);

  return {
    boatGroup,
    lanternPivot,
    lanternCoreMesh,
    lanternLight,
    brazierEmberMesh,
    brazierLight,
    steamOriginLocal,
    bowRingLocal,
    rodPivot,
    rodTipInPivot,
    lineMesh,
    bobberMesh,
    baitPivot,
    pandaHead,
    hitProxy,
  };
}

export interface NightHeronRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  neckPivot: THREE.Group;
  legsPivot: THREE.Group;
  leftInnerWing: THREE.Group;
  leftOuterWing: THREE.Group;
  rightInnerWing: THREE.Group;
  rightOuterWing: THREE.Group;
}

/**
 * Builds a cambered tapered airfoil wing segment along +X (mirrorable via scale.x = -1).
 */
function createAirfoilWingGeometry(
  span: number,
  rootChord: number,
  tipChord: number,
  sweepZ: number,
  thickness: number,
  mirrorX = false,
): THREE.BufferGeometry {
  const spanSegs = 18;
  const chordSegs = 12;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const xSign = mirrorX ? -1 : 1;

  for (let is = 0; is <= spanSegs; is++) {
    const u = is / spanSegs; // 0 = root, 1 = tip
    const x = xSign * u * span;
    // Subtle secondary flight-feather trailing scallop along outer wing span
    const scallop = Math.sin(u * Math.PI * 12) * 0.0065 * (0.35 + u * 0.65);
    const chord = rootChord + (tipChord - rootChord) * u ** 0.9;
    const zLead = -u * sweepZ;
    const camber = Math.sin(u * Math.PI * 0.85) * 0.018;

    for (let ic = 0; ic <= chordSegs; ic++) {
      const v = ic / chordSegs; // 0 = leading edge (+Z), 1 = trailing edge (-Z)
      const z = zLead + (0.42 - v) * chord - scallop * v * v;
      const airfoilLift = Math.sin(v * Math.PI) * thickness * (1 - u * 0.48);
      // Subtle covert-feather ridge steps along upper wing surface
      const featherRidge = Math.sin(v * Math.PI * 6) * 0.0018 * (1 - u * 0.35);
      const y = camber + airfoilLift + featherRidge;
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = chordSegs + 1;
  for (let is = 0; is < spanSegs; is++) {
    for (let ic = 0; ic < chordSegs; ic++) {
      const a = is * stride + ic;
      const b = (is + 1) * stride + ic;
      const c = (is + 1) * stride + (ic + 1);
      const d = is * stride + (ic + 1);
      if (mirrorX) {
        indices.push(a, d, b, b, d, c);
      } else {
        indices.push(a, b, d, b, c, d);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Finely sculpted articulated Nocturnal Black-crowned Night Heron (夜鹭, Nycticorax nycticorax).
 * Forward = +Z, Up = +Y. Features pale silver-ivory underbelly & wing coverts, dark midnight-slate
 * crown & dorsal mantle, 2 occipital crown plumes (冠羽), sharp dark bill, articulated S-neck,
 * fold/trail legs, layered tail fan, and 2-segment sweeping wings with 5 fanned primary wingtips!
 */
export function buildNightHeronBird(
  materials: {
    palePlumage: THREE.Material;
    slateMantle: THREE.Material;
    beakDark: THREE.Material;
    legOchre: THREE.Material;
  },
  disposables: DisposableBag,
): NightHeronRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // 1. Streamlined avian torso (Lathe along Y rotated to +Z forward)
  const bodyProfile = [
    new THREE.Vector2(0.004, -0.18),
    new THREE.Vector2(0.032, -0.12),
    new THREE.Vector2(0.064, -0.03),
    new THREE.Vector2(0.072, 0.06),
    new THREE.Vector2(0.056, 0.13),
    new THREE.Vector2(0.024, 0.175),
    new THREE.Vector2(0.004, 0.19),
  ];
  const bodyGeo = disposables.track(new THREE.LatheGeometry(bodyProfile, 32));
  bodyGeo.rotateX(Math.PI / 2);
  const bodyMesh = new THREE.Mesh(bodyGeo, materials.palePlumage);
  bodyMesh.scale.set(0.92, 0.86, 1.0);
  bodyMesh.castShadow = true;
  bodyPivot.add(bodyMesh);

  // Dark midnight-slate dorsal mantle saddle across upper back (signature Night Heron plumage!)
  const mantleGeo = disposables.track(
    new THREE.SphereGeometry(0.068, 24, 18, 0, Math.PI * 2, 0, Math.PI * 0.52),
  );
  const mantle = new THREE.Mesh(mantleGeo, materials.slateMantle);
  mantle.scale.set(0.95, 0.65, 2.15);
  mantle.position.set(0, 0.024, -0.01);
  mantle.castShadow = true;
  bodyPivot.add(mantle);

  // Layered feathered tail fan tapering behind rump
  const tailGeo = disposables.track(createAirfoilWingGeometry(0.14, 0.085, 0.04, 0.0, 0.008));
  tailGeo.rotateY(-Math.PI / 2);
  const tail = new THREE.Mesh(tailGeo, materials.palePlumage);
  tail.position.set(0, 0.005, -0.14);
  tail.rotation.x = 0.06;
  tail.castShadow = true;
  bodyPivot.add(tail);

  // 2. Articulated S-curved Heron Neck, Head, Crown Plumes & Sharp Dark Bill
  const neckPivot = new THREE.Group();
  neckPivot.position.set(0, 0.025, 0.145);
  bodyPivot.add(neckPivot);

  const neckPts = [
    new THREE.Vector3(0, -0.01, -0.02),
    new THREE.Vector3(0, 0.045, 0.035),
    new THREE.Vector3(0, 0.095, 0.015),
    new THREE.Vector3(0, 0.135, 0.055),
  ];
  const neckMesh = new THREE.Mesh(
    disposables.track(createTaperedBranchGeometry(neckPts, 0.034, 0.024, 20, 16, 0.01)),
    materials.palePlumage,
  );
  neckMesh.castShadow = true;
  neckPivot.add(neckMesh);

  const head = new THREE.Mesh(
    disposables.track(new THREE.SphereGeometry(0.032, 24, 18)),
    materials.palePlumage,
  );
  head.scale.set(0.88, 0.9, 1.18);
  head.position.set(0, 0.14, 0.065);
  neckPivot.add(head);

  // Dark midnight-slate crown cap + 2 slender occipital heron plumes (冠羽)
  const crown = new THREE.Mesh(
    disposables.track(new THREE.SphereGeometry(0.033, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.54)),
    materials.slateMantle,
  );
  crown.scale.set(0.9, 0.85, 1.2);
  crown.position.set(0, 0.144, 0.062);
  neckPivot.add(crown);

  const plumeGeo = disposables.track(new THREE.ConeGeometry(0.004, 0.11, 12));
  plumeGeo.rotateX(-Math.PI * 0.62);
  for (const px of [-0.006, 0.006]) {
    const plume = new THREE.Mesh(plumeGeo, materials.palePlumage);
    plume.position.set(px, 0.136, -0.005);
    neckPivot.add(plume);
  }

  // Sharp tapered heron dagger bill + glossy ruby-crimson Night Heron eyes!
  const billGeo = disposables.track(new THREE.ConeGeometry(0.011, 0.115, 16));
  billGeo.rotateX(Math.PI / 2);
  const bill = new THREE.Mesh(billGeo, materials.beakDark);
  bill.position.set(0, 0.136, 0.145);
  bill.rotation.x = 0.05;
  neckPivot.add(bill);

  const eyeRubyMat = disposables.track(
    new THREE.MeshPhysicalMaterial({
      color: '#a81818',
      emissive: '#3a0404',
      emissiveIntensity: 0.4,
      roughness: 0.08,
      clearcoat: 1.0,
    }),
  );
  const heronEyeGeo = disposables.track(new THREE.SphereGeometry(0.0055, 12, 10));
  for (const ex of [-0.024, 0.024]) {
    const eye = new THREE.Mesh(heronEyeGeo, eyeRubyMat);
    eye.position.set(ex, 0.144, 0.088);
    neckPivot.add(eye);
  }

  // 3. Articulated Legs Group with 3-toed splayed heron feet!
  const legsPivot = new THREE.Group();
  legsPivot.position.set(0, -0.042, -0.035);
  bodyPivot.add(legsPivot);

  const legGeo = disposables.track(new THREE.CylinderGeometry(0.0055, 0.0045, 0.19, 12));
  const toeGeo = disposables.track(new THREE.CylinderGeometry(0.0028, 0.0018, 0.055, 10));
  toeGeo.rotateX(Math.PI / 2);
  for (const lx of [-0.024, 0.024]) {
    const leg = new THREE.Mesh(legGeo, materials.legOchre);
    leg.position.set(lx, -0.095, 0);
    legsPivot.add(leg);
    for (const tyaw of [-0.42, 0, 0.42]) {
      const toe = new THREE.Mesh(toeGeo, materials.legOchre);
      toe.position.set(lx + Math.sin(tyaw) * 0.018, -0.19, Math.cos(tyaw) * 0.022);
      toe.rotation.y = tyaw;
      legsPivot.add(toe);
    }
  }

  // 4. 2-Segment Articulated Sweeping Wings (Properly Wound Left & Right Airfoils — ZERO negative-scale flip!)
  const buildWingSide = (sign: 1 | -1) => {
    const mirror = sign < 0;
    const innerWingGeo = disposables.track(
      createAirfoilWingGeometry(0.265, 0.195, 0.165, 0.045, 0.02, mirror),
    );
    const outerWingGeo = disposables.track(
      createAirfoilWingGeometry(0.24, 0.158, 0.052, 0.085, 0.013, mirror),
    );
    const primaryFeatherGeo = disposables.track(
      createAirfoilWingGeometry(0.115, 0.028, 0.007, 0.012, 0.004, mirror),
    );

    const innerPivot = new THREE.Group();
    innerPivot.position.set(sign * 0.052, 0.03, 0.042);

    const innerMesh = new THREE.Mesh(innerWingGeo, materials.palePlumage);
    innerMesh.castShadow = true;
    innerPivot.add(innerMesh);

    const outerPivot = new THREE.Group();
    outerPivot.position.set(sign * 0.258, 0.008, -0.042);
    innerPivot.add(outerPivot);

    const outerMesh = new THREE.Mesh(outerWingGeo, materials.palePlumage);
    outerMesh.castShadow = true;
    outerPivot.add(outerMesh);

    // 5 individually fanned primary wingtip flight feathers
    for (let f = 0; f < 5; f++) {
      const fanFrac = f / 4;
      const feather = new THREE.Mesh(primaryFeatherGeo, materials.slateMantle);
      feather.scale.x = 1.0 - fanFrac * 0.22;
      feather.position.set(sign * (0.21 - fanFrac * 0.03), 0.004, -0.068 - fanFrac * 0.032);
      feather.rotation.y = sign * (-0.18 + fanFrac * 0.56);
      feather.rotation.z = sign * (0.08 - fanFrac * 0.05);
      feather.castShadow = true;
      outerPivot.add(feather);
    }

    bodyPivot.add(innerPivot);
    return { innerPivot, outerPivot };
  };

  const leftSide = buildWingSide(1);
  const rightSide = buildWingSide(-1);

  return {
    root,
    bodyPivot,
    neckPivot,
    legsPivot,
    leftInnerWing: leftSide.innerPivot,
    leftOuterWing: leftSide.outerPivot,
    rightInnerWing: rightSide.innerPivot,
    rightOuterWing: rightSide.outerPivot,
  };
}

export interface RiverFishRig {
  root: THREE.Group;
  midPivot: THREE.Group;
  tailPivot: THREE.Group;
}

/**
 * Articulated Jiangnan Winter River Carp / Koi (寒江游鱼) — Forward = +Z, Up = +Y.
 * 3-segment articulated swimming spine (head/torso -> midPivot -> tailPivot) with sculpted fusiform body,
 * translucent dorsal fin, paired pectoral fins, and deeply forked sweeping caudal tail fin!
 */
export function buildSwimmingRiverFish(
  bodyMat: THREE.Material,
  finMat: THREE.Material,
  disposables: DisposableBag,
): RiverFishRig {
  const root = new THREE.Group();

  // 1. Front fusiform head + torso (from z = +0.13 snout back to z = -0.02)
  const frontProfile = [
    new THREE.Vector2(0.002, 0.13),
    new THREE.Vector2(0.022, 0.1),
    new THREE.Vector2(0.036, 0.055),
    new THREE.Vector2(0.04, 0.015),
    new THREE.Vector2(0.035, -0.02),
  ];
  const frontGeo = disposables.track(new THREE.LatheGeometry(frontProfile, 26));
  frontGeo.rotateX(Math.PI / 2);
  const frontBody = new THREE.Mesh(frontGeo, bodyMat);
  frontBody.scale.set(0.62, 1.02, 1.0);
  root.add(frontBody);

  // Subtle dark glassy eyes on either side of snout
  const eyeMat = disposables.track(
    new THREE.MeshStandardMaterial({ color: '#0d1014', roughness: 0.12, metalness: 0.3 }),
  );
  const eyeGeo = disposables.track(new THREE.SphereGeometry(0.0055, 7, 6));
  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(sx * 0.015, 0.01, 0.092);
    root.add(eye);
  }

  // Paired graceful translucent pectoral fins sweeping backward from torso flanks
  const pecShape = new THREE.Shape();
  pecShape.moveTo(0, 0);
  pecShape.quadraticCurveTo(0.045, -0.01, 0.068, -0.042);
  pecShape.quadraticCurveTo(0.036, -0.056, 0.004, -0.024);
  pecShape.closePath();
  const pecGeo = disposables.track(new THREE.ShapeGeometry(pecShape, 8));
  pecGeo.rotateX(Math.PI / 2);
  for (const sx of [-1, 1]) {
    const pec = new THREE.Mesh(pecGeo, finMat);
    pec.scale.x = sx;
    pec.position.set(sx * 0.018, -0.012, 0.042);
    pec.rotation.z = -sx * 0.24;
    root.add(pec);
  }

  // Curved translucent dorsal fin ridge along upper spine
  const dorsalShape = new THREE.Shape();
  dorsalShape.moveTo(0.045, 0.028);
  dorsalShape.quadraticCurveTo(0.012, 0.072, -0.042, 0.058);
  dorsalShape.lineTo(-0.025, 0.022);
  dorsalShape.closePath();
  const dorsalGeo = disposables.track(new THREE.ShapeGeometry(dorsalShape, 8));
  dorsalGeo.rotateY(Math.PI / 2);
  const dorsal = new THREE.Mesh(dorsalGeo, finMat);
  root.add(dorsal);

  // 2. Articulated Mid-Body Segment (z = -0.015 -> -0.105)
  const midPivot = new THREE.Group();
  midPivot.position.set(0, 0, -0.015);
  root.add(midPivot);

  const midProfile = [
    new THREE.Vector2(0.035, 0.008),
    new THREE.Vector2(0.028, -0.035),
    new THREE.Vector2(0.016, -0.088),
  ];
  const midGeo = disposables.track(new THREE.LatheGeometry(midProfile, 22));
  midGeo.rotateX(Math.PI / 2);
  const midBody = new THREE.Mesh(midGeo, bodyMat);
  midBody.scale.set(0.56, 0.96, 1.0);
  midPivot.add(midBody);

  // 3. Articulated Tail Peduncle + Deeply Forked Sweeping Caudal Tail Fin!
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0, -0.082);
  midPivot.add(tailPivot);

  const peduncleGeo = disposables.track(new THREE.ConeGeometry(0.014, 0.048, 8));
  peduncleGeo.rotateX(-Math.PI / 2);
  const peduncle = new THREE.Mesh(peduncleGeo, bodyMat);
  peduncle.scale.set(0.55, 0.9, 1.0);
  peduncle.position.z = -0.018;
  tailPivot.add(peduncle);

  const caudalShape = new THREE.Shape();
  caudalShape.moveTo(0, 0.009);
  caudalShape.quadraticCurveTo(-0.042, 0.048, -0.092, 0.052);
  caudalShape.quadraticCurveTo(-0.064, 0.014, -0.046, 0);
  caudalShape.quadraticCurveTo(-0.064, -0.014, -0.092, -0.052);
  caudalShape.quadraticCurveTo(-0.042, -0.048, 0, -0.009);
  caudalShape.closePath();
  const caudalGeo = disposables.track(new THREE.ShapeGeometry(caudalShape, 10));
  caudalGeo.rotateY(Math.PI / 2);
  const caudal = new THREE.Mesh(caudalGeo, finMat);
  caudal.position.z = -0.024;
  tailPivot.add(caudal);

  return { root, midPivot, tailPivot };
}
