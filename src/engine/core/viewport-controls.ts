import { useSyncExternalStore } from 'react';

export type DprMode = 'auto' | '1' | '1.5' | '2';

export interface LayerToggleSpec {
  readonly id: string;
  readonly label: string;
  readonly visible: boolean;
  readonly onChange: (visible: boolean) => void;
}

export interface SoundscapeLike {
  readonly muted: boolean;
  toggleMute: () => Promise<boolean> | boolean;
  setMuted: (muted: boolean) => Promise<void> | void;
  subscribe: (listener: () => void) => () => void;
  dispose?: () => void;
}

export interface ViewportControlState {
  readonly paused: boolean;
  readonly timeScale: number;
  readonly dprMode: DprMode;
  readonly layerToggles: readonly LayerToggleSpec[];
  readonly hasSoundscape: boolean;
  readonly soundMuted: boolean;
  readonly loadingProgress: number | null;
}

export type StageDirectorActions = Record<string, (...args: never[]) => unknown>;

const EMPTY_LAYERS: readonly LayerToggleSpec[] = [];

const DEFAULT_STATE: ViewportControlState = {
  paused: false,
  timeScale: 1,
  dprMode: 'auto',
  layerToggles: EMPTY_LAYERS,
  hasSoundscape: false,
  soundMuted: true,
  loadingProgress: null,
};

/**
 * Universal viewport controls available across every scene regardless of engine.
 * Also provides an invisible canvas & choreography registry for headless/agent capture,
 * scene layer toggles, Web Audio soundscape binding, and progressive loading progress.
 */
export class ViewportControlStore {
  private current: ViewportControlState = DEFAULT_STATE;
  private readonly listeners = new Set<() => void>();
  private resetHandlers = new Set<() => void>();
  private captureHandler: (() => Promise<string | null> | string | null) | null = null;
  private stepHandler: ((dtSeconds: number) => Promise<void> | void) | null = null;
  private manualLoopHandler: ((enabled: boolean) => void) | null = null;
  private canvasProvider: (() => HTMLCanvasElement | null) | null = null;
  private rendererProvider: (() => unknown) | null = null;
  private directorActions: StageDirectorActions = {};
  private soundscape: SoundscapeLike | null = null;
  private soundscapeUnsub: (() => void) | null = null;
  private layerRegistryToken = 0;

  get state(): ViewportControlState {
    return this.current;
  }

  resolveDpr(maxDpr = 2): number {
    const mode = this.current.dprMode;
    if (mode === 'auto') return Math.min(window.devicePixelRatio || 1, maxDpr);
    return Number(mode);
  }

  setPaused(paused: boolean): void {
    if (this.current.paused === paused) return;
    this.current = { ...this.current, paused };
    this.emit();
  }

  togglePaused(): void {
    this.setPaused(!this.current.paused);
  }

  setTimeScale(timeScale: number): void {
    if (this.current.timeScale === timeScale) return;
    this.current = { ...this.current, timeScale };
    this.emit();
  }

  setDprMode(dprMode: DprMode): void {
    if (this.current.dprMode === dprMode) return;
    this.current = { ...this.current, dprMode };
    this.emit();
  }

  /**
   * Registers scene visibility toggles rendered cleanly inside the Studio Inspector.
   * Returns a cleanup function suitable for `disposables.add(...)`.
   */
  registerLayerToggles(toggles: readonly LayerToggleSpec[]): () => void {
    const token = ++this.layerRegistryToken;
    this.current = {
      ...this.current,
      layerToggles: toggles.map((item) => ({ ...item })),
    };
    this.emit();

    return () => {
      if (this.layerRegistryToken !== token) return;
      this.current = { ...this.current, layerToggles: EMPTY_LAYERS };
      this.emit();
    };
  }

  setLayerVisible(id: string, visible: boolean): void {
    const idx = this.current.layerToggles.findIndex((item) => item.id === id);
    if (idx < 0) return;
    const existing = this.current.layerToggles[idx];
    if (!existing || existing.visible === visible) return;

    const next = this.current.layerToggles.map((item) =>
      item.id === id ? { ...item, visible } : item,
    );
    this.current = { ...this.current, layerToggles: next };
    this.emit();

    try {
      existing.onChange(visible);
    } catch (error) {
      console.error('[ViewportControlStore] Layer toggle callback error:', error);
    }
  }

  toggleLayer(id: string): void {
    const existing = this.current.layerToggles.find((item) => item.id === id);
    if (!existing) return;
    this.setLayerVisible(id, !existing.visible);
  }

  /**
   * Binds a scene's `SoundscapeController` to the top-right HUD instrument bar.
   * Returns a cleanup function suitable for `disposables.add(...)`.
   */
  registerSoundscape(controller: SoundscapeLike): () => void {
    this.soundscapeUnsub?.();
    this.soundscape = controller;
    this.soundscapeUnsub = controller.subscribe(() => {
      if (this.soundscape !== controller) return;
      if (this.current.soundMuted === controller.muted) return;
      this.current = { ...this.current, soundMuted: controller.muted };
      this.emit();
    });

    this.current = {
      ...this.current,
      hasSoundscape: true,
      soundMuted: controller.muted,
    };
    this.emit();

    return () => {
      if (this.soundscape !== controller) return;
      this.soundscapeUnsub?.();
      this.soundscapeUnsub = null;
      this.soundscape = null;
      this.current = {
        ...this.current,
        hasSoundscape: false,
        soundMuted: true,
      };
      this.emit();
    };
  }

  getSoundscape(): SoundscapeLike | null {
    return this.soundscape;
  }

  async toggleSoundMuted(): Promise<boolean> {
    if (!this.soundscape) return true;
    const nextMuted = await this.soundscape.toggleMute();
    if (this.current.soundMuted !== nextMuted) {
      this.current = { ...this.current, soundMuted: nextMuted };
      this.emit();
    }
    return nextMuted;
  }

  /**
   * Updates progressive asset loading ratio (`0..1`) or clears it (`null` / `1`).
   */
  setLoadingProgress(ratio: number | null): void {
    const normalized =
      ratio === null || !Number.isFinite(ratio) ? null : Math.min(1, Math.max(0, ratio));
    if (this.current.loadingProgress === normalized) return;
    this.current = { ...this.current, loadingProgress: normalized };
    this.emit();
  }

  registerResetHandler(handler: () => void): () => void {
    this.resetHandlers.add(handler);
    return () => {
      this.resetHandlers.delete(handler);
    };
  }

  triggerSceneReset(): void {
    for (const handler of this.resetHandlers) {
      try {
        handler();
      } catch (error) {
        console.error('[ViewportControlStore] Reset handler error:', error);
      }
    }
  }

  registerCaptureHandler(handler: () => Promise<string | null> | string | null): () => void {
    this.captureHandler = handler;
    return () => {
      if (this.captureHandler === handler) {
        this.captureHandler = null;
      }
    };
  }

  registerFrameStepper(
    stepHandler: (dtSeconds: number) => Promise<void> | void,
    manualLoopHandler: (enabled: boolean) => void,
  ): () => void {
    this.stepHandler = stepHandler;
    this.manualLoopHandler = manualLoopHandler;
    return () => {
      if (this.stepHandler === stepHandler) {
        this.stepHandler = null;
      }
      if (this.manualLoopHandler === manualLoopHandler) {
        this.manualLoopHandler = null;
      }
    };
  }

  setManualLoop(enabled: boolean): void {
    this.manualLoopHandler?.(enabled);
  }

  async stepFrame(dtSeconds = 1 / 60): Promise<void> {
    await this.stepHandler?.(dtSeconds);
  }

  registerCanvasProvider(provider: () => HTMLCanvasElement | null): () => void {
    this.canvasProvider = provider;
    return () => {
      if (this.canvasProvider === provider) {
        this.canvasProvider = null;
      }
    };
  }

  getCanvas(): HTMLCanvasElement | null {
    return this.canvasProvider?.() ?? null;
  }

  registerRendererProvider(provider: () => unknown): () => void {
    this.rendererProvider = provider;
    return () => {
      if (this.rendererProvider === provider) {
        this.rendererProvider = null;
      }
    };
  }

  getRenderer(): unknown {
    return this.rendererProvider?.() ?? null;
  }

  registerDirectorActions(actions: StageDirectorActions): () => void {
    this.directorActions = { ...this.directorActions, ...actions };
    return () => {
      for (const key of Object.keys(actions)) {
        delete this.directorActions[key];
      }
    };
  }

  getDirectorActions(): StageDirectorActions {
    return this.directorActions;
  }

  async captureSnapshot(filenamePrefix: string): Promise<boolean> {
    try {
      const dataUrl = this.captureHandler ? await this.captureHandler() : null;
      if (!dataUrl) return false;

      const link = document.createElement('a');
      link.download = `${filenamePrefix}-${Date.now()}.png`;
      link.href = dataUrl;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      return true;
    } catch (error) {
      console.error('[ViewportControlStore] Snapshot capture failed:', error);
      return false;
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): ViewportControlState => this.current;

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export function useViewportControls(store: ViewportControlStore): ViewportControlState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
