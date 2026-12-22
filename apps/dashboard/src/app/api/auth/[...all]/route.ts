import { toNextJsHandler } from 'better-auth/next-js';
import { getRuntime } from '@/server/runtime';

export const runtime = 'nodejs';

const handler = (request: Request) => toNextJsHandler(getRuntime().auth).GET(request);
const post = (request: Request) => toNextJsHandler(getRuntime().auth).POST(request);

export { handler as GET, post as POST };
