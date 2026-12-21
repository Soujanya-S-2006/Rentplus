import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The frontend calls /api/... and Vite forwards those requests to the backend,
// so there are no CORS problems during development.
export default defineConfig({
  plugins: [react()],
  envDir: '../..', // read VITE_* values from the repo-root .env
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:4000', changeOrigin: true },
    },
  },
  preview: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:4000', changeOrigin: true },
    },
  },
});
