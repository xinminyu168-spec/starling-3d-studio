import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: { alias: {
    '@app': fileURLToPath(new URL('./src/app', import.meta.url)),
    '@engine': fileURLToPath(new URL('./src/engine', import.meta.url)),
    '@scenes': fileURLToPath(new URL('./src/scenes', import.meta.url)),
    '@': fileURLToPath(new URL('./src', import.meta.url)),
  }},
});
