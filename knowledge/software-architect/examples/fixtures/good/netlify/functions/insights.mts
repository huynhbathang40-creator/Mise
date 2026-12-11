import { z } from 'zod';
import { InsightPayload } from '../../src/contracts/insight';
export default async () => new Response(String(z) + String(InsightPayload));
