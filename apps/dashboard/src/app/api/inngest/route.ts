import { serve } from 'inngest/next';
import { getRuntime } from '../../../server/runtime';

// The worker's AI calls and Postgres need the Node runtime, and a step can
// take up to a minute (one model call with retries).
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const { inngest, functions } = getRuntime();

export const { GET, POST, PUT } = serve({ client: inngest, functions });
