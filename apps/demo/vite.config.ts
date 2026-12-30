import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { globeAssetsAlias, stripRuntimeStyleInject } from '../../scripts/monitor-vite.mjs';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  plugins: [tailwindcss(), stripRuntimeStyleInject()],
  // This replacement is scoped to the demo build. Production uses its normal
  // client, Workers authentication, CSRF, and authorization without changes.
  // Nested admin pages import ../client; they must use the same isolated demo transport.
  resolve: {
    alias: [
      {
        find: /^(?:\.\/|\.\.\/)client$/,
        replacement: fileURLToPath(new URL('./src/client.ts', import.meta.url)),
      },
      globeAssetsAlias,
    ],
  },
  build: {
    outDir: '../../docs/demo',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    modulePreload: { polyfill: false },
  },
  esbuild: { jsx: 'transform', jsxFactory: 'React.createElement', jsxFragment: 'React.Fragment' },
});
