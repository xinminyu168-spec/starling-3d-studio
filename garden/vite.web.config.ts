import { defineConfig, Plugin } from 'vite';

// 网页版（在线试玩）构建：three.js 从 CDN 按固定版本加载，字体用 Google Fonts，
// 自己的代码不压缩输出 —— 发布的文件全部是本项目自己的代码。
// 离线自包含版本（给 APP 嵌入）仍用 `npm run build`。
const THREE_VERSION = '0.187.0';
const CDN = `https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}`;

function webShell(): Plugin {
  const FONT_CSS = '@fontsource/patrick-hand/400.css';
  return {
    name: 'kongjing-web-shell',
    enforce: 'pre',
    resolveId(id) {
      if (id === FONT_CSS) return '\0empty-font.css';
      return null;
    },
    load(id) {
      if (id === '\0empty-font.css') return '';
      return null;
    },
    transformIndexHtml() {
      return [
        {
          tag: 'script',
          attrs: { type: 'importmap' },
          children: JSON.stringify({ imports: { three: `${CDN}/build/three.module.js`, 'three/addons/': `${CDN}/examples/jsm/` } }),
          injectTo: 'head-prepend',
        },
        { tag: 'link', attrs: { rel: 'preconnect', href: 'https://fonts.googleapis.com' }, injectTo: 'head' },
        { tag: 'link', attrs: { rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Patrick+Hand&display=swap' }, injectTo: 'head' },
      ];
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [webShell()],
  build: {
    outDir: 'dist-web',
    target: 'es2020',
    minify: false,
    assetsInlineLimit: 0,
    rollupOptions: {
      external: (id) => id === 'three' || id.startsWith('three/addons/'),
    },
  },
});
