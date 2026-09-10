const routes = [
  {
    path: '/',
    component: () => import('layouts/MainLayout.vue'),
    children: [
      { path: '', name: 'overview', component: () => import('pages/OverviewPage.vue') },
      { path: 'practices', name: 'practices', component: () => import('pages/PracticesPage.vue') },
      {
        path: 'practice/:id',
        name: 'practice-detail',
        component: () => import('pages/PracticeDetailPage.vue'),
        props: true,
      },
      { path: 'settings', name: 'settings', component: () => import('pages/SettingsPage.vue') },
    ],
  },
  {
    path: '/:catchAll(.*)*',
    component: () => import('pages/ErrorNotFound.vue'),
  },
]

export default routes
