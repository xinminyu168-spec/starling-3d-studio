import { DisposableBag } from '@engine/core/disposable';
import { useSceneRuntime } from '@engine/core/scene-context';
import type { TelemetryFrameStats } from '@engine/core/telemetry';
import { useEffect, useRef } from 'react';
import * as THREE from 'three/webgpu';
import { disposeObject3D } from './dispose';

/**
 * Compensates Three.js vertical FOV on portrait and narrow viewports (`aspect < 1.15`) so
 * dioramas and architectural subjects retain comfortable horizontal framing instead of clipping
 * left/right edges. Desktop landscape viewports (`aspect >= 1.15`) keep `baseFov` untouched.
 */
export function computeResponsiveFov(baseFov: number, aspect: number): number {
  const refAspect = 1.15;
  if (!Number.isFinite(aspect) || aspect <= 0 || aspect >= refAspect) return baseFov;
  const baseRad = THREE.MathUtils.degToRad(baseFov);
  const scale = (refAspect / Math.max(aspect, 0.38)) ** 0.72;
  const compensated = 2 * Math.atan(Math.tan(baseRad * 0.5) * scale);
  return Math.min(THREE.MathUtils.radToDeg(compensated), Math.max(baseFov + 22, 46));
}

export interface ThreeWebGPUContext {
  readonly container: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  readonly renderer: THREE.WebGPURenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly disposables: DisposableBag;
  readonly isWebGPU: boolean;
  readonly setTelemetryExtra: (
    extra: Pick<TelemetryFrameStats, 'entities' | 'entityLabel'>,
  ) => void;
  getSize: () => { width: number; height: number; dpr: number };
}

export interface ThreeWebGPUController {
  /** Called once per frame with scaled deltaSeconds and elapsedSeconds. */
  update?: (dt: number, elapsed: number) => void;
  /** Optional custom render/compute pass. Defaults to renderer.render(scene, camera). */
  render?: (dt: number, elapsed: number) => void;
  /** Called on viewport resize. */
  resize?: (width: number, height: number, dpr: number) => void;
  /** Called when the user triggers Reset (R or Inspector button). */
  reset?: () => void;
  /** Custom cleanup before automatic scene/renderer teardown. */
  dispose?: () => void;
}

export type ThreeWebGPUFactory = (
  ctx: ThreeWebGPUContext,
) => ThreeWebGPUController | Promise<ThreeWebGPUController>;

export interface ThreeWebGPUViewportProps {
  setup: ThreeWebGPUFactory;
  maxDpr?: number;
  antialias?: boolean;
  alpha?: boolean;
  toneMapping?: THREE.ToneMapping;
  toneMappingExposure?: number;
  cameraFov?: number;
  cameraNear?: number;
  cameraFar?: number;
  pauseWhenHidden?: boolean;
  className?: string;
}

/**
 * React 19 StrictMode-safe imperative host for Three.js WebGPURenderer + TSL Compute.
 * Safely serializes async `renderer.init()` with unmount cleanup, negotiates WebGPU
 * with automatic WebGL2 fallback, and integrates live DPR, time-scale, pause, and capture.
 */
export function ThreeWebGPUViewport({
  setup,
  maxDpr = 2,
  antialias = true,
  alpha = false,
  toneMapping = THREE.ACESFilmicToneMapping,
  toneMappingExposure = 1.0,
  cameraFov = 46,
  cameraNear = 0.1,
  cameraFar = 500,
  pauseWhenHidden = true,
  className = 'h-full w-full',
}: ThreeWebGPUViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const setupRef = useRef(setup);
  setupRef.current = setup;

  const { telemetry, viewportControls } = useSceneRuntime();

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let initialized = false;
    let rafId = 0;
    let hiddenPaused = false;
    let controller: ThreeWebGPUController | null = null;
    let extraTelemetry: Pick<TelemetryFrameStats, 'entities' | 'entityLabel'> = {};

    const disposables = new DisposableBag();

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    const getDpr = () => viewportControls.resolveDpr(maxDpr);

    const renderer = new THREE.WebGPURenderer({
      antialias,
      alpha,
      powerPreference: 'high-performance',
    });

    renderer.setPixelRatio(getDpr());
    renderer.setSize(width, height, false);
    renderer.toneMapping = toneMapping;
    renderer.toneMappingExposure = toneMappingExposure;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    canvas.style.userSelect = 'none';

    const scene = new THREE.Scene();
    const initialAspect = width / height;
    const camera = new THREE.PerspectiveCamera(
      computeResponsiveFov(cameraFov, initialAspect),
      initialAspect,
      cameraNear,
      cameraFar,
    );
    camera.position.set(0, 2.5, 9);

    telemetry.reset();

    let currentWidth = width;
    let currentHeight = height;

    const applyResize = () => {
      if (cancelled || !initialized) return;
      const nextW = Math.max(container.clientWidth, 1);
      const nextH = Math.max(container.clientHeight, 1);
      const dpr = getDpr();
      currentWidth = nextW;
      currentHeight = nextH;

      const nextAspect = nextW / nextH;
      camera.aspect = nextAspect;
      camera.fov = computeResponsiveFov(cameraFov, nextAspect);
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(dpr);
      renderer.setSize(nextW, nextH, false);
      controller?.resize?.(nextW, nextH, dpr);
    };

    const initPromise = renderer
      .init()
      .then(async () => {
        initialized = true;
        if (cancelled) return;

        container.appendChild(canvas);

        const backendObj = renderer.backend as { isWebGPUBackend?: boolean } | undefined;
        const isWebGPU = Boolean(backendObj?.isWebGPUBackend);
        const backendLabel = isWebGPU ? 'WebGPU (TSL)' : 'WebGL2 (TSL)';
        telemetry.setBackend(backendLabel);

        const resizeObserver = new ResizeObserver(applyResize);
        resizeObserver.observe(container);
        disposables.add(() => resizeObserver.disconnect());

        let lastDprMode = viewportControls.state.dprMode;
        disposables.add(
          viewportControls.subscribe(() => {
            if (viewportControls.state.dprMode !== lastDprMode) {
              lastDprMode = viewportControls.state.dprMode;
              applyResize();
            }
          }),
        );

        if (pauseWhenHidden) {
          disposables.listen(document, 'visibilitychange', () => {
            hiddenPaused = document.visibilityState !== 'visible';
          });
        }

        const ctx: ThreeWebGPUContext = {
          container,
          canvas,
          renderer,
          scene,
          camera,
          disposables,
          isWebGPU,
          setTelemetryExtra: (extra) => {
            extraTelemetry = extra;
          },
          getSize: () => ({ width: currentWidth, height: currentHeight, dpr: getDpr() }),
        };

        const ctrl = await setupRef.current(ctx);
        if (cancelled) {
          ctrl?.dispose?.();
          return;
        }
        controller = ctrl;
        applyResize();

        if (controller.reset) {
          const resetFn = controller.reset;
          disposables.add(viewportControls.registerResetHandler(resetFn));
        }

        disposables.add(viewportControls.registerCanvasProvider(() => canvas));
        disposables.add(viewportControls.registerRendererProvider(() => renderer));

        disposables.add(
          viewportControls.registerCaptureHandler(() => {
            if (cancelled || !initialized) return null;
            if (controller?.render) {
              controller.render(0, elapsed);
            } else {
              renderer.render(scene, camera);
            }
            return canvas.toDataURL('image/png');
          }),
        );

        let lastTime = performance.now();
        let elapsed = 0;
        let manualLoop = false;

        const renderStep = (dt: number, rawDeltaMs: number) => {
          elapsed += dt;

          controller?.update?.(dt, elapsed);

          if (controller?.render) {
            controller.render(dt, elapsed);
          } else {
            renderer.render(scene, camera);
          }

          telemetry.recordFrame(rawDeltaMs, {
            backend: backendLabel,
            drawCalls: renderer.info.render.drawCalls ?? renderer.info.render.calls ?? null,
            triangles: renderer.info.render.triangles ?? null,
            geometries: renderer.info.memory.geometries ?? null,
            textures: renderer.info.memory.textures ?? null,
            entities: extraTelemetry.entities,
            entityLabel: extraTelemetry.entityLabel,
          });
        };

        const tick = (now: number) => {
          if (cancelled || manualLoop) return;
          rafId = requestAnimationFrame(tick);

          const rawDeltaMs = now - lastTime;
          lastTime = now;
          if (hiddenPaused) return;

          const vp = viewportControls.state;
          const dt = vp.paused ? 0 : Math.min(rawDeltaMs / 1000, 0.1) * vp.timeScale;
          renderStep(dt, rawDeltaMs);
        };

        disposables.add(
          viewportControls.registerFrameStepper(
            async (dtSeconds: number) => {
              if (cancelled || !initialized) return;
              const safeDt =
                Math.max(0, Math.min(dtSeconds, 0.1)) * viewportControls.state.timeScale;
              renderStep(safeDt, safeDt * 1000);
              await new Promise<void>((resolveFrame) => {
                requestAnimationFrame(() => resolveFrame());
              });
            },
            (enabled: boolean) => {
              if (cancelled || manualLoop === enabled) return;
              manualLoop = enabled;
              if (enabled) {
                cancelAnimationFrame(rafId);
                rafId = 0;
              } else {
                lastTime = performance.now();
                rafId = requestAnimationFrame(tick);
              }
            },
          ),
        );

        lastTime = performance.now();
        rafId = requestAnimationFrame(tick);
      })
      .catch((error) => {
        if (!cancelled) {
          console.error('[ThreeWebGPUViewport] Failed to initialize WebGPURenderer:', error);
        }
      });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);

      const teardown = () => {
        try {
          controller?.dispose?.();
        } catch (error) {
          console.error('[ThreeWebGPUViewport] Controller dispose error:', error);
        }
        disposables.dispose();
        disposeObject3D(scene);
        scene.clear();
        if (initialized) {
          renderer.dispose();
        }
        if (canvas.parentElement === container) {
          container.removeChild(canvas);
        }
      };

      void initPromise.finally(teardown);
    };
  }, [
    alpha,
    antialias,
    cameraFar,
    cameraFov,
    cameraNear,
    maxDpr,
    pauseWhenHidden,
    telemetry,
    toneMapping,
    toneMappingExposure,
    viewportControls,
  ]);

  return <div ref={containerRef} className={`relative overflow-hidden ${className}`} />;
}
