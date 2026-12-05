import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ResolverClientError,
  createDemoClient,
  createForgeBridgeClient,
  type DecisionTraceClient,
} from './api/decisionTraceClient';
import { AuditHistory } from './components/screens/AuditHistory';
import { AuditResults } from './components/screens/AuditResults';
import { DecisionDetail } from './components/screens/DecisionDetail';
import { DecisionRegistry } from './components/screens/DecisionRegistry';
import { OverviewDashboard } from './components/screens/OverviewDashboard';
import { AlertBanner, Badge, Button } from './components/ui/Primitives';
import type {
  ArchitectureConstraint,
  ArchitectureDecision,
  AuditRun,
  BitbucketAuthStatus,
  ConstraintApprovalStatus,
  DashboardSummary,
  DecisionDetailData,
  DecisionStatus,
  GetAuditResult,
  HumanReviewActionType,
  JiraIssueSummary,
  TraceLink,
} from './types/decisionTrace';

type ScreenId = 'overview' | 'registry' | 'detail' | 'audit' | 'history';

interface FeedbackState {
  tone: 'info' | 'success' | 'warning' | 'error';
  title?: string;
  message: string;
}

const NAV_ITEMS: Array<{ id: ScreenId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'registry', label: 'Decision Registry' },
  { id: 'detail', label: 'Decision Detail' },
  { id: 'audit', label: 'Audit Results' },
  { id: 'history', label: 'Audit History' },
];

function formatError(err: unknown): string {
  if (err instanceof ResolverClientError) {
    return `[${err.code}] ${err.message}`;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Unexpected error communicating with DecisionTrace';
}

export function App() {
  const [useDemoMode, setUseDemoMode] = useState(false);
  const client: DecisionTraceClient = useMemo(
    () => (useDemoMode ? createDemoClient() : createForgeBridgeClient()),
    [useDemoMode],
  );

  const [activeScreen, setActiveScreen] = useState<ScreenId>('overview');
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [bridgeStatus, setBridgeStatus] = useState({
    connected: false,
    detail: 'Checking Forge resolver...',
  });

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [bitbucketAuthStatus, setBitbucketAuthStatus] = useState<BitbucketAuthStatus | null>(null);
  const [decisions, setDecisions] = useState<ArchitectureDecision[]>([]);
  const [traceLinksByDecision, setTraceLinksByDecision] = useState<Record<string, TraceLink[]>>(
    {},
  );
  const [auditsByDecision, setAuditsByDecision] = useState<Record<string, AuditRun[]>>({});

  const [selectedDecisionId, setSelectedDecisionId] = useState<string | null>(null);
  const [decisionDetail, setDecisionDetail] = useState<DecisionDetailData | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [selectedAuditId, setSelectedAuditId] = useState<string | null>(null);
  const [auditResult, setAuditResult] = useState<GetAuditResult | null>(null);
  const [auditLimitations, setAuditLimitations] = useState<string[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  const refreshOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const health = await client.health();
      setBridgeStatus({
        connected: !client.isDemo,
        detail: client.isDemo
          ? 'Synthetic Demo Mode active — isolated from live Atlassian data.'
          : `Connected to ${health.service} (${health.status}).`,
      });

      const [nextSummary, listPage, nextBbAuth] = await Promise.all([
        client.getDashboardSummary(),
        client.listDecisions({ limit: 50 }),
        client.getBitbucketAuthStatus(),
      ]);
      setSummary(nextSummary);
      setDecisions(listPage.items);
      setBitbucketAuthStatus(nextBbAuth);

      const details = await Promise.all(
        listPage.items.slice(0, 20).map((d) => client.getDecision(d.id).catch(() => null)),
      );
      const nextLinks: Record<string, TraceLink[]> = {};
      const nextAudits: Record<string, AuditRun[]> = {};
      for (const detail of details) {
        if (!detail) continue;
        nextLinks[detail.decision.id] = detail.traceLinks;
        nextAudits[detail.decision.id] = detail.auditRuns;
      }
      setTraceLinksByDecision(nextLinks);
      setAuditsByDecision(nextAudits);
    } catch (err) {
      setBridgeStatus({
        connected: false,
        detail: `Forge bridge unavailable: ${formatError(err)}. Switch to Demo Mode to explore synthetic data.`,
      });
      setSummary(null);
      setDecisions([]);
    } finally {
      setLoadingOverview(false);
    }
  }, [client]);

  const loadDecisionDetail = useCallback(
    async (decisionId: string) => {
      setLoadingDetail(true);
      try {
        const detail = await client.getDecision(decisionId);
        setDecisionDetail(detail);
        setTraceLinksByDecision((prev) => ({ ...prev, [decisionId]: detail.traceLinks }));
        setAuditsByDecision((prev) => ({ ...prev, [decisionId]: detail.auditRuns }));
      } catch (err) {
        setFeedback({ tone: 'error', title: 'Load failed', message: formatError(err) });
      } finally {
        setLoadingDetail(false);
      }
    },
    [client],
  );

  const loadAudit = useCallback(
    async (auditRunId: string) => {
      setLoadingAudit(true);
      try {
        const res = await client.getAudit(auditRunId);
        setAuditResult(res);
      } catch (err) {
        setFeedback({ tone: 'error', title: 'Audit load failed', message: formatError(err) });
      } finally {
        setLoadingAudit(false);
      }
    },
    [client],
  );

  useEffect(() => {
    setSelectedDecisionId(null);
    setDecisionDetail(null);
    setSelectedAuditId(null);
    setAuditResult(null);
    setAuditLimitations([]);
    setFeedback(null);
    void refreshOverview();
  }, [refreshOverview]);

  function openDecision(decisionId: string) {
    setSelectedDecisionId(decisionId);
    setActiveScreen('detail');
    void loadDecisionDetail(decisionId);
  }

  function openAudit(auditRunId: string) {
    setSelectedAuditId(auditRunId);
    setActiveScreen('audit');
    void loadAudit(auditRunId);
  }

  async function handleCreateDecision(input: {
    title: string;
    summary: string;
    status: DecisionStatus;
  }) {
    try {
      const now = new Date().toISOString();
      const id = `dec-${String(Date.now())}`;
      const saved = await client.saveDecision({
        decision: {
          id,
          title: input.title,
          summary: input.summary,
          status: input.status,
          sourceType: 'manual',
          createdAt: now,
          updatedAt: now,
        },
        constraints: [],
      });
      setFeedback({
        tone: 'success',
        message: `Created decision "${saved.decision.title}".`,
      });
      await refreshOverview();
      openDecision(saved.decision.id);
    } catch (err) {
      setFeedback({ tone: 'error', title: 'Create failed', message: formatError(err) });
    }
  }

  async function handleImportConfluence(pageIdOrUrl: string) {
    try {
      const imported = await client.importConfluencePage(pageIdOrUrl);
      setFeedback({
        tone: 'success',
        title: 'Confluence ADR imported',
        message: `Imported "${imported.decision.title}" with ${String(imported.constraints.length)} candidate constraint(s) awaiting approval.`,
      });
      await refreshOverview();
      openDecision(imported.decision.id);
    } catch (err) {
      setFeedback({ tone: 'error', title: 'Confluence import failed', message: formatError(err) });
    }
  }

  async function handleApproveDecision() {
    if (!decisionDetail) return;
    try {
      const now = new Date().toISOString();
      const updatedDecision: ArchitectureDecision = {
        ...decisionDetail.decision,
        status: 'approved',
        updatedAt: now,
      };
      await client.saveDecision({
        decision: updatedDecision,
        constraints: decisionDetail.constraints,
      });
      setFeedback({
        tone: 'success',
        message: `Decision "${updatedDecision.title}" approved and eligible for active drift evaluation.`,
      });
      await Promise.all([loadDecisionDetail(updatedDecision.id), refreshOverview()]);
    } catch (err) {
      setFeedback({ tone: 'error', title: 'Decision approval failed', message: formatError(err) });
    }
  }

  async function handleAddConstraint(input: {
    statement: string;
    category: ArchitectureConstraint['category'];
    severity: ArchitectureConstraint['severity'];
    checkability: ArchitectureConstraint['checkability'];
    rulePattern?: NonNullable<ArchitectureConstraint['rulePattern']>;
  }) {
    if (!decisionDetail) return;
    try {
      const now = new Date().toISOString();
      const newConstraint: ArchitectureConstraint = {
        id: `con-${String(Date.now())}`,
        decisionId: decisionDetail.decision.id,
        statement: input.statement,
        category: input.category,
        severity: input.severity,
        checkability: input.checkability,
        ...(input.rulePattern !== undefined ? { rulePattern: input.rulePattern } : {}),
        approvalStatus: 'pending_review',
        createdAt: now,
        updatedAt: now,
      };
      await client.saveDecision({
        decision: decisionDetail.decision,
        constraints: [...decisionDetail.constraints, newConstraint],
      });
      setFeedback({
        tone: 'success',
        message: 'Added candidate constraint (pending approval).',
      });
      await loadDecisionDetail(decisionDetail.decision.id);
    } catch (err) {
      setFeedback({ tone: 'error', title: 'Add constraint failed', message: formatError(err) });
    }
  }

  async function handleApproveConstraint(
    constraint: ArchitectureConstraint,
    nextStatus: ConstraintApprovalStatus,
  ) {
    if (!decisionDetail) return;
    try {
      const now = new Date().toISOString();
      const updatedConstraints = decisionDetail.constraints.map((c) =>
        c.id === constraint.id
          ? {
              ...c,
              approvalStatus: nextStatus,
              ...(nextStatus === 'approved' ? { approvedAt: now } : {}),
              updatedAt: now,
            }
          : c,
      );
      await client.saveDecision({
        decision: decisionDetail.decision,
        constraints: updatedConstraints,
      });
      setFeedback({
        tone: 'success',
        message: `Constraint "${constraint.statement}" marked as ${nextStatus}.`,
      });
      await loadDecisionDetail(decisionDetail.decision.id);
    } catch (err) {
      setFeedback({ tone: 'error', title: 'Constraint update failed', message: formatError(err) });
    }
  }

  async function handleSearchJira(query: string): Promise<JiraIssueSummary[]> {
    return client.searchJiraIssues(query, 15);
  }

  async function handleLinkJira(issue: JiraIssueSummary) {
    if (!selectedDecisionId) return;
    try {
      await client.linkJiraIssue({
        decisionId: selectedDecisionId,
        issueKey: issue.key,
        title: issue.summary,
        url: issue.url,
      });
      setFeedback({ tone: 'success', message: `Linked Jira issue ${issue.key}.` });
      await Promise.all([loadDecisionDetail(selectedDecisionId), refreshOverview()]);
    } catch (err) {
      setFeedback({ tone: 'error', title: 'Link failed', message: formatError(err) });
    }
  }

  async function handleUnlinkTrace(linkId: string) {
    if (!selectedDecisionId) return;
    try {
      await client.unlinkJiraIssue(selectedDecisionId, linkId);
      setFeedback({ tone: 'success', message: 'Traceability link removed.' });
      await Promise.all([loadDecisionDetail(selectedDecisionId), refreshOverview()]);
    } catch (err) {
      setFeedback({ tone: 'error', title: 'Unlink failed', message: formatError(err) });
    }
  }

  async function handleLinkBitbucketPr(input: {
    prUrl: string;
    title?: string;
    manualEvidence?: { filePath?: string; excerpt: string; note: string };
  }) {
    if (!selectedDecisionId) return;
    try {
      const res = await client.linkBitbucketPR({
        decisionId: selectedDecisionId,
        ...input,
      });
      setFeedback({
        tone: 'success',
        message: res.manualEvidenceSaved
          ? `Linked PR #${res.link.externalId} with manually supplied evidence.`
          : `Linked PR #${res.link.externalId}.`,
      });
      await Promise.all([loadDecisionDetail(selectedDecisionId), refreshOverview()]);
    } catch (err) {
      setFeedback({ tone: 'error', title: 'Bitbucket PR link failed', message: formatError(err) });
    }
  }

  async function handleSaveBitbucketToken(token: string) {
    try {
      const nextStatus = await client.saveBitbucketToken(token);
      setBitbucketAuthStatus(nextStatus);
      setFeedback({
        tone: 'success',
        message: 'Bitbucket Repository Access Token stored securely in Forge Secret Store.',
      });
    } catch (err) {
      setFeedback({ tone: 'error', title: 'Token save failed', message: formatError(err) });
    }
  }

  async function handleClearBitbucketToken() {
    try {
      const nextStatus = await client.clearBitbucketToken();
      setBitbucketAuthStatus(nextStatus);
      setFeedback({
        tone: 'success',
        message: 'Bitbucket Repository Access Token removed from Forge Secret Store.',
      });
    } catch (err) {
      setFeedback({ tone: 'error', title: 'Token removal failed', message: formatError(err) });
    }
  }

  async function handleRunAudit() {
    if (!selectedDecisionId) return;
    try {
      const res = await client.runAudit(selectedDecisionId);
      setAuditLimitations(res.bitbucketLimitations);
      setFeedback({
        tone: res.bitbucketLimitations.length > 0 ? 'warning' : 'success',
        title: 'Audit completed',
        message: `Run ${res.auditRun.id} recorded ${String(res.findings.length)} finding(s).`,
      });
      await Promise.all([loadDecisionDetail(selectedDecisionId), refreshOverview()]);
      openAudit(res.auditRun.id);
    } catch (err) {
      setFeedback({ tone: 'error', title: 'Audit failed', message: formatError(err) });
    }
  }

  async function handleUpdateFinding(input: {
    findingId: string;
    action: HumanReviewActionType;
    comment?: string;
  }) {
    try {
      const res = await client.updateFindingStatus(input);
      setFeedback({
        tone: 'success',
        message: `Finding status updated to ${res.finding.resolutionStatus}.`,
      });
      if (selectedAuditId) {
        await loadAudit(selectedAuditId);
      }
      await refreshOverview();
    } catch (err) {
      setFeedback({ tone: 'error', title: 'Review update failed', message: formatError(err) });
    }
  }

  const allAuditRuns = useMemo(
    () => Object.values(auditsByDecision).flat(),
    [auditsByDecision],
  );
  const decisionsById = useMemo(
    () => Object.fromEntries(decisions.map((d) => [d.id, d])),
    [decisions],
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-xs font-bold text-white">
                DT
              </span>
              <h1 className="text-lg font-bold tracking-tight text-slate-900">DecisionTrace</h1>
              <Badge tone={useDemoMode ? 'amber' : 'indigo'}>
                {useDemoMode ? 'Demo Mode (Synthetic)' : 'Live Forge Mode'}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-slate-600">
              Make architecture decisions verifiable, not just documented.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant={useDemoMode ? 'primary' : 'secondary'}
              onClick={() => { setUseDemoMode((prev) => !prev); }}
            >
              {useDemoMode ? 'Exit Demo Mode' : 'Switch to Demo Mode'}
            </Button>
          </div>
        </div>

        <nav aria-label="Primary" className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-6">
          {NAV_ITEMS.map((item) => {
            const active = activeScreen === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => { setActiveScreen(item.id); }}
                className={`border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'border-indigo-600 text-indigo-700'
                    : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-6 py-6">
        {useDemoMode && (
          <AlertBanner
            tone="warning"
            title="Synthetic Demo Mode Active"
            message="You are viewing isolated synthetic sample data. Demo data is never mixed with live Atlassian records."
          />
        )}

        {feedback && (
          <AlertBanner
            tone={feedback.tone}
            {...(feedback.title !== undefined ? { title: feedback.title } : {})}
            message={feedback.message}
            onDismiss={() => { setFeedback(null); }}
          />
        )}

        {activeScreen === 'overview' && (
          <OverviewDashboard
            summary={summary}
            decisions={decisions}
            recentAudits={allAuditRuns}
            traceLinksByDecision={traceLinksByDecision}
            bridgeStatus={bridgeStatus}
            bitbucketAuthStatus={bitbucketAuthStatus}
            isDemo={useDemoMode}
            loading={loadingOverview}
            onSelectDecision={openDecision}
            onSelectAudit={openAudit}
            onNavigateRegistry={() => { setActiveScreen('registry'); }}
          />
        )}

        {activeScreen === 'registry' && (
          <DecisionRegistry
            decisions={decisions}
            traceLinksByDecision={traceLinksByDecision}
            auditsByDecision={auditsByDecision}
            onSelectDecision={openDecision}
            onCreateDecision={handleCreateDecision}
            onImportConfluence={handleImportConfluence}
          />
        )}

        {activeScreen === 'detail' && (
          <DecisionDetail
            detail={decisionDetail}
            loading={loadingDetail}
            bitbucketAuthStatus={bitbucketAuthStatus}
            onSaveBitbucketToken={handleSaveBitbucketToken}
            onClearBitbucketToken={handleClearBitbucketToken}
            onApproveDecision={handleApproveDecision}
            onAddConstraint={handleAddConstraint}
            onApproveConstraint={handleApproveConstraint}
            onSearchJira={handleSearchJira}
            onLinkJira={handleLinkJira}
            onUnlinkTrace={handleUnlinkTrace}
            onLinkBitbucketPr={handleLinkBitbucketPr}
            onRunAudit={handleRunAudit}
            onOpenAudit={openAudit}
          />
        )}

        {activeScreen === 'audit' && (
          <AuditResults
            audit={auditResult}
            limitations={auditLimitations}
            loading={loadingAudit}
            onUpdateFinding={handleUpdateFinding}
          />
        )}

        {activeScreen === 'history' && (
          <AuditHistory
            runs={allAuditRuns}
            decisionsById={decisionsById}
            onOpenAudit={openAudit}
          />
        )}
      </main>
    </div>
  );
}
