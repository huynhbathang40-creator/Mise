import type { Step } from '../../contracts/recipe';
// Pure and deterministic: the timestamp is an argument, never Date.now().
export const emitTrim = (s: Step, generatedAt: string) => `-- ${generatedAt}\nSELECT mise_trim("${s.column}")`;
