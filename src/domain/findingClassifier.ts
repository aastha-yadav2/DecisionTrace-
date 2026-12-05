import { assertDriftHasEvidence } from './evidenceValidator';
import {
  AuditFindingSchema,
  type ArchitectureConstraint,
  type AuditFinding,
  type EvidenceReference,
} from './schemas';

type AuditFindingType = AuditFinding['findingType'];
type ConstraintSeverity = ArchitectureConstraint['severity'];
type FindingConfidence = AuditFinding['confidence'];
type FindingSeverity = AuditFinding['severity'];

export type FindingSignalKind =
  | 'deterministic_violation'
  | 'ambiguous_evidence'
  | 'missing_traceability'
  | 'missing_evidence'
  | 'aligned';

export interface ClassifyFindingInput {
  id: string;
  auditRunId: string;
  decisionId: string;
  constraint?: ArchitectureConstraint;
  signalKind: FindingSignalKind;
  summary: string;
  rationale: string;
  evidence: readonly EvidenceReference[];
  createdAt: string;
}

function mapConstraintSeverity(
  constraintSeverity: ConstraintSeverity | undefined,
  ambiguous: boolean,
): FindingSeverity {
  if (ambiguous) {
    return constraintSeverity === 'must' ? 'medium' : 'low';
  }
  switch (constraintSeverity) {
    case 'must':
      return 'high';
    case 'should':
      return 'medium';
    case 'may':
      return 'low';
    default:
      return 'medium';
  }
}

function resolveClassification(
  signalKind: FindingSignalKind,
  constraintSeverity: ConstraintSeverity | undefined,
): {
  findingType: AuditFindingType;
  severity: FindingSeverity;
  confidence: FindingConfidence;
  requiresHumanReview: boolean;
} {
  switch (signalKind) {
    case 'deterministic_violation':
      return {
        findingType: 'confirmed_drift',
        severity: mapConstraintSeverity(constraintSeverity, false),
        confidence: 'deterministic',
        requiresHumanReview: false,
      };
    case 'ambiguous_evidence':
      return {
        findingType: 'potential_drift',
        severity: mapConstraintSeverity(constraintSeverity, true),
        confidence: 'low',
        requiresHumanReview: true,
      };
    case 'missing_evidence':
      return {
        findingType: 'missing_evidence',
        severity: 'low',
        confidence: 'deterministic',
        requiresHumanReview: true,
      };
    case 'missing_traceability':
      return {
        findingType: 'missing_traceability',
        severity: 'medium',
        confidence: 'deterministic',
        requiresHumanReview: false,
      };
    case 'aligned':
      return {
        findingType: 'aligned',
        severity: 'info',
        confidence: 'deterministic',
        requiresHumanReview: false,
      };
  }
}

/**
 * Classifies a verification signal into a schema-validated AuditFinding, enforcing
 * that drift findings always reference validated evidence.
 */
export function classifyFinding(input: ClassifyFindingInput): AuditFinding {
  const classification = resolveClassification(input.signalKind, input.constraint?.severity);
  assertDriftHasEvidence(classification.findingType, input.evidence);

  return AuditFindingSchema.parse({
    id: input.id,
    auditRunId: input.auditRunId,
    decisionId: input.decisionId,
    ...(input.constraint !== undefined ? { constraintId: input.constraint.id } : {}),
    findingType: classification.findingType,
    severity: classification.severity,
    confidence: classification.confidence,
    summary: input.summary,
    rationale: input.rationale,
    requiresHumanReview: classification.requiresHumanReview,
    evidence: [...input.evidence],
    resolutionStatus: 'open',
    createdAt: input.createdAt,
  });
}
