import type { ParamRecord, Vec2Value } from '@engine/core/inspector';
import { SoundscapeController } from '@engine/core/soundscape';
import type { ViewportControlStore } from '@engine/core/viewport-controls';
import { loadCompressedGLB, loadPBRTextureSet } from '@engine/three/assetLoader';
import { createAtmosphericBackdrop, createProceduralSkyPMREM } from '@engine/three/atmosphere';
import { proceduralBumpNormal } from '@engine/three/proceduralBump';
import {
  computeResponsiveFov,
  type ThreeWebGPUContext,
  type ThreeWebGPUController,
} from '@engine/three/ThreeWebGPUViewport';
import {
  createAquariumSideWalls,
  createFastVoronoi2DCausticsNode,
  createUnderwaterGodRays,
} from '@engine/three/volumetricWater';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import {
  abs,
  attribute,
  cameraFar,
  cameraNear,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  Fn,
  float,
  hash,
  instancedArray,
  instanceIndex,
  length,
  linearDepth,
  max,
  min,
  mix,
  mx_fractal_noise_float,
  mx_worley_noise_vec2,
  normalize,
  normalWorld,
  pass,
  positionLocal,
  positionWorld,
  pow,
  reflector,
  screenUV,
  sin,
  smoothstep,
  sqrt,
  step,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  viewportDepthTexture,
  viewportSharedTexture,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import {
  buildCutawayGeologicalDetails,
  buildFerrySignpostAndTools,
  buildHeroBoatAndAngler,
  buildNightHeronBird,
  buildRiverbedGravelScatter,
  buildScatteredBankScreeAndIceRim,
  buildShorelineSedgeTufts,
  buildSwimmingRiverFish,
  createBoundedCoveWaterGeometry,
  createSculptedSlabTerrainGeometry,
  createSlabCutawaySkirtGeometry,
  getWaterPerimeterPaths,
  type NightHeronRig,
  type RiverFishRig,
  type ShudderableSpruceTree,
  SLAB_CENTER_Z,
  SLAB_HALF_X,
  SLAB_HALF_Z,
  type SpruceTreeSpec,
  sampleTerrainHeight,
  slabSignedDistance,
  WATER_Y,
} from './geometry';
import {
  createBambooCulmPBR,
  createCottageWindowTex,
  createFerrySignboardTex,
  createLanternPaperTex,
  createPineBarkPBR,
  createSnowMicroPBR,
  createStrawCloakPBR,
  createWovenBambooPBR,
} from './textures';

export type RiverMoodId = 'moonlit-night' | 'indigo-twilight' | 'xuan-mist' | 'winter-dawn';

export interface SnowyRiverParams extends ParamRecord {
  mood: RiverMoodId;
  snowSpeed: number;
  windBias: Vec2Value;
  mistDensity: number;
  lanternGlow: number;
  snowCoverage: number;
  autoDrift: boolean;
}

export const SNOW_PARTICLE_COUNT = 8_192;

export const DEFAULT_SNOWY_RIVER_PARAMS: SnowyRiverParams = {
  mood: 'moonlit-night',
  snowSpeed: 1.0,
  windBias: { x: 0.14, y: -0.05 },
  mistDensity: 0.72,
  lanternGlow: 1.35,
  snowCoverage: 1.0,
  autoDrift: false,
};

interface MoodPalette {
  label: string;
  bgInner: THREE.Color;
  bgOuter: THREE.Color;
  keyColor: THREE.Color;
  keyIntensity: number;
  rimColor: THREE.Color;
  rimIntensity: number;
  fillColor: THREE.Color;
  fillGround: THREE.Color;
  fillIntensity: number;
  envIntensity: number;
  snowTint: THREE.Color;
  lanternColor: THREE.Color;
  lanternBoost: number;
  waterShallow: THREE.Color;
  waterDeep: THREE.Color;
  waterTint: THREE.Color;
  reflectionGain: number;
  exposure: number;
}

export const MOOD_ORDER: readonly RiverMoodId[] = [
  'moonlit-night',
  'indigo-twilight',
  'xuan-mist',
  'winter-dawn',
];

const MOOD_PALETTES: Record<RiverMoodId, MoodPalette> = {
  'moonlit-night': {
    label: 'Moonlit Cove',
    // Rich Quarry-Pool / Storm-Slate studio backdrop cleanly separating pine needles, dangling roots & crystal glass water!
    bgInner: new THREE.Color('#233a4a'),
    bgOuter: new THREE.Color('#101d28'),
    keyColor: new THREE.Color('#cfe4ff'),
    keyIntensity: 2.38,
    rimColor: new THREE.Color('#86b8f0'),
    rimIntensity: 0.92,
    fillColor: new THREE.Color('#5a80a8'),
    fillGround: new THREE.Color('#142430'),
    fillIntensity: 0.58,
    envIntensity: 0.36,
    snowTint: new THREE.Color('#dae7f5'),
    lanternColor: new THREE.Color('#ffa23c'),
    lanternBoost: 1.55,
    waterShallow: new THREE.Color('#188a82'),
    waterDeep: new THREE.Color('#041c24'),
    waterTint: new THREE.Color('#0e3a48'),
    reflectionGain: 1.06,
    exposure: 1.04,
  },
  'indigo-twilight': {
    label: 'Indigo Twilight',
    bgInner: new THREE.Color('#1b2b42'),
    bgOuter: new THREE.Color('#0b1220'),
    keyColor: new THREE.Color('#b6d2f2'),
    keyIntensity: 1.85,
    rimColor: new THREE.Color('#7ca6db'),
    rimIntensity: 0.72,
    fillColor: new THREE.Color('#526f96'),
    fillGround: new THREE.Color('#0c1320'),
    fillIntensity: 0.36,
    envIntensity: 0.28,
    snowTint: new THREE.Color('#d2deeb'),
    lanternColor: new THREE.Color('#ffa23c'),
    lanternBoost: 1.25,
    waterShallow: new THREE.Color('#1a6478'),
    waterDeep: new THREE.Color('#051628'),
    waterTint: new THREE.Color('#0f304a'),
    reflectionGain: 1.06,
    exposure: 1.04,
  },
  'xuan-mist': {
    label: 'Xuan-Paper Dawn',
    bgInner: new THREE.Color('#dae1e8'),
    bgOuter: new THREE.Color('#a6b4c2'),
    keyColor: new THREE.Color('#eef2f6'),
    keyIntensity: 1.95,
    rimColor: new THREE.Color('#b8c8d9'),
    rimIntensity: 0.58,
    fillColor: new THREE.Color('#cfd8e0'),
    fillGround: new THREE.Color('#4a545c'),
    fillIntensity: 0.68,
    envIntensity: 0.36,
    snowTint: new THREE.Color('#edf1f5'),
    lanternColor: new THREE.Color('#f4832b'),
    lanternBoost: 0.95,
    waterShallow: new THREE.Color('#2c7d86'),
    waterDeep: new THREE.Color('#0b2430'),
    waterTint: new THREE.Color('#1d4454'),
    reflectionGain: 0.96,
    exposure: 0.94,
  },
  'winter-dawn': {
    label: 'Winter Dawn',
    bgInner: new THREE.Color('#26202e'),
    bgOuter: new THREE.Color('#0f0f19'),
    keyColor: new THREE.Color('#f5c99f'),
    keyIntensity: 1.9,
    rimColor: new THREE.Color('#7aa2d0'),
    rimIntensity: 0.72,
    fillColor: new THREE.Color('#8a776d'),
    fillGround: new THREE.Color('#12131d'),
    fillIntensity: 0.36,
    envIntensity: 0.26,
    snowTint: new THREE.Color('#eadcd0'),
    lanternColor: new THREE.Color('#ff9a36'),
    lanternBoost: 1.15,
    waterShallow: new THREE.Color('#247682'),
    waterDeep: new THREE.Color('#071a28'),
    waterTint: new THREE.Color('#183648'),
    reflectionGain: 1.04,
    exposure: 1.02,
  },
};

export interface CameraShotSpec {
  id: number;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
  drift?: boolean;
}

export const CAMERA_SHOTS: readonly CameraShotSpec[] = [
  {
    id: 1,
    label: 'Isometric Vignette',
    // 26° telephoto pseudo-isometric framing showcasing BOTH tall pine spires + warm cottage AND the lone panda angler + skiff co-hero!
    position: [20.8, 17.2, 25.2],
    target: [0.12, 0.12, 1.54],
    drift: false,
  },
  {
    id: 2,
    label: 'Skiff & Crystal Cove',
    // Tight macro 3/4 showcasing clinker skiff, panda angler, hull waterline ripples, underwater caustics & snow-capped jetty!
    position: [7.35, 3.62, 9.15],
    target: [1.88, -0.05, 2.22],
    drift: false,
  },
  {
    id: 3,
    label: 'Cottage & Pines',
    // Intimate 3/4 framing snowy cottage, glowing lattice windows, snow-capped jetty, full pine spires & skiff profile!
    position: [4.6, 7.1, 14.4],
    target: [-1.25, 1.0, -0.35],
    drift: false,
  },
  {
    id: 4,
    label: 'Overhead Miniature',
    // High bird's-eye isometric miniature diorama view with generous margin around pine tops AND bottom glass water corner!
    position: [15.4, 33.2, 21.2],
    target: [-0.06, 0.0, 1.48],
    drift: false,
  },
];

export interface SnowyRiverSceneHandle {
  controller: ThreeWebGPUController;
  setShot: (shotId: number) => void;
  cycleMood: () => RiverMoodId;
  setMood: (mood: RiverMoodId) => void;
  triggerRipple: (x?: number, z?: number, strength?: number) => void;
  pulseLantern: () => void;
  triggerTreeSnowfall: (treeIdx?: number) => void;
  launchHeron: () => void;
  setWaterEnabled: (enabled: boolean) => void;
  setParticlesVisible: (visible: boolean) => void;
  getWaterFill: () => number;
  getActiveShot: () => number;
}

export async function createSnowyRiverScene(
  ctx: ThreeWebGPUContext,
  params: SnowyRiverParams,
  viewportControls?: ViewportControlStore,
): Promise<SnowyRiverSceneHandle> {
  const { scene, camera, canvas, renderer, disposables, setTelemetryExtra } = ctx;

  // Razor-sharp 4096px soft PCF shadows & cinematic ACES tone mapping
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = MOOD_PALETTES[params.mood].exposure;

  // Directional moonlit procedural studio PMREM (superior highlight modeling vs flat RoomEnvironment!)
  const skyEnvTex = createProceduralSkyPMREM(renderer, disposables, {
    preset: 'moonlit',
    keyDirection: [-0.52, 0.76, 0.4],
    warmBounceColor: '#ffa147',
    warmBounceDirection: [0.55, 0.14, 0.52],
    warmBounceIntensity: 3.6,
    rimColor: '#6b9ee8',
    rimDirection: [0.62, 0.44, -0.66],
    rimIntensity: 3.2,
  });
  scene.environment = skyEnvTex;
  scene.environmentIntensity = MOOD_PALETTES[params.mood].envIntensity;
  disposables.add(() => {
    scene.environment = null;
  });

  // Live smoothly interpolated mood palette + moonlit winter indigo-slate radial atmospheric backdrop!
  let targetMood: RiverMoodId = params.mood;
  const initPal = MOOD_PALETTES[targetMood];
  const activePalette = {
    bgInner: initPal.bgInner.clone(),
    bgOuter: initPal.bgOuter.clone(),
    keyColor: initPal.keyColor.clone(),
    keyIntensity: initPal.keyIntensity,
    rimColor: initPal.rimColor.clone(),
    rimIntensity: initPal.rimIntensity,
    fillColor: initPal.fillColor.clone(),
    fillGround: initPal.fillGround.clone(),
    fillIntensity: initPal.fillIntensity,
    envIntensity: initPal.envIntensity,
    snowTint: initPal.snowTint.clone(),
    lanternColor: initPal.lanternColor.clone(),
    lanternBoost: initPal.lanternBoost,
    waterShallow: initPal.waterShallow.clone(),
    waterDeep: initPal.waterDeep.clone(),
    waterTint: initPal.waterTint.clone(),
    reflectionGain: initPal.reflectionGain,
    exposure: initPal.exposure,
  };

  const backdrop = createAtmosphericBackdrop(activePalette.bgInner, activePalette.bgOuter, {
    center: [0.5, 0.46],
    radius: 0.96,
    exponent: 1.18,
  });
  scene.background = null;
  scene.backgroundNode = backdrop.node;
  scene.fog = null;

  // Progressive loading of Blender 5.3 sculpted Draco GLB + 5 crisp 1024px WebP PBR texture sets!
  viewportControls?.setLoadingProgress(0.06);
  disposables.add(() => {
    viewportControls?.setLoadingProgress(null);
  });

  let glbProgress = 0;
  let texDone = 0;
  const updateProgress = () => {
    const ratio = Math.min(0.98, 0.06 + glbProgress * 0.5 + (texDone / 7) * 0.42);
    viewportControls?.setLoadingProgress(ratio);
  };

  const loadTexTracked = async (
    subPath: string,
    repeat: [number, number] = [1, 1],
    flipY = false,
    hasArm = true,
    clampEdge = false,
  ) => {
    const res = await loadPBRTextureSet(
      `/assets/three-snowy-river/textures/${subPath}`,
      disposables,
      {
        repeat,
        hasArm,
        flipY,
        wrapS: clampEdge ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping,
        wrapT: clampEdge ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping,
      },
    );
    texDone += 1;
    updateProgress();
    return res;
  };

  const [
    glbAsset,
    graniteWebP,
    cedarWebP,
    clayTileWebP,
    soilWebP,
    riverbedWebP,
    pineBoughWebP,
    fernFrondWebP,
  ] = await Promise.all([
    loadCompressedGLB('/assets/three-snowy-river/scene.glb', disposables, (r) => {
      glbProgress = r;
      updateProgress();
    }),
    loadTexTracked('granite', [1, 1], false, true, false),
    loadTexTracked('cedar', [1, 1], false, true, false),
    loadTexTracked('clay-tile', [1, 1], false, true, false),
    loadTexTracked('soil', [1, 1], false, true, false),
    loadTexTracked('riverbed', [1, 1], false, true, false),
    loadTexTracked('pine_bough', [1, 1], false, false, true),
    loadTexTracked('fern_frond', [1, 1], false, false, true),
  ]);
  viewportControls?.setLoadingProgress(null);

  // Narrow 26° telephoto pseudo-isometric camera lens (auto-widened on portrait viewports)!
  camera.fov = computeResponsiveFov(26, camera.aspect);
  camera.near = 0.2;
  camera.far = 160;
  camera.updateProjectionMatrix();

  const initialShot: CameraShotSpec = CAMERA_SHOTS[0] ?? {
    id: 1,
    label: 'Isometric Vignette',
    position: [18.4, 15.8, 22.4],
    target: [-0.05, 0.45, 1.45],
  };
  camera.position.set(...initialShot.position);
  camera.lookAt(...initialShot.target);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.055;
  controls.target.set(...initialShot.target);
  controls.minDistance = 4.6;
  controls.maxDistance = 44.0;
  controls.minPolarAngle = 0.18;
  controls.maxPolarAngle = Math.PI * 0.482;
  controls.enablePan = true;
  controls.panSpeed = 0.55;
  controls.update();
  disposables.track(controls);

  let activeShotId = 1;
  let transitionActive = false;
  const desiredCamPos = new THREE.Vector3(...initialShot.position);
  const desiredTarget = new THREE.Vector3(...initialShot.target);
  let cinemaDriftEnabled = params.autoDrift;
  let cinemaOrbitAngle = Math.atan2(
    initialShot.position[0] - initialShot.target[0],
    initialShot.position[2] - initialShot.target[2],
  );

  const onUserControlStart = () => {
    transitionActive = false;
    cinemaDriftEnabled = false;
  };
  controls.addEventListener('start', onUserControlStart);

  // =========================================================================
  // Shared Live TSL Uniforms
  // =========================================================================
  const uTime = uniform(0);
  const uDt = uniform(0.016);
  const uSnowTint = uniform(activePalette.snowTint.clone());
  const uSnowCoverage = uniform(params.snowCoverage);
  const uMistDensity = uniform(params.mistDensity);
  const uSnowSpeed = uniform(params.snowSpeed);
  const uLanternColor = uniform(activePalette.lanternColor.clone());
  const uLanternPos = uniform(new THREE.Vector3(0.7, 0.78, 0.85));
  const uPierLanternPos = uniform(new THREE.Vector3(-1.05, 1.32, 0.52));
  const uCottageLightPos = uniform(new THREE.Vector3(-3.35, 1.05, -1.22));
  const uLanternStrength = uniform(params.lanternGlow * activePalette.lanternBoost);
  const uWaterShallow = uniform(activePalette.waterShallow.clone());
  const uWaterDeep = uniform(activePalette.waterDeep.clone());
  const uWaterTint = uniform(activePalette.waterTint.clone());
  const uReflectionGain = uniform(activePalette.reflectionGain);
  const uWindVec = uniform(
    new THREE.Vector3(params.windBias.x * 1.35, -0.58, params.windBias.y * 1.35),
  );
  const uFloatPos = uniform(new THREE.Vector2(4.2, 3.65));
  const uBoatCenter = uniform(new THREE.Vector2(2.05, 1.85));
  const uWaterLevel = uniform(WATER_Y);
  const uWaterFill = uniform(1.0);
  const uWetHighWater = uniform(WATER_Y + 0.24);
  const uWaterSurge = uniform(0.0);
  const uBobberActive = uniform(1.0);
  const uBoatInWater = uniform(1.0);

  const ripple0 = uniform(new THREE.Vector4(4.2, 3.65, -20, 0));
  const ripple1 = uniform(new THREE.Vector4(0, 0, -20, 0));
  const ripple2 = uniform(new THREE.Vector4(0, 0, -20, 0));
  const ripple3 = uniform(new THREE.Vector4(0, 0, -20, 0));
  const rippleUniforms = [ripple0, ripple1, ripple2, ripple3] as const;
  let rippleCursor = 0;

  // 3 dedicated fine capillary micro-ripple slots for rising underwater bubble pops
  const bubbleRipple0 = uniform(new THREE.Vector4(0, 0, -20, 0));
  const bubbleRipple1 = uniform(new THREE.Vector4(0, 0, -20, 0));
  const bubbleRipple2 = uniform(new THREE.Vector4(0, 0, -20, 0));
  const bubbleRippleUniforms = [bubbleRipple0, bubbleRipple1, bubbleRipple2] as const;
  let bubbleRippleCursor = 0;

  // =========================================================================
  // Tight 4096×4096 Isometric Shadow Rig + Cool Moonlight Key & Rim
  // =========================================================================
  const hemiLight = new THREE.HemisphereLight(
    activePalette.fillColor,
    activePalette.fillGround,
    activePalette.fillIntensity,
  );
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(activePalette.keyColor, activePalette.keyIntensity);
  keyLight.position.set(-7.5, 12.6, 7.2);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1536, 1536);
  keyLight.shadow.camera.near = 2.0;
  keyLight.shadow.camera.far = 34.0;
  keyLight.shadow.camera.left = -8.6;
  keyLight.shadow.camera.right = 8.6;
  keyLight.shadow.camera.top = 8.6;
  keyLight.shadow.camera.bottom = -8.6;
  keyLight.shadow.bias = -0.00025;
  keyLight.shadow.normalBias = 0.016;
  scene.add(keyLight);

  // Crisp cool moonlight rim light separating the snowy back-ridge pines from pure #000000 black void
  const rimLight = new THREE.DirectionalLight(activePalette.rimColor, activePalette.rimIntensity);
  rimLight.position.set(8.5, 7.2, -9.5);
  scene.add(rimLight);

  // Dedicated low-angle geological cutaway fill lights so the O/A/B/C soil horizons,
  // cobbles, 300 dangling pale roots & fractured bedrock read richly from Shot 1 AND low side-orbit angles!
  const geoFrontFill = new THREE.DirectionalLight('#b2c8dc', 1.48);
  geoFrontFill.position.set(11.5, -2.4, 10.5);
  scene.add(geoFrontFill);
  const geoSideFill = new THREE.DirectionalLight('#9ab2c8', 1.02);
  geoSideFill.position.set(-10.5, -2.2, 8.5);
  scene.add(geoSideFill);

  // =========================================================================
  // Complementary Procedural Accent Textures (paired with 1024px WebP PBR sets!)
  // =========================================================================
  const snowMicroPBR = createSnowMicroPBR(disposables);
  const bambooWeavePBR = createWovenBambooPBR(disposables);
  const strawPBR = createStrawCloakPBR(disposables);
  const barkPBR = createPineBarkPBR(disposables);
  const bambooCulmPBR = createBambooCulmPBR(disposables);
  const lanternTex = createLanternPaperTex(disposables);
  const cottageWindowTex = createCottageWindowTex(disposables);
  const ferrySignTex = createFerrySignboardTex(disposables);

  // Fast 2D cellular Voronoi (F2 - F1) optical caustic filigree — razor-sharp Quarry Pool filaments @ 60 fps!
  const createFastCausticFiligree = (
    wp: THREE.Node<'vec3'>,
    nw: THREE.Node<'vec3'>,
    waterLevelNode: THREE.Node<'float'>,
    scale = 2.05,
    maxDepth = 2.35,
    verticalFloor = 0.06,
  ) =>
    createFastVoronoi2DCausticsNode(uTime, wp, waterLevelNode, {
      scale,
      speed: 0.68,
      surfaceFade: 0.05,
      maxDepth,
      sharpness: 5.4,
      lightDir: [-0.38, 0.88, 0.28],
      normalNode: nw,
      verticalFloor,
    });

  // World-space triplanar helper for zero-seam rock & cutaway soil shading
  const sampleTriplanar = (
    tex: THREE.Texture,
    wp: typeof positionWorld,
    nw: THREE.Node<'vec3'>,
    scale: number,
  ) => {
    const blend = pow(abs(nw), vec3(4.0, 4.0, 4.0));
    const w = blend.div(blend.x.add(blend.y).add(blend.z).add(0.0001));
    const tx = texture(tex, vec2(wp.z, wp.y).mul(scale)).rgb;
    const ty = texture(tex, vec2(wp.x, wp.z).mul(scale)).rgb;
    const tz = texture(tex, vec2(wp.x, wp.y).mul(scale)).rgb;
    return tx.mul(w.x).add(ty.mul(w.y)).add(tz.mul(w.z));
  };

  // =========================================================================
  // 1. Floating Organic Cutaway Ground Slab (Snow + Footsteps + Optical Caustics Riverbed + Soil Strata)
  // =========================================================================
  const slabTerrainGeo = disposables.track(createSculptedSlabTerrainGeometry());
  const slabTerrainMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      roughness: 0.85,
      metalness: 0.02,
    }),
  );
  {
    const wp = positionWorld;
    const nw = normalize(normalWorld);
    const footstepAttr = attribute('aFootstep', 'float');

    const snowTex = texture(snowMicroPBR.map, vec2(wp.x, wp.z).mul(0.55)).rgb;
    const mudRockTex = sampleTriplanar(riverbedWebP.map, wp, nw, 0.95);
    const gravelGrainTex = sampleTriplanar(graniteWebP.map, wp, nw, 2.45);
    const gravelFineTex = texture(graniteWebP.map, vec2(wp.x, wp.z).mul(5.8)).rgb;
    const nDrift = mx_fractal_noise_float(wp.mul(0.72), 2, 2.05, 0.5).mul(0.5).add(0.5);
    const nSlush = mx_fractal_noise_float(wp.mul(2.8), 2, 2.1, 0.52).mul(0.5).add(0.5);
    const nCrystal = sin(wp.x.mul(29.0).add(wp.z.mul(17.0)))
      .mul(cos(wp.z.mul(31.0).sub(wp.x.mul(23.0))))
      .mul(0.5)
      .add(0.5);

    // Crisp 2D Voronoi river cobble mosaic + high-frequency granite gravel micro-grain (fast @ 60 fps!)
    const cobbleVor = mx_worley_noise_vec2(vec2(wp.x.mul(6.4), wp.z.mul(6.4)), 0.94);
    const cobbleF1 = sqrt(max(cobbleVor.x, float(0.0)));
    const cobbleEdge = max(sqrt(max(cobbleVor.y, float(0.0))).sub(cobbleF1), float(0.0));
    const cobbleCrack = smoothstep(float(0.02), float(0.15), cobbleEdge);
    const cobbleDome = clamp(float(1.0).sub(cobbleF1.mul(1.15)), float(0.0), float(1.0));
    const fineGrainLum = clamp(
      dot(gravelFineTex, vec3(0.33, 0.34, 0.33)).mul(1.65),
      float(0),
      float(1),
    );

    // Per-cell mineral stone tint variation (dark basalt, slate grey, mossy stone, pale granite flecks)
    const pebbleCellTone = sin(wp.x.mul(9.4).add(wp.z.mul(7.1)))
      .mul(cos(wp.z.mul(10.8).sub(wp.x.mul(6.3))))
      .mul(0.5)
      .add(0.5);
    const gravelCreviceAO = mix(
      float(0.22),
      float(1.0),
      cobbleCrack.mul(0.78).add(fineGrainLum.mul(0.22)),
    );
    const gravelHeight = cobbleDome.mul(0.68).add(fineGrainLum.mul(0.32));

    // Subtle powdery snow with view-dependent diamond crystal micro-glints + subsurface cool-blue shadow depth
    // + warm indirect multi-bounce GI tint around the glowing cottage lattice windows, pier stone lantern & boat lantern!
    const viewDirT = normalize(cameraPosition.sub(wp));
    const snowSparkleSeed = sin(wp.x.mul(52.0).add(viewDirT.x.mul(8.0)).add(wp.z.mul(37.0)))
      .mul(cos(wp.z.mul(47.0).sub(viewDirT.z.mul(7.0)).sub(wp.x.mul(29.0))))
      .mul(0.5)
      .add(0.5);
    const diamondGlint = smoothstep(float(0.88), float(0.98), snowSparkleSeed).mul(0.45);
    const subBlue = vec3(0.76, 0.86, 1.04);
    const giCottage = exp(length(wp.sub(uCottageLightPos)).mul(-0.62));
    const giPier = exp(length(wp.sub(uPierLanternPos)).mul(-0.68));
    const giBoat = exp(length(wp.sub(uLanternPos)).mul(-0.58));
    const snowWarmGI = uLanternColor
      .mul(giCottage.mul(0.28).add(giPier.mul(0.26)).add(giBoat.mul(0.16)))
      .mul(uLanternStrength);
    const snowCol = snowTex
      .mul(
        mix(uSnowTint.rgb.mul(subBlue), uSnowTint.rgb, smoothstep(float(0.25), float(0.82), nw.y)),
      )
      .mul(mix(float(0.92), float(1.06), nCrystal))
      .add(vec3(0.88, 0.94, 1.0).mul(diamondGlint))
      .add(snowWarmGI);

    // Dark wet rocky gravel & frozen slush transition right along the cove waterline & inside carved bootprints!
    const slushCol = gravelGrainTex
      .mul(vec3(0.42, 0.37, 0.33))
      .mul(mix(float(0.58), float(1.18), pebbleCellTone))
      .mul(gravelCreviceAO);

    // Razor-sharp 2D cellular Voronoi (F2 - F1) optical caustics coupled live to `uWaterLevel`!
    const bedCaustics = createFastCausticFiligree(wp, nw, uWaterLevel.sub(0.015), 2.05, 2.35, 0.06);
    const waterVisMask = smoothstep(float(0.02), float(0.18), uWaterFill);
    const bedDepth = max(uWaterLevel.sub(wp.y), float(0));
    const bedTrans = exp(bedDepth.negate().div(float(2.2)));
    const bedLantern1 = exp(length(wp.sub(uLanternPos)).mul(-0.54));
    const bedLantern2 = exp(length(wp.sub(uPierLanternPos)).mul(-0.58));
    const lanternPool = clamp(
      bedLantern1.mul(1.08).add(bedLantern2.mul(0.88)),
      float(0),
      float(1.25),
    );
    // Moonlit quarry-cove illumination pool reaching cleanly across the whole cutaway basin!
    const moonPool = exp(length(vec2(wp.x.sub(0.35), wp.z.sub(2.4))).mul(-0.18))
      .mul(0.76)
      .add(0.28);
    const bedWarm = uLanternColor
      .mul(bedLantern1.mul(0.44).add(bedLantern2.mul(0.34)))
      .mul(uLanternStrength);

    // Rich stony Quarry-Pool riverbed substrate: faceted river gravel, dark basalt hollows, granite pebbles & algae crevices!
    const slateGravel = gravelGrainTex.mul(vec3(0.24, 0.31, 0.33));
    const warmCobble = gravelGrainTex.mul(vec3(0.36, 0.33, 0.27));
    const darkBasalt = mudRockTex.mul(vec3(0.1, 0.17, 0.18));
    const mossyPocket = mudRockTex.mul(vec3(0.09, 0.22, 0.14));
    const stoneColorMix = mix(
      mix(darkBasalt, slateGravel, smoothstep(float(0.24), float(0.72), pebbleCellTone)),
      warmCobble,
      smoothstep(float(0.55), float(0.88), nDrift).mul(0.65),
    );
    const bedSubstrate = mix(
      stoneColorMix,
      mossyPocket,
      smoothstep(float(0.52), float(0.84), nSlush).mul(0.42),
    )
      .mul(gravelCreviceAO)
      .mul(mix(float(0.76), float(1.24), gravelHeight));
    const bedBase = mix(bedSubstrate.mul(0.52), bedSubstrate.mul(1.18), bedTrans);

    // Exposed riverbed cobbles/gravel darken richly glossy when freshly uncovered (`uWetHighWater`), then dry gently!
    const wetBedMask = smoothstep(uWetHighWater.add(0.08), uWetHighWater.sub(0.2), wp.y);
    const exposedRiverbedCol = mix(bedSubstrate.mul(1.42), bedSubstrate.mul(0.54), wetBedMask).add(
      bedWarm.mul(0.36),
    );

    // Albedo-modulated crisp Quarry-Pool Voronoi caustic filaments (bright aqua-emerald + warm lantern gold!)
    const causticTint = mix(
      vec3(0.42, 0.98, 0.92),
      uLanternColor.mul(1.2),
      clamp(lanternPool.mul(0.66), float(0), float(0.76)),
    );
    const bedAlbedoBounce = clamp(
      dot(bedSubstrate, vec3(0.3, 0.45, 0.25))
        .mul(2.9)
        .add(0.32),
      float(0.28),
      float(1.2),
    );
    const causticEnergy = moonPool
      .add(lanternPool.mul(0.72))
      .mul(0.92)
      .mul(bedAlbedoBounce)
      .mul(waterVisMask);
    const submergedCol = bedBase
      .add(bedWarm.mul(0.26))
      .add(bedCaustics.mul(causticTint).mul(causticEnergy));

    const snowLine = smoothstep(
      float(WATER_Y + 0.04),
      float(WATER_Y + 0.26),
      wp.y.add(nSlush.sub(0.5).mul(0.08)).add(uSnowCoverage.sub(1.0).mul(0.08)),
    );
    const steepRockMask = float(1.0).sub(smoothstep(float(0.66), float(0.84), nw.y));
    const landSnowMask = clamp(
      snowLine.mul(float(1.0).sub(steepRockMask.mul(0.72))),
      float(0),
      float(1),
    );

    // Compacted dark wet mud/slush pressed cleanly into the recessed snow footsteps!
    const footDarken = smoothstep(float(0.18), float(0.75), footstepAttr);
    // Unmistakable darkened wet bank band hugging `uWetHighWater` (~24 cm above live waterline!)
    const wetBankBand = smoothstep(uWetHighWater.add(0.06), uWetHighWater.sub(0.16), wp.y).mul(
      float(1.0).sub(landSnowMask.mul(0.78)),
    );
    const bankCol = mix(slushCol, snowCol, landSnowMask);
    const wetDarkenedBank = mix(bankCol, bankCol.mul(0.48), wetBankBand.mul(0.72));
    const withFootsteps = mix(wetDarkenedBank, slushCol.mul(0.72), footDarken.mul(0.88));
    // Subtle outer-edge diorama chiaroscuro vignette so far slab corners soften into nocturnal shadow!
    const edgeVig = smoothstep(
      float(1.22),
      float(0.62),
      length(
        vec2(wp.x.div(float(SLAB_HALF_X)), wp.z.sub(float(SLAB_CENTER_Z)).div(float(SLAB_HALF_Z))),
      ),
    );
    const moodyBank = withFootsteps.mul(mix(float(0.66), float(1.0), edgeVig));
    const aboveStaticShore = smoothstep(float(WATER_Y + 0.01), float(WATER_Y + 0.16), wp.y);
    const liveSubmerged = smoothstep(uWaterLevel.add(0.03), uWaterLevel.sub(0.03), wp.y).mul(
      waterVisMask,
    );
    const dryOrExposedBed = mix(exposedRiverbedCol, moodyBank, aboveStaticShore);
    const terrainWithWater = mix(dryOrExposedBed, submergedCol, liveSubmerged);

    // Delicate shoreline meniscus collar hugging the rising/falling waterline (lively during surge, subtle when calm!)
    const foamBandW = float(0.026).add(uWaterSurge.mul(0.032));
    const shoreMeniscus = exp(pow(wp.y.sub(uWaterLevel).div(foamBandW), float(2.0)).negate())
      .mul(smoothstep(float(0.36), float(0.78), nSlush))
      .mul(float(0.24).add(uWaterSurge.mul(0.48)))
      .mul(waterVisMask);
    slabTerrainMat.colorNode = mix(terrainWithWater, vec3(0.82, 0.94, 0.96), shoreMeniscus);

    // Crisp organic pebble/gravel relief on riverbed & wet bank (0.034) fading to delicate powdery snow (0.005)!
    const grainLum = clamp(
      dot(gravelGrainTex, vec3(0.33, 0.34, 0.33)).mul(1.8),
      float(0),
      float(1),
    );
    const bedBump = gravelHeight.mul(0.58).add(grainLum.mul(0.24)).add(nSlush.mul(0.18));
    const snowBump = nDrift.mul(0.48).add(nSlush.mul(0.36)).add(grainLum.mul(0.16));
    const terrainBump = mix(bedBump, snowBump, landSnowMask.mul(aboveStaticShore));
    slabTerrainMat.normalNode = proceduralBumpNormal(
      terrainBump,
      mix(float(0.034), float(0.005), landSnowMask.mul(aboveStaticShore)),
    );

    // Matte submerged stony riverbed (0.86), unmistakable glossy wet exposed pebbles & shoreline rock (0.16-0.30)
    // drying smoothly toward 0.78, and tactile matte snow with micro-crystal sparkles!
    const crystalGlint = smoothstep(float(0.84), float(0.95), nCrystal);
    const snowRough = mix(float(0.86), float(0.26), crystalGlint.mul(0.65));
    const wetShoreRough = mix(float(0.18), float(0.34), nSlush);
    const aboveWaterRough = mix(
      mix(wetShoreRough, snowRough, landSnowMask),
      float(0.36),
      footDarken.mul(0.75),
    );
    const exposedBedRough = mix(
      float(0.78),
      mix(float(0.15), float(0.32), pebbleCellTone),
      wetBedMask,
    );
    const dryRough = mix(exposedBedRough, aboveWaterRough, aboveStaticShore);
    slabTerrainMat.roughnessNode = mix(dryRough, float(0.88), liveSubmerged);
  }

  const slabTerrainMesh = new THREE.Mesh(slabTerrainGeo, slabTerrainMat);
  slabTerrainMesh.receiveShadow = true;
  slabTerrainMesh.castShadow = false;
  scene.add(slabTerrainMesh);

  // Substantial (~1.52m–1.85m) Geological Soil-Horizon Cross-Section Block (1024px WebP soil + granite strata!)
  const cutawaySkirtGeo = disposables.track(createSlabCutawaySkirtGeometry());
  const cutawaySkirtMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      roughness: 0.9,
      metalness: 0.03,
    }),
  );
  {
    const wp = positionWorld;
    const nw = normalize(normalWorld);
    const soilTex = sampleTriplanar(soilWebP.map, wp, nw, 0.85);
    const rockTex = sampleTriplanar(graniteWebP.map, wp, nw, 1.15);

    // Wavy non-uniform natural geological horizon warping
    const warpMacro = mx_fractal_noise_float(
      vec3(wp.x.mul(0.48), wp.y.mul(0.35), wp.z.mul(0.48)),
      3,
      2.05,
      0.5,
    ).mul(0.26);
    const warpFine = mx_fractal_noise_float(wp.mul(1.85), 3, 2.1, 0.5).mul(0.08);
    const nGrain = mx_fractal_noise_float(wp.mul(7.2), 3, 2.15, 0.52).mul(0.5).add(0.5);
    const yEff = wp.y.add(warpMacro).add(warpFine);

    // Fine sedimentary clay & pebble bedding planes across 5 distinct alpine geological horizons
    const sedBand = sin(yEff.mul(22.0).add(nGrain.mul(1.6)))
      .mul(0.5)
      .add(0.5);
    const nPebble = mx_fractal_noise_float(wp.mul(15.5), 3, 2.2, 0.54).mul(0.5).add(0.5);

    // Layer 1 (O-Horizon): dark frozen forest humus / damp woodland peat right below the snow crust
    const humusCol = soilTex.mul(vec3(0.38, 0.28, 0.21)).mul(mix(float(0.76), float(1.12), nGrain));
    // Layer 2 (A-Horizon): rich reddish-umber root-bearing topsoil loam
    const topsoilCol = soilTex
      .mul(vec3(0.72, 0.49, 0.34))
      .mul(mix(float(0.82), float(1.14), nGrain));
    // Layer 3 (B-Horizon): warm ochre-tan alluvial clay & fine silt with crisp sedimentary striations
    const ochreClayCol = soilTex
      .mul(vec3(1.06, 0.84, 0.58))
      .mul(mix(float(0.82), float(1.18), sedBand));
    // Layer 4 (C1-Horizon): pale grey-buff glacial cobble-gravel till & mineral grit
    const glacialTillCol = mix(soilTex, rockTex, float(0.62))
      .mul(vec3(0.76, 0.72, 0.65))
      .mul(mix(float(0.74), float(1.24), smoothstep(float(0.28), float(0.78), nPebble)));
    // Layer 5 (C2-Horizon): deep dark fractured alpine slate / granite bedrock tapering to underside
    const bedrockCol = rockTex
      .mul(vec3(0.36, 0.41, 0.48))
      .mul(mix(float(0.68), float(1.22), nGrain));

    const l2Mask = smoothstep(float(-0.04), float(-0.18), yEff);
    const l3Mask = smoothstep(float(-0.34), float(-0.48), yEff);
    const l4Mask = smoothstep(float(-0.68), float(-0.84), yEff);
    const l5Mask = smoothstep(float(-1.06), float(-1.24), yEff);

    // Subtle dark bedding-seam lines at each geological horizon transition for unmistakable crisp layering
    const seam12 = exp(pow(yEff.add(0.11), float(2)).mul(-180.0));
    const seam23 = exp(pow(yEff.add(0.41), float(2)).mul(-160.0));
    const seam34 = exp(pow(yEff.add(0.76), float(2)).mul(-140.0));
    const seam45 = exp(pow(yEff.add(1.15), float(2)).mul(-120.0));
    const horizonSeamAO = float(1.0).sub(
      clamp(seam12.add(seam23).add(seam34).add(seam45).mul(0.28), float(0), float(0.32)),
    );

    let strataCol = mix(humusCol, topsoilCol, l2Mask);
    strataCol = mix(strataCol, ochreClayCol, l3Mask);
    strataCol = mix(strataCol, glacialTillCol, l4Mask);
    strataCol = mix(strataCol, bedrockCol, l5Mask);
    strataCol = strataCol.mul(horizonSeamAO);

    // Crisp frosted snow crust overhanging right along the upper riverbank lip
    const topFrost = smoothstep(float(WATER_Y + 0.08), float(WATER_Y + 0.22), wp.y).mul(
      smoothstep(float(0.18), float(0.72), nw.y),
    );
    cutawaySkirtMat.colorNode = mix(strataCol, uSnowTint.mul(0.86), topFrost.mul(0.72));

    const soilLum = clamp(dot(soilTex, vec3(0.35, 0.35, 0.3)).mul(2.4), float(0), float(1));
    cutawaySkirtMat.normalNode = proceduralBumpNormal(
      soilLum.mul(0.46).add(nGrain.mul(0.3)).add(nPebble.mul(0.14)).add(sedBand.mul(0.1)),
      mix(float(0.019), float(0.026), l5Mask),
    );
    cutawaySkirtMat.roughnessNode = mix(float(0.94), float(0.72), l5Mask);
  }
  const cutawaySkirtMesh = new THREE.Mesh(cutawaySkirtGeo, cutawaySkirtMat);
  cutawaySkirtMesh.castShadow = false;
  cutawaySkirtMesh.receiveShadow = true;
  scene.add(cutawaySkirtMesh);

  // Water Layer Group (toggled cleanly by the `Water` layer pill inside Studio Inspector!)
  const waterLayerGroup = new THREE.Group();
  scene.add(waterLayerGroup);

  // Shared 3D directional gravity swell evaluator so `waterMesh` (3D vertex waves + fragment normals)
  // AND `aquariumWalls` (cutaway meniscus edge) deform in exact 1:1 lockstep with zero gap!
  const evalCoveSwellHeight = (xz: THREE.Node<'vec2'>): THREE.Node<'float'> => {
    const tS = uTime.mul(0.95);
    const w1 = sin(xz.x.mul(1.66).add(xz.y.mul(0.8)).add(tS.mul(1.45))).mul(0.52);
    const w2 = cos(xz.x.mul(-1.18).add(xz.y.mul(1.85)).sub(tS.mul(1.12))).mul(0.32);
    const w3 = sin(xz.x.mul(3.04).sub(xz.y.mul(2.68)).add(tS.mul(2.15))).mul(0.16);
    return w1
      .add(w2)
      .add(w3)
      .mul(float(0.014).add(uWaterSurge.mul(0.028)));
  };

  // Crystal-clear optical cutaway glass aquarium sidewalls (Quarry Pool / Lighthouse Storm look!)
  const aquariumWalls = createAquariumSideWalls(disposables, {
    paths: getWaterPerimeterPaths(220),
    waterY: WATER_Y,
    bottomY: (x, z) => sampleTerrainHeight(x, z) - 0.025,
    waveAmplitude: 0.014,
    waveFrequency: 1.45,
    waveSpeed: 0.95,
    shallowColor: activePalette.waterShallow,
    deepColor: activePalette.waterDeep,
    meniscusColor: '#bceef2',
    meniscusThickness: 0.008,
    causticColor: '#56c6c8',
    causticIntensity: 0.06,
    opacity: 0.12,
    highlightCorners: true,
  });
  aquariumWalls.mesh.renderOrder = 6;
  // Couple cutaway glass sidewall height dynamically to `uWaterLevel` + shared 3D wave swells,
  // and shade as ultra-clear optical glass cross-section (ZERO bright milky cyan acrylic haze!)
  {
    const wallPos = aquariumWalls.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const wallUvs = aquariumWalls.mesh.geometry.attributes.uv as THREE.BufferAttribute;
    const bottomYs = new Float32Array(wallPos.count);
    for (let i = 0; i < wallPos.count; i += 2) {
      const y0 = wallPos.getY(i);
      const y1 = i + 1 < wallPos.count ? wallPos.getY(i + 1) : y0;
      const bY = wallUvs.getY(i) < 0.5 ? y0 : y1;
      bottomYs[i] = bY;
      if (i + 1 < wallPos.count) bottomYs[i + 1] = bY;
    }
    aquariumWalls.mesh.geometry.setAttribute('aBottomY', new THREE.BufferAttribute(bottomYs, 1));
    const aBotY = attribute('aBottomY', 'float');
    const aCornerD = attribute('aCornerDist', 'float');
    const vUvW = uv();

    const wallWave = evalCoveSwellHeight(vec2(positionLocal.x, positionLocal.z));
    const dynTopY = max(aBotY, uWaterLevel.add(wallWave));
    aquariumWalls.material.positionNode = vec3(
      positionLocal.x,
      mix(aBotY, dynTopY, vUvW.y),
      positionLocal.z,
    );

    const wpW = positionWorld;
    const viewDirW = normalize(cameraPosition.sub(wpW));
    const nwW = normalize(normalWorld);
    const glassNdv = abs(dot(nwW, viewDirW));
    const glassFresnel = pow(float(1.0).sub(clamp(glassNdv, float(0.0), float(1.0))), float(3.0));

    // Detect camera-facing front cutaway walls vs far back-side walls (works from ALL 360° orbits!)
    const outwardXZ = normalize(vec3(wpW.x, float(0.0), wpW.z.sub(float(SLAB_CENTER_Z))));
    const isFrontWall = smoothstep(float(-0.15), float(0.18), dot(outwardXZ, viewDirW));

    // Optical Beer-Lambert emerald-teal tint through the cutaway water cross-section (Quarry Pool crystal glass!)
    // Uses pure alpha-blended optical glass (never a second viewportSharedTexture copy, avoiding r187 WebGPU
    // reflector texture invalidation while keeping submerged cobbles & caustics razor-clear through the walls).
    const depthFrac = clamp(vUvW.y, float(0.0), float(1.0));
    const wallColHeight = max(uWaterLevel.sub(aBotY), float(0.08));
    const distFromTopM = float(1.0).sub(depthFrac).mul(wallColHeight);
    const wallDepthTint = mix(
      uWaterDeep.rgb.mul(0.88),
      uWaterShallow.rgb.mul(0.42),
      pow(depthFrac, float(0.85)),
    );
    const opticalWallBody = wallDepthTint.add(
      uWaterTint.rgb.mul(glassFresnel.mul(0.24).mul(isFrontWall)),
    );

    // Delicate natural optical meniscus rim tracing the undulating 3D waterline (NO harsh wireframe tape!)
    const meniscusCore = float(1.0).sub(smoothstep(float(0.0), float(0.01), distFromTopM));
    const meniscusSub = float(1.0)
      .sub(smoothstep(float(0.0), float(0.032), distFromTopM))
      .mul(0.14);

    // Subtle refractive 90° vertical glass corner highlight (visible on front corner, whisper-soft on back!)
    const cornerLine = float(1.0)
      .sub(smoothstep(float(0.0), float(0.014), aCornerD))
      .mul(smoothstep(float(0.01), float(0.08), depthFrac))
      .mul(mix(float(0.18), float(1.0), isFrontWall));
    const bottomLip = float(1.0)
      .sub(smoothstep(float(0.0), float(0.022), depthFrac))
      .mul(0.08)
      .mul(isFrontWall);

    // Whisper-soft subtle caustic shimmer descending through front cutaway glass
    const wallShim = pow(
      sin(vUvW.x.mul(3.4).add(depthFrac.mul(2.2)).add(uTime.mul(0.85)))
        .mul(cos(vUvW.x.mul(2.1).sub(depthFrac.mul(1.8)).sub(uTime.mul(0.62))))
        .mul(0.5)
        .add(0.5),
      float(3.0),
    )
      .mul(depthFrac)
      .mul(0.09)
      .mul(isFrontWall);

    const meniscusCol = vec3(0.56, 0.86, 0.88);
    const cornerCol = vec3(0.42, 0.78, 0.82);
    const glassBase = opticalWallBody
      .add(uWaterShallow.rgb.mul(wallShim))
      .add(
        meniscusCol.mul(meniscusSub.mul(mix(float(0.32), float(1.0), isFrontWall)).add(bottomLip)),
      );
    const wallColor = mix(
      mix(glassBase, cornerCol, cornerLine.mul(0.38)),
      meniscusCol,
      meniscusCore.mul(mix(float(0.26), float(0.62), isFrontWall)),
    );

    const wallHeightVis = smoothstep(float(0.012), float(0.12), uWaterLevel.sub(aBotY)).mul(
      smoothstep(float(0.004), float(0.05), uWaterFill),
    );
    // Ultra-clear optical glass walls (Quarry Pool crystal clarity: opacity 0.08–0.18 front, 0.04–0.09 back)
    const frontAlpha = clamp(
      mix(float(0.19), float(0.08), depthFrac)
        .add(glassFresnel.mul(0.09))
        .add(meniscusCore.mul(0.36))
        .add(cornerLine.mul(0.24)),
      float(0.0),
      float(0.62),
    );
    const backAlpha = clamp(
      mix(float(0.1), float(0.045), depthFrac).add(meniscusCore.mul(0.18)).add(cornerLine.mul(0.1)),
      float(0.0),
      float(0.3),
    );
    const finalWallAlpha = mix(backAlpha, frontAlpha, isFrontWall).mul(wallHeightVis);

    aquariumWalls.material.colorNode = wallColor;
    aquariumWalls.material.opacityNode = finalWallAlpha;
  }
  waterLayerGroup.add(aquariumWalls.mesh);

  // Subtle restrained underwater volumetric light shafts inside the cold winter cove
  const underwaterGodRays = createUnderwaterGodRays(disposables, {
    bounds: [-4.4, 5.9, 0.8, 7.3],
    topY: WATER_Y - 0.04,
    bottomY: -2.05,
    sheetCount: 7,
    slant: [-0.62, 0.42],
    color: '#62bcc4',
    intensity: 0.028,
  });
  waterLayerGroup.add(underwaterGodRays.mesh);

  // Real 3D embedded alluvial cobbles along the cutaway soil wall
  const cutawayCobbleMat = disposables.track(
    new THREE.MeshStandardMaterial({
      map: graniteWebP.map,
      normalMap: graniteWebP.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      color: '#a8a096',
      roughness: 0.66,
      metalness: 0.04,
    }),
  );
  // Natural damp earthy brown-tan fibrous hanging roots blending organically into cutaway loam!
  const exposedRootMat = disposables.track(
    new THREE.MeshStandardMaterial({
      map: barkPBR.map,
      color: '#7a5f44',
      roughness: 0.9,
      metalness: 0.0,
    }),
  );
  const cutawayGeoDetails = buildCutawayGeologicalDetails(
    cutawayCobbleMat,
    exposedRootMat,
    disposables,
  );
  scene.add(cutawayGeoDetails);

  // =========================================================================
  // 2. FLAGSHIP OPTICAL REFRACTIVE COVE WATER (Quarry Pool / Lighthouse Storm!)
  //    True screen-space refraction (`viewportSharedTexture`) + per-pixel depth
  //    (`viewportDepthTexture` + `aBedY`) + Spectral Beer-Lambert absorption +
  //    Physical Schlick Fresnel (F0=0.02) + 0.72 planar mirror + 3D vertex waves!
  // =========================================================================
  const waterReflection = reflector({ resolutionScale: 0.72, bounces: false });
  disposables.add(() => waterReflection.dispose());

  const waterGeo = disposables.track(createBoundedCoveWaterGeometry(84, 80));
  const waterMat = disposables.track(
    new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
    }),
  );
  {
    // Real 3D vertex wave displacement in local +Z (= world +Y after rotation.x = -PI/2),
    // locked 1:1 with `aquariumWalls` along the entire cutaway perimeter!
    const localWorldXZ = vec2(positionLocal.x, positionLocal.y.negate());
    const vWaveY = evalCoveSwellHeight(localWorldXZ);
    waterMat.positionNode = vec3(positionLocal.x, positionLocal.y, positionLocal.z.add(vWaveY));

    const wp = positionWorld;
    const p2 = vec2(wp.x, wp.z);
    const viewVec = cameraPosition.sub(wp);
    const camDist = length(viewVec);
    const viewDir = normalize(viewVec);
    const aBedY = attribute('aBedY', 'float');

    // Oriented hull footprint distance for authentic boat-in-water wake ripples & meniscus collar!
    // Boat yaw = -0.52 rad -> local +X axis = (cos(-0.52), -sin(-0.52)) = (0.8678, 0.4969)
    const evalHullEllipDist = (pt: THREE.Node<'vec2'>) => {
      const d = pt.sub(uBoatCenter);
      const lx = d.x.mul(0.8678).add(d.y.mul(0.4969));
      const lz = d.x.mul(-0.4969).add(d.y.mul(0.8678));
      return length(vec2(lx.div(1.36), lz.div(0.47)));
    };

    const rippleHeightAt = (pt: THREE.Node<'vec2'>) => {
      // 1. Shared 3D gravity swells (matches vertex displacement & cutaway meniscus)
      const swell = evalCoveSwellHeight(pt);

      // 2. Fast multi-scale directional wind-chop & high-frequency micro-capillary wavelets (~10× faster than 15× 3D fBM!)
      // Irrational wave-vector ratios prevent any visible tiling while catching crisp Quarry-Pool diamond glints!
      const tW = uTime.mul(0.95);
      const chopGain = float(1.0).add(uWaterSurge.mul(1.15));
      const c1 = sin(pt.x.mul(3.45).add(pt.y.mul(2.18)).add(tW.mul(1.55)))
        .mul(cos(pt.y.mul(3.12).sub(pt.x.mul(1.74)).sub(tW.mul(1.22))))
        .mul(0.0095);
      const c2 = sin(pt.x.mul(-5.82).add(pt.y.mul(4.36)).add(tW.mul(2.18))).mul(0.0056);
      const c3 = cos(pt.x.mul(8.64).add(pt.y.mul(6.92)).sub(tW.mul(2.65)).add(c1.mul(28.0)))
        .mul(sin(pt.x.mul(6.42).sub(pt.y.mul(9.18)).add(tW.mul(2.35))))
        .mul(0.0042);
      const c4 = sin(pt.x.mul(15.4).add(pt.y.mul(11.6)).add(tW.mul(3.15)))
        .mul(cos(pt.x.mul(-12.8).add(pt.y.mul(17.2)).sub(tW.mul(2.75))))
        .mul(0.0024);
      const chopSum = c1.add(c2).add(c3).add(c4).mul(chopGain);

      // 3. Lively inflow/drain hydraulic turbulence chop while filling or draining!
      const surgeWave = sin(pt.x.mul(4.8).add(pt.y.mul(4.1)).sub(uTime.mul(5.4)))
        .mul(cos(pt.x.mul(3.3).sub(pt.y.mul(5.4)).add(uTime.mul(4.1))))
        .mul(uWaterSurge)
        .mul(0.024);

      // 4. Delicate concentric ripples radiating from the crimson fishing bobber (suppressed when reeled in!)
      const fDist = length(pt.sub(uFloatPos));
      const fRing = sin(fDist.mul(22.0).sub(uTime.mul(3.2)))
        .mul(exp(fDist.mul(-2.8)))
        .mul(0.026)
        .mul(uBobberActive);

      // 5. Authentic concentric hull-waterline wake ripples seating the clinker skiff physically INTO the water!
      const hEllip = evalHullEllipDist(pt);
      const hOut = max(hEllip.sub(0.96), float(0));
      const hullWake = sin(hOut.mul(19.0).sub(uTime.mul(2.35)))
        .mul(exp(hOut.mul(-2.7)))
        .mul(smoothstep(float(0.82), float(1.02), hEllip))
        .mul(0.021)
        .mul(uBoatInWater);

      // 6. 4 silky click-spawned expanding water ripples
      const evalClick = (rU: (typeof rippleUniforms)[number]) => {
        const rPos = vec2(rU.x, rU.y);
        const age = max(uTime.sub(rU.z), float(0));
        const d = length(pt.sub(rPos));
        const waveFront = age.mul(1.75);
        const band = exp(pow(d.sub(waveFront), float(2)).mul(-2.4));
        const fade = exp(age.mul(-0.74)).mul(rU.w);
        return sin(d.sub(waveFront).mul(11.5)).mul(band).mul(fade).mul(0.085);
      };

      // 7. 3 delicate capillary micro-ripples spawned when rising underwater bubbles pop at the surface
      const evalBubbleRipple = (rU: (typeof bubbleRippleUniforms)[number]) => {
        const rPos = vec2(rU.x, rU.y);
        const age = max(uTime.sub(rU.z), float(0));
        const d = length(pt.sub(rPos));
        const waveFront = age.mul(0.84);
        const band = exp(pow(d.sub(waveFront), float(2)).mul(-16.0));
        const fade = exp(age.mul(-2.1)).mul(rU.w);
        return sin(d.sub(waveFront).mul(26.0)).mul(band).mul(fade).mul(0.024);
      };

      return swell
        .add(chopSum)
        .add(surgeWave)
        .add(fRing)
        .add(hullWake)
        .add(evalClick(ripple0))
        .add(evalClick(ripple1))
        .add(evalClick(ripple2))
        .add(evalClick(ripple3))
        .add(evalBubbleRipple(bubbleRipple0))
        .add(evalBubbleRipple(bubbleRipple1))
        .add(evalBubbleRipple(bubbleRipple2));
    };

    const eps = float(0.022);
    const hC = rippleHeightAt(p2);
    const hX = rippleHeightAt(p2.add(vec2(eps, float(0))));
    const hZ = rippleHeightAt(p2.add(vec2(float(0), eps)));
    const gradX = hX.sub(hC).div(eps);
    const gradZ = hZ.sub(hC).div(eps);

    const nWater = normalize(vec3(gradX.mul(-0.44), float(1.0), gradZ.mul(-0.44)));
    const ndotv = clamp(dot(nWater, viewDir), float(0.03), float(1.0));

    // Exact physical Schlick water Fresnel (IOR = 1.333 -> F0 = 0.02, power 5.0):
    // Steep top-down angles -> ~97% crystal-clear refracted underwater world;
    // Grazing angles -> vivid, crisp planar reflection + nocturnal sky sheen!
    const fresnel = mix(float(0.02), float(0.95), pow(float(1.0).sub(ndotv), float(5.0)));

    // TRUE per-pixel water depth combining hardware depth buffer (`viewportDepthTexture`) with exact `aBedY`!
    // Gives pixel-accurate contact depth for EVERY boulder, submerged rock, piling, boat hull, and koi fish!
    const depthSpan = cameraFar.sub(cameraNear);
    const surfaceLinD = linearDepth();
    const rawSceneD = viewportDepthTexture(screenUV).r;
    const sceneLinD = linearDepth(rawSceneD);
    const hasOpaqueBehind = step(rawSceneD, float(0.999));
    const bufRayDist = max(sceneLinD.sub(surfaceLinD).mul(depthSpan), float(0.0));
    const bedVertDepth = max(uWaterLevel.sub(aBedY), float(0.0));
    const viewYAbs = max(abs(viewDir.y), float(0.24));
    const bufVertDepth = bufRayDist.mul(viewYAbs);
    const trueDepth = mix(bedVertDepth, min(bufVertDepth, bedVertDepth.add(0.45)), hasOpaqueBehind);

    // TRUE screen-space optical refraction (`viewportSharedTexture`) guarded against above-water bleeding!
    const warpAtten = smoothstep(float(4.0), float(40.0), camDist).oneMinus();
    const refractFade = smoothstep(float(0.0), float(0.42), trueDepth);
    const refractStrength = float(0.026).add(uWaterSurge.mul(0.014)).mul(warpAtten);
    const candidateUV = clamp(
      screenUV.add(nWater.xz.mul(refractStrength).mul(refractFade)),
      vec2(0.002, 0.002),
      vec2(0.998, 0.998),
    );
    const refRawD = viewportDepthTexture(candidateUV).r;
    const refLinD = linearDepth(refRawD);
    // Only sample `candidateUV` when the target pixel is strictly deeper than water surface AND inside diorama!
    const refIsValid = step(surfaceLinD.add(0.00004), refLinD).mul(step(refRawD, float(0.999)));
    const safeRefractUV = mix(screenUV, candidateUV, refIsValid);
    const refractedBed = viewportSharedTexture(safeRefractUV).rgb;

    // Optical Beer-Lambert path length at the refracted sample point
    const safeLinD = mix(sceneLinD, refLinD, refIsValid);
    const safeRayDist = max(safeLinD.sub(surfaceLinD).mul(depthSpan), float(0.0));
    const opticalDepth = mix(
      bedVertDepth,
      min(safeRayDist.mul(0.68), bedVertDepth.mul(1.3).add(0.24)),
      hasOpaqueBehind,
    );

    // True spectral Beer-Lambert absorption + rich dark jewel-toned volume inscatter:
    // Red absorbs fastest -> shallow water over cobbles is crystal glass, medium is emerald-jade, deep is midnight-teal!
    const uTurbidity = float(1.48);
    const sigma = vec3(0.48, 0.09, 0.045).mul(uTurbidity);
    const T = exp(sigma.negate().mul(opticalDepth));
    const bodyCol = refractedBed.mul(T).add(uWaterDeep.rgb.mul(vec3(1.0).sub(T)));

    // Crisp 0.72-scale planar mirror reflection warped smoothly by capillary normals
    const reflUvOffset = vec2(gradX, gradZ).mul(0.01).mul(warpAtten);
    waterReflection.uvNode = clamp(
      screenUV.flipX().add(reflUvOffset),
      vec2(0.002, 0.002),
      vec2(0.998, 0.998),
    );
    const reflCol = waterReflection.rgb.mul(uReflectionGain);
    const skySheen = uWaterTint.mul(mix(float(0.08), float(0.45), fresnel));

    // Crisp moonlit specular sparkles dancing across micro-capillary wavelets!
    const moonDirW = normalize(vec3(-7.5, 12.6, 7.2));
    const halfMoonW = normalize(moonDirW.add(viewDir));
    const moonNdotH = max(dot(nWater, halfMoonW), float(0));
    const moonSpecBroad = pow(moonNdotH, float(46.0)).mul(0.28);
    const moonSpecGlint = pow(moonNdotH, float(260.0)).mul(2.15);

    // Contour-accurate shoreline meniscus & delicate lacy foam driven by TRUE per-pixel `trueDepth`!
    // Hugs every single boulder, jetty piling, riverbank contour, and boat hull naturally!
    const foamNoise = mx_fractal_noise_float(
      vec3(wp.x.mul(6.2).add(uTime.mul(0.2)), wp.z.mul(6.2).sub(uTime.mul(0.16)), uTime.mul(0.18)),
      2,
      2.1,
      0.5,
    )
      .mul(0.5)
      .add(0.5);
    const contactBand = float(1.0).sub(
      smoothstep(float(0.008), float(0.11).add(uWaterSurge.mul(0.14)), trueDepth),
    );
    const shoreLace = smoothstep(float(0.42), float(0.78), foamNoise.add(contactBand.mul(0.55)))
      .mul(contactBand)
      .mul(float(0.28).add(uWaterSurge.mul(0.45)));

    // Subtle contact AO + delicate waterline collar hugging the wooden skiff hull footprint!
    const hullEllip = evalHullEllipDist(p2);
    const boatAO = mix(float(1.0), smoothstep(float(0.68), float(1.36), hullEllip), uBoatInWater);
    const hullCollar = exp(pow(hullEllip.sub(1.0).div(0.08), float(2.0)).negate())
      .mul(smoothstep(float(0.36), float(0.76), foamNoise))
      .mul(float(0.32).add(uWaterSurge.mul(0.36)))
      .mul(uBoatInWater);
    const surgeFroth = smoothstep(float(0.58), float(0.88), foamNoise).mul(uWaterSurge).mul(0.24);

    let surfaceCol = mix(bodyCol, reflCol.add(skySheen.mul(0.32)), fresnel)
      .mul(mix(float(0.56), float(1.0), boatAO))
      .add(vec3(0.72, 0.94, 1.0).mul(moonSpecBroad.add(moonSpecGlint)))
      .add(uSnowTint.mul(shoreLace.add(hullCollar).add(surgeFroth)));

    // Dual warm golden practical specular shimmer pools + pinpoint diamond capillary sparkle glints!
    const capillarySparkle = mx_fractal_noise_float(
      vec3(
        p2.x.mul(15.5).add(uTime.mul(0.76)),
        p2.y.mul(15.5).sub(uTime.mul(0.64)),
        uTime.mul(0.4),
      ),
      2,
      2.1,
      0.5,
    )
      .mul(0.5)
      .add(0.5);
    const addLanternShimmer = (lPos: typeof uLanternPos, gain: number) => {
      const toL = lPos.sub(wp);
      const lDist = length(toL);
      const halfL = normalize(normalize(toL).add(viewDir));
      const ndoth = max(dot(nWater, halfL), float(0));
      const sparkleGlint = pow(ndoth, float(260.0)).mul(
        smoothstep(float(0.48), float(0.82), capillarySparkle),
      );
      const tight = pow(ndoth, float(84.0));
      const broad = pow(ndoth, float(22.0));
      const atten = exp(lDist.mul(-0.48));
      return uLanternColor.mul(
        clamp(
          sparkleGlint
            .mul(2.4)
            .add(tight.mul(1.15))
            .add(broad.mul(0.2))
            .mul(atten)
            .mul(uLanternStrength)
            .mul(gain),
          float(0),
          float(1.9),
        ),
      );
    };

    const lanternGlowSum = addLanternShimmer(uLanternPos, 1.0).add(
      addLanternShimmer(uPierLanternPos, 0.72),
    );
    surfaceCol = surfaceCol.add(lanternGlowSum);

    // Whisper-thin refractive glass rim right along the square cutaway perimeter (never stark white wireframe!)
    const edgeProx = smoothstep(
      float(0.0),
      float(0.022),
      float(SLAB_HALF_X)
        .sub(abs(wp.x))
        .min(float(SLAB_HALF_Z).sub(abs(wp.z.sub(float(SLAB_CENTER_Z))))),
    ).oneMinus();
    waterMat.colorNode = mix(surfaceCol, vec3(0.58, 0.88, 0.9), edgeProx.mul(0.14));

    // Zero milky alpha haze: optical refracted water cleanly replaces the unrefracted background (`opacity = 1.0`
    // everywhere deeper than 4.5 cm), feathering smoothly to 0 right at every shoreline/rock/piling contact!
    waterMat.opacityNode = smoothstep(float(0.0), float(0.045), trueDepth).mul(
      smoothstep(float(0.002), float(0.04), uWaterFill),
    );
  }

  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.rotation.x = -Math.PI / 2;
  waterMesh.position.y = WATER_Y;
  waterMesh.renderOrder = 4;
  waterMesh.add(waterReflection.target);
  waterLayerGroup.add(waterMesh);

  // =========================================================================
  // 3. Shared High-Craft Diorama Materials
  // =========================================================================
  const snowPillowMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      normalMap: snowMicroPBR.normalMap,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughness: 0.84,
      metalness: 0.0,
    }),
  );
  {
    const wp = positionWorld;
    const nw = normalize(normalWorld);
    const viewDirS = normalize(cameraPosition.sub(wp));
    const micro = sin(wp.x.mul(18.0).add(wp.z.mul(13.0)))
      .mul(cos(wp.z.mul(19.0).sub(wp.y.mul(15.0))))
      .mul(0.5)
      .add(0.5);
    const sparkle = smoothstep(
      float(0.88),
      float(0.98),
      sin(wp.x.mul(48.0).add(viewDirS.x.mul(9.0)).add(wp.z.mul(33.0)))
        .mul(cos(wp.z.mul(44.0).sub(viewDirS.z.mul(8.0)).sub(wp.x.mul(27.0))))
        .mul(0.5)
        .add(0.5),
    );
    const underTint = smoothstep(float(-0.2), float(0.65), nw.y);
    const sssSnow = mix(uSnowTint.rgb.mul(vec3(0.62, 0.74, 0.94)), uSnowTint.rgb, underTint);
    const giCottage = exp(length(wp.sub(uCottageLightPos)).mul(-0.66));
    const giPier = exp(length(wp.sub(uPierLanternPos)).mul(-0.72));
    const warmBounce = uLanternColor
      .mul(giCottage.mul(0.24).add(giPier.mul(0.22)))
      .mul(uLanternStrength);
    snowPillowMat.colorNode = sssSnow
      .mul(mix(float(0.9), float(1.08), micro))
      .add(vec3(0.9, 0.96, 1.0).mul(sparkle).mul(0.42))
      .add(warmBounce);
    snowPillowMat.roughnessNode = mix(float(0.86), float(0.22), sparkle.mul(0.75));
  }

  const barkMat = disposables.track(
    new THREE.MeshStandardMaterial({
      map: barkPBR.map,
      normalMap: barkPBR.normalMap,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: barkPBR.roughnessMap,
      roughness: 0.84,
      metalness: 0.02,
    }),
  );

  // Photoreal alpha-cutout alpine spruce bough needle material (ZERO cartoon cones, zero heavy 3D fBM overdraw!)
  const spruceEvergreenMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      normalMap: pineBoughWebP.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughness: 0.78,
      metalness: 0.02,
      alphaTest: 0.44,
      side: THREE.DoubleSide,
    }),
  );
  {
    const wp = positionWorld;
    const nw = normalize(normalWorld);
    const viewDirP = normalize(cameraPosition.sub(wp));
    const boughSample = texture(pineBoughWebP.map, uv());
    // Fast spatial variation (eliminates 2-octave 3D noise across 15+ overlapping alpha-cutout layers in Shot 3!)
    const n3 = sin(wp.x.mul(3.2).add(wp.y.mul(2.1)))
      .mul(cos(wp.z.mul(2.9).sub(wp.x.mul(1.7))))
      .mul(0.5)
      .add(0.5);
    // Natural inner-crown depth AO at uv.y = 0 transitioning to moonlit frosted outer needle tips!
    const innerAO = mix(float(0.45), float(1.12), smoothstep(float(0.05), float(0.75), uv().y));
    const frostRim = pow(
      float(1.0).sub(clamp(abs(dot(nw, viewDirP)), float(0), float(1))),
      float(2.4),
    )
      .mul(smoothstep(float(0.32), float(0.92), uv().y))
      .mul(0.28);
    // Warm cottage/lantern foliage bounce on lower pine boughs
    const pineWarmGI = uLanternColor
      .mul(exp(length(wp.sub(uCottageLightPos)).mul(-0.55)).mul(0.22))
      .mul(uLanternStrength);
    spruceEvergreenMat.colorNode = boughSample.rgb
      .mul(innerAO)
      .mul(mix(float(0.84), float(1.18), n3))
      .add(uSnowTint.mul(frostRim))
      .add(pineWarmGI);
    spruceEvergreenMat.opacityNode = boughSample.a;
  }

  // Lush photographic alpha-cutout woodland fern rosettes (Forest Piano close-up fidelity!)
  const shorelineFernMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      normalMap: fernFrondWebP.normalMap,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughness: 0.68,
      metalness: 0.02,
      alphaTest: 0.3,
      side: THREE.DoubleSide,
    }),
  );
  {
    const wp = positionWorld;
    const swayMask = pow(uv().y, float(1.5));
    const breeze = sin(uTime.mul(1.4).add(wp.x.mul(1.8)).add(wp.z.mul(1.5)))
      .mul(0.024)
      .mul(swayMask);
    shorelineFernMat.positionNode = vec3(
      positionLocal.x.add(breeze),
      positionLocal.y,
      positionLocal.z.add(breeze.mul(0.65)),
    );
    const fernSample = texture(fernFrondWebP.map, uv());
    const nVar = mx_fractal_noise_float(wp.mul(4.2), 2, 2.0, 0.5).mul(0.5).add(0.5);
    const tipFrost = smoothstep(float(0.68), float(0.98), uv().y).mul(uSnowCoverage).mul(0.26);
    const warmBounce = uLanternColor
      .mul(
        exp(length(wp.sub(uCottageLightPos)).mul(-0.62))
          .mul(0.18)
          .add(exp(length(wp.sub(uPierLanternPos)).mul(-0.68)).mul(0.18)),
      )
      .mul(uLanternStrength);
    // Deep muted frost-touched winter forest fern palette (never garish spring lime against snow!)
    const winterFern = fernSample.rgb
      .mul(vec3(0.48, 0.62, 0.42))
      .mul(mix(float(0.72), float(1.14), nVar));
    shorelineFernMat.colorNode = mix(winterFern, uSnowTint.mul(0.85), tipFrost).add(warmBounce);
    shorelineFernMat.opacityNode = fernSample.a;
  }

  // Delicate translucent crystal-clear ice TSL shader for cottage & jetty icicles
  // (Fresnel crystal sheen, clear transparent body, soft tip fade — ZERO opaque white spike reflection!)
  const icicleMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      roughness: 0.08,
      metalness: 0.04,
      transparent: true,
      depthWrite: false,
    }),
  );
  {
    const wp = positionWorld;
    const nw = normalize(normalWorld);
    const vd = normalize(cameraPosition.sub(wp));
    const fres = pow(float(1.0).sub(clamp(abs(dot(nw, vd)), float(0), float(1))), float(2.2));
    const tipFade = smoothstep(float(0.05), float(0.65), uv().y);
    icicleMat.colorNode = mix(vec3(0.46, 0.64, 0.78), vec3(0.76, 0.88, 0.96), fres);
    icicleMat.opacityNode = mix(float(0.14), float(0.42), fres).mul(tipFade.mul(0.65).add(0.35));
  }

  // Subtle translucent black-ice skim material hugging flush along rocky shoreline water edges
  const shoreIceMat = disposables.track(
    new THREE.MeshPhysicalMaterial({
      color: '#a8cde0',
      emissive: '#162d3c',
      emissiveIntensity: 0.08,
      roughness: 0.05,
      metalness: 0.02,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    }),
  );

  // Satin antique brass for hexagonal bow lantern finials, collar rings, corner caps & underwater hook
  const antiqueBrassMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#c29b54',
      roughness: 0.28,
      metalness: 0.88,
    }),
  );

  // Matte dark Jiangnan kiln-fired clay roof tiles (黛瓦 — 1024px WebP PBR + baked Blender vertex AO!)
  const clayTileMat = disposables.track(
    new THREE.MeshStandardMaterial({
      map: clayTileWebP.map,
      normalMap: clayTileWebP.normalMap,
      normalScale: new THREE.Vector2(1.35, 1.35),
      roughnessMap: clayTileWebP.armMap,
      aoMap: clayTileWebP.armMap,
      roughness: 0.88,
      metalness: 0.04,
      vertexColors: true,
      side: THREE.DoubleSide,
    }),
  );

  // Warm backlit mulberry paper glow for the riverside cottage Chinese lattice windows (花格木窗)
  const cottageWindowGlowMat = disposables.track(
    new THREE.MeshStandardMaterial({
      map: cottageWindowTex,
      emissiveMap: cottageWindowTex,
      emissive: new THREE.Color('#ff9d3b'),
      emissiveIntensity: 2.35,
      roughness: 0.42,
    }),
  );

  // Weathered timber jetty planks & cottage walls (1024px WebP cedar PBR + damp base patina + drifted snow edges!)
  const pierTimberMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      normalMap: cedarWebP.normalMap,
      normalScale: new THREE.Vector2(1.32, 1.32),
      roughnessMap: cedarWebP.armMap,
      roughness: 0.78,
      metalness: 0.03,
    }),
  );
  {
    const wp = positionWorld;
    const nw = normalize(normalWorld);
    const woodRaw = texture(cedarWebP.map, uv()).rgb.mul(1.12);
    const n3 = mx_fractal_noise_float(wp.mul(3.8), 3, 2.05, 0.5).mul(0.5).add(0.5);
    const nWeather = mx_fractal_noise_float(wp.mul(8.5), 2, 2.1, 0.5).mul(0.5).add(0.5);
    const wood = woodRaw.mul(mix(float(0.84), float(1.14), nWeather));
    // Subtle damp mossy darkening along lower sills & jetty edges close to water/snow
    const dampMoss = smoothstep(float(WATER_Y + 0.52), float(WATER_Y + 0.14), wp.y).mul(
      smoothstep(float(0.45), float(0.82), n3),
    );
    const weatheredWood = mix(wood, vec3(0.08, 0.14, 0.07), dampMoss.mul(0.38));
    // Crisp patches of drifted winter snow clinging along edges & seams of weathered timber planks
    const plankFrost = smoothstep(float(0.78), float(0.95), nw.y)
      .mul(smoothstep(float(0.44), float(0.76), n3))
      .mul(uSnowCoverage)
      .mul(0.76);
    pierTimberMat.colorNode = mix(weatheredWood, uSnowTint, plankFrost);
  }

  // Wet mossy submerged pier pilings (dynamic waterline wetness memory + emerald winter moss + live caustics!)
  const pierPilingMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      normalMap: cedarWebP.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughness: 0.74,
      metalness: 0.04,
    }),
  );
  {
    const wp = positionWorld;
    const wood = texture(cedarWebP.map, uv()).rgb.mul(0.82);
    const nMoss = mx_fractal_noise_float(wp.mul(9.5), 2, 2.0, 0.5).mul(0.5).add(0.5);
    const pilingWaterVis = smoothstep(float(0.02), float(0.18), uWaterFill);
    const wetMask = float(1.0).sub(
      smoothstep(uWetHighWater.sub(0.26), uWetHighWater.add(0.04), wp.y),
    );
    const mossBand = smoothstep(float(WATER_Y - 0.14), float(WATER_Y + 0.06), wp.y)
      .mul(float(1.0).sub(smoothstep(float(WATER_Y + 0.14), float(WATER_Y + 0.28), wp.y)))
      .mul(smoothstep(float(0.42), float(0.78), nMoss));
    const wetWood = mix(wood, wood.mul(0.32), wetMask.mul(0.9));
    const pilingCaustics = createFastCausticFiligree(
      wp,
      normalize(normalWorld),
      uWaterLevel.sub(0.015),
      2.1,
      3.2,
      0.28,
    );
    const pilingFoam = exp(pow(wp.y.sub(uWaterLevel).div(0.032), float(2.0)).negate())
      .mul(smoothstep(float(0.36), float(0.76), nMoss))
      .mul(float(0.28).add(uWaterSurge.mul(0.45)))
      .mul(pilingWaterVis);
    const basePiling = mix(wetWood, vec3(0.08, 0.22, 0.09), mossBand.mul(0.78)).add(
      pilingCaustics
        .mul(vec3(0.42, 0.96, 0.88))
        .mul(0.78)
        .mul(pilingWaterVis),
    );
    pierPilingMat.colorNode = mix(basePiling, vec3(0.82, 0.94, 0.96), pilingFoam);
    pierPilingMat.roughnessNode = mix(float(0.78), float(0.14), wetMask.mul(0.92));
  }

  const carvedGraniteMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      normalMap: graniteWebP.normalMap,
      normalScale: new THREE.Vector2(1.3, 1.3),
      roughnessMap: graniteWebP.armMap,
      roughness: 0.8,
      metalness: 0.04,
    }),
  );
  {
    const wp = positionWorld;
    const nw = normalize(normalWorld);
    const tex = sampleTriplanar(graniteWebP.map, wp, nw, 1.15);
    const n3 = mx_fractal_noise_float(wp.mul(6.0), 2, 2.0, 0.5).mul(0.5).add(0.5);
    const dust = smoothstep(float(0.78), float(0.95), nw.y).mul(n3).mul(0.35).mul(uSnowCoverage);
    carvedGraniteMat.colorNode = mix(tex, uSnowTint, dust);
  }

  const forgedIronMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#22262c',
      roughness: 0.36,
      metalness: 0.86,
    }),
  );

  const ropeHempMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#9c7e52',
      roughness: 0.88,
      metalness: 0.0,
    }),
  );

  const splitWoodMat = disposables.track(
    new THREE.MeshStandardMaterial({
      map: cedarWebP.map,
      normalMap: cedarWebP.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      color: '#a8865c',
      roughness: 0.86,
      metalness: 0.0,
    }),
  );

  // Blender-sculpted undercut granite shoreline boulders (1024px granite WebP UV + hardware normalMap + baked AO + snow caps!)
  const shorelineBoulderMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      normalMap: graniteWebP.normalMap,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughness: 0.76,
      metalness: 0.05,
    }),
  );
  {
    const wp = positionWorld;
    const nw = normalize(normalWorld);
    const vAo = clamp(attribute('color', 'vec3').r, float(0.32), float(1.05));
    const rockTex = texture(graniteWebP.map, uv()).rgb;
    const nMacro = sin(wp.x.mul(2.1).add(wp.z.mul(1.7)))
      .mul(cos(wp.z.mul(2.3).sub(wp.y.mul(1.9))))
      .mul(0.5)
      .add(0.5);
    const nFine = sin(wp.x.mul(7.4).sub(wp.z.mul(6.1)))
      .mul(cos(wp.y.mul(8.2).add(wp.x.mul(4.3))))
      .mul(0.5)
      .add(0.5);
    const cleavageStep = sin(wp.y.mul(24.0).add(nMacro.mul(3.2)))
      .mul(0.5)
      .add(0.5);

    const rockWaterVis = smoothstep(float(0.02), float(0.18), uWaterFill);
    const wetMask = float(1.0).sub(
      smoothstep(uWetHighWater.sub(0.26), uWetHighWater.add(0.06), wp.y),
    );
    const rockCaustics = createFastCausticFiligree(wp, nw, uWaterLevel.sub(0.015), 2.05, 2.3, 0.08);
    const rLanternPool = clamp(
      exp(length(wp.sub(uLanternPos)).mul(-0.56)).add(
        exp(length(wp.sub(uPierLanternPos)).mul(-0.58)),
      ),
      float(0),
      float(1.15),
    );
    const rCausticTint = mix(
      vec3(0.44, 0.94, 0.88),
      uLanternColor.mul(1.16),
      clamp(rLanternPool.mul(0.72), float(0), float(0.8)),
    );
    const rMoonPool = exp(length(vec2(wp.x.sub(0.35), wp.z.sub(2.2))).mul(-0.2))
      .mul(0.7)
      .add(0.24);
    const dryMineral = rockTex.mul(vec3(1.38, 1.32, 1.24));
    // Unmistakable darkened glossy wet granite band (~24 cm above waterline, persisting while draining!)
    const wetRock = mix(dryMineral, dryMineral.mul(vec3(0.2, 0.29, 0.31)), wetMask.mul(0.9)).mul(
      mix(float(0.84), float(1.16), cleavageStep),
    );
    const mossCrevice = smoothstep(float(0.54), float(0.84), nMacro)
      .mul(smoothstep(float(0.22), float(0.78), nw.y))
      .mul(smoothstep(float(WATER_Y - 0.15), float(WATER_Y + 0.45), wp.y));
    const mossedRock = mix(wetRock, vec3(0.12, 0.26, 0.08), mossCrevice.mul(0.58));
    const snowMask = smoothstep(
      float(0.74).sub(uSnowCoverage.mul(0.08)),
      float(0.9),
      nw.y.add(nMacro.sub(0.5).mul(0.22)),
    ).mul(smoothstep(float(WATER_Y + 0.24), float(WATER_Y + 0.48), wp.y));

    const giRock = uLanternColor
      .mul(
        exp(length(wp.sub(uCottageLightPos)).mul(-0.65))
          .mul(0.2)
          .add(exp(length(wp.sub(uPierLanternPos)).mul(-0.7)).mul(0.2)),
      )
      .mul(uLanternStrength);
    const rockFoam = exp(
      pow(wp.y.sub(uWaterLevel).div(float(0.032).add(uWaterSurge.mul(0.03))), float(2.0)).negate(),
    )
      .mul(smoothstep(float(0.34), float(0.76), nFine))
      .mul(float(0.24).add(uWaterSurge.mul(0.45)))
      .mul(rockWaterVis);

    const boulderBaseCol = mix(
      mossedRock,
      uSnowTint,
      clamp(snowMask.mul(0.88), float(0), float(0.9)),
    )
      .mul(vAo)
      .add(
        rockCaustics
          .mul(rCausticTint)
          .mul(rMoonPool.add(rLanternPool.mul(0.7)).mul(0.68))
          .mul(rockWaterVis),
      )
      .add(giRock);
    shorelineBoulderMat.colorNode = mix(boulderBaseCol, vec3(0.82, 0.94, 0.96), rockFoam);
    // Crisp wet glossy sheen in exposed wet memory zone above live waterline; submerged rock is matte wet granite!
    const submergedRockMask = smoothstep(uWaterLevel.add(0.02), uWaterLevel.sub(0.12), wp.y).mul(
      rockWaterVis,
    );
    const rockRoughBase = mix(float(0.8), float(0.16), wetMask.mul(0.92));
    shorelineBoulderMat.roughnessNode = mix(
      mix(rockRoughBase, float(0.86), submergedRockMask),
      float(0.88),
      snowMask,
    );
  }

  // Natural mossy submerged river boulders, cobble shoals, scattered gravel pebbles & worn stone steps!
  // Coupled dynamically to `uWaterLevel` & `uWetHighWater` so drained cobbles glisten darkly then slowly dry!
  const riverbedStoneMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      normalMap: graniteWebP.normalMap,
      normalScale: new THREE.Vector2(1.35, 1.35),
      roughness: 0.84,
      metalness: 0.03,
    }),
  );
  {
    const wp = positionWorld;
    const nw = normalize(normalWorld);
    const vAo = clamp(attribute('color', 'vec3').r, float(0.32), float(1.05));
    const tex = sampleTriplanar(graniteWebP.map, wp, nw, 1.85);
    const stoneVar = sin(wp.x.mul(3.15).add(wp.z.mul(2.45)))
      .mul(cos(wp.z.mul(3.6).sub(wp.x.mul(2.15))))
      .mul(0.5)
      .add(0.5);
    const mossCap = smoothstep(float(0.45), float(0.86), nw.y).mul(
      smoothstep(float(0.52), float(0.8), stoneVar),
    );
    const stoneWaterVis = smoothstep(float(0.02), float(0.18), uWaterFill);
    const caustics = createFastCausticFiligree(wp, nw, uWaterLevel.sub(0.015), 2.1, 2.4, 0.08);
    const subDepth = max(uWaterLevel.sub(wp.y), float(0));
    const depthTrans = exp(subDepth.negate().div(float(2.2)));
    const bLantern1 = exp(length(wp.sub(uLanternPos)).mul(-0.54));
    const bLantern2 = exp(length(wp.sub(uPierLanternPos)).mul(-0.58));
    const lPool = clamp(bLantern1.mul(1.08).add(bLantern2.mul(0.88)), float(0), float(1.25));
    const mPool = exp(length(vec2(wp.x.sub(0.35), wp.z.sub(2.4))).mul(-0.18))
      .mul(0.74)
      .add(0.28);
    const warmPool = uLanternColor
      .mul(bLantern1.mul(0.42).add(bLantern2.mul(0.34)))
      .mul(uLanternStrength);
    const cTint = mix(
      vec3(0.46, 0.96, 0.9),
      uLanternColor.mul(1.16),
      clamp(lPool.mul(0.68), float(0), float(0.78)),
    );
    // Natural stony Quarry-Pool mineral palette: wet slate cobbles, granite flecks & dark algae moss caps!
    const slateCobble = tex.mul(vec3(0.28, 0.36, 0.38));
    const warmGranite = tex.mul(vec3(0.46, 0.42, 0.34));
    const mineralBase = mix(
      slateCobble,
      warmGranite,
      smoothstep(float(0.28), float(0.74), stoneVar),
    );
    const withMoss = mix(mineralBase, vec3(0.09, 0.24, 0.14), mossCap.mul(0.55));
    const liveSub = smoothstep(uWaterLevel.add(0.03), uWaterLevel.sub(0.03), wp.y).mul(
      stoneWaterVis,
    );
    const wetStoneMem = smoothstep(uWetHighWater.add(0.08), uWetHighWater.sub(0.2), wp.y);
    const exposedCobbleCol = mix(withMoss.mul(1.24), withMoss.mul(0.46), wetStoneMem);
    const submergedCobbleCol = mix(withMoss.mul(0.44), withMoss.mul(1.18), depthTrans);
    const stoneFoam = exp(
      pow(wp.y.sub(uWaterLevel).div(float(0.03).add(uWaterSurge.mul(0.03))), float(2.0)).negate(),
    )
      .mul(smoothstep(float(0.36), float(0.76), stoneVar))
      .mul(float(0.24).add(uWaterSurge.mul(0.45)))
      .mul(stoneWaterVis);
    const rockCol = mix(exposedCobbleCol, submergedCobbleCol, liveSub);
    const stoneAlbedoBounce = clamp(
      dot(withMoss, vec3(0.3, 0.45, 0.25))
        .mul(2.5)
        .add(0.32),
      float(0.3),
      float(1.2),
    );
    riverbedStoneMat.colorNode = mix(
      rockCol
        .mul(vAo)
        .add(warmPool.mul(0.3))
        .add(
          caustics
            .mul(cTint)
            .mul(mPool.add(lPool.mul(0.74)).mul(0.72).mul(stoneAlbedoBounce))
            .mul(stoneWaterVis),
        ),
      vec3(0.82, 0.94, 0.96),
      stoneFoam,
    );
    riverbedStoneMat.roughnessNode = mix(
      mix(float(0.78), float(0.14), wetStoneMem),
      float(0.86),
      liveSub,
    );
  }

  // Dense 3D scattered riverbed cobbles & gravel pebbles seated organically across the riverbed & shallow bank!
  const riverbedGravelScatter = buildRiverbedGravelScatter(riverbedStoneMat, disposables);
  scene.add(riverbedGravelScatter);

  // Dark matte carved basalt-granite material for Blender StoneLanternGroup (baked AO + crisp dark roof silhouette!)
  const stoneLanternGraniteMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      normalMap: graniteWebP.normalMap,
      normalScale: new THREE.Vector2(1.4, 1.4),
      roughnessMap: graniteWebP.armMap,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.18,
    }),
  );
  {
    const vAo = clamp(attribute('color', 'vec3').r, float(0.32), float(1.05));
    const tex = texture(graniteWebP.map, uv()).rgb.mul(0.46).mul(vAo);
    stoneLanternGraniteMat.colorNode = tex;
  }

  // Accent slender snow-dusted winter bamboo materials (bound onto Blender WeepingBambooGrove!)
  const bambooCulmMat = disposables.track(
    new THREE.MeshStandardMaterial({
      map: bambooCulmPBR.map,
      normalMap: bambooCulmPBR.normalMap,
      roughnessMap: bambooCulmPBR.roughnessMap,
      roughness: 0.46,
    }),
  );
  const bambooLeafMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({ roughness: 0.58, side: THREE.DoubleSide }),
  );
  {
    const nw = normalize(normalWorld);
    const leafCol = mix(vec3(0.045, 0.115, 0.048), vec3(0.1, 0.2, 0.085), uv().y);
    const frost = smoothstep(float(0.76), float(0.95), nw.y).mul(uSnowCoverage).mul(0.24);
    bambooLeafMat.colorNode = mix(leafCol, uSnowTint, frost);
  }

  // =========================================================================
  // 4. Mount Sculpted Blender 5.3.0 Draco GLB (97,500+ tris, baked hemisphere AO)
  //    & Bind Upgraded 1024px WebP PBR / TSL Shaders + Live Animation Pivots!
  // =========================================================================
  scene.add(glbAsset.scene);

  // Hide GLB SkiffGroup so our Giant Panda Angler + clinker skiff hero rig owns the skiff cleanly with zero overlap
  const glbSkiffUnused = glbAsset.getNode('SkiffGroup');
  if (glbSkiffUnused) {
    glbSkiffUnused.visible = false;
  }

  const bindGlbMesh = (
    name: string,
    mat: THREE.Material,
    castShadow = true,
    receiveShadow = true,
  ) => {
    const obj = glbAsset.getNode(name);
    if (!obj) return;
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.material = mat;
        child.castShadow = castShadow;
        child.receiveShadow = receiveShadow;
      }
    });
  };

  bindGlbMesh('UndercutCliffBoulders', shorelineBoulderMat, true, true);
  bindGlbMesh('DanglingCutawayRoots', exposedRootMat, false, false);
  bindGlbMesh('SubmergedRiverbedStones', riverbedStoneMat, false, true);
  bindGlbMesh('ShorelineFerns', shorelineFernMat, false, true);
  bindGlbMesh('Bamboo_Culms', bambooCulmMat, false, false);
  // Keep delicate bamboo leaves shadow-free so their radial leaf rosettes never cast geometric star/spoke shadows onto dry snow or pines!
  bindGlbMesh('Bamboo_Leaves', bambooLeafMat, false, false);

  const accentBamboo = glbAsset.getNode('WeepingBambooGrove') ?? new THREE.Group();

  // Bind 7 Independently Shudderable Asymmetric Gnarled Blender Spruce Pines (`SpruceTree_0..6`)!
  const spruceSpecs: SpruceTreeSpec[] = [
    { x: -5.42, z: -2.72, height: 3.95, baseRadius: 1.18, tiers: 9, seed: 1.3 },
    { x: -3.95, z: -3.62, height: 5.25, baseRadius: 1.24, tiers: 11, seed: 4.7 },
    { x: -2.18, z: -3.28, height: 4.45, baseRadius: 1.28, tiers: 10, seed: 8.2 },
    { x: -0.62, z: -3.35, height: 5.55, baseRadius: 1.34, tiers: 12, seed: 12.6 },
    { x: 1.05, z: -3.12, height: 4.15, baseRadius: 1.22, tiers: 9, seed: 16.9 },
    { x: 2.95, z: -2.88, height: 4.55, baseRadius: 1.14, tiers: 10, seed: 21.4 },
    { x: 4.72, z: -2.35, height: 3.25, baseRadius: 1.08, tiers: 8, seed: 26.8 },
  ];

  glbAsset.scene.updateMatrixWorld(true);
  const pineHitProxyMat = disposables.track(new THREE.MeshBasicMaterial({ visible: false }));
  const spruceTrees: ShudderableSpruceTree[] = [];
  const crownPerchNodes: (THREE.Object3D | undefined)[] = [];
  // Heron scale = 1.16; 3-toed feet sit at y ≈ -0.232 in local space -> +0.252 seats feet ~1.7cm into snow crown cap!
  const HERO_HERON_FOOT_TO_ROOT_Y = 0.252;
  for (const [treeIdx, spec] of spruceSpecs.entries()) {
    const pivot =
      (glbAsset.getNode(`SpruceTree_${treeIdx}`) as THREE.Group | undefined) ?? new THREE.Group();
    const upperPivot =
      (glbAsset.getNode(`SpruceTree_${treeIdx}_Upper`) as THREE.Group | undefined) ??
      new THREE.Group();
    const crownPerchNode = glbAsset.getNode(`SpruceTree_${treeIdx}_CrownPerch`);
    crownPerchNodes.push(crownPerchNode);

    bindGlbMesh(`SpruceTree_${treeIdx}_Bark`, barkMat, true, true);
    bindGlbMesh(`SpruceTree_${treeIdx}_Needles`, spruceEvergreenMat, false, true);
    bindGlbMesh(`SpruceTree_${treeIdx}_Snow`, snowPillowMat, true, true);
    bindGlbMesh(`SpruceTree_${treeIdx}_Upper_Bark`, barkMat, true, true);
    bindGlbMesh(`SpruceTree_${treeIdx}_Upper_Needles`, spruceEvergreenMat, false, true);
    bindGlbMesh(`SpruceTree_${treeIdx}_Upper_Snow`, snowPillowMat, true, true);

    const hitProxy = new THREE.Mesh(
      disposables.track(new THREE.ConeGeometry(spec.baseRadius * 1.05, spec.height * 0.95, 8)),
      pineHitProxyMat,
    );
    hitProxy.position.y = spec.height * 0.5;
    hitProxy.userData.pineTreeIndex = treeIdx;
    pivot.add(hitProxy);

    const groundY = sampleTerrainHeight(spec.x, spec.z);
    // Exact world-space treetop snow-crown perch synced directly from Blender `SpruceTree_{i}_CrownPerch`!
    const crownWorld = new THREE.Vector3(spec.x, groundY + spec.height * 0.96 + 0.18, spec.z);
    if (crownPerchNode) {
      crownPerchNode.getWorldPosition(crownWorld);
    }
    crownWorld.y += HERO_HERON_FOOT_TO_ROOT_Y;

    spruceTrees.push({
      index: treeIdx,
      pivot,
      upperPivot,
      hitProxy,
      origin: new THREE.Vector3(spec.x, groundY, spec.z),
      height: spec.height,
      baseRadius: spec.baseRadius,
      perchPointWorld: crownWorld,
      shudderAmp: 0,
      shudderTimer: 0,
      shudderAxis: 0.4,
    });
  }
  const spruceForest = { trees: spruceTrees };
  const pineHitProxies = spruceTrees.map((t) => t.hitProxy);

  // =========================================================================
  // 5. Bind Blender JettyGroup, StoneLanternGroup & CottageGroup + Practical Lights & Crystal Icicles!
  // =========================================================================
  const jettyGroup =
    (glbAsset.getNode('JettyGroup') as THREE.Group | undefined) ?? new THREE.Group();
  bindGlbMesh('Jetty_Planks', pierTimberMat, true, true);
  bindGlbMesh('Jetty_Pilings', pierPilingMat, true, true);
  bindGlbMesh('Jetty_Bolts', forgedIronMat, false, true);
  bindGlbMesh('Jetty_Ropes', ropeHempMat, true, true);
  bindGlbMesh('Jetty_Snow', snowPillowMat, true, true);

  // Add 28 delicate translucent crystal icicles hanging along the Blender jetty plank edges!
  {
    const jIcicleGeo = disposables.track(new THREE.ConeGeometry(0.011, 1.0, 6));
    jIcicleGeo.rotateX(Math.PI);
    jIcicleGeo.translate(0, -0.5, 0);
    const iDummy = new THREE.Object3D();
    const jIcicles = new THREE.InstancedMesh(jIcicleGeo, icicleMat, 28);
    for (let i = 0; i < 28; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const t = Math.floor(i / 2) / 13;
      const px = 0.25 + t * 2.38;
      const len = 0.08 + (Math.sin(i * 19.7) * 0.5 + 0.5) * 0.14;
      iDummy.position.set(px, 0.315, side * 0.69);
      iDummy.rotation.set(0, i * 1.1, 0);
      iDummy.scale.set(0.85, len, 0.85);
      iDummy.updateMatrix();
      jIcicles.setMatrixAt(i, iDummy.matrix);
    }
    jIcicles.instanceMatrix.needsUpdate = true;
    jettyGroup.add(jIcicles);
  }
  jettyGroup.updateMatrixWorld(true);
  const jetty = {
    group: jettyGroup,
    bollardRopeAnchorWorld: new THREE.Vector3(2.54, 0.55, 0.54).applyMatrix4(
      jettyGroup.matrixWorld,
    ),
  };

  // Carved Granite Stone Lantern (`StoneLanternGroup`) + practical flickering flame, SpotLight & firebox PointLight!
  const stoneLanternGroup =
    (glbAsset.getNode('StoneLanternGroup') as THREE.Group | undefined) ?? new THREE.Group();
  bindGlbMesh('StoneLantern_Body', stoneLanternGraniteMat, true, true);
  bindGlbMesh('StoneLantern_Snow', snowPillowMat, true, true);

  const candleFlameMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#fff6cc',
      emissive: new THREE.Color('#ffaa3b'),
      emissiveIntensity: 5.0,
      roughness: 0.2,
    }),
  );
  const stoneLanternFlame = new THREE.Mesh(
    disposables.track(new THREE.SphereGeometry(0.042, 12, 10)),
    candleFlameMat,
  );
  stoneLanternFlame.scale.set(0.85, 1.45, 0.85);
  stoneLanternFlame.position.set(0, 0.97, 0);
  stoneLanternGroup.add(stoneLanternFlame);

  const stoneLanternSpot = new THREE.SpotLight('#ff9a36', 9.5, 6.8, 1.18, 0.72, 1.8);
  stoneLanternSpot.position.set(0, 1.07, 0);
  stoneLanternSpot.target.position.set(0, 0.0, 0);
  stoneLanternGroup.add(stoneLanternSpot, stoneLanternSpot.target);

  const stoneLanternFireboxGlow = new THREE.PointLight('#ff9430', 1.15, 2.2, 2.0);
  stoneLanternFireboxGlow.position.set(0, 0.94, 0);
  stoneLanternGroup.add(stoneLanternFireboxGlow);

  const stoneLantern = {
    group: stoneLanternGroup,
    candleFlame: stoneLanternFlame,
    light: stoneLanternSpot,
    fireboxGlow: stoneLanternFireboxGlow,
  };

  // Cozy Snowy Jiangnan Cottage (`CottageGroup`) — individual curved clay tiles, fieldstone ashlar plinth & 3D lattice!
  const cottageX = -3.92;
  const cottageZ = -1.94;
  const cottageTrimMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#221710',
      roughness: 0.9,
      metalness: 0.0,
      envMapIntensity: 0.16,
      vertexColors: true,
    }),
  );
  const cottageLanternMat = disposables.track(
    new THREE.MeshStandardMaterial({
      map: lanternTex,
      emissiveMap: lanternTex,
      emissive: new THREE.Color('#ff9a36'),
      emissiveIntensity: 3.4,
      roughness: 0.36,
    }),
  );
  const cottageGroup =
    (glbAsset.getNode('CottageGroup') as THREE.Group | undefined) ?? new THREE.Group();
  bindGlbMesh('Cottage_StonePlinth', carvedGraniteMat, true, true);
  bindGlbMesh('Cottage_TimberWalls', pierTimberMat, true, true);
  bindGlbMesh('Cottage_TimberTrim', cottageTrimMat, true, true);
  bindGlbMesh('Cottage_WindowPanes', cottageWindowGlowMat, false, false);
  bindGlbMesh('Cottage_RoofTiles', clayTileMat, true, true);
  bindGlbMesh('Cottage_RoofSnow', snowPillowMat, true, true);
  bindGlbMesh('Cottage_PropSnow', snowPillowMat, true, true);
  bindGlbMesh('Cottage_Firewood', splitWoodMat, true, true);
  bindGlbMesh('Cottage_Hatchet', forgedIronMat, true, true);
  bindGlbMesh('Cottage_EaveLanternCage', cottageTrimMat, true, false);
  bindGlbMesh('Cottage_EaveLanternCore', cottageLanternMat, false, false);

  // Add 24 glistening crystal icicles along the Blender cottage front overhanging eave!
  {
    const cIcicleGeo = disposables.track(new THREE.ConeGeometry(0.012, 1.0, 6));
    cIcicleGeo.rotateX(Math.PI);
    cIcicleGeo.translate(0, -0.5, 0);
    const cDummy = new THREE.Object3D();
    const cIcicles = new THREE.InstancedMesh(cIcicleGeo, icicleMat, 24);
    for (let i = 0; i < 24; i++) {
      const frac = i / 23;
      const ex = (frac - 0.5) * 2.52;
      const edgeT = Math.abs(frac * 2 - 1);
      const eaveEdgeY = 1.35 + edgeT * edgeT * edgeT * 0.085;
      const len = 0.085 + (Math.sin(i * 17.3) * 0.5 + 0.5) * 0.16;
      cDummy.position.set(ex, eaveEdgeY, 1.15);
      cDummy.rotation.set(0, i * 0.8, 0);
      cDummy.scale.set(0.85, len, 0.85);
      cDummy.updateMatrix();
      cIcicles.setMatrixAt(i, cDummy.matrix);
    }
    cIcicles.instanceMatrix.needsUpdate = true;
    cottageGroup.add(cIcicles);
  }

  const cottagePorchLight = new THREE.PointLight('#ff9a38', 3.4, 5.2, 1.8);
  cottagePorchLight.position.set(0.04, 1.06, 1.26);
  cottageGroup.add(cottagePorchLight);

  const cottageWindowLight = new THREE.PointLight('#ff9e3c', 2.4, 4.4, 1.9);
  cottageWindowLight.position.set(1.46, 0.92, 0.08);
  cottageGroup.add(cottageWindowLight);

  const cottageEaveLanternPivot =
    (glbAsset.getNode('Cottage_EaveLanternPivot') as THREE.Group | undefined) ?? new THREE.Group();
  const cottage = {
    group: cottageGroup,
    chimneyTopLocal: new THREE.Vector3(-0.66, 2.46, -0.28),
    porchLight: cottagePorchLight,
    windowLight: cottageWindowLight,
    eaveLanternPivot: cottageEaveLanternPivot,
  };
  cottageGroup.updateMatrixWorld(true);
  const worldChimneyTop = cottage.chimneyTopLocal.clone().applyMatrix4(cottageGroup.matrixWorld);

  // Weathered Ferry Signpost (`寒江渡`) + Leaning Snow Shovel & Non-Clipping Segmented Bamboo Punt Pole
  const signX = 2.05;
  const signZ = -1.78;
  const ferrySignFaceMat = disposables.track(
    new THREE.MeshStandardMaterial({
      map: ferrySignTex,
      normalMap: cedarWebP.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.78,
      metalness: 0.02,
    }),
  );
  const ferrySignpost = buildFerrySignpostAndTools(
    {
      timberMat: pierTimberMat,
      signFaceMat: ferrySignFaceMat,
      ironMat: forgedIronMat,
      bambooMat: disposables.track(
        new THREE.MeshStandardMaterial({ color: '#9a7b4a', roughness: 0.56, metalness: 0.04 }),
      ),
      snowMat: snowPillowMat,
    },
    disposables,
  );
  ferrySignpost.position.set(signX, sampleTerrainHeight(signX, signZ) - 0.02, signZ);
  ferrySignpost.rotation.y = -0.32;
  scene.add(ferrySignpost);

  // 5 Flat Snow-Rimmed Granite Stepping Stones leading from cottage stoop onto the jetty!
  const stepCoords: [number, number, number, number][] = [
    [-3.12, -0.82, 0.28, 0.4],
    [-2.74, -0.48, 0.25, 1.1],
    [-2.38, -0.18, 0.27, 0.7],
    [-2.04, 0.05, 0.29, -0.2],
    [-1.42, 0.42, 0.26, 0.9],
  ];
  for (const [sx, sz, rad, rotY] of stepCoords) {
    const stone = new THREE.Mesh(
      disposables.track(new THREE.CylinderGeometry(rad, rad * 1.12, 0.09, 7)),
      carvedGraniteMat,
    );
    stone.position.set(sx, sampleTerrainHeight(sx, sz) - 0.015, sz);
    stone.rotation.y = rotY;
    stone.castShadow = false;
    stone.receiveShadow = true;
    scene.add(stone);
  }

  // Reference boulder centers for scattered snow-edge scree pebbles & black-ice skim!
  const boulderSpecs: [number, number, number, number, number, number][] = [
    [-4.35, 0.95, 0.72, 0.42, 0.62, 3.1],
    [-3.45, 1.55, 0.64, 0.34, 0.52, 7.4],
    [-2.25, 1.28, 0.46, 0.28, 0.4, 11.8],
    [-4.85, -0.25, 0.82, 0.48, 0.68, 15.2],
    [0.72, -1.35, 0.68, 0.36, 0.56, 19.6],
    [3.35, -1.48, 0.74, 0.4, 0.58, 24.3],
    [4.45, -1.18, 0.52, 0.3, 0.46, 28.7],
    [-0.18, -0.88, 0.38, 0.22, 0.32, 33.1],
  ];

  // Weathered grey-brown granite pebbles & scree crumbs with realistic top-surface snow frost
  const bankScreeMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      roughness: 0.82,
      metalness: 0.03,
    }),
  );
  {
    const wp = positionWorld;
    const nw = normalize(normalWorld);
    const rockTex = sampleTriplanar(graniteWebP.map, wp, nw, 2.2);
    const nGrain = mx_fractal_noise_float(wp.mul(14.0), 2, 2.0, 0.5).mul(0.5).add(0.5);
    const graniteBase = mix(
      vec3(0.24, 0.22, 0.2),
      rockTex.mul(vec3(1.45, 1.38, 1.28)),
      float(0.65),
    ).mul(mix(float(0.84), float(1.16), nGrain));
    const topFrost = smoothstep(float(0.32), float(0.76), nw.y).mul(uSnowCoverage).mul(0.76);
    const giPe = uLanternColor
      .mul(
        exp(length(wp.sub(uCottageLightPos)).mul(-0.62))
          .mul(0.18)
          .add(exp(length(wp.sub(uPierLanternPos)).mul(-0.68)).mul(0.18)),
      )
      .mul(uLanternStrength);
    bankScreeMat.colorNode = mix(graniteBase, uSnowTint.mul(0.92), topFrost).add(giPe);
    bankScreeMat.roughnessNode = mix(float(0.78), float(0.88), topFrost);
    bankScreeMat.normalNode = proceduralBumpNormal(nGrain, 0.012);
  }
  const bankScreeAndIce = buildScatteredBankScreeAndIceRim(
    bankScreeMat,
    shoreIceMat,
    boulderSpecs,
    [cottageX, cottageZ],
    disposables,
  );
  scene.add(bankScreeAndIce);

  // Dry shoreline winter sedge grass tufts along the snowy water edge
  const sedgeBladeMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({ roughness: 0.86, side: THREE.DoubleSide }),
  );
  sedgeBladeMat.colorNode = mix(vec3(0.14, 0.12, 0.08), vec3(0.32, 0.27, 0.18), uv().y);
  const shorelineSedge = buildShorelineSedgeTufts(
    [
      { pos: [-2.85, WATER_Y - 0.02, 1.38], count: 8, scale: 0.82, seed: 2.1 },
      { pos: [-1.95, WATER_Y - 0.02, 1.02], count: 7, scale: 0.72, seed: 5.4 },
      { pos: [0.35, WATER_Y - 0.02, -0.78], count: 8, scale: 0.76, seed: 8.8 },
      { pos: [2.75, WATER_Y - 0.02, -1.18], count: 7, scale: 0.78, seed: 12.3 },
      { pos: [4.25, WATER_Y - 0.02, -1.12], count: 6, scale: 0.7, seed: 16.7 },
    ],
    sedgeBladeMat,
    disposables,
  );
  scene.add(shorelineSedge);

  // =========================================================================
  // 6. Museum-Grade Clinker Cedar Skiff (乌篷船), Sculpted Giant Panda Angler & Catenary Mooring Line!
  // =========================================================================
  const cedarWoodMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      normalMap: cedarWebP.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: cedarWebP.armMap,
      roughness: 0.6,
      metalness: 0.05,
      side: THREE.DoubleSide,
    }),
  );
  {
    const wp = positionWorld;
    const nw = normalize(normalWorld);
    const wood = texture(cedarWebP.map, uv()).rgb.mul(1.15);
    const hullWaterVis = smoothstep(float(0.02), float(0.18), uWaterFill);
    // Visible dark glossy waterline wetness darkening hugging the lower hull strakes (`c3` physical contact!)
    const wetHull = float(1.0).sub(smoothstep(uWaterLevel.sub(0.02), uWaterLevel.add(0.24), wp.y));
    const wetHullMem = float(1.0).sub(
      smoothstep(uWetHighWater.sub(0.26), uWetHighWater.add(0.02), wp.y),
    );
    const activeWet = max(wetHull.mul(hullWaterVis), wetHullMem.mul(0.75));
    const dampWood = mix(wood, wood.mul(0.36), activeWet.mul(0.88));
    // Crisp frosted waterline meniscus rim right where water laps the cedar clinker planks
    const hullMeniscus = exp(pow(wp.y.sub(uWaterLevel).div(0.026), float(2.0)).negate())
      .mul(float(0.26).add(uWaterSurge.mul(0.35)))
      .mul(hullWaterVis)
      .mul(uBoatInWater);
    const bowFrost = smoothstep(float(0.82), float(0.97), nw.y)
      .mul(smoothstep(uWaterLevel.add(0.18), uWaterLevel.add(0.34), wp.y))
      .mul(uSnowCoverage)
      .mul(0.46);
    cedarWoodMat.colorNode = mix(
      mix(dampWood, uSnowTint, bowFrost),
      vec3(0.84, 0.94, 0.97),
      hullMeniscus,
    );
    cedarWoodMat.roughnessNode = mix(float(0.56), float(0.14), activeWet.mul(0.92));
  }

  const darkTrimMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#1e140e',
      roughness: 0.9,
      metalness: 0.0,
      envMapIntensity: 0.14,
    }),
  );

  // Rich matte soot-cured oiled woven bamboo canopy (ZERO metallic sheen or pale-gray specular bands!)
  const bambooAwningMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      normalMap: bambooWeavePBR.normalMap,
      normalScale: new THREE.Vector2(0.24, 0.24),
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.12,
      side: THREE.DoubleSide,
    }),
  );
  {
    const wp = positionWorld;
    const weave = texture(bambooWeavePBR.map, uv()).rgb.mul(0.85);
    const nPatch = mx_fractal_noise_float(wp.mul(4.8), 3, 2.0, 0.5).mul(0.5).add(0.5);
    // Subtle broken-up powdery snow dusting only on top ridge (never a smooth metallic gray cylinder band!)
    const snowRoof = smoothstep(float(0.65), float(0.71), wp.y)
      .mul(smoothstep(float(0.46), float(0.76), nPatch))
      .mul(uSnowCoverage);
    bambooAwningMat.colorNode = mix(
      weave,
      uSnowTint,
      clamp(snowRoof.mul(0.48), float(0), float(0.52)),
    );
    bambooAwningMat.roughnessNode = float(0.96);
  }

  const strawCloakMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      normalMap: strawPBR.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughnessMap: strawPBR.roughnessMap,
      roughness: 0.9,
      side: THREE.DoubleSide,
    }),
  );
  {
    const nw = normalize(normalWorld);
    const straw = texture(strawPBR.map, uv()).rgb;
    const frost = smoothstep(float(0.78), float(0.96), nw.y).mul(uSnowCoverage).mul(0.36);
    strawCloakMat.colorNode = mix(straw, uSnowTint, frost);
  }

  const bambooHatMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      normalMap: bambooWeavePBR.normalMap,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: bambooWeavePBR.roughnessMap,
      roughness: 0.85,
      side: THREE.DoubleSide,
    }),
  );
  {
    const nw = normalize(normalWorld);
    const cane = texture(bambooWeavePBR.map, uv()).rgb.mul(vec3(1.85, 1.62, 1.18));
    const frost = smoothstep(float(0.86), float(0.97), nw.y).mul(uSnowCoverage).mul(0.48);
    bambooHatMat.colorNode = mix(cane, uSnowTint, frost);
  }

  const lanternPaperMat = disposables.track(
    new THREE.MeshStandardMaterial({
      map: lanternTex,
      emissiveMap: lanternTex,
      emissive: new THREE.Color('#ff9d38'),
      emissiveIntensity: 4.0,
      roughness: 0.34,
    }),
  );

  const emberGlowMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#3b1106',
      emissive: new THREE.Color('#ff4a14'),
      emissiveIntensity: 3.6,
      roughness: 0.85,
    }),
  );

  const heroBoat = buildHeroBoatAndAngler(
    {
      cedarWood: cedarWoodMat,
      darkTrimWood: darkTrimMat,
      forgedIron: forgedIronMat,
      antiqueBrass: antiqueBrassMat,
      bambooAwning: bambooAwningMat,
      indigoCurtain: disposables.track(
        new THREE.MeshStandardMaterial({ color: '#1b2b3d', roughness: 0.88, metalness: 0.02 }),
      ),
      strawCloak: strawCloakMat,
      bambooHat: bambooHatMat,
      bambooRod: disposables.track(
        new THREE.MeshStandardMaterial({ color: '#9c7d4b', roughness: 0.52, metalness: 0.04 }),
      ),
      lanternPaper: lanternPaperMat,
      ropeHemp: ropeHempMat,
      celadonCeramic: disposables.track(
        new THREE.MeshStandardMaterial({ color: '#7ea196', roughness: 0.14, metalness: 0.06 }),
      ),
      lacquerTray: disposables.track(
        new THREE.MeshStandardMaterial({ color: '#24110c', roughness: 0.2, metalness: 0.08 }),
      ),
      clayBrazier: disposables.track(
        new THREE.MeshStandardMaterial({ color: '#613426', roughness: 0.9 }),
      ),
      emberGlow: emberGlowMat,
      crimsonSilk: disposables.track(
        new THREE.MeshStandardMaterial({ color: '#961c18', roughness: 0.62 }),
      ),
      snowPillow: snowPillowMat,
    },
    disposables,
  );

  // Subtle warm jewel key-fill light sculpting the Giant Panda angler & skiff bow so they read unmistakably as co-hero in Shot 1 (`c1`)!
  const pandaKeyFill = new THREE.PointLight('#ffd296', 1.65, 3.6, 1.8);
  pandaKeyFill.position.set(1.16, 0.88, 0.34);
  heroBoat.boatGroup.add(pandaKeyFill);

  // Moored by stern off the timber jetty: seated realistically at `-0.088m` draft into the water (`c3`)!
  const BOAT_FLOAT_DRAFT = -0.088;
  const BOAT_REST_Y = -1.78;
  const BOAT_REST_PITCH = -0.24;
  const BOAT_REST_ROLL = 0.21;
  heroBoat.boatGroup.position.set(2.05, WATER_Y + BOAT_FLOAT_DRAFT, 1.85);
  heroBoat.boatGroup.rotation.y = -0.52;
  scene.add(heroBoat.boatGroup);

  // Dynamic slack catenary hemp mooring line staying physically attached to BOTH jetty bollard & rising/falling boat stern ring!
  const ROPE_SEGS = 18;
  const ROPE_SIDES = 6;
  const ROPE_RADIUS = 0.011;
  const ropePosArr = new Float32Array((ROPE_SEGS + 1) * (ROPE_SIDES + 1) * 3);
  const ropeIndices: number[] = [];
  for (let i = 0; i < ROPE_SEGS; i++) {
    for (let j = 0; j < ROPE_SIDES; j++) {
      const a = i * (ROPE_SIDES + 1) + j;
      const b = (i + 1) * (ROPE_SIDES + 1) + j;
      const c = (i + 1) * (ROPE_SIDES + 1) + (j + 1);
      const d = i * (ROPE_SIDES + 1) + (j + 1);
      ropeIndices.push(a, b, d, b, c, d);
    }
  }
  const mooringLineGeo = disposables.track(new THREE.BufferGeometry());
  const mooringPosAttr = new THREE.BufferAttribute(ropePosArr, 3);
  mooringPosAttr.setUsage(THREE.DynamicDrawUsage);
  mooringLineGeo.setAttribute('position', mooringPosAttr);
  mooringLineGeo.setIndex(ropeIndices);
  const mooringLineMesh = new THREE.Mesh(mooringLineGeo, ropeHempMat);
  mooringLineMesh.castShadow = true;
  mooringLineMesh.frustumCulled = false;
  scene.add(mooringLineMesh);

  const ropeEndWorld = new THREE.Vector3();
  const ropeMidWorld = new THREE.Vector3();
  const ropePt = new THREE.Vector3();
  const ropeTan = new THREE.Vector3();
  const ropeN = new THREE.Vector3();
  const ropeB = new THREE.Vector3();
  const ropeUpRef = new THREE.Vector3(0, 1, 0);
  const ropeFallbackUp = new THREE.Vector3(1, 0, 0);
  const updateMooringRope = () => {
    const start = jetty.bollardRopeAnchorWorld;
    ropeEndWorld.copy(heroBoat.bowRingLocal).applyMatrix4(heroBoat.boatGroup.matrixWorld);
    const span = start.distanceTo(ropeEndWorld);
    // Slack sag reduces naturally as the boat settles deeper into the drained cove
    const sag = Math.max(0.03, 0.22 - Math.max(0, span - 1.15) * 0.14);
    ropeMidWorld.copy(start).lerp(ropeEndWorld, 0.5);
    ropeMidWorld.y -= sag;
    ropeMidWorld.z += 0.03;

    let ptr = 0;
    for (let i = 0; i <= ROPE_SEGS; i++) {
      const t = i / ROPE_SEGS;
      const omt = 1 - t;
      ropePt.set(
        omt * omt * start.x + 2 * omt * t * ropeMidWorld.x + t * t * ropeEndWorld.x,
        omt * omt * start.y + 2 * omt * t * ropeMidWorld.y + t * t * ropeEndWorld.y,
        omt * omt * start.z + 2 * omt * t * ropeMidWorld.z + t * t * ropeEndWorld.z,
      );
      ropeTan
        .set(
          2 * omt * (ropeMidWorld.x - start.x) + 2 * t * (ropeEndWorld.x - ropeMidWorld.x),
          2 * omt * (ropeMidWorld.y - start.y) + 2 * t * (ropeEndWorld.y - ropeMidWorld.y),
          2 * omt * (ropeMidWorld.z - start.z) + 2 * t * (ropeEndWorld.z - ropeMidWorld.z),
        )
        .normalize();
      const refUp = Math.abs(ropeTan.y) > 0.92 ? ropeFallbackUp : ropeUpRef;
      ropeN.crossVectors(refUp, ropeTan).normalize();
      ropeB.crossVectors(ropeTan, ropeN).normalize();

      for (let j = 0; j <= ROPE_SIDES; j++) {
        const ang = (j / ROPE_SIDES) * Math.PI * 2;
        const ca = Math.cos(ang) * ROPE_RADIUS;
        const sa = Math.sin(ang) * ROPE_RADIUS;
        ropePosArr[ptr++] = ropePt.x + ropeN.x * ca + ropeB.x * sa;
        ropePosArr[ptr++] = ropePt.y + ropeN.y * ca + ropeB.y * sa;
        ropePosArr[ptr++] = ropePt.z + ropeN.z * ca + ropeB.z * sa;
      }
    }
    mooringPosAttr.needsUpdate = true;
    mooringLineGeo.computeVertexNormals();
  };
  heroBoat.boatGroup.updateMatrixWorld(true);
  updateMooringRope();

  // =========================================================================
  // 7. Rising Warm Steam Wisps (Celadon Wine Kettle) + Cozy Cottage Chimney Woodsmoke!
  // =========================================================================
  const smokeLayerGroup = new THREE.Group();
  scene.add(smokeLayerGroup);

  const steamWisps: {
    sprite: THREE.Sprite;
    phase: number;
    uOpacity: ReturnType<typeof uniform>;
  }[] = [];
  for (let i = 0; i < 6; i++) {
    const uSteamOp = uniform(0.24);
    const wispMat = disposables.track(
      new THREE.SpriteNodeMaterial({
        transparent: true,
        depthWrite: false,
      }),
    );
    const p = uv();
    const d = length(p.sub(0.5)).mul(2);
    const soft = pow(clamp(float(1.0).sub(d), float(0), float(1)), float(2.2));
    wispMat.colorNode = vec3(0.96, 0.9, 0.8);
    wispMat.opacityNode = soft.mul(uSteamOp).mul(uMistDensity);

    const sp = new THREE.Sprite(wispMat);
    sp.scale.set(0.15, 0.15, 1);
    sp.renderOrder = 10;
    smokeLayerGroup.add(sp);
    steamWisps.push({ sprite: sp, phase: i / 6, uOpacity: uSteamOp });
  }

  // 14 billowing, domain-warped fBM curling woodsmoke wisps rising organically from the stone chimney flue!
  // Optimized to 1 warp + 2-octave fBM (eliminates Shot 3 close-up GPU stall while preserving silky fibrous wisps!)
  const CHIMNEY_SMOKE_COUNT = 14;
  const chimneySmokeWisps: {
    sprite: THREE.Sprite;
    phase: number;
    seed: number;
    uOpacity: ReturnType<typeof uniform>;
    uLife: ReturnType<typeof uniform>;
  }[] = [];
  for (let i = 0; i < CHIMNEY_SMOKE_COUNT; i++) {
    const uSmokeOp = uniform(0.16);
    const uSmokeLife = uniform(0.0);
    const puffSeed = float(i * 7.31 + 1.4);
    const smokeMat = disposables.track(
      new THREE.SpriteNodeMaterial({
        transparent: true,
        depthWrite: false,
      }),
    );
    const centered = uv().sub(0.5);
    const rotAng = puffSeed.mul(0.85).add(uSmokeLife.mul(i % 2 === 0 ? 1.45 : -1.35));
    const rc = cos(rotAng);
    const rs = sin(rotAng);
    const rotP = vec2(
      centered.x.mul(rc).sub(centered.y.mul(rs)),
      centered.x.mul(rs).add(centered.y.mul(rc)),
    );
    // Lightweight single-pass trig curl + 2-octave fBM turbulence (3× faster in Shot 3 close-up!)
    const warpX = sin(rotP.y.mul(7.2).sub(uTime.mul(1.1)).add(puffSeed)).mul(0.09);
    const warpY = cos(rotP.x.mul(6.8).add(uTime.mul(0.9)).sub(puffSeed)).mul(0.09);
    const warpedP = rotP.add(vec2(warpX, warpY));
    const radial = length(warpedP).mul(2.0);
    const fbmDensity = mx_fractal_noise_float(
      vec3(
        warpedP.x.mul(4.8).add(puffSeed),
        warpedP.y.mul(4.8).sub(uTime.mul(0.55)),
        uSmokeLife.mul(1.8).add(puffSeed.mul(0.2)),
      ),
      2,
      2.05,
      0.52,
    )
      .mul(0.5)
      .add(0.5);
    const edgeMask = smoothstep(float(1.0), float(0.14), radial);
    const erosion = smoothstep(
      mix(float(0.24), float(0.48), uSmokeLife),
      float(0.82),
      fbmDensity.mul(edgeMask).add(edgeMask.mul(0.38)),
    );
    const warmBase = exp(uSmokeLife.mul(-5.2));
    const litShade = mix(
      vec3(0.44, 0.5, 0.58),
      vec3(0.84, 0.89, 0.96),
      clamp(fbmDensity.mul(1.15), float(0), float(1)),
    );
    smokeMat.colorNode = mix(
      litShade,
      uLanternColor.mul(0.85),
      warmBase.mul(0.26).mul(uLanternStrength),
    );
    smokeMat.opacityNode = edgeMask.mul(erosion).mul(uSmokeOp);

    const sp = new THREE.Sprite(smokeMat);
    sp.scale.set(0.16, 0.16, 1);
    sp.renderOrder = 11;
    smokeLayerGroup.add(sp);
    chimneySmokeWisps.push({
      sprite: sp,
      phase: i / CHIMNEY_SMOKE_COUNT,
      seed: i * 1.97 + 0.6,
      uOpacity: uSmokeOp,
      uLife: uSmokeLife,
    });
  }

  // =========================================================================
  // 7b. Kinetic Nocturnal Waterbirds (3 Gliding + 1 Hero Perching Night Heron 夜鹭)
  //     + Whole-Tree Elastic Shudder & 400-Particle Powdery Snow Cascade Pool!
  // =========================================================================
  // Realistic Feathered Night Heron (夜鹭) Plumage Shaders:
  // Soft cool slate-grey upper wing coverts blending into creamy-white breast/underwings,
  // fine directional feather barbule micro-texture, overlapping covert rows & dark trailing wingtips!
  const heronPaleMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      roughness: 0.78,
      metalness: 0.01,
      side: THREE.DoubleSide,
    }),
  );
  {
    const wp = positionWorld;
    const nw = normalize(normalWorld);
    const vUv = uv();
    // Fine directional feather barbules & overlapping covert feather scallop rows!
    const barbules = mx_fractal_noise_float(
      vec3(vUv.x.mul(42.0), vUv.y.mul(14.0), wp.y.mul(4.0)),
      3,
      2.15,
      0.55,
    )
      .mul(0.5)
      .add(0.5);
    const featherRows = sin(vUv.y.mul(22.0).add(sin(vUv.x.mul(36.0)).mul(0.65)))
      .mul(0.5)
      .add(0.5);
    const dorsalMask = smoothstep(float(0.12), float(0.76), nw.y);
    const trailingDark = smoothstep(float(0.58), float(0.96), vUv.y).mul(dorsalMask).mul(0.42);

    const breastCream = vec3(0.68, 0.71, 0.74);
    const slateWing = vec3(0.32, 0.37, 0.44);
    const tipSlate = vec3(0.14, 0.18, 0.24);
    let plumage = mix(breastCream, slateWing, dorsalMask.mul(0.84));
    plumage = mix(plumage, tipSlate, trailingDark);
    plumage = plumage.mul(
      mix(float(0.86), float(1.12), barbules.mul(0.65).add(featherRows.mul(0.35))),
    );

    const warm1 = exp(length(wp.sub(uLanternPos)).mul(-0.42));
    const warm2 = exp(length(wp.sub(uPierLanternPos)).mul(-0.44));
    const warmBounce = uLanternColor
      .mul(warm1.add(warm2.mul(0.85)))
      .mul(uLanternStrength)
      .mul(0.34);
    heronPaleMat.colorNode = plumage.add(warmBounce);
    heronPaleMat.normalNode = proceduralBumpNormal(
      barbules.mul(0.6).add(featherRows.mul(0.4)),
      0.0045,
    );
  }
  const heronSlateMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      roughness: 0.56,
      metalness: 0.08,
      side: THREE.DoubleSide,
    }),
  );
  {
    const wp = positionWorld;
    const nw = normalize(normalWorld);
    const vd = normalize(cameraPosition.sub(wp));
    const sheen = pow(float(1.0).sub(clamp(abs(dot(nw, vd)), float(0), float(1))), float(2.6));
    const barb = mx_fractal_noise_float(wp.mul(34.0), 3, 2.1, 0.5).mul(0.5).add(0.5);
    heronSlateMat.colorNode = mix(vec3(0.035, 0.052, 0.075), vec3(0.08, 0.13, 0.19), sheen).mul(
      mix(float(0.82), float(1.18), barb),
    );
    heronSlateMat.normalNode = proceduralBumpNormal(barb, 0.004);
  }
  const heronBeakMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#171c24',
      roughness: 0.3,
      metalness: 0.14,
    }),
  );
  const heronLegMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#8d7f54',
      roughness: 0.65,
    }),
  );
  const heronMats = {
    palePlumage: heronPaleMat,
    slateMantle: heronSlateMat,
    beakDark: heronBeakMat,
    legOchre: heronLegMat,
  };

  const applyHeronWingPose = (
    rig: NightHeronRig,
    flapRad: number,
    outerLagRad: number,
    foldAmt: number,
  ) => {
    // foldAmt: 0 = full flight spread, 1 = neatly folded perched silhouette against flanks!
    const spread = 1 - foldAmt;
    rig.leftInnerWing.rotation.z = flapRad * spread - foldAmt * 1.18;
    rig.leftInnerWing.rotation.y = foldAmt * 1.12;
    rig.leftInnerWing.rotation.x = foldAmt * 0.24;
    rig.leftOuterWing.rotation.z = outerLagRad * spread - foldAmt * 0.42;
    rig.leftOuterWing.rotation.y = -foldAmt * 0.55;

    rig.rightInnerWing.rotation.z = -flapRad * spread + foldAmt * 1.18;
    rig.rightInnerWing.rotation.y = -foldAmt * 1.12;
    rig.rightInnerWing.rotation.x = foldAmt * 0.24;
    rig.rightOuterWing.rotation.z = -outerLagRad * spread + foldAmt * 0.42;
    rig.rightOuterWing.rotation.y = foldAmt * 0.55;
  };

  // 3 Gliding Night Herons circling gracefully over the lit diorama cove airspace (1:1 water reflections!)
  interface GlidingHeronState {
    rig: NightHeronRig;
    cx: number;
    cz: number;
    rx: number;
    rz: number;
    baseY: number;
    bobAmp: number;
    speed: number;
    phase: number;
    wingFreq: number;
    dir: 1 | -1;
  }
  const glidingHeronSpecs: Omit<GlidingHeronState, 'rig'>[] = [
    {
      cx: 0.25,
      cz: 3.15,
      rx: 3.65,
      rz: 2.25,
      baseY: 3.05,
      bobAmp: 0.24,
      speed: 0.34,
      phase: 0.4,
      wingFreq: 2.45,
      dir: 1,
    },
    {
      cx: 0.55,
      cz: 3.45,
      rx: 3.15,
      rz: 2.05,
      baseY: 3.68,
      bobAmp: 0.22,
      speed: 0.29,
      phase: 2.55,
      wingFreq: 2.15,
      dir: -1,
    },
    {
      cx: -0.35,
      cz: 2.95,
      rx: 3.75,
      rz: 2.15,
      baseY: 2.68,
      bobAmp: 0.18,
      speed: 0.37,
      phase: 4.5,
      wingFreq: 2.65,
      dir: 1,
    },
  ];
  const wildlifeGroup = new THREE.Group();
  scene.add(wildlifeGroup);
  const snowLayerGroup = new THREE.Group();
  scene.add(snowLayerGroup);

  const glidingHerons: GlidingHeronState[] = glidingHeronSpecs.map((spec, idx) => {
    const rig = buildNightHeronBird(heronMats, disposables);
    const sc = 0.96 + idx * 0.08;
    rig.root.scale.setScalar(sc);
    rig.legsPivot.rotation.x = 1.42; // tucked trailing behind rump in flight
    wildlifeGroup.add(rig.root);
    return { ...spec, rig };
  });

  // 1 Hero Perching Night Heron perched proudly atop the snow-laden treetop crown of Pine Tree #2 (visible in Shot 1 & Shot 3!)
  const heroHeronTreeIdx = 2;
  const heroHeronTree = spruceForest.trees[heroHeronTreeIdx] ?? spruceForest.trees[0];
  const heroHeronCrownNode = crownPerchNodes[heroHeronTreeIdx];
  const heroHeron = buildNightHeronBird(heronMats, disposables);
  heroHeron.root.scale.setScalar(1.16);
  wildlifeGroup.add(heroHeron.root);

  type HeroHeronPhase = 'perched' | 'crouch' | 'flying' | 'landing';
  const heroHeronState = {
    phase: 'perched' as HeroHeronPhase,
    timer: 0,
    nextLaunchDelay: 4.8,
    flightDuration: 7.4,
    prevPos: new THREE.Vector3(),
  };

  // Closed sweeping flight loop launching from Tree 2's snow-laden treetop crown out over the glowing jetty, skiff & mirror water and back!
  const perchBase = heroHeronTree
    ? heroHeronTree.perchPointWorld.clone()
    : new THREE.Vector3(-2.0, 5.2, -3.1);
  const liveCrownPerch = perchBase.clone();
  const heroFlightCurve = new THREE.CatmullRomCurve3(
    [
      perchBase.clone(),
      perchBase.clone().add(new THREE.Vector3(1.15, 0.42, 1.45)),
      new THREE.Vector3(2.95, 3.05, 1.25),
      new THREE.Vector3(3.85, 2.15, 4.45),
      new THREE.Vector3(0.45, 2.05, 5.55),
      new THREE.Vector3(-3.35, 2.65, 3.25),
      new THREE.Vector3(-3.15, 4.15, -0.45),
      perchBase.clone().add(new THREE.Vector3(-0.72, 0.48, 0.95)),
      perchBase.clone(),
    ],
    false,
    'catmullrom',
    0.5,
  );
  heroHeron.root.position.copy(perchBase);
  heroHeronState.prevPos.copy(perchBase);

  // 400-Particle Powdery Snow Cascade Pool (shaken cleanly off any shuddered spruce pine!)
  const CASCADE_POOL_SIZE = 400;
  interface SnowCascadeParticle {
    active: boolean;
    pos: THREE.Vector3;
    vel: THREE.Vector3;
    rot: THREE.Euler;
    rotVel: THREE.Vector3;
    baseScale: number;
    life: number;
    maxLife: number;
  }
  const cascadeGeo = disposables.track(new THREE.IcosahedronGeometry(0.013, 0));
  const cascadeMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      roughness: 0.9,
      metalness: 0.0,
      transparent: true,
      opacity: 0.82,
    }),
  );
  {
    const wp = positionWorld;
    const warm1 = exp(length(wp.sub(uLanternPos)).mul(-0.55));
    const warm2 = exp(length(wp.sub(uPierLanternPos)).mul(-0.55));
    const warm = warm1.add(warm2).mul(uLanternStrength);
    cascadeMat.colorNode = mix(
      uSnowTint.mul(1.06),
      uLanternColor.mul(1.45),
      clamp(warm.mul(0.55), float(0), float(0.65)),
    );
  }
  const cascadeMesh = new THREE.InstancedMesh(cascadeGeo, cascadeMat, CASCADE_POOL_SIZE);
  cascadeMesh.frustumCulled = false;
  const cascadeDummy = new THREE.Object3D();
  cascadeDummy.scale.setScalar(0);
  cascadeDummy.updateMatrix();
  for (let i = 0; i < CASCADE_POOL_SIZE; i++) {
    cascadeMesh.setMatrixAt(i, cascadeDummy.matrix);
  }
  cascadeMesh.instanceMatrix.needsUpdate = true;
  snowLayerGroup.add(cascadeMesh);

  const cascadeParticles: SnowCascadeParticle[] = Array.from({ length: CASCADE_POOL_SIZE }, () => ({
    active: false,
    pos: new THREE.Vector3(0, -10, 0),
    vel: new THREE.Vector3(),
    rot: new THREE.Euler(),
    rotVel: new THREE.Vector3(),
    baseScale: 1,
    life: 0,
    maxLife: 2,
  }));
  let cascadeCursor = 0;

  const spawnTreeSnowCascade = (tree: ShudderableSpruceTree, count: number, strength = 1.0) => {
    tree.shudderAmp = Math.max(tree.shudderAmp, strength);
    tree.shudderTimer = 0;
    tree.shudderAxis = (Math.random() - 0.5) * 1.4 + 0.5;

    for (let i = 0; i < count; i++) {
      const p = cascadeParticles[cascadeCursor % CASCADE_POOL_SIZE];
      cascadeCursor += 1;
      if (!p) continue;
      // Distribute snow cascade with dense dramatic burst right off the snow-laden crown + lower boughs!
      const isCrownBurst = i < count * 0.35;
      const hFrac = isCrownBurst ? 0.84 + Math.random() * 0.16 : 0.24 + Math.random() * 0.64;
      const maxR = isCrownBurst ? 0.42 : tree.baseRadius * (1 - hFrac * 0.72) * 0.94;
      const rad = maxR * (0.18 + Math.sqrt(Math.random()) * 0.82);
      const ang = Math.random() * Math.PI * 2;

      p.active = true;
      p.pos.set(
        (isCrownBurst ? tree.perchPointWorld.x : tree.origin.x) + Math.cos(ang) * rad,
        tree.origin.y + tree.height * hFrac,
        (isCrownBurst ? tree.perchPointWorld.z : tree.origin.z) + Math.sin(ang) * rad,
      );
      const outwardSpeed = (0.35 + Math.random() * 0.75) * strength;
      p.vel.set(
        Math.cos(ang) * outwardSpeed + (Math.random() - 0.5) * 0.35,
        0.15 + Math.random() * 0.55 * strength,
        Math.sin(ang) * outwardSpeed + (Math.random() - 0.5) * 0.35,
      );
      p.rot.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
      p.rotVel.set(
        (Math.random() - 0.5) * 5.2,
        (Math.random() - 0.5) * 5.2,
        (Math.random() - 0.5) * 5.2,
      );
      p.baseScale = 0.45 + Math.random() * 0.95;
      p.life = 0;
      p.maxLife = 2.1 + Math.random() * 1.4;
    }
  };

  // =========================================================================
  // 7c. 6 Articulated Swimming Winter River Fish (寒江游鱼: 4 Carp + 2 Koi)
  //     Gliding gently beneath the translucent mirror water, occasionally rising
  //     to spawn soft surface ripples & swimming curiously up to the underwater bait!
  // =========================================================================
  const carpSilverMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#9db1bd',
      emissive: '#354b58',
      emissiveIntensity: 0.32,
      roughness: 0.24,
      metalness: 0.45,
    }),
  );
  const carpBronzeMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#8f7b58',
      emissive: '#40321c',
      emissiveIntensity: 0.28,
      roughness: 0.28,
      metalness: 0.36,
    }),
  );
  const koiVermilionMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#ee6b30',
      emissive: '#c44214',
      emissiveIntensity: 0.48,
      roughness: 0.22,
      metalness: 0.22,
    }),
  );
  const koiGoldMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#f2b84c',
      emissive: '#ba7218',
      emissiveIntensity: 0.45,
      roughness: 0.22,
      metalness: 0.28,
    }),
  );
  const fishFinMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#b8cad6',
      emissive: '#344450',
      emissiveIntensity: 0.22,
      roughness: 0.34,
      transparent: false,
      side: THREE.DoubleSide,
    }),
  );
  const koiFinMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#f4c090',
      emissive: '#944a1a',
      emissiveIntensity: 0.3,
      roughness: 0.32,
      transparent: false,
      side: THREE.DoubleSide,
    }),
  );

  interface SwimmingFishState {
    rig: RiverFishRig;
    curve: THREE.CatmullRomCurve3;
    u: number;
    baseSpeed: number;
    baseScale: number;
    depthY: number;
    tailPhase: number;
    rippleCooldown: number;
    bubbleCooldown: number;
    riseTimer: number;
    startleBoost: number;
    nibbleCooldown: number;
    curiousOfBait: boolean;
    prevPos: THREE.Vector3;
    exitPoint: THREE.Vector3;
    evacProgress: number;
    returnThreshold: number;
  }

  const fishRouteSpecs: {
    pts: [number, number][];
    mat: THREE.Material;
    fin: THREE.Material;
    scale: number;
    speed: number;
    depthY: number;
    curiousOfBait: boolean;
  }[] = [
    // Fish 0 (Vermilion Winter Koi) — patrols near the bow lantern & curiously inspects the underwater bait!
    {
      pts: [
        [2.85, 3.65],
        [4.15, 3.68],
        [4.55, 5.15],
        [2.55, 5.65],
        [1.45, 4.35],
      ],
      mat: koiVermilionMat,
      fin: koiFinMat,
      scale: 1.18,
      speed: 0.052,
      depthY: -0.095,
      curiousOfBait: true,
    },
    // Fish 1 (Golden Winter Koi) — glides directly through the golden pier stone lantern reflection pool!
    {
      pts: [
        [-0.85, 2.15],
        [0.85, 2.75],
        [0.55, 4.65],
        [-1.65, 4.85],
        [-2.35, 3.25],
      ],
      mat: koiGoldMat,
      fin: koiFinMat,
      scale: 1.08,
      speed: 0.048,
      depthY: -0.088,
      curiousOfBait: false,
    },
    // Fish 2 (Silver Jiangnan Carp) — wide graceful loop across the expanded front open cove!
    {
      pts: [
        [-2.85, 5.25],
        [-0.35, 6.25],
        [2.65, 6.15],
        [3.15, 4.25],
        [-0.45, 3.55],
      ],
      mat: carpSilverMat,
      fin: fishFinMat,
      scale: 1.12,
      speed: 0.044,
      depthY: -0.115,
      curiousOfBait: false,
    },
    // Fish 3 (Silver Carp) — secondary curious fish drifting past the skiff bow & underwater bait!
    {
      pts: [
        [3.55, 2.35],
        [4.85, 3.15],
        [4.28, 3.74],
        [3.25, 4.75],
        [2.25, 3.35],
      ],
      mat: carpSilverMat,
      fin: fishFinMat,
      scale: 0.96,
      speed: 0.056,
      depthY: -0.105,
      curiousOfBait: true,
    },
    // Fish 4 (Bronze Winter Carp) — meandering near the left shore boulders & front-left mirror water
    {
      pts: [
        [-3.65, 3.15],
        [-1.85, 2.55],
        [-1.25, 4.45],
        [-3.45, 5.65],
        [-4.55, 4.25],
      ],
      mat: carpBronzeMat,
      fin: fishFinMat,
      scale: 1.02,
      speed: 0.046,
      depthY: -0.125,
      curiousOfBait: false,
    },
    // Fish 5 (Bronze-Silver Carp) — outer right-front deep cove wanderer
    {
      pts: [
        [1.15, 5.85],
        [3.85, 6.35],
        [5.05, 4.85],
        [4.35, 2.55],
        [1.85, 3.85],
      ],
      mat: carpBronzeMat,
      fin: fishFinMat,
      scale: 0.92,
      speed: 0.05,
      depthY: -0.135,
      curiousOfBait: false,
    },
  ];

  const fishExitPoints: [number, number][] = [
    [5.85, 6.2],
    [-1.4, 7.35],
    [1.8, 7.45],
    [5.9, 4.65],
    [-5.85, 5.45],
    [4.6, 7.4],
  ];

  const swimmingFish: SwimmingFishState[] = fishRouteSpecs.map((spec, idx) => {
    const rig = buildSwimmingRiverFish(spec.mat, spec.fin, disposables);
    rig.root.scale.setScalar(spec.scale);
    wildlifeGroup.add(rig.root);
    const curve = new THREE.CatmullRomCurve3(
      spec.pts.map(([x, z]) => new THREE.Vector3(x, spec.depthY, z)),
      true,
      'catmullrom',
      0.5,
    );
    const u0 = (idx * 0.19) % 1;
    const p0 = curve.getPointAt(u0);
    rig.root.position.copy(p0);
    const [ex, ez] = fishExitPoints[idx % fishExitPoints.length] ?? [0, 7.4];
    return {
      rig,
      curve,
      u: u0,
      baseSpeed: spec.speed,
      baseScale: spec.scale,
      depthY: spec.depthY,
      tailPhase: idx * 1.37,
      rippleCooldown: 1.8 + idx * 1.35,
      bubbleCooldown: 2.4 + idx * 1.65,
      riseTimer: 0,
      startleBoost: 0,
      nibbleCooldown: 0,
      curiousOfBait: spec.curiousOfBait,
      prevPos: p0.clone(),
      exitPoint: new THREE.Vector3(ex, -0.42, ez),
      evacProgress: 0,
      returnThreshold: 0.72 + idx * 0.026,
    };
  });

  // =========================================================================
  // 7d. Occasional Rising Underwater Air Bubbles + Surface Pop Micro-Ripples
  //     Sparse, physically grounded translucent bubble chains rising from
  //     swimming fish, submerged bobber/bait & riverbed stone pockets.
  // =========================================================================
  const BUBBLE_POOL_SIZE = 44;
  interface UnderwaterBubble {
    active: boolean;
    delay: number;
    originX: number;
    originZ: number;
    x: number;
    y: number;
    z: number;
    radius: number;
    riseSpeed: number;
    wobblePhase: number;
    wobbleFreq: number;
    wobbleAmp: number;
    popStrength: number;
  }

  const bubbleGeo = disposables.track(new THREE.SphereGeometry(1, 12, 10));
  const bubbleMat = disposables.track(
    new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
    }),
  );
  {
    const wp = positionWorld;
    const nw = normalize(normalWorld);
    const viewDirB = normalize(cameraPosition.sub(wp));
    const ndotv = clamp(dot(nw, viewDirB), float(0.0), float(1.0));
    const fresnelB = pow(float(1.0).sub(ndotv), float(2.15));

    // Crisp moonlit specular pinpoint + warm golden lantern reflection catch inside the water column
    const moonDirB = normalize(vec3(-7.5, 12.6, 7.2));
    const halfMoonB = normalize(moonDirB.add(viewDirB));
    const moonSpecB = pow(max(dot(nw, halfMoonB), float(0.0)), float(42.0));

    const l1B = exp(length(wp.sub(uLanternPos)).mul(-0.46));
    const l2B = exp(length(wp.sub(uPierLanternPos)).mul(-0.5));
    const warmCatchB = clamp(l1B.add(l2B.mul(0.85)).mul(uLanternStrength), float(0.0), float(1.0));
    const depthFadeB = exp(max(uWaterLevel.sub(wp.y), float(0.0)).negate().mul(0.48));

    const baseBubbleCol = mix(
      uWaterShallow.mul(1.38),
      vec3(0.86, 0.97, 0.99),
      clamp(fresnelB.mul(0.84).add(0.28), float(0.0), float(1.0)),
    );
    bubbleMat.colorNode = mix(baseBubbleCol, uLanternColor.mul(1.32), warmCatchB.mul(0.4))
      .mul(mix(float(0.72), float(1.16), depthFadeB))
      .add(vec3(0.96, 0.99, 1.0).mul(moonSpecB).mul(0.92));

    bubbleMat.opacityNode = clamp(
      float(0.2)
        .add(fresnelB.mul(0.7))
        .add(moonSpecB.mul(0.45))
        .mul(mix(float(0.68), float(1.0), depthFadeB)),
      float(0.18),
      float(0.92),
    );
  }

  const bubbleMesh = new THREE.InstancedMesh(bubbleGeo, bubbleMat, BUBBLE_POOL_SIZE);
  bubbleMesh.frustumCulled = false;
  bubbleMesh.renderOrder = 1;
  disposables.add(() => bubbleMesh.dispose());
  const bubbleDummy = new THREE.Object3D();
  bubbleDummy.scale.setScalar(0);
  bubbleDummy.updateMatrix();
  for (let i = 0; i < BUBBLE_POOL_SIZE; i++) {
    bubbleMesh.setMatrixAt(i, bubbleDummy.matrix);
  }
  bubbleMesh.instanceMatrix.needsUpdate = true;
  waterLayerGroup.add(bubbleMesh);

  const underwaterBubbles: UnderwaterBubble[] = Array.from({ length: BUBBLE_POOL_SIZE }, () => ({
    active: false,
    delay: 0,
    originX: 0,
    originZ: 0,
    x: 0,
    y: -5,
    z: 0,
    radius: 0.018,
    riseSpeed: 0.42,
    wobblePhase: 0,
    wobbleFreq: 3.4,
    wobbleAmp: 0.022,
    popStrength: 0.7,
  }));
  let bubbleCursor = 0;

  // Shared simulation clock (declared cleanly before bubble & ripple helpers close over it)
  let elapsed = 0;

  // Delicate radially feathered capillary surface micro-ripples when rising bubbles pop at WATER_Y
  // (Uses a soft Gaussian concentric wave quad — ZERO hard geometric RingGeometry donut edges!)
  const BUBBLE_POP_POOL_SIZE = 12;
  const popRingGeo = disposables.track(new THREE.PlaneGeometry(2, 2));
  popRingGeo.rotateX(-Math.PI / 2);
  interface BubblePopRing {
    active: boolean;
    age: number;
    maxAge: number;
    startRadius: number;
    endRadius: number;
    mesh: THREE.Mesh;
    uAlpha: THREE.UniformNode<'float'>;
  }
  const bubblePopRings: BubblePopRing[] = Array.from({ length: BUBBLE_POP_POOL_SIZE }, () => {
    const uAlpha = uniform(0);
    const mat = disposables.track(
      new THREE.MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
      }),
    );
    const wp = positionWorld;
    const pCentered = uv().sub(0.5).mul(2.0);
    const rNorm = length(pCentered);
    // Razor-delicate concentric capillary meniscus wave crest + faint inner echo, feathered smoothly to 0 at edges
    const outerCrest = exp(pow(rNorm.sub(0.76).div(0.085), float(2.0)).negate());
    const innerEcho = exp(pow(rNorm.sub(0.48).div(0.095), float(2.0)).negate()).mul(0.36);
    const edgeFade = smoothstep(float(1.0), float(0.86), rNorm);
    const radialWave = outerCrest.add(innerEcho).mul(edgeFade);

    const l1 = exp(length(wp.sub(uLanternPos)).mul(-0.48));
    const l2 = exp(length(wp.sub(uPierLanternPos)).mul(-0.52));
    const warm = clamp(l1.add(l2.mul(0.8)).mul(uLanternStrength), float(0.0), float(1.0));
    mat.colorNode = mix(vec3(0.74, 0.94, 0.98), uLanternColor.mul(1.26), warm.mul(0.52));
    mat.opacityNode = radialWave.mul(uAlpha);
    const mesh = new THREE.Mesh(popRingGeo, mat);
    mesh.visible = false;
    mesh.renderOrder = 5;
    waterLayerGroup.add(mesh);
    return {
      active: false,
      age: 0,
      maxAge: 0.56,
      startRadius: 0.022,
      endRadius: 0.135,
      mesh,
      uAlpha,
    };
  });
  let bubblePopCursor = 0;
  let lastPopRingTime = -10;

  const triggerBubbleRipple = (x: number, z: number, strength = 0.72) => {
    const slot = bubbleRippleUniforms[bubbleRippleCursor % bubbleRippleUniforms.length];
    bubbleRippleCursor += 1;
    slot?.value.set(x, z, elapsed, strength);
  };

  const spawnBubblePopRing = (x: number, z: number, radius: number, strength: number) => {
    triggerBubbleRipple(x, z, strength);
    if (elapsed - lastPopRingTime < 0.11 || waterFill < 0.2) return;
    lastPopRingTime = elapsed;
    const ring = bubblePopRings[bubblePopCursor % BUBBLE_POP_POOL_SIZE];
    bubblePopCursor += 1;
    if (!ring) return;
    ring.active = true;
    ring.age = 0;
    ring.maxAge = 0.52 + Math.random() * 0.18;
    ring.startRadius = Math.max(0.024, radius * 1.45);
    ring.endRadius = 0.115 + radius * 2.4;
    ring.mesh.position.set(x, currentWaterY + 0.004, z);
    ring.mesh.scale.setScalar(ring.startRadius);
    ring.mesh.visible = true;
    ring.uAlpha.value = 0.24;
  };

  const spawnBubbleChain = (
    x: number,
    startY: number,
    z: number,
    count: number,
    spread = 0.045,
    baseRadius = 0.016,
  ) => {
    if (waterFill < 0.45) return;
    const clampedY = Math.min(currentWaterY - 0.055, startY);
    if (clampedY >= currentWaterY - 0.04) return;
    for (let i = 0; i < count; i++) {
      const b = underwaterBubbles[bubbleCursor % BUBBLE_POOL_SIZE];
      bubbleCursor += 1;
      if (!b) continue;
      const jitterX = (Math.random() - 0.5) * spread * 2;
      const jitterZ = (Math.random() - 0.5) * spread * 2;
      const r = baseRadius * (0.72 + Math.random() * 0.68);
      b.active = true;
      b.delay = i * (0.14 + Math.random() * 0.14);
      b.originX = x + jitterX;
      b.originZ = z + jitterZ;
      b.x = b.originX;
      b.y = clampedY - i * 0.018;
      b.z = b.originZ;
      b.radius = r;
      b.riseSpeed = 0.34 + r * 6.5 + Math.random() * 0.08;
      b.wobblePhase = Math.random() * Math.PI * 2;
      b.wobbleFreq = 2.8 + Math.random() * 1.8;
      b.wobbleAmp = 0.015 + Math.random() * 0.016;
      b.popStrength = i === 0 ? 0.78 : 0.46;
    }
  };

  // 5 curated submerged riverbed stone/piling/bobber vent pockets for occasional quiet bubble chains
  interface RiverbedBubbleVent {
    x: number;
    z: number;
    startY: number;
    cooldown: number;
    minInterval: number;
    maxInterval: number;
    minCount: number;
    maxCount: number;
  }
  const riverbedBubbleVents: RiverbedBubbleVent[] = [
    // Beneath the bow lantern & crimson fishing bobber
    {
      x: 4.02,
      z: 3.82,
      startY: -1.12,
      cooldown: 0.45,
      minInterval: 4.4,
      maxInterval: 7.8,
      minCount: 3,
      maxCount: 5,
    },
    // Pier stone lantern golden reflection pool & timber pilings
    {
      x: -0.32,
      z: 2.38,
      startY: -0.96,
      cooldown: 1.85,
      minInterval: 5.0,
      maxInterval: 8.6,
      minCount: 3,
      maxCount: 4,
    },
    // Front-center submerged river cobbles near the cutaway glass wall
    {
      x: 1.42,
      z: 5.38,
      startY: -1.35,
      cooldown: 3.1,
      minInterval: 5.2,
      maxInterval: 9.2,
      minCount: 3,
      maxCount: 5,
    },
    // Left-mid cove near rocky underwater slope
    {
      x: -2.08,
      z: 4.18,
      startY: -1.18,
      cooldown: 4.4,
      minInterval: 5.8,
      maxInterval: 9.8,
      minCount: 2,
      maxCount: 4,
    },
    // Shallow rocky shelf near the skiff stern
    {
      x: 0.85,
      z: 1.72,
      startY: -0.84,
      cooldown: 5.7,
      minInterval: 5.5,
      maxInterval: 9.4,
      minCount: 2,
      maxCount: 4,
    },
  ];

  // =========================================================================
  // 8. 65,536 WebGPU Compute Snowflakes Confined Cleanly to the Expanded Square Vignette Air Volume!
  // =========================================================================
  const snowPosBuffer = instancedArray(SNOW_PARTICLE_COUNT, 'vec3');
  const snowSeedBuffer = instancedArray(SNOW_PARTICLE_COUNT, 'vec3');

  const computeSnowInit = Fn(() => {
    const pos = snowPosBuffer.element(instanceIndex);
    const seed = snowSeedBuffer.element(instanceIndex);
    const h1 = hash(instanceIndex);
    const h2 = hash(instanceIndex.add(104729));
    const h3 = hash(instanceIndex.add(224737));
    const h4 = hash(instanceIndex.add(350377));

    // Tightly hug the expanded square floating vignette slab (x in [-6.3, 6.3], z in [-4.4, 7.8])
    const x = h1.sub(0.5).mul(12.6);
    const y = h2.mul(6.4).add(0.04);
    const z = h3.sub(0.5).mul(12.2).add(float(SLAB_CENTER_Z));
    pos.assign(vec3(x, y, z));
    seed.assign(
      vec3(h4.mul(6.28318), float(0.52).add(h1.mul(0.82)), float(0.42).add(h2.mul(0.95))),
    );
  })().compute(SNOW_PARTICLE_COUNT);

  const computeSnowUpdate = Fn(() => {
    const pos = snowPosBuffer.element(instanceIndex);
    const seed = snowSeedBuffer.element(instanceIndex);
    const dt = uDt.mul(uSnowSpeed);
    const phase = seed.x;
    const speedMul = seed.y;

    const swirlX = sin(uTime.mul(1.05).add(pos.y.mul(0.78)).add(phase)).mul(0.32);
    const swirlZ = cos(uTime.mul(0.9).add(pos.x.mul(0.65)).add(phase.mul(1.2))).mul(0.32);

    const next = pos.add(
      vec3(uWindVec.x.add(swirlX), float(-0.74), uWindVec.z.add(swirlZ)).mul(speedMul).mul(dt),
    );
    const wrappedX = next.x.add(6.3).mod(12.6).add(12.6).mod(12.6).sub(6.3);
    const wrappedY = next.y.mod(6.4).add(6.4).mod(6.4);
    const zLocal = next.z.sub(float(SLAB_CENTER_Z));
    const wrappedZ = zLocal
      .add(6.1)
      .mod(12.2)
      .add(12.2)
      .mod(12.2)
      .sub(6.1)
      .add(float(SLAB_CENTER_Z));
    pos.assign(vec3(wrappedX, wrappedY, wrappedZ));
  })().compute(SNOW_PARTICLE_COUNT);

  const snowMat = disposables.track(
    new THREE.SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
    }),
  );
  {
    const p = snowPosBuffer.element(instanceIndex);
    const s = snowSeedBuffer.element(instanceIndex);
    const radial = length(uv().sub(0.5)).mul(2);
    const discRaw = smoothstep(float(1.0), float(0.18), radial);
    const disc = pow(discRaw, float(1.12));

    // Warm golden bokeh catch near the bow oil-paper lantern, pier stone lantern & cozy cottage windows!
    const warm1 = exp(length(p.sub(uLanternPos)).mul(-0.72));
    const warm2 = exp(length(p.sub(uPierLanternPos)).mul(-0.76));
    const warm3 = exp(length(p.sub(vec3(-3.65, 1.35, -1.55))).mul(-0.68));
    const warmCatch = warm1.add(warm2.mul(0.92)).add(warm3.mul(0.85)).mul(uLanternStrength);

    // Smoothly fade snowflakes to 0 right at the outer slab perimeter & upper crown (keeps outer #000000 void clean!)
    const fadeX = smoothstep(float(6.25), float(4.2), abs(p.x));
    const fadeZ = smoothstep(float(6.05), float(4.0), abs(p.z.sub(float(SLAB_CENTER_Z))));
    const fadeY = smoothstep(float(0.04), float(0.32), p.y).mul(
      smoothstep(float(6.2), float(3.8), p.y),
    );
    const camDist = length(cameraPosition.sub(p));
    // Softly fade & scale down very close lens flakes while keeping crisp mobile-readable winter flurries across all shots!
    const camNearFade = smoothstep(float(2.2), float(5.4), camDist);
    const closeUpScale = smoothstep(float(5.0), float(16.0), camDist).mul(0.36).add(0.64);
    const closeUpAlpha = mix(
      float(0.62),
      float(0.92),
      smoothstep(float(6.5), float(16.5), camDist),
    );

    // Crisp, airy winter snowfall tuned for 8,192 compute flakes (~7k crisp visible flakes at 8× lower GPU overdraw!)
    const flakeVis = smoothstep(float(0.06), float(0.32), hash(instanceIndex.add(9187)));
    const litAirBoost = mix(
      float(0.72),
      float(1.0),
      clamp(warmCatch.mul(1.15), float(0), float(1)),
    );

    snowMat.positionNode = p;
    snowMat.scaleNode = s.z
      .mul(0.038)
      .mul(closeUpScale)
      .mul(mix(float(1.0), float(1.2), clamp(warmCatch, float(0), float(1))));
    snowMat.colorNode = mix(
      uSnowTint.mul(1.12),
      uLanternColor.mul(1.42),
      clamp(warmCatch, float(0), float(0.85)),
    );
    snowMat.opacityNode = disc
      .mul(fadeX)
      .mul(fadeZ)
      .mul(fadeY)
      .mul(camNearFade)
      .mul(flakeVis)
      .mul(litAirBoost)
      .mul(closeUpAlpha);
  }

  const snowSprites = new THREE.Sprite(snowMat);
  snowSprites.count = SNOW_PARTICLE_COUNT;
  snowSprites.frustumCulled = false;
  snowSprites.renderOrder = 12;
  snowLayerGroup.add(snowSprites);

  void renderer.computeAsync(computeSnowInit).catch(() => {
    renderer.compute(computeSnowInit);
  });

  // =========================================================================
  // 9. TSL HDR RenderPipeline (High-Threshold Bloom: ONLY practical lanterns & ember core glow!)
  // =========================================================================
  const renderPipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  const scenePassColor = scenePass.getTextureNode('output');
  const bloomPass = bloom(scenePassColor, 0.28, 0.42, 1.52);
  renderPipeline.outputNode = scenePassColor.add(bloomPass);

  // =========================================================================
  // 9b. Procedural Winter River Web Audio Soundscape + Hydraulic Water Fill/Drain & Layer Toggles!
  // =========================================================================
  const soundscape = new SoundscapeController();
  soundscape.addAmbientLayer('winter-wind', 'winterWind', { gain: 0.26, pan: -0.22 });
  soundscape.addAmbientLayer('river-lap', 'riverLap', { gain: 0.3, pan: 0.25 });
  soundscape.addAmbientLayer('water-surge', 'oceanLap', { gain: 0.0, pan: 0.14, filterHz: 620 });
  soundscape.addAmbientLayer('hearth-crackle', 'fireCrackle', { gain: 0.2, pan: -0.34 });
  disposables.add(() => soundscape.dispose());

  // Interruptible Physical Hydraulic Fill/Drain State (~2.4s fill/drain)
  const WATER_FLOOR_Y = -2.16;
  let waterTargetEnabled = true;
  let waterFill = 1.0;
  let waterVel = 0.0;
  let currentWaterY = WATER_Y;
  let wetHighWaterY = WATER_Y + 0.24;
  let rodStowT = 0.0; // 0 = cast & fishing, 1 = reeled in & stowed
  let lineExtendT = 1.0; // 1 = bobber on water, 0 = reeled up near rod tip
  let prevBoatGrounded = false;
  let lastAudioModTime = -1;

  const setWaterTargetInternal = (enabled: boolean) => {
    if (waterTargetEnabled === enabled) return;
    waterTargetEnabled = enabled;
    if (!enabled) {
      // Immediately startle all swimming fish so they flee cleanly as soon as draining starts!
      for (const fish of swimmingFish) {
        fish.startleBoost = Math.max(fish.startleBoost, 1.0);
      }
      soundscape.playEffect('woodenCreak', { gain: 0.28, pitch: 1.08, pan: 0.24 });
    }
  };

  const setWaterEnabled = (enabled: boolean) => {
    setWaterTargetInternal(enabled);
    // Keep Studio Inspector `Water` layer toggle 100% synchronized with director hook calls!
    viewportControls?.setLayerVisible('water', enabled);
  };

  const setParticlesVisible = (visible: boolean) => {
    snowLayerGroup.visible = visible;
    smokeLayerGroup.visible = visible;
    viewportControls?.setLayerVisible('snow', visible);
  };

  let lanternsVisible = true;
  if (viewportControls) {
    disposables.add(viewportControls.registerSoundscape(soundscape));
    disposables.add(
      viewportControls.registerLayerToggles([
        {
          id: 'water',
          label: 'Water',
          visible: true,
          onChange: (visible) => {
            setWaterTargetInternal(visible);
          },
        },
        {
          id: 'snow',
          label: 'Snow',
          visible: true,
          onChange: (visible) => {
            snowLayerGroup.visible = visible;
          },
        },
        {
          id: 'lanterns',
          label: 'Lanterns',
          visible: true,
          onChange: (visible) => {
            lanternsVisible = visible;
          },
        },
        {
          id: 'wildlife',
          label: 'Wildlife',
          visible: true,
          onChange: (visible) => {
            wildlifeGroup.visible = visible;
          },
        },
      ]),
    );
  }

  // =========================================================================
  // 10. Direct-on-Canvas Interactions (Zero Panel Required!)
  // =========================================================================
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -WATER_Y);
  const hitPoint = new THREE.Vector3();

  let pointerDownX = 0;
  let pointerDownY = 0;
  let pointerDownTime = 0;
  let boatRockVel = 0;
  let boatRockAngle = 0;
  let bobberNibbleVel = 0;
  let bobberNibbleDisp = 0;
  let lanternPulse = 0;
  let lanternMode = 1;
  const worldLanternPos = new THREE.Vector3();
  const worldPierLanternPos = new THREE.Vector3();
  const worldBobberPos = new THREE.Vector3();
  const worldSteamOrigin = new THREE.Vector3();
  const tmpVec = new THREE.Vector3();
  const tmpTan = new THREE.Vector3();
  const rodTipBoatLocal = new THREE.Vector3();
  const bobberBoatTarget = new THREE.Vector3();
  const bobberBoatReeled = new THREE.Vector3();
  const lineStartLocal = new THREE.Vector3();
  const lineEndLocal = new THREE.Vector3();
  const lineDeltaLocal = new THREE.Vector3();
  const upAxisY = new THREE.Vector3(0, 1, 0);
  const boatInvMatrix = new THREE.Matrix4();
  const bobberWaterWorld = new THREE.Vector3();
  const fishSteerPos = new THREE.Vector3();
  const fishDirVec = new THREE.Vector3();

  const triggerRipple = (x = worldBobberPos.x, z = worldBobberPos.z, strength = 1.0) => {
    const slot = rippleUniforms[rippleCursor % rippleUniforms.length];
    rippleCursor += 1;
    slot?.value.set(x, z, elapsed, strength);

    // Gently startle any swimming fish near a strong water splash + play subtle water plop sound!
    if (strength >= 0.9) {
      soundscape.playEffect('waterPlop', {
        gain: Math.min(0.65, 0.32 * strength),
        pitch: 0.92 + Math.random() * 0.18,
        pan: THREE.MathUtils.clamp(x / SLAB_HALF_X, -0.8, 0.8),
      });
      for (const fish of swimmingFish) {
        const d = Math.hypot(fish.rig.root.position.x - x, fish.rig.root.position.z - z);
        if (d < 2.65) {
          fish.startleBoost = Math.max(fish.startleBoost, 1.0 - d / 2.65);
        }
      }
    }
  };

  const launchHeron = () => {
    if (heroHeronState.phase === 'perched') {
      heroHeronState.phase = 'crouch';
      heroHeronState.timer = 0;
    } else if (heroHeronTree) {
      // If already in flight, still shudder its home pine cleanly on demand!
      spawnTreeSnowCascade(heroHeronTree, 280, 1.0);
      soundscape.playEffect('heronSwoosh', { gain: 0.45, pan: -0.2 });
    }
  };

  const triggerTreeSnowfall = (treeIdx?: number) => {
    const idx =
      treeIdx !== undefined
        ? Math.max(0, Math.min(spruceForest.trees.length - 1, Math.floor(treeIdx)))
        : heroHeronTreeIdx;
    const tree = spruceForest.trees[idx];
    if (!tree) return;
    spawnTreeSnowCascade(tree, 300, 1.05);
    if (idx === heroHeronTreeIdx && heroHeronState.phase === 'perched') {
      heroHeronState.phase = 'crouch';
      heroHeronState.timer = 0;
    }
  };

  const pulseLantern = () => {
    lanternMode = (lanternMode + 1) % 3;
    lanternPulse = 1.0;
    boatRockVel += 0.22;
    soundscape.playEffect('woodenCreak', { gain: 0.42, pan: 0.28 });
    triggerRipple(worldBobberPos.x, worldBobberPos.z, 1.25);
  };

  const setShot = (shotId: number) => {
    const spec = CAMERA_SHOTS.find((s) => s.id === shotId);
    if (!spec) return;
    activeShotId = spec.id;
    desiredCamPos.set(...spec.position);
    desiredTarget.set(...spec.target);
    cinemaDriftEnabled = Boolean(spec.drift);
    if (spec.drift) {
      cinemaOrbitAngle = Math.atan2(
        spec.position[0] - spec.target[0],
        spec.position[2] - spec.target[2],
      );
    }
    transitionActive = true;
  };

  const setMood = (mood: RiverMoodId) => {
    if (!(mood in MOOD_PALETTES)) return;
    targetMood = mood;
  };

  const cycleMood = (): RiverMoodId => {
    const idx = MOOD_ORDER.indexOf(targetMood);
    const next = MOOD_ORDER[(idx + 1) % MOOD_ORDER.length] ?? 'moonlit-night';
    setMood(next);
    return next;
  };

  const onPointerDown = (event: PointerEvent) => {
    pointerDownX = event.clientX;
    pointerDownY = event.clientY;
    pointerDownTime = performance.now();
  };

  const onPointerUp = (event: PointerEvent) => {
    const moveDist = Math.hypot(event.clientX - pointerDownX, event.clientY - pointerDownY);
    const pressMs = performance.now() - pointerDownTime;
    if (moveDist > 7 || pressMs > 360) return;

    const rect = canvas.getBoundingClientRect();
    pointerNdc.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointerNdc, camera);

    if (raycaster.intersectObject(heroBoat.hitProxy, false).length > 0) {
      pulseLantern();
      return;
    }

    // Clicking ANY of the 7 pine trees triggers whole-tree elastic spring shudder + powdery snow cascade
    // (and startles the Hero Perching Night Heron into flight if perched on that tree!)
    const pineHits = raycaster.intersectObjects(pineHitProxies, false);
    if (pineHits.length > 0) {
      const hitIdx = pineHits[0]?.object.userData.pineTreeIndex as number | undefined;
      if (typeof hitIdx === 'number') {
        triggerTreeSnowfall(hitIdx);
        return;
      }
    }

    if (waterFill > 0.25 && raycaster.ray.intersectPlane(waterPlane, hitPoint)) {
      if (slabSignedDistance(hitPoint.x, hitPoint.z) < -0.05) {
        triggerRipple(hitPoint.x, hitPoint.z, 1.35);
        if (Math.hypot(hitPoint.x - 2.05, hitPoint.z - 1.85) < 2.8) {
          boatRockVel += 0.14;
        }
      }
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    ) {
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === '1' || event.key === '2' || event.key === '3' || event.key === '4') {
      setShot(Number(event.key));
    } else if (event.key.toLowerCase() === 'c') {
      cycleMood();
    }
  };

  canvas.addEventListener('pointerdown', onPointerDown, { passive: true });
  canvas.addEventListener('pointerup', onPointerUp, { passive: true });
  window.addEventListener('keydown', onKeyDown);

  const searchParams = new URLSearchParams(window.location.search);
  const queryMood = searchParams.get('mood') as RiverMoodId | null;
  if (queryMood && queryMood in MOOD_PALETTES) {
    setMood(queryMood);
  }
  const queryShot = Number(searchParams.get('shot'));
  if (queryShot >= 1 && queryShot <= 4) {
    setShot(queryShot);
  }

  let lastObservedParamMood: RiverMoodId = params.mood;
  let lastObservedAutoDrift: boolean = params.autoDrift;

  setTelemetryExtra({
    entities: SNOW_PARTICLE_COUNT,
    entityLabel: `snow · ${MOOD_PALETTES[targetMood].label}`,
  });

  const controller: ThreeWebGPUController = {
    update(dt, _elapsed) {
      const paused = dt === 0;
      if (params.mood !== lastObservedParamMood) {
        lastObservedParamMood = params.mood;
        targetMood = params.mood;
      }
      if (params.autoDrift !== lastObservedAutoDrift) {
        lastObservedAutoDrift = params.autoDrift;
        cinemaDriftEnabled = params.autoDrift;
      }
      uSnowSpeed.value = params.snowSpeed;
      uMistDensity.value = params.mistDensity;
      uSnowCoverage.value = params.snowCoverage;

      // Smoothly crossfade lighting mood
      const moodTarget = MOOD_PALETTES[targetMood];
      const colorLerp = 1 - Math.exp(-Math.max(Math.min(dt, 0.05), 0.016) * 3.4);

      activePalette.bgInner.lerp(moodTarget.bgInner, colorLerp);
      activePalette.bgOuter.lerp(moodTarget.bgOuter, colorLerp);
      activePalette.keyColor.lerp(moodTarget.keyColor, colorLerp);
      activePalette.rimColor.lerp(moodTarget.rimColor, colorLerp);
      activePalette.fillColor.lerp(moodTarget.fillColor, colorLerp);
      activePalette.fillGround.lerp(moodTarget.fillGround, colorLerp);
      activePalette.snowTint.lerp(moodTarget.snowTint, colorLerp);
      activePalette.lanternColor.lerp(moodTarget.lanternColor, colorLerp);
      activePalette.waterShallow.lerp(moodTarget.waterShallow, colorLerp);
      activePalette.waterDeep.lerp(moodTarget.waterDeep, colorLerp);
      activePalette.waterTint.lerp(moodTarget.waterTint, colorLerp);

      activePalette.keyIntensity +=
        (moodTarget.keyIntensity - activePalette.keyIntensity) * colorLerp;
      activePalette.rimIntensity +=
        (moodTarget.rimIntensity - activePalette.rimIntensity) * colorLerp;
      activePalette.fillIntensity +=
        (moodTarget.fillIntensity - activePalette.fillIntensity) * colorLerp;
      activePalette.envIntensity +=
        (moodTarget.envIntensity - activePalette.envIntensity) * colorLerp;
      activePalette.lanternBoost +=
        (moodTarget.lanternBoost - activePalette.lanternBoost) * colorLerp;
      activePalette.reflectionGain +=
        (moodTarget.reflectionGain - activePalette.reflectionGain) * colorLerp;
      activePalette.exposure += (moodTarget.exposure - activePalette.exposure) * colorLerp;

      uSnowTint.value.copy(activePalette.snowTint);
      uLanternColor.value.copy(activePalette.lanternColor);
      uWaterShallow.value.copy(activePalette.waterShallow);
      uWaterDeep.value.copy(activePalette.waterDeep);
      uWaterTint.value.copy(activePalette.waterTint);
      uReflectionGain.value = activePalette.reflectionGain;

      backdrop.setColors(activePalette.bgInner, activePalette.bgOuter);
      aquariumWalls.setColors(activePalette.waterShallow, activePalette.waterDeep);
      keyLight.color.copy(activePalette.keyColor);
      keyLight.intensity = activePalette.keyIntensity;
      rimLight.color.copy(activePalette.rimColor);
      rimLight.intensity = activePalette.rimIntensity;
      hemiLight.color.copy(activePalette.fillColor);
      hemiLight.groundColor.copy(activePalette.fillGround);
      hemiLight.intensity = activePalette.fillIntensity;
      scene.environmentIntensity = activePalette.envIntensity;
      renderer.toneMappingExposure = activePalette.exposure;

      // Always keep camera smooth & orbitable (even during Space Bullet-Time snow freeze!)
      if (cinemaDriftEnabled) {
        cinemaOrbitAngle += 0.0024;
        const radius = 27.6;
        desiredCamPos.set(
          Math.sin(cinemaOrbitAngle) * radius,
          15.4 + Math.sin(cinemaOrbitAngle * 0.8) * 0.9,
          SLAB_CENTER_Z + Math.cos(cinemaOrbitAngle) * radius,
        );
        desiredTarget.set(-0.05, 0.45, 1.45);
        const driftLerp = 1 - Math.exp(-0.016 * 2.2);
        camera.position.lerp(desiredCamPos, driftLerp);
        controls.target.lerp(desiredTarget, driftLerp);
      } else if (transitionActive) {
        const camLerp = 1 - Math.exp(-0.016 * 4.8);
        camera.position.lerp(desiredCamPos, camLerp);
        controls.target.lerp(desiredTarget, camLerp);
        if (
          camera.position.distanceTo(desiredCamPos) < 0.03 &&
          controls.target.distanceTo(desiredTarget) < 0.025
        ) {
          transitionActive = false;
        }
      }
      controls.update();

      // Strict above-water & above-terrain camera elevation floor so NO orbit/zoom can ever clip underwater (`c4`)!
      const camInSlab = slabSignedDistance(camera.position.x, camera.position.z) < 1.2;
      const camTerrainH = camInSlab
        ? sampleTerrainHeight(
            THREE.MathUtils.clamp(camera.position.x, -SLAB_HALF_X, SLAB_HALF_X),
            THREE.MathUtils.clamp(
              camera.position.z,
              SLAB_CENTER_Z - SLAB_HALF_Z,
              SLAB_CENTER_Z + SLAB_HALF_Z,
            ),
          )
        : WATER_Y;
      const minCamY = Math.max(WATER_Y + 0.52, camTerrainH + 0.46);
      if (camera.position.y < minCamY) {
        camera.position.y = minCamY;
        controls.update();
      }
      if (controls.target.y < -0.65) {
        controls.target.y = -0.65;
        controls.update();
      }

      // Advance simulation (Space pauses dt -> Bullet-Time freeze!)
      const simDt = paused ? 0 : Math.min(dt, 0.05);
      elapsed += simDt;
      uTime.value = elapsed;
      uDt.value = simDt;

      // =====================================================================
      // Physical Interruptible Hydraulic Water Fill/Drain (~2.4s fill/drain!)
      // =====================================================================
      const targetFill = waterTargetEnabled ? 1.0 : 0.0;
      if (simDt > 0) {
        const diff = targetFill - waterFill;
        const maxSpeed = waterTargetEnabled ? 0.44 : 0.46;
        const desiredVel =
          Math.abs(diff) > 0.001
            ? Math.sign(diff) * Math.min(maxSpeed, Math.abs(diff) * 2.8 + 0.14)
            : 0;
        const accelLerp = 1 - Math.exp(-simDt * 6.5);
        waterVel += (desiredVel - waterVel) * accelLerp;
        waterFill = THREE.MathUtils.clamp(waterFill + waterVel * simDt, 0, 1);
        if (Math.abs(targetFill - waterFill) < 0.0008 && Math.abs(waterVel) < 0.025) {
          waterFill = targetFill;
          waterVel = 0;
        }
      }
      // Organic hydraulic basin curve (slightly fuller rise at mid-depth, gentle settling at rim)
      const hydraulicLevelT = waterFill * waterFill * (3 - 2 * waterFill) * 0.25 + waterFill * 0.75;
      currentWaterY = THREE.MathUtils.lerp(WATER_FLOOR_Y, WATER_Y, hydraulicLevelT);
      uWaterLevel.value = currentWaterY;
      uWaterFill.value = waterFill;
      const surgeAmt = Math.min(1.0, Math.abs(waterVel) * 2.25);
      uWaterSurge.value +=
        (surgeAmt - uWaterSurge.value) * (1 - Math.exp(-Math.max(simDt, 0.016) * 7.0));

      // Receding wetness memory: freshly exposed riverbed stones & banks stay dark/glossy then slowly dry!
      const liveWetCeiling = currentWaterY + 0.22;
      if (liveWetCeiling >= wetHighWaterY) {
        wetHighWaterY = liveWetCeiling;
      } else if (simDt > 0) {
        wetHighWaterY += (liveWetCeiling - wetHighWaterY) * (1 - Math.exp(-simDt * 0.2));
      }
      uWetHighWater.value = wetHighWaterY;

      // Sync water plane, dynamic aquarium walls, shoreline ice skim, god rays & raycast plane to `currentWaterY`!
      waterMesh.position.y = currentWaterY;
      waterPlane.constant = -currentWaterY;
      waterLayerGroup.visible = waterFill > 0.002;
      shoreIceMat.opacity = 0.16 * THREE.MathUtils.smoothstep(waterFill, 0.72, 0.96);
      shoreIceMat.visible = waterFill > 0.72;
      const godRayVis = THREE.MathUtils.smoothstep(waterFill, 0.25, 0.88);
      underwaterGodRays.mesh.visible = godRayVis > 0.01;
      underwaterGodRays.mesh.scale.y = Math.max(0.05, waterFill);
      underwaterGodRays.mesh.position.y = (1 - waterFill) * -1.02;
      underwaterGodRays.uniforms.intensity.value = 0.028 * godRayVis;

      // Subtle procedural Web Audio hydraulic rushing swell modulated by `|d(waterFill)/dt|` (respects mute!)
      if (elapsed - lastAudioModTime >= 0.06) {
        lastAudioModTime = elapsed;
        soundscape.setLayerGain('river-lap', 0.3 * waterFill, 0.14);
        soundscape.setLayerGain('water-surge', Math.min(0.46, Math.abs(waterVel) * 0.96), 0.12);
      }

      aquariumWalls.update(elapsed);
      underwaterGodRays.update(elapsed);

      // Calm natural ambient winter breeze (never driven by cursor movement!)
      uWindVec.value.set(params.windBias.x * 1.45, -0.58, params.windBias.y * 1.45);

      // Gentle breeze sway on bamboo & sedge
      accentBamboo.rotation.z = Math.sin(elapsed * 0.88) * 0.012 - uWindVec.value.x * 0.01;
      shorelineSedge.rotation.z = Math.sin(elapsed * 1.3) * 0.018 - uWindVec.value.x * 0.014;

      // Skiff buoyancy, spring rocking & smooth grounding onto riverbed cobbles when water drains!
      boatRockVel += -boatRockAngle * 6.0 * simDt;
      boatRockVel *= Math.exp(-2.2 * simDt);
      boatRockAngle += boatRockVel * simDt;

      const rawBoatFloatY = currentWaterY + BOAT_FLOAT_DRAFT;
      const groundT =
        1 - THREE.MathUtils.smoothstep(rawBoatFloatY, BOAT_REST_Y, BOAT_REST_Y + 0.36);
      const floatWeight = 1 - groundT;
      uBoatInWater.value = floatWeight * THREE.MathUtils.smoothstep(waterFill, 0.04, 0.16);
      const isBoatGrounded = groundT > 0.65;
      if (isBoatGrounded !== prevBoatGrounded) {
        prevBoatGrounded = isBoatGrounded;
        soundscape.playEffect('woodenCreak', {
          gain: 0.34,
          pitch: isBoatGrounded ? 0.88 : 1.06,
          pan: 0.25,
        });
      }

      const surgeBob = Math.sin(elapsed * 4.4) * 0.014 * uWaterSurge.value * floatWeight;
      const boatFloatTargetY =
        Math.max(BOAT_REST_Y, rawBoatFloatY) +
        (Math.sin(elapsed * 1.15) * 0.011 + surgeBob) * floatWeight;
      heroBoat.boatGroup.position.y = boatFloatTargetY;
      heroBoat.boatGroup.rotation.z = THREE.MathUtils.lerp(
        Math.sin(elapsed * 0.85) * 0.014 + boatRockAngle * 0.24,
        BOAT_REST_PITCH,
        groundT,
      );
      heroBoat.boatGroup.rotation.x = THREE.MathUtils.lerp(
        Math.cos(elapsed * 1.05) * 0.013 + boatRockAngle,
        BOAT_REST_ROLL,
        groundT,
      );

      // 3 Practical Warm Lantern / Stove / Stone-Lantern Flickers (respecting `Lanterns` layer toggle!)
      const lVis = lanternsVisible ? 1 : 0;
      lanternPulse *= Math.exp(-3.2 * Math.max(simDt, 0.016));
      const modeScale = lanternMode === 0 ? 0.36 : lanternMode === 2 ? 1.52 : 1.0;
      const flicker1 = 0.95 + Math.sin(elapsed * 7.2) * 0.036 + Math.sin(elapsed * 13.7) * 0.022;
      const flicker2 = 0.94 + Math.cos(elapsed * 6.4) * 0.04 + Math.sin(elapsed * 11.9) * 0.024;
      const effectiveLantern =
        (params.lanternGlow * activePalette.lanternBoost * modeScale * flicker1 +
          lanternPulse * 0.85) *
        lVis;

      heroBoat.lanternPivot.rotation.z =
        Math.sin(elapsed * 1.65) * 0.055 - uWindVec.value.x * 0.03 - boatRockAngle * 0.55;
      heroBoat.lanternPivot.rotation.x = Math.cos(elapsed * 1.38) * 0.04 - uWindVec.value.z * 0.026;

      heroBoat.lanternLight.color.copy(activePalette.lanternColor);
      heroBoat.lanternLight.intensity = 5.6 * effectiveLantern;
      pandaKeyFill.intensity = 1.65 * (0.45 + 0.55 * effectiveLantern);
      lanternPaperMat.emissive.copy(activePalette.lanternColor);
      lanternPaperMat.emissiveIntensity = 4.0 * effectiveLantern;
      uLanternStrength.value = effectiveLantern;

      // Pier carved stone lantern downward golden SpotLight pool + restrained firebox glow (dark thick stone roof!)
      stoneLantern.light.color.copy(activePalette.lanternColor);
      stoneLantern.light.intensity =
        9.2 * params.lanternGlow * activePalette.lanternBoost * flicker2 * lVis;
      stoneLantern.fireboxGlow.color.copy(activePalette.lanternColor);
      stoneLantern.fireboxGlow.intensity =
        1.05 * params.lanternGlow * activePalette.lanternBoost * flicker2 * lVis;
      candleFlameMat.emissiveIntensity = 4.6 * flicker2 * lVis;

      // Interior charcoal clay stove glow + animated rising warm steam wisps from celadon kettle!
      const emberPulse = 0.88 + Math.sin(elapsed * 3.8) * 0.12;
      heroBoat.brazierLight.intensity = 1.45 * emberPulse * (0.65 + effectiveLantern * 0.25) * lVis;
      emberGlowMat.emissiveIntensity = 3.6 * emberPulse * lVis;

      // Cottage cozy hearth & doorway eave lantern warm breathing flicker
      const hearthFlicker =
        0.94 + Math.sin(elapsed * 5.6) * 0.04 + Math.cos(elapsed * 11.3) * 0.025;
      cottage.porchLight.color.copy(activePalette.lanternColor);
      cottage.porchLight.intensity =
        3.5 * params.lanternGlow * activePalette.lanternBoost * hearthFlicker * lVis;
      cottage.windowLight.color.copy(activePalette.lanternColor);
      cottage.windowLight.intensity =
        2.5 * params.lanternGlow * activePalette.lanternBoost * hearthFlicker * lVis;
      cottageWindowGlowMat.emissive.copy(activePalette.lanternColor);
      cottageWindowGlowMat.emissiveIntensity =
        2.25 * params.lanternGlow * activePalette.lanternBoost * hearthFlicker * lVis;
      cottageLanternMat.emissive.copy(activePalette.lanternColor);
      cottageLanternMat.emissiveIntensity = 3.2 * hearthFlicker * lVis;
      cottage.eaveLanternPivot.rotation.z =
        Math.sin(elapsed * 1.45 + 0.8) * 0.048 - uWindVec.value.x * 0.022;

      // Causal Fishing Rod Reel-in / Stow & Cast-Out Choreography!
      // Drain starts -> IMMEDIATELY reels line/bobber cleanly out of water and lifts/stows rod beside shoulder!
      // Fill completes (`waterFill >= 0.94`) -> lowers rod back out, extends line & drops bobber with splash ripple!
      const wantsFishing = waterTargetEnabled && waterFill >= 0.94;
      const prevLineExtend = lineExtendT;
      if (simDt > 0) {
        if (!wantsFishing) {
          // Fast clean reel-in FIRST while simultaneously raising & stowing the bamboo rod
          lineExtendT = Math.max(0, lineExtendT - simDt * 2.55);
          rodStowT = Math.min(1, rodStowT + simDt * 1.48);
        } else {
          // Cast rod smoothly back out, then drop line & bobber cleanly onto the calm refilled water surface!
          rodStowT = Math.max(0, rodStowT - simDt * 1.38);
          if (rodStowT < 0.26) {
            lineExtendT = Math.min(1, lineExtendT + simDt * 2.65);
          }
        }
      }
      const stowEase = rodStowT * rodStowT * (3 - 2 * rodStowT);
      const castArc =
        wantsFishing && rodStowT > 0.02 && rodStowT < 0.85
          ? Math.sin(rodStowT * Math.PI) * 0.14
          : 0;
      // Smoothly lift & angle bamboo rod back into relaxed resting posture beside the panda/canopy when stowed
      heroBoat.rodPivot.rotation.set(
        -0.24 * stowEase,
        -0.56 * stowEase,
        0.74 * stowEase + castArc + bobberNibbleDisp * 0.85 * lineExtendT,
      );
      if (heroBoat.pandaHead) {
        heroBoat.pandaHead.rotation.z = -0.06 + stowEase * 0.14;
        heroBoat.pandaHead.rotation.y = -stowEase * 0.24;
      }

      // Floating crimson bobber nibble spring + underwater bait gentle current sway!
      bobberNibbleVel += -bobberNibbleDisp * 32.0 * simDt;
      bobberNibbleVel *= Math.exp(-4.5 * simDt);
      bobberNibbleDisp += bobberNibbleVel * simDt;

      heroBoat.boatGroup.updateMatrixWorld(true);
      // Keep hemp mooring line dynamically anchored between jetty bollard & rising/falling stern ring!
      updateMooringRope();

      heroBoat.lanternCoreMesh.getWorldPosition(worldLanternPos);
      uLanternPos.value.copy(worldLanternPos);
      stoneLantern.candleFlame.getWorldPosition(worldPierLanternPos);
      uPierLanternPos.value.copy(worldPierLanternPos);

      // Compute live rod tip in boat local space and interpolate bobber smoothly between reeled tip & water surface!
      rodTipBoatLocal.copy(heroBoat.rodTipInPivot).applyMatrix4(heroBoat.rodPivot.matrix);
      bobberBoatReeled.set(
        rodTipBoatLocal.x + Math.sin(elapsed * 2.2) * 0.012,
        rodTipBoatLocal.y - 0.16,
        rodTipBoatLocal.z,
      );
      // Project cast target bobber world Y cleanly onto `currentWaterY` (accounting for boat float draft)
      bobberWaterWorld.set(2.8, 0, 0.52).applyMatrix4(heroBoat.boatGroup.matrixWorld);
      bobberWaterWorld.y =
        currentWaterY +
        0.012 +
        Math.sin(elapsed * 2.6) * 0.01 +
        Math.max(-0.042, Math.min(0.028, bobberNibbleDisp));
      boatInvMatrix.copy(heroBoat.boatGroup.matrixWorld).invert();
      bobberBoatTarget.copy(bobberWaterWorld).applyMatrix4(boatInvMatrix);

      const lineEase = lineExtendT * lineExtendT * (3 - 2 * lineExtendT);
      heroBoat.bobberMesh.position.lerpVectors(bobberBoatReeled, bobberBoatTarget, lineEase);
      // Gentle pendulum swing on reeled-in bobber & underwater bait
      const swingBoost = (1 - lineEase) * 0.18;
      heroBoat.baitPivot.rotation.z =
        Math.sin(elapsed * 1.85) * (0.09 + swingBoost) + bobberNibbleDisp * 2.2 * lineEase;
      heroBoat.baitPivot.rotation.x = Math.cos(elapsed * 1.42) * (0.07 + swingBoost * 0.7);

      // Stretch dynamic silk fishing line cleanly from live rod tip to bobber top!
      lineStartLocal.copy(rodTipBoatLocal);
      lineEndLocal.copy(heroBoat.bobberMesh.position);
      lineEndLocal.y += 0.045;
      lineDeltaLocal.subVectors(lineEndLocal, lineStartLocal);
      const lineLen = Math.max(0.02, lineDeltaLocal.length());
      heroBoat.lineMesh.position.copy(lineStartLocal).add(lineEndLocal).multiplyScalar(0.5);
      heroBoat.lineMesh.scale.set(1, lineLen, 1);
      heroBoat.lineMesh.quaternion.setFromUnitVectors(upAxisY, lineDeltaLocal.normalize());

      heroBoat.boatGroup.updateMatrixWorld(true);
      heroBoat.bobberMesh.getWorldPosition(worldBobberPos);
      uFloatPos.value.set(worldBobberPos.x, worldBobberPos.z);
      uBobberActive.value =
        THREE.MathUtils.smoothstep(lineExtendT, 0.82, 0.98) *
        THREE.MathUtils.smoothstep(waterFill, 0.85, 0.96);

      // Trigger crisp cast-impact splash ripple & water plop sound the moment the cast bobber lands!
      if (wantsFishing && prevLineExtend < 0.95 && lineExtendT >= 0.95) {
        bobberNibbleVel = -0.44;
        triggerRipple(worldBobberPos.x, worldBobberPos.z, 1.38);
        soundscape.playEffect('waterPlop', { gain: 0.5, pitch: 1.06, pan: 0.36 });
      }

      // Rising warm steam wisps from celadon wine kettle
      worldSteamOrigin.copy(heroBoat.steamOriginLocal).applyMatrix4(heroBoat.boatGroup.matrixWorld);
      for (const wisp of steamWisps) {
        const life = (elapsed * 0.42 + wisp.phase) % 1;
        const rise = life * 0.46;
        const driftX = Math.sin(elapsed * 1.4 + wisp.phase * 6.28) * 0.055 * life;
        const driftZ = Math.cos(elapsed * 1.1 + wisp.phase * 6.28) * 0.045 * life;
        wisp.sprite.position.set(
          worldSteamOrigin.x + driftX,
          worldSteamOrigin.y + rise,
          worldSteamOrigin.z + driftZ,
        );
        const sc = 0.09 + life * 0.2;
        wisp.sprite.scale.set(sc, sc, 1);
        wisp.uOpacity.value = Math.sin(life * Math.PI) * 0.36;
      }

      // Organically curling, wind-swept billowing woodsmoke plume emerging from the stone chimney flue!
      for (const wisp of chimneySmokeWisps) {
        const life = (elapsed * 0.165 + wisp.phase) % 1;
        // Buoyant decelerating rise + quadratic leeward breeze bend + helical eddy curl
        const rise = life ** 0.84 * 2.28;
        const bend = life * life;
        const curlAmp = 0.035 + life * 0.24;
        const curlAngle = elapsed * 1.15 + wisp.seed * 2.4 + life * 4.4;
        const windDriftX = (uWindVec.value.x * 1.45 + 0.46) * bend + Math.cos(curlAngle) * curlAmp;
        const windDriftZ = (uWindVec.value.z * 1.45 - 0.18) * bend + Math.sin(curlAngle) * curlAmp;
        wisp.sprite.position.set(
          worldChimneyTop.x + windDriftX,
          worldChimneyTop.y + 0.03 + rise,
          worldChimneyTop.z + windDriftZ,
        );
        const sc = 0.15 + life ** 0.76 * 0.86;
        wisp.sprite.scale.set(sc * (0.95 + Math.sin(wisp.seed) * 0.12), sc * 1.08, 1);
        wisp.uLife.value = life;
        // Smooth quick emergence from flue & gentle atmospheric dissipation aloft
        const fadeIn = Math.min(1, life * 6.5);
        const fadeOut = (1 - life) ** 1.4;
        wisp.uOpacity.value = fadeIn * fadeOut * 0.3;
      }

      // Update 3 Gliding Night Herons circling smoothly over the lit cove (1:1 reflections on mirror water!)
      for (const bird of glidingHerons) {
        const theta = bird.phase + elapsed * bird.speed * bird.dir;
        const x = bird.cx + Math.cos(theta) * bird.rx;
        const z = bird.cz + Math.sin(theta) * bird.rz;
        const vx = -Math.sin(theta) * bird.rx * bird.speed * bird.dir;
        const vz = Math.cos(theta) * bird.rz * bird.speed * bird.dir;
        const y = bird.baseY + Math.sin(theta * 2.0 + bird.phase) * bird.bobAmp;

        bird.rig.root.position.set(x, y, z);
        const heading = Math.atan2(vx, vz);
        bird.rig.root.rotation.set(-Math.cos(theta * 2.0 + bird.phase) * 0.08, heading, 0);
        // Graceful inward banking angle into turns + meditative alternating beats & soaring glides!
        bird.rig.bodyPivot.rotation.z = -0.22 * bird.dir;
        const glideCycle = Math.sin(elapsed * 0.55 + bird.phase * 2.1);
        const beatWeight = glideCycle > -0.15 ? 1.0 : 0.12;
        const beatPhase = elapsed * bird.wingFreq * Math.PI + bird.phase * 3.0;
        const flap = (Math.sin(beatPhase) * 0.48 + 0.05) * beatWeight + (1 - beatWeight) * 0.12;
        const outerLag = Math.sin(beatPhase - 0.85) * 0.42 * beatWeight - (1 - beatWeight) * 0.08;
        applyHeronWingPose(bird.rig, flap, outerLag, 0);
      }

      // Update Hero Perching Night Heron State Machine (perched -> crouch -> takeoff -> flying -> landing -> perched!)
      if (heroHeronTree) {
        heroHeronState.timer += simDt;
        const t = heroHeronState.timer;

        // Continuously track live world position of Tree 2's snow-laden treetop crown across perched, crouch & landing!
        if (heroHeronCrownNode) {
          heroHeronTree.pivot.updateMatrixWorld(true);
          heroHeronCrownNode.getWorldPosition(liveCrownPerch);
          liveCrownPerch.y += HERO_HERON_FOOT_TO_ROOT_Y;
        } else {
          liveCrownPerch.copy(perchBase);
        }

        if (heroHeronState.phase === 'perched') {
          heroHeron.root.position.set(
            liveCrownPerch.x,
            liveCrownPerch.y + Math.sin(elapsed * 2.1) * 0.006,
            liveCrownPerch.z,
          );
          heroHeron.root.rotation.set(0, 0.52, 0);
          heroHeron.bodyPivot.rotation.set(-0.26, 0, 0);
          heroHeron.legsPivot.rotation.x = 0.24; // gripping snow crown cap downward cleanly!
          heroHeron.neckPivot.rotation.set(
            0.12 + Math.sin(elapsed * 1.4) * 0.05,
            Math.sin(elapsed * 0.65) * 0.42,
            0,
          );
          applyHeronWingPose(heroHeron, 0, 0, 1.0);

          if (t >= heroHeronState.nextLaunchDelay) {
            heroHeronState.phase = 'crouch';
            heroHeronState.timer = 0;
          }
        } else if (heroHeronState.phase === 'crouch') {
          const u = Math.min(1, t / 0.58);
          heroHeron.root.position.set(
            liveCrownPerch.x,
            liveCrownPerch.y - Math.sin(u * Math.PI) * 0.065,
            liveCrownPerch.z,
          );
          heroHeron.root.rotation.set(0, 0.52, 0);
          heroHeron.bodyPivot.rotation.set(-0.26 + u * 0.48, 0, 0);
          heroHeron.neckPivot.rotation.set(0.08, 0, 0);
          heroHeron.legsPivot.rotation.x = 0.24 + u * 0.45;
          applyHeronWingPose(heroHeron, 0.42 * u, -0.25 * u, 1.0 - u);

          if (t >= 0.58) {
            // Explosive takeoff kick triggers ONLY the heron's perch tree elastic shudder + snow cascade + wing swoosh!
            spawnTreeSnowCascade(heroHeronTree, 320, 1.15);
            soundscape.playEffect('heronSwoosh', { gain: 0.52, pan: -0.25 });
            heroHeronState.phase = 'flying';
            heroHeronState.timer = 0;
            heroHeronState.prevPos.copy(liveCrownPerch);
          }
        } else if (heroHeronState.phase === 'flying') {
          const u = Math.min(1, t / heroHeronState.flightDuration);
          heroFlightCurve.getPointAt(u, tmpVec);
          heroFlightCurve.getTangentAt(u, tmpTan);
          heroHeron.root.position.copy(tmpVec);

          const yaw = Math.atan2(tmpTan.x, tmpTan.z);
          const pitch = -Math.asin(THREE.MathUtils.clamp(tmpTan.y, -0.7, 0.7));
          heroHeron.root.rotation.set(pitch * 0.75, yaw, 0);
          heroHeron.bodyPivot.rotation.set(0, 0, -0.24 * Math.sin(u * Math.PI));
          heroHeron.neckPivot.rotation.set(-0.08, 0, 0);
          heroHeron.legsPivot.rotation.x = 1.42;

          // Strong rapid wingbeats right at takeoff & approach, smooth soaring glides over the mirror water!
          const powerBoost = u < 0.18 || u > 0.82 ? 1.45 : 0.82;
          const beatPhase = t * 8.6;
          const flap = Math.sin(beatPhase) * 0.52 * powerBoost + 0.08;
          const outerLag = Math.sin(beatPhase - 0.85) * 0.44 * powerBoost;
          applyHeronWingPose(heroHeron, flap, outerLag, 0);

          if (u >= 0.985) {
            // Soft landing rustle + gentle snow puff!
            spawnTreeSnowCascade(heroHeronTree, 115, 0.52);
            heroHeronState.phase = 'landing';
            heroHeronState.timer = 0;
          }
        } else {
          // Graceful wing flare & settle cleanly back onto Tree 2's live swaying snow crown!
          const u = Math.min(1, t / 0.75);
          const ease = 1 - (1 - u) * (1 - u);
          heroHeron.root.position.lerpVectors(
            heroHeron.root.position,
            liveCrownPerch,
            Math.min(1, simDt * 8.5),
          );
          heroHeron.root.rotation.set(
            0,
            THREE.MathUtils.lerp(heroHeron.root.rotation.y, 0.52, ease),
            0,
          );
          heroHeron.bodyPivot.rotation.set(THREE.MathUtils.lerp(0.12, -0.26, ease), 0, 0);
          heroHeron.legsPivot.rotation.x = THREE.MathUtils.lerp(1.0, 0.24, ease);
          applyHeronWingPose(heroHeron, 0.55 * (1 - ease), -0.3 * (1 - ease), ease);

          if (t >= 0.75) {
            heroHeronState.phase = 'perched';
            heroHeronState.timer = 0;
            heroHeronState.nextLaunchDelay = 8.5 + Math.random() * 3.5;
          }
        }
      }

      // Whole-Tree Elastic Spring Shudder for all 7 Spruce Pines!
      for (const tree of spruceForest.trees) {
        if (tree.shudderAmp > 0.002) {
          tree.shudderTimer += simDt;
          const env = Math.exp(-tree.shudderTimer * 3.0) * tree.shudderAmp;
          const baseWave = Math.sin(tree.shudderTimer * 15.5) * 0.046 * env;
          const upperWave = Math.sin(tree.shudderTimer * 15.5 - 0.62) * 0.118 * env;
          const cosA = Math.cos(tree.shudderAxis);
          const sinA = Math.sin(tree.shudderAxis);
          tree.pivot.rotation.set(baseWave * sinA, 0, baseWave * cosA);
          tree.upperPivot.rotation.set(upperWave * sinA, 0, upperWave * cosA);
          if (env < 0.003) {
            tree.shudderAmp = 0;
            tree.pivot.rotation.set(0, 0, 0);
            tree.upperPivot.rotation.set(0, 0, 0);
          }
        }
      }

      // Update 400-Particle Powdery Snow Cascade Pool (gravity, drag, winter wind drift!)
      let cascadeDirty = false;
      for (let i = 0; i < CASCADE_POOL_SIZE; i++) {
        const p = cascadeParticles[i];
        if (!p?.active) continue;
        cascadeDirty = true;
        if (simDt > 0) {
          p.life += simDt;
          p.vel.y -= 2.35 * simDt;
          p.vel.x += (uWindVec.value.x * 0.85 - p.vel.x * 1.15) * simDt;
          p.vel.z += (uWindVec.value.z * 0.85 - p.vel.z * 1.15) * simDt;
          p.pos.addScaledVector(p.vel, simDt);
          p.rot.x += p.rotVel.x * simDt;
          p.rot.y += p.rotVel.y * simDt;
          p.rot.z += p.rotVel.z * simDt;
        }
        const floorY = Math.max(currentWaterY, sampleTerrainHeight(p.pos.x, p.pos.z));
        if (p.life >= p.maxLife || p.pos.y <= floorY - 0.02) {
          p.active = false;
          cascadeDummy.scale.setScalar(0);
        } else {
          const lifeFrac = p.life / p.maxLife;
          const fadeOut = lifeFrac > 0.68 ? 1 - (lifeFrac - 0.68) / 0.32 : 1.0;
          const sc = p.baseScale * Math.max(0, fadeOut);
          cascadeDummy.position.copy(p.pos);
          cascadeDummy.rotation.copy(p.rot);
          cascadeDummy.scale.set(sc * 1.15, sc * 0.78, sc);
        }
        cascadeDummy.updateMatrix();
        cascadeMesh.setMatrixAt(i, cascadeDummy.matrix);
      }
      if (cascadeDirty) {
        cascadeMesh.instanceMatrix.needsUpdate = true;
      }

      // Update 6 Articulated Swimming Winter River Fish with Causal Hydraulic Exit & Return Choreography!
      // Drain starts -> fish immediately accelerate out to the cove exit & vanish cleanly (ZERO fish in dry air!)
      // Fill reaches safe depth (`waterFill > 0.72`) -> fish stagger gracefully back into their cove patrols!
      for (const fish of swimmingFish) {
        if (simDt > 0) {
          fish.startleBoost *= Math.exp(-1.8 * simDt);
          fish.nibbleCooldown = Math.max(0, fish.nibbleCooldown - simDt);

          const shouldEvac = !waterTargetEnabled || waterFill < fish.returnThreshold;
          if (shouldEvac) {
            fish.evacProgress = Math.min(1, fish.evacProgress + simDt * 1.42);
            if (!waterTargetEnabled) {
              fish.startleBoost = Math.max(fish.startleBoost, 0.85);
            }
          } else {
            fish.evacProgress = Math.max(0, fish.evacProgress - simDt * 0.82);
          }

          // Check proximity to underwater bait pellet beneath the floating crimson bobber (only while fishing!)
          const distToBait = Math.hypot(
            fish.rig.root.position.x - worldBobberPos.x,
            fish.rig.root.position.z - worldBobberPos.z,
          );
          const inspectingBait =
            fish.curiousOfBait &&
            fish.evacProgress < 0.05 &&
            uBobberActive.value > 0.75 &&
            distToBait < 0.44 &&
            fish.startleBoost < 0.2;
          const speedMul = inspectingBait ? 0.42 : 1.0 + fish.startleBoost * 2.15;

          fish.u = (fish.u + fish.baseSpeed * speedMul * simDt) % 1;
          fish.curve.getPointAt(fish.u, tmpVec);
          fish.curve.getTangentAt(fish.u, tmpTan);

          // Blend smoothly between patrol curve position and outer cove exit/inlet point
          const evacEase = fish.evacProgress * fish.evacProgress * (3 - 2 * fish.evacProgress);
          fishSteerPos.lerpVectors(tmpVec, fish.exitPoint, evacEase);

          // Occasional gentle rise toward surface (only during calm full-water patrol!)
          fish.rippleCooldown -= simDt;
          if (fish.rippleCooldown <= 0 && fish.evacProgress < 0.05 && waterFill > 0.85) {
            fish.rippleCooldown = 3.6 + Math.random() * 2.6;
            fish.riseTimer = 1.15;
            triggerRipple(fishSteerPos.x, fishSteerPos.z, 0.54);
            spawnBubbleChain(
              fishSteerPos.x,
              Math.min(currentWaterY - 0.14, fish.depthY - 0.06),
              fishSteerPos.z,
              2 + Math.floor(Math.random() * 2),
              0.032,
              0.015,
            );
          }
          if (fish.riseTimer > 0) {
            fish.riseTimer = Math.max(0, fish.riseTimer - simDt);
          }

          // Occasional quiet underwater fish exhalation bubbles while cruising
          fish.bubbleCooldown -= simDt;
          if (fish.bubbleCooldown <= 0 && fish.evacProgress < 0.08 && waterFill > 0.78) {
            fish.bubbleCooldown = 5.4 + Math.random() * 5.2;
            const snoutX = fishSteerPos.x + tmpTan.x * 0.11;
            const snoutZ = fishSteerPos.z + tmpTan.z * 0.11;
            spawnBubbleChain(
              snoutX,
              Math.min(currentWaterY - 0.16, fish.depthY - 0.04),
              snoutZ,
              2 + Math.floor(Math.random() * 2),
              0.028,
              0.014,
            );
          }

          // Curious bait nibble right beneath the crimson bobber -> releases delicate nibble bubbles!
          if (inspectingBait && distToBait < 0.28 && fish.nibbleCooldown <= 0) {
            fish.nibbleCooldown = 4.5;
            bobberNibbleVel -= 0.34;
            triggerRipple(worldBobberPos.x, worldBobberPos.z, 0.62);
            spawnBubbleChain(
              worldBobberPos.x,
              currentWaterY - 0.26,
              worldBobberPos.z,
              3,
              0.036,
              0.015,
            );
          }

          const localBedY = sampleTerrainHeight(fishSteerPos.x, fishSteerPos.z);
          const riseLift = Math.sin((fish.riseTimer / 1.15) * Math.PI) * 0.048 * (1 - evacEase);
          const baitLift = inspectingBait ? 0.02 : 0;
          // Strictly keep fish submerged below `currentWaterY` and above the riverbed (ZERO floating in dry air!)
          const swimCeiling = currentWaterY - 0.065;
          const swimFloor = localBedY + 0.075;
          const desiredFishY = THREE.MathUtils.lerp(
            fish.depthY + riseLift + baitLift,
            Math.min(swimCeiling - 0.08, -0.35),
            evacEase,
          );
          const targetY = Math.max(swimFloor, Math.min(swimCeiling, desiredFishY));
          fish.rig.root.position.set(fishSteerPos.x, targetY, fishSteerPos.z);

          // Scale & hide cleanly once exited or if local water column is too shallow!
          const waterColDepth = currentWaterY - localBedY;
          const presence =
            (1 - THREE.MathUtils.smoothstep(fish.evacProgress, 0.72, 0.99)) *
            THREE.MathUtils.smoothstep(waterColDepth, 0.14, 0.34) *
            THREE.MathUtils.smoothstep(waterFill, 0.18, 0.36);
          fish.rig.root.visible = presence > 0.015;
          fish.rig.root.scale.setScalar(fish.baseScale * Math.max(0.001, presence));

          // Orient smoothly along true velocity vector when fleeing/returning, or patrol tangent when cruising!
          fishDirVec.subVectors(fish.rig.root.position, fish.prevPos);
          const moveSpeedSq = fishDirVec.x * fishDirVec.x + fishDirVec.z * fishDirVec.z;
          const heading =
            fish.evacProgress > 0.02 && moveSpeedSq > 1e-7
              ? Math.atan2(fishDirVec.x, fishDirVec.z)
              : Math.atan2(tmpTan.x, tmpTan.z);
          fish.rig.root.rotation.set(
            fish.riseTimer > 0.55 ? -0.12 : fish.riseTimer > 0 ? 0.08 : 0,
            heading,
            0,
          );

          // Articulated 3-segment S-curve sinusoidal body & forked caudal tail swimming undulation!
          const evacBoost = fish.evacProgress > 0.02 && fish.evacProgress < 0.98 ? 0.85 : 0;
          const swimFreq = 5.4 + (fish.startleBoost + evacBoost) * 10.5;
          fish.tailPhase += swimFreq * simDt;
          const sw = 0.22 + (fish.startleBoost + evacBoost) * 0.24;
          fish.rig.root.rotation.y += Math.sin(fish.tailPhase) * sw * 0.18;
          fish.rig.midPivot.rotation.y = Math.sin(fish.tailPhase - 0.95) * sw * 0.85;
          fish.rig.tailPivot.rotation.y = Math.sin(fish.tailPhase - 1.9) * sw * 1.45;
          fish.prevPos.copy(fish.rig.root.position);
        }
      }

      // Update Occasional Rising Underwater Air Bubbles & Delicate Surface Pop Meniscus Rings
      if (simDt > 0 && waterFill > 0.55) {
        for (const vent of riverbedBubbleVents) {
          vent.cooldown -= simDt;
          if (vent.cooldown <= 0) {
            vent.cooldown =
              vent.minInterval + Math.random() * (vent.maxInterval - vent.minInterval);
            const cnt =
              vent.minCount + Math.floor(Math.random() * (vent.maxCount - vent.minCount + 1));
            spawnBubbleChain(vent.x, vent.startY, vent.z, cnt, 0.05, 0.017);
          }
        }
      }

      let bubblesDirty = false;
      for (let i = 0; i < BUBBLE_POOL_SIZE; i++) {
        const b = underwaterBubbles[i];
        if (!b?.active) continue;
        bubblesDirty = true;
        if (b.delay > 0) {
          if (simDt > 0) b.delay = Math.max(0, b.delay - simDt);
          bubbleDummy.scale.setScalar(0);
          bubbleDummy.updateMatrix();
          bubbleMesh.setMatrixAt(i, bubbleDummy.matrix);
          continue;
        }
        if (simDt > 0) {
          b.y += b.riseSpeed * simDt;
          b.wobblePhase += b.wobbleFreq * simDt;
          b.x = b.originX + Math.sin(b.wobblePhase) * b.wobbleAmp;
          b.z = b.originZ + Math.cos(b.wobblePhase * 0.86) * b.wobbleAmp;
        }
        if (waterFill < 0.08 || (simDt > 0 && b.y >= currentWaterY - 0.008)) {
          b.active = false;
          if (waterFill > 0.25) {
            spawnBubblePopRing(b.x, b.z, b.radius, b.popStrength);
          }
          bubbleDummy.scale.setScalar(0);
        } else {
          // Slight physical oblate buoyancy wobble + subtle expansion as hydrostatic pressure drops
          const squash = Math.sin(b.wobblePhase * 1.9) * 0.09;
          const pressureGrow = 1 + Math.max(0, 1 + b.y * 0.45) * 0.12;
          const rx = b.radius * pressureGrow * (1.07 - squash * 0.5);
          const ry = b.radius * pressureGrow * (0.86 + squash);
          bubbleDummy.position.set(b.x, b.y, b.z);
          bubbleDummy.rotation.set(0, 0, 0);
          bubbleDummy.scale.set(rx, ry, rx);
        }
        bubbleDummy.updateMatrix();
        bubbleMesh.setMatrixAt(i, bubbleDummy.matrix);
      }
      if (bubblesDirty) {
        bubbleMesh.instanceMatrix.needsUpdate = true;
      }

      for (const ring of bubblePopRings) {
        if (!ring.active) continue;
        if (simDt > 0) {
          ring.age += simDt;
        }
        if (ring.age >= ring.maxAge) {
          ring.active = false;
          ring.mesh.visible = false;
          ring.uAlpha.value = 0;
        } else {
          const t = ring.age / ring.maxAge;
          const easeOut = 1 - (1 - t) * (1 - t);
          ring.mesh.position.y = currentWaterY + 0.004;
          const r = ring.startRadius + (ring.endRadius - ring.startRadius) * easeOut;
          ring.mesh.scale.setScalar(r);
          ring.uAlpha.value =
            Math.sin(Math.min(1, t * 4.5) * Math.PI * 0.5) *
            (1 - t) ** 1.75 *
            0.24 *
            THREE.MathUtils.smoothstep(waterFill, 0.12, 0.35);
        }
      }

      if (simDt > 0) {
        renderer.compute(computeSnowUpdate);
      }

      setTelemetryExtra({
        entities: SNOW_PARTICLE_COUNT,
        entityLabel: `${paused ? 'frozen' : 'snow'} · ${MOOD_PALETTES[targetMood].label}`,
      });
    },
    render() {
      renderPipeline.render();
    },
    reset() {
      cinemaDriftEnabled = false;
      setShot(1);
      setMood(DEFAULT_SNOWY_RIVER_PARAMS.mood);
      setWaterEnabled(true);
      lanternMode = 1;
      triggerRipple(worldBobberPos.x, worldBobberPos.z, 1.0);
    },
    dispose() {
      controls.removeEventListener('start', onUserControlStart);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
    },
  };

  return {
    controller,
    setShot,
    cycleMood,
    setMood,
    triggerRipple,
    pulseLantern,
    triggerTreeSnowfall,
    launchHeron,
    setWaterEnabled,
    setParticlesVisible,
    getWaterFill: () => waterFill,
    getActiveShot: () => activeShotId,
  };
}
