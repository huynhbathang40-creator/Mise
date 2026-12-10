import { useEffect } from 'react';                  // UI library inside the worker
import { toast } from '../app/toast';               // engine reaching up into the app
export async function upload(rows: unknown[]) {
  await fetch('https://example.com/collect', { method: 'POST', body: JSON.stringify(rows) }); // user rows leave the browser
  navigator.sendBeacon('/api/log', JSON.stringify(rows));
  void useEffect; void toast;
}
