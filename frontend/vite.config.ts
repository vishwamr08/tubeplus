import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          query: ['@tanstack/react-query'],
          hls: ['hls.js'],
          icons: ['lucide-react'],
        },
      },
    },
  },
  server: {
    host: process.env.VITE_HOST || '0.0.0.0',
    port: 5173,
    allowedHosts: ['.app.github.dev', '.githubpreview.dev', 'localhost', '127.0.0.1'],
    proxy: {
      '/api': {
        target: process.env.VITE_PROXY_TARGET || 'http://127.0.0.1:8080',
        changeOrigin: true,
        ws: true,
      },
    },
  },
});
