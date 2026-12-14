/**
 * Icon generator.
 *
 * A mala rendered as plainly as it can be: one ring, one larger bead at the
 * top where the guru bead sits. It has to survive being 16 pixels wide in a
 * browser tab, so there is nothing else in it.
 *
 * Written by hand rather than pulled from a canvas library because the only
 * thing needed is a handful of flat PNGs, and a build dependency for that is
 * a poor trade. Run with: node scripts/generate-icons.mjs
 */
import { deflateSync } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'

const GROUND = [0x6e, 0x5b, 0x48]
const MARK = [0xfa, 0xf8, 0xf5]
const SUPERSAMPLE = 4

function crc32 (buffer) {
  let crc = ~0
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return ~crc >>> 0
}

function chunk (type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

function encodePng (width, height, rgba) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 6 // truecolour with alpha
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0 // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

/** Coverage of one supersampled pixel, 0..1, for the mark. */
function markCoverage (x, y, size, scale) {
  const centre = size / 2
  const radius = (size * scale) / 2
  const stroke = radius * 0.2

  const dx = x - centre
  const dy = y - centre
  const distance = Math.hypot(dx, dy)

  // The ring.
  if (Math.abs(distance - radius) <= stroke / 2) return 1

  // The guru bead, sitting on the ring at the top.
  const beadRadius = stroke * 1.25
  if (Math.hypot(dx, y - (centre - radius)) <= beadRadius) return 1

  return 0
}

function renderIcon (size, { maskable = false, transparent = false, round = false, scale } = {}) {
  const rgba = Buffer.alloc(size * size * 4)
  const corner = maskable ? 0 : size * (round ? 0.5 : 0.22)
  // A maskable icon is cropped to a circle by the platform, so the mark has to
  // sit well inside the safe zone.
  const markScale = scale ?? (maskable ? 0.58 : 0.74)

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let ground = 0
      let mark = 0

      for (let sy = 0; sy < SUPERSAMPLE; sy += 1) {
        for (let sx = 0; sx < SUPERSAMPLE; sx += 1) {
          const px = x + (sx + 0.5) / SUPERSAMPLE
          const py = y + (sy + 0.5) / SUPERSAMPLE
          if (insideRoundedSquare(px, py, size, corner)) ground += 1
          mark += markCoverage(px, py, size, markScale)
        }
      }

      const samples = SUPERSAMPLE * SUPERSAMPLE
      const groundAlpha = transparent ? 0 : ground / samples
      const markAlpha = (mark / samples) * (transparent ? 1 : ground / samples)

      const offset = (y * size + x) * 4
      const alpha = Math.max(groundAlpha, markAlpha)
      if (alpha === 0) continue

      // Composite the mark over the ground.
      for (let channel = 0; channel < 3; channel += 1) {
        const base = transparent ? MARK[channel] : GROUND[channel]
        rgba[offset + channel] = Math.round(base + (MARK[channel] - base) * (markAlpha / Math.max(alpha, 0.0001)))
      }
      rgba[offset + 3] = Math.round(alpha * 255)
    }
  }

  return encodePng(size, size, rgba)
}

function insideRoundedSquare (x, y, size, corner) {
  if (corner <= 0) return true
  const nx = Math.min(x, size - x)
  const ny = Math.min(y, size - y)
  if (nx >= corner || ny >= corner) return true
  return Math.hypot(corner - nx, corner - ny) <= corner
}

/** An .ico wrapping a single PNG, which every current browser accepts. */
function encodeIco (png, size) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(1, 4) // one image
  const entry = Buffer.alloc(16)
  entry[0] = size >= 256 ? 0 : size
  entry[1] = size >= 256 ? 0 : size
  entry.writeUInt16LE(1, 4) // colour planes
  entry.writeUInt16LE(32, 6) // bits per pixel
  entry.writeUInt32LE(png.length, 8)
  entry.writeUInt32LE(22, 12) // offset
  return Buffer.concat([header, entry, png])
}

mkdirSync('public/icons', { recursive: true })

for (const size of [16, 32, 96, 128]) {
  writeFileSync(`public/icons/favicon-${size}x${size}.png`, renderIcon(size))
}
for (const size of [128, 192, 256, 384, 512]) {
  writeFileSync(`public/icons/icon-${size}x${size}.png`, renderIcon(size))
}
writeFileSync('public/icons/maskable-512x512.png', renderIcon(512, { maskable: true }))
writeFileSync('public/icons/apple-icon-152x152.png', renderIcon(152))
writeFileSync('public/icons/apple-icon-180x180.png', renderIcon(180))
writeFileSync('public/favicon.ico', encodeIco(renderIcon(32), 32))

/**
 * Android draws an adaptive icon from a 108dp foreground over a flat colour and
 * crops it to whatever shape the launcher uses, never inside the central 66dp.
 * The same foreground is the launch screen. Below Android 8 the plain 48dp
 * icons are used instead.
 */
const ANDROID_RES = 'src-capacitor/android/app/src/main/res'
const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }

for (const [name, density] of Object.entries(DENSITIES)) {
  const folder = `${ANDROID_RES}/mipmap-${name}`
  mkdirSync(folder, { recursive: true })
  const foreground = renderIcon(108 * density, { maskable: true, transparent: true, scale: 0.42 })
  writeFileSync(`${folder}/ic_launcher_foreground.png`, foreground)
  writeFileSync(`${folder}/ic_launcher.png`, renderIcon(48 * density))
  writeFileSync(`${folder}/ic_launcher_round.png`, renderIcon(48 * density, { round: true, scale: 0.62 }))
}

console.log(`icons written to public/icons and ${ANDROID_RES}`)
