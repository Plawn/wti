import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import solid from '@solidjs/vite-plugin';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';

const pkg = JSON.parse(readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf-8'));

export default defineConfig({
  plugins: [
    solid(),
    dts({
      insertTypesEntry: true,
      include: ['src/**/*.ts', 'src/**/*.tsx'],
      exclude: ['**/*.test.ts', '**/*.test.tsx'],
    }),
  ],
  build: {
    lib: {
      entry: resolve(import.meta.dirname, 'src/index.tsx'),
      name: 'WTI',
      formats: ['es'],
      fileName: 'index',
    },
    cssCodeSplit: false,
    rolldownOptions: {
      external: ['solid-js', '@solidjs/web', '@wti/core'],
      output: {
        globals: {
          'solid-js': 'SolidJS',
          '@solidjs/web': 'SolidJSWeb',
        },
        assetFileNames: (assetInfo) => {
          if (assetInfo.name === 'style.css') {
            return 'index.css';
          }
          return assetInfo.name || 'asset';
        },
      },
    },
    sourcemap: true,
    minify: true,
  },
  define: {
    __WTI_VERSION__: JSON.stringify(pkg.version),
  },
});
