import type {
  ArchitectureConstraint,
  ArchitectureDecision,
  AuditFinding,
  AuditRun,
  EvidenceReference,
  HumanReviewAction,
  TraceLink,
} from '../domain';

export interface InstallationContext {
  installationId: string;
  accountId: string;
}

export interface PageRequest {
  limit?: number;
  cursor?: string;
}

export interface PageResult<T> {
  items: T[];
  nextCursor?: string;
}

export interface ManualEvidenceEntry {
  decisionId: string;
  traceLinkId: string;
  provenance: 'manual_fallback';
  note: string;
  evidence: EvidenceReference;
  createdBy: string;
  createdAt: string;
}

export interface AuditSnapshot {
  auditRun: AuditRun;
  decisionSnapshot: ArchitectureDecision;
  constraintSnapshots: ArchitectureConstraint[];
  traceLinkSnapshots: TraceLink[];
  evidenceSnapshot: EvidenceReference[];
  evidenceProvenance: Record<string, 'bitbucket_api' | 'manual_fallback'>;
}

export interface AuditLock {
  decisionId: string;
  lockId: string;
  acquiredAt: string;
  expiresAt: string;
}

export interface BitbucketAuthStatus {
  configured: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

export interface DecisionTraceRepository {
  listDecisions(ctx: InstallationContext, page?: PageRequest): Promise<PageResult<ArchitectureDecision>>;
  getDecision(ctx: InstallationContext, decisionId: string): Promise<ArchitectureDecision | null>;
  saveDecision(ctx: InstallationContext, decision: ArchitectureDecision): Promise<void>;

  listConstraintsByDecision(
    ctx: InstallationContext,
    decisionId: string,
    page?: PageRequest,
  ): Promise<PageResult<ArchitectureConstraint>>;
  saveConstraint(ctx: InstallationContext, constraint: ArchitectureConstraint): Promise<void>;

  listTraceLinksByDecision(
    ctx: InstallationContext,
    decisionId: string,
    page?: PageRequest,
  ): Promise<PageResult<TraceLink>>;
  saveTraceLink(ctx: InstallationContext, link: TraceLink): Promise<void>;
  deleteTraceLink(ctx: InstallationContext, decisionId: string, linkId: string): Promise<boolean>;

  listManualEvidenceByDecision(
    ctx: InstallationContext,
    decisionId: string,
    page?: PageRequest,
  ): Promise<PageResult<ManualEvidenceEntry>>;
  saveManualEvidence(ctx: InstallationContext, entry: ManualEvidenceEntry): Promise<void>;

  listAuditRunsByDecision(
    ctx: InstallationContext,
    decisionId: string,
    page?: PageRequest,
  ): Promise<PageResult<AuditRun>>;
  listAllAuditRuns(ctx: InstallationContext, page?: PageRequest): Promise<PageResult<AuditRun>>;
  getAuditSnapshot(ctx: InstallationContext, auditRunId: string): Promise<AuditSnapshot | null>;
  saveAuditSnapshot(ctx: InstallationContext, snapshot: AuditSnapshot): Promise<void>;

  listFindingsByAudit(
    ctx: InstallationContext,
    auditRunId: string,
    page?: PageRequest,
  ): Promise<PageResult<AuditFinding>>;
  listAllFindings(ctx: InstallationContext, page?: PageRequest): Promise<PageResult<AuditFinding>>;
  getFinding(ctx: InstallationContext, findingId: string): Promise<AuditFinding | null>;
  saveFinding(ctx: InstallationContext, finding: AuditFinding): Promise<void>;

  listReviewActionsByFinding(
    ctx: InstallationContext,
    findingId: string,
    page?: PageRequest,
  ): Promise<PageResult<HumanReviewAction>>;
  saveReviewAction(ctx: InstallationContext, action: HumanReviewAction): Promise<void>;

  acquireAuditLock(ctx: InstallationContext, decisionId: string, lockId: string, ttlMs: number): Promise<boolean>;
  releaseAuditLock(ctx: InstallationContext, decisionId: string, lockId: string): Promise<void>;

  getBitbucketAuthStatus(ctx: InstallationContext): Promise<BitbucketAuthStatus>;
  getBitbucketToken(ctx: InstallationContext): Promise<string | null>;
  setBitbucketToken(ctx: InstallationContext, token: string, updatedAt: string): Promise<void>;
  deleteBitbucketToken(ctx: InstallationContext): Promise<void>;
}
