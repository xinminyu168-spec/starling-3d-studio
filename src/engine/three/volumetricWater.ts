import type { DisposableBag } from '@engine/core/disposable';
import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  mx_fractal_noise_float,
  mx_worley_noise_float,
  mx_worley_noise_vec3,
  normalize,
  normalView,
  normalWorld,
  positionLocal,
  positionView,
  positionWorld,
  pow,
  reflector,
  screenUV,
  sin,
  smoothstep,
  sqrt,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import * as THREE from 'three/webgpu';

export interface UnderwaterCausticsOptions {
  /** Caustic cellular spatial frequency (default `1.65`). */
  scale?: number;
  /** Animation speed multiplier (default `0.55`). */
  speed?: number;
  /** Soft fade-in distance immediately beneath `waterY` in meters (default `0.05`). */
  surfaceFade?: number;
  /** Exponential Beer-Lambert depth attenuation distance in meters (default `3.4`). */
  maxDepth?: number;
  /** Filament ridge sharpness factor controlling Voronoi edge width (default `5.0`). */
  sharpness?: number;
  /** Subtle chromatic R/G/B refractive dispersion offset in meters (default `0.018`). */
  dispersion?: number;
  /** Refracted key light direction for surface-normal caustic projection (default `[-0.36, 0.88, 0.30]`). */
  lightDir?: [number, number, number];
  /** Optional world normal override; defaults to `normalWorld` so vertical cliffs never streak! */
  normalNode?: THREE.Node<'vec3'> | null;
  /** Minimum grazing bounce caustics on vertical faces (default `0.10`, set `1.0` to disable normal masking). */
  verticalFloor?: number;
}

function evalCausticPatternAt(
  pX: THREE.Node<'float'>,
  pZ: THREE.Node<'float'>,
  t: THREE.Node<'float'>,
  scale: number,
  sharpness: number,
): THREE.Node<'float'> {
  // Subtle organic wave-refraction domain warp so Voronoi caustic webs undulate like focused wavelets
  const warpX = sin(pZ.mul(scale * 1.35).add(t.mul(1.05)))
    .mul(0.085)
    .add(cos(pX.mul(scale * 0.92).sub(t.mul(0.82))).mul(0.055));
  const warpZ = cos(pX.mul(scale * 1.28).sub(t.mul(0.98)))
    .mul(0.085)
    .add(sin(pZ.mul(scale * 0.95).add(t.mul(0.88))).mul(0.055));
  const wx = pX.add(warpX);
  const wz = pZ.add(warpZ);

  // Layer A & B: counter-drifting rotated 3D Euclidean Voronoi (F1, F2, F3) networks!
  // True Voronoi edge distance (F2 - F1) produces RAZOR-SHARP bright caustic web filaments
  // framing deep, high-contrast dark emerald cell pockets (Quarry Pool optical fidelity — ZERO blobby clouds!)
  const coordA = vec3(
    wx
      .mul(scale)
      .add(wz.mul(scale * 0.32))
      .add(t.mul(0.24)),
    wz
      .mul(scale)
      .sub(wx.mul(scale * 0.32))
      .sub(t.mul(0.18)),
    t.mul(0.46),
  );
  const coordB = vec3(
    wx
      .mul(scale * 1.58)
      .sub(wz.mul(scale * 0.46))
      .sub(t.mul(0.2)),
    wz
      .mul(scale * 1.58)
      .add(wx.mul(scale * 0.46))
      .add(t.mul(0.24)),
    t.mul(-0.42).add(4.3),
  );

  const fA = mx_worley_noise_vec3(coordA, 0.94, 0);
  const fB = mx_worley_noise_vec3(coordB, 0.94, 0);
  const edgeA = max(fA.y.sub(fA.x), float(0));
  const edgeB = max(fB.y.sub(fB.x), float(0));

  // Razor-crisp optical filament ridges (tight bright core + delicate halo) + blazing web intersections
  const tightK = sharpness * 3.8;
  const softK = sharpness * 1.45;
  const filA = exp(edgeA.mul(-tightK))
    .mul(0.82)
    .add(exp(edgeA.mul(-softK)).mul(0.18));
  const filB = exp(edgeB.mul(-tightK * 1.08))
    .mul(0.72)
    .add(exp(edgeB.mul(-softK * 1.05)).mul(0.14));
  const crossNode = filA.mul(filB).mul(1.65);

  return clamp(filA.mul(0.68).add(filB.mul(0.54)).add(crossNode), float(0), float(1.45));
}

function evalCausticNormalMask(options: UnderwaterCausticsOptions): THREE.Node<'float'> {
  if (options.normalNode === null) return float(1.0);
  const floorVal = options.verticalFloor ?? 0.1;
  if (floorVal >= 0.999) return float(1.0);
  const nw = normalize(options.normalNode ?? normalWorld);
  const ld = options.lightDir ?? [-0.36, 0.88, 0.3];
  const lDir = normalize(vec3(ld[0], ld[1], ld[2]));
  const incidence = smoothstep(float(0.06), float(0.68), dot(nw, lDir));
  return mix(float(floorVal), float(1.0), incidence);
}

/**
 * Reusable TSL dual-layer animated Voronoi F2-F1 optical underwater caustics intensity node (`0..1.45`).
 * Produces razor-sharp luminous optical filigree webs over submerged rocks, stone steps, pebbles, and craters,
 * automatically attenuated by surface-normal incidence so vertical underwater cliffs never streak.
 */
export function createUnderwaterCausticsNode(
  timeNode: THREE.Node<'float'>,
  worldPosNode: THREE.Node<'vec3'>,
  waterY: number | THREE.Node<'float'>,
  options: UnderwaterCausticsOptions = {},
): THREE.Node<'float'> {
  const scale = options.scale ?? 1.65;
  const speed = options.speed ?? 0.55;
  const surfaceFade = Math.max(0.005, options.surfaceFade ?? 0.05);
  const maxDepth = Math.max(0.2, options.maxDepth ?? 3.4);
  const sharpness = options.sharpness ?? 5.0;

  const waterYNode = typeof waterY === 'number' ? float(waterY) : waterY;
  const depth = waterYNode.sub(worldPosNode.y);
  const submergedMask = smoothstep(float(0.0), float(surfaceFade), depth);
  const depthAtten = exp(max(depth, float(0)).negate().div(float(maxDepth)));
  const normalMask = evalCausticNormalMask(options);

  // Depth-dependent refractive light-ray skew
  const refractShift = max(depth, float(0)).mul(0.22);
  const pX = worldPosNode.x.add(refractShift);
  const pZ = worldPosNode.z.sub(refractShift.mul(0.72));
  const t = timeNode.mul(speed);

  const rawCaustics = evalCausticPatternAt(pX, pZ, t, scale, sharpness);
  return rawCaustics.mul(submergedMask).mul(depthAtten).mul(normalMask);
}

/**
 * Chromatic RGB-dispersed underwater Voronoi F2-F1 caustic filigree node (`vec3`) with delicate prism split
 * across bright caustic cusps — ideal for crystal-clear quarry pools and mountain rivers.
 */
export function createChromaticCausticsNode(
  timeNode: THREE.Node<'float'>,
  worldPosNode: THREE.Node<'vec3'>,
  waterY: number | THREE.Node<'float'>,
  options: UnderwaterCausticsOptions = {},
): THREE.Node<'vec3'> {
  const scale = options.scale ?? 1.75;
  const speed = options.speed ?? 0.58;
  const surfaceFade = Math.max(0.005, options.surfaceFade ?? 0.05);
  const maxDepth = Math.max(0.2, options.maxDepth ?? 3.8);
  const sharpness = options.sharpness ?? 5.2;
  const dispersion = options.dispersion ?? 0.012;

  const waterYNode = typeof waterY === 'number' ? float(waterY) : waterY;
  const depth = waterYNode.sub(worldPosNode.y);
  const submergedMask = smoothstep(float(0.0), float(surfaceFade), depth);
  const depthAtten = exp(max(depth, float(0)).negate().div(float(maxDepth)));
  const normalMask = evalCausticNormalMask(options);

  const dPos = max(depth, float(0));
  const refractShift = dPos.mul(0.24);
  const pX = worldPosNode.x.add(refractShift);
  const pZ = worldPosNode.z.sub(refractShift.mul(0.74));
  const t = timeNode.mul(speed);
  const disp = float(dispersion).mul(clamp(dPos.mul(0.55).add(0.35), float(0.35), float(1.3)));

  const cR = evalCausticPatternAt(pX.add(disp), pZ.sub(disp.mul(0.6)), t, scale, sharpness);
  const cG = evalCausticPatternAt(pX, pZ, t, scale, sharpness);
  const cB = evalCausticPatternAt(pX.sub(disp), pZ.add(disp.mul(0.7)), t, scale, sharpness);

  return vec3(cR, cG, cB).mul(submergedMask).mul(depthAtten).mul(normalMask);
}

/**
 * Branchless 3×3 2D animated cellular Voronoi edge distance (`F2 - F1`) in pure TSL.
 * Evaluates only 9 neighbor cells (3× faster than 3D Worley's 27 cells) while orbiting each
 * feature point smoothly over time so caustic filaments morph organically without sliding seams.
 */
function evalVoronoi2DEdge(p: THREE.Node<'vec2'>, phase: THREE.Node<'float'>): THREE.Node<'float'> {
  const cell = floor(p);
  const local = fract(p);

  let d1: THREE.Node<'float'> = float(8.0);
  let d2: THREE.Node<'float'> = float(8.0);

  for (let oy = -1; oy <= 1; oy += 1) {
    for (let ox = -1; ox <= 1; ox += 1) {
      const nb = cell.add(vec2(ox, oy));
      const h1 = fract(sin(dot(nb, vec2(127.1, 311.7))).mul(43758.5453));
      const h2 = fract(sin(dot(nb, vec2(269.5, 183.3))).mul(43758.5453));
      const pt = vec2(
        float(0.5).add(sin(phase.add(h1.mul(6.28318))).mul(0.41)),
        float(0.5).add(cos(phase.mul(0.92).add(h2.mul(6.28318))).mul(0.41)),
      );
      const diff = vec2(ox, oy).add(pt).sub(local);
      const dSq = dot(diff, diff);
      const nextD1 = min(d1, dSq);
      const nextD2 = min(d2, max(d1, dSq));
      d1 = nextD1;
      d2 = nextD2;
    }
  }

  return max(sqrt(d2).sub(sqrt(d1)), float(0.0));
}

/**
 * Fast 2D cellular Voronoi (`F2 - F1`) dual-layer underwater caustic filigree node (`vec3`).
 * Delivers Quarry-Pool razor-sharp luminous caustic webs over deep dark shadow pockets at 60 fps
 * (~3× faster than 3D Worley), with organic domain warp, subtle prismatic RGB tint, and normal masking.
 */
export function createFastVoronoi2DCausticsNode(
  timeNode: THREE.Node<'float'>,
  worldPosNode: THREE.Node<'vec3'>,
  waterY: number | THREE.Node<'float'>,
  options: UnderwaterCausticsOptions = {},
): THREE.Node<'vec3'> {
  const scale = options.scale ?? 1.95;
  const speed = options.speed ?? 0.68;
  const surfaceFade = Math.max(0.005, options.surfaceFade ?? 0.05);
  const maxDepth = Math.max(0.2, options.maxDepth ?? 3.4);
  const sharpness = options.sharpness ?? 5.4;

  const waterYNode = typeof waterY === 'number' ? float(waterY) : waterY;
  const depth = waterYNode.sub(worldPosNode.y);
  const submergedMask = smoothstep(float(0.0), float(surfaceFade), depth);
  const dPos = max(depth, float(0.0));
  const depthAtten = exp(dPos.negate().div(float(maxDepth)));
  const normalMask = evalCausticNormalMask(options);

  const refractShift = dPos.mul(0.22);
  const pX = worldPosNode.x.add(refractShift);
  const pZ = worldPosNode.z.sub(refractShift.mul(0.72));
  const t = timeNode.mul(speed);

  // Subtle organic wave-refraction domain warp
  const wx = pX.add(
    sin(pZ.mul(scale * 1.25).add(t.mul(1.05)))
      .mul(0.08)
      .add(cos(pX.mul(scale * 0.88).sub(t.mul(0.84))).mul(0.05)),
  );
  const wz = pZ.add(
    cos(pX.mul(scale * 1.18).sub(t.mul(0.96)))
      .mul(0.08)
      .add(sin(pZ.mul(scale * 0.92).add(t.mul(0.82))).mul(0.05)),
  );

  // Two rotated, counter-drifting 2D Voronoi networks
  const pA = vec2(
    wx
      .mul(scale)
      .add(wz.mul(scale * 0.34))
      .add(t.mul(0.22)),
    wz
      .mul(scale)
      .sub(wx.mul(scale * 0.34))
      .sub(t.mul(0.18)),
  );
  const pB = vec2(
    wx
      .mul(scale * 1.54)
      .sub(wz.mul(scale * 0.44))
      .sub(t.mul(0.2)),
    wz
      .mul(scale * 1.54)
      .add(wx.mul(scale * 0.44))
      .add(t.mul(0.24)),
  );

  const edgeA = evalVoronoi2DEdge(pA, t.mul(1.15));
  const edgeB = evalVoronoi2DEdge(pB, t.mul(-1.05).add(2.7));

  // Razor-sharp filament ridges + bright caustic web intersections
  const tightK = sharpness * 3.9;
  const softK = sharpness * 1.4;
  const filA = exp(edgeA.mul(-tightK))
    .mul(0.85)
    .add(exp(edgeA.mul(-softK)).mul(0.15));
  const filB = exp(edgeB.mul(-tightK * 1.08))
    .mul(0.74)
    .add(exp(edgeB.mul(-softK * 1.05)).mul(0.14));
  const crossCusp = filA.mul(filB).mul(1.85);

  const raw = clamp(filA.mul(0.68).add(filB.mul(0.56)).add(crossCusp), float(0.0), float(1.55));
  // Subtle optical prism split on intense caustic intersections (cheap analytic shift from A vs B)
  const prismR = clamp(raw.add(filA.sub(filB).mul(0.14)).mul(0.95), float(0.0), float(1.6));
  const prismG = raw.mul(1.03);
  const prismB = clamp(raw.add(filB.sub(filA).mul(0.16)).mul(1.08), float(0.0), float(1.65));

  return vec3(prismR, prismG, prismB).mul(submergedMask).mul(depthAtten).mul(normalMask);
}

/**
 * Shared 3-wave directional swell height evaluator so the water surface and cutaway
 * aquarium side walls deform in exact lockstep along the meniscus edge.
 */
function evalSharedWaveHeight(
  xz: THREE.Node<'vec2'>,
  timeNode: THREE.Node<'float'>,
  ampNode: THREE.Node<'float'>,
  freq: number,
  speedNode: THREE.Node<'float'>,
): THREE.Node<'float'> {
  const t = timeNode.mul(speedNode);
  const w1 = sin(
    xz.x
      .mul(freq * 1.15)
      .add(xz.y.mul(freq * 0.55))
      .add(t.mul(1.45)),
  ).mul(0.52);
  const w2 = cos(
    xz.x
      .mul(freq * -0.82)
      .add(xz.y.mul(freq * 1.28))
      .sub(t.mul(1.12)),
  ).mul(0.32);
  const w3 = sin(
    xz.x
      .mul(freq * 2.1)
      .sub(xz.y.mul(freq * 1.85))
      .add(t.mul(2.15)),
  ).mul(0.16);
  return w1.add(w2).add(w3).mul(ampNode);
}

export interface VolumetricWaterSurfaceConfig {
  /** Optional custom geometry (if omitted, creates a subdivided PlaneGeometry). */
  geometry?: THREE.BufferGeometry;
  /**
   * Orientation of custom `geometry`:
   * - `'xy'` (default): geometry lies in local XY (rotated `-PI/2` on X to lie in world XZ)
   * - `'xz'`: geometry already lies in local XZ (normal along `+Y`)
   */
  geometryOrientation?: 'xy' | 'xz';
  /** Default PlaneGeometry width in meters (default `10`). */
  width?: number;
  /** Default PlaneGeometry depth in meters (default `10`). */
  depth?: number;
  /** PlaneGeometry subdivisions `[segX, segZ]` for smooth 3D wave vertex displacement (default `[96, 96]`). */
  segments?: [number, number];
  /** World-space Y elevation of the resting water surface (default `0`). */
  waterY?: number;
  /** Fallback constant seabed Y for Beer-Lambert depth absorption (default `waterY - 1.4`). */
  bedY?: number;
  /** Optional TSL callback returning seabed height at `worldPos` for contoured riverbeds/craters. */
  bedHeightNode?: (worldPos: THREE.Node<'vec3'>) => THREE.Node<'float'>;
  /** Optional TSL callback returning signed distance to shore/obstacles (`0` at edge, `>0` in open water). */
  shoreDistanceNode?: (worldPos: THREE.Node<'vec3'>) => THREE.Node<'float'>;
  /** Shallow clear water tint (default `'#2c7e85'`). */
  shallowColor?: THREE.ColorRepresentation;
  /** Deep Beer-Lambert absorbed water tint (default `'#061826'`). */
  deepColor?: THREE.ColorRepresentation;
  /** Beer-Lambert absorption depth scale in meters (default `1.15`). */
  absorptionDepth?: number;
  /** Shoreline / obstacle foam color (default `'#d8edf5'`). */
  foamColor?: THREE.ColorRepresentation;
  /** Foam band width in meters (default `0.36`). */
  foamWidth?: number;
  /** Shoreline foam intensity `0..1` (default `0.65`). */
  foamIntensity?: number;
  /** 3D wave displacement amplitude in meters (default `0.024`). */
  waveAmplitude?: number;
  /** Wave spatial frequency (default `1.25`). */
  waveFrequency?: number;
  /** Wave animation speed multiplier (default `1.0`). */
  waveSpeed?: number;
  /** Enable 1:1 `TSL reflector()` real-time planar reflection (default `true`). */
  enableReflection?: boolean;
  /** Planar reflection render scale (default `0.8`). */
  reflectionResolutionScale?: number;
  /** Reflection brightness gain (default `1.05`). */
  reflectionGain?: number;
  /** Wave normal warp on reflected screenUVs (default `0.011`). */
  reflectionDistortion?: number;
  /** Base shallow-water opacity so submerged rocks & fish remain visible (default `0.62`). */
  shallowOpacity?: number;
  /** Deep / grazing Fresnel max opacity (default `0.96`). */
  deepOpacity?: number;
  /** Directional key light direction for specular water glints (default `[-0.45, 0.78, 0.43]`). */
  keyLightDir?: [number, number, number];
  /** Key light specular glint color (default `'#bfd9f5'`). */
  keySpecularColor?: THREE.ColorRepresentation;
  /** Key specular brightness (default `0.42`). */
  keySpecularIntensity?: number;
  /** Number of interactive expanding ripple slots `1..6` (default `4`). */
  rippleSlots?: number;
}

export interface VolumetricWaterSurfaceHandle {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicNodeMaterial;
  readonly reflection: ReturnType<typeof reflector> | null;
  readonly uniforms: {
    readonly time: THREE.UniformNode<'float'>;
    readonly shallowColor: THREE.UniformNode<'color'>;
    readonly deepColor: THREE.UniformNode<'color'>;
    readonly foamColor: THREE.UniformNode<'color'>;
    readonly foamIntensity: THREE.UniformNode<'float'>;
    readonly waveAmplitude: THREE.UniformNode<'float'>;
    readonly waveSpeed: THREE.UniformNode<'float'>;
    readonly reflectionGain: THREE.UniformNode<'float'>;
    readonly absorptionDepth: THREE.UniformNode<'float'>;
    readonly keySpecularColor: THREE.UniformNode<'color'>;
    readonly keySpecularIntensity: THREE.UniformNode<'float'>;
  };
  update: (elapsed: number) => void;
  /** Spawns an expanding physical ripple ring at world `(worldX, worldZ)`. */
  triggerRipple: (worldX: number, worldZ: number, strength?: number) => void;
  setColors: (shallow: THREE.ColorRepresentation, deep: THREE.ColorRepresentation) => void;
}

/**
 * Creates a Three.js WebGPU TSL optical water surface with 3D layered wave displacement,
 * interactive expanding ripple slots, Beer-Lambert depth absorption (`shallowColor` -> `deepColor`),
 * organic shoreline/obstacle foam, and 1:1 `TSL reflector()` real-time planar reflections.
 */
export function createVolumetricWaterSurface(
  disposables: DisposableBag,
  config: VolumetricWaterSurfaceConfig = {},
): VolumetricWaterSurfaceHandle {
  const waterY = config.waterY ?? 0;
  const bedY = config.bedY ?? waterY - 1.4;
  const orientation = config.geometryOrientation ?? 'xy';
  const waveFrequency = config.waveFrequency ?? 1.25;
  const foamWidth = Math.max(0.04, config.foamWidth ?? 0.36);
  const reflectionDistortion = config.reflectionDistortion ?? 0.011;
  const shallowOpacity = config.shallowOpacity ?? 0.62;
  const deepOpacity = config.deepOpacity ?? 0.96;
  const enableReflection = config.enableReflection ?? true;
  const rippleCount = Math.max(1, Math.min(6, Math.floor(config.rippleSlots ?? 4)));

  const geometry =
    config.geometry ??
    new THREE.PlaneGeometry(
      config.width ?? 10,
      config.depth ?? 10,
      config.segments?.[0] ?? 96,
      config.segments?.[1] ?? 96,
    );
  disposables.track(geometry);

  const uTime = uniform(0);
  const uShallowColor = uniform(new THREE.Color(config.shallowColor ?? '#2c7e85'));
  const uDeepColor = uniform(new THREE.Color(config.deepColor ?? '#061826'));
  const uFoamColor = uniform(new THREE.Color(config.foamColor ?? '#d8edf5'));
  const uFoamIntensity = uniform(config.foamIntensity ?? 0.65);
  const uWaveAmp = uniform(config.waveAmplitude ?? 0.024);
  const uWaveSpeed = uniform(config.waveSpeed ?? 1.0);
  const uReflectionGain = uniform(config.reflectionGain ?? 1.05);
  const uAbsorptionDepth = uniform(Math.max(0.08, config.absorptionDepth ?? 1.15));
  const uKeySpecColor = uniform(new THREE.Color(config.keySpecularColor ?? '#bfd9f5'));
  const uKeySpecIntensity = uniform(config.keySpecularIntensity ?? 0.42);

  const rippleUniforms = Array.from({ length: rippleCount }, () =>
    uniform(new THREE.Vector4(0, 0, -999, 0)),
  );

  const waterReflection = enableReflection
    ? reflector({
        resolutionScale: config.reflectionResolutionScale ?? 0.8,
        bounces: false,
      })
    : null;
  if (waterReflection) {
    disposables.add(() => waterReflection.dispose());
  }

  const material = disposables.track(
    new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
    }),
  );

  // 3D Vertex wave displacement matching cutaway side walls
  const localXZ =
    orientation === 'xy'
      ? vec2(positionLocal.x, positionLocal.y.negate())
      : vec2(positionLocal.x, positionLocal.z);
  const vertexWaveY = evalSharedWaveHeight(localXZ, uTime, uWaveAmp, waveFrequency, uWaveSpeed);
  material.positionNode =
    orientation === 'xy'
      ? vec3(positionLocal.x, positionLocal.y, positionLocal.z.add(vertexWaveY))
      : vec3(positionLocal.x, positionLocal.y.add(vertexWaveY), positionLocal.z);

  // Fragment optical water evaluation
  const wp = positionWorld;
  const p2 = vec2(wp.x, wp.z);
  const viewVec = cameraPosition.sub(wp);
  const camDist = length(viewVec);
  const viewDir = normalize(viewVec);

  const evalSurfaceHeight = (pt: THREE.Node<'vec2'>): THREE.Node<'float'> => {
    const swell = evalSharedWaveHeight(pt, uTime, uWaveAmp, waveFrequency, uWaveSpeed);
    const tW = uTime.mul(uWaveSpeed);
    const capillaryA = mx_fractal_noise_float(
      vec3(pt.x.mul(3.1).add(tW.mul(0.28)), pt.y.mul(3.1).sub(tW.mul(0.22)), tW.mul(0.14)),
      3,
      2.15,
      0.52,
    ).mul(max(uWaveAmp.mul(0.68), float(0.011)));
    // High-frequency cross-chop capillary wavelets catching crisp sun/moonlight sparkles
    const capillaryB = mx_fractal_noise_float(
      vec3(pt.x.mul(7.4).sub(tW.mul(0.45)), pt.y.mul(7.4).add(tW.mul(0.38)), tW.mul(0.24).add(5.1)),
      2,
      2.2,
      0.5,
    ).mul(max(uWaveAmp.mul(0.32), float(0.0055)));

    let height: THREE.Node<'float'> = swell.add(capillaryA).add(capillaryB);
    for (const rU of rippleUniforms) {
      const rPos = vec2(rU.x, rU.y);
      const age = max(uTime.sub(rU.z), float(0));
      const d = length(pt.sub(rPos));
      const waveFront = age.mul(1.8);
      const band = exp(pow(d.sub(waveFront), float(2)).mul(-2.4));
      const fade = exp(age.mul(-0.78)).mul(rU.w);
      height = height.add(sin(d.sub(waveFront).mul(12.0)).mul(band).mul(fade).mul(0.08));
    }
    return height;
  };

  const eps = float(0.024);
  const hC = evalSurfaceHeight(p2);
  const hX = evalSurfaceHeight(p2.add(vec2(eps, float(0))));
  const hZ = evalSurfaceHeight(p2.add(vec2(float(0), eps)));
  const gradX = hX.sub(hC).div(eps);
  const gradZ = hZ.sub(hC).div(eps);

  const nWater = normalize(vec3(gradX.mul(-0.42), float(1.0), gradZ.mul(-0.42)));
  const ndotv = clamp(dot(nWater, viewDir), float(0.04), float(1.0));
  const fresnel = mix(float(0.09), float(0.92), pow(float(1.0).sub(ndotv), float(3.4)));

  // Beer-Lambert optical depth absorption
  const bedYNode = config.bedHeightNode ? config.bedHeightNode(wp) : float(bedY);
  const waterDepth = max(float(waterY).sub(bedYNode), float(0.02));
  const transmittance = exp(waterDepth.negate().div(uAbsorptionDepth));
  const bodyColor = mix(uDeepColor, uShallowColor, transmittance);

  // Subtle submerged caustic shimmer seen through clear water (never washes out dark reflections!)
  const shallowCaustic = createUnderwaterCausticsNode(uTime, vec3(wp.x, bedYNode, wp.z), waterY, {
    scale: 1.75,
    speed: 0.56,
    maxDepth: 3.2,
    normalNode: null,
  });
  const refractedBody = bodyColor.add(
    uShallowColor.mul(shallowCaustic).mul(transmittance.mul(0.6).add(0.25)).mul(0.24),
  );

  let surfaceCol: THREE.Node<'vec3'>;
  if (waterReflection) {
    const warpAtten = smoothstep(float(40.0), float(4.0), camDist);
    const uvOffset = vec2(gradX, gradZ).mul(reflectionDistortion).mul(warpAtten);
    waterReflection.uvNode = clamp(
      screenUV.flipX().add(uvOffset),
      vec2(0.002, 0.002),
      vec2(0.998, 0.998),
    );
    const reflCol = waterReflection.rgb.mul(uReflectionGain);
    surfaceCol = mix(refractedBody, reflCol.add(uShallowColor.mul(0.1)), fresnel);
  } else {
    surfaceCol = mix(refractedBody, uShallowColor.mul(1.35), fresnel.mul(0.65));
  }

  // Directional key specular + crisp capillary micro-sparkle glints
  const keyDirRaw = config.keyLightDir ?? [-0.45, 0.78, 0.43];
  const keyDir = normalize(vec3(keyDirRaw[0], keyDirRaw[1], keyDirRaw[2]));
  const halfVec = normalize(keyDir.add(viewDir));
  const ndoth = max(dot(nWater, halfVec), float(0));
  const specBroad = pow(ndoth, float(42.0)).mul(0.36);
  const specTight = pow(ndoth, float(240.0)).mul(1.85);
  surfaceCol = surfaceCol.add(uKeySpecColor.mul(specBroad.add(specTight)).mul(uKeySpecIntensity));

  // Organic shoreline / obstacle foam lace
  const shoreDist = config.shoreDistanceNode ? config.shoreDistanceNode(wp) : waterDepth.mul(0.85);
  const foamNoise = mx_fractal_noise_float(
    vec3(p2.x.mul(5.2).add(uTime.mul(0.22)), p2.y.mul(5.2).sub(uTime.mul(0.18)), uTime.mul(0.12)),
    3,
    2.1,
    0.5,
  )
    .mul(0.5)
    .add(0.5);
  const foamBand = float(1.0).sub(smoothstep(float(0.02), float(foamWidth), shoreDist));
  const foamLace = smoothstep(float(0.36), float(0.78), foamNoise.add(foamBand.mul(0.65))).mul(
    foamBand,
  );
  const foamAmount = clamp(foamLace.mul(uFoamIntensity), float(0), float(1));

  surfaceCol = mix(surfaceCol, uFoamColor, foamAmount);

  const depthAlpha = mix(float(deepOpacity), float(shallowOpacity), transmittance);
  const finalAlpha = clamp(
    max(
      mix(depthAlpha, float(deepOpacity), fresnel.mul(0.82)),
      max(foamAmount.mul(0.92), specTight.mul(uKeySpecIntensity).mul(0.5)),
    ),
    float(0.1),
    float(0.96),
  );

  material.colorNode = surfaceCol;
  material.opacityNode = finalAlpha;

  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 4;
  if (orientation === 'xy') {
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = waterY;
    if (waterReflection) {
      mesh.add(waterReflection.target);
    }
  } else {
    mesh.position.y = waterY;
    if (waterReflection) {
      waterReflection.target.rotation.x = -Math.PI / 2;
      mesh.add(waterReflection.target);
    }
  }

  let currentElapsed = 0;
  let nextRippleIndex = 0;

  return {
    mesh,
    material,
    reflection: waterReflection,
    uniforms: {
      time: uTime,
      shallowColor: uShallowColor,
      deepColor: uDeepColor,
      foamColor: uFoamColor,
      foamIntensity: uFoamIntensity,
      waveAmplitude: uWaveAmp,
      waveSpeed: uWaveSpeed,
      reflectionGain: uReflectionGain,
      absorptionDepth: uAbsorptionDepth,
      keySpecularColor: uKeySpecColor,
      keySpecularIntensity: uKeySpecIntensity,
    },
    update(elapsed: number) {
      currentElapsed = elapsed;
      uTime.value = elapsed;
    },
    triggerRipple(worldX: number, worldZ: number, strength = 1.0) {
      const slot = rippleUniforms[nextRippleIndex % rippleUniforms.length];
      if (slot) {
        slot.value.set(worldX, worldZ, currentElapsed, strength);
      }
      nextRippleIndex = (nextRippleIndex + 1) % rippleUniforms.length;
    },
    setColors(shallow, deep) {
      uShallowColor.value.set(shallow);
      uDeepColor.value.set(deep);
    },
  };
}

export type AquariumWallSide = 'north' | 'south' | 'east' | 'west';

export interface AquariumSideWallsConfig {
  /** Axis-aligned diorama water volume bounds (used when `paths` is omitted). */
  bounds?: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    /** Which faces to generate (default all 4). */
    sides?: readonly AquariumWallSide[];
  };
  /** Custom world-space XZ polylines (`[x, z][]`) for organic curved cutaway rims. */
  paths?: readonly (readonly [number, number][])[];
  /** Resting water surface Y elevation in meters (default `0`). */
  waterY?: number;
  /** Seabed floor Y (constant or `(x, z) => y` callback matching terrain cutaway, default `waterY - 1.4`). */
  bottomY?: number | ((x: number, z: number) => number);
  /** Horizontal subdivisions per straight edge so meniscus tracks waves cleanly (default `48`). */
  segmentsPerEdge?: number;
  /** Wave amplitude matching `createVolumetricWaterSurface` (default `0.024`). */
  waveAmplitude?: number;
  /** Wave spatial frequency matching `createVolumetricWaterSurface` (default `1.25`). */
  waveFrequency?: number;
  /** Wave speed matching `createVolumetricWaterSurface` (default `1.0`). */
  waveSpeed?: number;
  /** Shallow upper cross-section water tint (default `'#2c8890'`). */
  shallowColor?: THREE.ColorRepresentation;
  /** Deep lower cross-section water tint (default `'#051622'`). */
  deepColor?: THREE.ColorRepresentation;
  /** Luminous top meniscus rim color (default `'#c8f2f7'`). */
  meniscusColor?: THREE.ColorRepresentation;
  /** Meniscus band height in normalized UV space `0..0.2` (default `0.036`). */
  meniscusThickness?: number;
  /** Animated underwater caustic light ribbon tint (default `'#78dfeb'`). */
  causticColor?: THREE.ColorRepresentation;
  /** Caustic ribbon intensity along cross-section walls (default `0.45`). */
  causticIntensity?: number;
  /** Overall cutaway water wall translucency (default `0.34` for crystal-clear underwater viewing). */
  opacity?: number;
  /** Highlight sharp 90° vertical cutaway water corners with a crisp refractive glass edge line (default `true`). */
  highlightCorners?: boolean;
}

export interface AquariumSideWallsHandle {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicNodeMaterial;
  readonly uniforms: {
    readonly time: THREE.UniformNode<'float'>;
    readonly shallowColor: THREE.UniformNode<'color'>;
    readonly deepColor: THREE.UniformNode<'color'>;
    readonly meniscusColor: THREE.UniformNode<'color'>;
    readonly causticColor: THREE.UniformNode<'color'>;
    readonly causticIntensity: THREE.UniformNode<'float'>;
    readonly opacity: THREE.UniformNode<'float'>;
    readonly waveAmplitude: THREE.UniformNode<'float'>;
    readonly waveSpeed: THREE.UniformNode<'float'>;
  };
  update: (elapsed: number) => void;
  setColors: (shallow: THREE.ColorRepresentation, deep: THREE.ColorRepresentation) => void;
}

function buildAquariumWallsGeometry(config: AquariumSideWallsConfig): THREE.BufferGeometry {
  const waterY = config.waterY ?? 0;
  const bottomConfig = config.bottomY;
  const evalBottomY: (x: number, z: number) => number =
    typeof bottomConfig === 'function' ? bottomConfig : () => bottomConfig ?? waterY - 1.4;
  const segsPerEdge = Math.max(4, Math.floor(config.segmentsPerEdge ?? 48));

  const polylines: [number, number][][] = [];

  if (config.paths && config.paths.length > 0) {
    for (const path of config.paths) {
      if (path.length >= 2) {
        polylines.push(path.map(([x, z]) => [x, z]));
      }
    }
  } else {
    const b = config.bounds ?? { minX: -5, maxX: 5, minZ: -5, maxZ: 5 };
    const sides = b.sides ?? (['north', 'south', 'east', 'west'] as const);
    const sampleSegment = (x0: number, z0: number, x1: number, z1: number): [number, number][] => {
      const pts: [number, number][] = [];
      for (let i = 0; i <= segsPerEdge; i += 1) {
        const t = i / segsPerEdge;
        pts.push([x0 + (x1 - x0) * t, z0 + (z1 - z0) * t]);
      }
      return pts;
    };

    for (const side of sides) {
      if (side === 'south') polylines.push(sampleSegment(b.minX, b.maxZ, b.maxX, b.maxZ));
      else if (side === 'north') polylines.push(sampleSegment(b.maxX, b.minZ, b.minX, b.minZ));
      else if (side === 'east') polylines.push(sampleSegment(b.maxX, b.maxZ, b.maxX, b.minZ));
      else if (side === 'west') polylines.push(sampleSegment(b.minX, b.minZ, b.minX, b.maxZ));
    }
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const cornerDist: number[] = [];
  const indices: number[] = [];
  let vertexOffset = 0;

  for (const pts of polylines) {
    // Compute arc lengths & detect sharp geometric corners (>= 35 deg turn) along the polyline
    const cumLen: number[] = [0];
    for (let i = 1; i < pts.length; i += 1) {
      const prev = pts[i - 1]!;
      const cur = pts[i]!;
      cumLen.push(cumLen[i - 1]! + Math.hypot(cur[0] - prev[0], cur[1] - prev[1]));
    }
    const totalLen = cumLen[cumLen.length - 1] ?? 1;

    const cornerArcPositions: number[] = [];
    // Detect endpoints of straight bounds sides as sharp corners too when using bounds
    if (!config.paths || config.paths.length === 0) {
      cornerArcPositions.push(0, totalLen);
    }
    for (let i = 1; i < pts.length - 1; i += 1) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      const c = pts[i + 1]!;
      const v1x = b[0] - a[0];
      const v1z = b[1] - a[1];
      const v2x = c[0] - b[0];
      const v2z = c[1] - b[1];
      const l1 = Math.hypot(v1x, v1z);
      const l2 = Math.hypot(v2x, v2z);
      if (l1 > 1e-5 && l2 > 1e-5) {
        const cosAng = (v1x * v2x + v1z * v2z) / (l1 * l2);
        if (cosAng < 0.82) {
          cornerArcPositions.push(cumLen[i]!);
        }
      }
    }

    for (let i = 0; i < pts.length; i += 1) {
      const pt = pts[i];
      if (!pt) continue;
      const [x, z] = pt;
      const arc = cumLen[i] ?? 0;
      const bY = Math.min(waterY - 0.02, evalBottomY(x, z));

      let minCornerD = 9.0;
      for (const ca of cornerArcPositions) {
        const d = Math.abs(arc - ca);
        if (d < minCornerD) minCornerD = d;
      }

      // Bottom vertex (uv.y = 0) and top meniscus vertex (uv.y = 1)
      positions.push(x, bY, z);
      uvs.push(arc, 0);
      cornerDist.push(minCornerD);

      positions.push(x, waterY, z);
      uvs.push(arc, 1);
      cornerDist.push(minCornerD);

      if (i > 0) {
        const prevBot = vertexOffset + (i - 1) * 2;
        const prevTop = prevBot + 1;
        const curBot = vertexOffset + i * 2;
        const curTop = curBot + 1;
        indices.push(prevBot, curBot, prevTop, prevTop, curBot, curTop);
      }
    }
    vertexOffset += pts.length * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aCornerDist', new THREE.Float32BufferAttribute(cornerDist, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates crystal-clear cutaway glass-edge aquarium water side walls with Beer-Lambert depth tint,
 * animated underwater caustic light ribbons descending along the vertical cross-section, a
 * razor-crisp luminous top meniscus rim locked to the 3D surface waves, and a crisp refractive
 * vertical glass highlight along 90° water corners.
 */
export function createAquariumSideWalls(
  disposables: DisposableBag,
  config: AquariumSideWallsConfig = {},
): AquariumSideWallsHandle {
  const waveFrequency = config.waveFrequency ?? 1.25;
  const meniscusThickness = Math.max(0.003, config.meniscusThickness ?? 0.008);
  const highlightCorners = config.highlightCorners ?? true;

  const geometry = disposables.track(buildAquariumWallsGeometry(config));

  const uTime = uniform(0);
  const uShallowColor = uniform(new THREE.Color(config.shallowColor ?? '#1b8884'));
  const uDeepColor = uniform(new THREE.Color(config.deepColor ?? '#031d24'));
  const uMeniscusColor = uniform(new THREE.Color(config.meniscusColor ?? '#c4f4f6'));
  const uCausticColor = uniform(new THREE.Color(config.causticColor ?? '#6eeae2'));
  const uCausticIntensity = uniform(config.causticIntensity ?? 0.3);
  const uOpacity = uniform(config.opacity ?? 0.22);
  const uWaveAmp = uniform(config.waveAmplitude ?? 0.024);
  const uWaveSpeed = uniform(config.waveSpeed ?? 1.0);

  const material = disposables.track(
    new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const vUv = uv();
  const aCornerDist = attribute('aCornerDist', 'float');

  // Lock top meniscus edge (uv.y = 1) to exact same wave formula as createVolumetricWaterSurface
  const waveY = evalSharedWaveHeight(
    vec2(positionLocal.x, positionLocal.z),
    uTime,
    uWaveAmp,
    waveFrequency,
    uWaveSpeed,
  );
  material.positionNode = vec3(
    positionLocal.x,
    positionLocal.y.add(waveY.mul(vUv.y)),
    positionLocal.z,
  );

  // Vertical Beer-Lambert depth gradient (uv.y = 1 top shallow -> 0 bottom deep)
  const depthFactor = pow(clamp(vUv.y, float(0), float(1)), float(0.75));
  const bodyTint = mix(uDeepColor, uShallowColor, depthFactor);

  // Diagonal shimmering underwater caustic light curtains descending along the cutaway glass
  const ribbonCoord = vec3(
    vUv.x.mul(1.35).add(vUv.y.mul(0.85)).add(uTime.mul(0.26)),
    vUv.y.mul(0.42).sub(uTime.mul(0.14)),
    uTime.mul(0.36),
  );
  const causticWorley = clamp(mx_worley_noise_float(ribbonCoord, 0.94, 0), float(0), float(1));
  const causticRibbons = pow(causticWorley, float(3.8))
    .mul(smoothstep(float(0.06), float(0.95), vUv.y))
    .mul(uCausticIntensity);

  // Hair-thin crisp glass meniscus edge + delicate subsurface total-internal-reflection lip (NO glowing neon tape!)
  const meniscusCore = smoothstep(float(1.0 - meniscusThickness), float(0.998), vUv.y);
  const meniscusSub = smoothstep(float(1.0 - meniscusThickness * 3.5), float(0.99), vUv.y).mul(
    0.16,
  );

  // Delicate 1-2px refractive vertical glass corner edge (Quarry Pool crystal seam, NOT a glowing white post!)
  const cornerEdge = highlightCorners
    ? float(1.0)
        .sub(smoothstep(float(0.0), float(0.018), aCornerDist))
        .mul(smoothstep(float(0.01), float(0.08), vUv.y))
    : float(0.0);

  // Soft bottom contact seat where the water meets the sculpted stone cutaway bed
  const bottomSeat = smoothstep(float(0.0), float(0.04), vUv.y);
  const bottomRim = float(1.0)
    .sub(smoothstep(float(0.0), float(0.032), vUv.y))
    .mul(0.14);

  const wallBase = bodyTint
    .add(uCausticColor.mul(causticRibbons))
    .add(uMeniscusColor.mul(meniscusSub.add(bottomRim)));
  const wallWithEdge = mix(
    wallBase,
    uMeniscusColor,
    clamp(meniscusCore.mul(0.62).add(cornerEdge.mul(0.55)), float(0), float(0.75)),
  );

  const wallAlpha = clamp(
    mix(uOpacity.mul(1.28), uOpacity.mul(0.62), depthFactor)
      .add(causticRibbons.mul(0.16))
      .add(meniscusCore.mul(0.46))
      .add(cornerEdge.mul(0.38))
      .mul(mix(float(0.82), float(1.0), bottomSeat)),
    float(0.08),
    float(0.78),
  );

  material.colorNode = wallWithEdge;
  material.opacityNode = wallAlpha;

  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 6;

  return {
    mesh,
    material,
    uniforms: {
      time: uTime,
      shallowColor: uShallowColor,
      deepColor: uDeepColor,
      meniscusColor: uMeniscusColor,
      causticColor: uCausticColor,
      causticIntensity: uCausticIntensity,
      opacity: uOpacity,
      waveAmplitude: uWaveAmp,
      waveSpeed: uWaveSpeed,
    },
    update(elapsed: number) {
      uTime.value = elapsed;
    },
    setColors(shallow, deep) {
      uShallowColor.value.set(shallow);
      uDeepColor.value.set(deep);
    },
  };
}

export interface UnderwaterGodRaysConfig {
  /** World-space bounds `[minX, maxX, minZ, maxZ]` inside the water basin. */
  bounds: [number, number, number, number];
  /** Top Y (just beneath water surface, default `-0.04`). */
  topY?: number;
  /** Bottom Y (seabed depth, default `-2.0`). */
  bottomY?: number;
  /** Number of diagonal translucent caustic ray sheets (default `7`). */
  sheetCount?: number;
  /** Slant offset `[dx, dz]` from top to bottom matching sun/moon refraction direction (default `[-0.55, 0.35]`). */
  slant?: [number, number];
  /** Underwater ray color (default `'#78f0e4'`). */
  color?: THREE.ColorRepresentation;
  /** Additive brightness intensity (default `0.24`). */
  intensity?: number;
}

export interface UnderwaterGodRaysHandle {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicNodeMaterial;
  readonly uniforms: {
    readonly time: THREE.UniformNode<'float'>;
    readonly color: THREE.UniformNode<'color'>;
    readonly intensity: THREE.UniformNode<'float'>;
  };
  update: (elapsed: number) => void;
}

/**
 * Creates animated diagonal volumetric underwater caustic light rays descending from the
 * water surface down onto the seabed inside a cutaway diorama basin.
 */
export function createUnderwaterGodRays(
  disposables: DisposableBag,
  config: UnderwaterGodRaysConfig,
): UnderwaterGodRaysHandle {
  const [minX, maxX, minZ, maxZ] = config.bounds;
  const topY = config.topY ?? -0.04;
  const bottomY = config.bottomY ?? -2.0;
  const sheetCount = Math.max(2, Math.floor(config.sheetCount ?? 7));
  const [slantX, slantZ] = config.slant ?? [-0.55, 0.35];

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < sheetCount; i += 1) {
    const f = (i + 0.5) / sheetCount;
    const isAlt = i % 2 === 1;
    const base = i * 4;
    if (!isAlt) {
      const z = minZ + (maxZ - minZ) * f;
      positions.push(
        minX,
        topY,
        z,
        maxX,
        topY,
        z,
        minX + slantX,
        bottomY,
        z + slantZ,
        maxX + slantX,
        bottomY,
        z + slantZ,
      );
      for (let k = 0; k < 4; k += 1) normals.push(0, 0, 1);
    } else {
      const x = minX + (maxX - minX) * f;
      positions.push(
        x,
        topY,
        minZ,
        x,
        topY,
        maxZ,
        x + slantX,
        bottomY,
        minZ + slantZ,
        x + slantX,
        bottomY,
        maxZ + slantZ,
      );
      for (let k = 0; k < 4; k += 1) normals.push(1, 0, 0);
    }
    uvs.push(0, 1, 1, 1, 0, 0, 1, 0);
    indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  }

  const geometry = disposables.track(new THREE.BufferGeometry());
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);

  const uTime = uniform(0);
  const uColor = uniform(new THREE.Color(config.color ?? '#78f0e4'));
  const uIntensity = uniform(config.intensity ?? 0.24);

  const material = disposables.track(
    new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }),
  );

  const vUv = uv();
  const edgeX = smoothstep(float(0.0), float(0.24), vUv.x).mul(
    smoothstep(float(1.0), float(0.76), vUv.x),
  );
  const topFade = smoothstep(float(1.0), float(0.84), vUv.y);
  const botFade = pow(clamp(vUv.y, float(0), float(1)), float(1.35));

  // Soft view-angle fade so ray planes never show sharp edge-on lines
  const viewDir = normalize(positionView.negate());
  const facing = pow(abs(dot(normalize(normalView), viewDir)), float(1.3));

  // Shimmering vertical caustic ray streaks drifting smoothly along the sheet
  const wp = positionWorld;
  const streakA = sin(wp.x.mul(3.6).add(wp.z.mul(2.8)).add(uTime.mul(0.85)))
    .mul(0.5)
    .add(0.5);
  const streakB = cos(wp.x.mul(6.4).sub(wp.z.mul(5.1)).sub(uTime.mul(0.62)))
    .mul(0.5)
    .add(0.5);
  const streaks = pow(streakA.mul(0.6).add(streakB.mul(0.4)), float(2.6));

  const alpha = clamp(
    edgeX.mul(topFade).mul(botFade).mul(facing).mul(streaks).mul(uIntensity),
    float(0),
    float(0.85),
  );

  material.colorNode = uColor.mul(alpha);
  material.opacityNode = alpha;

  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 3;

  return {
    mesh,
    material,
    uniforms: {
      time: uTime,
      color: uColor,
      intensity: uIntensity,
    },
    update(elapsed: number) {
      uTime.value = elapsed;
    },
  };
}
