export const listAgents = (token: string) => fetch('/api/agents/list', { headers: { authorization: `Bearer ${token}` } });
