import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'

// FastAPI origin for the dev proxy. The browser only ever talks to the page's
// own origin, so the SameSite=Lax session cookie is stored and sent no matter
// whether the UI is opened via `localhost` or `127.0.0.1`. Overriding this
// lets e2e point the same proxy at its own backend instance.
const apiTarget = process.env.VITE_PROXY_TARGET ?? 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    proxy: {
      '/api': { target: apiTarget, changeOrigin: false },
      // Proxied so a same-origin health check returns the backend's JSON
      // instead of the SPA fallback (index.html) with a misleading 200.
      '/health': { target: apiTarget, changeOrigin: false },
    },
  },
  build: {
    minify: 'esbuild',
    cssMinify: 'lightningcss',
  },
})
