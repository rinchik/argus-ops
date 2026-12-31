/**
 * Sanitized SSH failure categories (R.23). Worker code throws
 * `SshError` with one of these codes; the pi-rpc gate,
 * execution server and extension surface the code (never raw
 * stderr, host keys or credential material) to the model and
 * the operator. A failed command never implies the host is
 * offline — transport, identity and execution failures are
 * distinct categories.
 */
export type SshErrorCode =
  | 'unknown_alias'
  | 'unsupported_action'
  | 'policy_denied'
  | 'approval_required'
  | 'approval_unavailable'
  | 'gateway_failure'
  | 'timeout'
  | 'host_key_mismatch'
  | 'auth_failed'
  | 'remote_missing'
  | 'remote_nonzero'
  | 'no_log_configured'
  | 'cancelled'
  | 'probe_failed';

export class SshError extends Error {
  readonly code: SshErrorCode;
  /** Sanitized, operator-facing detail (no secrets, no raw
   *  stderr beyond short fixed phrases). */
  readonly detail?: string;
  /** Remote exit status when the command itself failed. */
  readonly exitCode?: number;

  constructor(code: SshErrorCode, detail?: string, exitCode?: number) {
    super(detail ?? code);
    this.name = 'SshError';
    this.code = code;
    this.detail = detail;
    this.exitCode = exitCode;
  }
}
