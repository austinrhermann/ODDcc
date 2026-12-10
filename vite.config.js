import { defineConfig } from 'vite';

// Relative base so the build works on GitHub Pages under /<repo>/
export default defineConfig({
  base: './',
  server: { host: true, port: 5173 },
  build: { target: 'es2020', chunkSizeWarningLimit: 1200 },
});
