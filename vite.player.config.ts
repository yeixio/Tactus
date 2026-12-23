// Builds the web player (player/index.html) into dist-player/play, for static hosting.
// It is separate from the app build so the desktop app doesn't ship it.
// scripts/build-site.mjs then puts the rest of the website around it.
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  root: 'player',
  publicDir: '../public',
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  build: { outDir: '../dist-player/play', emptyOutDir: true, target: 'es2022' },
  server: { fs: { allow: ['..'] } },
})
