import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  server: { port: 3000, strictPort: true },
  build: { outDir: 'dist/client', chunkSizeWarningLimit: 800 },
})
