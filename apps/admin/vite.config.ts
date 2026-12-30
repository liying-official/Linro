import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { globeAssetsAlias, stripRuntimeStyleInject } from '../../scripts/monitor-vite.mjs';

export default defineConfig({
  plugins: [tailwindcss(), stripRuntimeStyleInject()],
  root: fileURLToPath(new URL('.', import.meta.url)),
  resolve: {
    alias: [globeAssetsAlias],
  },
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false, target: 'es2022' },
  esbuild: { jsx: 'transform', jsxFactory: 'React.createElement', jsxFragment: 'React.Fragment' },
  server: { host: '127.0.0.1', proxy: { '/Linro': 'http://127.0.0.1:8787' } },
});
