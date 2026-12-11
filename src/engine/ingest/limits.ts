// Soft size limits (D8). The app shows them before upload; the engine checks again in `loadFile` and `inspectFile`.
import { EngineError } from '../errors.ts';

export const MB = 1024 * 1024;
export type DeviceClass = 'mobile' | 'desktop';

export const SIZE_LIMITS: Record<DeviceClass, { csv: number; xlsx: number }> = {
  mobile: { csv: 50 * MB, xlsx: 10 * MB },
  desktop: { csv: 500 * MB, xlsx: 50 * MB },
};
/** With "sample the first N rows" a CSV may be this many times over the soft limit (the bytes are read, rows are kept). */
export const SAMPLE_CSV_FACTOR = 4;

export function detectDevice(userAgent: string): DeviceClass {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent) ? 'mobile' : 'desktop';
}

export function checkSize(
  kind: 'csv' | 'xlsx',
  size: number,
  device: DeviceClass,
  sampleRows: number | null,
): void {
  const soft = SIZE_LIMITS[device][kind];
  const limit = kind === 'csv' && sampleRows !== null ? soft * SAMPLE_CSV_FACTOR : soft;
  if (size > limit)
    throw new EngineError(
      'FILE_TOO_LARGE',
      `This file is ${(size / MB).toFixed(1)} MB; the limit on this device is ${(soft / MB).toFixed(0)} MB for ${kind.toUpperCase()} files.`,
      { size, limit: soft, kind, device, can_sample: kind === 'csv' },
    );
}
