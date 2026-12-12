// Configuration for your app
// https://v2.quasar.dev/quasar-cli-vite/quasar-config-file

import { defineConfig } from '#q-app/wrappers'

/** Public path for assets/router. CI sets `GH_PAGES_BASE` (e.g. `/wayfinder-code-aquarium/`). */
const pagesBase = process.env.GH_PAGES_BASE || '/'

/** Cloudflare Web Analytics token. CI sets it from the repo variable CF_BEACON_TOKEN; unset = no beacon. */
const cfBeaconToken = process.env.CF_BEACON_TOKEN || ''

export default defineConfig(() => {
  return {
    boot: ['pinia'],

    htmlVariables: { cfBeaconToken },

    css: ['app.css'],

    extras: ['roboto-font', 'mdi-v7'],

    build: {
      target: {
        browser: 'baseline-widely-available',
        node: 'node22',
      },

      typescript: {
        strict: true,
        vueShim: true,
      },

      vueRouterMode: 'history',
      publicPath: pagesBase,
      vueRouterBase: pagesBase,
    },

    devServer: {
      open: false,
    },

    framework: {
      iconSet: 'mdi-v7',
      config: {
        dark: true,
      },
      plugins: ['Notify', 'Dialog', 'LocalStorage'],
    },

    animations: [],

    pwa: {
      workboxMode: 'InjectManifest',
      // Icon <link>s live in index.html so they also apply in `quasar dev` (SPA mode);
      // this hook only runs for PWA builds.
      injectPwaMetaTags: () =>
        [
          '<meta name="theme-color" content="#1e1e1e">',
          '<meta name="mobile-web-app-capable" content="yes">',
          '<meta name="apple-mobile-web-app-title" content="Aquarium">',
          '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
        ].join('\n'),
      swFilename: 'sw.js',
      manifestFilename: 'manifest.json',
      useCredentialsForManifestTag: false,
    },
  }
})
