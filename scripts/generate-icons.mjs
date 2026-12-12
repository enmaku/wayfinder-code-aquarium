// Renders icon-src/*.svg into the PNG icons under public/. Run: npm run icons
// favicon.svg is a simplified fish (fewer, larger nodes) that stays legible at 16-32px.
import sharp from 'sharp'
import { mkdirSync, copyFileSync } from 'node:fs'

mkdirSync('public/icons', { recursive: true })
const png = (src, size, out) => sharp(src, { density: 384 }).resize(size, size).png().toFile(out)

await Promise.all([
  png('icon-src/icon.svg', 192, 'public/icons/icon-192x192.png'),
  png('icon-src/icon.svg', 512, 'public/icons/icon-512x512.png'),
  png('icon-src/maskable.svg', 192, 'public/icons/maskable-192x192.png'),
  png('icon-src/maskable.svg', 512, 'public/icons/maskable-512x512.png'),
  png('icon-src/maskable.svg', 180, 'public/icons/apple-touch-icon.png'),
  png('icon-src/favicon.svg', 32, 'public/favicon-32x32.png'),
  png('icon-src/favicon.svg', 16, 'public/favicon-16x16.png'),
])
copyFileSync('icon-src/favicon.svg', 'public/favicon.svg')
