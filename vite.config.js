import { defineConfig } from 'vite';

// Relative base so the build works from any folder (Vercel serves it at the root; a GitHub Pages
// project site would serve it under /<repo>/)
export default defineConfig({
  base: './',
  server: { host: true, port: 5173 },
  build: { target: 'es2020', chunkSizeWarningLimit: 1200 },
});
