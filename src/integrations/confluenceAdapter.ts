import api, { route, type Route } from '@forge/api';
import { IntegrationError, mapHttpStatusToError } from './errors';

export interface ConfluenceResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type RequestConfluenceFn = (url: Route) => Promise<ConfluenceResponseLike>;

export interface ImportedConfluencePage {
  pageId: string;
  title: string;
  url: string;
  markdown: string;
  excerpt: string;
}

const MAX_EXCERPT_LENGTH = 1500;

/**
 * Extracts a numeric Confluence page ID from either a raw ID or a Confluence Cloud URL.
 */
export function extractConfluencePageId(pageIdOrUrl: string): string {
  const trimmed = pageIdOrUrl.trim();
  if (/^\d+$/.test(trimmed)) {
    return trimmed;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    throw new IntegrationError('BAD_INPUT', 'Invalid Confluence page ID or URL');
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new IntegrationError('BAD_INPUT', 'Confluence URL must use HTTP or HTTPS');
  }

  const queryPageId = parsedUrl.searchParams.get('pageId');
  if (queryPageId && /^\d+$/.test(queryPageId)) {
    return queryPageId;
  }

  const pathMatch = parsedUrl.pathname.match(/\/pages\/(\d+)(?:\/|$)/);
  if (pathMatch?.[1]) {
    return pathMatch[1];
  }

  throw new IntegrationError(
    'BAD_INPUT',
    'Could not extract Confluence page ID from the provided URL',
  );
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

/**
 * Converts Confluence storage XHTML into clean Markdown-like text for ADR parsing.
 */
export function confluenceStorageToMarkdown(title: string, storageHtml: string): string {
  const withStructure = storageHtml
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
    .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, '\n$1\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  const decoded = decodeHtmlEntities(withStructure)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');

  if (decoded.startsWith('# ')) {
    return decoded;
  }
  return `# ${title}\n\n${decoded}`;
}

interface ConfluencePageApiPayload {
  id?: string;
  title?: string;
  body?: {
    storage?: {
      value?: string;
    };
  };
  _links?: {
    base?: string;
    webui?: string;
  };
}

/**
 * Fetches a Confluence page via Forge requestConfluence (/wiki/api/v2/pages/{id}?body-format=storage).
 */
export async function fetchConfluencePage(
  pageIdOrUrl: string,
  requestFn: RequestConfluenceFn = (url) => api.asUser().requestConfluence(url),
): Promise<ImportedConfluencePage> {
  const pageId = extractConfluencePageId(pageIdOrUrl);
  const response = await requestFn(
    route`/wiki/api/v2/pages/${pageId}?body-format=storage`,
  );

  if (!response.ok) {
    throw mapHttpStatusToError('Confluence', response.status);
  }

  const payload = (await response.json()) as ConfluencePageApiPayload;
  const resolvedId = payload.id ?? pageId;
  const title = payload.title?.trim();
  const storageValue = payload.body?.storage?.value ?? '';

  if (!title) {
    throw new IntegrationError('UPSTREAM_ERROR', 'Confluence page response missing title');
  }

  const base = payload._links?.base?.replace(/\/$/, '') ?? '';
  const webui = payload._links?.webui ?? '';
  const fallbackUrl = /^https?:\/\//i.test(pageIdOrUrl.trim()) ? pageIdOrUrl.trim() : '';
  const url = base && webui ? `${base}${webui}` : fallbackUrl;

  if (!url) {
    throw new IntegrationError(
      'UPSTREAM_ERROR',
      'Confluence page response missing _links.base/_links.webui URL',
    );
  }

  const markdown = confluenceStorageToMarkdown(title, storageValue);
  const excerpt = markdown.slice(0, MAX_EXCERPT_LENGTH);

  return {
    pageId: resolvedId,
    title,
    url,
    markdown,
    excerpt,
  };
}
