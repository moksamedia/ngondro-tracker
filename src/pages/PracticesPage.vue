<template>
  <q-page>
    <div class="ng-page-wrap">
      <div class="row items-center justify-between q-mb-md">
        <h1 class="ng-title ng-page-title">Practices</h1>
        <div class="row q-gutter-sm">
          <q-btn
            v-if="!practiceStore.practices.length"
            flat
            no-caps
            color="primary"
            label="Seed from a preset"
            :to="{ name: 'overview' }"
          />
          <q-btn flat no-caps color="primary" label="Add a level" @click="levelOpen = true" />
          <q-btn unelevated color="primary" no-caps icon="add" label="Add practice" @click="add" />
        </div>
      </div>

      <div v-if="!practiceStore.practices.length" class="ng-card q-pa-lg ng-muted">
        No practices yet.
      </div>

      <PracticeList v-else :practices="practiceStore.practices" @edit="edit" />

      <p class="ng-practices__note ng-faint">
        Order here is the order practices appear everywhere else. Archived practices keep their
        history and stay out of the overview.
      </p>

      <PracticeForm v-model="formOpen" :practice="selected" />
      <LevelDialog v-model="levelOpen" />
    </div>
  </q-page>
</template>

<script setup>
import { ref } from 'vue'
import { usePracticeStore } from '../stores/practice-store.js'
import LevelDialog from '../components/LevelDialog.vue'
import PracticeForm from '../components/PracticeForm.vue'
import PracticeList from '../components/PracticeList.vue'

const practiceStore = usePracticeStore()

const formOpen = ref(false)
const levelOpen = ref(false)
const selected = ref(null)

function add() {
  selected.value = null
  formOpen.value = true
}

function edit(practice) {
  selected.value = practice
  formOpen.value = true
}
</script>

<style lang="scss">
.ng-practices__note {
  font-size: 0.78rem;
  margin-top: 14px;
  max-width: 60ch;
  line-height: 1.55;
}
</style>
