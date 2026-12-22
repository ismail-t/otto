/**
 * A fake Linear for tests: the OAuth endpoints and the GraphQL operations in
 * ./api.ts, with in-memory state. Import from `@otto/linear/testing` in tests
 * and in the dashboard's end-to-end setup only.
 */
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { LinearStateType } from '@otto/types';

export interface FakeIssue {
  id: string;
  identifier: string;
  title: string;
  description: string;
  teamId: string;
  stateType: LinearStateType;
  priority: number;
  labelIds: string[];
  stateId?: string;
  updatedAt: string;
  duplicateOfId: string | null;
}

export interface FakeLinearState {
  organization: { id: string; name: string; urlKey: string };
  teams: { id: string; key: string; name: string }[];
  labels: { id: string; name: string; color: string; teamId: string | null }[];
  issues: Map<string, FakeIssue>;
  attachments: { id: string; issueId: string; title: string; subtitle: string; url: string }[];
  relations: { id: string; issueId: string; relatedIssueId: string; type: string }[];
  customerRequests: { id: string; issueId: string; body: string; attachmentUrl?: string }[];
  comments: { id: string; issueId: string; body: string }[];
  uploads: Map<string, { contentType: string; bytes: number }>;
  /** Authorization codes handed out by the fake authorize page. */
  codes: Set<string>;
  accessTokens: Set<string>;
  refreshTokens: Set<string>;
  revoked: string[];
  /** Turn off to act like a Linear plan without customer requests. */
  customerRequestsEnabled: boolean;
  /** Fail the next N GraphQL calls with a rate limit. */
  rateLimitNext: number;
  /** Every GraphQL operation name, in order. */
  calls: string[];
}

export interface FakeLinear {
  state: FakeLinearState;
  /** The fake's base URL once listening, for LINEAR_API_URL and LINEAR_OAUTH_URL. */
  url: string;
  handle(request: Request): Promise<Response>;
  listen(port?: number): Promise<string>;
  close(): Promise<void>;
  /** Changes an issue as if someone did it in Linear. */
  update(
    id: string,
    changes: Partial<Pick<FakeIssue, 'stateType' | 'title' | 'duplicateOfId'>>,
  ): void;
}

type Vars = Record<string, unknown>;

const gqlError = (type: string, message: string, status = 200) =>
  Response.json(
    { errors: [{ message, extensions: { type, userPresentableMessage: message } }] },
    { status },
  );

export function createFakeLinear(options: { now?: () => Date } = {}): FakeLinear {
  const now = options.now ?? (() => new Date());
  const state: FakeLinearState = {
    organization: { id: 'org-test', name: 'Otto Test', urlKey: 'otto-test' },
    teams: [{ id: 'team-eng', key: 'ENG', name: 'Engineering' }],
    labels: [{ id: 'label-bug', name: 'Bug', color: '#EB5757', teamId: null }],
    issues: new Map(),
    attachments: [],
    relations: [],
    customerRequests: [],
    comments: [],
    uploads: new Map(),
    codes: new Set(),
    accessTokens: new Set(),
    refreshTokens: new Set(),
    revoked: [],
    customerRequestsEnabled: true,
    rateLimitNext: 0,
    calls: [],
  };
  let base = 'http://fake-linear.test';
  let server: Server | undefined;
  let counter = 0;

  const issueUrl = (i: FakeIssue) =>
    `https://linear.app/${state.organization.urlKey}/issue/${i.identifier}`;
  const toRaw = (i: FakeIssue) => ({
    id: i.id,
    identifier: i.identifier,
    title: i.title,
    description: i.description,
    url: issueUrl(i),
    updatedAt: i.updatedAt,
    customerTicketCount: state.customerRequests.filter((c) => c.issueId === i.id).length,
    team: { id: i.teamId },
    state: { type: i.stateType },
    relations: {
      nodes: i.duplicateOfId ? [{ type: 'duplicate', relatedIssue: { id: i.duplicateOfId } }] : [],
    },
  });
  const touch = (i: FakeIssue) => {
    i.updatedAt = new Date(Math.max(now().getTime(), Date.parse(i.updatedAt) + 1)).toISOString();
  };

  function graphql(op: string, v: Vars): Response {
    const input = (v.input ?? {}) as Vars;
    switch (op) {
      case 'OttoOrganization':
        return Response.json({ data: { organization: state.organization } });
      case 'OttoTeams':
        return Response.json({ data: { teams: { nodes: state.teams } } });
      case 'OttoLabels': {
        const name = String(v.name).toLowerCase();
        const nodes = state.labels
          .filter((l) => l.name.toLowerCase() === name)
          .map((l) => ({ id: l.id, team: l.teamId ? { id: l.teamId } : null }));
        return Response.json({ data: { issueLabels: { nodes } } });
      }
      case 'OttoLabelCreate': {
        const label = {
          id: `label-${++counter}`,
          name: String(input.name),
          color: String(input.color),
          teamId: null,
        };
        state.labels.push(label);
        return Response.json({
          data: { issueLabelCreate: { success: true, issueLabel: { id: label.id } } },
        });
      }
      case 'OttoFileUpload': {
        const id = randomUUID();
        state.uploads.set(id, { contentType: String(v.contentType), bytes: 0 });
        return Response.json({
          data: {
            fileUpload: {
              success: true,
              uploadFile: {
                uploadUrl: `${base}/upload/${id}`,
                assetUrl: `https://uploads.linear.app/fake/${id}`,
                headers: [{ key: 'x-fake-upload', value: id }],
              },
            },
          },
        });
      }
      case 'OttoIssueCreate': {
        const id = String(input.id ?? randomUUID());
        if (state.issues.has(id)) return gqlError('invalid input', 'Entity already exists');
        const team = state.teams.find((t) => t.id === input.teamId);
        if (!team) return gqlError('invalid input', 'Team not found');
        const number = [...state.issues.values()].filter((i) => i.teamId === team.id).length + 1;
        const issue: FakeIssue = {
          id,
          identifier: `${team.key}-${number}`,
          title: String(input.title),
          description: String(input.description ?? ''),
          teamId: team.id,
          stateType: 'triage',
          priority: Number(input.priority ?? 0),
          labelIds: (input.labelIds as string[]) ?? [],
          ...(input.stateId ? { stateId: String(input.stateId) } : {}),
          updatedAt: now().toISOString(),
          duplicateOfId: null,
        };
        state.issues.set(id, issue);
        return Response.json({
          data: {
            issueCreate: {
              success: true,
              issue: {
                id,
                identifier: issue.identifier,
                url: issueUrl(issue),
                state: { type: 'triage' },
              },
            },
          },
        });
      }
      case 'OttoIssue': {
        const issue = state.issues.get(String(v.id));
        if (!issue) return gqlError('invalid input', 'Entity not found');
        return Response.json({ data: { issue: toRaw(issue) } });
      }
      case 'OttoAttachmentCreate': {
        if (state.attachments.some((a) => a.id === input.id)) {
          return gqlError('invalid input', 'Entity already exists');
        }
        state.attachments.push(input as FakeLinearState['attachments'][number]);
        return Response.json({ data: { attachmentCreate: { success: true } } });
      }
      case 'OttoRelate': {
        if (state.relations.some((r) => r.id === input.id)) {
          return gqlError('invalid input', 'Entity already exists');
        }
        state.relations.push(input as FakeLinearState['relations'][number]);
        return Response.json({ data: { issueRelationCreate: { success: true } } });
      }
      case 'OttoCustomerNeed': {
        if (!state.customerRequestsEnabled) {
          return gqlError(
            'feature not accessible',
            'Customer requests are not available on this plan',
          );
        }
        if (state.customerRequests.some((c) => c.id === input.id)) {
          return gqlError('invalid input', 'Entity already exists');
        }
        state.customerRequests.push(input as FakeLinearState['customerRequests'][number]);
        const issue = state.issues.get(String(input.issueId));
        if (issue) touch(issue);
        return Response.json({
          data: { customerNeedCreate: { success: true, need: { id: input.id } } },
        });
      }
      case 'OttoComment': {
        if (state.comments.some((c) => c.id === input.id)) {
          return gqlError('invalid input', 'Entity already exists');
        }
        state.comments.push(input as FakeLinearState['comments'][number]);
        return Response.json({
          data: { commentCreate: { success: true, comment: { id: input.id } } },
        });
      }
      case 'OttoIssuesSince': {
        const since = Date.parse(String(v.since));
        const all = [...state.issues.values()]
          .filter((i) => Date.parse(i.updatedAt) > since)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        const start = v.after ? Number(v.after) : 0;
        const page = all.slice(start, start + 50);
        const more = start + 50 < all.length;
        return Response.json({
          data: {
            issues: {
              nodes: page.map(toRaw),
              pageInfo: { hasNextPage: more, endCursor: more ? String(start + 50) : null },
            },
          },
        });
      }
      case 'OttoIssuesByIds': {
        const ids = new Set(v.ids as string[]);
        const nodes = [...state.issues.values()].filter((i) => ids.has(i.id)).map(toRaw);
        return Response.json({ data: { issues: { nodes } } });
      }
      default:
        return gqlError('graphql error', `Fake Linear does not know ${op}`, 400);
    }
  }

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // OAuth: the authorize page approves at once and sends the browser back.
    if (url.pathname === '/oauth/authorize') {
      const code = `code-${++counter}`;
      state.codes.add(code);
      const back = new URL(url.searchParams.get('redirect_uri') ?? '');
      back.searchParams.set('code', code);
      back.searchParams.set('state', url.searchParams.get('state') ?? '');
      return Response.redirect(back.toString(), 302);
    }
    if (url.pathname === '/oauth/token' && request.method === 'POST') {
      const form = new URLSearchParams(await request.text());
      const grant = form.get('grant_type');
      const ok =
        (grant === 'authorization_code' && state.codes.delete(form.get('code') ?? '')) ||
        (grant === 'refresh_token' && state.refreshTokens.delete(form.get('refresh_token') ?? ''));
      if (!ok) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      const access = `access-${++counter}`;
      const refresh = `refresh-${counter}`;
      state.accessTokens.add(access);
      state.refreshTokens.add(refresh);
      return Response.json({
        access_token: access,
        refresh_token: refresh,
        token_type: 'Bearer',
        expires_in: 86_399,
        scope: 'read,write,issues:create,comments:create,customer:write',
      });
    }
    if (url.pathname === '/oauth/revoke' && request.method === 'POST') {
      const token = new URLSearchParams(await request.text()).get('token') ?? '';
      state.revoked.push(token);
      state.accessTokens.delete(token);
      return new Response(null, { status: 200 });
    }
    if (url.pathname.startsWith('/upload/') && request.method === 'PUT') {
      const id = url.pathname.slice('/upload/'.length);
      const upload = state.uploads.get(id);
      if (!upload || request.headers.get('x-fake-upload') !== id)
        return new Response(null, { status: 403 });
      upload.bytes = (await request.arrayBuffer()).byteLength;
      return new Response(null, { status: 200 });
    }
    if (url.pathname === '/graphql' && request.method === 'POST') {
      const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
      if (!state.accessTokens.has(token)) {
        return gqlError('authentication error', 'Authentication required', 401);
      }
      const body = (await request.json()) as { query: string; variables?: Vars };
      const op = /^\s*(?:query|mutation)\s+(\w+)/.exec(body.query)?.[1] ?? 'unknown';
      state.calls.push(op);
      if (state.rateLimitNext > 0) {
        state.rateLimitNext--;
        return new Response(
          JSON.stringify({
            errors: [
              { message: 'Rate limited', extensions: { type: 'ratelimited', code: 'RATELIMITED' } },
            ],
          }),
          { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '0' } },
        );
      }
      return graphql(op, body.variables ?? {});
    }
    return new Response('not found', { status: 404 });
  }

  return {
    state,
    get url() {
      return base;
    },
    handle,
    update(id, changes) {
      const issue = state.issues.get(id);
      if (!issue) throw new Error(`No fake issue ${id}`);
      Object.assign(issue, changes);
      touch(issue);
    },
    async listen(port = 0) {
      server = createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const body = chunks.length ? Buffer.concat(chunks) : undefined;
        const response = await handle(
          new Request(`http://${req.headers.host}${req.url}`, {
            method: req.method,
            headers: req.headers as Record<string, string>,
            ...(body && req.method !== 'GET' ? { body } : {}),
          }),
        );
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
      });
      await new Promise<void>((r) => server?.listen(port, '127.0.0.1', r));
      const address = server.address();
      base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : port}`;
      return base;
    },
    close: () =>
      new Promise<void>((r) => {
        if (!server) return r();
        server.close(() => r());
      }),
  };
}

/** Gives a fake Linear an access token, as if a workspace had connected. */
export function fakeAccessToken(fake: FakeLinear): string {
  const token = `access-test-${fake.state.accessTokens.size + 1}`;
  fake.state.accessTokens.add(token);
  return token;
}
