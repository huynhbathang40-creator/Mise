// The offline demo file: a static, same-origin asset that the service worker precaches (public/samples/). Not user data,
// not a Function: it is the one non-/api fetch the app makes, kept here with the other network code (ADR 0001).
import { DEMO_FILE } from './worldbank.ts';

export type DemoResult = { ok: true; name: string; text: string } | { ok: false };

export async function fetchDemoFile(url: string = DEMO_FILE.url): Promise<DemoResult> {
  try {
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok) return { ok: false };
    return { ok: true, name: DEMO_FILE.name, text: await res.text() };
  } catch {
    return { ok: false };
  }
}
