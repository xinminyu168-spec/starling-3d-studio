import type { DisposableBag } from '@engine/core/disposable';
import {
  abs,
  clamp,
  dot,
  exp,
  float,
  fract,
  length,
  max,
  mix,
  mx_fractal_noise_float,
  normalize,
  normalView,
  positionView,
  positionWorld,
  pow,
  screenCoordinate,
  screenUV,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { disposeObject3D } from './dispose';

export type SkyPMREMPreset = 'nocturnal' | 'moonlit' | 'dawn' | 'studio' | 'dusk' | 'autumn';

export interface ProceduralSkyPMREMConfig {
  /** Named lighting preset; any explicit field overrides the preset default. */
  preset?: SkyPMREMPreset;
  zenithColor?: THREE.ColorRepresentation;
  horizonColor?: THREE.ColorRepresentation;
  nadirColor?: THREE.ColorRepresentation;
  keyColor?: THREE.ColorRepresentation;
  keyDirection?: [number, number, number];
  keyIntensity?: number;
  /** Angular radius of the directional key softbox card in meters on a 20m dome (default `3.6`). */
  keySize?: number;
  warmBounceColor?: THREE.ColorRepresentation;
  warmBounceDirection?: [number, number, number];
  warmBounceIntensity?: number;
  rimColor?: THREE.ColorRepresentation;
  rimDirection?: [number, number, number];
  rimIntensity?: number;
  /** PMREM prefilter blur sigma (default `0.035`). */
  sigma?: number;
}

interface ResolvedSkyPMREM {
  zenithColor: THREE.ColorRepresentation;
  horizonColor: THREE.ColorRepresentation;
  nadirColor: THREE.ColorRepresentation;
  keyColor: THREE.ColorRepresentation;
  keyDirection: [number, number, number];
  keyIntensity: number;
  keySize: number;
  warmBounceColor: THREE.ColorRepresentation;
  warmBounceDirection: [number, number, number];
  warmBounceIntensity: number;
  rimColor: THREE.ColorRepresentation;
  rimDirection: [number, number, number];
  rimIntensity: number;
  sigma: number;
}

const SKY_PMREM_PRESETS: Record<SkyPMREMPreset, ResolvedSkyPMREM> = {
  nocturnal: {
    zenithColor: '#07111f',
    horizonColor: '#16273c',
    nadirColor: '#04060a',
    keyColor: '#7eb2f0',
    keyDirection: [-0.55, 0.72, 0.42],
    keyIntensity: 4.8,
    keySize: 3.4,
    warmBounceColor: '#ff9447',
    warmBounceDirection: [0.65, 0.16, 0.48],
    warmBounceIntensity: 3.2,
    rimColor: '#5688cc',
    rimDirection: [0.5, 0.48, -0.72],
    rimIntensity: 2.6,
    sigma: 0.035,
  },
  moonlit: {
    zenithColor: '#0a162b',
    horizonColor: '#1e3554',
    nadirColor: '#05080f',
    keyColor: '#b7d6ff',
    keyDirection: [-0.48, 0.78, 0.4],
    keyIntensity: 6.2,
    keySize: 3.2,
    warmBounceColor: '#ffad5c',
    warmBounceDirection: [0.58, 0.12, 0.55],
    warmBounceIntensity: 3.8,
    rimColor: '#6ea4e8',
    rimDirection: [0.62, 0.42, -0.66],
    rimIntensity: 3.1,
    sigma: 0.035,
  },
  dawn: {
    zenithColor: '#1c2b4a',
    horizonColor: '#d98a62',
    nadirColor: '#0e0c12',
    keyColor: '#ffd4a0',
    keyDirection: [0.72, 0.36, 0.58],
    keyIntensity: 7.5,
    keySize: 3.8,
    warmBounceColor: '#ff9c63',
    warmBounceDirection: [0.45, 0.08, -0.7],
    warmBounceIntensity: 2.8,
    rimColor: '#7aa8e8',
    rimDirection: [-0.7, 0.55, -0.45],
    rimIntensity: 3.2,
    sigma: 0.035,
  },
  dusk: {
    zenithColor: '#131b36',
    horizonColor: '#8d4c5c',
    nadirColor: '#07070c',
    keyColor: '#ffad78',
    keyDirection: [-0.74, 0.32, 0.58],
    keyIntensity: 6.4,
    keySize: 3.8,
    warmBounceColor: '#ff7a42',
    warmBounceDirection: [0.6, 0.14, 0.52],
    warmBounceIntensity: 3.4,
    rimColor: '#6b93d6',
    rimDirection: [0.66, 0.52, -0.54],
    rimIntensity: 3.0,
    sigma: 0.035,
  },
  autumn: {
    zenithColor: '#2c4c7a',
    horizonColor: '#e8b982',
    nadirColor: '#16120e',
    keyColor: '#fff0cc',
    keyDirection: [0.55, 0.68, 0.48],
    keyIntensity: 8.2,
    keySize: 3.6,
    warmBounceColor: '#d96e38',
    warmBounceDirection: [-0.52, 0.12, 0.62],
    warmBounceIntensity: 3.1,
    rimColor: '#98c4f2',
    rimDirection: [-0.62, 0.52, -0.58],
    rimIntensity: 3.4,
    sigma: 0.035,
  },
  studio: {
    zenithColor: '#1b212c',
    horizonColor: '#2d3544',
    nadirColor: '#08090c',
    keyColor: '#f5f8ff',
    keyDirection: [-0.52, 0.72, 0.46],
    keyIntensity: 6.8,
    keySize: 4.5,
    warmBounceColor: '#ffd1a3',
    warmBounceDirection: [0.7, 0.25, 0.5],
    warmBounceIntensity: 3.0,
    rimColor: '#8db9f2',
    rimDirection: [0.48, 0.58, -0.66],
    rimIntensity: 3.6,
    sigma: 0.04,
  },
};

function addSoftboxCard(
  envScene: THREE.Scene,
  direction: [number, number, number],
  color: THREE.ColorRepresentation,
  intensity: number,
  radius: number,
  domeRadius: number,
): void {
  if (intensity <= 0.001) return;
  const dir = new THREE.Vector3(direction[0], direction[1], direction[2]).normalize();

  // Soft outer halo + crisp inner hot core for realistic specular lobe falloff
  const baseColor = new THREE.Color(color);
  const haloColor = baseColor.clone().multiplyScalar(intensity * 0.35);
  const coreColor = baseColor.clone().multiplyScalar(intensity);

  const haloGeo = new THREE.CircleGeometry(radius * 1.9, 24);
  const haloMat = new THREE.MeshBasicMaterial({ color: haloColor, side: THREE.DoubleSide });
  const haloMesh = new THREE.Mesh(haloGeo, haloMat);
  haloMesh.position.copy(dir).multiplyScalar(domeRadius * 0.92);
  haloMesh.lookAt(0, 0, 0);
  envScene.add(haloMesh);

  const coreGeo = new THREE.CircleGeometry(radius, 24);
  const coreMat = new THREE.MeshBasicMaterial({ color: coreColor, side: THREE.DoubleSide });
  const coreMesh = new THREE.Mesh(coreGeo, coreMat);
  coreMesh.position.copy(dir).multiplyScalar(domeRadius * 0.88);
  coreMesh.lookAt(0, 0, 0);
  envScene.add(coreMesh);
}

/**
 * Generates a rich directional studio/nocturnal/dawn/autumn PMREM environment map
 * (vertex-graded sky dome + directional key softbox + warm practical bounce + cool rim
 * card + dark nadir) at 0 KB external asset cost.
 */
export function createProceduralSkyPMREM(
  renderer: THREE.WebGPURenderer,
  disposables: DisposableBag,
  config: ProceduralSkyPMREMConfig = {},
): THREE.Texture {
  const base = SKY_PMREM_PRESETS[config.preset ?? 'nocturnal'];
  const cfg: ResolvedSkyPMREM = {
    zenithColor: config.zenithColor ?? base.zenithColor,
    horizonColor: config.horizonColor ?? base.horizonColor,
    nadirColor: config.nadirColor ?? base.nadirColor,
    keyColor: config.keyColor ?? base.keyColor,
    keyDirection: config.keyDirection ?? base.keyDirection,
    keyIntensity: config.keyIntensity ?? base.keyIntensity,
    keySize: config.keySize ?? base.keySize,
    warmBounceColor: config.warmBounceColor ?? base.warmBounceColor,
    warmBounceDirection: config.warmBounceDirection ?? base.warmBounceDirection,
    warmBounceIntensity: config.warmBounceIntensity ?? base.warmBounceIntensity,
    rimColor: config.rimColor ?? base.rimColor,
    rimDirection: config.rimDirection ?? base.rimDirection,
    rimIntensity: config.rimIntensity ?? base.rimIntensity,
    sigma: config.sigma ?? base.sigma,
  };

  const domeRadius = 20;
  const envScene = new THREE.Scene();

  // Smooth sky-dome sphere with zenith -> horizon -> dark nadir vertex gradient
  const domeGeo = new THREE.SphereGeometry(domeRadius, 32, 24);
  const posAttr = domeGeo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(posAttr.count * 3);
  const zenith = new THREE.Color(cfg.zenithColor);
  const horizon = new THREE.Color(cfg.horizonColor);
  const nadir = new THREE.Color(cfg.nadirColor);
  const tmp = new THREE.Color();

  for (let i = 0; i < posAttr.count; i += 1) {
    const ny = posAttr.getY(i) / domeRadius;
    if (ny >= 0) {
      const t = Math.pow(Math.min(1, ny), 0.58);
      tmp.copy(horizon).lerp(zenith, t);
    } else {
      const t = Math.pow(Math.min(1, -ny), 0.45);
      tmp.copy(horizon).lerp(nadir, t);
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  domeGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const domeMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.BackSide,
  });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  // Directional specular light cards for crisp metallic/water/wet-asphalt highlights
  addSoftboxCard(
    envScene,
    cfg.keyDirection,
    cfg.keyColor,
    cfg.keyIntensity,
    cfg.keySize,
    domeRadius,
  );
  addSoftboxCard(
    envScene,
    cfg.warmBounceDirection,
    cfg.warmBounceColor,
    cfg.warmBounceIntensity,
    cfg.keySize * 0.9,
    domeRadius,
  );
  addSoftboxCard(
    envScene,
    cfg.rimDirection,
    cfg.rimColor,
    cfg.rimIntensity,
    cfg.keySize * 1.15,
    domeRadius,
  );

  const pmrem = new THREE.PMREMGenerator(renderer);
  try {
    const envTarget = pmrem.fromScene(envScene, cfg.sigma);
    disposables.track(envTarget);
    return envTarget.texture;
  } finally {
    disposeObject3D(envScene);
    pmrem.dispose();
  }
}

export interface AtmosphericBackdropOptions {
  /** Normalized screen-space center `[x, y]` of the radial glow (default `[0.5, 0.48]`). */
  center?: [number, number];
  /** Radial falloff radius in normalized screen units (default `0.92`). */
  radius?: number;
  /** Radial vignette curve exponent (default `1.15`). */
  exponent?: number;
  /** Anti-banding filmic micro-dither amplitude in 8-bit LSB units (default `1.4`). */
  ditherStrength?: number;
}

export interface AtmosphericBackdropHandle {
  readonly node: THREE.Node<'vec3'>;
  readonly innerColor: THREE.UniformNode<'color'>;
  readonly outerColor: THREE.UniformNode<'color'>;
  setColors: (inner: THREE.ColorRepresentation, outer: THREE.ColorRepresentation) => void;
}

function isColorUniformNode(
  value: THREE.ColorRepresentation | THREE.UniformNode<'color'>,
): value is THREE.UniformNode<'color'> {
  return typeof value === 'object' && value !== null && 'isUniformNode' in value;
}

/**
 * Creates a smooth screen-space radial vignette backdrop node for `scene.backgroundNode`
 * with subtle Jimenez interleaved-gradient filmic micro-dither to prevent 8-bit color banding.
 * Accepts either static hex/Color values or live `THREE.UniformNode<'color'>` uniforms.
 */
export function createAtmosphericBackdropNode(
  innerHex: THREE.ColorRepresentation | THREE.UniformNode<'color'>,
  outerHex: THREE.ColorRepresentation | THREE.UniformNode<'color'>,
  options: AtmosphericBackdropOptions = {},
): THREE.Node<'vec3'> {
  const cx = options.center?.[0] ?? 0.5;
  const cy = options.center?.[1] ?? 0.48;
  const radius = Math.max(0.2, options.radius ?? 0.92);
  const exponent = Math.max(0.25, options.exponent ?? 1.15);
  const ditherAmp = (options.ditherStrength ?? 1.4) / 255.0;

  const innerNode = isColorUniformNode(innerHex) ? innerHex : uniform(new THREE.Color(innerHex));
  const outerNode = isColorUniformNode(outerHex) ? outerHex : uniform(new THREE.Color(outerHex));

  // Gentle widescreen-balanced elliptical radial falloff from screen center
  const delta = vec2(screenUV.x.sub(cx).mul(1.12), screenUV.y.sub(cy));
  const radial = clamp(length(delta).div(float(radius)), float(0), float(1));
  const vignette = pow(smoothstep(float(0.0), float(1.0), radial), float(exponent));

  // Jimenez 2014 Interleaved Gradient Noise micro-dither (eliminates dark 8-bit banding)
  const ign = fract(
    float(52.9829189).mul(fract(dot(screenCoordinate, vec2(0.06711056, 0.00583715)))),
  );
  const dither = ign.sub(0.5).mul(ditherAmp);

  return max(mix(innerNode, outerNode, vignette).add(vec3(dither, dither, dither)), vec3(0, 0, 0));
}

/**
 * Mutable companion to `createAtmosphericBackdropNode` that exposes live `innerColor` and
 * `outerColor` uniforms so scenes can smoothly crossfade backdrops across lighting moods.
 */
export function createAtmosphericBackdrop(
  innerHex: THREE.ColorRepresentation,
  outerHex: THREE.ColorRepresentation,
  options: AtmosphericBackdropOptions = {},
): AtmosphericBackdropHandle {
  const innerColor = uniform(new THREE.Color(innerHex));
  const outerColor = uniform(new THREE.Color(outerHex));
  const node = createAtmosphericBackdropNode(innerColor, outerColor, options);

  return {
    node,
    innerColor,
    outerColor,
    setColors(inner, outer) {
      innerColor.value.set(inner);
      outerColor.value.set(outer);
    },
  };
}

export interface VolumetricLightShaftConfig {
  /** Beam length in meters extending from local origin along `-Y` (default `8`). */
  length?: number;
  /** Radius at beam apex / light emitter in meters (default `0.22`). */
  topRadius?: number;
  /** Radius at far end of beam in meters (default `2.2`). */
  bottomRadius?: number;
  /** `'cone'` for smooth lighthouse/spotlight cones or `'sheets'` for crossed volumetric sun rays. */
  shape?: 'cone' | 'sheets';
  /** Number of crossed angular planes when `shape === 'sheets'` (default `5`). */
  sheetCount?: number;
  /** Beam tint color (default `'#ffd9a3'`). */
  color?: THREE.ColorRepresentation;
  /** Overall additive luminance intensity (default `0.34`). */
  intensity?: number;
  /** Fresnel angular edge-fade exponent (default `2.2`). */
  fresnelPower?: number;
  /** Axial decay exponent along the beam length (default `1.55`). */
  axialFade?: number;
  /** Animated atmospheric dust wisp spatial scale (default `1.25`). */
  noiseScale?: number;
  /** Wisp drift speed along the beam (default `0.24`). */
  noiseSpeed?: number;
  /** Wisp contrast strength `0..1` (default `0.48`). */
  noiseStrength?: number;
  /** Cylinder radial segments for `'cone'` shape (default `32`). */
  radialSegments?: number;
}

export interface VolumetricLightShaftHandle {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicNodeMaterial;
  readonly uniforms: {
    readonly time: THREE.UniformNode<'float'>;
    readonly color: THREE.UniformNode<'color'>;
    readonly intensity: THREE.UniformNode<'float'>;
    readonly noiseStrength: THREE.UniformNode<'float'>;
  };
  update: (elapsed: number) => void;
  setIntensity: (value: number) => void;
  setColor: (color: THREE.ColorRepresentation) => void;
  /** Positions the shaft apex at `origin` and aims the beam cleanly toward `target`. */
  aimAt: (
    origin: THREE.Vector3 | readonly [number, number, number],
    target: THREE.Vector3 | readonly [number, number, number],
  ) => void;
}

function buildCrossedSheetsGeometry(
  lengthMeters: number,
  topRadius: number,
  bottomRadius: number,
  sheetCount: number,
): THREE.BufferGeometry {
  const count = Math.max(2, Math.floor(sheetCount));
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const nx = -s;
    const nz = c;
    const base = i * 4;

    // 0: top-left, 1: top-right, 2: bottom-left, 3: bottom-right
    positions.push(
      -topRadius * c,
      0,
      -topRadius * s,
      topRadius * c,
      0,
      topRadius * s,
      -bottomRadius * c,
      -lengthMeters,
      -bottomRadius * s,
      bottomRadius * c,
      -lengthMeters,
      bottomRadius * s,
    );
    for (let v = 0; v < 4; v += 1) {
      normals.push(nx, 0, nz);
    }
    uvs.push(0, 1, 1, 1, 0, 0, 1, 0);
    indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

const LOCAL_DOWN = new THREE.Vector3(0, -1, 0);

/**
 * Creates a TSL NodeMaterial volumetric light shaft / God ray / searchlight cone with
 * smooth Fresnel angular attenuation, soft apex & far axial fade, animated atmospheric
 * dust wisps, additive blending, and `depthWrite: false`.
 */
export function createVolumetricLightShafts(
  disposables: DisposableBag,
  config: VolumetricLightShaftConfig = {},
): VolumetricLightShaftHandle {
  const lengthMeters = config.length ?? 8;
  const topRadius = config.topRadius ?? 0.22;
  const bottomRadius = config.bottomRadius ?? 2.2;
  const shape = config.shape ?? 'cone';
  const fresnelPower = config.fresnelPower ?? 2.2;
  const axialFade = config.axialFade ?? 1.55;
  const noiseScale = config.noiseScale ?? 1.25;
  const noiseSpeed = config.noiseSpeed ?? 0.24;

  let geometry: THREE.BufferGeometry;
  if (shape === 'sheets') {
    geometry = buildCrossedSheetsGeometry(
      lengthMeters,
      topRadius,
      bottomRadius,
      config.sheetCount ?? 5,
    );
  } else {
    geometry = new THREE.CylinderGeometry(
      topRadius,
      bottomRadius,
      lengthMeters,
      config.radialSegments ?? 32,
      1,
      true,
    );
    // Anchor apex at local origin (0, 0, 0) so beam extends downward along -Y
    geometry.translate(0, -lengthMeters * 0.5, 0);
  }
  disposables.track(geometry);

  const uTime = uniform(0);
  const uColor = uniform(new THREE.Color(config.color ?? '#ffd9a3'));
  const uIntensity = uniform(config.intensity ?? 0.34);
  const uNoiseStrength = uniform(config.noiseStrength ?? 0.48);

  const material = disposables.track(
    new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }),
  );

  const vUv = uv();
  // uv.y = 1 at apex, 0 at far base
  const apexSoft = smoothstep(float(1.0), float(0.86), vUv.y);
  const farSoft = pow(clamp(vUv.y, float(0), float(1)), float(axialFade));
  const axialMask = apexSoft.mul(farSoft);

  // Smooth Fresnel edge dissolve so cone/sheet boundaries never look hard-edged
  const viewDir = normalize(positionView.negate());
  const facing = abs(dot(normalize(normalView), viewDir));
  const angularMask = pow(clamp(facing, float(0), float(1)), float(fresnelPower));

  // For crossed sheets, also taper horizontally toward left/right edges of each sheet
  const sheetEdgeMask =
    shape === 'sheets'
      ? smoothstep(
          float(0.0),
          float(0.42),
          float(0.5)
            .sub(abs(vUv.x.sub(0.5)))
            .mul(2.0),
        )
      : float(1.0);

  // Drifting 3D world-space dust wisps
  const wp = positionWorld;
  const wispSample = vec3(
    wp.x.mul(noiseScale).add(uTime.mul(noiseSpeed * 0.45)),
    wp.y.mul(noiseScale * 0.65).add(uTime.mul(noiseSpeed)),
    wp.z.mul(noiseScale).sub(uTime.mul(noiseSpeed * 0.35)),
  );
  const wispNoise = mx_fractal_noise_float(wispSample, 3, 2.0, 0.5).mul(0.5).add(0.5);
  const wispMod = mix(
    float(1.0),
    clamp(wispNoise.mul(1.35), float(0.18), float(1.35)),
    uNoiseStrength,
  );

  const alpha = clamp(
    axialMask.mul(angularMask).mul(sheetEdgeMask).mul(wispMod).mul(uIntensity),
    float(0),
    float(1),
  );

  material.colorNode = uColor.mul(alpha);
  material.opacityNode = alpha;

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 12;

  const tmpOrigin = new THREE.Vector3();
  const tmpTarget = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();

  return {
    mesh,
    material,
    uniforms: {
      time: uTime,
      color: uColor,
      intensity: uIntensity,
      noiseStrength: uNoiseStrength,
    },
    update(elapsed: number) {
      uTime.value = elapsed;
    },
    setIntensity(value: number) {
      uIntensity.value = value;
    },
    setColor(color: THREE.ColorRepresentation) {
      uColor.value.set(color);
    },
    aimAt(origin, target) {
      if (origin instanceof THREE.Vector3) {
        tmpOrigin.copy(origin);
      } else {
        tmpOrigin.set(origin[0], origin[1], origin[2]);
      }
      if (target instanceof THREE.Vector3) {
        tmpTarget.copy(target);
      } else {
        tmpTarget.set(target[0], target[1], target[2]);
      }
      mesh.position.copy(tmpOrigin);
      tmpDir.subVectors(tmpTarget, tmpOrigin);
      if (tmpDir.lengthSq() > 1e-6) {
        tmpDir.normalize();
        mesh.quaternion.setFromUnitVectors(LOCAL_DOWN, tmpDir);
      }
    },
  };
}

export interface VolumetricMistCloudConfig {
  /** Cloud volume bounding box `[width, height, depth]` in meters (default `[5, 1.8, 5]`). */
  size?: [number, number, number];
  /** Number of layered billowed cards merged into 1 draw call (default `14`). */
  layers?: number;
  /** Ambient mist base tint (default `'#7b95b5'`). */
  color?: THREE.ColorRepresentation;
  /** Internal light-scattering color for moonlight / fire glow / lightning (default `'#ff9c54'`). */
  scatterColor?: THREE.ColorRepresentation;
  /** Internal scattering brightness (default `0.38`). */
  scatterIntensity?: number;
  /** World-space origin of internal scattering light (default `[0, 1.5, 0]`). */
  scatterOrigin?: [number, number, number];
  /** Distance falloff radius for internal scattering in meters (default `4.5`). */
  scatterRadius?: number;
  /** Peak cloud opacity (default `0.22`). */
  opacity?: number;
  /** Billowing 3D noise spatial scale (default `0.72`). */
  noiseScale?: number;
  /** Mist drift velocity `[x, y, z]` in m/s (default `[0.16, 0.08, 0.1]`). */
  drift?: [number, number, number];
  /** Blending mode (default `THREE.NormalBlending`). */
  blending?: THREE.Blending;
}

export interface VolumetricMistCloudHandle {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicNodeMaterial;
  readonly uniforms: {
    readonly time: THREE.UniformNode<'float'>;
    readonly color: THREE.UniformNode<'color'>;
    readonly scatterColor: THREE.UniformNode<'color'>;
    readonly scatterIntensity: THREE.UniformNode<'float'>;
    readonly scatterOrigin: THREE.UniformNode<'vec3'>;
    readonly opacity: THREE.UniformNode<'float'>;
  };
  update: (elapsed: number) => void;
  setScatterFlash: (
    intensity: number,
    color?: THREE.ColorRepresentation,
    origin?: readonly [number, number, number],
  ) => void;
}

function buildLayeredMistGeometry(
  size: [number, number, number],
  layers: number,
): THREE.BufferGeometry {
  const [w, h, d] = size;
  const count = Math.max(4, Math.floor(layers));
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const q = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const v = new THREE.Vector3();

  for (let i = 0; i < count; i += 1) {
    const t = count > 1 ? i / (count - 1) : 0.5;
    // Mix mostly horizontal strata with gently tilted cross-billows so 360° orbits look lush
    const isCross = i % 3 === 2;
    const hw = w * (0.44 + 0.12 * Math.sin(i * 2.13));
    const hd = d * (0.44 + 0.12 * Math.cos(i * 1.71));
    const yOff = (t - 0.5) * h;
    const xJitter = Math.sin(i * 3.7) * w * 0.08;
    const zJitter = Math.cos(i * 2.9) * d * 0.08;

    if (isCross) {
      euler.set(
        (Math.sin(i * 1.9) * 0.42 + 0.35) * (i % 2 === 0 ? 1 : -1),
        (i / count) * Math.PI * 2,
        Math.cos(i * 1.3) * 0.25,
      );
    } else {
      euler.set(Math.sin(i * 1.7) * 0.14, (i / count) * Math.PI * 1.3, Math.cos(i * 2.3) * 0.14);
    }
    q.setFromEuler(euler);

    const corners: [number, number, number][] = [
      [-hw, 0, -hd],
      [hw, 0, -hd],
      [-hw, 0, hd],
      [hw, 0, hd],
    ];
    const base = i * 4;
    for (const [cx, cy, cz] of corners) {
      v.set(cx, cy, cz).applyQuaternion(q);
      positions.push(v.x + xJitter, v.y + yOff, v.z + zJitter);
    }
    uvs.push(0, 0, 1, 0, 0, 1, 1, 1);
    indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a layered billowed 3D volumetric mist/smoke/cloud mass with smooth radial edge
 * falloff, drifting fractal density, and a live internal scattering uniform (for moonlight,
 * firelight, or artillery/lightning flashes).
 */
export function createVolumetricMistCloud(
  disposables: DisposableBag,
  config: VolumetricMistCloudConfig = {},
): VolumetricMistCloudHandle {
  const size = config.size ?? [5, 1.8, 5];
  const layers = config.layers ?? 14;
  const noiseScale = config.noiseScale ?? 0.72;
  const drift = config.drift ?? [0.16, 0.08, 0.1];
  const scatterRadius = Math.max(0.25, config.scatterRadius ?? 4.5);

  const geometry = disposables.track(buildLayeredMistGeometry(size, layers));

  const uTime = uniform(0);
  const uColor = uniform(new THREE.Color(config.color ?? '#7b95b5'));
  const uScatterColor = uniform(new THREE.Color(config.scatterColor ?? '#ff9c54'));
  const uScatterIntensity = uniform(config.scatterIntensity ?? 0.38);
  const uScatterOrigin = uniform(
    new THREE.Vector3(
      config.scatterOrigin?.[0] ?? 0,
      config.scatterOrigin?.[1] ?? 1.5,
      config.scatterOrigin?.[2] ?? 0,
    ),
  );
  const uOpacity = uniform(config.opacity ?? 0.22);

  const material = disposables.track(
    new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: config.blending ?? THREE.NormalBlending,
      side: THREE.DoubleSide,
    }),
  );

  const vUv = uv();
  const radialDist = length(vUv.sub(0.5));
  const radialMask = float(1.0).sub(smoothstep(float(0.14), float(0.49), radialDist));

  const wp = positionWorld;
  const driftOffset = vec3(uTime.mul(drift[0]), uTime.mul(drift[1]), uTime.mul(drift[2]));
  const n1 = mx_fractal_noise_float(wp.mul(noiseScale).sub(driftOffset), 3, 2.05, 0.5)
    .mul(0.5)
    .add(0.5);
  const n2 = mx_fractal_noise_float(
    wp.mul(noiseScale * 1.85).add(driftOffset.mul(0.6)),
    2,
    2.1,
    0.5,
  )
    .mul(0.5)
    .add(0.5);
  const billow = smoothstep(float(0.24), float(0.84), n1.mul(0.72).add(n2.mul(0.28)));

  // Internal light scattering from moonlight, fire glow, or flash origin
  const scatterDist = length(wp.sub(uScatterOrigin));
  const scatterAtten = exp(scatterDist.negate().div(float(scatterRadius)));
  const scatterTerm = scatterAtten.mul(uScatterIntensity).mul(mix(float(0.55), float(1.3), n2));

  const finalColor = uColor
    .mul(mix(float(0.72), float(1.12), n1))
    .add(uScatterColor.mul(scatterTerm));
  const alpha = clamp(radialMask.mul(billow).mul(uOpacity), float(0), float(0.95));

  material.colorNode = finalColor;
  material.opacityNode = alpha;

  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 10;

  return {
    mesh,
    material,
    uniforms: {
      time: uTime,
      color: uColor,
      scatterColor: uScatterColor,
      scatterIntensity: uScatterIntensity,
      scatterOrigin: uScatterOrigin,
      opacity: uOpacity,
    },
    update(elapsed: number) {
      uTime.value = elapsed;
    },
    setScatterFlash(intensity, color, origin) {
      uScatterIntensity.value = intensity;
      if (color !== undefined) {
        uScatterColor.value.set(color);
      }
      if (origin !== undefined) {
        uScatterOrigin.value.set(origin[0], origin[1], origin[2]);
      }
    },
  };
}
