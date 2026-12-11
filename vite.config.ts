import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
// PWA hook: src/sw/pwa-options.ts is owned by pwa-mobile-expert. `null` means "no PWA plugin yet".
import { pwaOptions } from './src/sw/pwa-options.ts';

// Dev only: /agents and /agents/* are served by agents.html (ADR 0003), like the Netlify redirect.
function agentsEntryDev(): Plugin {
  return {
    name: 'mise-agents-entry-dev',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const path = (req.url ?? '').split('?')[0] ?? '';
        if (path === '/agents' || path.startsWith('/agents/')) req.url = '/agents.html';
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), agentsEntryDev(), ...(pwaOptions ? [VitePWA(pwaOptions)] : [])],
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        agents: resolve(import.meta.dirname, 'agents.html'),
        // account.html is added only under path B (docs/11).
      },
    },
  },
  worker: { format: 'es' },
});
