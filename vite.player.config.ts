// Builds the web player (player/index.html) into dist-player/play, for static hosting.
// It is separate from the app build so the desktop app doesn't ship it.
import { writeFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  root: 'player',
  publicDir: '../public',
  base: './',
  plugins: [react(), {
    name: 'site-root',
    apply: 'build',
    // The top of the site sends visitors to the player.
    closeBundle() {
      writeFileSync('dist-player/index.html', '<!doctype html><html lang="en"><meta charset="utf-8"><title>Tactus</title><meta http-equiv="refresh" content="0; url=play/"><a href="play/">Tactus player</a></html>\n')
    },
  }],
  worker: { format: 'es' },
  build: { outDir: '../dist-player/play', emptyOutDir: true, target: 'es2022' },
  server: { fs: { allow: ['..'] } },
})
