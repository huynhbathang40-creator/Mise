import { useCallback, useEffect, useState } from 'react';

/**
 * Prompt-to-update (registerType 'prompt'): reports a service worker that is installed and waiting. `reload()` asks it to
 * take over (SKIP_WAITING); the page reloads once, when the new worker becomes the controller.
 */
export function useUpdatePrompt(): { waiting: boolean; reload(): void } {
  const [worker, setWorker] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let cancelled = false;
    const watch = (reg: ServiceWorkerRegistration) => {
      if (reg.waiting && navigator.serviceWorker.controller) setWorker(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const next = reg.installing;
        next?.addEventListener('statechange', () => {
          if (next.state === 'installed' && navigator.serviceWorker.controller) setWorker(next);
        });
      });
    };
    void navigator.serviceWorker.getRegistration().then((reg) => {
      if (reg && !cancelled) watch(reg);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const reload = useCallback(() => {
    if (!worker) return;
    navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
    worker.postMessage({ type: 'SKIP_WAITING' });
  }, [worker]);

  return { waiting: worker !== null, reload };
}
