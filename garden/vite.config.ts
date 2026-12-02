import { defineConfig } from 'vitest/config';

// base './' 让构建产物可以被任意 WebView / 静态目录 / appassets 以相对路径加载。
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1200,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
