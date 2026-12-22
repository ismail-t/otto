'use server';

import { headers } from 'next/headers';
import { z } from 'zod';
import { isAllowedEmail } from '@/server/config';
import { getRuntime } from '@/server/runtime';

export interface SignInState {
  status: 'idle' | 'sent' | 'error';
  message?: string;
  email?: string;
}

const emailSchema = z.email().max(254);

export async function requestSignInLink(_prev: SignInState, form: FormData): Promise<SignInState> {
  const { auth, config } = getRuntime();
  const parsed = emailSchema.safeParse(
    String(form.get('email') ?? '')
      .trim()
      .toLowerCase(),
  );
  if (!parsed.success) {
    return { status: 'error', message: 'Enter your email address, like name@aux.co.za.' };
  }
  const email = parsed.data;
  if (!isAllowedEmail(email, config.allowedEmailDomains)) {
    const domains = config.allowedEmailDomains.map((d) => `@${d}`).join(' or ');
    return {
      status: 'error',
      email,
      message: domains
        ? `Otto is for the AUX team. Use your ${domains} address.`
        : 'Sign-in is switched off: no email domains are allowed yet.',
    };
  }
  try {
    await auth.api.signInMagicLink({
      body: { email, callbackURL: '/', errorCallbackURL: '/sign-in' },
      headers: await headers(),
    });
  } catch {
    return { status: 'error', email, message: "Couldn't send the link. Try again in a minute." };
  }
  return { status: 'sent', email };
}
