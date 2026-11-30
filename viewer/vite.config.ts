import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The FastAPI server serves the built files at /task-viewer/ from task_viewer/static
// (README "Viewer development"). The dev server proxies the API to the running server.
export default defineConfig({
  base: '/task-viewer/',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: '../task_viewer/static',
    emptyOutDir: true,
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': process.env.TASK_API_URL || 'http://localhost:4173',
    },
  },
})
