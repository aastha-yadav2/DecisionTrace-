import { z } from 'zod';

const nonEmptyString = z.string().trim().min(1);
const isoDateTime = z.iso.datetime({ offset: true });
const httpUrl = z.url();

export const DecisionStatusSchema = z.enum([
  'draft',
  'approved',
  'superseded',
  'deprecated',
]);

export const DecisionSourceTypeSchema = z.enum(['confluence', 'manual']);

export const ArchitectureDecisionSchema = z.object({
  id: nonEmptyString,
  title: nonEmptyString,
  summary: nonEmptyString,
  status: DecisionStatusSchema,
  sourceType: DecisionSourceTypeSchema,
  sourcePageId: nonEmptyString.optional(),
  sourceUrl: httpUrl.optional(),
  ownerAccountId: nonEmptyString.optional(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

export type ArchitectureDecision = z.infer<typeof ArchitectureDecisionSchema>;

export const ConstraintCategorySchema = z.enum([
  'dependency',
  'boundary',
  'api_contract',
  'security',
  'storage',
  'observability',
  'other',
]);

export const ConstraintSeveritySchema = z.enum(['must', 'should', 'may']);

export const ConstraintCheckabilitySchema = z.enum([
  'deterministic',
  'semantic',
  'manual',
]);

export const ConstraintApprovalStatusSchema = z.enum([
  'pending_review',
  'approved',
  'rejected',
]);

export const ConstraintRulePatternSchema = z.object({
  kind: z.enum([
    'forbidden_import',
    'required_path_pattern',
    'forbidden_path_pattern',
    'text_pattern',
  ]),
  pattern: nonEmptyString,
  targetPaths: z.array(nonEmptyString).optional(),
});

export const ArchitectureConstraintSchema = z.object({
  id: nonEmptyString,
  decisionId: nonEmptyString,
  statement: nonEmptyString,
  category: ConstraintCategorySchema,
  severity: ConstraintSeveritySchema,
  checkability: ConstraintCheckabilitySchema,
  rulePattern: ConstraintRulePatternSchema.optional(),
  approvalStatus: ConstraintApprovalStatusSchema,
  approvedBy: nonEmptyString.optional(),
  approvedAt: isoDateTime.optional(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

export type ArchitectureConstraint = z.infer<typeof ArchitectureConstraintSchema>;

export const TraceTargetTypeSchema = z.enum(['jira_issue', 'bitbucket_pr']);

export const TraceLinkSchema = z.object({
  id: nonEmptyString,
  decisionId: nonEmptyString,
  targetType: TraceTargetTypeSchema,
  externalId: nonEmptyString,
  title: nonEmptyString.optional(),
  workspaceSlug: nonEmptyString.optional(),
  repositorySlug: nonEmptyString.optional(),
  url: httpUrl,
  linkedBy: nonEmptyString.optional(),
  linkedAt: isoDateTime,
});

export type TraceLink = z.infer<typeof TraceLinkSchema>;

export const EvidenceSourceTypeSchema = z.enum([
  'confluence_page',
  'jira_issue',
  'bitbucket_pr_metadata',
  'bitbucket_pr_files',
  'bitbucket_pr_diff',
]);

export const LineRangeSchema = z
  .object({
    start: z.number().int().min(1),
    end: z.number().int().min(1),
  })
  .refine((range) => range.end >= range.start, {
    error: 'LineRange end must be greater than or equal to start',
  });

export const EvidenceReferenceSchema = z.object({
  id: nonEmptyString,
  sourceType: EvidenceSourceTypeSchema,
  sourceId: nonEmptyString,
  sourceUrl: httpUrl,
  filePath: nonEmptyString.optional(),
  lineRange: LineRangeSchema.optional(),
  excerpt: nonEmptyString,
  retrievedAt: isoDateTime,
});

export type EvidenceReference = z.infer<typeof EvidenceReferenceSchema>;

export const AuditRunStatusSchema = z.enum([
  'queued',
  'running',
  'completed',
  'completed_with_warnings',
  'failed',
]);

export const AuditRunModeSchema = z.enum([
  'deterministic_only',
  'deterministic_and_semantic',
]);

export const AuditRunSchema = z.object({
  id: nonEmptyString,
  decisionId: nonEmptyString,
  status: AuditRunStatusSchema,
  mode: AuditRunModeSchema,
  constraintIds: z.array(nonEmptyString),
  traceLinkIds: z.array(nonEmptyString),
  evidenceCount: z.number().int().min(0),
  findingCount: z.number().int().min(0),
  startedAt: isoDateTime,
  completedAt: isoDateTime.optional(),
  errorMessage: nonEmptyString.optional(),
});

export type AuditRun = z.infer<typeof AuditRunSchema>;

export const AuditFindingTypeSchema = z.enum([
  'missing_traceability',
  'missing_evidence',
  'potential_drift',
  'confirmed_drift',
  'aligned',
]);

export const FindingSeveritySchema = z.enum([
  'info',
  'low',
  'medium',
  'high',
  'critical',
]);

export const FindingConfidenceSchema = z.enum([
  'deterministic',
  'high',
  'medium',
  'low',
]);

export const FindingResolutionStatusSchema = z.enum([
  'open',
  'accepted',
  'resolved',
  'false_positive',
]);

export const AuditFindingSchema = z
  .object({
    id: nonEmptyString,
    auditRunId: nonEmptyString,
    decisionId: nonEmptyString,
    constraintId: nonEmptyString.optional(),
    findingType: AuditFindingTypeSchema,
    severity: FindingSeveritySchema,
    confidence: FindingConfidenceSchema,
    summary: nonEmptyString,
    rationale: nonEmptyString,
    requiresHumanReview: z.boolean(),
    evidence: z.array(EvidenceReferenceSchema),
    resolutionStatus: FindingResolutionStatusSchema,
    createdAt: isoDateTime,
  })
  .superRefine((finding, ctx) => {
    const isDrift =
      finding.findingType === 'potential_drift' ||
      finding.findingType === 'confirmed_drift';

    if (isDrift && finding.evidence.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['evidence'],
        message: 'Drift findings must include at least one source-backed EvidenceReference',
      });
    }
  });

export type AuditFinding = z.infer<typeof AuditFindingSchema>;

export const HumanReviewActionTypeSchema = z.enum([
  'accept',
  'resolve',
  'mark_false_positive',
  'reopen',
]);

export const HumanReviewActionSchema = z.object({
  id: nonEmptyString,
  findingId: nonEmptyString,
  action: HumanReviewActionTypeSchema,
  reviewerAccountId: nonEmptyString,
  comment: nonEmptyString.optional(),
  actedAt: isoDateTime,
});

export type HumanReviewAction = z.infer<typeof HumanReviewActionSchema>;
