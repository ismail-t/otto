import { LinearClient, LinearError, LinearErrorType, parseLinearError } from '@linear/sdk';
import type { LinearStateType } from '@otto/types';

/*
 * The Linear calls Otto makes, as one small interface. The real version uses
 * @linear/sdk with our own GraphQL documents (only the fields we need, which
 * keeps query complexity, and so rate-limit cost, low). Tests use a fake.
 */

export interface LinearIssue {
  id: string;
  identifier: string;
  title: string;
  description: string | null;
  url: string;
  teamId: string;
  stateType: LinearStateType;
  updatedAt: string;
  customerCount: number;
  /** Set when someone marked this issue a duplicate of another (L-04). */
  duplicateOfId: string | null;
}

export interface CreatedIssue {
  id: string;
  identifier: string;
  url: string;
  stateType: LinearStateType;
}

export interface LinearApi {
  organization(): Promise<{ id: string; name: string; urlKey: string }>;
  teams(): Promise<{ id: string; key: string; name: string }[]>;
  /** The label's ID, creating a workspace label when there is none by that name. */
  ensureLabel(name: string, color: string): Promise<string>;
  /** Uploads a file to Linear's storage and returns its asset URL for markdown. */
  uploadFile(file: { bytes: Uint8Array; contentType: string; filename: string }): Promise<string>;
  createIssue(input: {
    id: string;
    teamId: string;
    title: string;
    description: string;
    priority: number;
    labelIds: string[];
    stateId?: string;
  }): Promise<CreatedIssue>;
  issue(id: string): Promise<LinearIssue | undefined>;
  /** A link card on the issue, back to the report in Otto. */
  createAttachment(input: {
    id: string;
    issueId: string;
    title: string;
    subtitle: string;
    url: string;
  }): Promise<void>;
  relate(input: { id: string; issueId: string; relatedIssueId: string }): Promise<void>;
  /** Throws `LinearUnavailableFeatureError` when the workspace's plan has no customer requests. */
  createCustomerRequest(input: {
    id: string;
    issueId: string;
    body: string;
    attachmentUrl: string;
  }): Promise<string>;
  createComment(input: { id: string; issueId: string; body: string }): Promise<string>;
  /** Issues changed since a time, oldest change first, one page at a time. */
  issuesUpdatedSince(
    since: Date,
    after?: string,
  ): Promise<{ issues: LinearIssue[]; next: string | undefined }>;
  issuesByIds(ids: string[]): Promise<LinearIssue[]>;
}

/** The plan or permissions don't allow this (for example customer requests). */
export class LinearUnavailableFeatureError extends Error {
  constructor(feature: string) {
    super(`Linear feature not available: ${feature}`);
    this.name = 'LinearUnavailableFeatureError';
  }
}

/** The token was revoked or expired beyond refresh: the connection must be redone. */
export class LinearAuthError extends Error {
  constructor() {
    super('Linear rejected the access token');
    this.name = 'LinearAuthError';
  }
}

/** Something with this ID already exists: a retried create that worked the first time. */
export function isAlreadyExists(err: unknown): boolean {
  const e = err instanceof LinearError ? err : undefined;
  const text = [e?.message, ...(e?.errors ?? []).map((x) => x.message)].join(' ').toLowerCase();
  return /already exists|duplicate key|unique constraint|conflict/.test(text);
}

const ISSUE_FIELDS = `
  id identifier title description url updatedAt customerTicketCount
  team { id }
  state { type }
  relations(first: 10) { nodes { type relatedIssue { id } } }
`;

interface RawIssue {
  id: string;
  identifier: string;
  title: string;
  description: string | null;
  url: string;
  updatedAt: string;
  customerTicketCount: number;
  team: { id: string };
  state: { type: string };
  relations: { nodes: { type: string; relatedIssue: { id: string } | null }[] };
}

const STATE_TYPES: LinearStateType[] = [
  'triage',
  'backlog',
  'unstarted',
  'started',
  'completed',
  'canceled',
];

function toIssue(raw: RawIssue): LinearIssue {
  const duplicate = raw.relations.nodes.find((r) => r.type === 'duplicate' && r.relatedIssue);
  return {
    id: raw.id,
    identifier: raw.identifier,
    title: raw.title,
    description: raw.description,
    url: raw.url,
    teamId: raw.team.id,
    // Linear can add state types; anything unknown counts as in progress.
    stateType: STATE_TYPES.includes(raw.state.type as LinearStateType)
      ? (raw.state.type as LinearStateType)
      : 'started',
    updatedAt: raw.updatedAt,
    customerCount: raw.customerTicketCount,
    duplicateOfId: duplicate?.relatedIssue?.id ?? null,
  };
}

export interface LinearApiOptions {
  accessToken: string;
  /** https://api.linear.app (tests point this at a fake). */
  apiUrl: string;
  fetch?: typeof fetch;
}

export function createLinearApi({
  accessToken,
  apiUrl,
  fetch: fetchFn = fetch,
}: LinearApiOptions): LinearApi {
  const client = new LinearClient({ accessToken, apiUrl: `${apiUrl}/graphql` });

  async function gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    try {
      return await client.client.request<T, Record<string, unknown>>(query, variables);
    } catch (err) {
      const e = parseLinearError(err as never);
      if (e.type === LinearErrorType.AuthenticationError) throw new LinearAuthError();
      throw e;
    }
  }

  return {
    async organization() {
      const r = await gql<{ organization: { id: string; name: string; urlKey: string } }>(
        'query OttoOrganization { organization { id name urlKey } }',
      );
      return r.organization;
    },

    async teams() {
      const r = await gql<{ teams: { nodes: { id: string; key: string; name: string }[] } }>(
        'query OttoTeams { teams(first: 100) { nodes { id key name } } }',
      );
      return r.teams.nodes;
    },

    async ensureLabel(name, color) {
      const found = await gql<{
        issueLabels: { nodes: { id: string; team: { id: string } | null }[] };
      }>(
        `query OttoLabels($name: String!) {
          issueLabels(first: 20, filter: { name: { eqIgnoreCase: $name } }) { nodes { id team { id } } }
        }`,
        { name },
      );
      // A workspace-wide label works on every team; prefer it.
      const existing = found.issueLabels.nodes.find((l) => !l.team) ?? found.issueLabels.nodes[0];
      if (existing) return existing.id;
      const created = await gql<{ issueLabelCreate: { issueLabel: { id: string } } }>(
        `mutation OttoLabelCreate($input: IssueLabelCreateInput!) {
          issueLabelCreate(input: $input) { success issueLabel { id } }
        }`,
        { input: { name, color } },
      );
      return created.issueLabelCreate.issueLabel.id;
    },

    async uploadFile({ bytes, contentType, filename }) {
      const r = await gql<{
        fileUpload: {
          uploadFile: {
            uploadUrl: string;
            assetUrl: string;
            headers: { key: string; value: string }[];
          } | null;
        };
      }>(
        `mutation OttoFileUpload($contentType: String!, $filename: String!, $size: Int!) {
          fileUpload(contentType: $contentType, filename: $filename, size: $size) {
            success uploadFile { uploadUrl assetUrl headers { key value } }
          }
        }`,
        { contentType, filename, size: bytes.byteLength },
      );
      const target = r.fileUpload.uploadFile;
      if (!target) throw new Error('Linear did not return an upload URL');
      const headers = new Headers({
        'content-type': contentType,
        'cache-control': 'public, max-age=31536000',
      });
      for (const h of target.headers) headers.set(h.key, h.value);
      const put = await fetchFn(target.uploadUrl, {
        method: 'PUT',
        headers,
        body: new Blob([new Uint8Array(bytes)], { type: contentType }),
      });
      if (!put.ok) throw new Error(`Linear file upload failed: ${put.status}`);
      return target.assetUrl;
    },

    async createIssue(input) {
      const r = await gql<{
        issueCreate: {
          issue: { id: string; identifier: string; url: string; state: { type: string } };
        };
      }>(
        `mutation OttoIssueCreate($input: IssueCreateInput!) {
          issueCreate(input: $input) { success issue { id identifier url state { type } } }
        }`,
        { input },
      );
      const issue = r.issueCreate.issue;
      return {
        id: issue.id,
        identifier: issue.identifier,
        url: issue.url,
        stateType: (STATE_TYPES.includes(issue.state.type as LinearStateType)
          ? issue.state.type
          : 'triage') as LinearStateType,
      };
    },

    async issue(id) {
      try {
        const r = await gql<{ issue: RawIssue | null }>(
          `query OttoIssue($id: String!) { issue(id: $id) { ${ISSUE_FIELDS} } }`,
          { id },
        );
        return r.issue ? toIssue(r.issue) : undefined;
      } catch (err) {
        if (err instanceof LinearError && /not found|entity not found/i.test(err.message)) {
          return undefined;
        }
        throw err;
      }
    },

    async createAttachment(input) {
      await gql(
        `mutation OttoAttachmentCreate($input: AttachmentCreateInput!) {
          attachmentCreate(input: $input) { success }
        }`,
        { input },
      );
    },

    async relate({ id, issueId, relatedIssueId }) {
      await gql(
        `mutation OttoRelate($input: IssueRelationCreateInput!) {
          issueRelationCreate(input: $input) { success }
        }`,
        { input: { id, issueId, relatedIssueId, type: 'related' } },
      );
    },

    async createCustomerRequest(input) {
      try {
        const r = await gql<{ customerNeedCreate: { need: { id: string } } }>(
          `mutation OttoCustomerNeed($input: CustomerNeedCreateInput!) {
            customerNeedCreate(input: $input) { success need { id } }
          }`,
          { input },
        );
        return r.customerNeedCreate.need.id;
      } catch (err) {
        if (
          err instanceof LinearError &&
          (err.type === LinearErrorType.FeatureNotAccessible ||
            err.type === LinearErrorType.Forbidden ||
            err.type === LinearErrorType.UsageLimitExceeded)
        ) {
          throw new LinearUnavailableFeatureError('customer_requests');
        }
        throw err;
      }
    },

    async createComment(input) {
      const r = await gql<{ commentCreate: { comment: { id: string } } }>(
        `mutation OttoComment($input: CommentCreateInput!) {
          commentCreate(input: $input) { success comment { id } }
        }`,
        { input },
      );
      return r.commentCreate.comment.id;
    },

    async issuesUpdatedSince(since, after) {
      const r = await gql<{
        issues: { nodes: RawIssue[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
      }>(
        `query OttoIssuesSince($since: DateTimeOrDuration!, $after: String) {
          issues(first: 50, after: $after, orderBy: updatedAt, filter: { updatedAt: { gt: $since } }) {
            nodes { ${ISSUE_FIELDS} }
            pageInfo { hasNextPage endCursor }
          }
        }`,
        { since: since.toISOString(), after: after ?? null },
      );
      return {
        issues: r.issues.nodes.map(toIssue),
        next: r.issues.pageInfo.hasNextPage
          ? (r.issues.pageInfo.endCursor ?? undefined)
          : undefined,
      };
    },

    async issuesByIds(ids) {
      if (ids.length === 0) return [];
      const r = await gql<{ issues: { nodes: RawIssue[] } }>(
        `query OttoIssuesByIds($ids: [ID!]!) {
          issues(first: 50, filter: { id: { in: $ids } }) { nodes { ${ISSUE_FIELDS} } }
        }`,
        { ids: ids.slice(0, 50) },
      );
      return r.issues.nodes.map(toIssue);
    },
  };
}
