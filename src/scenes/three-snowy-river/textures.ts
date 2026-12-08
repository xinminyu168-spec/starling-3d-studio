import type { DisposableBag } from '@engine/core/disposable';
import * as THREE from 'three/webgpu';

export interface ProceduralPBRMaps {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function tileableValueNoise(u: number, v: number, periodX: number, periodY: number): number {
  const x = u * periodX;
  const y = v * periodY;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const x0 = ((ix % periodX) + periodX) % periodX;
  const x1 = (x0 + 1) % periodX;
  const y0 = ((iy % periodY) + periodY) % periodY;
  const y1 = (y0 + 1) % periodY;

  const a = hash2(x0, y0);
  const b = hash2(x1, y0);
  const c = hash2(x0, y1);
  const d = hash2(x1, y1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function tileableFbm(
  u: number,
  v: number,
  basePeriodX: number,
  basePeriodY: number,
  octaves = 4,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePeriodX;
  let py = basePeriodY;
  for (let i = 0; i < octaves; i++) {
    sum += tileableValueNoise(u, v, px, py) * amp;
    norm += amp;
    px *= 2;
    py *= 2;
    amp *= 0.5;
  }
  return sum / norm;
}

function clamp255(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function createCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Failed to create 2D context for procedural PBR map');
  return [canvas, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  disposables: DisposableBag,
  srgb: boolean,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return disposables.track(tex);
}

/** Derives a crisp tangent-space normal map from a tileable scalar height field using Sobel filtering */
function buildNormalFromHeight(
  height: Float32Array,
  size: number,
  strength: number,
  disposables: DisposableBag,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const [canvas, ctx] = createCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const sample = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return height[wy * size + wx] ?? 0;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      data[idx] = clamp255((-dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = clamp255((-dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = clamp255((dz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureTexture(canvas, disposables, false, repeatX, repeatY);
}

function buildPBRFromPixelKernel(
  size: number,
  normalStrength: number,
  disposables: DisposableBag,
  repeatX: number,
  repeatY: number,
  kernel: (u: number, v: number) => [number, number, number, number, number],
): ProceduralPBRMaps {
  const [albedoCanvas, albedoCtx] = createCanvas(size);
  const [roughCanvas, roughCtx] = createCanvas(size);
  const albedoImg = albedoCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const [r, g, b, h, rough] = kernel(u, v);
      const pIdx = y * size + x;
      const idx = pIdx * 4;

      albedoImg.data[idx] = clamp255(r);
      albedoImg.data[idx + 1] = clamp255(g);
      albedoImg.data[idx + 2] = clamp255(b);
      albedoImg.data[idx + 3] = 255;

      const rg = clamp255(rough * 255);
      roughImg.data[idx] = rg;
      roughImg.data[idx + 1] = rg;
      roughImg.data[idx + 2] = rg;
      roughImg.data[idx + 3] = 255;

      height[pIdx] = h;
    }
  }

  albedoCtx.putImageData(albedoImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  return {
    map: configureTexture(albedoCanvas, disposables, true, repeatX, repeatY),
    normalMap: buildNormalFromHeight(height, size, normalStrength, disposables, repeatX, repeatY),
    roughnessMap: configureTexture(roughCanvas, disposables, false, repeatX, repeatY),
  };
}

/**
 * 1024px Tar-Caulked Dark Cedar Clinker Boat Planks (乌篷船浸水杉木船板)
 * Fine longitudinal cedar grain, knots, tar-caulked dark plank seams & wet specular micro-relief.
 */
export function createCedarPlankPBR(disposables: DisposableBag): ProceduralPBRMaps {
  return buildPBRFromPixelKernel(1024, 4.0, disposables, 2, 2, (u, v) => {
    const planks = 7;
    const plankF = v * planks;
    const plankIdx = Math.floor(plankF);
    const plankLocalV = plankF - plankIdx;

    const edgeDist = Math.min(plankLocalV, 1 - plankLocalV);
    const seamMask = Math.min(1, edgeDist / 0.044);
    const bevel = Math.min(1, edgeDist / 0.09);

    const offsetU = (u + plankIdx * 0.31) % 1;
    const buttU = (offsetU * 2) % 1;
    const buttDist = Math.min(buttU, 1 - buttU);
    const buttSeam = Math.min(1, buttDist / 0.008);

    // Subtle organic wood knot swirl per plank
    const knotU = 0.25 + hash2(plankIdx, 4.1) * 0.5;
    const knotV = 0.35 + hash2(plankIdx, 9.7) * 0.3;
    const kDist = Math.hypot((offsetU - knotU) * 3.8, (plankLocalV - knotV) * 1.15);
    const knotRing = Math.exp(-kDist * 4.5) * 0.45;

    const macroWarp = tileableFbm(offsetU, v, 4, 16, 4);
    const fineGrain = tileableFbm(offsetU, v, 8, 112, 4);
    const microPore = tileableValueNoise(offsetU, v, 36, 224);
    const ring =
      Math.sin((plankLocalV * 7.2 + macroWarp * 5.6 + knotRing * 4.0) * Math.PI * 2) * 0.5 + 0.5;

    const plankTint = 0.76 + hash2(plankIdx, 13.7) * 0.38;
    const fiber =
      (fineGrain * 0.6 + ring * 0.3 + microPore * 0.1) * plankTint * (1 - knotRing * 0.48);
    const seamFactor = seamMask * buttSeam;

    // Deep pitch-caulked dark tar seams between warm oil-soaked cedar strakes
    const r = (40 + fiber * 54) * (0.14 + 0.86 * seamFactor);
    const g = (29 + fiber * 38) * (0.14 + 0.86 * seamFactor);
    const b = (21 + fiber * 26) * (0.14 + 0.86 * seamFactor);

    const h =
      seamFactor * (0.2 + bevel * 0.3 + fineGrain * 0.38 + microPore * 0.12) - knotRing * 0.12;
    const rough = 0.4 + (1 - seamFactor) * 0.48 + (1 - fiber) * 0.26;
    return [r, g, b, Math.max(0, h), rough];
  });
}

/**
 * 1024px Weathered Pier Timber Plank PBR (老旧湿木栈桥板 — deep cedar grain, knots, cracks & damp patina)
 */
export function createPierTimberPBR(disposables: DisposableBag): ProceduralPBRMaps {
  return buildPBRFromPixelKernel(1024, 4.4, disposables, 1, 1, (u, v) => {
    const warp = tileableFbm(u, v, 4, 16, 4);
    const grain = tileableFbm(u, v, 8, 96, 4);
    const micro = tileableValueNoise(u, v, 32, 192);
    const cracks = 1 - Math.abs(tileableFbm(u, v, 4, 48, 4) * 2 - 1);
    const split = cracks ** 3.6;

    // Subtle organic timber knot
    const kDist = Math.hypot((u - 0.62) * 5.2, (v - 0.38) * 1.4);
    const knot = Math.exp(-kDist * 4.2) * 0.42;

    const ring = Math.sin((u * 14 + warp * 6.5 + knot * 5.0) * Math.PI * 2) * 0.5 + 0.5;
    const fiber = (grain * 0.58 + ring * 0.3 + micro * 0.12) * (1 - knot * 0.52);
    const dampShadow = 0.42 + 0.58 * (1 - split * 0.72);

    const r = (56 + fiber * 54) * dampShadow;
    const g = (45 + fiber * 42) * dampShadow;
    const b = (34 + fiber * 31) * dampShadow;
    const h = (0.3 + fiber * 0.7) * (1 - split * 0.62) - knot * 0.14;
    const rough = 0.58 + split * 0.32 + (1 - fiber) * 0.18;
    return [r, g, b, Math.max(0, h), rough];
  });
}

/**
 * 1024px Carved Pitted Jiangnan Granite PBR (石灯笼 & 青石板 — mineral crystal grain + subtle winter moss crevices)
 */
export function createCarvedGranitePBR(disposables: DisposableBag): ProceduralPBRMaps {
  return buildPBRFromPixelKernel(1024, 4.2, disposables, 2, 2, (u, v) => {
    const broad = tileableFbm(u, v, 6, 6, 4);
    const crystal = tileableValueNoise(u, v, 80, 80);
    const mica = tileableValueNoise(u + 0.17, v + 0.31, 160, 160);
    const pit = tileableFbm(u, v, 28, 28, 4);
    const crevice = 1 - Math.abs(tileableFbm(u, v, 12, 12, 3) * 2 - 1);
    const moss = Math.max(
      0,
      Math.min(
        1,
        (tileableFbm(u + 0.4, v + 0.2, 10, 10, 4) - 0.54) * 4.8 * (0.45 + 0.55 * crevice),
      ),
    );

    const stone = 60 + broad * 48 + (crystal - 0.5) * 32 + (mica > 0.86 ? 26 : 0) - (1 - pit) * 18;
    const r = stone * (1 - moss * 0.58) + 28 * moss * 0.58;
    const g = (stone + 3) * (1 - moss * 0.36) + 56 * moss * 0.58;
    const b = (stone + 6) * (1 - moss * 0.62) + 26 * moss * 0.58;
    const h = broad * 0.38 + pit * 0.36 + crystal * 0.18 + (1 - crevice ** 2.2) * 0.08;
    const rough = 0.72 + (1 - h) * 0.22 + moss * 0.12 - (mica > 0.88 ? 0.22 : 0);
    return [r, g, b, h, Math.max(0.15, Math.min(1, rough))];
  });
}

/**
 * 1024px Stratified Dark Basalt & Frozen Riverbank Soil PBR (剖面冻土岩石 & 岸边湿岩)
 */
export function createShorelineRockPBR(disposables: DisposableBag): ProceduralPBRMaps {
  return buildPBRFromPixelKernel(1024, 5.4, disposables, 3, 3, (u, v) => {
    const warpX = tileableFbm(u, v, 6, 6, 3) * 0.08;
    const warpY = tileableFbm(u + 0.4, v + 0.2, 6, 6, 3) * 0.08;
    const wu = (u + warpX + 1) % 1;
    const wv = (v + warpY + 1) % 1;

    const vertCrack = 1 - Math.abs(tileableFbm(wu, wv, 16, 6, 4) * 2 - 1);
    const horizStrata = 1 - Math.abs(tileableFbm(wu, wv, 6, 22, 4) * 2 - 1);
    const broadRelief = tileableFbm(wu, wv, 8, 8, 4);
    const microGrit = tileableFbm(u, v, 48, 48, 3);
    const fineSparkle = tileableValueNoise(u, v, 144, 144);
    const mossCrevice = Math.max(
      0,
      Math.min(1, (tileableFbm(u + 0.2, v + 0.5, 10, 10, 3) - 0.56) * 4.2),
    );

    const crackCrevice = Math.min(vertCrack ** 2.4, horizStrata ** 2.1);
    const h = crackCrevice * 0.42 + broadRelief * 0.32 + microGrit * 0.2 + fineSparkle * 0.06;

    const base = 22 + h * 58;
    const cool = 4 + microGrit * 8;
    const r = base * (1 - mossCrevice * 0.45) + 22 * mossCrevice * 0.45;
    const g = (base + cool * 0.55) * (1 - mossCrevice * 0.25) + 46 * mossCrevice * 0.45;
    const b = (base + cool) * (1 - mossCrevice * 0.5) + 22 * mossCrevice * 0.45;
    const rough = 0.52 + (1 - h) * 0.38 + mossCrevice * 0.14;
    return [r, g, b, h, Math.min(1, rough)];
  });
}

/**
 * 1024px Tactile Powdery Winter Snow Micro-Grain PBR (细腻风蚀积雪颗粒与月光微晶反光)
 */
export function createSnowMicroPBR(disposables: DisposableBag): ProceduralPBRMaps {
  return buildPBRFromPixelKernel(1024, 2.6, disposables, 6, 6, (u, v) => {
    const windRipple = tileableFbm(u, v, 4, 10, 4);
    const drift = tileableFbm(u, v, 10, 10, 4);
    const grain = tileableFbm(u, v, 48, 48, 3);
    const crystal = tileableValueNoise(u, v, 192, 192);
    const sparkle = crystal > 0.925 ? 1 : 0;

    const lum = 214 + windRipple * 18 + drift * 14 + grain * 10 + sparkle * 18;
    const h = windRipple * 0.42 + drift * 0.32 + grain * 0.18 + crystal * 0.08;
    const rough = sparkle > 0 ? 0.11 : 0.74 + (1 - grain) * 0.2;
    return [lum * 0.96, lum * 0.99, Math.min(255, lum * 1.03), h, rough];
  });
}

/**
 * 1024px Layered Spruce Pine-Needle Sprig PBR (深邃冬松针叶肌理 — fine dark nocturnal blue-spruce needles + hoarfrost tips!)
 */
export function createSpruceNeedlePBR(disposables: DisposableBag): ProceduralPBRMaps {
  return buildPBRFromPixelKernel(1024, 4.4, disposables, 2, 3, (u, v) => {
    const distCenter = Math.abs(u - 0.5) * 2;
    const chevronA = v * 46.0 - distCenter * 15.0;
    const chevronB = v * 84.0 - distCenter * 24.0 + 0.37;
    const needleWave =
      (Math.sin(chevronA * Math.PI * 2) * 0.5 + 0.5) * 0.62 +
      (Math.sin(chevronB * Math.PI * 2) * 0.5 + 0.5) * 0.38;
    const fineNeedle = tileableFbm(u, v, 48, 96, 4);
    const frostTip = Math.max(
      0,
      (distCenter - 0.56) * 2.2 * (tileableValueNoise(u, v, 96, 128) > 0.62 ? 1 : 0),
    );
    const stemMask = distCenter < 0.055 ? 1 : 0;

    const h = stemMask > 0 ? 0.78 : needleWave * 0.68 + fineNeedle * 0.32;
    const r = stemMask > 0 ? 36 : 9 + h * 17 + frostTip * 54;
    const g = stemMask > 0 ? 27 : 23 + h * 37 + frostTip * 64;
    const b = stemMask > 0 ? 20 : 18 + h * 28 + frostTip * 72;
    const rough = Math.max(0.28, 0.78 + (1 - h) * 0.18 - frostTip * 0.32);
    return [r, g, b, h, rough];
  });
}

/** 1024px Authentic matte dark soot-cured oiled woven bamboo texture (乌篷细密烟熏油竹席 — zero moiré) */
export function createWovenBambooPBR(disposables: DisposableBag): ProceduralPBRMaps {
  return buildPBRFromPixelKernel(1024, 2.8, disposables, 2, 2, (u, v) => {
    const scaleX = 20;
    const scaleY = 20;
    const gx = u * scaleX;
    const gy = v * scaleY;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const fx = gx - ix;
    const fy = gy - iy;

    const phase = (((ix + iy) % 4) + 4) % 4;
    const horizontal = phase < 2;
    const along = horizontal ? fx : fy;
    const across = horizontal ? fy : fx;

    const arch = Math.sin(along * Math.PI);
    const slatEdge = Math.sin(across * Math.PI) ** 0.4;
    const h = 0.32 + 0.68 * arch * slatEdge;
    const fiber = tileableFbm(u, v, 32, 32, 3) * 0.16;
    const patina = tileableFbm(u + 0.2, v + 0.4, 5, 5, 3);

    const shade = (0.48 + h * 0.38 + (horizontal ? 0.03 : -0.02) + fiber) * (0.8 + patina * 0.3);
    const r = 44 * shade;
    const g = 35 * shade;
    const b = 27 * shade;
    const rough = 0.84 + (1 - h) * 0.14;
    return [r, g, b, h, rough];
  });
}

/** 1024px Layered shingled straw reed fibers (蓑衣 — deep weathered rain-damp reed cloak) */
export function createStrawCloakPBR(disposables: DisposableBag): ProceduralPBRMaps {
  return buildPBRFromPixelKernel(1024, 4.5, disposables, 3, 2, (u, v) => {
    const tiers = 6;
    const tierF = v * tiers;
    const tierFrac = tierF - Math.floor(tierF);
    const overhangShadow = tierFrac < 0.16 ? 0.34 + (tierFrac / 0.16) * 0.66 : 1.0;

    const strand = tileableFbm(u, v, 68, 8, 4);
    const fineReed = tileableValueNoise(u, v, 136, 16);
    const fiber = strand * 0.64 + fineReed * 0.36;

    const r = (68 + fiber * 58) * overhangShadow;
    const g = (50 + fiber * 42) * overhangShadow;
    const b = (32 + fiber * 24) * overhangShadow;
    const h = fiber * overhangShadow;
    const rough = 0.86 + (1 - fiber) * 0.12;
    return [r, g, b, h, rough];
  });
}

/** 1024px Deeply furrowed dark umber conifer/pine bark (雪松龟裂树皮) */
export function createPineBarkPBR(disposables: DisposableBag): ProceduralPBRMaps {
  return buildPBRFromPixelKernel(1024, 5.2, disposables, 2, 4, (u, v) => {
    const plates = 1 - Math.abs(tileableFbm(u, v, 14, 6, 4) * 2 - 1);
    const grain = tileableFbm(u, v, 28, 18, 3);
    const micro = tileableValueNoise(u, v, 64, 64);
    const h = plates ** 1.45 * 0.62 + grain * 0.28 + micro * 0.1;

    const r = 38 + h * 46;
    const g = 29 + h * 34;
    const b = 22 + h * 24;
    const rough = 0.8 + (1 - h) * 0.16;
    return [r, g, b, h, rough];
  });
}

/** Slender winter bamboo culm texture with crisp vertical vascular fibers & subtle waxy sheen */
export function createBambooCulmPBR(disposables: DisposableBag): ProceduralPBRMaps {
  return buildPBRFromPixelKernel(256, 2.2, disposables, 1, 6, (u, v) => {
    const vFrac = v % 1;
    const nodeDist = Math.min(vFrac, 1 - vFrac);
    const nodeRing = nodeDist < 0.045 ? 1 - nodeDist / 0.045 : 0;
    const fiber = tileableFbm(u, v, 48, 6, 3);
    const speckle = tileableValueNoise(u, v, 32, 32);

    const r = (48 + fiber * 28 - nodeRing * 16) * (0.9 + speckle * 0.15);
    const g = (76 + fiber * 38 - nodeRing * 22) * (0.9 + speckle * 0.15);
    const b = (42 + fiber * 22 - nodeRing * 12) * (0.9 + speckle * 0.15);
    const h = 0.45 + fiber * 0.25 + nodeRing * 0.3;
    const rough = 0.36 + nodeRing * 0.24 + (1 - fiber) * 0.14;
    return [r, g, b, h, rough];
  });
}

/**
 * Warm handmade mulberry rice-paper hexagonal lantern glow with delicate dark-ink painted
 * bamboo sprigs silhouetted inside each glowing panel (墨竹剪影油纸灯笼)!
 */
export function createLanternPaperTex(disposables: DisposableBag): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = createCanvas(size);

  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, '#8c3b0f');
  grad.addColorStop(0.18, '#e87e24');
  grad.addColorStop(0.48, '#fff4c8');
  grad.addColorStop(0.62, '#ffd578');
  grad.addColorStop(0.84, '#d96e1c');
  grad.addColorStop(1, '#84360d');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Handmade mulberry paper fibers
  for (let i = 0; i < 1800; i++) {
    const x = hash2(i, 1.3) * size;
    const y = hash2(i, 7.9) * size;
    const len = 3 + hash2(i, 5.1) * 11;
    const ang = hash2(i, 2.7) * Math.PI * 2;
    ctx.strokeStyle = `rgba(145, 68, 20, ${0.05 + hash2(i, 3.1) * 0.1})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }

  // Delicate ink-wash bamboo sprig silhouettes painted inside each of the 6 hexagonal panels!
  ctx.save();
  ctx.strokeStyle = 'rgba(42, 22, 12, 0.42)';
  ctx.fillStyle = 'rgba(42, 22, 12, 0.36)';
  for (let p = 0; p < 6; p++) {
    const cx = ((p + 0.5) / 6) * size;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(cx - 10, size * 0.82);
    ctx.quadraticCurveTo(cx + 4, size * 0.52, cx + 10, size * 0.24);
    ctx.stroke();

    // 4 slender calligraphic ink bamboo leaves per panel
    const leafAnchors: [number, number, number][] = [
      [cx - 2, size * 0.62, -0.55],
      [cx + 3, size * 0.54, 0.48],
      [cx + 6, size * 0.4, -0.45],
      [cx + 8, size * 0.34, 0.52],
    ];
    for (const [lx, ly, rot] of leafAnchors) {
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rot);
      ctx.beginPath();
      ctx.ellipse(9, 0, 11, 2.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();

  // Carved dark rosewood hexagonal window lattice (6 panels × upper/lower muntins)
  ctx.fillStyle = '#1b0f09';
  for (let i = 0; i < 6; i++) {
    const x = Math.round((i / 6) * size);
    ctx.fillRect(x - 4, 0, 8, size);
  }
  for (const frac of [0.05, 0.21, 0.79, 0.95]) {
    ctx.fillRect(0, Math.round(frac * size) - 3, size, 6);
  }

  return configureTexture(canvas, disposables, true, 1, 1);
}

/**
 * 1024px Granular Geological Soil & Clay-Loam Strata PBR (真实的土壤分层):
 * Rich horizontal sedimentary bands, crisp soil crumbs, embedded mineral grit & small pebble pockets.
 */
export function createSoilStrataPBR(disposables: DisposableBag): ProceduralPBRMaps {
  return buildPBRFromPixelKernel(1024, 5.4, disposables, 1, 1, (u, v) => {
    const warp = (tileableFbm(u, v, 4, 4, 3) - 0.5) * 0.12;
    const strataWave = Math.sin((v + warp) * Math.PI * 10) * 0.5 + 0.5;
    const fineBand = Math.sin((v + warp * 1.4) * Math.PI * 28) * 0.5 + 0.5;
    const crumb = tileableFbm(u, v, 32, 32, 4);
    const grit = tileableValueNoise(u, v, 96, 96);
    const pebbleCell = tileableValueNoise(u * 1.3 + 0.17, v * 0.9 + 0.31, 18, 14);
    const pebbleMask = pebbleCell > 0.78 ? Math.min(1, (pebbleCell - 0.78) * 4.8) : 0;

    const shade =
      0.74 + strataWave * 0.22 + fineBand * 0.1 + (crumb - 0.5) * 0.28 + (grit - 0.5) * 0.12;
    const r = 108 * shade * (1 - pebbleMask * 0.18) + pebbleMask * 124;
    const g = 82 * shade * (1 - pebbleMask * 0.12) + pebbleMask * 116;
    const b = 62 * shade * (1 - pebbleMask * 0.05) + pebbleMask * 108;

    const h = Math.min(
      1,
      Math.max(0, 0.38 + crumb * 0.28 + strataWave * 0.12 + grit * 0.1 + pebbleMask * 0.28),
    );
    const rough = Math.min(0.98, Math.max(0.55, 0.92 - pebbleMask * 0.28 + (1 - crumb) * 0.08));
    return [r, g, b, h, rough];
  });
}

/**
 * 512px Traditional Jiangnan Ribbed Dark Clay Roof Tiles (黛瓦) PBR:
 * Repeating cylindrical pantile flutes with overlapped drip-course shadow ridges and subtle frost dust.
 */
export function createClayTilePBR(disposables: DisposableBag): ProceduralPBRMaps {
  return buildPBRFromPixelKernel(512, 4.2, disposables, 4, 3, (u, v) => {
    const colPhase = (u * 12) % 1;
    const arch = Math.sin(colPhase * Math.PI);
    const trough = colPhase < 0.08 || colPhase > 0.92 ? 0.0 : 1.0;

    const rowPhase = (v * 8) % 1;
    const lapStep = rowPhase < 0.09 ? rowPhase / 0.09 : 1.0;
    const weather = tileableFbm(u, v, 12, 12, 3);
    const micro = tileableValueNoise(u, v, 64, 64);

    // Matte slate-charcoal kiln-fired clay (黛青瓦)
    const lum =
      (0.34 + arch * 0.26 + weather * 0.16 + micro * 0.06) *
      (0.48 + 0.52 * lapStep) *
      (0.62 + 0.38 * trough);
    const r = lum * 88;
    const g = lum * 96;
    const b = lum * 112;
    const h = arch * 0.55 * trough + lapStep * 0.3 + weather * 0.15;
    const rough = 0.78 + (1 - arch) * 0.14 + (1 - weather) * 0.06;
    return [r, g, b, h, rough];
  });
}

/**
 * Warm backlit Jiangnan cottage lattice window mulberry paper glow (暖光花格窗纸).
 */
export function createCottageWindowTex(disposables: DisposableBag): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = createCanvas(size);

  const grad = ctx.createRadialGradient(
    size * 0.5,
    size * 0.56,
    12,
    size * 0.5,
    size * 0.5,
    size * 0.72,
  );
  grad.addColorStop(0, '#fff3c4');
  grad.addColorStop(0.38, '#ffbe58');
  grad.addColorStop(0.78, '#d97220');
  grad.addColorStop(1, '#7a340e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Delicate warm paper fibers + faint warm interior hearth silhouette glow
  for (let i = 0; i < 650; i++) {
    const x = hash2(i, 4.1) * size;
    const y = hash2(i, 9.3) * size;
    const len = 3 + hash2(i, 2.5) * 9;
    const ang = hash2(i, 6.7) * Math.PI * 2;
    ctx.strokeStyle = `rgba(130, 56, 16, ${0.06 + hash2(i, 1.9) * 0.09})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }

  return configureTexture(canvas, disposables, true, 1, 1);
}

/**
 * Weathered carved Jiangnan cedar ferry signboard texture (clean natural dark aged wood planks,
 * realistic wood grain, subtle wood knots & winter frost dusting — zero painted text or red seal).
 */
export function createFerrySignboardTex(disposables: DisposableBag): THREE.CanvasTexture {
  const w = 512;
  const h = 224;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');

  // Aged weathered dark cedar plank backdrop
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#3a2a1e');
  bg.addColorStop(0.5, '#4c3827');
  bg.addColorStop(1, '#312319');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Horizontal cedar wood grain streaks & plank seam
  for (let i = 0; i < 460; i++) {
    const y = hash2(i, 3.7) * h;
    const x = hash2(i, 8.1) * w * 0.4;
    const len = 80 + hash2(i, 5.3) * 380;
    ctx.strokeStyle =
      i % 2 === 0
        ? `rgba(24, 15, 9, ${0.14 + hash2(i, 2.1) * 0.16})`
        : `rgba(116, 88, 62, ${0.08 + hash2(i, 6.4) * 0.1})`;
    ctx.lineWidth = 1 + (i % 3);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y + (hash2(i, 1.9) - 0.5) * 4);
    ctx.stroke();
  }
  // Natural two-board horizontal join seam
  ctx.fillStyle = 'rgba(18, 12, 8, 0.54)';
  ctx.fillRect(0, Math.round(h * 0.52), w, 3);

  // Subtle organic dark cedar knots
  for (const [kx, ky, krx, kry] of [
    [118, 68, 18, 8],
    [364, 156, 22, 9],
    [258, 84, 12, 5],
  ] as const) {
    ctx.save();
    ctx.translate(kx, ky);
    ctx.strokeStyle = 'rgba(20, 12, 7, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 0, krx, kry, 0.08, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(26, 16, 10, 0.55)';
    ctx.beginPath();
    ctx.ellipse(0, 0, krx * 0.42, kry * 0.42, 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Understated carved wood border groove (pure weathered timber, zero painted text)
  ctx.strokeStyle = 'rgba(18, 11, 7, 0.46)';
  ctx.lineWidth = 4;
  ctx.strokeRect(16, 16, w - 32, h - 32);
  ctx.strokeStyle = 'rgba(128, 98, 70, 0.22)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(20, 20, w - 40, h - 40);

  // Subtle wood weathering speckles + light winter frost dusting along top edge
  for (let i = 0; i < 160; i++) {
    const x = hash2(i, 11.3) * w;
    const y = hash2(i, 17.9) * h;
    ctx.fillStyle = `rgba(46, 34, 24, ${0.14 + hash2(i, 4.7) * 0.24})`;
    ctx.fillRect(x, y, 2 + (i % 6), 1.5);
  }
  const frost = ctx.createLinearGradient(0, 0, 0, 34);
  frost.addColorStop(0, 'rgba(210, 224, 238, 0.36)');
  frost.addColorStop(1, 'rgba(210, 224, 238, 0)');
  ctx.fillStyle = frost;
  ctx.fillRect(0, 0, w, 34);

  return configureTexture(canvas, disposables, true, 1, 1);
}
