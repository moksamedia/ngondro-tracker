/**
 * Tints of a practice colour, for the heatmap.
 *
 * The scale is built by mixing the practice's own colour into the page ground
 * rather than by picking a stock palette, so every chart in the application
 * stays keyed to the same colour as the practice it describes.
 */

function hexToRgb(hex) {
  const clean = String(hex).replace('#', '')
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  }
}

function mix(from, to, amount) {
  return Math.round(from + (to - from) * amount)
}

/** `steps` tints from nearly-ground to the full colour. */
export function tintScale(color, groundHex, steps = 5) {
  const target = hexToRgb(color)
  const ground = hexToRgb(groundHex)
  return Array.from({ length: steps }, (_, index) => {
    const amount = 0.2 + (0.8 * index) / Math.max(1, steps - 1)
    const r = mix(ground.r, target.r, amount)
    const g = mix(ground.g, target.g, amount)
    const b = mix(ground.b, target.b, amount)
    return `rgb(${r}, ${g}, ${b})`
  })
}

/**
 * Bucket boundaries for the heatmap legend.
 *
 * Quantiles rather than fixed steps, because one practitioner's ordinary day
 * is 108 and another's is 3,000 — a fixed scale would render one of them as a
 * single flat colour.
 */
export function quantileBuckets(values, steps = 5) {
  const positive = values.filter((value) => value > 0).sort((a, b) => a - b)
  if (!positive.length) return []
  if (positive.length < steps) return [...new Set(positive)]

  const buckets = []
  for (let index = 1; index < steps; index += 1) {
    const at = positive[Math.floor((positive.length * index) / steps)]
    if (!buckets.includes(at)) buckets.push(at)
  }
  return buckets
}

/** Piecewise ranges for an ECharts visualMap, with readable labels. */
export function heatmapPieces(values, colors, format = (value) => value.toLocaleString()) {
  const buckets = quantileBuckets(values, colors.length)
  if (!buckets.length) return [{ min: 1, color: colors[colors.length - 1], label: 'practised' }]

  const pieces = []
  let lower = 1
  buckets.forEach((upper, index) => {
    pieces.push({
      gte: lower,
      lt: upper,
      color: colors[index],
      label: `${format(lower)}–${format(upper - 1)}`,
    })
    lower = upper
  })
  pieces.push({
    gte: lower,
    color: colors[colors.length - 1],
    label: `${format(lower)}+`,
  })
  return pieces
}
