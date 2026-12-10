export async function phrase(aggregates: unknown) {
  return fetch('/api/insights', { method: 'POST', body: JSON.stringify(aggregates) });
}
