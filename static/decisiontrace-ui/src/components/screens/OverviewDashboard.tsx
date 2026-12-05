import type {
  ArchitectureDecision,
  AuditRun,
  BitbucketAuthStatus,
  DashboardSummary,
  TraceLink,
} from '../../types/decisionTrace';
import { Badge, Button, Card, EmptyState } from '../ui/Primitives';

export interface OverviewDashboardProps {
  summary: DashboardSummary | null;
  decisions: ArchitectureDecision[];
  recentAudits: AuditRun[];
  traceLinksByDecision: Record<string, TraceLink[]>;
  bridgeStatus: { connected: boolean; detail: string };
  bitbucketAuthStatus: BitbucketAuthStatus | null;
  isDemo: boolean;
  loading: boolean;
  onSelectDecision: (decisionId: string) => void;
  onSelectAudit: (auditRunId: string) => void;
  onNavigateRegistry: () => void;
}

export function OverviewDashboard({
  summary,
  decisions,
  recentAudits,
  traceLinksByDecision,
  bridgeStatus,
  bitbucketAuthStatus,
  isDemo,
  loading,
  onSelectDecision,
  onSelectAudit,
  onNavigateRegistry,
}: OverviewDashboardProps) {
  const allLinks = Object.values(traceLinksByDecision).flat();
  const linkedJiraCount = allLinks.filter((l) => l.targetType === 'jira_issue').length;
  const linkedPrCount = allLinks.filter((l) => l.targetType === 'bitbucket_pr').length;
  const openDriftCount =
    (summary?.confirmedDriftCount ?? 0) + (summary?.potentialDriftCount ?? 0);

  const auditedDecisionIds = new Set(recentAudits.map((a) => a.decisionId));
  const approvedCount = summary?.approvedDecisions ?? 0;
  const evidenceCoverage =
    approvedCount > 0
      ? Math.round(
          (decisions.filter((d) => d.status === 'approved' && auditedDecisionIds.has(d.id)).length /
            approvedCount) *
            100,
        )
      : 0;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Card className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Architecture Decisions
          </p>
          <p className="mt-2 text-2xl font-semibold text-slate-900">
            {loading ? '—' : (summary?.totalDecisions ?? 0)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {summary?.approvedDecisions ?? 0} approved policies
          </p>
        </Card>

        <Card className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Linked Jira Issues
          </p>
          <p className="mt-2 text-2xl font-semibold text-slate-900">
            {loading ? '—' : linkedJiraCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Traceable work items</p>
        </Card>

        <Card className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Linked Bitbucket PRs
          </p>
          <p className="mt-2 text-2xl font-semibold text-slate-900">
            {loading ? '—' : linkedPrCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Implementation pull requests</p>
        </Card>

        <Card className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Open Drift Findings
          </p>
          <p className="mt-2 text-2xl font-semibold text-amber-700">
            {loading ? '—' : openDriftCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {summary?.openFindings ?? 0} total open findings
          </p>
        </Card>

        <Card className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Evidence Coverage
          </p>
          <p className="mt-2 text-2xl font-semibold text-indigo-700">
            {loading ? '—' : `${String(evidenceCoverage)}%`}
          </p>
          <p className="mt-1 text-xs text-slate-500">Approved ADRs with audit runs</p>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Recent Architecture Decisions</h2>
            <Button variant="ghost" size="sm" onClick={onNavigateRegistry}>
              View Registry
            </Button>
          </div>
          {decisions.length === 0 ? (
            <div className="mt-4">
              <EmptyState
                title="No architecture decisions yet"
                description="Create a decision manually or import an ADR from Confluence to start tracking traceability and drift."
                action={
                  <Button size="sm" onClick={onNavigateRegistry}>
                    Open Decision Registry
                  </Button>
                }
              />
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-slate-100">
              {decisions.slice(0, 5).map((decision) => (
                <li key={decision.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => { onSelectDecision(decision.id); }}
                      className="truncate text-left text-sm font-medium text-indigo-700 hover:underline"
                    >
                      {decision.title}
                    </button>
                    <p className="truncate text-xs text-slate-500">{decision.summary}</p>
                  </div>
                  <Badge
                    tone={
                      decision.status === 'approved'
                        ? 'emerald'
                        : decision.status === 'draft'
                          ? 'indigo'
                          : 'neutral'
                    }
                  >
                    {decision.status}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-900">Integration Status</h2>
            <dl className="mt-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <dt className="text-slate-600">Forge Runtime</dt>
                <Badge tone={isDemo ? 'amber' : bridgeStatus.connected ? 'emerald' : 'rose'}>
                  {isDemo ? 'Demo Mode' : bridgeStatus.connected ? 'Connected' : 'Unavailable'}
                </Badge>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-600">Confluence Cloud</dt>
                <Badge tone={isDemo ? 'neutral' : bridgeStatus.connected ? 'indigo' : 'neutral'}>
                  {isDemo ? 'Simulated' : bridgeStatus.connected ? 'Via Forge Scope' : 'Offline'}
                </Badge>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-600">Jira Cloud</dt>
                <Badge tone={isDemo ? 'neutral' : bridgeStatus.connected ? 'indigo' : 'neutral'}>
                  {isDemo ? 'Simulated' : bridgeStatus.connected ? 'Via Forge Scope' : 'Offline'}
                </Badge>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-600">Bitbucket Cloud</dt>
                <Badge tone={bitbucketAuthStatus?.configured ? 'emerald' : 'amber'}>
                  {bitbucketAuthStatus?.configured ? 'Token Configured' : 'Manual Fallback Ready'}
                </Badge>
              </div>
            </dl>
            <p className="mt-3 text-xs text-slate-500">{bridgeStatus.detail}</p>
          </Card>

          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-900">Recent Audit Activity</h2>
            {recentAudits.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">
                No audit runs recorded yet. Open an approved decision to run an audit.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100">
                {recentAudits.slice(0, 5).map((run) => (
                  <li key={run.id} className="flex items-center justify-between py-2.5 text-xs">
                    <div>
                      <button
                        type="button"
                        onClick={() => { onSelectAudit(run.id); }}
                        className="font-medium text-indigo-700 hover:underline"
                      >
                        {run.id}
                      </button>
                      <p className="text-slate-500">
                        {run.findingCount} finding(s) · {run.evidenceCount} evidence
                      </p>
                    </div>
                    <Badge tone={run.status === 'completed' ? 'emerald' : 'amber'}>
                      {run.status}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
