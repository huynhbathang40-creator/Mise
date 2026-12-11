// Background runner for console jobs (15 min; docs/08 §3.1). Owner: agent-console-engineer. Logic: _lib/routes/jobs.ts.
// No `config.path`: it exists only at /.netlify/functions/job-background. Every call must carry the job's run token;
// agent, task and limits come only from the Blobs record. Netlify answers 202 whatever happens here.
import type { Context } from '@netlify/functions';
import { productionDeps } from './_lib/deps.ts';
import { runJob } from './_lib/routes/jobs.ts';

export default async (req: Request, context: Context): Promise<void> => {
  try {
    await runJob(req, productionDeps(context));
  } catch {
    console.log(JSON.stringify({ event: 'job_background_failed' }));
  }
};
