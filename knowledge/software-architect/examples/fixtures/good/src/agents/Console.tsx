import { Button } from '../ui/Button';
import { listAgents } from '../app/api/agents';
import { auth } from '../app/api/auth';
import type { Step } from '../contracts/recipe';
export const Console = () => [Button, listAgents, auth] as unknown as Step;
