<template>
  <q-page class="flex flex-center">
    <div class="text-center">
      <div class="ng-figure ng-figure--xl ng-faint">404</div>
      <p class="ng-muted q-mt-sm">There is nothing at that address.</p>
      <q-btn flat no-caps color="primary" label="Back to overview" :to="{ name: 'overview' }" />
    </div>
  </q-page>
</template>

<script setup></script>
