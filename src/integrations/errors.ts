export type IntegrationErrorCode =
  | 'BAD_INPUT'
  | 'FORGE_PERMISSION_DENIED'
  | 'RESOURCE_NOT_FOUND'
  | 'BITBUCKET_UNAVAILABLE'
  | 'UPSTREAM_ERROR';

export class IntegrationError extends Error {
  readonly code: IntegrationErrorCode;
  readonly status?: number;

  constructor(code: IntegrationErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'IntegrationError';
    this.code = code;
    if (status !== undefined) {
      this.status = status;
    }
  }
}

export function mapHttpStatusToError(
  service: string,
  status: number,
  detail?: string,
): IntegrationError {
  if (status === 401 || status === 403) {
    return new IntegrationError(
      'FORGE_PERMISSION_DENIED',
      `${service} access denied (HTTP ${String(status)}). Check Forge app scopes and user permissions.`,
      status,
    );
  }
  if (status === 404) {
    return new IntegrationError(
      'RESOURCE_NOT_FOUND',
      `${service} resource not found (HTTP 404).`,
      status,
    );
  }
  const suffix = detail ? `: ${detail}` : '';
  return new IntegrationError(
    'UPSTREAM_ERROR',
    `${service} request failed with HTTP ${String(status)}${suffix}`,
    status,
  );
}
