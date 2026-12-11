export interface HeaderRule {
  for: string;
  values: Record<string, string>;
}
export const ORIGIN_RE: RegExp;
export const AGENTS_EXTRA: Record<string, string>;
export function csp(connect?: string, extra?: Record<string, string>): string;
export function buildHeaderRules(origin: string | undefined): HeaderRule[];
export function renderHeaders(rules: HeaderRule[]): string;
export function parseHeaders(text: string): HeaderRule[];
export function verifyHeaders(text: string, origin: string | undefined): string[];
