/**
 * Error codes the real backend sends (`error.code` in every error body, lowercase), plus two the app adds itself.
 * Typed as a Record so a new code must be listed here, and the tests then require English and Hindi text for it.
 */
const CODE_TABLE = {
  // Sign-in and phone number
  invalid_otp: true,
  otp_cooldown: true,
  rate_limited: true,
  invalid_mobile_number: true,
  invalid_country_code: true,
  invalid_google_token: true,
  google_email_unverified: true,
  mobile_number_taken: true,
  // Added by the app: Google sign-in on a phone (services/auth/google.ts).
  google_sign_in_unavailable: true,
  google_sign_in_failed: true,
  // Session
  missing_token: true,
  invalid_token: true,
  session_revoked: true,
  user_not_found: true,
  // Pendant claim and setup. PENDING BACKEND: codes agreed for the household APIs, not in docs/openapi.json yet.
  invalid_claim_code: true,
  device_already_claimed: true,
  consent_required: true,
  invalid_device_signature: true,
  invite_role_invalid: true,
  drill_not_found: true,
  drill_not_running: true,
  // Sign-in methods, terms and recovery (V2 contract, backend PR #27)
  link_proof_required: true,
  identity_taken: true,
  google_already_linked: true,
  last_sign_in_method: true,
  mobile_required: true,
  otp_required: true,
  legal_version_outdated: true,
  legal_text_changed: true,
  invalid_recovery_code: true,
  invalid_recovery_permit: true,
  // Invites and joining
  invite_number_mismatch: true,
  invite_expired: true,
  invite_used: true,
  invite_revoked: true,
  invite_scope_changed: true,
  invite_exists: true,
  invite_limit_reached: true,
  already_member: true,
  cannot_invite_self: true,
  reconfirmation_required: true,
  request_expired: true,
  request_closed: true,
  // Members, roles and access
  grants_not_applicable: true,
  grant_above_ceiling: true,
  cannot_change_own_access: true,
  version_conflict: true,
  role_offer_exists: true,
  role_offer_stale: true,
  role_offer_closed: true,
  resource_forbidden: true,
  write_revoked: true,
  // SOS plan
  sos_plan_required: true,
  solo_ack_outdated: true,
  // Pendant
  rebind_required: true,
  gateway_epoch_changed: true,
  installation_required: true,
  invalid_installation: true,
  device_quarantined: true,
  release_needs_device_proof: true,
  release_not_prepared: true,
  transfer_pending: true,
  not_the_gateway: true,
  invalid_observed_at: true,
  helper_must_be_guardian: true,
  step_not_assistable: true,
  // Retries with the same Idempotency-Key (services/api/authedFetch.ts)
  idempotency_key_reused: true,
  idempotency_in_progress: true,
  // Households, members and setup (FE-36)
  already_a_wearer: true,
  circle_limit_reached: true,
  too_many_pending: true,
  consent_version_outdated: true,
  name_required: true,
  date_of_birth_required: true,
  contact_is_wearer: true,
  contact_limit_reached: true,
  contact_not_found: true,
  invalid_role: true,
  invite_closed: true,
  member_invite_not_found: true,
  member_not_found: true,
  wearer_cannot_leave: true,
  wearer_cannot_be_removed: true,
  wearer_role_fixed: true,
  role_offer_not_found: true,
  assistance_not_found: true,
  // Reminders
  reminder_time_required: true,
  reminder_too_soon: true,
  reminder_too_far_ahead: true,
  reminder_runs_too_long: true,
  reminder_limit_reached: true,
  reminder_not_recurring: true,
  invalid_reminder_rule: true,
  invalid_timezone: true,
  invalid_circle_state: true,
  insufficient_role: true,
  circle_not_found: true,
  // Notes
  note_not_found: true,
  notes_unavailable: true,
  notes_daily_limit_reached: true,
  recording_too_long: true,
  note_not_failed: true,
  note_audio_gone: true,
  // Spotify
  spotify_error: true,
  spotify_playlist_not_listable: true,
  // Generic
  validation_error: true,
  bad_request: true,
  unauthorized: true,
  forbidden: true,
  not_found: true,
  conflict: true,
  service_unavailable: true,
  internal_error: true,
  // Added by the app: no connection, or an answer it cannot read.
  network_error: true,
  // Added by the app: the pendant (services/pendant).
  pendant_not_found: true,
  pendant_connect_failed: true,
  pendant_not_connected: true,
  unknown: true,
} as const;

export type ErrorCode = keyof typeof CODE_TABLE;
export const ERROR_CODES = Object.keys(CODE_TABLE) as ErrorCode[];

const KNOWN = new Set<string>(ERROR_CODES);

/** Codes that mean "this sign-in is over": the refresh token is no longer good. */
export const SESSION_ENDED_CODES: readonly ErrorCode[] = [
  'invalid_token',
  'session_revoked',
  'user_not_found',
];

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status?: number;
  /** Extra safe fields from the error body, such as `owner_hint` (a masked initial) for device_already_claimed. */
  readonly details?: Record<string, unknown>;
  constructor(code: ErrorCode, message?: string, status?: number, details?: Record<string, unknown>) {
    super(message ?? code);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/** i18n key for a code. A code the app does not know shows the generic message, never raw text from the server. */
export function errorMessageKey(code: string | undefined): string {
  return `errors.${code && KNOWN.has(code) ? code : 'unknown'}`;
}

/**
 * Turn whatever went wrong (an error body, a thrown error) into an ApiError.
 * The backend wraps errors as `{ error: { code, message } }`; a bare `{ code }` also works.
 */
export function toApiError(input: unknown, status?: number): ApiError {
  if (input instanceof ApiError) return input;
  const body = unwrap(input);
  if (body) {
    const known = typeof body.code === 'string' && KNOWN.has(body.code);
    const { code: _code, message: _message, ...details } = body as Record<string, unknown>;
    return new ApiError(
      known ? (body.code as ErrorCode) : fallbackFor(status),
      typeof body.message === 'string' ? body.message : undefined,
      status,
      Object.keys(details).length ? details : undefined,
    );
  }
  // fetch throws a TypeError when there is no network.
  if (input instanceof TypeError) return new ApiError('network_error', input.message);
  return new ApiError(fallbackFor(status), undefined, status);
}

function unwrap(input: unknown): { code?: unknown; message?: unknown } | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const o = input as { error?: unknown; code?: unknown };
  if (o.error && typeof o.error === 'object') return o.error as { code?: unknown; message?: unknown };
  return 'code' in o ? (o as { code?: unknown; message?: unknown }) : undefined;
}

function fallbackFor(status?: number): ErrorCode {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 422) return 'validation_error';
  if (status === 429) return 'rate_limited';
  if (status === 503) return 'service_unavailable';
  if (status !== undefined && status >= 500) return 'internal_error';
  if (status !== undefined && status >= 400) return 'bad_request';
  return 'unknown';
}
