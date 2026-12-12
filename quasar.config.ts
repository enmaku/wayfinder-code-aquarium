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
  }
})
