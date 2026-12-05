import {
  ArchitectureDecisionSchema,
  AuditFindingSchema,
  HumanReviewActionSchema,
  type ArchitectureDecision,
  type AuditFinding,
  type HumanReviewAction,
} from './schemas';

type DecisionStatus = ArchitectureDecision['status'];
type FindingResolutionStatus = AuditFinding['resolutionStatus'];
type HumanReviewActionType = HumanReviewAction['action'];

export class InvalidReviewTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidReviewTransitionError';
  }
}

const ALLOWED_DECISION_TRANSITIONS: Record<DecisionStatus, readonly DecisionStatus[]> = {
  draft: ['approved', 'deprecated'],
  approved: ['superseded', 'deprecated'],
  superseded: [],
  deprecated: [],
};

/**
 * Returns true if an ArchitectureDecision may transition from currentStatus to nextStatus.
 */
export function canTransitionDecisionStatus(
  currentStatus: DecisionStatus,
  nextStatus: DecisionStatus,
): boolean {
  return ALLOWED_DECISION_TRANSITIONS[currentStatus].includes(nextStatus);
}

/**
 * Validates and applies a status transition to an ArchitectureDecision.
 */
export function transitionDecisionStatus(
  decision: ArchitectureDecision,
  nextStatus: DecisionStatus,
  actorAccountId: string,
  now: string,
): ArchitectureDecision {
  if (!canTransitionDecisionStatus(decision.status, nextStatus)) {
    throw new InvalidReviewTransitionError(
      `Cannot transition decision "${decision.id}" from "${decision.status}" to "${nextStatus}"`,
    );
  }

  return ArchitectureDecisionSchema.parse({
    ...decision,
    status: nextStatus,
    ...(decision.ownerAccountId === undefined ? { ownerAccountId: actorAccountId } : {}),
    updatedAt: now,
  });
}

const ALLOWED_TRANSITIONS: Record<FindingResolutionStatus, readonly HumanReviewActionType[]> = {
  open: ['accept', 'resolve', 'mark_false_positive'],
  accepted: ['resolve', 'mark_false_positive', 'reopen'],
  resolved: ['reopen'],
  false_positive: ['reopen'],
};

const ACTION_TARGET_STATUS: Record<HumanReviewActionType, FindingResolutionStatus> = {
  accept: 'accepted',
  resolve: 'resolved',
  mark_false_positive: 'false_positive',
  reopen: 'open',
};

/**
 * Returns true if the given HumanReviewActionType is valid for the finding's current status.
 */
export function canTransitionFinding(
  currentStatus: FindingResolutionStatus,
  action: HumanReviewActionType,
): boolean {
  return ALLOWED_TRANSITIONS[currentStatus].includes(action);
}

export interface ApplyReviewActionResult {
  finding: AuditFinding;
  reviewAction: HumanReviewAction;
}

/**
 * Validates and applies a HumanReviewAction to an AuditFinding, enforcing the
 * finding resolution state machine.
 */
export function applyHumanReviewAction(
  finding: AuditFinding,
  rawAction: unknown,
): ApplyReviewActionResult {
  const reviewAction = HumanReviewActionSchema.parse(rawAction);

  if (reviewAction.findingId !== finding.id) {
    throw new InvalidReviewTransitionError(
      `Review action findingId "${reviewAction.findingId}" does not match finding "${finding.id}"`,
    );
  }

  if (!canTransitionFinding(finding.resolutionStatus, reviewAction.action)) {
    throw new InvalidReviewTransitionError(
      `Cannot apply action "${reviewAction.action}" to finding in status "${finding.resolutionStatus}"`,
    );
  }

  const nextStatus = ACTION_TARGET_STATUS[reviewAction.action];
  const updatedFinding = AuditFindingSchema.parse({
    ...finding,
    resolutionStatus: nextStatus,
  });

  return {
    finding: updatedFinding,
    reviewAction,
  };
}
