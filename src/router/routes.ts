import type { RouteRecordRaw } from 'vue-router'

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    component: () => import('layouts/MainLayout.vue'),
    children: [{ path: '', component: () => import('pages/AquariumPage.vue') }],
  },
  // One page only: any other path (or the old `/#/` hash URLs) lands on it.
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

export default routes
