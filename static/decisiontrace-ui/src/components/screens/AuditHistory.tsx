import type { ArchitectureDecision, AuditRun } from '../../types/decisionTrace';
import { Badge, Button, Card, EmptyState } from '../ui/Primitives';

export interface AuditHistoryProps {
  runs: AuditRun[];
  decisionsById: Record<string, ArchitectureDecision>;
  onOpenAudit: (auditRunId: string) => void;
}

export function AuditHistory({ runs, decisionsById, onOpenAudit }: AuditHistoryProps) {
  const sortedRuns = [...runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt));

  return (
    <Card className="p-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Audit History ({sortedRuns.length})
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Every audit run preserves its own decision and evidence snapshot without overwriting
            previous runs.
          </p>
        </div>
      </div>

      {sortedRuns.length === 0 ? (
        <div className="mt-4">
          <EmptyState
            title="No historical audit runs"
            description="Run an audit on an approved decision to create a permanent, immutable audit snapshot."
          />
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold uppercase text-slate-500">
                <th className="py-2.5 pr-4">Date</th>
                <th className="py-2.5 pr-4">Decision</th>
                <th className="py-2.5 pr-4">Result</th>
                <th className="py-2.5 pr-4">Status</th>
                <th className="py-2.5 text-right">Snapshot</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sortedRuns.map((run) => {
                const decisionTitle = decisionsById[run.decisionId]?.title ?? run.decisionId;
                return (
                  <tr key={run.id} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-4 text-xs text-slate-600">{run.startedAt}</td>
                    <td className="py-3 pr-4 text-xs font-medium text-slate-900">
                      {decisionTitle}
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-700">
                      {run.findingCount} finding(s) · {run.evidenceCount} evidence
                    </td>
                    <td className="py-3 pr-4">
                      <Badge tone={run.status === 'completed' ? 'emerald' : 'amber'}>
                        {run.status}
                      </Badge>
                    </td>
                    <td className="py-3 text-right">
                      <Button size="sm" variant="secondary" onClick={() => { onOpenAudit(run.id); }}>
                        Open Findings
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
