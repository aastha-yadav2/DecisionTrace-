import { validateEvidenceList } from './evidenceValidator';
import { classifyFinding } from './findingClassifier';
import type {
  ArchitectureConstraint,
  ArchitectureDecision,
  AuditFinding,
  EvidenceReference,
  TraceLink,
} from './schemas';
import { isDecisionEligibleForAudit, validateTraceability } from './traceability';

export interface EvaluateDriftInput {
  auditRunId: string;
  decision: ArchitectureDecision;
  constraints: readonly ArchitectureConstraint[];
  traceLinks: readonly TraceLink[];
  evidence: readonly unknown[];
  existingFindings?: readonly AuditFinding[];
  now: string;
}

export interface EvaluateDriftResult {
  decisionEligible: boolean;
  skippedReason?: string;
  findings: AuditFinding[];
  validEvidenceCount: number;
  invalidEvidenceCount: number;
  deduplicatedCount: number;
}

/**
 * Safe glob-like path matcher supporting `*` and `**` without nested quantifiers (ReDoS-safe).
 */
function matchesPathPattern(filePath: string, pattern: string): boolean {
  const normalizedPath = filePath.replace(/\\/g, '/');
  const normalizedPattern = pattern.replace(/\\/g, '/');

  const escaped = normalizedPattern
    .split('**')
    .map((segment) =>
      segment
        .split('*')
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('[^/]*'),
    )
    .join('.*');

  const regex = new RegExp(`^${escaped}$`);
  return regex.test(normalizedPath);
}

function filterEvidenceForConstraint(
  evidence: readonly EvidenceReference[],
  targetPaths: readonly string[] | undefined,
): EvidenceReference[] {
  if (!targetPaths || targetPaths.length === 0) {
    return [...evidence];
  }

  return evidence.filter((item) => {
    if (!item.filePath) {
      return false;
    }
    const filePath = item.filePath;
    return targetPaths.some((pattern) => matchesPathPattern(filePath, pattern));
  });
}

function containsImportReference(excerpt: string, packageOrModule: string): boolean {
  const escaped = packageOrModule.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const importRegex = new RegExp(
    `(?:from\\s+['"]${escaped}(?:/[^'"]*)?['"]|require\\(\\s*['"]${escaped}(?:/[^'"]*)?['"]\\s*\\)|import\\s+['"]${escaped}(?:/[^'"]*)?['"]|"${escaped}"\\s*:)`,
  );
  return importRegex.test(excerpt);
}

const PERSISTENCE_TECH_FAMILIES: Record<string, readonly string[]> = {
  postgresql: ['postgresql', 'postgres', 'pg-pool', 'node-postgres'],
  mongodb: ['mongodb', 'mongoclient', 'mongoose'],
  mysql: ['mysql2', 'mysql', 'mariadb'],
  dynamodb: ['dynamodb', 'client-dynamodb'],
  cassandra: ['cassandra-driver', 'cassandra'],
  sqlite: ['sqlite3', 'better-sqlite3'],
  redis: ['ioredis', 'redis'],
};

function detectConstraintPersistenceFamilies(statement: string): string[] {
  const lower = statement.toLowerCase();
  return Object.entries(PERSISTENCE_TECH_FAMILIES)
    .filter(([, tokens]) => tokens.some((token) => new RegExp(`\\b${token}\\b`).test(lower)))
    .map(([family]) => family);
}

function isCompetingPersistenceEvidence(
  constraint: ArchitectureConstraint,
  item: EvidenceReference,
): boolean {
  const isStorageConstraint =
    constraint.category === 'storage' ||
    constraint.category === 'dependency' ||
    /\b(database|persistence|storage)\b/i.test(constraint.statement);
  if (!isStorageConstraint) {
    return false;
  }

  // Evaluate code/file evidence only, not PR title/metadata prose.
  if (item.sourceType !== 'bitbucket_pr_diff' && item.sourceType !== 'bitbucket_pr_files') {
    return false;
  }

  const declaredFamilies = detectConstraintPersistenceFamilies(constraint.statement);
  if (declaredFamilies.length === 0) {
    return false;
  }

  const haystack = `${item.filePath ?? ''}\n${item.excerpt}`.toLowerCase();
  return Object.entries(PERSISTENCE_TECH_FAMILIES).some(([family, tokens]) => {
    if (declaredFamilies.includes(family)) {
      return false;
    }
    return tokens.some((token) => new RegExp(`\\b${token}\\b`).test(haystack));
  });
}

function isAmbiguousDatabaseMigrationEvidence(
  constraint: ArchitectureConstraint,
  item: EvidenceReference,
): boolean {
  const isStorageConstraint =
    constraint.category === 'storage' || constraint.category === 'dependency';
  if (!isStorageConstraint) {
    return false;
  }

  const path = (item.filePath ?? '').toLowerCase();
  const excerpt = item.excerpt.toLowerCase();
  const touchesMigration =
    path.includes('migration') ||
    path.includes('migrate') ||
    /\bmigration\b|\balter table\b|\bschema\b|\bdual[- ]?write\b/.test(excerpt);

  return touchesMigration;
}

function buildFindingDedupeKey(finding: AuditFinding): string {
  const evidenceKeys = finding.evidence
    .map((ev) => `${ev.sourceId}:${ev.filePath ?? ''}:${ev.lineRange ? `${String(ev.lineRange.start)}-${String(ev.lineRange.end)}` : ''}`)
    .sort()
    .join('|');

  return [
    finding.decisionId,
    finding.constraintId ?? '_',
    finding.findingType,
    evidenceKeys,
  ].join('::');
}

/**
 * Evaluates an ArchitectureDecision and its constraints against traceability links and
 * validated evidence, producing deterministic, deduplicated AuditFindings.
 */
export function evaluateDecisionDrift(input: EvaluateDriftInput): EvaluateDriftResult {
  const { auditRunId, decision, constraints, traceLinks, evidence, now } = input;

  if (!isDecisionEligibleForAudit(decision)) {
    return {
      decisionEligible: false,
      skippedReason: `Decision status "${decision.status}" is not eligible for active drift evaluation`,
      findings: [],
      validEvidenceCount: 0,
      invalidEvidenceCount: 0,
      deduplicatedCount: 0,
    };
  }

  const evidenceValidation = validateEvidenceList(evidence);
  const validEvidence = evidenceValidation.validEvidence;

  const candidateFindings: AuditFinding[] = [];
  const traceabilityResult = validateTraceability({
    decision,
    traceLinks,
    auditRunId,
    now,
  });
  candidateFindings.push(...traceabilityResult.findings);

  const activeConstraints = constraints.filter(
    (c) => c.decisionId === decision.id && c.approvalStatus === 'approved',
  );

  let findingCounter = 0;
  const nextFindingId = (suffix: string): string => {
    findingCounter += 1;
    return `${auditRunId}-find-${String(findingCounter)}-${suffix}`;
  };

  for (const constraint of activeConstraints) {
    const scopedEvidence = filterEvidenceForConstraint(
      validEvidence,
      constraint.rulePattern?.targetPaths,
    );

    if (scopedEvidence.length === 0) {
      if (traceabilityResult.prLinks.length > 0) {
        candidateFindings.push(
          classifyFinding({
            id: nextFindingId('missing-ev'),
            auditRunId,
            decisionId: decision.id,
            constraint,
            signalKind: 'missing_evidence',
            summary: `No valid evidence available to verify constraint "${constraint.statement}"`,
            rationale:
              'Missing or invalid evidence cannot be treated as confirmed drift; retrieve or supply valid PR evidence.',
            evidence: [],
            createdAt: now,
          }),
        );
      }
      continue;
    }

    if (constraint.checkability === 'deterministic' && constraint.rulePattern) {
      const rule = constraint.rulePattern;
      let matchedEvidence: EvidenceReference[] = [];

      switch (rule.kind) {
        case 'forbidden_import':
          matchedEvidence = scopedEvidence.filter((item) =>
            containsImportReference(item.excerpt, rule.pattern),
          );
          break;
        case 'forbidden_path_pattern':
          matchedEvidence = scopedEvidence.filter(
            (item) => item.filePath !== undefined && matchesPathPattern(item.filePath, rule.pattern),
          );
          break;
        case 'required_path_pattern': {
          const hasRequired = scopedEvidence.some(
            (item) => item.filePath !== undefined && matchesPathPattern(item.filePath, rule.pattern),
          );
          if (!hasRequired) {
            matchedEvidence = scopedEvidence.slice(0, 1);
          }
          break;
        }
        case 'text_pattern':
          matchedEvidence = scopedEvidence.filter((item) => item.excerpt.includes(rule.pattern));
          break;
      }

      if (matchedEvidence.length > 0) {
        candidateFindings.push(
          classifyFinding({
            id: nextFindingId('drift'),
            auditRunId,
            decisionId: decision.id,
            constraint,
            signalKind: 'deterministic_violation',
            summary: `Deterministic violation of constraint: ${constraint.statement}`,
            rationale: `Rule "${rule.kind}" (${rule.pattern}) matched ${String(matchedEvidence.length)} evidence item(s).`,
            evidence: matchedEvidence,
            createdAt: now,
          }),
        );
        continue;
      }
    }

    const ambiguousEvidence = scopedEvidence.filter(
      (item) =>
        isAmbiguousDatabaseMigrationEvidence(constraint, item) ||
        isCompetingPersistenceEvidence(constraint, item),
    );

    if (ambiguousEvidence.length > 0) {
      candidateFindings.push(
        classifyFinding({
          id: nextFindingId('ambiguous'),
          auditRunId,
          decisionId: decision.id,
          constraint,
          signalKind: 'ambiguous_evidence',
          summary: `Potential architecture drift requires human review for "${constraint.statement}"`,
          rationale:
            'Observed PR evidence introduces migration/schema changes or a competing persistence technology without a deterministic rule violation; human review is required.',
          evidence: ambiguousEvidence,
          createdAt: now,
        }),
      );
    }
  }

  const seenKeys = new Set<string>(
    (input.existingFindings ?? []).map(buildFindingDedupeKey),
  );
  const findings: AuditFinding[] = [];
  let deduplicatedCount = 0;

  for (const finding of candidateFindings) {
    const key = buildFindingDedupeKey(finding);
    if (seenKeys.has(key)) {
      deduplicatedCount += 1;
      continue;
    }
    seenKeys.add(key);
    findings.push(finding);
  }

  return {
    decisionEligible: true,
    findings,
    validEvidenceCount: validEvidence.length,
    invalidEvidenceCount: evidenceValidation.invalidEntries.length,
    deduplicatedCount,
  };
}
