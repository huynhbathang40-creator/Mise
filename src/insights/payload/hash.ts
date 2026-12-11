// SHA-256 of the exact posted body, shown in the "What we send" panel (docs/ux copy sheet, canary test C3).
// Uses Web Crypto, which every supported browser and Node 22 have.
export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
