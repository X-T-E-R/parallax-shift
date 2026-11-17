import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 4096,
    chunkSizeWarningLimit: 1200,
    target: 'es2022',
  },
  server: {
    port: 5186,
    strictPort: false,
  },
});
