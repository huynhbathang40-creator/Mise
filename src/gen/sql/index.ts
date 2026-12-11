// src/gen/sql: pure SQL emitters (build contract §3). Owner: data-profiling-engineer.
export { q, lit, num, SqlEmitError } from './ident.ts';
export {
  MACRO_NAMES,
  NUMBER_GRAMMAR,
  NUMBER_LABELS,
  allMacrosSql,
  macroSql,
  macrosFor,
  numMacro,
  stripExpr,
  trimClassBody,
} from './macros.ts';
export type { MacroName, NumberLabel } from './macros.ts';
export { compileStepBody, stepOutputColumns, stepTable, ROW_ID } from './steps.ts';
export type { ColInfo } from './steps.ts';
export { compileLoadSql, compileRecipeSql, compileSteps } from './recipe.ts';
export type { CompiledStep, LoadSqlOptions } from './recipe.ts';
