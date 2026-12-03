import type { Label } from '../tools/types';

export type Lang = 'zh' | 'en';

let lang: Lang = 'zh';

export function setLang(l: Lang) { lang = l; }
export function getLang(): Lang { return lang; }
export function tr(l: Label): string { return l[lang]; }

export const T = {
  help: {
    zh: '左键拖动作画 · 右键拖动平移 · 滚轮缩放 · Q/E 旋转 · 方向键移动 · Ctrl+Z 撤销',
    en: 'Drag to paint · Right-drag to pan · Wheel to zoom · Q/E rotate · Arrows move · Ctrl+Z undo',
  },
  helpTouch: {
    zh: '单指作画 · 双指平移 / 缩放 / 旋转',
    en: 'One finger paints · Two fingers pan / zoom / rotate',
  },
  save: { zh: '保存', en: 'Save' },
  saved: { zh: '花园已保存', en: 'Garden saved' },
  export: { zh: '导出存档', en: 'Export' },
  import: { zh: '导入存档', en: 'Import' },
  imported: { zh: '已读取存档', en: 'Save loaded' },
  copied: { zh: '存档已复制到剪贴板', en: 'Save copied to clipboard' },
  exportBlocked: { zh: '此页面不允许下载，请在本地版导出', en: 'Downloads are blocked here — export from the local build' },
  newWorld: { zh: '新的世界', en: 'New world' },
  confirmNew: { zh: '再点一次「新的世界」确认：当前花园会被替换（可先导出）', en: 'Tap “New world” again to confirm — the current garden will be replaced' },
  quality: { zh: '画质', en: 'Quality' },
  high: { zh: '高', en: 'High' },
  low: { zh: '流畅', en: 'Smooth' },
  helpBtn: { zh: '操作说明', en: 'Controls' },
  home: { zh: '回到起点', en: 'Back to start' },
  pondMade: { zh: '石圈合拢，池塘注满了水', en: 'The ring closed — a pond fills up' },
  loadFail: { zh: '存档无法读取', en: 'Could not read save' },
  lang: { zh: 'English', en: '中文' },
  loading: { zh: '正在铺开世界…', en: 'Unfolding the world…' },
  webgl: { zh: '此设备不支持 WebGL2，无法运行。', en: 'WebGL2 is not available on this device.' },
};

export function t(k: keyof typeof T): string { return T[k][lang]; }
