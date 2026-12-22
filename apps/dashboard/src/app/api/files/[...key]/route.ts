import { getRuntime } from '@/server/runtime';

/**
 * Local file storage for development (no R2). Signed URLs only: the signature
 * is the permission, exactly like an R2 presigned URL. Absent when R2 is used.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function handle(request: Request): Promise<Response> | Response {
  const local = getRuntime().localStorage;
  if (!local) return Response.json({ error: { code: 'not_found' } }, { status: 404 });
  return local.handle(request);
}

export { handle as GET, handle as OPTIONS, handle as PUT };
