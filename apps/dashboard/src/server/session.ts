import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { isAllowedEmail } from './config';
import { getRuntime } from './runtime';

export interface DashboardUser {
  id: string;
  email: string;
  name: string;
}

/** The signed-in AUX user, or undefined. Cached for one request. */
export const currentUser = cache(async (): Promise<DashboardUser | undefined> => {
  const { auth, config } = getRuntime();
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return undefined;
  const { id, email, name } = session.user;
  // A domain taken off the allowed list loses access straight away.
  if (!isAllowedEmail(email, config.allowedEmailDomains)) return undefined;
  return { id, email, name };
});

/**
 * Every dashboard page and server action starts here. Every signed-in AUX
 * user can see every workspace, so there is no per-workspace check yet.
 */
export async function requireUser(): Promise<DashboardUser> {
  const user = await currentUser();
  if (!user) redirect('/sign-in');
  return user;
}
