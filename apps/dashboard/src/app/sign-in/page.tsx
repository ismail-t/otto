import { redirect } from 'next/navigation';
import { Mark } from '@/components/mark';
import { getRuntime } from '@/server/runtime';
import { currentUser } from '@/server/session';
import { SignInForm } from './form';

export const metadata = { title: 'Sign in · Otto' };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (await currentUser()) redirect('/');
  const { error } = await searchParams;
  const { config } = getRuntime();

  return (
    <main className="grid min-h-dvh place-items-center bg-canvas px-4">
      <div className="w-full max-w-[380px] overflow-hidden rounded-xl border border-line bg-panel shadow-sm">
        <div className="bg-ink px-6 py-5 text-on-ink">
          <Mark width={46} />
          <h1 className="mt-3 text-lg font-strong">Sign in to Otto</h1>
          <p className="text-sm text-on-ink-muted">Feedback inbox for the AUX team</p>
        </div>
        <div className="px-6 py-6">
          <SignInForm devHint={!config.production} linkError={Boolean(error)} />
        </div>
      </div>
    </main>
  );
}
