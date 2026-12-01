import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';

// `npm run build` writes the UI into the Python package so `attrition serve` can ship it.
// `npm run build:pages` writes a static copy for GitHub Pages (synthetic data only).
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [preact()],
  build: {
    outDir: mode === 'pages' ? 'dist-pages' : '../attrition/web',
    emptyOutDir: true,
  },
  server: {
    proxy: { '/api': 'http://127.0.0.1:8765' },
  },
  test: { environment: 'node' },
}));
