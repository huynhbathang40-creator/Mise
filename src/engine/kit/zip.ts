// Zip the Starter Kit in the worker with fflate (docs/04 §4, build contract §2: fflate only here). Nothing is
// uploaded: the bytes are transferred to the main thread and saved by the user. Every entry gets the kit's
// `created` time, so the same kit gives the same bytes (in the same time zone: zip times are local DOS times).
import { zipSync } from 'fflate';

export interface ZipEntry {
  path: string;
  bytes: Uint8Array;
}

export function zipKit(entries: readonly ZipEntry[], created: string): Uint8Array<ArrayBuffer> {
  const mtime = new Date(created);
  if (Number.isNaN(mtime.getTime())) throw new Error('zipKit: created is not a valid date-time');
  const files: Record<string, [Uint8Array, { mtime: Date }]> = {};
  for (const e of entries) files[e.path] = [e.bytes, { mtime }];
  return zipSync(files, { level: 6, mtime });
}
