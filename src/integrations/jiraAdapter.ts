import api, { route, type Route } from '@forge/api';
import { IntegrationError, mapHttpStatusToError } from './errors';

export interface JiraResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type RequestJiraFn = (url: Route) => Promise<JiraResponseLike>;

export interface JiraIssueSummary {
  key: string;
  summary: string;
  status: string;
  project: string;
  url: string;
}

interface JiraSearchPayload {
  issues?: Array<{
    key?: string;
    self?: string;
    fields?: {
      summary?: string;
      status?: { name?: string };
      project?: { key?: string; name?: string };
    };
  }>;
  errorMessages?: string[];
  nextPageToken?: string;
  isLast?: boolean;
}

function sanitizeJqlTerm(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"').trim();
}

export function buildSafeJiraJql(query: string): string {
  const trimmed = query.trim();
  if (!trimmed) {
    // Enhanced /rest/api/3/search/jql requires a bounded JQL filter.
    return 'updated >= -30d ORDER BY updated DESC';
  }
  if (/^[A-Za-z][A-Za-z0-9_]+-\d+$/.test(trimmed)) {
    return `key = "${trimmed.toUpperCase()}"`;
  }
  const safeTerm = sanitizeJqlTerm(trimmed);
  return `text ~ "${safeTerm}" ORDER BY updated DESC`;
}

function deriveBrowseUrl(selfUrl: string | undefined, key: string): string {
  if (selfUrl) {
    try {
      const origin = new URL(selfUrl).origin;
      return `${origin}/browse/${encodeURIComponent(key)}`;
    } catch {
      // fall through to error
    }
  }
  throw new IntegrationError(
    'UPSTREAM_ERROR',
    `Jira issue "${key}" response missing valid self URL`,
  );
}

/**
 * Searches Jira issues using Forge requestJira (/rest/api/3/search/jql).
 */
export async function searchJiraIssues(
  query: string,
  maxResults = 20,
  requestFn: RequestJiraFn = (url) => api.asUser().requestJira(url),
): Promise<JiraIssueSummary[]> {
  const boundedMax = Math.max(1, Math.min(50, Math.floor(maxResults)));
  const jql = buildSafeJiraJql(query);
  const params = new URLSearchParams({
    jql,
    maxResults: String(boundedMax),
    fields: 'key,summary,status,project',
  });

  const response = await requestFn(route`/rest/api/3/search/jql?${params}`);
  if (!response.ok) {
    let detail: string | undefined;
    try {
      const errBody = (await response.json()) as JiraSearchPayload;
      if (Array.isArray(errBody.errorMessages) && errBody.errorMessages.length > 0) {
        detail = errBody.errorMessages[0];
      }
    } catch {
      // ignore non-JSON error body
    }
    console.error(`Jira search failed (HTTP ${String(response.status)}): ${detail ?? 'no detail'}`);
    throw mapHttpStatusToError('Jira', response.status, detail);
  }

  const payload = (await response.json()) as JiraSearchPayload;
  const issues = payload.issues ?? [];

  return issues
    .filter((issue): issue is Required<Pick<typeof issue, 'key'>> & typeof issue =>
      Boolean(issue.key),
    )
    .map((issue) => ({
      key: issue.key,
      summary: issue.fields?.summary?.trim() || issue.key,
      status: issue.fields?.status?.name?.trim() || 'Unknown',
      project: issue.fields?.project?.key?.trim() || issue.fields?.project?.name?.trim() || 'Unknown',
      url: deriveBrowseUrl(issue.self, issue.key),
    }));
}
