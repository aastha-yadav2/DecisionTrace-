import api, { route, type Route } from '@forge/api';
import { EvidenceReferenceSchema, type EvidenceReference } from '../domain';
import { IntegrationError } from './errors';

export interface BitbucketResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type RequestBitbucketFn = (
  url: Route,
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

const MAX_DIFF_EXCERPT_CHARS = 2000;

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

interface BitbucketDiffstatPayload {
  values?: Array<{
    status?: string;
    new?: { path?: string };
    old?: { path?: string };
    lines_added?: number;
    lines_removed?: number;
  }>;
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

/**
 * Retrieves Bitbucket Cloud PR metadata, diffstat, and diff via Forge requestBitbucket.
 * If Bitbucket access/permissions are unavailable, returns available: false with an explicit
 * limitationReason so callers can fall back to manually supplied evidence without faking data.
 */
export async function fetchBitbucketPrEvidence(
  prUrl: string,
  retrievedAt: string,
  requestFn: RequestBitbucketFn = (url, init) => api.asUser().requestBitbucket(url, init),
): Promise<BitbucketRetrievalResult> {
  const parsed = parseBitbucketPrUrl(prUrl);
  const { workspaceSlug, repositorySlug, pullRequestId, normalizedUrl } = parsed;

  let metaResponse: BitbucketResponseLike;
  try {
    metaResponse = await requestFn(
      route`/repositories/${workspaceSlug}/${repositorySlug}/pullrequests/${pullRequestId}`,
      { headers: { Accept: 'application/json' } },
    );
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
      limitationReason: `Bitbucket PR metadata request returned HTTP ${String(metaResponse.status)}. Verify Bitbucket scopes/authorization or supply manual PR evidence.`,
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

  const diffstatResponse = await requestFn(
    route`/repositories/${workspaceSlug}/${repositorySlug}/pullrequests/${pullRequestId}/diffstat`,
    { headers: { Accept: 'application/json' } },
  );

  if (diffstatResponse.ok) {
    const diffstatJson = (await diffstatResponse.json()) as BitbucketDiffstatPayload;
    const filesSummary = (diffstatJson.values ?? [])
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
  }

  const diffResponse = await requestFn(
    route`/repositories/${workspaceSlug}/${repositorySlug}/pullrequests/${pullRequestId}/diff`,
  );

  if (!diffResponse.ok) {
    return {
      available: false,
      metadata,
      evidence,
      limitationReason: `Bitbucket PR diff endpoint returned HTTP ${String(diffResponse.status)}. Partial metadata retrieved; supply manual diff evidence if needed.`,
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
