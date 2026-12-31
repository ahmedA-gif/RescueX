import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({ plugins: [react()], worker: { format: 'es' }, build: { target: 'es2022', chunkSizeWarningLimit: 1800, rollupOptions: { output: { manualChunks: { react: ['react', 'react-dom', 'react/jsx-runtime', 'zustand'], three: ['three'] } } } } });
