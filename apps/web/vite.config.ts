import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({isPreview}) => ({
  plugins: [react()],
  appType: isPreview ? 'mpa' : 'spa',
  resolve: {dedupe: ['react', 'react-dom']},
  server: {
    port: 5173,
    strictPort: true,
    proxy: {'/api': 'http://127.0.0.1:8000', '/health': 'http://127.0.0.1:8000'},
  },
}));
