import { randomUUID } from 'node:crypto';
import api, { route } from '@forge/api';
import Resolver from '@forge/resolver';
import { z } from 'zod';
import {
  ArchitectureConstraintSchema,
  ArchitectureDecisionSchema,
  EvidenceReferenceSchema,
  HumanReviewActionTypeSchema,
  TraceLinkSchema,
  applyHumanReviewAction,
  parseAdrMarkdown,
  transitionDecisionStatus,
  type ArchitectureConstraint,
  type ArchitectureDecision,
  type AuditFinding,
  type AuditRun,
  type HumanReviewAction,
  type TraceLink,
} from '../domain';
import {
  parseBitbucketPrUrl,
  type FetchBitbucketFn,
} from '../integrations/bitbucketAdapter';
import {
  fetchConfluencePage,
  type RequestConfluenceFn,
} from '../integrations/confluenceAdapter';
import { IntegrationError } from '../integrations/errors';
import {
  searchJiraIssues,
  type RequestJiraFn,
} from '../integrations/jiraAdapter';
import { executeDecisionAudit } from '../services/auditService';
import { ForgeKvsRepository } from '../storage/forgeKvsRepository';
import type {
  BitbucketAuthStatus,
  DecisionTraceRepository,
  InstallationContext,
} from '../storage/repository';

export interface ResolverDependencies {
  repository: DecisionTraceRepository;
  requestConfluence?: RequestConfluenceFn;
  requestJira?: RequestJiraFn;
  requestBitbucket?: FetchBitbucketFn;
  checkIsAdmin?: (ctx: InstallationContext) => Promise<boolean>;
  now?: () => string;
  idGenerator?: () => string;
}

export interface ResolverErrorPayload {
  code: string;
  message: string;
}

export type ResolverResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: ResolverErrorPayload };

interface ForgeRequestLike {
  payload?: unknown;
  context?: {
    installContext?: string;
    cloudId?: string;
    accountId?: string;
  };
}

const ListDecisionsInputSchema = z.object({
  limit: z.number().int().min(1).max(100).optional(),
  cursor: z.string().min(1).optional(),
});

const DecisionIdInputSchema = z.object({
  decisionId: z.string().trim().min(1),
});

const SaveDecisionInputSchema = z.object({
  decision: ArchitectureDecisionSchema,
  constraints: z.array(ArchitectureConstraintSchema).optional(),
});

const ImportConfluenceInputSchema = z.object({
  pageIdOrUrl: z.string().trim().min(1),
});

const SearchJiraInputSchema = z.object({
  query: z.string().trim().max(200),
  maxResults: z.number().int().min(1).max(50).optional(),
});

const LinkJiraInputSchema = z.object({
  decisionId: z.string().trim().min(1),
  issueKey: z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_]+-\d+$/),
  title: z.string().trim().min(1).optional(),
  url: z.url(),
});

const UnlinkJiraInputSchema = z.object({
  decisionId: z.string().trim().min(1),
  linkId: z.string().trim().min(1),
});

const LinkBitbucketPrInputSchema = z.object({
  decisionId: z.string().trim().min(1),
  prUrl: z.url(),
  title: z.string().trim().min(1).optional(),
  manualEvidence: z
    .object({
      filePath: z.string().trim().min(1).optional(),
      excerpt: z.string().trim().min(1).max(2000),
      note: z.string().trim().min(1).max(500),
    })
    .optional(),
});

const GetAuditInputSchema = z.object({
  auditRunId: z.string().trim().min(1),
});

const UpdateFindingStatusInputSchema = z.object({
  findingId: z.string().trim().min(1),
  action: HumanReviewActionTypeSchema,
  comment: z.string().trim().min(1).max(1000).optional(),
});

const SaveBitbucketTokenInputSchema = z.object({
  token: z.string().trim().min(10, 'Token is too short').max(512, 'Token exceeds max length'),
});

interface JiraMyPermissionsPayload {
  permissions?: {
    ADMINISTER?: {
      havePermission?: boolean;
    };
  };
}

async function defaultCheckIsAdmin(requestJiraFn: RequestJiraFn): Promise<boolean> {
  const response = await requestJiraFn(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
  if (!response.ok) {
    return false;
  }
  const payload = (await response.json()) as JiraMyPermissionsPayload;
  return payload.permissions?.ADMINISTER?.havePermission === true;
}

function extractInstallationContext(req: ForgeRequestLike): InstallationContext {
  const installationId = req.context?.installContext ?? req.context?.cloudId;
  const accountId = req.context?.accountId;

  if (!installationId || !installationId.trim()) {
    throw new IntegrationError(
      'FORGE_PERMISSION_DENIED',
      'Missing Forge installation context',
      403,
    );
  }
  if (!accountId || !accountId.trim()) {
    throw new IntegrationError(
      'FORGE_PERMISSION_DENIED',
      'Authenticated Atlassian account context is required',
      403,
    );
  }

  return {
    installationId: installationId.trim(),
    accountId: accountId.trim(),
  };
}

function toStructuredError(err: unknown): ResolverResponse<never> {
  if (err instanceof IntegrationError) {
    return {
      ok: false,
      error: {
        code: err.code,
        message: err.message,
      },
    };
  }
  if (err instanceof z.ZodError) {
    return {
      ok: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '),
      },
    };
  }
  if (err instanceof Error) {
    return {
      ok: false,
      error: {
        code: err.name === 'InvalidReviewTransitionError' ? 'INVALID_TRANSITION' : 'INTERNAL_ERROR',
        message: err.message,
      },
    };
  }
  return {
    ok: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Unexpected resolver error',
    },
  };
}

export interface DecisionTraceHandlers {
  health: () => { status: 'ok'; service: string };
  listDecisions: (req: ForgeRequestLike) => Promise<
    ResolverResponse<{ items: ArchitectureDecision[]; nextCursor?: string }>
  >;
  getDecision: (req: ForgeRequestLike) => Promise<
    ResolverResponse<{
      decision: ArchitectureDecision;
      constraints: ArchitectureConstraint[];
      traceLinks: TraceLink[];
      auditRuns: AuditRun[];
    }>
  >;
  saveDecision: (req: ForgeRequestLike) => Promise<
    ResolverResponse<{ decision: ArchitectureDecision; constraints: ArchitectureConstraint[] }>
  >;
  importConfluencePage: (req: ForgeRequestLike) => Promise<
    ResolverResponse<{
      decision: ArchitectureDecision;
      constraints: ArchitectureConstraint[];
      sourceExcerpt: string;
      requiresConstraintApproval: true;
    }>
  >;
  searchJiraIssues: (req: ForgeRequestLike) => Promise<
    ResolverResponse<
      Array<{ key: string; summary: string; status: string; project: string; url: string }>
    >
  >;
  linkJiraIssue: (req: ForgeRequestLike) => Promise<ResolverResponse<TraceLink>>;
  unlinkJiraIssue: (req: ForgeRequestLike) => Promise<ResolverResponse<{ deleted: boolean }>>;
  linkBitbucketPR: (req: ForgeRequestLike) => Promise<
    ResolverResponse<{ link: TraceLink; manualEvidenceSaved: boolean }>
  >;
  runAudit: (req: ForgeRequestLike) => Promise<
    ResolverResponse<{
      auditRun: AuditRun;
      findings: AuditFinding[];
      bitbucketLimitations: string[];
      evidenceProvenance: Record<string, 'bitbucket_api' | 'manual_fallback'>;
    }>
  >;
  getAudit: (req: ForgeRequestLike) => Promise<
    ResolverResponse<{
      auditRun: AuditRun;
      findings: AuditFinding[];
      decisionSnapshot: ArchitectureDecision;
      evidenceCount: number;
      evidenceProvenance: Record<string, 'bitbucket_api' | 'manual_fallback'>;
    }>
  >;
  updateFindingStatus: (req: ForgeRequestLike) => Promise<
    ResolverResponse<{ finding: AuditFinding; reviewAction: HumanReviewAction }>
  >;
  getDashboardSummary: (req: ForgeRequestLike) => Promise<
    ResolverResponse<{
      totalDecisions: number;
      approvedDecisions: number;
      totalAuditRuns: number;
      openFindings: number;
      confirmedDriftCount: number;
      potentialDriftCount: number;
    }>
  >;
  getBitbucketAuthStatus: (req: ForgeRequestLike) => Promise<ResolverResponse<BitbucketAuthStatus>>;
  saveBitbucketToken: (req: ForgeRequestLike) => Promise<ResolverResponse<BitbucketAuthStatus>>;
  clearBitbucketToken: (req: ForgeRequestLike) => Promise<ResolverResponse<BitbucketAuthStatus>>;
}

/**
 * Creates all validated Phase 3 resolver handlers with injectable Forge dependencies.
 */
export function createDecisionTraceHandlers(
  deps: ResolverDependencies = { repository: new ForgeKvsRepository() },
): DecisionTraceHandlers {
  const nowFn = deps.now ?? (() => new Date().toISOString());
  const idGen = deps.idGenerator ?? randomUUID;

  async function handle<T>(fn: () => Promise<T>): Promise<ResolverResponse<T>> {
    try {
      const data = await fn();
      return { ok: true, data };
    } catch (err) {
      return toStructuredError(err);
    }
  }

  async function requireAdmin(ctx: InstallationContext): Promise<void> {
    const isAdmin = deps.checkIsAdmin
      ? await deps.checkIsAdmin(ctx)
      : await defaultCheckIsAdmin(deps.requestJira ?? ((url) => api.asUser().requestJira(url)));
    if (!isAdmin) {
      throw new IntegrationError(
        'FORGE_PERMISSION_DENIED',
        'Jira administrator permission (ADMINISTER) is required to manage Bitbucket credentials',
        403,
      );
    }
  }

  return {
    health: () => ({
      status: 'ok' as const,
      service: 'decisiontrace-resolver',
    }),

    listDecisions: (req) =>
      handle(async () => {
        const ctx = extractInstallationContext(req);
        const input = ListDecisionsInputSchema.parse(req.payload ?? {});
        return deps.repository.listDecisions(ctx, {
          ...(input.limit !== undefined ? { limit: input.limit } : {}),
          ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
        });
      }),

    getDecision: (req) =>
      handle(async () => {
        const ctx = extractInstallationContext(req);
        const { decisionId } = DecisionIdInputSchema.parse(req.payload);
        const decision = await deps.repository.getDecision(ctx, decisionId);
        if (!decision) {
          throw new IntegrationError('RESOURCE_NOT_FOUND', `Decision "${decisionId}" not found`, 404);
        }

        const [constraintsPage, traceLinksPage, auditRunsPage] = await Promise.all([
          deps.repository.listConstraintsByDecision(ctx, decisionId, { limit: 100 }),
          deps.repository.listTraceLinksByDecision(ctx, decisionId, { limit: 100 }),
          deps.repository.listAuditRunsByDecision(ctx, decisionId, { limit: 50 }),
        ]);

        return {
          decision,
          constraints: constraintsPage.items,
          traceLinks: traceLinksPage.items,
          auditRuns: auditRunsPage.items,
        };
      }),

    saveDecision: (req) =>
      handle(async () => {
        const ctx = extractInstallationContext(req);
        const { decision, constraints = [] } = SaveDecisionInputSchema.parse(req.payload);
        const existing = await deps.repository.getDecision(ctx, decision.id);
        let decisionToSave = decision;

        if (existing && existing.status !== decision.status) {
          const transitioned = transitionDecisionStatus(
            existing,
            decision.status,
            ctx.accountId,
            nowFn(),
          );
          decisionToSave = ArchitectureDecisionSchema.parse({
            ...decision,
            status: transitioned.status,
            ...(transitioned.ownerAccountId !== undefined
              ? { ownerAccountId: transitioned.ownerAccountId }
              : {}),
            updatedAt: transitioned.updatedAt,
          });
        }

        await deps.repository.saveDecision(ctx, decisionToSave);
        for (const constraint of constraints) {
          if (constraint.decisionId !== decisionToSave.id) {
            throw new IntegrationError(
              'BAD_INPUT',
              `Constraint "${constraint.id}" decisionId does not match "${decisionToSave.id}"`,
            );
          }
          await deps.repository.saveConstraint(ctx, constraint);
        }
        return { decision: decisionToSave, constraints };
      }),

    importConfluencePage: (req) =>
      handle(async () => {
        const ctx = extractInstallationContext(req);
        const { pageIdOrUrl } = ImportConfluenceInputSchema.parse(req.payload);
        const page = await fetchConfluencePage(pageIdOrUrl, deps.requestConfluence);
        const now = nowFn();
        const decisionId = `dec-conf-${page.pageId}`;

        const parsed = parseAdrMarkdown({
          id: decisionId,
          markdown: page.markdown,
          sourceType: 'confluence',
          sourcePageId: page.pageId,
          sourceUrl: page.url,
          ownerAccountId: ctx.accountId,
          now,
        });

        // Require explicit human approval before imported constraints become active.
        const pendingConstraints = parsed.constraints.map((constraint) =>
          ArchitectureConstraintSchema.parse({
            ...constraint,
            approvalStatus: 'pending_review',
            approvedBy: undefined,
            approvedAt: undefined,
          }),
        );

        await deps.repository.saveDecision(ctx, parsed.decision);
        for (const constraint of pendingConstraints) {
          await deps.repository.saveConstraint(ctx, constraint);
        }

        return {
          decision: parsed.decision,
          constraints: pendingConstraints,
          sourceExcerpt: page.excerpt,
          requiresConstraintApproval: true as const,
        };
      }),

    searchJiraIssues: (req) =>
      handle(async () => {
        extractInstallationContext(req);
        const { query, maxResults } = SearchJiraInputSchema.parse(req.payload ?? { query: '' });
        return searchJiraIssues(query, maxResults ?? 20, deps.requestJira);
      }),

    linkJiraIssue: (req) =>
      handle(async () => {
        const ctx = extractInstallationContext(req);
        const input = LinkJiraInputSchema.parse(req.payload);
        const decision = await deps.repository.getDecision(ctx, input.decisionId);
        if (!decision) {
          throw new IntegrationError(
            'RESOURCE_NOT_FOUND',
            `Decision "${input.decisionId}" not found`,
            404,
          );
        }

        const existingLinks = await deps.repository.listTraceLinksByDecision(
          ctx,
          input.decisionId,
          { limit: 100 },
        );
        const duplicate = existingLinks.items.find(
          (link) =>
            link.targetType === 'jira_issue' &&
            link.externalId.toUpperCase() === input.issueKey.toUpperCase(),
        );
        if (duplicate) {
          throw new IntegrationError(
            'BAD_INPUT',
            `Jira issue "${input.issueKey.toUpperCase()}" is already linked to decision "${input.decisionId}"`,
          );
        }

        const link = TraceLinkSchema.parse({
          id: `link-jira-${idGen()}`,
          decisionId: input.decisionId,
          targetType: 'jira_issue',
          externalId: input.issueKey.toUpperCase(),
          ...(input.title !== undefined ? { title: input.title } : {}),
          url: input.url,
          linkedBy: ctx.accountId,
          linkedAt: nowFn(),
        });

        await deps.repository.saveTraceLink(ctx, link);
        return link;
      }),

    unlinkJiraIssue: (req) =>
      handle(async () => {
        const ctx = extractInstallationContext(req);
        const input = UnlinkJiraInputSchema.parse(req.payload);
        const deleted = await deps.repository.deleteTraceLink(ctx, input.decisionId, input.linkId);
        return { deleted };
      }),

    linkBitbucketPR: (req) =>
      handle(async () => {
        const ctx = extractInstallationContext(req);
        const input = LinkBitbucketPrInputSchema.parse(req.payload);
        const decision = await deps.repository.getDecision(ctx, input.decisionId);
        if (!decision) {
          throw new IntegrationError(
            'RESOURCE_NOT_FOUND',
            `Decision "${input.decisionId}" not found`,
            404,
          );
        }

        const parsedPr = parseBitbucketPrUrl(input.prUrl);
        const existingLinks = await deps.repository.listTraceLinksByDecision(
          ctx,
          input.decisionId,
          { limit: 100 },
        );
        const duplicate = existingLinks.items.find(
          (link) =>
            link.targetType === 'bitbucket_pr' &&
            link.workspaceSlug === parsedPr.workspaceSlug &&
            link.repositorySlug === parsedPr.repositorySlug &&
            link.externalId === parsedPr.pullRequestId,
        );
        if (duplicate) {
          throw new IntegrationError(
            'BAD_INPUT',
            `Bitbucket PR #${parsedPr.pullRequestId} is already linked to decision "${input.decisionId}"`,
          );
        }

        const now = nowFn();
        const link = TraceLinkSchema.parse({
          id: `link-bb-${idGen()}`,
          decisionId: input.decisionId,
          targetType: 'bitbucket_pr',
          externalId: parsedPr.pullRequestId,
          ...(input.title !== undefined ? { title: input.title } : {}),
          workspaceSlug: parsedPr.workspaceSlug,
          repositorySlug: parsedPr.repositorySlug,
          url: parsedPr.normalizedUrl,
          linkedBy: ctx.accountId,
          linkedAt: now,
        });
        await deps.repository.saveTraceLink(ctx, link);

        let manualEvidenceSaved = false;
        if (input.manualEvidence) {
          const evidence = EvidenceReferenceSchema.parse({
            id: `manual-ev-${idGen()}`,
            sourceType: 'bitbucket_pr_diff',
            sourceId: `pr-${parsedPr.pullRequestId}`,
            sourceUrl: parsedPr.normalizedUrl,
            ...(input.manualEvidence.filePath !== undefined
              ? { filePath: input.manualEvidence.filePath }
              : {}),
            excerpt: `[MANUAL EVIDENCE - ${input.manualEvidence.note}] ${input.manualEvidence.excerpt}`,
            retrievedAt: now,
          });
          await deps.repository.saveManualEvidence(ctx, {
            decisionId: input.decisionId,
            traceLinkId: link.id,
            provenance: 'manual_fallback',
            note: input.manualEvidence.note,
            evidence,
            createdBy: ctx.accountId,
            createdAt: now,
          });
          manualEvidenceSaved = true;
        }

        return { link, manualEvidenceSaved };
      }),

    runAudit: (req) =>
      handle(async () => {
        const ctx = extractInstallationContext(req);
        const { decisionId } = DecisionIdInputSchema.parse(req.payload);
        return executeDecisionAudit(
          {
            repository: deps.repository,
            ...(deps.requestBitbucket !== undefined
              ? { requestBitbucket: deps.requestBitbucket }
              : {}),
            now: nowFn,
            idGenerator: idGen,
          },
          ctx,
          decisionId,
        );
      }),

    getAudit: (req) =>
      handle(async () => {
        const ctx = extractInstallationContext(req);
        const { auditRunId } = GetAuditInputSchema.parse(req.payload);
        const snapshot = await deps.repository.getAuditSnapshot(ctx, auditRunId);
        if (!snapshot) {
          throw new IntegrationError(
            'RESOURCE_NOT_FOUND',
            `Audit run "${auditRunId}" not found`,
            404,
          );
        }
        const findingsPage = await deps.repository.listFindingsByAudit(ctx, auditRunId, {
          limit: 100,
        });
        return {
          auditRun: snapshot.auditRun,
          findings: findingsPage.items,
          decisionSnapshot: snapshot.decisionSnapshot,
          evidenceCount: snapshot.evidenceSnapshot.length,
          evidenceProvenance: snapshot.evidenceProvenance,
        };
      }),

    updateFindingStatus: (req) =>
      handle(async () => {
        const ctx = extractInstallationContext(req);
        const input = UpdateFindingStatusInputSchema.parse(req.payload);
        const finding = await deps.repository.getFinding(ctx, input.findingId);
        if (!finding) {
          throw new IntegrationError(
            'RESOURCE_NOT_FOUND',
            `Finding "${input.findingId}" not found`,
            404,
          );
        }

        const result = applyHumanReviewAction(finding, {
          id: `rev-${idGen()}`,
          findingId: finding.id,
          action: input.action,
          reviewerAccountId: ctx.accountId,
          ...(input.comment !== undefined ? { comment: input.comment } : {}),
          actedAt: nowFn(),
        });

        await deps.repository.saveFinding(ctx, result.finding);
        await deps.repository.saveReviewAction(ctx, result.reviewAction);
        return result;
      }),

    getDashboardSummary: (req) =>
      handle(async () => {
        const ctx = extractInstallationContext(req);
        const [decisionsPage, auditRunsPage, findingsPage] = await Promise.all([
          deps.repository.listDecisions(ctx, { limit: 100 }),
          deps.repository.listAllAuditRuns(ctx, { limit: 100 }),
          deps.repository.listAllFindings(ctx, { limit: 100 }),
        ]);

        const approvedDecisions = decisionsPage.items.filter(
          (d) => d.status === 'approved',
        ).length;
        const openFindings = findingsPage.items.filter((f) => f.resolutionStatus === 'open');

        return {
          totalDecisions: decisionsPage.items.length,
          approvedDecisions,
          totalAuditRuns: auditRunsPage.items.length,
          openFindings: openFindings.length,
          confirmedDriftCount: openFindings.filter((f) => f.findingType === 'confirmed_drift')
            .length,
          potentialDriftCount: openFindings.filter((f) => f.findingType === 'potential_drift')
            .length,
        };
      }),

    getBitbucketAuthStatus: (req) =>
      handle(async () => {
        const ctx = extractInstallationContext(req);
        return deps.repository.getBitbucketAuthStatus(ctx);
      }),

    saveBitbucketToken: (req) =>
      handle(async () => {
        const ctx = extractInstallationContext(req);
        await requireAdmin(ctx);
        const { token } = SaveBitbucketTokenInputSchema.parse(req.payload);
        const now = nowFn();
        await deps.repository.setBitbucketToken(ctx, token, now);
        return {
          configured: true,
          updatedAt: now,
          updatedBy: ctx.accountId,
        };
      }),

    clearBitbucketToken: (req) =>
      handle(async () => {
        const ctx = extractInstallationContext(req);
        await requireAdmin(ctx);
        await deps.repository.deleteBitbucketToken(ctx);
        return { configured: false };
      }),
  };
}

export function registerDecisionTraceResolvers(
  deps?: ResolverDependencies,
): ReturnType<Resolver['getDefinitions']> {
  const resolver = new Resolver();
  const handlers = createDecisionTraceHandlers(deps);

  resolver.define('health', () => handlers.health());
  resolver.define('listDecisions', (req) => handlers.listDecisions(req));
  resolver.define('getDecision', (req) => handlers.getDecision(req));
  resolver.define('saveDecision', (req) => handlers.saveDecision(req));
  resolver.define('importConfluencePage', (req) => handlers.importConfluencePage(req));
  resolver.define('searchJiraIssues', (req) => handlers.searchJiraIssues(req));
  resolver.define('linkJiraIssue', (req) => handlers.linkJiraIssue(req));
  resolver.define('unlinkJiraIssue', (req) => handlers.unlinkJiraIssue(req));
  resolver.define('linkBitbucketPR', (req) => handlers.linkBitbucketPR(req));
  resolver.define('runAudit', (req) => handlers.runAudit(req));
  resolver.define('getAudit', (req) => handlers.getAudit(req));
  resolver.define('updateFindingStatus', (req) => handlers.updateFindingStatus(req));
  resolver.define('getDashboardSummary', (req) => handlers.getDashboardSummary(req));
  resolver.define('getBitbucketAuthStatus', (req) => handlers.getBitbucketAuthStatus(req));
  resolver.define('saveBitbucketToken', (req) => handlers.saveBitbucketToken(req));
  resolver.define('clearBitbucketToken', (req) => handlers.clearBitbucketToken(req));

  return resolver.getDefinitions();
}
