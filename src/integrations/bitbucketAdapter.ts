import { fetch } from '@forge/api';
import { EvidenceReferenceSchema, type EvidenceReference } from '../domain';
import { IntegrationError } from './errors';

export interface BitbucketResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type FetchBitbucketFn = (
  url: string,
  init?: { headers?: Record<string, string> },
) => Promise<BitbucketResponseLike>;

export interface ParsedBitbucketPrUrl {
  workspaceSlug: string;
  repositorySlug: string;
  pullRequestId: string;
  normalizedUrl: string;
}

export interface BitbucketPrMetadata {
  id: string;
  title: string;
  state: string;
  url: string;
}

export interface BitbucketRetrievalResult {
  available: boolean;
  metadata?: BitbucketPrMetadata;
  evidence: EvidenceReference[];
  limitationReason?: string;
}

const BITBUCKET_API_BASE = 'https://api.bitbucket.org/2.0';
const MAX_DIFF_EXCERPT_CHARS = 2000;
const MAX_DIFFSTAT_PAGES = 5;

/**
 * Parses and validates a Bitbucket Cloud pull request URL.
 */
export function parseBitbucketPrUrl(prUrl: string): ParsedBitbucketPrUrl {
  let parsed: URL;
  try {
    parsed = new URL(prUrl.trim());
  } catch {
    throw new IntegrationError('BAD_INPUT', 'Invalid Bitbucket pull request URL');
  }

  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'bitbucket.org') {
    throw new IntegrationError(
      'BAD_INPUT',
      'Bitbucket PR URL must be an https://bitbucket.org/... pull request URL',
    );
  }

  const match = parsed.pathname.match(
    /^\/([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+)\/pull-requests\/(\d+)(?:\/.*)?$/,
  );
  if (!match?.[1] || !match[2] || !match[3]) {
    throw new IntegrationError(
      'BAD_INPUT',
      'Bitbucket PR URL must match /<workspace>/<repo>/pull-requests/<id>',
    );
  }

  const [, workspaceSlug, repositorySlug, pullRequestId] = match;
  return {
    workspaceSlug,
    repositorySlug,
    pullRequestId,
    normalizedUrl: `https://bitbucket.org/${workspaceSlug}/${repositorySlug}/pull-requests/${pullRequestId}`,
  };
}

interface BitbucketPrApiPayload {
  id?: number | string;
  title?: string;
  state?: string;
  links?: {
    html?: { href?: string };
  };
}

interface BitbucketDiffstatEntry {
  status?: string;
  new?: { path?: string };
  old?: { path?: string };
  lines_added?: number;
  lines_removed?: number;
}

interface BitbucketDiffstatPayload {
  values?: BitbucketDiffstatEntry[];
  next?: string;
}

/**
 * Splits a unified diff into per-file bounded EvidenceReference items.
 */
export function extractBoundedDiffEvidence(
  rawDiff: string,
  prId: string,
  prUrl: string,
  retrievedAt: string,
): EvidenceReference[] {
  const chunks = rawDiff.split(/^diff --git /m).filter((chunk) => chunk.trim().length > 0);
  const evidenceList: EvidenceReference[] = [];

  for (const [index, chunk] of chunks.entries()) {
    const fileMatch = chunk.match(/^a\/([^\s]+)\s+b\/([^\s]+)/);
    const filePath = fileMatch?.[2] ?? fileMatch?.[1];
    const boundedExcerpt = `diff --git ${chunk}`.trim().slice(0, MAX_DIFF_EXCERPT_CHARS);
    if (!boundedExcerpt) {
      continue;
    }

    evidenceList.push(
      EvidenceReferenceSchema.parse({
        id: `bb-diff-${prId}-${String(index + 1)}`,
        sourceType: 'bitbucket_pr_diff',
        sourceId: `pr-${prId}`,
        sourceUrl: prUrl,
        ...(filePath !== undefined ? { filePath } : {}),
        excerpt: boundedExcerpt,
        retrievedAt,
      }),
    );
  }

  return evidenceList;
}

function buildBitbucketHeaders(
  accept: string,
  bearerToken?: string,
): Record<string, string> {
  const headers: Record<string, string> = { Accept: accept };
  const trimmed = bearerToken?.trim();
  if (trimmed) {
    headers.Authorization = `Bearer ${trimmed}`;
  }
  return headers;
}

function formatLimitationForStatus(
  stage: string,
  status: number,
  hasToken: boolean,
): string {
  if (status === 401 || status === 403) {
    return hasToken
      ? `Bitbucket ${stage} authentication failed (HTTP ${String(status)}). Verify the Repository Access Token is active and has Repositories: Read and Pull requests: Read permissions.`
      : `Bitbucket ${stage} access denied (HTTP ${String(status)}). Configure a read-only Repository Access Token or supply manual PR evidence.`;
  }
  if (status === 404) {
    return hasToken
      ? `Bitbucket ${stage} returned HTTP 404. Verify the PR URL and that the Repository Access Token belongs to this repository.`
      : `Bitbucket ${stage} returned HTTP 404 (not found or private repository without credentials). Configure a read-only Repository Access Token or supply manual PR evidence.`;
  }
  return `Bitbucket ${stage} returned HTTP ${String(status)}. Supply manual PR evidence if needed.`;
}

async function fetchDiffstatEntries(
  initialUrl: string,
  fetchFn: FetchBitbucketFn,
  bearerToken?: string,
): Promise<BitbucketDiffstatEntry[]> {
  const entries: BitbucketDiffstatEntry[] = [];
  let nextUrl: string | undefined = initialUrl;
  let page = 0;

  while (nextUrl && page < MAX_DIFFSTAT_PAGES) {
    page += 1;
    const response = await fetchFn(nextUrl, {
      headers: buildBitbucketHeaders('application/json', bearerToken),
    });
    if (!response.ok) {
      break;
    }
    const payload = (await response.json()) as BitbucketDiffstatPayload;
    if (Array.isArray(payload.values)) {
      entries.push(...payload.values);
    }
    nextUrl =
      typeof payload.next === 'string' && payload.next.startsWith(`${BITBUCKET_API_BASE}/`)
        ? payload.next
        : undefined;
  }

  return entries;
}

/**
 * Retrieves Bitbucket Cloud PR metadata, diffstat (paginated), and diff via @forge/api fetch
 * against api.bitbucket.org (declared in permissions.external.fetch.backend).
 * If Bitbucket access/permissions are unavailable, returns available: false with an explicit
 * limitationReason so callers can fall back to manually supplied evidence without faking data.
 */
export async function fetchBitbucketPrEvidence(
  prUrl: string,
  retrievedAt: string,
  fetchFn: FetchBitbucketFn = (url, init) => fetch(url, init),
  bearerToken?: string,
): Promise<BitbucketRetrievalResult> {
  const parsed = parseBitbucketPrUrl(prUrl);
  const { workspaceSlug, repositorySlug, pullRequestId, normalizedUrl } = parsed;
  const prBaseUrl = `${BITBUCKET_API_BASE}/repositories/${encodeURIComponent(workspaceSlug)}/${encodeURIComponent(repositorySlug)}/pullrequests/${encodeURIComponent(pullRequestId)}`;
  const hasToken = Boolean(bearerToken?.trim());

  let metaResponse: BitbucketResponseLike;
  try {
    metaResponse = await fetchFn(prBaseUrl, {
      headers: buildBitbucketHeaders('application/json', bearerToken),
    });
  } catch (err) {
    return {
      available: false,
      evidence: [],
      limitationReason:
        err instanceof Error
          ? `Bitbucket API unavailable: ${err.message}. Supply manual PR evidence instead.`
          : 'Bitbucket API unavailable. Supply manual PR evidence instead.',
    };
  }

  if (!metaResponse.ok) {
    return {
      available: false,
      evidence: [],
      limitationReason: formatLimitationForStatus('PR metadata', metaResponse.status, hasToken),
    };
  }

  const metaJson = (await metaResponse.json()) as BitbucketPrApiPayload;
  const metadata: BitbucketPrMetadata = {
    id: String(metaJson.id ?? pullRequestId),
    title: metaJson.title?.trim() || `PR #${pullRequestId}`,
    state: metaJson.state?.trim() || 'UNKNOWN',
    url: metaJson.links?.html?.href || normalizedUrl,
  };

  const evidence: EvidenceReference[] = [
    EvidenceReferenceSchema.parse({
      id: `bb-meta-${pullRequestId}`,
      sourceType: 'bitbucket_pr_metadata',
      sourceId: `pr-${pullRequestId}`,
      sourceUrl: metadata.url,
      excerpt: `PR #${metadata.id} (${metadata.state}): ${metadata.title}`,
      retrievedAt,
    }),
  ];

  const diffstatEntries = await fetchDiffstatEntries(
    `${prBaseUrl}/diffstat`,
    fetchFn,
    bearerToken,
  );
  const filesSummary = diffstatEntries
    .map((entry) => {
      const path = entry.new?.path ?? entry.old?.path ?? 'unknown';
      return `${entry.status ?? 'modified'}: ${path} (+${String(entry.lines_added ?? 0)}/-${String(entry.lines_removed ?? 0)})`;
    })
    .join('\n')
    .slice(0, MAX_DIFF_EXCERPT_CHARS);

  if (filesSummary) {
    evidence.push(
      EvidenceReferenceSchema.parse({
        id: `bb-files-${pullRequestId}`,
        sourceType: 'bitbucket_pr_files',
        sourceId: `pr-${pullRequestId}`,
        sourceUrl: metadata.url,
        excerpt: filesSummary,
        retrievedAt,
      }),
    );
  }

  let diffResponse: BitbucketResponseLike;
  try {
    diffResponse = await fetchFn(`${prBaseUrl}/diff`, {
      headers: buildBitbucketHeaders('text/plain', bearerToken),
    });
  } catch (err) {
    return {
      available: false,
      metadata,
      evidence,
      limitationReason:
        err instanceof Error
          ? `Bitbucket PR diff unavailable: ${err.message}. Partial metadata retrieved; supply manual diff evidence if needed.`
          : 'Bitbucket PR diff unavailable. Partial metadata retrieved; supply manual diff evidence if needed.',
    };
  }

  if (!diffResponse.ok) {
    return {
      available: false,
      metadata,
      evidence,
      limitationReason: `${formatLimitationForStatus('PR diff', diffResponse.status, hasToken)} Partial metadata retrieved.`,
    };
  }

  const rawDiff = await diffResponse.text();
  const diffEvidence = extractBoundedDiffEvidence(rawDiff, pullRequestId, metadata.url, retrievedAt);
  evidence.push(...diffEvidence);

  return {
    available: true,
    metadata,
    evidence,
  };
}
