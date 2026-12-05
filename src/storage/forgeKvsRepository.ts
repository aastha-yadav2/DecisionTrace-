import { kvs, WhereConditions } from '@forge/kvs';
import {
  ArchitectureConstraintSchema,
  ArchitectureDecisionSchema,
  AuditFindingSchema,
  AuditRunSchema,
  HumanReviewActionSchema,
  TraceLinkSchema,
  type ArchitectureConstraint,
  type ArchitectureDecision,
  type AuditFinding,
  type AuditRun,
  type HumanReviewAction,
  type TraceLink,
} from '../domain';
import type {
  AuditLock,
  AuditSnapshot,
  BitbucketAuthStatus,
  DecisionTraceRepository,
  InstallationContext,
  ManualEvidenceEntry,
  PageRequest,
  PageResult,
} from './repository';

const DEFAULT_PAGE_LIMIT = 25;
const MAX_PAGE_LIMIT = 100;

export interface KvsClient {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  getSecret<T>(key: string): Promise<T | undefined>;
  setSecret(key: string, value: unknown): Promise<void>;
  deleteSecret(key: string): Promise<void>;
  query(): {
    where(field: 'key', condition: ReturnType<typeof WhereConditions.beginsWith>): {
      limit(limit: number): {
        cursor(cursor: string): {
          getMany(): Promise<{ results: Array<{ key: string; value: unknown }>; nextCursor?: string }>;
        };
        getMany(): Promise<{ results: Array<{ key: string; value: unknown }>; nextCursor?: string }>;
      };
    };
  };
}

function sanitizeSegment(value: string): string {
  const cleaned = value.trim().replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!cleaned) {
    throw new Error('Storage key segment cannot be empty');
  }
  return cleaned;
}

function clampLimit(limit?: number): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_PAGE_LIMIT;
  }
  return Math.max(1, Math.min(MAX_PAGE_LIMIT, Math.floor(limit)));
}

function scopedKey(ctx: InstallationContext, ...parts: string[]): string {
  const inst = sanitizeSegment(ctx.installationId);
  const sanitizedParts = parts.map(sanitizeSegment);
  return `inst:${inst}:${sanitizedParts.join(':')}`;
}

export class ForgeKvsRepository implements DecisionTraceRepository {
  private readonly store: KvsClient;

  constructor(store: KvsClient = kvs) {
    this.store = store;
  }

  private async queryByPrefix<T>(
    prefix: string,
    page?: PageRequest,
    parser?: (raw: unknown) => T,
  ): Promise<PageResult<T>> {
    const limit = clampLimit(page?.limit);
    const builder = this.store
      .query()
      .where('key', WhereConditions.beginsWith(prefix))
      .limit(limit);

    const response = page?.cursor
      ? await builder.cursor(page.cursor).getMany()
      : await builder.getMany();

    const items = response.results.map((entry) =>
      parser ? parser(entry.value) : (entry.value as T),
    );

    return {
      items,
      ...(response.nextCursor !== undefined ? { nextCursor: response.nextCursor } : {}),
    };
  }

  async listDecisions(
    ctx: InstallationContext,
    page?: PageRequest,
  ): Promise<PageResult<ArchitectureDecision>> {
    return this.queryByPrefix(
      scopedKey(ctx, 'decision') + ':',
      page,
      (raw) => ArchitectureDecisionSchema.parse(raw),
    );
  }

  async getDecision(
    ctx: InstallationContext,
    decisionId: string,
  ): Promise<ArchitectureDecision | null> {
    const raw = await this.store.get<unknown>(scopedKey(ctx, 'decision', decisionId));
    return raw === undefined ? null : ArchitectureDecisionSchema.parse(raw);
  }

  async saveDecision(ctx: InstallationContext, decision: ArchitectureDecision): Promise<void> {
    const validated = ArchitectureDecisionSchema.parse(decision);
    await this.store.set(scopedKey(ctx, 'decision', validated.id), validated);
  }

  async listConstraintsByDecision(
    ctx: InstallationContext,
    decisionId: string,
    page?: PageRequest,
  ): Promise<PageResult<ArchitectureConstraint>> {
    return this.queryByPrefix(
      scopedKey(ctx, 'constraint', decisionId) + ':',
      page,
      (raw) => ArchitectureConstraintSchema.parse(raw),
    );
  }

  async saveConstraint(ctx: InstallationContext, constraint: ArchitectureConstraint): Promise<void> {
    const validated = ArchitectureConstraintSchema.parse(constraint);
    await this.store.set(
      scopedKey(ctx, 'constraint', validated.decisionId, validated.id),
      validated,
    );
  }

  async listTraceLinksByDecision(
    ctx: InstallationContext,
    decisionId: string,
    page?: PageRequest,
  ): Promise<PageResult<TraceLink>> {
    return this.queryByPrefix(
      scopedKey(ctx, 'tracelink', decisionId) + ':',
      page,
      (raw) => TraceLinkSchema.parse(raw),
    );
  }

  async saveTraceLink(ctx: InstallationContext, link: TraceLink): Promise<void> {
    const validated = TraceLinkSchema.parse(link);
    await this.store.set(scopedKey(ctx, 'tracelink', validated.decisionId, validated.id), validated);
  }

  async deleteTraceLink(
    ctx: InstallationContext,
    decisionId: string,
    linkId: string,
  ): Promise<boolean> {
    const key = scopedKey(ctx, 'tracelink', decisionId, linkId);
    const existing = await this.store.get<unknown>(key);
    if (existing === undefined) {
      return false;
    }
    await this.store.delete(key);
    return true;
  }

  async listManualEvidenceByDecision(
    ctx: InstallationContext,
    decisionId: string,
    page?: PageRequest,
  ): Promise<PageResult<ManualEvidenceEntry>> {
    return this.queryByPrefix<ManualEvidenceEntry>(
      scopedKey(ctx, 'manualev', decisionId) + ':',
      page,
    );
  }

  async saveManualEvidence(ctx: InstallationContext, entry: ManualEvidenceEntry): Promise<void> {
    await this.store.set(
      scopedKey(ctx, 'manualev', entry.decisionId, entry.evidence.id),
      entry,
    );
  }

  async listAuditRunsByDecision(
    ctx: InstallationContext,
    decisionId: string,
    page?: PageRequest,
  ): Promise<PageResult<AuditRun>> {
    return this.queryByPrefix(
      scopedKey(ctx, 'auditbydec', decisionId) + ':',
      page,
      (raw) => AuditRunSchema.parse(raw),
    );
  }

  async listAllAuditRuns(
    ctx: InstallationContext,
    page?: PageRequest,
  ): Promise<PageResult<AuditRun>> {
    return this.queryByPrefix(
      scopedKey(ctx, 'auditrun') + ':',
      page,
      (raw) => AuditRunSchema.parse(raw),
    );
  }

  async getAuditSnapshot(
    ctx: InstallationContext,
    auditRunId: string,
  ): Promise<AuditSnapshot | null> {
    const raw = await this.store.get<AuditSnapshot>(scopedKey(ctx, 'auditsnap', auditRunId));
    return raw ?? null;
  }

  async saveAuditSnapshot(ctx: InstallationContext, snapshot: AuditSnapshot): Promise<void> {
    const validatedRun = AuditRunSchema.parse(snapshot.auditRun);
    await this.store.set(scopedKey(ctx, 'auditrun', validatedRun.id), validatedRun);
    await this.store.set(
      scopedKey(ctx, 'auditbydec', validatedRun.decisionId, validatedRun.id),
      validatedRun,
    );
    await this.store.set(scopedKey(ctx, 'auditsnap', validatedRun.id), {
      ...snapshot,
      auditRun: validatedRun,
    });
  }

  async listFindingsByAudit(
    ctx: InstallationContext,
    auditRunId: string,
    page?: PageRequest,
  ): Promise<PageResult<AuditFinding>> {
    return this.queryByPrefix(
      scopedKey(ctx, 'findingbyaudit', auditRunId) + ':',
      page,
      (raw) => AuditFindingSchema.parse(raw),
    );
  }

  async listAllFindings(
    ctx: InstallationContext,
    page?: PageRequest,
  ): Promise<PageResult<AuditFinding>> {
    return this.queryByPrefix(
      scopedKey(ctx, 'finding') + ':',
      page,
      (raw) => AuditFindingSchema.parse(raw),
    );
  }

  async getFinding(ctx: InstallationContext, findingId: string): Promise<AuditFinding | null> {
    const raw = await this.store.get<unknown>(scopedKey(ctx, 'finding', findingId));
    return raw === undefined ? null : AuditFindingSchema.parse(raw);
  }

  async saveFinding(ctx: InstallationContext, finding: AuditFinding): Promise<void> {
    const validated = AuditFindingSchema.parse(finding);
    await this.store.set(scopedKey(ctx, 'finding', validated.id), validated);
    await this.store.set(
      scopedKey(ctx, 'findingbyaudit', validated.auditRunId, validated.id),
      validated,
    );
  }

  async listReviewActionsByFinding(
    ctx: InstallationContext,
    findingId: string,
    page?: PageRequest,
  ): Promise<PageResult<HumanReviewAction>> {
    return this.queryByPrefix(
      scopedKey(ctx, 'reviewaction', findingId) + ':',
      page,
      (raw) => HumanReviewActionSchema.parse(raw),
    );
  }

  async saveReviewAction(ctx: InstallationContext, action: HumanReviewAction): Promise<void> {
    const validated = HumanReviewActionSchema.parse(action);
    await this.store.set(
      scopedKey(ctx, 'reviewaction', validated.findingId, validated.id),
      validated,
    );
  }

  async acquireAuditLock(
    ctx: InstallationContext,
    decisionId: string,
    lockId: string,
    ttlMs: number,
  ): Promise<boolean> {
    const key = scopedKey(ctx, 'auditlock', decisionId);
    const now = Date.now();
    const existing = await this.store.get<AuditLock>(key);

    if (existing && Date.parse(existing.expiresAt) > now && existing.lockId !== lockId) {
      return false;
    }

    const lock: AuditLock = {
      decisionId,
      lockId,
      acquiredAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString(),
    };
    await this.store.set(key, lock);

    const confirmed = await this.store.get<AuditLock>(key);
    return confirmed?.lockId === lockId;
  }

  async releaseAuditLock(
    ctx: InstallationContext,
    decisionId: string,
    lockId: string,
  ): Promise<void> {
    const key = scopedKey(ctx, 'auditlock', decisionId);
    const existing = await this.store.get<AuditLock>(key);
    if (existing?.lockId === lockId) {
      await this.store.delete(key);
    }
  }

  async getBitbucketAuthStatus(ctx: InstallationContext): Promise<BitbucketAuthStatus> {
    const statusKey = scopedKey(ctx, 'config', 'bitbucket_auth');
    const status = await this.store.get<BitbucketAuthStatus>(statusKey);
    if (status?.configured) {
      return status;
    }
    const secret = await this.store.getSecret<{ token?: string }>(
      scopedKey(ctx, 'secret', 'bitbucket_token'),
    );
    return { configured: Boolean(secret?.token) };
  }

  async getBitbucketToken(ctx: InstallationContext): Promise<string | null> {
    const secret = await this.store.getSecret<{ token?: string }>(
      scopedKey(ctx, 'secret', 'bitbucket_token'),
    );
    return secret?.token && secret.token.trim().length > 0 ? secret.token : null;
  }

  async setBitbucketToken(
    ctx: InstallationContext,
    token: string,
    updatedAt: string,
  ): Promise<void> {
    const cleaned = token.trim();
    if (!cleaned) {
      throw new Error('Bitbucket token cannot be empty');
    }
    await this.store.setSecret(scopedKey(ctx, 'secret', 'bitbucket_token'), { token: cleaned });
    await this.store.set(scopedKey(ctx, 'config', 'bitbucket_auth'), {
      configured: true,
      updatedAt,
      updatedBy: ctx.accountId,
    } satisfies BitbucketAuthStatus);
  }

  async deleteBitbucketToken(ctx: InstallationContext): Promise<void> {
    await this.store.deleteSecret(scopedKey(ctx, 'secret', 'bitbucket_token'));
    await this.store.delete(scopedKey(ctx, 'config', 'bitbucket_auth'));
  }
}
