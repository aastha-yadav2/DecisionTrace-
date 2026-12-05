import type {
  ArchitectureConstraint,
  ArchitectureDecision,
  AuditFinding,
  AuditRun,
  BitbucketAuthStatus,
  DashboardSummary,
  DecisionDetailData,
  GetAuditResult,
  HumanReviewAction,
  HumanReviewActionType,
  ImportConfluenceResult,
  JiraIssueSummary,
  RunAuditResult,
  TraceLink,
} from '../types/decisionTrace';

export type ResolverEnvelope<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string } };

export class ResolverClientError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ResolverClientError';
    this.code = code;
  }
}

export interface DecisionTraceClient {
  readonly isDemo: boolean;
  health(): Promise<{ status: 'ok'; service: string }>;
  listDecisions(input?: {
    limit?: number;
    cursor?: string;
  }): Promise<{ items: ArchitectureDecision[]; nextCursor?: string }>;
  getDecision(decisionId: string): Promise<DecisionDetailData>;
  saveDecision(input: {
    decision: ArchitectureDecision;
    constraints?: ArchitectureConstraint[];
  }): Promise<{ decision: ArchitectureDecision; constraints: ArchitectureConstraint[] }>;
  importConfluencePage(pageIdOrUrl: string): Promise<ImportConfluenceResult>;
  searchJiraIssues(query: string, maxResults?: number): Promise<JiraIssueSummary[]>;
  linkJiraIssue(input: {
    decisionId: string;
    issueKey: string;
    title?: string;
    url: string;
  }): Promise<TraceLink>;
  unlinkJiraIssue(decisionId: string, linkId: string): Promise<{ deleted: boolean }>;
  linkBitbucketPR(input: {
    decisionId: string;
    prUrl: string;
    title?: string;
    manualEvidence?: {
      filePath?: string;
      excerpt: string;
      note: string;
    };
  }): Promise<{ link: TraceLink; manualEvidenceSaved: boolean }>;
  runAudit(decisionId: string): Promise<RunAuditResult>;
  getAudit(auditRunId: string): Promise<GetAuditResult>;
  updateFindingStatus(input: {
    findingId: string;
    action: HumanReviewActionType;
    comment?: string;
  }): Promise<{ finding: AuditFinding; reviewAction: HumanReviewAction }>;
  getDashboardSummary(): Promise<DashboardSummary>;
  getBitbucketAuthStatus(): Promise<BitbucketAuthStatus>;
  saveBitbucketToken(token: string): Promise<BitbucketAuthStatus>;
  clearBitbucketToken(): Promise<BitbucketAuthStatus>;
}

export type InvokeFn = (functionKey: string, payload?: unknown) => Promise<unknown>;

const defaultInvoke: InvokeFn = async (functionKey, payload) => {
  const bridge = await import('@forge/bridge');
  return bridge.invoke(functionKey, payload as Record<string, unknown> | undefined);
};

function unwrapBody(raw: unknown): unknown {
  if (typeof raw === 'object' && raw !== null && 'body' in raw) {
    return (raw).body;
  }
  return raw;
}

function unwrapEnvelope(raw: unknown): unknown {
  const envelope = unwrapBody(raw) as ResolverEnvelope<unknown>;
  if (!envelope.ok) {
    throw new ResolverClientError(envelope.error.code, envelope.error.message);
  }
  return envelope.data;
}

/**
 * Live Forge bridge client backed by @forge/bridge invoke.
 */
export function createForgeBridgeClient(invokeFn: InvokeFn = defaultInvoke): DecisionTraceClient {
  return {
    isDemo: false,
    async health() {
      const res = await invokeFn('health');
      return unwrapBody(res) as { status: 'ok'; service: string };
    },
    async listDecisions(input) {
      const res = await invokeFn('listDecisions', input ?? {});
      return unwrapEnvelope(res) as { items: ArchitectureDecision[]; nextCursor?: string };
    },
    async getDecision(decisionId) {
      const res = await invokeFn('getDecision', { decisionId });
      return unwrapEnvelope(res) as DecisionDetailData;
    },
    async saveDecision(input) {
      const res = await invokeFn('saveDecision', input);
      return unwrapEnvelope(res) as {
        decision: ArchitectureDecision;
        constraints: ArchitectureConstraint[];
      };
    },
    async importConfluencePage(pageIdOrUrl) {
      const res = await invokeFn('importConfluencePage', { pageIdOrUrl });
      return unwrapEnvelope(res) as ImportConfluenceResult;
    },
    async searchJiraIssues(query, maxResults = 20) {
      const res = await invokeFn('searchJiraIssues', { query, maxResults });
      return unwrapEnvelope(res) as JiraIssueSummary[];
    },
    async linkJiraIssue(input) {
      const res = await invokeFn('linkJiraIssue', input);
      return unwrapEnvelope(res) as TraceLink;
    },
    async unlinkJiraIssue(decisionId, linkId) {
      const res = await invokeFn('unlinkJiraIssue', { decisionId, linkId });
      return unwrapEnvelope(res) as { deleted: boolean };
    },
    async linkBitbucketPR(input) {
      const res = await invokeFn('linkBitbucketPR', input);
      return unwrapEnvelope(res) as { link: TraceLink; manualEvidenceSaved: boolean };
    },
    async runAudit(decisionId) {
      const res = await invokeFn('runAudit', { decisionId });
      return unwrapEnvelope(res) as RunAuditResult;
    },
    async getAudit(auditRunId) {
      const res = await invokeFn('getAudit', { auditRunId });
      return unwrapEnvelope(res) as GetAuditResult;
    },
    async updateFindingStatus(input) {
      const res = await invokeFn('updateFindingStatus', input);
      return unwrapEnvelope(res) as { finding: AuditFinding; reviewAction: HumanReviewAction };
    },
    async getDashboardSummary() {
      const res = await invokeFn('getDashboardSummary', {});
      return unwrapEnvelope(res) as DashboardSummary;
    },
    async getBitbucketAuthStatus() {
      const res = await invokeFn('getBitbucketAuthStatus', {});
      return unwrapEnvelope(res) as BitbucketAuthStatus;
    },
    async saveBitbucketToken(token) {
      const res = await invokeFn('saveBitbucketToken', { token });
      return unwrapEnvelope(res) as BitbucketAuthStatus;
    },
    async clearBitbucketToken() {
      const res = await invokeFn('clearBitbucketToken', {});
      return unwrapEnvelope(res) as BitbucketAuthStatus;
    },
  };
}

/**
 * Isolated synthetic Demo Mode client. Never mixes demo records with live Atlassian data.
 */
export function createDemoClient(): DecisionTraceClient {
  const demoNow = '2026-12-04T14:00:00Z';
  let seq = 10;
  const nextId = (prefix: string) => {
    seq += 1;
    return `${prefix}-demo-${String(seq)}`;
  };

  const decisions = new Map<string, ArchitectureDecision>([
    [
      'demo-dec-1',
      {
        id: 'demo-dec-1',
        title: '[DEMO] ADR-001: Standardize on PostgreSQL for Primary Persistence',
        summary:
          'All backend services must use PostgreSQL as the primary relational store and avoid introducing MongoDB drivers.',
        status: 'approved',
        sourceType: 'confluence',
        sourcePageId: '900001',
        sourceUrl: 'https://demo.atlassian.net/wiki/spaces/ARCH/pages/900001',
        ownerAccountId: 'demo-architect',
        createdAt: demoNow,
        updatedAt: demoNow,
      },
    ],
    [
      'demo-dec-2',
      {
        id: 'demo-dec-2',
        title: '[DEMO] ADR-002: Isolate Domain Logic from Forge Runtime',
        summary:
          'Pure verification and parsing modules in src/domain must not import @forge/api or @forge/kvs.',
        status: 'approved',
        sourceType: 'manual',
        ownerAccountId: 'demo-architect',
        createdAt: demoNow,
        updatedAt: demoNow,
      },
    ],
  ]);

  const constraints = new Map<string, ArchitectureConstraint[]>([
    [
      'demo-dec-1',
      [
        {
          id: 'demo-con-1',
          decisionId: 'demo-dec-1',
          statement: 'Services must not import mongodb in persistence modules.',
          category: 'dependency',
          severity: 'must',
          checkability: 'deterministic',
          rulePattern: { kind: 'forbidden_import', pattern: 'mongodb' },
          approvalStatus: 'approved',
          approvedBy: 'demo-architect',
          approvedAt: demoNow,
          createdAt: demoNow,
          updatedAt: demoNow,
        },
      ],
    ],
    [
      'demo-dec-2',
      [
        {
          id: 'demo-con-2',
          decisionId: 'demo-dec-2',
          statement: 'Domain modules must not import @forge/api.',
          category: 'boundary',
          severity: 'must',
          checkability: 'deterministic',
          rulePattern: { kind: 'forbidden_import', pattern: '@forge/api' },
          approvalStatus: 'pending_review',
          createdAt: demoNow,
          updatedAt: demoNow,
        },
      ],
    ],
  ]);

  const traceLinks = new Map<string, TraceLink[]>([
    [
      'demo-dec-1',
      [
        {
          id: 'demo-link-1',
          decisionId: 'demo-dec-1',
          targetType: 'jira_issue',
          externalId: 'DEMO-42',
          title: '[DEMO] Migrate billing repository to PostgreSQL',
          url: 'https://demo.atlassian.net/browse/DEMO-42',
          linkedBy: 'demo-architect',
          linkedAt: demoNow,
        },
        {
          id: 'demo-link-2',
          decisionId: 'demo-dec-1',
          targetType: 'bitbucket_pr',
          externalId: '18',
          workspaceSlug: 'demo-ws',
          repositorySlug: 'billing-service',
          title: '[DEMO] Add analytics cache adapter',
          url: 'https://bitbucket.org/demo-ws/billing-service/pull-requests/18',
          linkedBy: 'demo-architect',
          linkedAt: demoNow,
        },
      ],
    ],
    ['demo-dec-2', []],
  ]);

  const initialFinding: AuditFinding = {
    id: 'demo-find-1',
    auditRunId: 'demo-audit-1',
    decisionId: 'demo-dec-1',
    constraintId: 'demo-con-1',
    findingType: 'confirmed_drift',
    severity: 'high',
    confidence: 'deterministic',
    summary: '[DEMO] Deterministic violation: Services must not import mongodb in persistence modules.',
    rationale: 'Rule "forbidden_import" (mongodb) matched 1 evidence item in PR #18.',
    requiresHumanReview: false,
    evidence: [
      {
        id: 'demo-ev-1',
        sourceType: 'bitbucket_pr_diff',
        sourceId: 'pr-18',
        sourceUrl: 'https://bitbucket.org/demo-ws/billing-service/pull-requests/18',
        filePath: 'src/persistence/analyticsRepo.ts',
        lineRange: { start: 1, end: 4 },
        excerpt: "[MANUAL EVIDENCE - Demo fixture] import { MongoClient } from 'mongodb';",
        retrievedAt: demoNow,
      },
    ],
    resolutionStatus: 'open',
    createdAt: demoNow,
  };

  const demoDecision1 = decisions.get('demo-dec-1');
  if (!demoDecision1) {
    throw new Error('Demo decision seed missing');
  }

  const audits = new Map<string, GetAuditResult>([
    [
      'demo-audit-1',
      {
        auditRun: {
          id: 'demo-audit-1',
          decisionId: 'demo-dec-1',
          status: 'completed_with_warnings',
          mode: 'deterministic_only',
          constraintIds: ['demo-con-1'],
          traceLinkIds: ['demo-link-1', 'demo-link-2'],
          evidenceCount: 1,
          findingCount: 1,
          startedAt: demoNow,
          completedAt: demoNow,
        },
        findings: [initialFinding],
        decisionSnapshot: demoDecision1,
        evidenceCount: 1,
        evidenceProvenance: { 'demo-ev-1': 'manual_fallback' },
      },
    ],
  ]);

  const findingsById = new Map<string, AuditFinding>([[initialFinding.id, initialFinding]]);
  let demoBitbucketAuth: BitbucketAuthStatus = { configured: false };

  return {
    isDemo: true,
    health: () => Promise.resolve({ status: 'ok', service: 'decisiontrace-demo-mode' }),
    listDecisions: () => Promise.resolve({ items: [...decisions.values()] }),
    getDecision: (decisionId) => {
      const decision = decisions.get(decisionId);
      if (!decision) {
        return Promise.reject(
          new ResolverClientError('RESOURCE_NOT_FOUND', `Decision "${decisionId}" not found`),
        );
      }
      const auditRuns = [...audits.values()]
        .map((a) => a.auditRun)
        .filter((run) => run.decisionId === decisionId);
      return Promise.resolve({
        decision,
        constraints: constraints.get(decisionId) ?? [],
        traceLinks: traceLinks.get(decisionId) ?? [],
        auditRuns,
      });
    },
    saveDecision: ({ decision, constraints: nextConstraints = [] }) => {
      decisions.set(decision.id, decision);
      if (nextConstraints.length > 0 || !constraints.has(decision.id)) {
        constraints.set(decision.id, nextConstraints);
      }
      if (!traceLinks.has(decision.id)) {
        traceLinks.set(decision.id, []);
      }
      return Promise.resolve({ decision, constraints: constraints.get(decision.id) ?? [] });
    },
    importConfluencePage: (pageIdOrUrl) => {
      const id = nextId('dec-conf');
      const now = new Date().toISOString();
      const decision: ArchitectureDecision = {
        id,
        title: `[DEMO] Imported Confluence ADR (${pageIdOrUrl})`,
        summary: 'Synthetic ADR imported in Demo Mode for constraint review.',
        status: 'approved',
        sourceType: 'confluence',
        sourcePageId: '999999',
        sourceUrl: 'https://demo.atlassian.net/wiki/spaces/ARCH/pages/999999',
        ownerAccountId: 'demo-architect',
        createdAt: now,
        updatedAt: now,
      };
      const candidateConstraint: ArchitectureConstraint = {
        id: nextId('con'),
        decisionId: id,
        statement: 'Services must not import legacy-xml-parser.',
        category: 'dependency',
        severity: 'must',
        checkability: 'deterministic',
        rulePattern: { kind: 'forbidden_import', pattern: 'legacy-xml-parser' },
        approvalStatus: 'pending_review',
        createdAt: now,
        updatedAt: now,
      };
      decisions.set(id, decision);
      constraints.set(id, [candidateConstraint]);
      traceLinks.set(id, []);
      return Promise.resolve({
        decision,
        constraints: [candidateConstraint],
        sourceExcerpt: `# ${decision.title}\nStatus: Accepted\n- Services must not import legacy-xml-parser.`,
        requiresConstraintApproval: true,
      });
    },
    searchJiraIssues: (query) => {
      const catalog: JiraIssueSummary[] = [
        {
          key: 'DEMO-42',
          summary: '[DEMO] Migrate billing repository to PostgreSQL',
          status: 'In Progress',
          project: 'DEMO',
          url: 'https://demo.atlassian.net/browse/DEMO-42',
        },
        {
          key: 'DEMO-88',
          summary: '[DEMO] Refactor domain boundary imports',
          status: 'To Do',
          project: 'DEMO',
          url: 'https://demo.atlassian.net/browse/DEMO-88',
        },
      ];
      const q = query.trim().toLowerCase();
      return Promise.resolve(
        q
          ? catalog.filter(
              (item) =>
                item.key.toLowerCase().includes(q) || item.summary.toLowerCase().includes(q),
            )
          : catalog,
      );
    },
    linkJiraIssue: (input) => {
      const list = traceLinks.get(input.decisionId) ?? [];
      if (
        list.some(
          (l) =>
            l.targetType === 'jira_issue' &&
            l.externalId.toUpperCase() === input.issueKey.toUpperCase(),
        )
      ) {
        return Promise.reject(
          new ResolverClientError(
            'BAD_INPUT',
            `Jira issue "${input.issueKey}" is already linked`,
          ),
        );
      }
      const link: TraceLink = {
        id: nextId('link-jira'),
        decisionId: input.decisionId,
        targetType: 'jira_issue',
        externalId: input.issueKey.toUpperCase(),
        ...(input.title ? { title: input.title } : {}),
        url: input.url,
        linkedBy: 'demo-architect',
        linkedAt: new Date().toISOString(),
      };
      traceLinks.set(input.decisionId, [...list, link]);
      return Promise.resolve(link);
    },
    unlinkJiraIssue: (decisionId, linkId) => {
      const list = traceLinks.get(decisionId) ?? [];
      const next = list.filter((l) => l.id !== linkId);
      traceLinks.set(decisionId, next);
      return Promise.resolve({ deleted: next.length !== list.length });
    },
    linkBitbucketPR: (input) => {
      const list = traceLinks.get(input.decisionId) ?? [];
      const link: TraceLink = {
        id: nextId('link-bb'),
        decisionId: input.decisionId,
        targetType: 'bitbucket_pr',
        externalId: '99',
        workspaceSlug: 'demo-ws',
        repositorySlug: 'demo-repo',
        ...(input.title ? { title: input.title } : {}),
        url: input.prUrl,
        linkedBy: 'demo-architect',
        linkedAt: new Date().toISOString(),
      };
      traceLinks.set(input.decisionId, [...list, link]);
      return Promise.resolve({ link, manualEvidenceSaved: Boolean(input.manualEvidence) });
    },
    runAudit: (decisionId) => {
      const decision = decisions.get(decisionId);
      if (!decision) {
        return Promise.reject(
          new ResolverClientError('RESOURCE_NOT_FOUND', `Decision "${decisionId}" not found`),
        );
      }
      const now = new Date().toISOString();
      const auditRunId = nextId('audit');
      const links = traceLinks.get(decisionId) ?? [];
      const decConstraints = constraints.get(decisionId) ?? [];
      const newFinding: AuditFinding = {
        id: nextId('find'),
        auditRunId,
        decisionId,
        findingType: links.length === 0 ? 'missing_traceability' : 'missing_evidence',
        severity: links.length === 0 ? 'medium' : 'low',
        confidence: 'deterministic',
        summary:
          links.length === 0
            ? `[DEMO] Approved decision "${decision.title}" has no linked Jira issue`
            : `[DEMO] Missing live PR diff evidence for "${decision.title}" (not a confirmed violation)`,
        rationale:
          links.length === 0
            ? 'Traceability requires at least one linked Jira issue.'
            : 'Demo Mode simulates missing Bitbucket diff without fabricating drift.',
        requiresHumanReview: links.length > 0,
        evidence: [],
        resolutionStatus: 'open',
        createdAt: now,
      };
      const auditRun: AuditRun = {
        id: auditRunId,
        decisionId,
        status: 'completed_with_warnings',
        mode: 'deterministic_only',
        constraintIds: decConstraints.map((c) => c.id),
        traceLinkIds: links.map((l) => l.id),
        evidenceCount: 0,
        findingCount: 1,
        startedAt: now,
        completedAt: now,
      };
      const snapshot: GetAuditResult = {
        auditRun,
        findings: [newFinding],
        decisionSnapshot: decision,
        evidenceCount: 0,
        evidenceProvenance: {},
      };
      audits.set(auditRunId, snapshot);
      findingsById.set(newFinding.id, newFinding);
      return Promise.resolve({
        auditRun,
        findings: [newFinding],
        bitbucketLimitations: ['Demo Mode: live Bitbucket API is not connected.'],
        evidenceProvenance: {},
      });
    },
    getAudit: (auditRunId) => {
      const snap = audits.get(auditRunId);
      if (!snap) {
        return Promise.reject(
          new ResolverClientError('RESOURCE_NOT_FOUND', `Audit "${auditRunId}" not found`),
        );
      }
      return Promise.resolve(snap);
    },
    updateFindingStatus: ({ findingId, action, comment }) => {
      const existing = findingsById.get(findingId);
      if (!existing) {
        return Promise.reject(
          new ResolverClientError('RESOURCE_NOT_FOUND', `Finding "${findingId}" not found`),
        );
      }
      const targetMap: Record<HumanReviewActionType, AuditFinding['resolutionStatus']> = {
        accept: 'accepted',
        resolve: 'resolved',
        mark_false_positive: 'false_positive',
        reopen: 'open',
      };
      const updated: AuditFinding = {
        ...existing,
        resolutionStatus: targetMap[action],
      };
      findingsById.set(findingId, updated);
      for (const audit of audits.values()) {
        audit.findings = audit.findings.map((f) => (f.id === findingId ? updated : f));
      }
      const reviewAction: HumanReviewAction = {
        id: nextId('rev'),
        findingId,
        action,
        reviewerAccountId: 'demo-architect',
        ...(comment ? { comment } : {}),
        actedAt: new Date().toISOString(),
      };
      return Promise.resolve({ finding: updated, reviewAction });
    },
    getDashboardSummary: () => {
      const allDecisions = [...decisions.values()];
      const allFindings = [...findingsById.values()];
      const openFindings = allFindings.filter((f) => f.resolutionStatus === 'open');
      return Promise.resolve({
        totalDecisions: allDecisions.length,
        approvedDecisions: allDecisions.filter((d) => d.status === 'approved').length,
        totalAuditRuns: audits.size,
        openFindings: openFindings.length,
        confirmedDriftCount: openFindings.filter((f) => f.findingType === 'confirmed_drift').length,
        potentialDriftCount: openFindings.filter((f) => f.findingType === 'potential_drift').length,
      });
    },
    getBitbucketAuthStatus: () => Promise.resolve(demoBitbucketAuth),
    saveBitbucketToken: (token) => {
      if (!token.trim()) {
        return Promise.reject(new ResolverClientError('VALIDATION_ERROR', 'Token is required'));
      }
      demoBitbucketAuth = {
        configured: true,
        updatedAt: new Date().toISOString(),
        updatedBy: 'demo-architect',
      };
      return Promise.resolve(demoBitbucketAuth);
    },
    clearBitbucketToken: () => {
      demoBitbucketAuth = { configured: false };
      return Promise.resolve(demoBitbucketAuth);
    },
  };
}
