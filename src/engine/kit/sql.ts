// SQL text helpers for the kit build (docs/02 "SQL conventions"): identifiers in double quotes with `"` doubled,
// literals in single quotes with `'` doubled. Values the user typed never reach SQL except as escaped literals.

export function sqlId(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

export function sqlStr(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}
