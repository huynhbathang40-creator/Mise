import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
// PWA hook: src/sw/pwa-options.ts is owned by pwa-mobile-expert. `null` means "no PWA plugin yet".
import { pwaOptions } from './src/sw/pwa-options.ts';

// Dev and `vite preview`: /agents/* is served by agents.html and /account/* by account.html (ADR 0003 path B), like the
// Netlify redirects in netlify.toml.
function entryRoutes(): Plugin {
  const rewrite = (url: string | undefined): string | undefined => {
    const path = (url ?? '').split('?')[0] ?? '';
    const query = (url ?? '').includes('?') ? `?${(url ?? '').split('?').slice(1).join('?')}` : '';
    if (path === '/agents' || path.startsWith('/agents/')) return `/agents.html${query}`;
    if (path === '/account' || path.startsWith('/account/')) return `/account.html${query}`;
    return undefined;
  };
  const hook = (server: { middlewares: { use(fn: (req: { url?: string }, res: unknown, next: () => void) => void): unknown } }): void => {
    server.middlewares.use((req, _res, next) => {
      const to = rewrite(req.url);
      if (to) req.url = to;
      next();
    });
  };
  return { name: 'mise-entry-routes', configureServer: hook, configurePreviewServer: hook };
}

export default defineConfig({
  plugins: [react(), entryRoutes(), ...(pwaOptions ? [VitePWA(pwaOptions)] : [])],
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        agents: resolve(import.meta.dirname, 'agents.html'),
        account: resolve(import.meta.dirname, 'account.html'),
      },
    },
  },
  worker: { format: 'es' },
});
