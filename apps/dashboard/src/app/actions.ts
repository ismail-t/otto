'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getRuntime } from '@/server/runtime';

export async function signOut() {
  await getRuntime().auth.api.signOut({ headers: await headers() });
  redirect('/sign-in');
}
