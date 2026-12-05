import { useState } from 'react';
import type {
  AuditFinding,
  GetAuditResult,
  HumanReviewActionType,
} from '../../types/decisionTrace';
import { Badge, Button, Card, EmptyState, type BadgeTone } from '../ui/Primitives';

export interface AuditResultsProps {
  audit: GetAuditResult | null;
  limitations: string[];
  loading: boolean;
  onUpdateFinding: (input: {
    findingId: string;
    action: HumanReviewActionType;
    comment?: string;
  }) => Promise<void>;
}

const SEVERITY_TONES: Record<AuditFinding['severity'], BadgeTone> = {
  critical: 'rose',
  high: 'rose',
  medium: 'amber',
  low: 'indigo',
  info: 'neutral',
};

function formatFindingTypeLabel(finding: AuditFinding): string {
  if (finding.findingType === 'missing_traceability') {
    return 'unlinked_work / missing_traceability';
  }
  if (finding.requiresHumanReview && finding.findingType === 'potential_drift') {
    return 'potential_drift (human_review)';
  }
  return finding.findingType;
}

export function AuditResults({
  audit,
  limitations,
  loading,
  onUpdateFinding,
}: AuditResultsProps) {
  const [commentById, setCommentById] = useState<Record<string, string>>({});
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  if (loading) {
    return (
      <Card className="p-6">
        <p className="text-sm text-slate-500">Loading audit snapshot and findings...</p>
      </Card>
    );
  }

  if (!audit) {
    return (
      <EmptyState
        title="No audit selected"
        description="Run an audit from Decision Detail or open a preserved snapshot from Audit History."
      />
    );
  }

  async function handleAction(findingId: string, action: HumanReviewActionType) {
    if (updatingId) return;
    setUpdatingId(findingId);
    try {
      const comment = commentById[findingId]?.trim();
      await onUpdateFinding({
        findingId,
        action,
        ...(comment ? { comment } : {}),
      });
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <Card className="p-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
              Preserved Audit Snapshot · {audit.auditRun.id}
            </p>
            <h2 className="mt-1 text-base font-semibold text-slate-900">
              {audit.decisionSnapshot.title}
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Started: {audit.auditRun.startedAt} · Mode: {audit.auditRun.mode} · Evidence items:{' '}
              {audit.evidenceCount}
            </p>
          </div>
          <Badge tone={audit.auditRun.status === 'completed' ? 'emerald' : 'amber'}>
            {audit.auditRun.status}
          </Badge>
        </div>

        {limitations.length > 0 && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <p className="font-semibold">Integration Limitations Observed</p>
            <ul className="mt-1 list-disc pl-4">
              {limitations.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      {audit.findings.length === 0 ? (
        <EmptyState
          title="No drift or traceability findings"
          description="All evaluated constraints and traceability links passed without findings in this audit run."
        />
      ) : (
        <div className="space-y-4">
          {audit.findings.map((finding) => (
            <Card key={finding.id} className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={SEVERITY_TONES[finding.severity]}>
                    severity: {finding.severity}
                  </Badge>
                  <Badge tone="indigo">confidence: {finding.confidence}</Badge>
                  <Badge tone="neutral">{formatFindingTypeLabel(finding)}</Badge>
                  {finding.requiresHumanReview && <Badge tone="amber">human_review</Badge>}
                </div>
                <Badge
                  tone={
                    finding.resolutionStatus === 'open'
                      ? 'amber'
                      : finding.resolutionStatus === 'resolved'
                        ? 'emerald'
                        : 'neutral'
                  }
                >
                  status: {finding.resolutionStatus}
                </Badge>
              </div>

              <h3 className="mt-3 text-sm font-semibold text-slate-900">{finding.summary}</h3>

              {/* Interpretation / Rationale */}
              <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Interpretation &amp; Rationale
                </p>
                <p className="mt-1 text-xs text-slate-700">{finding.rationale}</p>
              </div>

              {/* Observed Evidence */}
              <div className="mt-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Observed Evidence ({finding.evidence.length})
                </p>
                {finding.evidence.length === 0 ? (
                  <p className="mt-1 text-xs text-slate-500">
                    No source code evidence attached (missing evidence or missing traceability is
                    never classified as a confirmed violation).
                  </p>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {finding.evidence.map((ev) => {
                      const provenance = audit.evidenceProvenance[ev.id];
                      const isManual =
                        provenance === 'manual_fallback' ||
                        ev.excerpt.startsWith('[MANUAL EVIDENCE');
                      return (
                        <li
                          key={ev.id}
                          className="rounded-lg border border-slate-200 bg-white p-3 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono font-medium text-slate-800">
                              {ev.filePath ?? ev.sourceId}
                              {ev.lineRange
                                ? `:${String(ev.lineRange.start)}-${String(ev.lineRange.end)}`
                                : ''}
                            </span>
                            <div className="flex items-center gap-2">
                              <Badge tone={isManual ? 'amber' : 'indigo'}>
                                {isManual ? 'Manual Evidence Fallback' : ev.sourceType}
                              </Badge>
                              <a
                                href={ev.sourceUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="font-medium text-indigo-700 hover:underline"
                              >
                                Source
                              </a>
                            </div>
                          </div>
                          <pre className="mt-2 overflow-x-auto rounded bg-slate-900 p-2 font-mono text-[11px] text-slate-100">
                            {ev.excerpt}
                          </pre>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Human Review Actions */}
              <div className="mt-4 flex flex-col gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:items-center sm:justify-between">
                <input
                  type="text"
                  aria-label={`Review comment for ${finding.id}`}
                  value={commentById[finding.id] ?? ''}
                  onChange={(e) => { setCommentById((prev) => ({ ...prev, [finding.id]: e.target.value })); }
                  }
                  placeholder="Optional review comment..."
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                />
                <div className="flex flex-wrap gap-2">
                  {finding.resolutionStatus === 'open' && (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={updatingId === finding.id}
                        onClick={() => void handleAction(finding.id, 'accept')}
                      >
                        Accept
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        loading={updatingId === finding.id}
                        onClick={() => void handleAction(finding.id, 'resolve')}
                      >
                        Resolve
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={updatingId === finding.id}
                        onClick={() => void handleAction(finding.id, 'mark_false_positive')}
                      >
                        False Positive
                      </Button>
                    </>
                  )}
                  {finding.resolutionStatus === 'accepted' && (
                    <>
                      <Button
                        size="sm"
                        variant="primary"
                        loading={updatingId === finding.id}
                        onClick={() => void handleAction(finding.id, 'resolve')}
                      >
                        Resolve
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={updatingId === finding.id}
                        onClick={() => void handleAction(finding.id, 'mark_false_positive')}
                      >
                        False Positive
                      </Button>
                    </>
                  )}
                  {finding.resolutionStatus !== 'open' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={updatingId === finding.id}
                      onClick={() => void handleAction(finding.id, 'reopen')}
                    >
                      Reopen
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
