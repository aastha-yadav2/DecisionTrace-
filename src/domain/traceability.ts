import { classifyFinding } from './findingClassifier';
import type { ArchitectureDecision, AuditFinding, TraceLink } from './schemas';

export interface ValidateTraceabilityInput {
  decision: ArchitectureDecision;
  traceLinks: readonly TraceLink[];
  auditRunId: string;
  now: string;
  findingIdPrefix?: string;
}

export interface TraceabilityValidationResult {
  eligible: boolean;
  jiraLinks: TraceLink[];
  prLinks: TraceLink[];
  findings: AuditFinding[];
}

/**
 * Only approved (accepted) architecture decisions are eligible for active drift evaluation.
 * Superseded, deprecated, and draft decisions must not be treated as active policies.
 */
export function isDecisionEligibleForAudit(decision: ArchitectureDecision): boolean {
  return decision.status === 'approved';
}

/**
 * Validates Jira issue and Bitbucket PR traceability for an ArchitectureDecision.
 */
export function validateTraceability(
  input: ValidateTraceabilityInput,
): TraceabilityValidationResult {
  const { decision, traceLinks, auditRunId, now } = input;
  const prefix = input.findingIdPrefix ?? `${auditRunId}-trace`;

  if (!isDecisionEligibleForAudit(decision)) {
    return {
      eligible: false,
      jiraLinks: [],
      prLinks: [],
      findings: [],
    };
  }

  const decisionLinks = traceLinks.filter((link) => link.decisionId === decision.id);
  const jiraLinks = decisionLinks.filter((link) => link.targetType === 'jira_issue');
  const prLinks = decisionLinks.filter((link) => link.targetType === 'bitbucket_pr');
  const findings: AuditFinding[] = [];

  if (jiraLinks.length === 0) {
    findings.push(
      classifyFinding({
        id: `${prefix}-no-jira`,
        auditRunId,
        decisionId: decision.id,
        signalKind: 'missing_traceability',
        summary: `Approved decision "${decision.title}" has no linked Jira issue`,
        rationale:
          'Active architecture decisions require at least one linked Jira issue to establish implementation traceability.',
        evidence: [],
        createdAt: now,
      }),
    );
    return {
      eligible: true,
      jiraLinks,
      prLinks,
      findings,
    };
  }

  if (prLinks.length === 0) {
    const issueIds = jiraLinks.map((link) => link.externalId).join(', ');
    findings.push(
      classifyFinding({
        id: `${prefix}-no-pr`,
        auditRunId,
        decisionId: decision.id,
        signalKind: 'missing_traceability',
        summary: `Linked Jira issue(s) (${issueIds}) have no linked Bitbucket PR`,
        rationale:
          'At least one linked Bitbucket pull request is required to evaluate code changes against the architecture decision.',
        evidence: [],
        createdAt: now,
      }),
    );
  }

  return {
    eligible: true,
    jiraLinks,
    prLinks,
    findings,
  };
}
