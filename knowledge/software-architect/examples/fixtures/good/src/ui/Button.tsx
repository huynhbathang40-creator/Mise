import { useId } from 'react';
export function Button(p: { label: string }) { const id = useId(); return `${id}:${p.label}`; }
