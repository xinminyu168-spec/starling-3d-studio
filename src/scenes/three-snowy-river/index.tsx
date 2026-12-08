import { useSceneInspector } from '@engine/core/inspector';
import { useSceneRuntime } from '@engine/core/scene-context';
import { type ThreeWebGPUContext, ThreeWebGPUViewport } from '@engine/three/ThreeWebGPUViewport';
import { Button } from '@ui-sdk/react/button';
import { useCallback, useEffect, useRef } from 'react';
import {
  CAMERA_SHOTS,
  createSnowyRiverScene,
  DEFAULT_SNOWY_RIVER_PARAMS,
  type RiverMoodId,
  type SnowyRiverParams,
  type SnowyRiverSceneHandle,
} from './scene';

function CameraShotsSection({ onSelectShot }: { onSelectShot: (shotId: number) => void }) {
  return (
    <div className="grid grid-cols-2 gap-1.5 pt-1">
      {CAMERA_SHOTS.map((shot) => (
        <Button
          key={shot.id}
          onClick={() => onSelectShot(shot.id)}
          className="flex cursor-pointer items-center justify-between rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-[11px] font-medium text-[#cfd6e3] transition-colors hover:border-white/[0.18] hover:bg-white/[0.07] hover:text-white"
        >
          <span className="truncate">{shot.label}</span>
          <span className="font-mono text-[9.5px] text-[#6d7687]">{shot.id}</span>
        </Button>
      ))}
    </div>
  );
}

export default function ThreeSnowyRiverPage() {
  const { viewportControls } = useSceneRuntime();
  const handleRef = useRef<SnowyRiverSceneHandle | null>(null);

  const params = useSceneInspector<SnowyRiverParams>({
    title: 'Snowy River',
    defaults: DEFAULT_SNOWY_RIVER_PARAMS,
    presets: [
      {
        id: 'moonlit-night',
        label: 'Moonlit Night',
        values: {
          mood: 'moonlit-night',
          mistDensity: 0.85,
          lanternGlow: 1.35,
          snowCoverage: 1.0,
        },
      },
      {
        id: 'indigo-twilight',
        label: 'Indigo Twilight',
        values: {
          mood: 'indigo-twilight',
          mistDensity: 0.9,
          lanternGlow: 1.25,
          snowCoverage: 1.0,
        },
      },
      {
        id: 'xuan-mist',
        label: 'Xuan-Paper Dawn',
        values: {
          mood: 'xuan-mist',
          mistDensity: 1.05,
          lanternGlow: 1.15,
          snowCoverage: 1.1,
        },
      },
      {
        id: 'winter-dawn',
        label: 'Winter Dawn',
        values: {
          mood: 'winter-dawn',
          mistDensity: 0.88,
          lanternGlow: 1.2,
          snowCoverage: 0.95,
        },
      },
    ],
    sections: [
      {
        id: 'atmosphere',
        title: 'Atmosphere & Lighting',
        controls: [
          {
            type: 'slider',
            key: 'lanternGlow',
            label: 'Lantern firelight',
            min: 0.2,
            max: 2.4,
            step: 0.05,
            unit: '×',
          },
          {
            type: 'slider',
            key: 'mistDensity',
            label: 'Kettle steam wisps',
            min: 0.0,
            max: 1.4,
            step: 0.05,
          },
          {
            type: 'slider',
            key: 'snowCoverage',
            label: 'Snow dusting',
            min: 0.3,
            max: 1.5,
            step: 0.05,
          },
        ],
      },
      {
        id: 'snowfall',
        title: 'Compute Snowfall',
        controls: [
          {
            type: 'slider',
            key: 'snowSpeed',
            label: 'Fall velocity',
            min: 0.2,
            max: 2.2,
            step: 0.05,
            unit: '×',
          },
          {
            type: 'vec2',
            key: 'windBias',
            label: 'Winter breeze',
            minX: -1,
            maxX: 1,
            minY: -1,
            maxY: 1,
            xLabel: 'E/W',
            yLabel: 'N/S',
          },
          {
            type: 'toggle',
            key: 'autoDrift',
            label: 'Isometric turntable',
          },
        ],
      },
    ],
    extensions: [
      {
        id: 'shots',
        title: 'Camera Shots',
        placement: 'section',
        defaultOpen: true,
        render: () => (
          <CameraShotsSection onSelectShot={(shotId) => handleRef.current?.setShot(shotId)} />
        ),
      },
    ],
  });

  useEffect(() => {
    return viewportControls.registerDirectorActions({
      setShot: (shotId: number) => handleRef.current?.setShot(shotId),
      setMood: (mood: RiverMoodId) => handleRef.current?.setMood(mood),
      cycleMood: () => handleRef.current?.cycleMood(),
      triggerRipple: (x?: number, z?: number, strength?: number) =>
        handleRef.current?.triggerRipple(x, z, strength),
      pulseLantern: () => handleRef.current?.pulseLantern(),
      triggerTreeSnowfall: (treeIdx?: number) => handleRef.current?.triggerTreeSnowfall(treeIdx),
      launchHeron: () => handleRef.current?.launchHeron(),
      setWaterEnabled: (enabled: boolean) => handleRef.current?.setWaterEnabled(enabled),
      setParticlesVisible: (visible: boolean) => handleRef.current?.setParticlesVisible(visible),
      getWaterFill: () => handleRef.current?.getWaterFill() ?? 1,
    });
  }, [viewportControls]);

  const setup = useCallback(
    async (ctx: ThreeWebGPUContext) => {
      const handle = await createSnowyRiverScene(ctx, params, viewportControls);
      handleRef.current = handle;
      return handle.controller;
    },
    [params, viewportControls],
  );

  return <ThreeWebGPUViewport setup={setup} cameraFov={26} />;
}
