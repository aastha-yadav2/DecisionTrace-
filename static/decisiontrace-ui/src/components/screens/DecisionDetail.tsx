import { useState, type SyntheticEvent } from 'react';
import type {
  ArchitectureConstraint,
  BitbucketAuthStatus,
  ConstraintApprovalStatus,
  DecisionDetailData,
  JiraIssueSummary,
  TraceLink,
} from '../../types/decisionTrace';
import { Badge, Button, Card, ConfirmDialog, EmptyState } from '../ui/Primitives';

export interface DecisionDetailProps {
  detail: DecisionDetailData | null;
  loading: boolean;
  bitbucketAuthStatus: BitbucketAuthStatus | null;
  onSaveBitbucketToken: (token: string) => Promise<void>;
  onClearBitbucketToken: () => Promise<void>;
  onApproveDecision: () => Promise<void>;
  onAddConstraint: (input: {
    statement: string;
    category: ArchitectureConstraint['category'];
    severity: ArchitectureConstraint['severity'];
    checkability: ArchitectureConstraint['checkability'];
    rulePattern?: NonNullable<ArchitectureConstraint['rulePattern']>;
  }) => Promise<void>;
  onApproveConstraint: (
    constraint: ArchitectureConstraint,
    nextStatus: ConstraintApprovalStatus,
  ) => Promise<void>;
  onSearchJira: (query: string) => Promise<JiraIssueSummary[]>;
  onLinkJira: (issue: JiraIssueSummary) => Promise<void>;
  onUnlinkTrace: (linkId: string) => Promise<void>;
  onLinkBitbucketPr: (input: {
    prUrl: string;
    title?: string;
    manualEvidence?: { filePath?: string; excerpt: string; note: string };
  }) => Promise<void>;
  onRunAudit: () => Promise<void>;
  onOpenAudit: (auditRunId: string) => void;
}

export function DecisionDetail({
  detail,
  loading,
  bitbucketAuthStatus,
  onSaveBitbucketToken,
  onClearBitbucketToken,
  onApproveDecision,
  onAddConstraint,
  onApproveConstraint,
  onSearchJira,
  onLinkJira,
  onUnlinkTrace,
  onLinkBitbucketPr,
  onRunAudit,
  onOpenAudit,
}: DecisionDetailProps) {
  const [jiraQuery, setJiraQuery] = useState('');
  const [jiraResults, setJiraResults] = useState<JiraIssueSummary[]>([]);
  const [jiraSearched, setJiraSearched] = useState(false);
  const [jiraSearchError, setJiraSearchError] = useState<string | null>(null);
  const [searchingJira, setSearchingJira] = useState(false);
  const [linkingKey, setLinkingKey] = useState<string | null>(null);

  const [prUrl, setPrUrl] = useState('');
  const [prTitle, setPrTitle] = useState('');
  const [includeManual, setIncludeManual] = useState(false);
  const [manualFilePath, setManualFilePath] = useState('');
  const [manualExcerpt, setManualExcerpt] = useState('');
  const [manualNote, setManualNote] = useState('');
  const [linkingPr, setLinkingPr] = useState(false);

  const [runningAudit, setRunningAudit] = useState(false);
  const [approvingDecision, setApprovingDecision] = useState(false);
  const [pendingUnlink, setPendingUnlink] = useState<TraceLink | null>(null);
  const [unlinking, setUnlinking] = useState(false);

  const [constraintStatement, setConstraintStatement] = useState('');
  const [constraintCategory, setConstraintCategory] =
    useState<ArchitectureConstraint['category']>('dependency');
  const [constraintSeverity, setConstraintSeverity] =
    useState<ArchitectureConstraint['severity']>('must');
  const [constraintCheckability, setConstraintCheckability] =
    useState<ArchitectureConstraint['checkability']>('deterministic');
  const [ruleKind, setRuleKind] =
    useState<NonNullable<ArchitectureConstraint['rulePattern']>['kind']>('forbidden_import');
  const [rulePatternValue, setRulePatternValue] = useState('');
  const [addingConstraint, setAddingConstraint] = useState(false);

  const [bitbucketTokenInput, setBitbucketTokenInput] = useState('');
  const [savingToken, setSavingToken] = useState(false);
  const [clearingToken, setClearingToken] = useState(false);

  if (loading) {
    return (
      <Card className="p-6">
        <p className="text-sm text-slate-500">Loading architecture decision details...</p>
      </Card>
    );
  }

  if (!detail) {
    return (
      <EmptyState
        title="No decision selected"
        description="Select a decision from the Overview or Decision Registry to inspect constraints, traceability, and run audits."
      />
    );
  }

  const { decision, constraints, traceLinks, auditRuns } = detail;
  const jiraLinks = traceLinks.filter((l) => l.targetType === 'jira_issue');
  const prLinks = traceLinks.filter((l) => l.targetType === 'bitbucket_pr');
  const hasPendingConstraints = constraints.some((c) => c.approvalStatus === 'pending_review');

  async function handleJiraSearch(e: SyntheticEvent) {
    e.preventDefault();
    if (searchingJira) return;
    setSearchingJira(true);
    setJiraSearchError(null);
    try {
      const results = await onSearchJira(jiraQuery);
      setJiraResults(results);
      setJiraSearched(true);
    } catch (err) {
      setJiraResults([]);
      setJiraSearched(false);
      setJiraSearchError(
        err instanceof Error ? err.message : 'Unable to search Jira issues.',
      );
    } finally {
      setSearchingJira(false);
    }
  }

  async function handleLinkJira(issue: JiraIssueSummary) {
    if (linkingKey) return;
    setLinkingKey(issue.key);
    try {
      await onLinkJira(issue);
      setJiraResults((prev) => prev.filter((item) => item.key !== issue.key));
    } finally {
      setLinkingKey(null);
    }
  }

  async function handleLinkPr(e: SyntheticEvent) {
    e.preventDefault();
    if (!prUrl.trim() || linkingPr) return;
    setLinkingPr(true);
    try {
      await onLinkBitbucketPr({
        prUrl: prUrl.trim(),
        ...(prTitle.trim() ? { title: prTitle.trim() } : {}),
        ...(includeManual && manualExcerpt.trim() && manualNote.trim()
          ? {
              manualEvidence: {
                ...(manualFilePath.trim() ? { filePath: manualFilePath.trim() } : {}),
                excerpt: manualExcerpt.trim(),
                note: manualNote.trim(),
              },
            }
          : {}),
      });
      setPrUrl('');
      setPrTitle('');
      setManualFilePath('');
      setManualExcerpt('');
      setManualNote('');
      setIncludeManual(false);
    } finally {
      setLinkingPr(false);
    }
  }

  async function handleRunAudit() {
    if (runningAudit) return;
    setRunningAudit(true);
    try {
      await onRunAudit();
    } finally {
      setRunningAudit(false);
    }
  }

  async function handleApproveDecisionClick() {
    if (approvingDecision) return;
    setApprovingDecision(true);
    try {
      await onApproveDecision();
    } finally {
      setApprovingDecision(false);
    }
  }

  async function confirmUnlink() {
    if (!pendingUnlink || unlinking) return;
    setUnlinking(true);
    try {
      await onUnlinkTrace(pendingUnlink.id);
      setPendingUnlink(null);
    } finally {
      setUnlinking(false);
    }
  }

  async function handleAddConstraintSubmit(e: SyntheticEvent) {
    e.preventDefault();
    if (!constraintStatement.trim() || addingConstraint) return;
    if (constraintCheckability === 'deterministic' && !rulePatternValue.trim()) return;
    setAddingConstraint(true);
    try {
      await onAddConstraint({
        statement: constraintStatement.trim(),
        category: constraintCategory,
        severity: constraintSeverity,
        checkability: constraintCheckability,
        ...(constraintCheckability === 'deterministic' && rulePatternValue.trim()
          ? {
              rulePattern: {
                kind: ruleKind,
                pattern: rulePatternValue.trim(),
              },
            }
          : {}),
      });
      setConstraintStatement('');
      setRulePatternValue('');
    } finally {
      setAddingConstraint(false);
    }
  }

  async function handleSaveTokenSubmit(e: SyntheticEvent) {
    e.preventDefault();
    const token = bitbucketTokenInput.trim();
    if (!token || savingToken) return;
    setSavingToken(true);
    try {
      await onSaveBitbucketToken(token);
      setBitbucketTokenInput('');
    } finally {
      setSavingToken(false);
    }
  }

  async function handleClearTokenClick() {
    if (clearingToken) return;
    setClearingToken(true);
    try {
      await onClearBitbucketToken();
    } finally {
      setClearingToken(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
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
              <Badge tone="neutral">{decision.sourceType}</Badge>
              {decision.sourcePageId && (
                <span className="text-xs text-slate-500">Page ID: {decision.sourcePageId}</span>
              )}
            </div>
            <h2 className="mt-2 text-lg font-semibold text-slate-900">{decision.title}</h2>
            <p className="mt-2 text-sm text-slate-700">{decision.summary}</p>
            {decision.sourceUrl && (
              <a
                href={decision.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-block text-xs font-medium text-indigo-700 hover:underline"
              >
                Open source ADR
              </a>
            )}
          </div>

          <div className="flex shrink-0 flex-col items-end gap-2">
            <div className="flex items-center gap-2">
              {decision.status === 'draft' && (
                <Button
                  variant="secondary"
                  onClick={() => { void handleApproveDecisionClick(); }}
                  loading={approvingDecision}
                >
                  {approvingDecision ? 'Approving...' : 'Approve Decision'}
                </Button>
              )}
              <Button
                onClick={() => { void handleRunAudit(); }}
                loading={runningAudit}
                disabled={decision.status !== 'approved'}
              >
                {runningAudit ? 'Running Audit...' : 'Run Audit'}
              </Button>
            </div>
            {decision.status !== 'approved' && (
              <p className="text-xs text-amber-700">
                Only approved decisions are eligible for active drift evaluation.
              </p>
            )}
          </div>
        </div>
      </Card>

      {/* Visual Traceability Graph */}
      <Card className="p-5">
        <h3 className="text-sm font-semibold text-slate-900">Traceability Graph</h3>
        <div className="mt-4 grid grid-cols-1 items-center gap-3 md:grid-cols-5">
          <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-3">
            <p className="text-[11px] font-semibold uppercase text-indigo-700">
              Architecture Decision
            </p>
            <p className="mt-1 truncate text-xs font-medium text-slate-900">{decision.title}</p>
          </div>

          <div className="hidden text-center text-slate-400 md:block" aria-hidden="true">
            →
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-[11px] font-semibold uppercase text-slate-500">
              Jira Issues ({jiraLinks.length})
            </p>
            {jiraLinks.length === 0 ? (
              <p className="mt-1 text-xs text-amber-700">No Jira issues linked</p>
            ) : (
              <ul className="mt-1 space-y-1 text-xs">
                {jiraLinks.map((link) => (
                  <li key={link.id} className="truncate font-medium text-slate-800">
                    {link.externalId}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="hidden text-center text-slate-400 md:block" aria-hidden="true">
            →
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-[11px] font-semibold uppercase text-slate-500">
              Bitbucket PRs ({prLinks.length})
            </p>
            {prLinks.length === 0 ? (
              <p className="mt-1 text-xs text-amber-700">No PRs linked</p>
            ) : (
              <ul className="mt-1 space-y-1 text-xs">
                {prLinks.map((link) => (
                  <li key={link.id} className="truncate font-medium text-slate-800">
                    PR #{link.externalId}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Card>

      {/* Extracted Constraints */}
      <Card className="p-5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Architecture Constraints ({constraints.length})
            </h3>
            {hasPendingConstraints && (
              <p className="mt-0.5 text-xs text-amber-700">
                Candidate constraints require explicit user approval before active audit evaluation.
              </p>
            )}
          </div>
        </div>

        {constraints.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">
            No constraints extracted for this decision yet. Add one below (it will require explicit
            approval before active audit evaluation).
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-slate-100">
            {constraints.map((constraint) => (
              <li
                key={constraint.id}
                className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="text-sm font-medium text-slate-900">{constraint.statement}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <Badge tone="neutral">{constraint.category}</Badge>
                    <Badge tone={constraint.severity === 'must' ? 'rose' : 'indigo'}>
                      {constraint.severity}
                    </Badge>
                    <Badge tone="neutral">{constraint.checkability}</Badge>
                    <Badge
                      tone={
                        constraint.approvalStatus === 'approved'
                          ? 'emerald'
                          : constraint.approvalStatus === 'rejected'
                            ? 'rose'
                            : 'amber'
                      }
                    >
                      {constraint.approvalStatus}
                    </Badge>
                  </div>
                </div>

                {constraint.approvalStatus === 'pending_review' && (
                  <div className="flex shrink-0 gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => void onApproveConstraint(constraint, 'approved')}
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void onApproveConstraint(constraint, 'rejected')}
                    >
                      Reject
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        <form
          onSubmit={(e) => { void handleAddConstraintSubmit(e); }}
          className="mt-4 space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3.5"
        >
          <p className="text-xs font-semibold text-slate-800">Add Architecture Constraint</p>
          <input
            type="text"
            aria-label="Constraint statement"
            value={constraintStatement}
            onChange={(e) => { setConstraintStatement(e.target.value); }}
            placeholder="e.g. Backend services must not import mongodb"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
          />
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="Constraint category"
              value={constraintCategory}
              onChange={(e) => {
                setConstraintCategory(e.target.value as ArchitectureConstraint['category']);
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="dependency">dependency</option>
              <option value="boundary">boundary</option>
              <option value="api_contract">api_contract</option>
              <option value="security">security</option>
              <option value="storage">storage</option>
              <option value="observability">observability</option>
              <option value="other">other</option>
            </select>
            <select
              aria-label="Constraint severity"
              value={constraintSeverity}
              onChange={(e) => {
                setConstraintSeverity(e.target.value as ArchitectureConstraint['severity']);
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="must">must</option>
              <option value="should">should</option>
              <option value="may">may</option>
            </select>
            <select
              aria-label="Constraint checkability"
              value={constraintCheckability}
              onChange={(e) => {
                setConstraintCheckability(
                  e.target.value as ArchitectureConstraint['checkability'],
                );
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="deterministic">deterministic</option>
              <option value="semantic">semantic</option>
              <option value="manual">manual</option>
            </select>

            {constraintCheckability === 'deterministic' && (
              <>
                <select
                  aria-label="Rule pattern kind"
                  value={ruleKind}
                  onChange={(e) => {
                    setRuleKind(
                      e.target.value as NonNullable<ArchitectureConstraint['rulePattern']>['kind'],
                    );
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="forbidden_import">forbidden_import</option>
                  <option value="forbidden_path_pattern">forbidden_path_pattern</option>
                  <option value="required_path_pattern">required_path_pattern</option>
                  <option value="text_pattern">text_pattern</option>
                </select>
                <input
                  type="text"
                  aria-label="Rule pattern value"
                  value={rulePatternValue}
                  onChange={(e) => { setRulePatternValue(e.target.value); }}
                  placeholder="Pattern (e.g. mongodb)"
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </>
            )}

            <Button
              type="submit"
              size="sm"
              loading={addingConstraint}
              disabled={
                !constraintStatement.trim() ||
                (constraintCheckability === 'deterministic' && !rulePatternValue.trim())
              }
            >
              Add Constraint
            </Button>
          </div>
        </form>
      </Card>

      {/* Jira & Bitbucket Linking */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h3 className="text-sm font-semibold text-slate-900">Linked Jira Issues</h3>
          <form onSubmit={(e) => void handleJiraSearch(e)} className="mt-3 flex gap-2">
            <input
              type="text"
              aria-label="Search Jira issues"
              value={jiraQuery}
              onChange={(e) => { setJiraQuery(e.target.value); }}
              placeholder="Search key (e.g. DT-42) or text..."
              className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
            />
            <Button type="submit" size="sm" loading={searchingJira}>
              Search
            </Button>
          </form>

          {jiraSearchError && (
            <p
              role="alert"
              className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
            >
              Jira search failed: {jiraSearchError}
            </p>
          )}

          {jiraSearched && !jiraSearchError && jiraResults.length === 0 && (
            <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              No Jira issues found{jiraQuery.trim() ? ` matching "${jiraQuery.trim()}"` : ''}. Verify
              the issue key and your Jira project permissions.
            </p>
          )}

          {jiraResults.length > 0 && (
            <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50 px-3">
              {jiraResults.map((issue) => (
                <li key={issue.key} className="flex items-center justify-between gap-2 py-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">
                      {issue.key} · {issue.status}
                    </p>
                    <p className="truncate text-slate-600">{issue.summary}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={linkingKey === issue.key}
                    onClick={() => void handleLinkJira(issue)}
                  >
                    Link
                  </Button>
                </li>
              ))}
            </ul>
          )}

          <ul className="mt-4 divide-y divide-slate-100">
            {jiraLinks.map((link) => (
              <li key={link.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                <div className="min-w-0">
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-indigo-700 hover:underline"
                  >
                    {link.externalId}
                  </a>
                  {link.title && <p className="truncate text-slate-600">{link.title}</p>}
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => { setPendingUnlink(link); }}
                >
                  Unlink
                </Button>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="p-5">
          <h3 className="text-sm font-semibold text-slate-900">Link Bitbucket Cloud PR</h3>
          <form onSubmit={(e) => void handleLinkPr(e)} className="mt-3 space-y-2.5">
            <input
              type="url"
              aria-label="Bitbucket PR URL"
              value={prUrl}
              onChange={(e) => { setPrUrl(e.target.value); }}
              placeholder="https://bitbucket.org/workspace/repo/pull-requests/17"
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
            />
            <input
              type="text"
              aria-label="PR title (optional)"
              value={prTitle}
              onChange={(e) => { setPrTitle(e.target.value); }}
              placeholder="PR title (optional)"
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
            />
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={includeManual}
                onChange={(e) => { setIncludeManual(e.target.checked); }}
              />
              Include manual PR diff evidence fallback (for Jira-only installations)
            </label>

            {includeManual && (
              <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                <p className="text-xs font-medium text-amber-900">
                  Manual Evidence Fallback — clearly labeled in audit provenance
                </p>
                <input
                  type="text"
                  aria-label="Changed file path"
                  value={manualFilePath}
                  onChange={(e) => { setManualFilePath(e.target.value); }}
                  placeholder="File path (e.g. src/db/client.ts)"
                  className="w-full rounded border border-amber-300 bg-white px-2.5 py-1 text-xs"
                />
                <input
                  type="text"
                  aria-label="Manual evidence note"
                  value={manualNote}
                  onChange={(e) => { setManualNote(e.target.value); }}
                  placeholder="Provenance note (e.g. Copied from PR #17 diff)"
                  className="w-full rounded border border-amber-300 bg-white px-2.5 py-1 text-xs"
                />
                <textarea
                  aria-label="Diff excerpt"
                  rows={3}
                  value={manualExcerpt}
                  onChange={(e) => { setManualExcerpt(e.target.value); }}
                  placeholder="Paste observed diff excerpt..."
                  className="w-full rounded border border-amber-300 bg-white px-2.5 py-1 font-mono text-xs"
                />
              </div>
            )}

            <Button type="submit" size="sm" loading={linkingPr} disabled={!prUrl.trim()}>
              Link Bitbucket PR
            </Button>
          </form>

          <ul className="mt-4 divide-y divide-slate-100">
            {prLinks.map((link) => (
              <li key={link.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                <div className="min-w-0">
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-indigo-700 hover:underline"
                  >
                    PR #{link.externalId}
                    {link.repositorySlug ? ` (${link.repositorySlug})` : ''}
                  </a>
                  {link.title && <p className="truncate text-slate-600">{link.title}</p>}
                </div>
                <Button size="sm" variant="ghost" onClick={() => { setPendingUnlink(link); }}>
                  Unlink
                </Button>
              </li>
            ))}
          </ul>

          <div className="mt-5 border-t border-slate-200 pt-4">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-slate-900">
                Bitbucket Repository Access (Admin Only)
              </h4>
              <Badge tone={bitbucketAuthStatus?.configured ? 'emerald' : 'neutral'}>
                {bitbucketAuthStatus?.configured ? 'Token Configured' : 'Not Configured'}
              </Badge>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Store a read-only Bitbucket Repository Access Token (Repositories: Read, Pull requests:
              Read) encrypted in Forge KVS Secret Store for private PR diff retrieval.
            </p>
            <form
              onSubmit={(e) => { void handleSaveTokenSubmit(e); }}
              className="mt-2.5 flex flex-wrap gap-2"
            >
              <input
                type="password"
                autoComplete="off"
                aria-label="Bitbucket Repository Access Token"
                value={bitbucketTokenInput}
                onChange={(e) => { setBitbucketTokenInput(e.target.value); }}
                placeholder="Paste read-only Repository Access Token..."
                className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
              />
              <Button
                type="submit"
                size="sm"
                loading={savingToken}
                disabled={bitbucketTokenInput.trim().length < 10}
              >
                Save Token
              </Button>
              {bitbucketAuthStatus?.configured && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={clearingToken}
                  onClick={() => { void handleClearTokenClick(); }}
                >
                  Remove Token
                </Button>
              )}
            </form>
          </div>
        </Card>
      </div>

      {/* Decision Audit Runs */}
      {auditRuns.length > 0 && (
        <Card className="p-5">
          <h3 className="text-sm font-semibold text-slate-900">Decision Audit Runs</h3>
          <ul className="mt-3 divide-y divide-slate-100">
            {auditRuns.map((run) => (
              <li key={run.id} className="flex items-center justify-between py-2.5 text-xs">
                <div>
                  <button
                    type="button"
                    onClick={() => { onOpenAudit(run.id); }}
                    className="font-medium text-indigo-700 hover:underline"
                  >
                    {run.id}
                  </button>
                  <p className="text-slate-500">
                    {run.startedAt} · {run.findingCount} finding(s)
                  </p>
                </div>
                <Badge tone={run.status === 'completed' ? 'emerald' : 'amber'}>{run.status}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <ConfirmDialog
        open={pendingUnlink !== null}
        title="Confirm Unlink"
        description={`Remove link to ${pendingUnlink?.externalId ?? ''} from this architecture decision?`}
        confirmLabel="Unlink"
        loading={unlinking}
        onConfirm={() => void confirmUnlink()}
        onCancel={() => { setPendingUnlink(null); }}
      />
    </div>
  );
}
