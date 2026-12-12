/*
 * Service worker (workbox InjectManifest). Precaches the app shell only; GitHub API traffic is
 * deliberately network-only so issue data is never served stale from a cache (the last snapshot
 * lives in IndexedDB instead).
 */

declare const self: ServiceWorkerGlobalScope & typeof globalThis & { skipWaiting: () => void }

import { clientsClaim } from 'workbox-core'
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching'
import { registerRoute, NavigationRoute } from 'workbox-routing'
import { NetworkOnly } from 'workbox-strategies'

self.skipWaiting()
clientsClaim()

precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()

registerRoute(({ url }) => url.hostname === 'api.github.com', new NetworkOnly())

if (process.env.PROD) {
  registerRoute(
    new NavigationRoute(createHandlerBoundToURL(process.env.PWA_FALLBACK_HTML), {
      denylist: [new RegExp(process.env.PWA_SERVICE_WORKER_REGEX), /workbox-(.)*\.js$/],
    }),
  )
}
