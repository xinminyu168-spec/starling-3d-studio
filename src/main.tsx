import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SceneRuntimeContext } from '@engine/core/scene-context';
import { InspectorRegistryStore } from '@engine/core/inspector';
import { TelemetryStore } from '@engine/core/telemetry';
import { ViewportControlStore, useViewportControls } from '@engine/core/viewport-controls';
import { ThreeWebGPUViewport, type ThreeWebGPUContext } from '@engine/three/ThreeWebGPUViewport';
import { meta } from '@scenes/three-snowy-river/meta';
import { createSnowyRiverScene, DEFAULT_SNOWY_RIVER_PARAMS, type SnowyRiverSceneHandle } from '@scenes/three-snowy-river/scene';
import './style.css';

const runtime = { meta, telemetry: new TelemetryStore(), viewportControls: new ViewportControlStore(), inspectorStore: new InspectorRegistryStore() };
const mobile = window.matchMedia('(pointer: coarse)').matches;
const poster = import.meta.env.BASE_URL + 'previews/three-snowy-river.webp';
const titles = ['全景','渔舟','雪屋','俯瞰'];
function Preview() {
  const handle = useRef<SnowyRiverSceneHandle | null>(null);
  const params = useRef({...DEFAULT_SNOWY_RIVER_PARAMS, windBias: {...DEFAULT_SNOWY_RIVER_PARAMS.windBias}});
  const [state, setState] = useState<'loading'|'ready'|'error'>('loading');
  const [message,setMessage] = useState('正在初始化原版 WebGPU 场景');
  const [slow,setSlow] = useState(false);
  const [shot,setShot] = useState(1);
  const [snow,setSnow] = useState(true);
  const controls = runtime.viewportControls;
  const vp = useViewportControls(controls);
  useEffect(() => {const t=window.setTimeout(()=>setSlow(true),60000); return ()=>window.clearTimeout(t);},[]);
  const setup = useCallback(async (ctx: ThreeWebGPUContext) => {
    try {
      if (!ctx.isWebGPU) throw new Error('此场景使用 GPU compute；当前设备或浏览器未启用 WebGPU。');
      const h = await createSnowyRiverScene(ctx, params.current, controls);
      handle.current = h;
      setState('ready');
      setMessage('场景初始化完成；画质与性能仍需实测');
      return h.controller;
    } catch (e) {
      setState('error');
      setMessage(e instanceof Error ? e.message : String(e));
      throw e;
    }
  },[controls]);
  const ready=state==='ready';
  return <main>
    <div className="stage"><ThreeWebGPUViewport setup={setup} cameraFov={26} maxDpr={mobile?1:2} className="viewport"/></div>
    {!ready && <div className="poster"><img src={poster} alt="原作者雪景参考图（非本次实时渲染）"/><div className="loading"><span>原作者参考图 · 非实时渲染</span><strong>{message}</strong>{vp.loadingProgress!==null&&<progress value={vp.loadingProgress} max={1}/>} {state==='loading'&&slow&&<small>初始化尚未完成，请检查 WebGPU 支持与控制台。</small>}{state==='error'&&<button onClick={()=>window.location.reload()}>重新加载</button>}</div></div>}
    <header><div><b>寒江独钓</b><small>独立复刻 R1 · Vitrine 原版资产</small></div><span>{ready?'WebGPU 已初始化':'未完成实时初始化'}</span></header>
    <nav aria-label="场景控制">
      {titles.map((t,i)=><button key={t} disabled={!ready} aria-pressed={shot===i+1} onClick={()=>{handle.current?.setShot(i+1);setShot(i+1);}}>{t}</button>)}
      <button disabled={!ready} onClick={()=>handle.current?.cycleMood()}>换光</button>
      <button disabled={!ready} onClick={()=>handle.current?.triggerRipple()}>涟漪</button>
      <button disabled={!ready} onClick={()=>{handle.current?.setParticlesVisible(!snow);setSnow(!snow);}}>{snow?'关雪':'开雪'}</button>
      <button disabled={!ready||!vp.hasSoundscape} onClick={()=>void controls.toggleSoundMuted()}>{vp.soundMuted?'开音':'静音'}</button>
      <button disabled={!ready} onClick={()=>controls.togglePaused()}>{vp.paused?'播放':'暂停'}</button>
      <button disabled={!ready} onClick={()=>void controls.captureSnapshot('snowy-river')}>截图</button>
    </nav>
  </main>;
}
const root=document.getElementById('root');
if(!root)throw new Error('Missing root');
createRoot(root).render(<SceneRuntimeContext.Provider value={runtime}><Preview/></SceneRuntimeContext.Provider>);
