import '@fontsource/patrick-hand/400.css';
import './ui/styles.css';
import { Game } from './game';
import { UI } from './ui/ui';
import { Controller } from './input/controller';
import { setLang, t, getLang } from './ui/i18n';
import { serialize, applySave, storeSave, loadStored, SaveData } from './state/save';
import { Bridge } from './embed/bridge';
import { toolById, TOOLS } from './tools/tools';
import type { Quality } from './core/config';

const VERSION = '0.1.0';
const params = new URLSearchParams(location.search);
const embedParam = params.get('embed') === '1';
const uiMode = (params.get('ui') === 'minimal' ? 'minimal' : 'full') as 'full' | 'minimal';
const autosave = params.get('autosave') !== '0' && !embedParam;
const langParam = params.get('lang');
// 沙箱 iframe 里 localStorage 可能被禁用（访问即抛错）：统一走安全封装
const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* 忽略 */ } },
};
setLang(langParam === 'en' || langParam === 'zh' ? langParam : (store.get('kg-lang') as 'zh' | 'en') || (navigator.language.startsWith('zh') ? 'zh' : 'en'));

function pickQuality(): Quality {
  const q = params.get('quality') || store.get('kg-quality');
  if (q === 'high' || q === 'low') return q;
  const mobile = matchMedia('(pointer: coarse)').matches;
  return mobile || (navigator.hardwareConcurrency ?? 8) <= 4 ? 'low' : 'high';
}

function hasWebGL2() {
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
}

const loader = document.querySelector('.loader') as HTMLDivElement;
loader.querySelector('.msg')!.textContent = t('loading');

async function boot() {
  if (!hasWebGL2()) { loader.querySelector('.msg')!.textContent = t('webgl'); return; }
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  const seedParam = params.get('seed');
  const stored = autosave && !seedParam ? await loadStored('autosave') : null;
  const seed = seedParam ? (parseInt(seedParam, 10) >>> 0) : 20261202;
  const game = new Game(canvas, pickQuality(), seed);
  UI.loadTools();

  let saveTimer = 0;
  let newWorldArmed = 0;
  let dirty = false;
  const doSave = async (toast = false) => {
    const data = await serialize(game);
    if (autosave) {
      try { await storeSave('autosave', data); } catch (e) { console.warn('autosave unavailable', e); }
    }
    dirty = false;
    if (toast) ui.toast(t('saved'));
    return data;
  };

  const exportFile = async () => {
    const data = await serialize(game);
    const json = JSON.stringify(data);
    // 在网页/沙箱 iframe 中下载会被拦截：改为复制到剪贴板（导入时可粘贴保存成 .json 文件）
    if (window.parent !== window) {
      try {
        await navigator.clipboard.writeText(json);
        ui.toast(t('copied'));
      } catch {
        ui.toast(t('exportBlocked'));
      }
      return;
    }
    const blob = new Blob([json], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `garden-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const ui = new UI(game, {
    save: () => void doSave(true),
    exportFile: () => void exportFile(),
    importFile: async (f) => {
      try {
        await applySave(game, JSON.parse(await f.text()));
        ui.syncDayNight();
        ui.toast(t('imported'));
        void doSave();
      } catch { ui.toast(t('loadFail')); }
    },
    newWorld: () => {
      // 不用 confirm()：在沙箱 WebView / iframe 里会被拦截。改为 4 秒内再点一次确认。
      if (performance.now() - newWorldArmed > 4000) { newWorldArmed = performance.now(); ui.toast(t('confirmNew'), 4000); return; }
      newWorldArmed = 0;
      game.initWorld((Math.random() * 2 ** 31) >>> 0, true);
      void doSave();
    },
    setQuality: (q) => { game.setQuality(q); store.set('kg-quality', q); },
    toggleLang: () => { store.set('kg-lang', getLang() === 'zh' ? 'en' : 'zh'); location.reload(); },
    home: () => game.rig.setFocus(0, 0),
  }, uiMode);
  const ctrl = new Controller(game, ui, canvas);

  // 光照拨盘、风等控件的初始值立即生效
  for (const tool of TOOLS) for (const c of tool.controls) tool.changed?.(game, c.id);

  if (stored) {
    try { await applySave(game, stored); ui.syncDayNight(); } catch (e) { console.warn('autosave ignored', e); }
  }

  // 新池塘提示
  let pondCount = game.world.ponds.length;
  game.on('change', () => {
    dirty = true;
    if (game.world.ponds.length > pondCount) ui.toast(t('pondMade'));
    pondCount = game.world.ponds.length;
    bridge.send({ type: 'changed' });
    clearTimeout(saveTimer);
    if (autosave) saveTimer = window.setTimeout(() => { if (dirty) void doSave(); }, 2500);
  });

  // 嵌入桥
  const bridge = new Bridge(async (cmd) => {
    switch (cmd.type) {
      case 'load': await applySave(game, cmd.payload); ui.syncDayNight(); return { type: 'loaded' };
      case 'save': return { type: 'saved', payload: await serialize(game) };
      case 'setTimeOfDay': game.sky.setNight(cmd.payload === 'night'); ui.syncDayNight(); return null;
      case 'setTool': {
        const tool = toolById(cmd.payload);
        if (!tool) throw new Error('unknown tool ' + cmd.payload);
        ui.press(tool);
        return null;
      }
      case 'pause': game.paused = true; return null;
      case 'resume': game.paused = false; return null;
      case 'newWorld': game.initWorld(cmd.payload?.seed ?? ((Math.random() * 2 ** 31) >>> 0), true); return { type: 'loaded' };
      case 'getStats': return { type: 'stats', payload: game.stats() };
    }
  }, VERSION, params.get('hostOrigin') || '*');

  const resize = () => game.resize(window.innerWidth, window.innerHeight);
  window.addEventListener('resize', resize);
  resize();

  // 主循环 + 自动降档
  let last = performance.now();
  let fpsAcc = 0, fpsN = 0, slowSecs = 0;
  let shown = false;
  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (game.paused || document.hidden) return;
    game.update(dt);
    ctrl.update();
    game.render();
    if (!shown && game.loading === 0) {
      shown = true;
      loader.classList.add('hide');
      ui.toast(matchMedia('(pointer: coarse)').matches ? t('helpTouch') : t('help'), 6500);
      bridge.send({ type: 'ready', payload: { version: VERSION, protocol: 1, tools: TOOLS.map((x) => x.id) } });
    }
    fpsAcc += dt; fpsN++;
    if (fpsAcc >= 1) {
      const fps = fpsN / fpsAcc;
      (window as unknown as { __fps: number }).__fps = fps;
      slowSecs = fps < 32 ? slowSecs + 1 : 0;
      if (slowSecs >= 4 && game.quality === 'high' && !params.get('quality') && !store.get('kg-quality')) {
        game.setQuality('low');
        slowSecs = 0;
      }
      fpsAcc = 0; fpsN = 0;
    }
  };
  requestAnimationFrame(frame);
  window.addEventListener('pagehide', () => { if (dirty && autosave) void doSave(); });

  // 调试与冒烟测试入口
  (window as unknown as Record<string, unknown>).__garden = { game, ui, ctrl, serialize: () => serialize(game), applySave: (d: SaveData) => applySave(game, d) };
}

void boot();
