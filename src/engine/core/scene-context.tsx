import type { SceneMeta } from '@app/scene-types';
import { createContext, useContext } from 'react';
import type { InspectorRegistryStore } from './inspector';
import type { TelemetryStore } from './telemetry';
import type { ViewportControlStore } from './viewport-controls';

export interface SceneRuntimeContextValue {
  readonly meta: SceneMeta;
  readonly telemetry: TelemetryStore;
  readonly viewportControls: ViewportControlStore;
  readonly inspectorStore: InspectorRegistryStore;
}

export const SceneRuntimeContext = createContext<SceneRuntimeContextValue | null>(null);

export function useSceneRuntime(): SceneRuntimeContextValue {
  const ctx = useContext(SceneRuntimeContext);
  if (!ctx) {
    throw new Error('useSceneRuntime() must be called inside a mounted SceneShell.');
  }
  return ctx;
}
