// Every external link the project relies on, in one list (docs/ux/03 section 8). Links open in a new tab; nothing here is
// fetched by the app, so the page works offline. Labels are locale keys (resources.*).
import type { MessageKey } from '../locales/index.ts';

export const REPO_URL = 'https://github.com/huynhbathang40-creator/Mise';

export interface ResourceLink {
  key: MessageKey;
  href: string;
}
export interface ResourceGroup {
  title: MessageKey;
  links: readonly ResourceLink[];
}

export const RESOURCE_GROUPS: readonly ResourceGroup[] = [
  {
    title: 'resources.group.hosting',
    links: [
      { key: 'resources.netlify', href: 'https://docs.netlify.com/' },
      {
        key: 'resources.netlifyFunctions',
        href: 'https://docs.netlify.com/build/functions/overview/',
      },
      {
        key: 'resources.netlifyBlobs',
        href: 'https://docs.netlify.com/build/data-and-storage/netlify-blobs/',
      },
      { key: 'resources.supabase', href: 'https://supabase.com/docs/guides/auth' },
    ],
  },
  {
    title: 'resources.group.engine',
    links: [
      { key: 'resources.duckdb', href: 'https://duckdb.org/docs/stable/clients/wasm/overview' },
      { key: 'resources.sheetjs', href: 'https://docs.sheetjs.com/' },
      { key: 'resources.echarts', href: 'https://echarts.apache.org/handbook/en/get-started/' },
    ],
  },
  {
    title: 'resources.group.app',
    links: [
      { key: 'resources.vite', href: 'https://vite.dev/guide/' },
      { key: 'resources.react', href: 'https://react.dev/' },
      { key: 'resources.pwa', href: 'https://vite-pwa-org.netlify.app/' },
    ],
  },
  {
    title: 'resources.group.ai',
    links: [
      { key: 'resources.claude', href: 'https://docs.claude.com/en/api/overview' },
      { key: 'resources.github', href: 'https://docs.github.com/en/rest/git' },
    ],
  },
  {
    title: 'resources.group.bi',
    links: [
      { key: 'resources.m', href: 'https://learn.microsoft.com/en-us/powerquery-m/' },
      { key: 'resources.dax', href: 'https://learn.microsoft.com/en-us/dax/' },
      {
        key: 'resources.tableau',
        href: 'https://help.tableau.com/current/pro/desktop/en-us/calculations_calculatedfields_create.htm',
      },
    ],
  },
  {
    title: 'resources.group.data',
    links: [
      {
        key: 'resources.worldbank',
        href: 'https://datahelpdesk.worldbank.org/knowledgebase/articles/889392-about-the-indicators-api-documentation',
      },
    ],
  },
  {
    title: 'resources.group.design',
    links: [
      { key: 'resources.wcag', href: 'https://www.w3.org/TR/WCAG22/' },
      {
        key: 'resources.hig',
        href: 'https://developer.apple.com/design/human-interface-guidelines/',
      },
    ],
  },
  {
    title: 'resources.group.project',
    links: [
      { key: 'resources.repo', href: REPO_URL },
      { key: 'resources.mcp', href: 'https://mcp-api.netlify.app/' },
      { key: 'resources.guide', href: 'https://claude.ai/artifact/LfL5jrYCVci8WDbLwCWhWX' },
      { key: 'resources.report', href: `${REPO_URL}/issues` },
    ],
  },
];
