import { randomUUID } from 'node:crypto';
import {
  AuditRunSchema,
  evaluateDecisionDrift,
  type AuditFinding,
  type AuditRun,
  type EvidenceReference,
} from '../domain';
import {
  fetchBitbucketPrEvidence,
  type FetchBitbucketFn,
} from '../integrations/bitbucketAdapter';
import { IntegrationError } from '../integrations/errors';
import type {
  AuditSnapshot,
  DecisionTraceRepository,
  InstallationContext,
} from '../storage/repository';

export interface RunAuditDeps {
  repository: DecisionTraceRepository;
  requestBitbucket?: FetchBitbucketFn;
  now?: () => string;
  idGenerator?: () => string;
}

export interface RunAuditResult {
  auditRun: AuditRun;
  findings: AuditFinding[];
  bitbucketLimitations: string[];
  evidenceProvenance: Record<string, 'bitbucket_api' | 'manual_fallback'>;
}

const AUDIT_LOCK_TTL_MS = 30_000;

/**
 * Executes a deterministic architecture drift audit for an approved decision,
 * persisting the audit run, findings, and decision/evidence snapshots.
 */
export async function executeDecisionAudit(
  deps: RunAuditDeps,
  ctx: InstallationContext,
  decisionId: string,
): Promise<RunAuditResult> {
  const nowFn = deps.now ?? (() => new Date().toISOString());
  const idGen = deps.idGenerator ?? randomUUID;
  const lockId = idGen();

  const locked = await deps.repository.acquireAuditLock(
    ctx,
    decisionId,
    lockId,
    AUDIT_LOCK_TTL_MS,
  );
  if (!locked) {
    throw new IntegrationError(
      'BAD_INPUT',
      `An audit is already in progress for decision "${decisionId}"`,
      409,
    );
  }

  try {
    const decision = await deps.repository.getDecision(ctx, decisionId);
    if (!decision) {
      throw new IntegrationError('RESOURCE_NOT_FOUND', `Decision "${decisionId}" not found`, 404);
    }
    if (decision.status !== 'approved') {
      throw new IntegrationError(
        'BAD_INPUT',
        `Decision "${decisionId}" has status "${decision.status}"; only approved decisions can be audited`,
      );
    }

    const constraintsPage = await deps.repository.listConstraintsByDecision(ctx, decisionId, {
      limit: 100,
    });
    const traceLinksPage = await deps.repository.listTraceLinksByDecision(ctx, decisionId, {
      limit: 100,
    });
    const manualEvidencePage = await deps.repository.listManualEvidenceByDecision(
      ctx,
      decisionId,
      { limit: 100 },
    );

    const startedAt = nowFn();
    const auditRunId = `audit-${idGen()}`;
    const collectedEvidence: EvidenceReference[] = [];
    const evidenceProvenance: Record<string, 'bitbucket_api' | 'manual_fallback'> = {};
    const bitbucketLimitations: string[] = [];

    const prLinks = traceLinksPage.items.filter((link) => link.targetType === 'bitbucket_pr');
    const bearerToken =
      prLinks.length > 0 ? await deps.repository.getBitbucketToken(ctx) : null;
    for (const prLink of prLinks) {
      const bbResult = await fetchBitbucketPrEvidence(
        prLink.url,
        startedAt,
        deps.requestBitbucket,
        bearerToken ?? undefined,
      );
      for (const item of bbResult.evidence) {
        collectedEvidence.push(item);
        evidenceProvenance[item.id] = 'bitbucket_api';
      }
      if (!bbResult.available && bbResult.limitationReason) {
        bitbucketLimitations.push(`${prLink.url}: ${bbResult.limitationReason}`);
      }
    }

    for (const manualEntry of manualEvidencePage.items) {
      collectedEvidence.push(manualEntry.evidence);
      evidenceProvenance[manualEntry.evidence.id] = 'manual_fallback';
    }

    const driftResult = evaluateDecisionDrift({
      auditRunId,
      decision,
      constraints: constraintsPage.items,
      traceLinks: traceLinksPage.items,
      evidence: collectedEvidence,
      now: startedAt,
    });

    const completedAt = nowFn();
    const status: AuditRun['status'] =
      bitbucketLimitations.length > 0 ? 'completed_with_warnings' : 'completed';

    const auditRun = AuditRunSchema.parse({
      id: auditRunId,
      decisionId: decision.id,
      status,
      mode: 'deterministic_only',
      constraintIds: constraintsPage.items.map((c) => c.id),
      traceLinkIds: traceLinksPage.items.map((l) => l.id),
      evidenceCount: collectedEvidence.length,
      findingCount: driftResult.findings.length,
      startedAt,
      completedAt,
    });

    const snapshot: AuditSnapshot = {
      auditRun,
      decisionSnapshot: decision,
      constraintSnapshots: constraintsPage.items,
      traceLinkSnapshots: traceLinksPage.items,
      evidenceSnapshot: collectedEvidence,
      evidenceProvenance,
    };

    await deps.repository.saveAuditSnapshot(ctx, snapshot);
    for (const finding of driftResult.findings) {
      await deps.repository.saveFinding(ctx, finding);
    }

    return {
      auditRun,
      findings: driftResult.findings,
      bitbucketLimitations,
      evidenceProvenance,
    };
  } finally {
    await deps.repository.releaseAuditLock(ctx, decisionId, lockId);
  }
}
