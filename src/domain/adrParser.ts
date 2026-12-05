import {
  ArchitectureConstraintSchema,
  ArchitectureDecisionSchema,
  type ArchitectureConstraint,
  type ArchitectureDecision,
} from './schemas';

type ConstraintCategory = ArchitectureConstraint['category'];
type ConstraintCheckability = ArchitectureConstraint['checkability'];
type ConstraintRulePattern = NonNullable<ArchitectureConstraint['rulePattern']>;
type ConstraintSeverity = ArchitectureConstraint['severity'];
type DecisionSourceType = ArchitectureDecision['sourceType'];
type DecisionStatus = ArchitectureDecision['status'];

export class AdrParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AdrParseError';
  }
}

export interface ParseAdrInput {
  id: string;
  markdown: string;
  sourceType: DecisionSourceType;
  sourcePageId?: string;
  sourceUrl?: string;
  ownerAccountId?: string;
  now: string;
  constraintIdPrefix?: string;
}

export interface ParsedAdrResult {
  decision: ArchitectureDecision;
  constraints: ArchitectureConstraint[];
}

const STATUS_ALIASES: Record<string, DecisionStatus> = {
  draft: 'draft',
  proposed: 'draft',
  accepted: 'approved',
  approved: 'approved',
  superseded: 'superseded',
  deprecated: 'deprecated',
  rejected: 'deprecated',
};

/**
 * Normalizes raw ADR status strings into the canonical DecisionStatus enum.
 */
export function normalizeDecisionStatus(rawStatus: string): DecisionStatus {
  const normalized = rawStatus.trim().toLowerCase();
  const mapped = STATUS_ALIASES[normalized];
  if (!mapped) {
    throw new AdrParseError(`Unsupported ADR status: "${rawStatus}"`);
  }
  return mapped;
}

/**
 * Normalizes a raw constraint bullet or line into a clean, canonical statement.
 */
export function normalizeConstraintStatement(rawStatement: string): string {
  return rawStatement
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function inferSeverity(statement: string): ConstraintSeverity {
  const lower = statement.toLowerCase();
  if (/\b(must not|must|shall not|shall|forbidden|prohibited|required|never)\b/.test(lower)) {
    return 'must';
  }
  if (/\b(should not|should|recommended|prefer)\b/.test(lower)) {
    return 'should';
  }
  return 'may';
}

function inferCategory(statement: string): ConstraintCategory {
  const lower = statement.toLowerCase();
  if (/\b(import|dependency|package|driver|client|sdk|library|mongodb|postgres|postgresql)\b/.test(lower)) {
    return 'dependency';
  }
  if (/\b(boundary|layer|module|domain|forge)\b/.test(lower)) {
    return 'boundary';
  }
  if (/\b(api|endpoint|contract|schema|rest|graphql)\b/.test(lower)) {
    return 'api_contract';
  }
  if (/\b(auth|token|secret|security|permission|encrypt|xss|csrf)\b/.test(lower)) {
    return 'security';
  }
  if (/\b(database|storage|kvs|postgres|postgresql|mysql|mongodb|redis|migration)\b/.test(lower)) {
    return 'storage';
  }
  if (/\b(log|metric|trace|telemetry|observability|audit)\b/.test(lower)) {
    return 'observability';
  }
  return 'other';
}

function inferRulePattern(statement: string): ConstraintRulePattern | undefined {
  const forbiddenImportMatch = statement.match(
    /(?:must not import|cannot import|do not import|forbid(?:den)? import[:\s]+)\s*[`"']?([@\w./-]+)[`"']?/i,
  );
  if (forbiddenImportMatch?.[1]) {
    return {
      kind: 'forbidden_import',
      pattern: forbiddenImportMatch[1].trim(),
    };
  }

  const forbiddenPathMatch = statement.match(
    /(?:forbidden path|must not touch|no files matching)[:\s]+[`"']?([^\s`"']+)[`"']?/i,
  );
  if (forbiddenPathMatch?.[1]) {
    return {
      kind: 'forbidden_path_pattern',
      pattern: forbiddenPathMatch[1].trim(),
    };
  }

  const requiredPathMatch = statement.match(
    /(?:required path|must include path)[:\s]+[`"']?([^\s`"']+)[`"']?/i,
  );
  if (requiredPathMatch?.[1]) {
    return {
      kind: 'required_path_pattern',
      pattern: requiredPathMatch[1].trim(),
    };
  }

  return undefined;
}

function inferCheckability(
  statement: string,
  rulePattern: ConstraintRulePattern | undefined,
): ConstraintCheckability {
  if (rulePattern) {
    return 'deterministic';
  }
  if (/\b(manual|review|human|team|process)\b/i.test(statement)) {
    return 'manual';
  }
  return 'semantic';
}

function extractTitle(lines: readonly string[]): string {
  for (const line of lines) {
    const match = line.match(/^#\s+(.+)$/);
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  throw new AdrParseError('ADR markdown must include a top-level "# Title" heading');
}

function extractStatus(lines: readonly string[]): DecisionStatus {
  for (const line of lines) {
    const match = line.match(/^(?:\*\*)?Status(?:\*\*)?:\s*(.+)$/i);
    if (match?.[1]) {
      return normalizeDecisionStatus(match[1]);
    }
  }
  return 'draft';
}

function extractSections(lines: readonly string[]): Map<string, string[]> {
  const sections = new Map<string, string[]>();
  let currentSection = '_preamble';
  sections.set(currentSection, []);

  for (const line of lines) {
    const headingMatch = line.match(/^##\s+(.+)$/);
    if (headingMatch?.[1]) {
      currentSection = headingMatch[1].trim().toLowerCase();
      if (!sections.has(currentSection)) {
        sections.set(currentSection, []);
      }
      continue;
    }
    sections.get(currentSection)?.push(line);
  }

  return sections;
}

function extractSummary(sections: Map<string, string[]>): string {
  const candidateKeys = ['summary', 'decision', 'context'];
  for (const key of candidateKeys) {
    const content = sections
      .get(key)
      ?.map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'))
      .join(' ');
    if (content && content.length > 0) {
      return content;
    }
  }

  const preamble = sections
    .get('_preamble')
    ?.map((line) => line.trim())
    .filter(
      (line) =>
        line.length > 0 &&
        !line.startsWith('#') &&
        !/^(?:\*\*)?Status(?:\*\*)?:/i.test(line),
    )
    .join(' ');

  if (preamble && preamble.length > 0) {
    return preamble;
  }

  throw new AdrParseError('ADR markdown must include a Summary, Decision, or Context section');
}

function extractConstraintLines(sections: Map<string, string[]>): string[] {
  const constraintLines = sections.get('constraints') ?? [];
  return constraintLines
    .filter((line) => /^\s*(?:[-*+]|\d+[.)])\s+/.test(line))
    .map(normalizeConstraintStatement)
    .filter((statement) => statement.length > 0);
}

/**
 * Parses an ADR markdown document into a canonical ArchitectureDecision and normalized
 * ArchitectureConstraint records.
 */
export function parseAdrMarkdown(input: ParseAdrInput): ParsedAdrResult {
  const lines = input.markdown.split(/\r?\n/);
  const title = extractTitle(lines);
  const status = extractStatus(lines);
  const sections = extractSections(lines);
  const summary = extractSummary(sections);
  const rawConstraints = extractConstraintLines(sections);

  const decision = ArchitectureDecisionSchema.parse({
    id: input.id,
    title,
    summary,
    status,
    sourceType: input.sourceType,
    ...(input.sourcePageId !== undefined ? { sourcePageId: input.sourcePageId } : {}),
    ...(input.sourceUrl !== undefined ? { sourceUrl: input.sourceUrl } : {}),
    ...(input.ownerAccountId !== undefined ? { ownerAccountId: input.ownerAccountId } : {}),
    createdAt: input.now,
    updatedAt: input.now,
  });

  const prefix = input.constraintIdPrefix ?? `${decision.id}-con`;
  const seenStatements = new Set<string>();
  const constraints: ArchitectureConstraint[] = [];

  for (const statement of rawConstraints) {
    const dedupeKey = statement.toLowerCase();
    if (seenStatements.has(dedupeKey)) {
      continue;
    }
    seenStatements.add(dedupeKey);

    const rulePattern = inferRulePattern(statement);
    const checkability = inferCheckability(statement, rulePattern);
    const category = inferCategory(statement);
    const severity = inferSeverity(statement);
    const approvalStatus = decision.status === 'approved' ? 'approved' : 'pending_review';

    const constraint = ArchitectureConstraintSchema.parse({
      id: `${prefix}-${String(constraints.length + 1)}`,
      decisionId: decision.id,
      statement,
      category,
      severity,
      checkability,
      ...(rulePattern !== undefined ? { rulePattern } : {}),
      approvalStatus,
      ...(approvalStatus === 'approved' && input.ownerAccountId !== undefined
        ? { approvedBy: input.ownerAccountId, approvedAt: input.now }
        : {}),
      createdAt: input.now,
      updatedAt: input.now,
    });

    constraints.push(constraint);
  }

  return { decision, constraints };
}
