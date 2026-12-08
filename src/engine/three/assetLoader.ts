import { withBaseUrl } from '@app/paths';
import type { DisposableBag } from '@engine/core/disposable';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { type GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import * as THREE from 'three/webgpu';
import { disposeObject3D } from './dispose';

export interface LoadedGLB {
  readonly scene: THREE.Group;
  readonly animations: readonly THREE.AnimationClip[];
  readonly gltf: GLTF;
  /** Quick lookup of every named Object3D inside the loaded scene graph. */
  readonly byName: ReadonlyMap<string, THREE.Object3D>;
  /** Convenience typed lookup for named scene nodes / animation pivots. */
  getNode: <T extends THREE.Object3D = THREE.Object3D>(name: string) => T | undefined;
}

export interface PBRTextureSetOptions {
  /** UV tiling repeat `[u, v]`. Defaults to `[1, 1]`. */
  repeat?: [number, number];
  /**
   * Whether to load `arm.webp` (AO=R, Roughness=G, Metalness=B).
   * - `true`: strictly loads `arm.webp` (rejects on error)
   * - `false`: skips `arm.webp`
   * - `undefined` (default): attempts to load `arm.webp` and falls back to `undefined` if absent
   */
  hasArm?: boolean;
  /** Texture anisotropy (default `8`). */
  anisotropy?: number;
  /** Horizontal wrap mode (default `THREE.RepeatWrapping`). */
  wrapS?: THREE.Wrapping;
  /** Vertical wrap mode (default `THREE.RepeatWrapping`). */
  wrapT?: THREE.Wrapping;
  /**
   * Vertical image flip (`true` for standard Three.js UVs, `false` for glTF/Blender UV sets).
   * Defaults to `true`.
   */
  flipY?: boolean;
}

export interface PBRTextureSet {
  readonly map: THREE.Texture;
  readonly normalMap: THREE.Texture;
  readonly armMap?: THREE.Texture;
  /** Binds `map`, `normalMap`, and packed ARM channels (AO=R, Roughness=G, Metalness=B) to a PBR material. */
  applyTo: (
    material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
    overrides?: {
      normalScale?: number | [number, number];
      aoMapIntensity?: number;
      roughness?: number;
      metalness?: number;
    },
  ) => void;
}

const DEFAULT_DRACO_PATH = '/draco/';

/**
 * Loads a Draco- and/or Meshopt-compressed `.glb` model 100% offline (local `/draco/`
 * decoders + bundled `MeshoptDecoder`) and automatically registers all geometries,
 * materials, and textures in `disposables`.
 */
export async function loadCompressedGLB(
  url: string,
  disposables: DisposableBag,
  onProgress?: (ratio: number) => void,
): Promise<LoadedGLB> {
  const loader = new GLTFLoader();
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath(withBaseUrl(DEFAULT_DRACO_PATH));
  loader.setDRACOLoader(dracoLoader);
  loader.setMeshoptDecoder(MeshoptDecoder);

  let dracoDisposed = false;
  const disposeDraco = () => {
    if (dracoDisposed) return;
    dracoDisposed = true;
    dracoLoader.dispose();
  };
  disposables.add(disposeDraco);

  try {
    const gltf = await new Promise<GLTF>((resolve, reject) => {
      loader.load(
        withBaseUrl(url),
        (result) => resolve(result),
        (event) => {
          if (onProgress && event.lengthComputable && event.total > 0) {
            onProgress(Math.min(1, Math.max(0, event.loaded / event.total)));
          }
        },
        (error) => reject(error),
      );
    });

    if (disposables.isDisposed) {
      disposeObject3D(gltf.scene);
    } else {
      disposables.add(() => {
        disposeObject3D(gltf.scene);
      });
    }

    const byName = new Map<string, THREE.Object3D>();
    gltf.scene.traverse((obj) => {
      if (obj.name) {
        byName.set(obj.name, obj);
      }
    });

    onProgress?.(1);

    return {
      scene: gltf.scene,
      animations: gltf.animations,
      gltf,
      byName,
      getNode: <T extends THREE.Object3D = THREE.Object3D>(name: string) =>
        byName.get(name) as T | undefined,
    };
  } finally {
    disposeDraco();
  }
}

function configureTexture(
  texture: THREE.Texture,
  colorSpace: THREE.ColorSpace,
  options: Required<
    Pick<PBRTextureSetOptions, 'repeat' | 'anisotropy' | 'wrapS' | 'wrapT' | 'flipY'>
  >,
): THREE.Texture {
  texture.colorSpace = colorSpace;
  texture.wrapS = options.wrapS;
  texture.wrapT = options.wrapT;
  texture.repeat.set(options.repeat[0], options.repeat[1]);
  texture.anisotropy = options.anisotropy;
  texture.flipY = options.flipY;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function loadTextureAsync(loader: THREE.TextureLoader, url: string): Promise<THREE.Texture> {
  return new Promise<THREE.Texture>((resolve, reject) => {
    loader.load(
      url,
      (tex) => resolve(tex),
      undefined,
      (err) => reject(err),
    );
  });
}

/**
 * Loads a WebP PBR texture set (`color.webp`, `normal.webp`, and optional `arm.webp`
 * where R=AO, G=Roughness, B=Metalness) with mipmaps, RepeatWrapping, and anisotropy=8.
 * Every loaded texture is automatically tracked in `disposables`.
 */
export async function loadPBRTextureSet(
  basePath: string,
  disposables: DisposableBag,
  options?: PBRTextureSetOptions,
): Promise<PBRTextureSet> {
  const cleanBase = withBaseUrl(basePath).replace(/\/+$/, '');
  const resolved = {
    repeat: options?.repeat ?? ([1, 1] as [number, number]),
    anisotropy: options?.anisotropy ?? 8,
    wrapS: options?.wrapS ?? THREE.RepeatWrapping,
    wrapT: options?.wrapT ?? THREE.RepeatWrapping,
    flipY: options?.flipY ?? true,
  };

  const loader = new THREE.TextureLoader();

  const colorPromise = loadTextureAsync(loader, `${cleanBase}/color.webp`);
  const normalPromise = loadTextureAsync(loader, `${cleanBase}/normal.webp`);

  let armPromise: Promise<THREE.Texture | undefined>;
  if (options?.hasArm === false) {
    armPromise = Promise.resolve(undefined);
  } else if (options?.hasArm === true) {
    armPromise = loadTextureAsync(loader, `${cleanBase}/arm.webp`);
  } else {
    armPromise = loadTextureAsync(loader, `${cleanBase}/arm.webp`).catch(() => undefined);
  }

  const [rawColor, rawNormal, rawArm] = await Promise.all([
    colorPromise,
    normalPromise,
    armPromise,
  ]);

  const map = configureTexture(rawColor, THREE.SRGBColorSpace, resolved);
  const normalMap = configureTexture(rawNormal, THREE.NoColorSpace, resolved);
  const armMap = rawArm ? configureTexture(rawArm, THREE.NoColorSpace, resolved) : undefined;

  if (disposables.isDisposed) {
    map.dispose();
    normalMap.dispose();
    armMap?.dispose();
  } else {
    disposables.track(map);
    disposables.track(normalMap);
    if (armMap) {
      disposables.track(armMap);
    }
  }

  return {
    map,
    normalMap,
    armMap,
    applyTo(material, overrides) {
      material.map = map;
      material.normalMap = normalMap;
      if (armMap) {
        material.aoMap = armMap;
        material.roughnessMap = armMap;
        material.metalnessMap = armMap;
      }
      if (overrides?.normalScale !== undefined) {
        if (Array.isArray(overrides.normalScale)) {
          material.normalScale.set(overrides.normalScale[0], overrides.normalScale[1]);
        } else {
          material.normalScale.set(overrides.normalScale, overrides.normalScale);
        }
      }
      if (overrides?.aoMapIntensity !== undefined) {
        material.aoMapIntensity = overrides.aoMapIntensity;
      }
      if (overrides?.roughness !== undefined) {
        material.roughness = overrides.roughness;
      }
      if (overrides?.metalness !== undefined) {
        material.metalness = overrides.metalness;
      }
      material.needsUpdate = true;
    },
  };
}

/**
 * Loads an equirectangular `.hdr` environment via `HDRLoader` and prefilters it into a
 * PMREM cube environment texture cleanly tracked in `disposables`.
 */
export async function loadHDRI(
  url: string,
  renderer: THREE.WebGPURenderer,
  disposables: DisposableBag,
): Promise<THREE.Texture> {
  const loader = new HDRLoader();
  const hdrTex = await new Promise<THREE.DataTexture>((resolve, reject) => {
    loader.load(
      withBaseUrl(url),
      (tex) => resolve(tex),
      undefined,
      (err) => reject(err),
    );
  });

  if (disposables.isDisposed) {
    hdrTex.dispose();
    return hdrTex;
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  try {
    const envTarget = pmrem.fromEquirectangular(hdrTex);
    hdrTex.dispose();
    disposables.track(envTarget);
    return envTarget.texture;
  } finally {
    pmrem.dispose();
  }
}
