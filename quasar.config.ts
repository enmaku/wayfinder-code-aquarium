// Configuration for your app
// https://v2.quasar.dev/quasar-cli-vite/quasar-config-file

import { defineConfig } from '#q-app/wrappers'

/** Public path for assets/router. CI sets `GH_PAGES_BASE` (e.g. `/wayfinder-code-aquarium/`). */
const pagesBase = process.env.GH_PAGES_BASE || '/'

export default defineConfig(() => {
  return {
    boot: ['pinia'],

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

      vueRouterMode: 'hash',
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
      // Only tags for icons that actually exist (the default set references a larger icon family).
      injectPwaMetaTags: ({ publicPath }) =>
        [
          '<meta name="theme-color" content="#1e1e1e">',
          '<meta name="mobile-web-app-capable" content="yes">',
          '<meta name="apple-mobile-web-app-title" content="Aquarium">',
          '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
          `<link rel="icon" type="image/svg+xml" href="${publicPath}favicon.svg">`,
          `<link rel="icon" type="image/png" sizes="32x32" href="${publicPath}favicon-32x32.png">`,
          `<link rel="icon" type="image/png" sizes="16x16" href="${publicPath}favicon-16x16.png">`,
          `<link rel="apple-touch-icon" href="${publicPath}icons/apple-touch-icon.png">`,
        ].join('\n'),
      swFilename: 'sw.js',
      manifestFilename: 'manifest.json',
      useCredentialsForManifestTag: false,
    },
  }
})
