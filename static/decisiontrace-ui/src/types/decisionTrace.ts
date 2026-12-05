export type DecisionStatus = 'draft' | 'approved' | 'superseded' | 'deprecated';
export type DecisionSourceType = 'confluence' | 'manual';

export interface ArchitectureDecision {
  id: string;
  title: string;
  summary: string;
  status: DecisionStatus;
  sourceType: DecisionSourceType;
  sourcePageId?: string;
  sourceUrl?: string;
  ownerAccountId?: string;
  createdAt: string;
  updatedAt: string;
}

export type ConstraintCategory =
  | 'dependency'
  | 'boundary'
  | 'api_contract'
  | 'security'
  | 'storage'
  | 'observability'
  | 'other';

export type ConstraintSeverity = 'must' | 'should' | 'may';
export type ConstraintCheckability = 'deterministic' | 'semantic' | 'manual';
export type ConstraintApprovalStatus = 'pending_review' | 'approved' | 'rejected';

export interface ConstraintRulePattern {
  kind: 'forbidden_import' | 'required_path_pattern' | 'forbidden_path_pattern' | 'text_pattern';
  pattern: string;
  targetPaths?: string[];
}

export interface ArchitectureConstraint {
  id: string;
  decisionId: string;
  statement: string;
  category: ConstraintCategory;
  severity: ConstraintSeverity;
  checkability: ConstraintCheckability;
  rulePattern?: ConstraintRulePattern;
  approvalStatus: ConstraintApprovalStatus;
  approvedBy?: string;
  approvedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TraceLink {
  id: string;
  decisionId: string;
  targetType: 'jira_issue' | 'bitbucket_pr';
  externalId: string;
  title?: string;
  workspaceSlug?: string;
  repositorySlug?: string;
  url: string;
  linkedBy?: string;
  linkedAt: string;
}

export interface EvidenceReference {
  id: string;
  sourceType:
    | 'confluence_page'
    | 'jira_issue'
    | 'bitbucket_pr_metadata'
    | 'bitbucket_pr_files'
    | 'bitbucket_pr_diff';
  sourceId: string;
  sourceUrl: string;
  filePath?: string;
  lineRange?: { start: number; end: number };
  excerpt: string;
  retrievedAt: string;
}

export interface AuditRun {
  id: string;
  decisionId: string;
  status: 'queued' | 'running' | 'completed' | 'completed_with_warnings' | 'failed';
  mode: 'deterministic_only' | 'deterministic_and_semantic';
  constraintIds: string[];
  traceLinkIds: string[];
  evidenceCount: number;
  findingCount: number;
  startedAt: string;
  completedAt?: string;
  errorMessage?: string;
}

export type AuditFindingType =
  | 'missing_traceability'
  | 'missing_evidence'
  | 'potential_drift'
  | 'confirmed_drift'
  | 'aligned';

export type FindingSeverity = 'info' | 'low' | 'medium' | 'high' | 'critical';
export type FindingConfidence = 'deterministic' | 'high' | 'medium' | 'low';
export type FindingResolutionStatus = 'open' | 'accepted' | 'resolved' | 'false_positive';
export type HumanReviewActionType = 'accept' | 'resolve' | 'mark_false_positive' | 'reopen';

export interface AuditFinding {
  id: string;
  auditRunId: string;
  decisionId: string;
  constraintId?: string;
  findingType: AuditFindingType;
  severity: FindingSeverity;
  confidence: FindingConfidence;
  summary: string;
  rationale: string;
  requiresHumanReview: boolean;
  evidence: EvidenceReference[];
  resolutionStatus: FindingResolutionStatus;
  createdAt: string;
}

export interface HumanReviewAction {
  id: string;
  findingId: string;
  action: HumanReviewActionType;
  reviewerAccountId: string;
  comment?: string;
  actedAt: string;
}

export interface JiraIssueSummary {
  key: string;
  summary: string;
  status: string;
  project: string;
  url: string;
}

export interface DecisionDetailData {
  decision: ArchitectureDecision;
  constraints: ArchitectureConstraint[];
  traceLinks: TraceLink[];
  auditRuns: AuditRun[];
}

export interface ImportConfluenceResult {
  decision: ArchitectureDecision;
  constraints: ArchitectureConstraint[];
  sourceExcerpt: string;
  requiresConstraintApproval: true;
}

export interface RunAuditResult {
  auditRun: AuditRun;
  findings: AuditFinding[];
  bitbucketLimitations: string[];
  evidenceProvenance: Record<string, 'bitbucket_api' | 'manual_fallback'>;
}

export interface GetAuditResult {
  auditRun: AuditRun;
  findings: AuditFinding[];
  decisionSnapshot: ArchitectureDecision;
  evidenceCount: number;
  evidenceProvenance: Record<string, 'bitbucket_api' | 'manual_fallback'>;
}

export interface DashboardSummary {
  totalDecisions: number;
  approvedDecisions: number;
  totalAuditRuns: number;
  openFindings: number;
  confirmedDriftCount: number;
  potentialDriftCount: number;
}

export interface BitbucketAuthStatus {
  configured: boolean;
  updatedAt?: string;
  updatedBy?: string;
}
