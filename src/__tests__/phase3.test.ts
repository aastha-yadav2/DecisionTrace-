import { describe, expect, it } from 'vitest';
import {
  InvalidReviewTransitionError,
  canTransitionDecisionStatus,
  transitionDecisionStatus,
} from '../domain';
import {
  fetchBitbucketPrEvidence,
  parseBitbucketPrUrl,
  type RequestBitbucketFn,
} from '../integrations/bitbucketAdapter';
import {
  extractConfluencePageId,
  fetchConfluencePage,
  type RequestConfluenceFn,
} from '../integrations/confluenceAdapter';
import { IntegrationError } from '../integrations/errors';
import { searchJiraIssues, type RequestJiraFn } from '../integrations/jiraAdapter';
import { createDecisionTraceHandlers } from '../resolvers/decisionTraceResolver';
import { ForgeKvsRepository, type KvsClient } from '../storage/forgeKvsRepository';
import type { InstallationContext } from '../storage/repository';

const TEST_NOW = '2026-12-04T15:00:00Z';

function createInMemoryKvsClient(): KvsClient {
  const store = new Map<string, unknown>();

  return {
    get<T>(key: string): Promise<T | undefined> {
      return Promise.resolve(store.get(key) as T | undefined);
    },
    set(key: string, value: unknown): Promise<void> {
      store.set(key, structuredClone(value));
      return Promise.resolve();
    },
    delete(key: string): Promise<void> {
      store.delete(key);
      return Promise.resolve();
    },
    query() {
      return {
        where(_field, condition) {
          const prefix = (condition as { values?: string[] }).values?.[0] ?? '';
          const runQuery = (limit: number, cursor?: string) => {
            const matching = [...store.entries()]
              .filter(([key]) => key.startsWith(prefix))
              .sort(([a], [b]) => a.localeCompare(b));

            const startIndex = cursor ? Number.parseInt(cursor, 10) : 0;
            const slice = matching.slice(startIndex, startIndex + limit);
            const nextIndex = startIndex + slice.length;

            return Promise.resolve({
              results: slice.map(([key, value]) => ({
                key,
                value: structuredClone(value),
              })),
              ...(nextIndex < matching.length ? { nextCursor: String(nextIndex) } : {}),
            });
          };

          return {
            limit(limitValue: number) {
              return {
                cursor(cursorValue: string) {
                  return {
                    getMany: () => runQuery(limitValue, cursorValue),
                  };
                },
                getMany: () => runQuery(limitValue),
              };
            },
          };
        },
      };
    },
  };
}

const CTX_A: InstallationContext = {
  installationId: 'inst-alpha',
  accountId: 'acc-alice',
};

const CTX_B: InstallationContext = {
  installationId: 'inst-beta',
  accountId: 'acc-bob',
};

describe('Phase 3: Forge KVS Storage & Installation Isolation', () => {
  it('isolates records by installationId and supports cursor pagination', async () => {
    const repo = new ForgeKvsRepository(createInMemoryKvsClient());

    for (const id of ['dec-1', 'dec-2', 'dec-3']) {
      await repo.saveDecision(CTX_A, {
        id,
        title: `Decision ${id}`,
        summary: 'Synthetic decision for storage pagination test',
        status: 'approved',
        sourceType: 'manual',
        createdAt: TEST_NOW,
        updatedAt: TEST_NOW,
      });
    }

    await repo.saveDecision(CTX_B, {
      id: 'dec-beta',
      title: 'Beta Decision',
      summary: 'Isolated in another installation',
      status: 'approved',
      sourceType: 'manual',
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    });

    const page1 = await repo.listDecisions(CTX_A, { limit: 2 });
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).toBeDefined();

    const page2 = await repo.listDecisions(CTX_A, {
      limit: 2,
      ...(page1.nextCursor !== undefined ? { cursor: page1.nextCursor } : {}),
    });
    expect(page2.items).toHaveLength(1);
    expect(page2.nextCursor).toBeUndefined();

    const betaList = await repo.listDecisions(CTX_B, { limit: 10 });
    expect(betaList.items.map((d) => d.id)).toEqual(['dec-beta']);
    expect(await repo.getDecision(CTX_A, 'dec-beta')).toBeNull();
  });
});

describe('Phase 3: Confluence, Jira, and Bitbucket Integrations', () => {
  it('extracts Confluence page IDs and maps 403 permission failures cleanly', async () => {
    expect(extractConfluencePageId('123456')).toBe('123456');
    expect(
      extractConfluencePageId('https://example.atlassian.net/wiki/spaces/ARCH/pages/654321/ADR-1'),
    ).toBe('654321');

    const deniedConfluence: RequestConfluenceFn = () =>
      Promise.resolve({
        ok: false,
        status: 403,
        json: () => Promise.resolve({ secretInternalDetail: 'do not leak' }),
      });

    await expect(fetchConfluencePage('123456', deniedConfluence)).rejects.toMatchObject({
      name: 'IntegrationError',
      code: 'FORGE_PERMISSION_DENIED',
    });
  });

  it('parses Bitbucket PR URLs and falls back cleanly when Bitbucket API returns 403', async () => {
    const parsed = parseBitbucketPrUrl(
      'https://bitbucket.org/test-ws/test-repo/pull-requests/19/overview',
    );
    expect(parsed).toEqual({
      workspaceSlug: 'test-ws',
      repositorySlug: 'test-repo',
      pullRequestId: '19',
      normalizedUrl: 'https://bitbucket.org/test-ws/test-repo/pull-requests/19',
    });

    expect(() => parseBitbucketPrUrl('https://github.com/org/repo/pull/1')).toThrow(
      IntegrationError,
    );

    const deniedBitbucket: RequestBitbucketFn = () =>
      Promise.resolve({
        ok: false,
        status: 403,
        json: () => Promise.resolve({}),
        text: () => Promise.resolve(''),
      });

    const result = await fetchBitbucketPrEvidence(
      'https://bitbucket.org/test-ws/test-repo/pull-requests/19',
      TEST_NOW,
      deniedBitbucket,
    );
    expect(result.available).toBe(false);
    expect(result.evidence).toEqual([]);
    expect(result.limitationReason).toContain('HTTP 403');
  });

  it('searches Jira issues via /rest/api/3/search/jql and propagates API errors cleanly', async () => {
    let capturedUrl = '';
    const mockJira: RequestJiraFn = (url) => {
      capturedUrl = (url as unknown as { value?: string }).value ?? '';
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            issues: [
              {
                key: 'ARCH-12',
                self: 'https://example.atlassian.net/rest/api/3/issue/10012',
                fields: {
                  summary: 'Enforce PostgreSQL persistence boundary',
                  status: { name: 'In Progress' },
                  project: { key: 'ARCH' },
                },
              },
            ],
          }),
      });
    };

    const results = await searchJiraIssues('ARCH-12', 10, mockJira);
    expect(capturedUrl).toContain('/rest/api/3/search/jql?');
    expect(capturedUrl).not.toContain('startAt=');
    expect(results).toEqual([
      {
        key: 'ARCH-12',
        summary: 'Enforce PostgreSQL persistence boundary',
        status: 'In Progress',
        project: 'ARCH',
        url: 'https://example.atlassian.net/browse/ARCH-12',
      },
    ]);

    const failingJira: RequestJiraFn = () =>
      Promise.resolve({
        ok: false,
        status: 410,
        json: () =>
          Promise.resolve({
            errorMessages: ['The requested API has been removed.'],
          }),
      });

    await expect(searchJiraIssues('ARCH-12', 10, failingJira)).rejects.toMatchObject({
      name: 'IntegrationError',
      code: 'UPSTREAM_ERROR',
      message: expect.stringContaining('The requested API has been removed.') as unknown,
    });
  });
});

describe('Phase 3: Validated Resolvers & End-to-End Audit Persistence', () => {
  it('enforces installation context and Zod input validation on resolvers', async () => {
    const repo = new ForgeKvsRepository(createInMemoryKvsClient());
    const handlers = createDecisionTraceHandlers({ repository: repo });

    const missingCtx = await handlers.listDecisions({ payload: {} });
    expect(missingCtx).toEqual({
      ok: false,
      error: {
        code: 'FORGE_PERMISSION_DENIED',
        message: 'Missing Forge installation context',
      },
    });

    const badInput = await handlers.getDecision({
      payload: { decisionId: '' },
      context: { installContext: 'inst-1', accountId: 'acc-1' },
    });
    expect(badInput.ok).toBe(false);
    if (!badInput.ok) {
      expect(badInput.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('imports Confluence ADR with pending_review constraints, links Jira & Bitbucket, runs audit, and persists review actions', async () => {
    const repo = new ForgeKvsRepository(createInMemoryKvsClient());
    let idSeq = 0;

    const mockConfluence: RequestConfluenceFn = () =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            id: '777',
            title: 'ADR-777: Use PostgreSQL Only',
            body: {
              storage: {
                value:
                  '<p>Status: Accepted</p><h2>Summary</h2><p>Use PostgreSQL for all services.</p><h2>Constraints</h2><ul><li>Services must not import mongodb</li></ul>',
              },
            },
            _links: {
              base: 'https://test.atlassian.net/wiki',
              webui: '/spaces/ARCH/pages/777',
            },
          }),
      });

    const mockBitbucket: RequestBitbucketFn = (url) => {
      const urlStr = (url as unknown as { value?: string }).value ?? '';
      if (urlStr.endsWith('/diffstat')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              values: [
                {
                  status: 'modified',
                  new: { path: 'src/db.ts' },
                  lines_added: 3,
                  lines_removed: 0,
                },
              ],
            }),
          text: () => Promise.resolve(''),
        });
      }
      if (urlStr.endsWith('/diff')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({}),
          text: () =>
            Promise.resolve(
              "diff --git a/src/db.ts b/src/db.ts\n+import { MongoClient } from 'mongodb';\n",
            ),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            id: 55,
            title: 'Add persistence helper',
            state: 'OPEN',
            links: { html: { href: 'https://bitbucket.org/test-ws/core/pull-requests/55' } },
          }),
        text: () => Promise.resolve(''),
      });
    };

    const handlers = createDecisionTraceHandlers({
      repository: repo,
      requestConfluence: mockConfluence,
      requestBitbucket: mockBitbucket,
      now: () => TEST_NOW,
      idGenerator: () => {
        idSeq += 1;
        return `id-${String(idSeq)}`;
      },
    });

    const reqCtx = { installContext: 'inst-alpha', accountId: 'acc-alice' };

    const imported = await handlers.importConfluencePage({
      payload: { pageIdOrUrl: '777' },
      context: reqCtx,
    });
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;

    expect(imported.data.requiresConstraintApproval).toBe(true);
    const firstConstraint = imported.data.constraints[0];
    expect(firstConstraint?.approvalStatus).toBe('pending_review');
    if (!firstConstraint) return;

    const approvedConstraint = {
      ...firstConstraint,
      approvalStatus: 'approved' as const,
      approvedBy: 'acc-alice',
      approvedAt: TEST_NOW,
    };
    const saved = await handlers.saveDecision({
      payload: { decision: imported.data.decision, constraints: [approvedConstraint] },
      context: reqCtx,
    });
    expect(saved.ok).toBe(true);

    const jiraLink = await handlers.linkJiraIssue({
      payload: {
        decisionId: imported.data.decision.id,
        issueKey: 'DT-77',
        title: 'Persistence migration',
        url: 'https://test.atlassian.net/browse/DT-77',
      },
      context: reqCtx,
    });
    expect(jiraLink.ok).toBe(true);

    const dupJira = await handlers.linkJiraIssue({
      payload: {
        decisionId: imported.data.decision.id,
        issueKey: 'DT-77',
        url: 'https://test.atlassian.net/browse/DT-77',
      },
      context: reqCtx,
    });
    expect(dupJira.ok).toBe(false);

    const bbLink = await handlers.linkBitbucketPR({
      payload: {
        decisionId: imported.data.decision.id,
        prUrl: 'https://bitbucket.org/test-ws/core/pull-requests/55',
      },
      context: reqCtx,
    });
    expect(bbLink.ok).toBe(true);

    const auditResult = await handlers.runAudit({
      payload: { decisionId: imported.data.decision.id },
      context: reqCtx,
    });
    expect(auditResult.ok).toBe(true);
    if (!auditResult.ok) return;

    expect(auditResult.data.auditRun.status).toBe('completed');
    expect(auditResult.data.findings).toHaveLength(1);
    const firstFinding = auditResult.data.findings[0];
    expect(firstFinding?.findingType).toBe('confirmed_drift');
    if (!firstFinding) return;

    const fetchedAudit = await handlers.getAudit({
      payload: { auditRunId: auditResult.data.auditRun.id },
      context: reqCtx,
    });
    expect(fetchedAudit.ok).toBe(true);
    if (!fetchedAudit.ok) return;
    expect(fetchedAudit.data.decisionSnapshot.id).toBe(imported.data.decision.id);
    expect(fetchedAudit.data.evidenceCount).toBeGreaterThan(0);

    const reviewed = await handlers.updateFindingStatus({
      payload: { findingId: firstFinding.id, action: 'accept', comment: 'Tracked for hotfix' },
      context: reqCtx,
    });
    expect(reviewed.ok).toBe(true);
    if (!reviewed.ok) return;
    expect(reviewed.data.finding.resolutionStatus).toBe('accepted');

    const summary = await handlers.getDashboardSummary({ payload: {}, context: reqCtx });
    expect(summary.ok).toBe(true);
    if (!summary.ok) return;
    expect(summary.data.totalDecisions).toBe(1);
    expect(summary.data.approvedDecisions).toBe(1);
    expect(summary.data.totalAuditRuns).toBe(1);
    expect(summary.data.openFindings).toBe(0);

    if (jiraLink.ok) {
      const unlinked = await handlers.unlinkJiraIssue({
        payload: { decisionId: imported.data.decision.id, linkId: jiraLink.data.id },
        context: reqCtx,
      });
      expect(unlinked).toEqual({ ok: true, data: { deleted: true } });
    }
  });

  it('prevents concurrent audits on the same decision via audit lock', async () => {
    const repo = new ForgeKvsRepository(createInMemoryKvsClient());
    await repo.saveDecision(CTX_A, {
      id: 'dec-locked',
      title: 'Locked decision',
      summary: 'Concurrency test',
      status: 'approved',
      sourceType: 'manual',
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    });

    await repo.acquireAuditLock(CTX_A, 'dec-locked', 'other-lock', 30_000);
    const handlers = createDecisionTraceHandlers({ repository: repo });

    const res = await handlers.runAudit({
      payload: { decisionId: 'dec-locked' },
      context: { installContext: CTX_A.installationId, accountId: CTX_A.accountId },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.message).toContain('already in progress');
    }
  });

  it('persists manually added constraints with pending_review and only evaluates approved constraints in runAudit', async () => {
    const repo = new ForgeKvsRepository(createInMemoryKvsClient());
    let idSeq = 0;
    const handlers = createDecisionTraceHandlers({
      repository: repo,
      now: () => TEST_NOW,
      idGenerator: () => {
        idSeq += 1;
        return `id-${String(idSeq)}`;
      },
    });
    const reqCtx = { installContext: CTX_A.installationId, accountId: CTX_A.accountId };

    const decision = {
      id: 'dec-manual-con',
      title: 'Manual Constraint Lifecycle Test',
      summary: 'Verify manual constraint persistence and approval gating.',
      status: 'approved' as const,
      sourceType: 'manual' as const,
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    };

    const pendingConstraint = {
      id: 'con-manual-1',
      decisionId: decision.id,
      statement: 'Backend services must not import mongodb.',
      category: 'dependency' as const,
      severity: 'must' as const,
      checkability: 'deterministic' as const,
      rulePattern: { kind: 'forbidden_import' as const, pattern: 'mongodb' },
      approvalStatus: 'pending_review' as const,
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    };

    const savedPending = await handlers.saveDecision({
      payload: { decision, constraints: [pendingConstraint] },
      context: reqCtx,
    });
    expect(savedPending.ok).toBe(true);

    // Link Jira + Bitbucket PR with manual evidence introducing mongodb
    await handlers.linkJiraIssue({
      payload: {
        decisionId: decision.id,
        issueKey: 'KAN-1',
        url: 'https://test.atlassian.net/browse/KAN-1',
      },
      context: reqCtx,
    });
    await handlers.linkBitbucketPR({
      payload: {
        decisionId: decision.id,
        prUrl: 'https://bitbucket.org/test-ws/core/pull-requests/10',
        manualEvidence: {
          filePath: 'src/db.ts',
          excerpt: "import { MongoClient } from 'mongodb';",
          note: 'Synthetic test excerpt',
        },
      },
      context: reqCtx,
    });

    // While pending_review, constraint is NOT evaluated for drift
    const auditBeforeApproval = await handlers.runAudit({
      payload: { decisionId: decision.id },
      context: reqCtx,
    });
    expect(auditBeforeApproval.ok).toBe(true);
    if (!auditBeforeApproval.ok) return;
    expect(auditBeforeApproval.data.findings.some((f) => f.findingType === 'confirmed_drift')).toBe(
      false,
    );

    // Approve the constraint explicitly and verify persistence + audit evaluation
    const approvedConstraint = {
      ...pendingConstraint,
      approvalStatus: 'approved' as const,
      approvedBy: CTX_A.accountId,
      approvedAt: TEST_NOW,
    };
    await handlers.saveDecision({
      payload: { decision, constraints: [approvedConstraint] },
      context: reqCtx,
    });

    const fetched = await handlers.getDecision({
      payload: { decisionId: decision.id },
      context: reqCtx,
    });
    expect(fetched.ok).toBe(true);
    if (!fetched.ok) return;
    expect(fetched.data.constraints).toHaveLength(1);
    expect(fetched.data.constraints[0]?.approvalStatus).toBe('approved');

    const auditAfterApproval = await handlers.runAudit({
      payload: { decisionId: decision.id },
      context: reqCtx,
    });
    expect(auditAfterApproval.ok).toBe(true);
    if (!auditAfterApproval.ok) return;
    expect(auditAfterApproval.data.findings.some((f) => f.findingType === 'confirmed_drift')).toBe(
      true,
    );
  });

  it('enforces valid and invalid ArchitectureDecision status transitions across domain and saveDecision', async () => {
    expect(canTransitionDecisionStatus('draft', 'approved')).toBe(true);
    expect(canTransitionDecisionStatus('approved', 'superseded')).toBe(true);
    expect(canTransitionDecisionStatus('superseded', 'approved')).toBe(false);
    expect(canTransitionDecisionStatus('deprecated', 'draft')).toBe(false);

    const repo = new ForgeKvsRepository(createInMemoryKvsClient());
    const handlers = createDecisionTraceHandlers({
      repository: repo,
      now: () => TEST_NOW,
    });
    const reqCtx = { installContext: CTX_A.installationId, accountId: CTX_A.accountId };

    const draftDecision = {
      id: 'dec-transition-1',
      title: 'Use PostgreSQL as the Primary Database',
      summary: 'All services must persist primary records in PostgreSQL.',
      status: 'draft' as const,
      sourceType: 'manual' as const,
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    };

    expect(() =>
      transitionDecisionStatus(
        { ...draftDecision, status: 'deprecated' },
        'approved',
        CTX_A.accountId,
        TEST_NOW,
      ),
    ).toThrow(InvalidReviewTransitionError);

    // Save as draft; runAudit is rejected while draft
    await handlers.saveDecision({ payload: { decision: draftDecision }, context: reqCtx });
    const draftAudit = await handlers.runAudit({
      payload: { decisionId: draftDecision.id },
      context: reqCtx,
    });
    expect(draftAudit.ok).toBe(false);

    // Transition draft -> approved via saveDecision
    const approvedSave = await handlers.saveDecision({
      payload: { decision: { ...draftDecision, status: 'approved' } },
      context: reqCtx,
    });
    expect(approvedSave.ok).toBe(true);
    if (!approvedSave.ok) return;
    expect(approvedSave.data.decision.status).toBe('approved');
    expect(approvedSave.data.decision.ownerAccountId).toBe(CTX_A.accountId);

    // Verify persisted after refresh (getDecision) and eligible for runAudit
    const refreshed = await handlers.getDecision({
      payload: { decisionId: draftDecision.id },
      context: reqCtx,
    });
    expect(refreshed.ok).toBe(true);
    if (!refreshed.ok) return;
    expect(refreshed.data.decision.status).toBe('approved');

    // Invalid transition approved -> draft is rejected
    const invalidRollback = await handlers.saveDecision({
      payload: { decision: { ...refreshed.data.decision, status: 'draft' } },
      context: reqCtx,
    });
    expect(invalidRollback.ok).toBe(false);
    if (!invalidRollback.ok) {
      expect(invalidRollback.error.code).toBe('INVALID_TRANSITION');
    }
  });
});
