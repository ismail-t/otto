import { getIngestApp } from '../../../server/ingest';

// postgres.js needs a TCP connection, so this runs on the Node runtime.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handler = (request: Request) => getIngestApp().fetch(request);

export { handler as GET, handler as OPTIONS, handler as POST };
