<template>
  <q-card flat class="ng-card ng-preset-card">
    <q-card-section>
      <div class="ng-title ng-preset-card__name">{{ name }}</div>
      <div class="ng-label q-mt-xs">{{ tradition }}</div>
      <p class="ng-muted ng-preset-card__note">{{ note }}</p>

      <!-- Anything to settle before the list below is the right one. -->
      <slot />

      <ul class="ng-preset-card__list">
        <li v-for="practice in practices" :key="practice.name">
          {{ practice.name }}
          <span class="ng-faint">{{ formatAmount(practice.targetCount, practice) }}</span>
        </li>
      </ul>
    </q-card-section>
    <q-card-actions class="q-px-md q-pb-md">
      <q-btn
        unelevated
        color="primary"
        no-caps
        label="Use this"
        :loading="loading"
        @click="$emit('use')"
      />
    </q-card-actions>
  </q-card>
</template>

<script setup>
import { formatAmount } from '../domain/amounts.js'

defineProps({
  name: { type: String, required: true },
  tradition: { type: String, default: '' },
  note: { type: String, default: '' },
  practices: { type: Array, required: true },
  loading: { type: Boolean, default: false },
})

defineEmits(['use'])
</script>

<style lang="scss">
.ng-preset-card {
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}

.ng-preset-card__name {
  font-size: 1.02rem;
}

.ng-preset-card__note {
  font-size: 0.8rem;
  line-height: 1.5;
  margin: 8px 0 10px;
}

.ng-preset-card__list {
  list-style: none;
  margin: 0;
  padding: 0;
  font-size: 0.82rem;

  li {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 3px 0;
    border-top: 1px solid var(--ng-grid);
    font-variant-numeric: tabular-nums;
  }
}
</style>
