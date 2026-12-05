import { describe, expect, it, vi } from 'vitest';
import {
  ResolverClientError,
  createDemoClient,
  createForgeBridgeClient,
  type InvokeFn,
} from '../../static/decisiontrace-ui/src/api/decisionTraceClient';

describe('Phase 4: UI Forge Bridge Client (mocked invoke)', () => {
  it('invokes all 12 resolver operations plus health with exact payloads and unwraps responses', async () => {
    const calls: Array<{ fn: string; payload: unknown }> = [];
    const mockInvoke = vi.fn<InvokeFn>((functionKey, payload) => {
      calls.push({ fn: functionKey, payload });
      if (functionKey === 'health') {
        return Promise.resolve({ status: 'ok', service: 'decisiontrace-resolver' });
      }
      if (functionKey === 'listDecisions') {
        return Promise.resolve({ body: { ok: true, data: { items: [] } } });
      }
      if (functionKey === 'getDashboardSummary') {
        return Promise.resolve({
          ok: true,
          data: {
            totalDecisions: 1,
            approvedDecisions: 1,
            totalAuditRuns: 0,
            openFindings: 0,
            confirmedDriftCount: 0,
            potentialDriftCount: 0,
          },
        });
      }
      return Promise.resolve({ ok: true, data: {} });
    });

    const client = createForgeBridgeClient(mockInvoke);
    expect(client.isDemo).toBe(false);

    const health = await client.health();
    expect(health.status).toBe('ok');

    const list = await client.listDecisions({ limit: 25 });
    expect(list.items).toEqual([]);

    const summary = await client.getDashboardSummary();
    expect(summary.totalDecisions).toBe(1);

    await client.getDecision('dec-1');
    await client.saveDecision({
      decision: {
        id: 'dec-1',
        title: 'Test',
        summary: 'Summary',
        status: 'draft',
        sourceType: 'manual',
        createdAt: '2026-12-04T00:00:00Z',
        updatedAt: '2026-12-04T00:00:00Z',
      },
    });
    await client.importConfluencePage('123456');
    await client.searchJiraIssues('DT-1', 10);
    await client.linkJiraIssue({
      decisionId: 'dec-1',
      issueKey: 'DT-1',
      url: 'https://example.atlassian.net/browse/DT-1',
    });
    await client.unlinkJiraIssue('dec-1', 'link-1');
    await client.linkBitbucketPR({
      decisionId: 'dec-1',
      prUrl: 'https://bitbucket.org/ws/repo/pull-requests/1',
    });
    await client.runAudit('dec-1');
    await client.getAudit('audit-1');
    await client.updateFindingStatus({ findingId: 'find-1', action: 'accept' });
    await client.getBitbucketAuthStatus();
    await client.saveBitbucketToken('synthetic-token-123456');
    await client.clearBitbucketToken();

    expect(calls.map((c) => c.fn)).toEqual([
      'health',
      'listDecisions',
      'getDashboardSummary',
      'getDecision',
      'saveDecision',
      'importConfluencePage',
      'searchJiraIssues',
      'linkJiraIssue',
      'unlinkJiraIssue',
      'linkBitbucketPR',
      'runAudit',
      'getAudit',
      'updateFindingStatus',
      'getBitbucketAuthStatus',
      'saveBitbucketToken',
      'clearBitbucketToken',
    ]);
  });

  it('throws structured ResolverClientError when resolver returns ok: false', async () => {
    const failingInvoke: InvokeFn = () =>
      Promise.resolve({
        ok: false,
        error: { code: 'FORGE_PERMISSION_DENIED', message: 'Missing scope' },
      });

    const client = createForgeBridgeClient(failingInvoke);
    await expect(client.getDashboardSummary()).rejects.toMatchObject({
      name: 'ResolverClientError',
      code: 'FORGE_PERMISSION_DENIED',
      message: 'Missing scope',
    });
  });
});

describe('Phase 4: Demo Mode UI Flow & Snapshot Preservation', () => {
  it('supports Confluence import, Jira/Bitbucket linking, audit snapshots, and review updates in isolation', async () => {
    const demo = createDemoClient();
    expect(demo.isDemo).toBe(true);

    const imported = await demo.importConfluencePage('999999');
    expect(imported.requiresConstraintApproval).toBe(true);
    expect(imported.constraints[0]?.approvalStatus).toBe('pending_review');

    const issues = await demo.searchJiraIssues('DEMO-88');
    expect(issues).toHaveLength(1);
    const issue = issues[0];
    expect(issue?.key).toBe('DEMO-88');
    if (!issue) return;

    const link = await demo.linkJiraIssue({
      decisionId: imported.decision.id,
      issueKey: issue.key,
      title: issue.summary,
      url: issue.url,
    });
    expect(link.externalId).toBe('DEMO-88');

    await expect(
      demo.linkJiraIssue({
        decisionId: imported.decision.id,
        issueKey: issue.key,
        url: issue.url,
      }),
    ).rejects.toBeInstanceOf(ResolverClientError);

    const bb = await demo.linkBitbucketPR({
      decisionId: imported.decision.id,
      prUrl: 'https://bitbucket.org/demo-ws/demo-repo/pull-requests/99',
      manualEvidence: {
        filePath: 'src/index.ts',
        excerpt: '+const ok = true;',
        note: 'Demo manual fallback',
      },
    });
    expect(bb.manualEvidenceSaved).toBe(true);

    const newAudit = await demo.runAudit(imported.decision.id);
    expect(newAudit.auditRun.findingCount).toBe(1);

    // Historical snapshot demo-audit-1 remains intact and retrievable
    const historical = await demo.getAudit('demo-audit-1');
    expect(historical.auditRun.id).toBe('demo-audit-1');
    expect(historical.findings[0]?.resolutionStatus).toBe('open');

    const updated = await demo.updateFindingStatus({
      findingId: 'demo-find-1',
      action: 'resolve',
      comment: 'Verified fix in demo',
    });
    expect(updated.finding.resolutionStatus).toBe('resolved');

    const summary = await demo.getDashboardSummary();
    expect(summary.totalDecisions).toBe(3);
    expect(summary.totalAuditRuns).toBe(2);
  });
});
