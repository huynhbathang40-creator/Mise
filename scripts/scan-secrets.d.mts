export interface Finding {
  file: string;
  rule: string;
}
export const DIST_PATTERNS: [RegExp, string][];
export const FUNCTION_SOURCE_WORDS: string[];
export function scanDist(distDir: string): Finding[];
export function scanSource(root: string): Finding[];
export function anthropicWithoutKey(text: string): number[];
export function findServiceRoleJwt(buf: Buffer): boolean;
