<template>
  <PresetCard
    :name="track.name"
    :tradition="track.tradition"
    :note="track.note"
    :practices="level.practices"
    :loading="loading"
    @use="$emit('use', level.id)"
  >
    <q-select
      v-model="level"
      :options="track.levels"
      option-value="id"
      option-label="label"
      outlined
      dense
      label="Level"
      class="q-mb-sm"
    />
  </PresetCard>
</template>

<script setup>
import { ref } from 'vue'
import PresetCard from './PresetCard.vue'

/** One track of the Path of Liberation, set up a level at a time. */
const props = defineProps({
  track: { type: Object, required: true },
  loading: { type: Boolean, default: false },
})

defineEmits(['use'])

const level = ref(props.track.levels[0])
</script>
