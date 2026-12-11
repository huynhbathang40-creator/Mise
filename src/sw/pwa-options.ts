// vite-plugin-pwa options (strategy injectManifest). Owner: pwa-mobile-expert. Binding: D16, D17, docs/06.
// vite.config.ts spreads VitePWA(pwaOptions) when this is not null.
import type { VitePWAOptions } from 'vite-plugin-pwa';
import { isPrecacheable } from './routes.ts';

// Colours come from Sable's tokens (src/ui/tokens/tokens.css): --accent and --bg (light).
export const THEME_COLOR = '#1f6f5c';
export const BACKGROUND_COLOR = '#f3f6f5';

/** The DuckDB eh .wasm is ~34 MB; Workbox skips files above this limit with only a warning. */
export const MAX_PRECACHE_FILE_BYTES = 50 * 1024 * 1024;

export const pwaOptions: Partial<VitePWAOptions> | null = {
  strategies: 'injectManifest',
  srcDir: 'src/sw',
  filename: 'sw.ts',
  registerType: 'prompt',
  // Emits /registerSW.js (netlify.toml sets its headers); the update toast listens for a waiting worker.
  injectRegister: 'script-defer',
  manifestFilename: 'manifest.webmanifest',
  manifest: {
    name: 'Mise: data prep for Power BI & Tableau',
    short_name: 'Mise',
    description: 'Check, clean and chart messy CSV/Excel files privately on your phone.',
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: BACKGROUND_COLOR,
    theme_color: THEME_COLOR,
    categories: ['productivity', 'business', 'utilities'],
    icons: [
      { src: '/icons/192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
  injectManifest: {
    globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,wasm,csv}'],
    globIgnores: ['account.html', 'agents.html', '404.html'],
    maximumFileSizeToCacheInBytes: MAX_PRECACHE_FILE_BYTES,
    manifestTransforms: [
      (entries) => ({ manifest: entries.filter((e) => isPrecacheable(e.url)), warnings: [] }),
    ],
  },
  devOptions: { enabled: false },
};
