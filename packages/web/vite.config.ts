import { defineConfig } from 'vite';

// In development the UI runs on Vite's port and the API on the server's (8080).
export default defineConfig({
  server: {
    proxy: { '/api': 'http://localhost:8080' },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
