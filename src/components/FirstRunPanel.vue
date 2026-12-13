<template>
  <div class="ng-firstrun">
    <h1 class="ng-title ng-firstrun__title">Set up your practices</h1>
    <p class="ng-muted ng-firstrun__lede">
      Start from a preset or add practices yourself. Everything a preset creates is an ordinary
      practice afterwards — names, counts and units are all editable, and you can add or remove
      practices at any time.
    </p>
    <p class="ng-muted ng-firstrun__lede">
      Already keeping a record on another device?
      <router-link class="text-primary" :to="{ name: 'settings' }"
        >Pair this one in Settings</router-link
      >
      first and your practices will arrive. Starting from a preset on both gives you every practice
      twice.
    </p>

    <div class="row q-col-gutter-md q-mt-sm">
      <div v-for="preset in presets" :key="preset.id" class="col-12 col-sm-6 col-lg-3">
        <PresetCard
          :name="preset.name"
          :tradition="preset.tradition"
          :note="preset.note"
          :practices="preset.practices"
          :loading="seeding === preset.id"
          @use="seed(preset.id)"
        />
      </div>

      <div v-for="track in tracks" :key="track.id" class="col-12 col-sm-6">
        <PathTrackCard
          :track="track"
          :loading="track.levels.some((level) => level.id === seeding)"
          @use="seed"
        />
      </div>
    </div>

    <p class="ng-firstrun__disclaimer">{{ PRESET_DISCLAIMER }}</p>

    <q-btn
      flat
      no-caps
      color="primary"
      label="Start with an empty list instead"
      class="q-mt-sm"
      :to="{ name: 'practices' }"
    />
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import PathTrackCard from './PathTrackCard.vue'
import PresetCard from './PresetCard.vue'
import { PATH_TRACKS } from '../domain/pathOfLiberation.js'
import { PRESET_DISCLAIMER, PRESETS } from '../domain/presets.js'
import { usePracticeStore } from '../stores/practice-store.js'
import { useSyncStore } from '../stores/sync-store.js'

const router = useRouter()
const practiceStore = usePracticeStore()
const syncStore = useSyncStore()

const presets = PRESETS
const tracks = PATH_TRACKS
const seeding = ref(null)

async function seed(presetId) {
  seeding.value = presetId
  try {
    await practiceStore.seedPreset(presetId, { status: 'active' })
    syncStore.requestSync('write')
    router.push({ name: 'practices' })
  } finally {
    seeding.value = null
  }
}
</script>

<style lang="scss">
.ng-firstrun {
  max-width: 1080px;
  padding-top: 12px;
}

.ng-firstrun__title {
  font-size: 1.6rem;
  margin: 0 0 8px;
}

.ng-firstrun__lede {
  max-width: 62ch;
  line-height: 1.6;
  font-size: 0.92rem;
}

.ng-firstrun__disclaimer {
  margin: 20px 0 0;
  max-width: 66ch;
  font-size: 0.79rem;
  line-height: 1.6;
  color: var(--ng-ink-faint);
  padding-left: 12px;
  border-left: 2px solid var(--ng-rule);
}
</style>
