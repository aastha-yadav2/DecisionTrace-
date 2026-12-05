import {
  EvidenceReferenceSchema,
  type AuditFinding,
  type EvidenceReference,
} from './schemas';

export interface InvalidEvidenceEntry {
  index: number;
  issues: string[];
}

export interface EvidenceValidationResult {
  validEvidence: EvidenceReference[];
  invalidEntries: InvalidEvidenceEntry[];
  hasValidEvidence: boolean;
}

export class EvidenceValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EvidenceValidationError';
  }
}

/**
 * Type guard that checks whether an unknown value satisfies EvidenceReferenceSchema.
 */
export function isValidEvidenceReference(value: unknown): value is EvidenceReference {
  return EvidenceReferenceSchema.safeParse(value).success;
}

/**
 * Validates an array of candidate evidence items without fabricating or mutating data.
 */
export function validateEvidenceList(candidates: readonly unknown[]): EvidenceValidationResult {
  const validEvidence: EvidenceReference[] = [];
  const invalidEntries: InvalidEvidenceEntry[] = [];

  for (const [index, candidate] of candidates.entries()) {
    const parsed = EvidenceReferenceSchema.safeParse(candidate);
    if (parsed.success) {
      validEvidence.push(parsed.data);
    } else {
      invalidEntries.push({
        index,
        issues: parsed.error.issues.map((issue) => {
          const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
          return `${path}${issue.message}`;
        }),
      });
    }
  }

  return {
    validEvidence,
    invalidEntries,
    hasValidEvidence: validEvidence.length > 0,
  };
}

/**
 * Enforces the invariant that drift findings must always be backed by at least
 * one validated EvidenceReference, and missing evidence never becomes confirmed drift.
 */
export function assertDriftHasEvidence(
  findingType: AuditFinding['findingType'],
  evidence: readonly EvidenceReference[],
): void {
  const isDrift = findingType === 'potential_drift' || findingType === 'confirmed_drift';
  if (isDrift && evidence.length === 0) {
    throw new EvidenceValidationError(
      `Finding of type "${findingType}" requires at least one validated EvidenceReference`,
    );
  }
}
