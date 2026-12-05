import { describe, expect, it } from 'vitest';
import {
  AdrParseError,
  EvidenceValidationError,
  InvalidReviewTransitionError,
  applyHumanReviewAction,
  canTransitionFinding,
  classifyFinding,
  evaluateDecisionDrift,
  normalizeDecisionStatus,
  parseAdrMarkdown,
  validateEvidenceList,
  type ArchitectureConstraint,
  type ArchitectureDecision,
  type AuditFinding,
  type EvidenceReference,
  type TraceLink,
} from '../index';

const TEST_NOW = '2026-12-04T12:00:00Z';

// Synthetic test fixture: ADR-001 PostgreSQL-only persistence policy
const SYNTHETIC_POSTGRES_ADR_MARKDOWN = `# ADR-001: Standardize on PostgreSQL for Primary Persistence

Status: Accepted

## Summary
All backend services must use PostgreSQL as the primary relational data store.

## Constraints
- Services must not import mongodb in backend persistence modules.
- Forbidden path: src/legacy-mongo/**
`;

function createTestTraceLinks(decisionId: string, includePr = true): TraceLink[] {
  const links: TraceLink[] = [
    {
      id: 'test-link-jira-1',
      decisionId,
      targetType: 'jira_issue',
      externalId: 'TEST-101',
      title: 'Synthetic Jira issue for persistence layer',
      url: 'https://test-fixture.atlassian.net/browse/TEST-101',
      linkedAt: TEST_NOW,
    },
  ];

  if (includePr) {
    links.push({
      id: 'test-link-pr-1',
      decisionId,
      targetType: 'bitbucket_pr',
      externalId: '42',
      workspaceSlug: 'test-workspace',
      repositorySlug: 'test-service',
      url: 'https://bitbucket.org/test-workspace/test-service/pull-requests/42',
      linkedAt: TEST_NOW,
    });
  }

  return links;
}

describe('Phase 2: ADR parsing and constraint normalization', () => {
  it('parses accepted ADR markdown and normalizes status and constraints', () => {
    const { decision, constraints } = parseAdrMarkdown({
      id: 'test-dec-pg',
      markdown: SYNTHETIC_POSTGRES_ADR_MARKDOWN,
      sourceType: 'confluence',
      sourcePageId: '999001',
      sourceUrl: 'https://test-fixture.atlassian.net/wiki/spaces/TEST/pages/999001',
      ownerAccountId: 'test-user-1',
      now: TEST_NOW,
    });

    expect(decision.status).toBe('approved');
    expect(constraints).toHaveLength(2);
    expect(constraints[0]?.checkability).toBe('deterministic');
    expect(constraints[0]?.rulePattern).toEqual({
      kind: 'forbidden_import',
      pattern: 'mongodb',
    });
    expect(constraints[0]?.approvalStatus).toBe('approved');
    expect(constraints[1]?.rulePattern).toEqual({
      kind: 'forbidden_path_pattern',
      pattern: 'src/legacy-mongo/**',
    });
  });

  it('normalizes status aliases and rejects unknown statuses', () => {
    expect(normalizeDecisionStatus('accepted')).toBe('approved');
    expect(normalizeDecisionStatus('Superseded')).toBe('superseded');
    expect(normalizeDecisionStatus('DEPRECATED')).toBe('deprecated');
    expect(() => normalizeDecisionStatus('unknown-state')).toThrow(AdrParseError);
  });
});

describe('Phase 2: Required drift, traceability, evidence, and review scenarios', () => {
  it('1. PostgreSQL decision + MongoDB client introduction produces confirmed_drift with evidence', () => {
    const { decision, constraints } = parseAdrMarkdown({
      id: 'test-dec-pg-1',
      markdown: SYNTHETIC_POSTGRES_ADR_MARKDOWN,
      sourceType: 'manual',
      now: TEST_NOW,
    });

    const mongoEvidence: EvidenceReference = {
      id: 'test-ev-mongo-1',
      sourceType: 'bitbucket_pr_diff',
      sourceId: 'pr-42',
      sourceUrl: 'https://bitbucket.org/test-workspace/test-service/pull-requests/42',
      filePath: 'src/db/client.ts',
      lineRange: { start: 1, end: 4 },
      excerpt: "import { MongoClient } from 'mongodb';",
      retrievedAt: TEST_NOW,
    };

    const result = evaluateDecisionDrift({
      auditRunId: 'test-run-1',
      decision,
      constraints,
      traceLinks: createTestTraceLinks(decision.id, true),
      evidence: [mongoEvidence],
      now: TEST_NOW,
    });

    expect(result.decisionEligible).toBe(true);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.findingType).toBe('confirmed_drift');
    expect(result.findings[0]?.severity).toBe('high');
    expect(result.findings[0]?.confidence).toBe('deterministic');
    expect(result.findings[0]?.evidence).toEqual([mongoEvidence]);
  });

  it('2. PostgreSQL decision + unrelated UI change produces zero drift findings', () => {
    const { decision, constraints } = parseAdrMarkdown({
      id: 'test-dec-pg-2',
      markdown: SYNTHETIC_POSTGRES_ADR_MARKDOWN,
      sourceType: 'manual',
      now: TEST_NOW,
    });

    const uiEvidence: EvidenceReference = {
      id: 'test-ev-ui-1',
      sourceType: 'bitbucket_pr_diff',
      sourceId: 'pr-43',
      sourceUrl: 'https://bitbucket.org/test-workspace/test-service/pull-requests/43',
      filePath: 'static/ui/Button.tsx',
      lineRange: { start: 10, end: 18 },
      excerpt: 'export function PrimaryButton() { return <button className="btn">Save</button>; }',
      retrievedAt: TEST_NOW,
    };

    const result = evaluateDecisionDrift({
      auditRunId: 'test-run-2',
      decision,
      constraints,
      traceLinks: createTestTraceLinks(decision.id, true),
      evidence: [uiEvidence],
      now: TEST_NOW,
    });

    expect(result.decisionEligible).toBe(true);
    expect(result.findings).toHaveLength(0);
  });

  it('3. Accepted ADR with no Jira issue produces missing_traceability finding', () => {
    const { decision, constraints } = parseAdrMarkdown({
      id: 'test-dec-no-jira',
      markdown: SYNTHETIC_POSTGRES_ADR_MARKDOWN,
      sourceType: 'confluence',
      now: TEST_NOW,
    });

    const result = evaluateDecisionDrift({
      auditRunId: 'test-run-3',
      decision,
      constraints,
      traceLinks: [],
      evidence: [],
      now: TEST_NOW,
    });

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.findingType).toBe('missing_traceability');
    expect(result.findings[0]?.summary).toContain('no linked Jira issue');
  });

  it('4. Jira issue with no linked PR produces missing_traceability finding', () => {
    const { decision, constraints } = parseAdrMarkdown({
      id: 'test-dec-no-pr',
      markdown: SYNTHETIC_POSTGRES_ADR_MARKDOWN,
      sourceType: 'confluence',
      now: TEST_NOW,
    });

    const result = evaluateDecisionDrift({
      auditRunId: 'test-run-4',
      decision,
      constraints,
      traceLinks: createTestTraceLinks(decision.id, false),
      evidence: [],
      now: TEST_NOW,
    });

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.findingType).toBe('missing_traceability');
    expect(result.findings[0]?.summary).toContain('TEST-101');
    expect(result.findings[0]?.summary).toContain('no linked Bitbucket PR');
  });

  it('5. Ambiguous database migration produces potential_drift requiring human review', () => {
    const decision: ArchitectureDecision = {
      id: 'test-dec-mig',
      title: 'Use PostgreSQL for persistence',
      summary: 'Primary storage must remain PostgreSQL.',
      status: 'approved',
      sourceType: 'manual',
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    };

    const storageConstraint: ArchitectureConstraint = {
      id: 'test-con-mig-1',
      decisionId: decision.id,
      statement: 'All schema migrations must target PostgreSQL only.',
      category: 'storage',
      severity: 'must',
      checkability: 'semantic',
      approvalStatus: 'approved',
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    };

    const migrationEvidence: EvidenceReference = {
      id: 'test-ev-mig-1',
      sourceType: 'bitbucket_pr_diff',
      sourceId: 'pr-44',
      sourceUrl: 'https://bitbucket.org/test-workspace/test-service/pull-requests/44',
      filePath: 'db/migrations/004_dual_write_adapter.sql',
      lineRange: { start: 1, end: 12 },
      excerpt: '-- Migration note: dual-write staging table before external sync',
      retrievedAt: TEST_NOW,
    };

    const result = evaluateDecisionDrift({
      auditRunId: 'test-run-5',
      decision,
      constraints: [storageConstraint],
      traceLinks: createTestTraceLinks(decision.id, true),
      evidence: [migrationEvidence],
      now: TEST_NOW,
    });

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.findingType).toBe('potential_drift');
    expect(result.findings[0]?.requiresHumanReview).toBe(true);
    expect(result.findings[0]?.evidence).toEqual([migrationEvidence]);
  });

  it('6. Evidence missing or invalid never produces confirmed_drift', () => {
    const { decision, constraints } = parseAdrMarkdown({
      id: 'test-dec-invalid-ev',
      markdown: SYNTHETIC_POSTGRES_ADR_MARKDOWN,
      sourceType: 'manual',
      now: TEST_NOW,
    });

    const invalidEvidenceCandidate = {
      id: 'test-ev-bad',
      sourceType: 'bitbucket_pr_diff',
      sourceId: 'pr-45',
      sourceUrl: 'not-a-valid-url',
      excerpt: '',
      retrievedAt: TEST_NOW,
    };

    const validation = validateEvidenceList([invalidEvidenceCandidate]);
    expect(validation.hasValidEvidence).toBe(false);
    expect(validation.invalidEntries).toHaveLength(1);

    const result = evaluateDecisionDrift({
      auditRunId: 'test-run-6',
      decision,
      constraints,
      traceLinks: createTestTraceLinks(decision.id, true),
      evidence: [invalidEvidenceCandidate],
      now: TEST_NOW,
    });

    expect(result.invalidEvidenceCount).toBe(1);
    expect(result.validEvidenceCount).toBe(0);
    expect(result.findings.some((f) => f.findingType === 'confirmed_drift')).toBe(false);
    expect(result.findings.every((f) => f.findingType === 'missing_evidence')).toBe(true);

    expect(() =>
      classifyFinding({
        id: 'test-bad-drift',
        auditRunId: 'test-run-6',
        decisionId: decision.id,
        signalKind: 'deterministic_violation',
        summary: 'Cannot confirm without evidence',
        rationale: 'Invariant check',
        evidence: [],
        createdAt: TEST_NOW,
      }),
    ).toThrow(EvidenceValidationError);
  });

  it('7. Duplicate finding prevention deduplicates identical findings across constraints or prior runs', () => {
    const decision: ArchitectureDecision = {
      id: 'test-dec-dup',
      title: 'Forbid MongoDB client',
      summary: 'No MongoDB imports.',
      status: 'approved',
      sourceType: 'manual',
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    };

    const constraint: ArchitectureConstraint = {
      id: 'test-con-dup-1',
      decisionId: decision.id,
      statement: 'Services must not import mongodb.',
      category: 'dependency',
      severity: 'must',
      checkability: 'deterministic',
      rulePattern: { kind: 'forbidden_import', pattern: 'mongodb' },
      approvalStatus: 'approved',
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    };

    const mongoEvidence: EvidenceReference = {
      id: 'test-ev-dup-1',
      sourceType: 'bitbucket_pr_diff',
      sourceId: 'pr-46',
      sourceUrl: 'https://bitbucket.org/test-workspace/test-service/pull-requests/46',
      filePath: 'src/repo.ts',
      lineRange: { start: 2, end: 2 },
      excerpt: "import { MongoClient } from 'mongodb';",
      retrievedAt: TEST_NOW,
    };

    const firstRun = evaluateDecisionDrift({
      auditRunId: 'test-run-7a',
      decision,
      constraints: [constraint],
      traceLinks: createTestTraceLinks(decision.id, true),
      evidence: [mongoEvidence],
      now: TEST_NOW,
    });

    expect(firstRun.findings).toHaveLength(1);

    const secondRun = evaluateDecisionDrift({
      auditRunId: 'test-run-7b',
      decision,
      constraints: [constraint],
      traceLinks: createTestTraceLinks(decision.id, true),
      evidence: [mongoEvidence],
      existingFindings: firstRun.findings,
      now: TEST_NOW,
    });

    expect(secondRun.findings).toHaveLength(0);
    expect(secondRun.deduplicatedCount).toBe(1);
  });

  it('8. Invalid human review transition throws InvalidReviewTransitionError', () => {
    const openFinding: AuditFinding = {
      id: 'test-find-rev-1',
      auditRunId: 'test-run-8',
      decisionId: 'test-dec-1',
      findingType: 'missing_traceability',
      severity: 'medium',
      confidence: 'deterministic',
      summary: 'Missing PR link',
      rationale: 'No PR linked',
      requiresHumanReview: false,
      evidence: [],
      resolutionStatus: 'open',
      createdAt: TEST_NOW,
    };

    expect(canTransitionFinding('open', 'reopen')).toBe(false);
    expect(() =>
      applyHumanReviewAction(openFinding, {
        id: 'test-act-invalid',
        findingId: openFinding.id,
        action: 'reopen',
        reviewerAccountId: 'test-reviewer-1',
        actedAt: TEST_NOW,
      }),
    ).toThrow(InvalidReviewTransitionError);
  });

  it('9. Valid review and resolution transitions update resolutionStatus cleanly', () => {
    const openFinding: AuditFinding = {
      id: 'test-find-rev-2',
      auditRunId: 'test-run-9',
      decisionId: 'test-dec-1',
      findingType: 'missing_traceability',
      severity: 'medium',
      confidence: 'deterministic',
      summary: 'Missing PR link',
      rationale: 'No PR linked',
      requiresHumanReview: false,
      evidence: [],
      resolutionStatus: 'open',
      createdAt: TEST_NOW,
    };

    const accepted = applyHumanReviewAction(openFinding, {
      id: 'test-act-1',
      findingId: openFinding.id,
      action: 'accept',
      reviewerAccountId: 'test-reviewer-1',
      comment: 'Acknowledged, PR in progress.',
      actedAt: TEST_NOW,
    });
    expect(accepted.finding.resolutionStatus).toBe('accepted');

    const resolved = applyHumanReviewAction(accepted.finding, {
      id: 'test-act-2',
      findingId: openFinding.id,
      action: 'resolve',
      reviewerAccountId: 'test-reviewer-1',
      actedAt: TEST_NOW,
    });
    expect(resolved.finding.resolutionStatus).toBe('resolved');

    const reopened = applyHumanReviewAction(resolved.finding, {
      id: 'test-act-3',
      findingId: openFinding.id,
      action: 'reopen',
      reviewerAccountId: 'test-reviewer-2',
      actedAt: TEST_NOW,
    });
    expect(reopened.finding.resolutionStatus).toBe('open');
  });

  it('10. Superseded and deprecated decisions are excluded from active drift evaluation', () => {
    const superseded = parseAdrMarkdown({
      id: 'test-dec-superseded',
      markdown: SYNTHETIC_POSTGRES_ADR_MARKDOWN.replace('Status: Accepted', 'Status: Superseded'),
      sourceType: 'confluence',
      now: TEST_NOW,
    });

    const deprecated = parseAdrMarkdown({
      id: 'test-dec-deprecated',
      markdown: SYNTHETIC_POSTGRES_ADR_MARKDOWN.replace('Status: Accepted', 'Status: Deprecated'),
      sourceType: 'confluence',
      now: TEST_NOW,
    });

    const mongoEvidence: EvidenceReference = {
      id: 'test-ev-inactive-1',
      sourceType: 'bitbucket_pr_diff',
      sourceId: 'pr-47',
      sourceUrl: 'https://bitbucket.org/test-workspace/test-service/pull-requests/47',
      filePath: 'src/db/client.ts',
      lineRange: { start: 1, end: 1 },
      excerpt: "import { MongoClient } from 'mongodb';",
      retrievedAt: TEST_NOW,
    };

    const supResult = evaluateDecisionDrift({
      auditRunId: 'test-run-10a',
      decision: superseded.decision,
      constraints: superseded.constraints,
      traceLinks: [],
      evidence: [mongoEvidence],
      now: TEST_NOW,
    });

    const depResult = evaluateDecisionDrift({
      auditRunId: 'test-run-10b',
      decision: deprecated.decision,
      constraints: deprecated.constraints,
      traceLinks: [],
      evidence: [mongoEvidence],
      now: TEST_NOW,
    });

    expect(supResult.decisionEligible).toBe(false);
    expect(supResult.findings).toHaveLength(0);
    expect(depResult.decisionEligible).toBe(false);
    expect(depResult.findings).toHaveLength(0);
  });

  it('11. Semantic PostgreSQL constraint + MongoDB fixture diff produces potential_drift with human_review (never confirmed_drift)', () => {
    const decision: ArchitectureDecision = {
      id: 'test-dec-semantic-pg',
      title: 'Use PostgreSQL as the Primary Database',
      summary: 'PostgreSQL is the approved primary database.',
      status: 'approved',
      sourceType: 'manual',
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    };

    const semanticConstraint: ArchitectureConstraint = {
      id: 'test-con-semantic-pg',
      decisionId: decision.id,
      statement: 'PostgreSQL must remain the primary persistence database.',
      category: 'storage',
      severity: 'must',
      checkability: 'semantic',
      approvalStatus: 'approved',
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    };

    const prEvidence: EvidenceReference[] = [
      {
        id: 'test-ev-meta-1',
        sourceType: 'bitbucket_pr_metadata',
        sourceId: 'pr-1',
        sourceUrl: 'https://bitbucket.org/test-ws/test-repo/pull-requests/1',
        excerpt: 'PR #1 (OPEN): Test potential MongoDB architecture drift',
        retrievedAt: TEST_NOW,
      },
      {
        id: 'test-ev-files-1',
        sourceType: 'bitbucket_pr_files',
        sourceId: 'pr-1',
        sourceUrl: 'https://bitbucket.org/test-ws/test-repo/pull-requests/1',
        excerpt: 'added: architecture-test-fixtures/mongodb-drift/MongoPersistenceAdapter.ts (+23/-0)',
        retrievedAt: TEST_NOW,
      },
      {
        id: 'test-ev-diff-1',
        sourceType: 'bitbucket_pr_diff',
        sourceId: 'pr-1',
        sourceUrl: 'https://bitbucket.org/test-ws/test-repo/pull-requests/1',
        filePath: 'architecture-test-fixtures/mongodb-drift/MongoPersistenceAdapter.ts',
        excerpt:
          'diff --git a/architecture-test-fixtures/mongodb-drift/MongoPersistenceAdapter.ts b/architecture-test-fixtures/mongodb-drift/MongoPersistenceAdapter.ts\n+import { MongoClient, Db } from "mongodb";\n+export class MongoPersistenceAdapter {',
        retrievedAt: TEST_NOW,
      },
    ];

    const result = evaluateDecisionDrift({
      auditRunId: 'test-run-11',
      decision,
      constraints: [semanticConstraint],
      traceLinks: createTestTraceLinks(decision.id, true),
      evidence: prEvidence,
      now: TEST_NOW,
    });

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.findingType).toBe('potential_drift');
    expect(result.findings[0]?.requiresHumanReview).toBe(true);
    expect(result.findings[0]?.evidence.length).toBeGreaterThanOrEqual(1);
    expect(result.findings.some((f) => f.findingType === 'confirmed_drift')).toBe(false);
  });
});
