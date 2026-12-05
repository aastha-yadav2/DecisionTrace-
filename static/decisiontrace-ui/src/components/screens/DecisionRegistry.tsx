import { useState, type SyntheticEvent } from 'react';
import type {
  ArchitectureDecision,
  AuditRun,
  DecisionStatus,
  TraceLink,
} from '../../types/decisionTrace';
import { Badge, Button, Card, EmptyState } from '../ui/Primitives';

export interface DecisionRegistryProps {
  decisions: ArchitectureDecision[];
  traceLinksByDecision: Record<string, TraceLink[]>;
  auditsByDecision: Record<string, AuditRun[]>;
  onSelectDecision: (decisionId: string) => void;
  onCreateDecision: (input: {
    title: string;
    summary: string;
    status: DecisionStatus;
  }) => Promise<void>;
  onImportConfluence: (pageIdOrUrl: string) => Promise<void>;
}

export function DecisionRegistry({
  decisions,
  traceLinksByDecision,
  auditsByDecision,
  onSelectDecision,
  onCreateDecision,
  onImportConfluence,
}: DecisionRegistryProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | DecisionStatus>('all');

  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [status, setStatus] = useState<DecisionStatus>('draft');
  const [creating, setCreating] = useState(false);

  const [pageIdOrUrl, setPageIdOrUrl] = useState('');
  const [importing, setImporting] = useState(false);

  const filtered = decisions.filter((d) => {
    const matchesStatus = statusFilter === 'all' || d.status === statusFilter;
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q || d.title.toLowerCase().includes(q) || d.summary.toLowerCase().includes(q);
    return matchesStatus && matchesSearch;
  });

  async function handleCreateSubmit(e: SyntheticEvent) {
    e.preventDefault();
    if (!title.trim() || !summary.trim() || creating) return;
    setCreating(true);
    try {
      await onCreateDecision({ title: title.trim(), summary: summary.trim(), status });
      setTitle('');
      setSummary('');
      setStatus('draft');
    } finally {
      setCreating(false);
    }
  }

  async function handleImportSubmit(e: SyntheticEvent) {
    e.preventDefault();
    if (!pageIdOrUrl.trim() || importing) return;
    setImporting(true);
    try {
      await onImportConfluence(pageIdOrUrl.trim());
      setPageIdOrUrl('');
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-slate-900">Import Confluence ADR</h2>
          <p className="mt-1 text-xs text-slate-600">
            Enter a Confluence page ID or URL. Imported constraints require explicit approval before
            active audit evaluation.
          </p>
          <form onSubmit={(e) => void handleImportSubmit(e)} className="mt-3 flex gap-2">
            <input
              type="text"
              aria-label="Confluence page ID or URL"
              value={pageIdOrUrl}
              onChange={(e) => { setPageIdOrUrl(e.target.value); }}
              placeholder="e.g. 123456 or https://.../wiki/spaces/ARCH/pages/123456"
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
            <Button type="submit" loading={importing} disabled={!pageIdOrUrl.trim()}>
              {importing ? 'Importing...' : 'Import ADR'}
            </Button>
          </form>
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold text-slate-900">Create Decision Manually</h2>
          <form onSubmit={(e) => void handleCreateSubmit(e)} className="mt-3 space-y-2.5">
            <div className="flex gap-2">
              <input
                type="text"
                aria-label="Decision title"
                value={title}
                onChange={(e) => { setTitle(e.target.value); }}
                placeholder="ADR Title (e.g. Standardize on PostgreSQL)"
                className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
              />
              <select
                aria-label="Decision status"
                value={status}
                onChange={(e) => { setStatus(e.target.value as DecisionStatus); }}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
              >
                <option value="draft">draft</option>
                <option value="approved">approved</option>
                <option value="superseded">superseded</option>
                <option value="deprecated">deprecated</option>
              </select>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                aria-label="Decision summary"
                value={summary}
                onChange={(e) => { setSummary(e.target.value); }}
                placeholder="Concise architecture decision summary..."
                className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
              />
              <Button
                type="submit"
                loading={creating}
                disabled={!title.trim() || !summary.trim()}
              >
                Create
              </Button>
            </div>
          </form>
        </Card>
      </div>

      <Card className="p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-semibold text-slate-900">
            Decision Registry ({filtered.length})
          </h2>
          <div className="flex gap-2">
            <input
              type="search"
              aria-label="Search decisions"
              value={search}
              onChange={(e) => { setSearch(e.target.value); }}
              placeholder="Search title or summary..."
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
            />
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value as 'all' | DecisionStatus); }}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
            >
              <option value="all">All statuses</option>
              <option value="approved">Approved</option>
              <option value="draft">Draft</option>
              <option value="superseded">Superseded</option>
              <option value="deprecated">Deprecated</option>
            </select>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              title="No matching decisions"
              description="Try clearing your search filter, or import/create a new architecture decision above."
            />
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold uppercase text-slate-500">
                  <th className="py-2.5 pr-4">Title</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 pr-4">Owner</th>
                  <th className="py-2.5 pr-4">Linked Issues</th>
                  <th className="py-2.5">Last Audit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((decision) => {
                  const links = traceLinksByDecision[decision.id] ?? [];
                  const jiraCount = links.filter((l) => l.targetType === 'jira_issue').length;
                  const runs = auditsByDecision[decision.id] ?? [];
                  const lastRun = runs[runs.length - 1];

                  return (
                    <tr key={decision.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-4">
                        <button
                          type="button"
                          onClick={() => { onSelectDecision(decision.id); }}
                          className="font-medium text-indigo-700 hover:underline text-left"
                        >
                          {decision.title}
                        </button>
                      </td>
                      <td className="py-3 pr-4">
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
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-600">
                        {decision.ownerAccountId ?? 'Unassigned'}
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-700">{jiraCount}</td>
                      <td className="py-3 text-xs text-slate-600">
                        {lastRun ? lastRun.startedAt.slice(0, 10) : 'Never audited'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
