export const ALLOWED: Set<string>;
export const SECRET_NAME: RegExp;
export function checkEnv(env: Record<string, string | undefined>, opts?: { requireSupabase?: boolean }): string[];
