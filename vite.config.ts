import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  base: './',
  define: {
    __BUILD_TARGET__: JSON.stringify(mode === 'standalone' ? 'standalone' : 'portal'),
    __APP_VERSION__: JSON.stringify('1.0.0'),
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    minify: 'esbuild',
    target: 'es2020',
    assetsInlineLimit: 4096,
  },
  server: {
    port: 5173,
    host: true,
  },
}));
