import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({ plugins: [react()], logLevel: 'warn', build: { outDir: process.env.OUT_DIR, emptyOutDir: true } });
