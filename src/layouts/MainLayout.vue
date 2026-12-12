<template>
  <q-layout view="hHh LpR fFf">
    <q-header class="ng-header">
      <q-toolbar class="ng-toolbar">
        <q-btn
          v-if="$q.screen.lt.md"
          flat
          dense
          round
          icon="menu"
          aria-label="Navigation"
          @click="drawer = !drawer"
        />
        <q-toolbar-title class="ng-title text-body1">Ngöndro</q-toolbar-title>

        <div class="ng-today-stamp ng-faint">{{ formatLongDate(today) }}</div>

        <q-btn flat dense round :icon="darkIcon" :aria-label="darkLabel" @click="cycleTheme">
          <q-tooltip>{{ darkLabel }}</q-tooltip>
        </q-btn>
      </q-toolbar>
    </q-header>

    <!-- Persistent on a desktop viewport: this is a web-first application, so
         navigation is always visible rather than a tap away. -->
    <q-drawer
      v-model="drawer"
      :breakpoint="1023"
      show-if-above
      :width="248"
      class="ng-drawer"
      bordered
    >
      <q-scroll-area class="fit">
        <q-list padding class="q-pt-sm">
          <q-item
            v-for="link in links"
            :key="link.name"
            v-ripple
            clickable
            class="ng-drawer-link"
            :active="isActive(link)"
            active-class="ng-drawer-link--active"
            :to="{ name: link.name }"
          >
            <q-item-section avatar class="ng-drawer-icon">
              <q-icon :name="link.icon" size="20px" />
            </q-item-section>
            <q-item-section>{{ link.label }}</q-item-section>
          </q-item>

          <template v-if="practiceStore.visiblePractices.length">
            <q-item-label header class="ng-label q-mt-md">Practices</q-item-label>
            <q-item
              v-for="practice in practiceStore.visiblePractices"
              :key="practice.id"
              v-ripple
              clickable
              class="ng-drawer-link"
              :active="route.params.id === practice.id"
              active-class="ng-drawer-link--active"
              :to="{ name: 'practice-detail', params: { id: practice.id } }"
            >
              <q-item-section avatar class="ng-drawer-icon">
                <span class="ng-swatch" :style="{ background: practice.color }" />
              </q-item-section>
              <q-item-section>
                <q-item-label lines="1">{{ practice.name }}</q-item-label>
                <q-item-label caption class="ng-tnum">{{ percentFor(practice) }}</q-item-label>
              </q-item-section>
            </q-item>
          </template>
        </q-list>
      </q-scroll-area>

      <div class="ng-drawer-foot ng-faint">
        <BackupNudge />
      </div>
    </q-drawer>

    <q-page-container>
      <router-view />
    </q-page-container>
  </q-layout>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useQuasar } from 'quasar'
import { useRoute } from 'vue-router'
import { usePracticeStore } from '../stores/practice-store.js'
import { useSettingsStore } from '../stores/settings-store.js'
import { formatLongDate } from '../domain/formatting.js'
import BackupNudge from '../components/BackupNudge.vue'

const $q = useQuasar()
const route = useRoute()
const practiceStore = usePracticeStore()
const settingsStore = useSettingsStore()

const drawer = ref(false)

const today = computed(() => settingsStore.today)

const links = [
  { name: 'overview', label: 'Overview', icon: 'dashboard' },
  { name: 'practices', label: 'Practices', icon: 'format_list_bulleted' },
  { name: 'settings', label: 'Settings & data', icon: 'tune' },
]

function isActive(link) {
  return route.name === link.name
}

function percentFor(practice) {
  const projection = practiceStore.projectionFor(practice.id)
  if (!projection || projection.aggregates.target === null) return '—'
  return `${Math.floor(projection.aggregates.percent * 1000) / 10}%`
}

const themeOrder = ['auto', 'light', 'dark']
const darkIcon = computed(() => {
  const theme = settingsStore.values.theme
  if (theme === 'light') return 'light_mode'
  if (theme === 'dark') return 'dark_mode'
  return 'brightness_auto'
})
const darkLabel = computed(() => `Theme: ${settingsStore.values.theme || 'auto'}`)

function cycleTheme() {
  const current = settingsStore.values.theme || 'auto'
  const next = themeOrder[(themeOrder.indexOf(current) + 1) % themeOrder.length]
  settingsStore.set('theme', next)
  $q.dark.set(next === 'auto' ? 'auto' : next === 'dark')
}
</script>

<style lang="scss">
.ng-header {
  background: var(--ng-paper);
  color: var(--ng-ink);
  border-bottom: 1px solid var(--ng-rule);
  box-shadow: none;
}

.ng-toolbar {
  min-height: 52px;
  padding-left: 16px;
  padding-right: 8px;
}

.ng-today-stamp {
  font-family: var(--ng-serif);
  font-size: 0.9rem;
  margin-right: 8px;
}

.ng-drawer {
  background: var(--ng-paper);

  .q-drawer__content {
    display: flex;
    flex-direction: column;
  }
}

.ng-drawer-icon {
  min-width: 30px;
  padding-right: 8px;
}

.ng-drawer-link--active {
  background: rgba(110, 91, 72, 0.1);
  color: var(--ng-ink);
  font-weight: 500;
}

.ng-swatch {
  // A long name beside it would otherwise squeeze it to a sliver.
  flex-shrink: 0;
  width: 11px;
  height: 11px;
  border-radius: 2px;
  display: inline-block;
}

.ng-drawer-foot {
  border-top: 1px solid var(--ng-rule);
  padding: 10px 14px;
  font-size: 0.75rem;
}
</style>
