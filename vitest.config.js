import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { quasar } from '@quasar/vite-plugin'

const src = fileURLToPath(new URL('./src', import.meta.url))

export default defineConfig({
  plugins: [
    vue({ template: { transformAssetUrls: {} } }),
    quasar({
      sassVariables: fileURLToPath(new URL('./src/css/quasar.variables.scss', import.meta.url)),
    }),
  ],

  // Quasar provides these to the application build; the test runner needs them
  // spelled out or `src/router/routes.js` cannot resolve its lazy imports.
  resolve: {
    alias: {
      src,
      pages: `${src}/pages`,
      layouts: `${src}/layouts`,
      components: `${src}/components`,
      stores: `${src}/stores`,
      boot: `${src}/boot`,
      assets: `${src}/assets`,
    },
  },

  test: {
    // Domain, repository and sync tests run in node; the page smoke tests opt
    // into happy-dom with a docblock, so the fast majority stay fast.
    environment: 'node',
    globals: true,
    include: ['src/**/*.test.js', 'server/**/*.test.js'],
    // Every civil-date function in `domain/dateUtils` is timezone-independent
    // by construction, but the practice-day tests pass explicit zones and the
    // repositories stamp real timestamps. Pinning TZ keeps CI honest.
    env: { TZ: 'UTC' },
    server: { deps: { inline: ['quasar'] } },
    coverage: {
      provider: 'v8',
      include: ['src/domain/**', 'src/infrastructure/**', 'src/stores/**', 'server/**'],
      exclude: ['**/*.test.js', '**/*.vue', 'src/test/**'],
      reporter: ['text', 'text-summary'],
    },
  },
})
