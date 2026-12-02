// DOM 界面：底部圆形工具栏、浮在图标上方的属性面板、悬停提示、右上角菜单、提示条。
import type { Game } from '../game';
import type { Tool, Control } from '../tools/types';
import { TOOLS } from '../tools/tools';
import { tr, t, getLang } from './i18n';
import { ICONS } from './icons';

export interface UIHooks {
  save: () => void;
  exportFile: () => void;
  importFile: (f: File) => void;
  newWorld: () => void;
  setQuality: (q: 'high' | 'low') => void;
  toggleLang: () => void;
  home: () => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
};

export class UI {
  root: HTMLDivElement;
  bar: HTMLDivElement;
  panel: HTMLDivElement;
  tip: HTMLDivElement;
  toastEl: HTMLDivElement;
  active: Tool;
  private buttons = new Map<string, HTMLButtonElement>();
  private toastTimer = 0;
  onToolChange: ((t: Tool) => void) | null = null;

  constructor(private game: Game, private hooks: UIHooks, mode: 'full' | 'minimal') {
    this.root = el('div', 'ui');
    this.bar = el('div', 'toolbar');
    this.panel = el('div', 'panel');
    this.tip = el('div', 'tip');
    this.toastEl = el('div', 'toast');
    this.root.append(this.panel, this.bar, this.tip, this.toastEl);
    if (mode === 'full') this.root.append(this.buildMenu());
    document.body.append(this.root);
    this.active = TOOLS.find((x) => x.id === 'tree')!;
    this.buildBar();
    this.select(this.active);
    window.addEventListener('resize', () => this.placePanel());
    game.on('undo', () => this.renderPanel());
  }

  private buildBar() {
    for (const tool of TOOLS) {
      const b = el('button', 'tool' + (tool.groupStart ? ' group' : ''), `<span class="disc" style="background:${tool.bg}">${tool.icon}</span>`);
      b.dataset.tool = tool.id;
      b.setAttribute('aria-label', tr(tool.name));
      b.addEventListener('click', () => this.press(tool));
      b.addEventListener('pointerenter', () => this.showTip(tool, b));
      b.addEventListener('pointerleave', () => this.tip.classList.remove('show'));
      this.bar.append(b);
      this.buttons.set(tool.id, b);
    }
    this.syncDayNight();
  }

  /** 点击工具：动作类立即执行，画笔类切换选中。 */
  press(tool: Tool) {
    if (tool.action) {
      tool.action(this.game);
      const b = this.buttons.get(tool.id)!;
      b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
      if (tool.id === 'daynight') this.syncDayNight();
      this.showTip(tool, b);
      return;
    }
    this.select(tool);
  }

  select(tool: Tool) {
    this.active = tool;
    for (const [id, b] of this.buttons) b.classList.toggle('active', id === tool.id);
    this.renderPanel();
    this.onToolChange?.(tool);
  }

  syncDayNight() {
    const b = this.buttons.get('daynight');
    if (!b) return;
    const night = this.game.sky.target > 0.5;
    b.querySelector('.disc')!.innerHTML = night ? ICONS.moon : ICONS.sun;
    (b.querySelector('.disc') as HTMLElement).style.background = night ? '#5b4fa8' : '#e0a83a';
  }

  private showTip(tool: Tool, b: HTMLElement) {
    let name = tr(tool.name);
    if (tool.id === 'daynight') name = this.game.sky.target > 0.5 ? (getLang() === 'zh' ? '夜晚' : 'Dusk') : (getLang() === 'zh' ? '白天' : 'Day');
    this.tip.innerHTML = `${name}<kbd>${tool.key.toUpperCase()}</kbd>`;
    const r = b.getBoundingClientRect();
    this.tip.style.left = `${r.left + r.width / 2}px`;
    this.tip.style.top = `${r.top - 10}px`;
    this.tip.classList.add('show');
  }

  renderPanel() {
    const tool = this.active;
    this.panel.innerHTML = '';
    if (!tool.controls.length) { this.panel.classList.remove('show'); return; }
    this.panel.classList.add('show');
    const dial = tool.controls.find((c) => c.kind === 'dial');
    const rows = el('div', 'rows');
    if (dial && tool.id === 'light') {
      const wrap = el('div', 'with-dial');
      wrap.append(this.makeDial(tool, dial as Extract<Control, { kind: 'dial' }>), rows);
      this.panel.append(wrap);
    } else {
      this.panel.append(rows);
    }
    for (const c of tool.controls) {
      if (c === dial && tool.id === 'light') continue;
      rows.append(this.makeControl(tool, c));
    }
    this.placePanel();
  }

  private makeControl(tool: Tool, c: Control): HTMLElement {
    const row = el('div', 'row');
    const label = el('label', '', tr(c.label));
    row.append(label);
    if (c.kind === 'slider') {
      const s = el('div', 'slider');
      const fill = el('div', 'fill');
      const thumb = el('div', 'thumb');
      s.append(fill, thumb);
      const sync = () => {
        const k = (c.value - c.min) / (c.max - c.min);
        fill.style.width = `${k * 100}%`;
        thumb.style.left = `${k * 100}%`;
      };
      const setFrom = (ev: PointerEvent) => {
        const r = s.getBoundingClientRect();
        const k = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
        const v = c.min + k * (c.max - c.min);
        c.value = Math.round(v / c.step) * c.step;
        sync();
        tool.changed?.(this.game, c.id);
        this.saveTool(tool);
      };
      s.addEventListener('pointerdown', (ev) => { s.setPointerCapture(ev.pointerId); setFrom(ev); s.classList.add('drag'); });
      s.addEventListener('pointermove', (ev) => { if (s.hasPointerCapture(ev.pointerId)) setFrom(ev); });
      s.addEventListener('pointerup', (ev) => { s.releasePointerCapture(ev.pointerId); s.classList.remove('drag'); });
      sync();
      row.append(s);
    } else if (c.kind === 'dots') {
      const dots = el('div', 'dots');
      for (const o of c.options) {
        const d = el('button', 'dot' + (o.value === c.value ? ' on' : ''));
        d.style.setProperty('--c', o.color);
        if (o.title) d.title = tr(o.title);
        d.addEventListener('click', () => {
          c.value = o.value;
          dots.querySelectorAll('.dot').forEach((x) => x.classList.remove('on'));
          d.classList.add('on');
          tool.changed?.(this.game, c.id);
          this.saveTool(tool);
        });
        dots.append(d);
      }
      row.append(dots);
    } else if (c.kind === 'dial') {
      row.append(this.makeDial(tool, c, true));
    } else if (c.kind === 'button') {
      const b = el('button', 'icon-btn', c.icon);
      b.title = tr(c.label);
      b.addEventListener('click', () => { c.action(tool, this.game); this.saveTool(tool); this.renderPanel(); });
      row.append(b);
    }
    return row;
  }

  private makeDial(tool: Tool, c: Extract<Control, { kind: 'dial' }>, small = false): HTMLElement {
    const d = el('div', 'dial' + (small ? ' small' : ''));
    const icon = tool.id === 'light' ? (this.game.sky.target > 0.5 ? ICONS.moon : ICONS.sun) : ICONS.wind;
    d.innerHTML = `<div class="dial-icon">${icon}</div><div class="knob"></div>`;
    const knob = d.querySelector('.knob') as HTMLElement;
    const sync = () => {
      // 拨盘上方 = 世界 -Z（远处）。角度与世界 xz 方位一致
      const a = c.value;
      knob.style.left = `${50 + Math.cos(a) * 40}%`;
      knob.style.top = `${50 + Math.sin(a) * 40}%`;
    };
    const setFrom = (ev: PointerEvent) => {
      const r = d.getBoundingClientRect();
      c.value = Math.atan2(ev.clientY - (r.top + r.height / 2), ev.clientX - (r.left + r.width / 2));
      sync();
      tool.changed?.(this.game, c.id);
      this.saveTool(tool);
    };
    d.addEventListener('pointerdown', (ev) => { d.setPointerCapture(ev.pointerId); setFrom(ev); });
    d.addEventListener('pointermove', (ev) => { if (d.hasPointerCapture(ev.pointerId)) setFrom(ev); });
    d.addEventListener('pointerup', (ev) => d.releasePointerCapture(ev.pointerId));
    sync();
    return d;
  }

  placePanel() {
    const b = this.buttons.get(this.active.id);
    if (!b || !this.panel.classList.contains('show')) return;
    const r = b.getBoundingClientRect();
    const pw = this.panel.offsetWidth;
    let x = r.left + r.width / 2 - pw / 2;
    x = Math.max(8, Math.min(window.innerWidth - pw - 8, x));
    this.panel.style.left = `${x}px`;
    this.panel.style.bottom = `${window.innerHeight - r.top + 14}px`;
  }

  saveTool(tool: Tool) {
    try {
      const v: Record<string, number> = {};
      for (const c of tool.controls) if (c.kind !== 'button') v[c.id] = c.value;
      localStorage.setItem('kg-tool-' + tool.id, JSON.stringify(v));
    } catch { /* 隐私模式下忽略 */ }
  }

  static loadTools() {
    for (const tool of TOOLS) {
      try {
        const raw = localStorage.getItem('kg-tool-' + tool.id);
        if (!raw) continue;
        const v = JSON.parse(raw) as Record<string, number>;
        for (const c of tool.controls) if (c.kind !== 'button' && typeof v[c.id] === 'number') c.value = v[c.id];
      } catch { /* ignore */ }
    }
  }

  toast(msg: string, ms = 2600) {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), ms);
  }

  private buildMenu(): HTMLElement {
    const wrap = el('div', 'menu');
    const btn = el('button', 'menu-btn', ICONS.menu);
    btn.setAttribute('aria-label', 'menu');
    const list = el('div', 'menu-list');
    const fileIn = el('input') as HTMLInputElement;
    fileIn.type = 'file';
    fileIn.accept = '.json,application/json';
    fileIn.style.display = 'none';
    fileIn.addEventListener('change', () => { if (fileIn.files?.[0]) this.hooks.importFile(fileIn.files[0]); fileIn.value = ''; });
    const item = (label: string, fn: () => void) => {
      const b = el('button', 'menu-item', label);
      b.addEventListener('click', () => { list.classList.remove('show'); fn(); });
      list.append(b);
    };
    item(t('save'), this.hooks.save);
    item(t('export'), this.hooks.exportFile);
    item(t('import'), () => fileIn.click());
    item(t('home'), this.hooks.home);
    item(t('newWorld'), this.hooks.newWorld);
    item(`${t('quality')}: ${t('high')} / ${t('low')}`, () => this.hooks.setQuality(this.game.quality === 'high' ? 'low' : 'high'));
    item(t('helpBtn'), () => this.toast(matchMedia('(pointer: coarse)').matches ? t('helpTouch') : t('help'), 6000));
    item(t('lang'), this.hooks.toggleLang);
    btn.addEventListener('click', () => list.classList.toggle('show'));
    wrap.append(btn, list, fileIn);
    return wrap;
  }

  /** 是否有元素在指针下（用于区分作画与点 UI）。 */
  isUI(target: EventTarget | null): boolean {
    return target instanceof Element && !!target.closest('.ui button, .panel, .menu, .toolbar');
  }

  destroy() { this.root.remove(); }
}
