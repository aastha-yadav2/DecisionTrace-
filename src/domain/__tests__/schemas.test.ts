import { describe, expect, it } from 'vitest';
import {
  ArchitectureConstraintSchema,
  ArchitectureDecisionSchema,
  AuditFindingSchema,
  AuditRunSchema,
  EvidenceReferenceSchema,
  HumanReviewActionSchema,
  TraceLinkSchema,
} from '../schemas';

const NOW = '2026-12-03T15:00:00Z';

describe('Canonical DecisionTrace domain schemas', () => {
  it('validates a complete ArchitectureDecision', () => {
    const parsed = ArchitectureDecisionSchema.parse({
      id: 'dec-1',
      title: 'Keep domain logic independent of Forge APIs',
      summary: 'All verification and extraction logic must reside in pure TypeScript modules.',
      status: 'approved',
      sourceType: 'confluence',
      sourcePageId: '123456',
      sourceUrl: 'https://example.atlassian.net/wiki/spaces/ARCH/pages/123456',
      ownerAccountId: 'acc-1',
      createdAt: NOW,
      updatedAt: NOW,
    });

    expect(parsed.status).toBe('approved');
    expect(parsed.sourceType).toBe('confluence');
  });

  it('validates an ArchitectureConstraint with deterministic rulePattern', () => {
    const parsed = ArchitectureConstraintSchema.parse({
      id: 'con-1',
      decisionId: 'dec-1',
      statement: 'src/domain must not import @forge/api',
      category: 'boundary',
      severity: 'must',
      checkability: 'deterministic',
      rulePattern: {
        kind: 'forbidden_import',
        pattern: '@forge/api',
        targetPaths: ['src/domain/**'],
      },
      approvalStatus: 'approved',
      approvedBy: 'acc-1',
      approvedAt: NOW,
      createdAt: NOW,
      updatedAt: NOW,
    });

    expect(parsed.rulePattern?.kind).toBe('forbidden_import');
  });

  it('validates a TraceLink for Jira and Bitbucket PR', () => {
    const jiraLink = TraceLinkSchema.parse({
      id: 'link-1',
      decisionId: 'dec-1',
      targetType: 'jira_issue',
      externalId: 'DT-42',
      title: 'Implement pure verification engine',
      url: 'https://example.atlassian.net/browse/DT-42',
      linkedAt: NOW,
    });

    const prLink = TraceLinkSchema.parse({
      id: 'link-2',
      decisionId: 'dec-1',
      targetType: 'bitbucket_pr',
      externalId: '17',
      workspaceSlug: 'decisiontrace',
      repositorySlug: 'core',
      url: 'https://bitbucket.org/decisiontrace/core/pull-requests/17',
      linkedAt: NOW,
    });

    expect(jiraLink.targetType).toBe('jira_issue');
    expect(prLink.repositorySlug).toBe('core');
  });

  it('rejects EvidenceReference with inverted lineRange', () => {
    const result = EvidenceReferenceSchema.safeParse({
      id: 'ev-1',
      sourceType: 'bitbucket_pr_diff',
      sourceId: 'pr-17',
      sourceUrl: 'https://bitbucket.org/decisiontrace/core/pull-requests/17',
      filePath: 'src/domain/verify.ts',
      lineRange: { start: 20, end: 10 },
      excerpt: "import api from '@forge/api';",
      retrievedAt: NOW,
    });

    expect(result.success).toBe(false);
  });

  it('requires source-backed evidence on drift AuditFindings', () => {
    const missingEvidenceDrift = AuditFindingSchema.safeParse({
      id: 'find-1',
      auditRunId: 'run-1',
      decisionId: 'dec-1',
      constraintId: 'con-1',
      findingType: 'potential_drift',
      severity: 'high',
      confidence: 'deterministic',
      summary: 'Forbidden @forge/api import detected in domain module',
      rationale: 'Domain modules must remain Forge-independent.',
      requiresHumanReview: true,
      evidence: [],
      resolutionStatus: 'open',
      createdAt: NOW,
    });

    expect(missingEvidenceDrift.success).toBe(false);

    const validMissingTraceability = AuditFindingSchema.parse({
      id: 'find-2',
      auditRunId: 'run-1',
      decisionId: 'dec-1',
      findingType: 'missing_traceability',
      severity: 'medium',
      confidence: 'deterministic',
      summary: 'No Bitbucket PR linked to approved decision',
      rationale: 'Decision has approved constraints but zero linked pull requests.',
      requiresHumanReview: false,
      evidence: [],
      resolutionStatus: 'open',
      createdAt: NOW,
    });

    expect(validMissingTraceability.findingType).toBe('missing_traceability');
  });

  it('validates AuditRun and HumanReviewAction', () => {
    const run = AuditRunSchema.parse({
      id: 'run-1',
      decisionId: 'dec-1',
      status: 'completed',
      mode: 'deterministic_only',
      constraintIds: ['con-1'],
      traceLinkIds: ['link-1', 'link-2'],
      evidenceCount: 1,
      findingCount: 1,
      startedAt: NOW,
      completedAt: NOW,
    });

    const action = HumanReviewActionSchema.parse({
      id: 'rev-1',
      findingId: 'find-1',
      action: 'mark_false_positive',
      reviewerAccountId: 'acc-2',
      comment: 'Matched in test fixture only.',
      actedAt: NOW,
    });

    expect(run.status).toBe('completed');
    expect(action.action).toBe('mark_false_positive');
  });
});
