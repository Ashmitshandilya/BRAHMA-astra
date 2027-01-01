import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

const alias = { '@shared': resolve('src/shared') };

export default defineConfig({
  main: {
    resolve: { alias },
    build: {
      license: { fileName: 'licences.md' },
      rollupOptions: {
        input: { index: 'src/main/index.ts', 'voice-engine': 'src/main/voice/engine.ts' },
        output: { entryFileNames: '[name].js' },
      },
    },
  },
  preload: {
    resolve: { alias },
    build: {
      rollupOptions: {
        input: 'src/preload/index.ts',
        // A sandboxed preload script has to be CommonJS.
        output: { format: 'cjs', entryFileNames: 'index.cjs' },
      },
    },
  },
  renderer: {
    root: 'src/renderer',
    resolve: { alias },
    plugins: [react()],
    build: {
      license: { fileName: 'licences.md' },
      rollupOptions: { input: 'src/renderer/index.html' },
      assetsInlineLimit: 0,
    },
  },
});
