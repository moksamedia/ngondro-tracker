import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['src/**/*.test.js', 'server/**/*.test.js'],
    // Every civil-date function in `domain/dateUtils` is timezone-independent
    // by construction, but the practice-day tests pass explicit zones and the
    // repositories stamp real timestamps. Pinning TZ keeps CI honest.
    env: { TZ: 'UTC' },
    coverage: {
      provider: 'v8',
      include: ['src/domain/**', 'src/infrastructure/**', 'src/stores/**', 'server/**'],
      exclude: ['**/*.test.js', '**/*.vue'],
      reporter: ['text', 'text-summary']
    }
  }
})
