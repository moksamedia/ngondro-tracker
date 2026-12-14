import { defineConfig } from '#q-app/wrappers'

export default defineConfig((ctx) => {
  return {
    boot: [...(ctx.mode.capacitor ? ['capacitor'] : []), 'db'],

    css: ['app.scss'],

    extras: ['roboto-font', 'material-icons', 'material-symbols-outlined'],

    build: {
      target: {
        browser: ['es2022', 'firefox115', 'chrome115', 'safari14'],
        node: 'node22',
      },

      // History mode: this is a web-first application served from one origin,
      // and clean URLs are worth the SPA fallback the Worker has to serve.
      vueRouterMode: 'history',

      vitePlugins: [
        [
          'vite-plugin-checker',
          {
            eslint: {
              lintCommand: 'eslint -c ./eslint.config.js "./src*/**/*.{js,mjs,cjs,vue}"',
              useFlatConfig: true,
            },
          },
          { server: false },
        ],
      ],
    },

    devServer: {
      open: false,
      port: 9200,
      // The Worker serves the API in production from the same origin; in dev it
      // runs separately under wrangler, so proxy rather than enable CORS.
      proxy: {
        '/api': { target: 'http://127.0.0.1:8787', changeOrigin: true },
      },
    },

    framework: {
      config: {
        dark: 'auto',
      },
      plugins: ['Dialog', 'Notify', 'LocalStorage'],
    },

    animations: [],

    pwa: {
      workboxMode: 'GenerateSW',
      injectPwaMetaTags: true,
      swFilename: 'sw.js',
      manifestFilename: 'manifest.json',
      useCredentialsForManifestTag: false,
      extendGenerateSWOptions(cfg) {
        // The app must launch with the network off and the server unreachable,
        // so the shell is precached and navigation falls back to index.html.
        cfg.navigateFallback = 'index.html'
        cfg.navigateFallbackDenylist = [/^\/api\//]
        cfg.cleanupOutdatedCaches = true
        cfg.clientsClaim = true
        cfg.skipWaiting = false
      },
    },
  }
})
