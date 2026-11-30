import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Vite serves the viewer at /task-viewer/ and forwards /api to the FastAPI server
// (compose.yaml: viewer -> api; README "Viewer").
export default defineConfig({
  base: '/task-viewer/',
  plugins: [react(), tailwindcss()],
  server: {
    host: '0.0.0.0',
    port: Number(process.env.VIEWER_PORT || 5173),
    strictPort: true,
    proxy: {
      '/api': process.env.TASK_API_URL || 'http://localhost:4173',
    },
    watch: process.env.VITE_USE_POLLING === 'true' ? { usePolling: true, interval: 300 } : undefined,
  },
})
