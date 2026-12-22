import { appendFile } from 'node:fs/promises';
import {
  authAccounts,
  authSessions,
  authVerifications,
  type Database,
  newId,
  users,
} from '@otto/db';
import { APIError, betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { nextCookies } from 'better-auth/next-js';
import { magicLink } from 'better-auth/plugins/magic-link';
import { eq } from 'drizzle-orm';
import { type DashboardConfig, isAllowedEmail } from './config';

export interface SignInLink {
  email: string;
  url: string;
}

/** Delivers a sign-in link. Until Resend arrives (M8) this prints it in dev. */
export type SendSignInLink = (link: SignInLink) => Promise<void>;

/**
 * Dashboard sign-in (D-06): email links only, for AUX staff. Only addresses
 * on the allowed domains can get a link or an account. IP tracking is off,
 * so no raw IPs reach the database.
 */
export function createAuth(db: Database, config: DashboardConfig, send: SendSignInLink) {
  const allowed = (email: string) => isAllowedEmail(email, config.allowedEmailDomains);

  return betterAuth({
    appName: 'Otto',
    baseURL: config.appUrl,
    secret: config.authSecret,
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: users,
        session: authSessions,
        account: authAccounts,
        verification: authVerifications,
      },
    }),
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
    },
    advanced: {
      // Our tables use UUIDv7 keys, like the rest of the schema.
      database: { generateId: () => newId() },
      ipAddress: { disableIpTracking: true },
      cookiePrefix: 'otto',
    },
    databaseHooks: {
      user: {
        create: {
          // A second guard behind the sign-in form's own check.
          before: async (user) => {
            if (!allowed(user.email)) throw new APIError('FORBIDDEN', { message: 'not_allowed' });
          },
        },
      },
      session: {
        create: {
          // Removing a domain from the list locks its people out at next sign-in.
          before: async (session) => {
            const [row] = await db
              .select({ email: users.email })
              .from(users)
              .where(eq(users.id, session.userId));
            if (!row || !allowed(row.email)) {
              throw new APIError('FORBIDDEN', { message: 'not_allowed' });
            }
          },
        },
      },
    },
    plugins: [
      magicLink({
        expiresIn: 60 * 15,
        storeToken: 'hashed',
        sendMagicLink: async ({ email, url }) => {
          // Silently skip addresses we don't allow, so the form doesn't reveal
          // which addresses work.
          if (!allowed(email)) return;
          await send({ email, url });
        },
      }),
      // Lets server actions set the session cookie.
      nextCookies(),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

/**
 * Development delivery: prints the link in the dashboard's terminal. With
 * AUTH_DEV_MAILBOX set (end-to-end tests), also appends it to that file.
 * In production it refuses to send: a real email provider is needed there.
 */
export function devSignInLinks(config: DashboardConfig): SendSignInLink {
  return async ({ email, url }) => {
    if (config.production) {
      throw new Error('No email provider is configured for sign-in links.');
    }
    if (config.devMailbox) {
      await appendFile(config.devMailbox, `${JSON.stringify({ email, url })}\n`);
    }
    // Development only: there is no email service yet, so the link is shown here.
    console.info(`\n  Otto sign-in link for ${email}:\n  ${url}\n`);
  };
}
