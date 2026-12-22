import { redirect } from 'next/navigation';
import { listWorkspaces } from '@/server/inbox';
import { getRuntime } from '@/server/runtime';
import { requireUser } from '@/server/session';

export default async function Home() {
  await requireUser();
  const [first] = await listWorkspaces(getRuntime().db);
  if (first) redirect(`/workspaces/${first.slug}`);
  return (
    <main className="grid min-h-dvh place-items-center px-4 text-center">
      <div className="max-w-sm space-y-2">
        <h1 className="text-lg font-strong">No workspaces yet</h1>
        <p className="text-muted">
          Run <code className="font-mono">pnpm db:seed</code> for sample data, or create a workspace
          from the command line.
        </p>
      </div>
    </main>
  );
}
