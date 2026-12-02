import type { components } from '@/services/api/schema';
import {
  allSetups,
  legalOf,
  setupOf,
  userById,
  wearerIdOf,
  type CareRole,
  type HouseholdSetup,
  type MockInvite,
  type MockMember,
  type MockUser,
} from './db';

/**
 * The mock backend's care-household access (FE-36): invitations, joining, approval, members, the SOS plan, setup
 * deferral and setup help, terms acceptance and the routing gate. Plain functions over the mock database; routes.ts
 * turns them into endpoints. The rules follow the real backend (docs/openapi.json); every endpoint here is mocked
 * only while flags.household / flags.auth are 'mock'.
 */

type S = components['schemas'];
/** Why a mock call is refused. Tagged, so it is never mistaken for a response that also has `status` or `code`. */
export type Problem = { problem: true; status: number; code: string };
const problem = (status: number, code: string): Problem => ({ problem: true, status, code });
export const isProblem = (x: unknown): x is Problem => typeof x === 'object' && x !== null && 'problem' in x;

/** The code the mock accepts for the step-up OTP, like the dev server. */
export const STEP_UP_CODE = '0000';
const HOUR_MS = 3_600_000;
const INVITE_TTL_MS = 24 * HOUR_MS;
const REQUEST_TTL_MS = 24 * HOUR_MS;
const ASSIST_TTL_MS = 30 * 60_000;
const MAX_LIVE_INVITES = 5;

/** The current legal documents (PR01). Version and hash change together whenever the text changes. */
export const LEGAL_DOCUMENTS: S['LegalDocumentOut'][] = [
  {
    document: 'terms',
    version: '2026-11-v1',
    title: 'Terms of use',
    text: 'Mock terms of use. The real text comes from the server.',
    text_sha256: 'mock-terms-2026-11-v1',
  },
  {
    document: 'privacy_notice',
    version: '2026-11-v1',
    title: 'Privacy notice',
    text: 'Mock privacy notice. The real text comes from the server.',
    text_sha256: 'mock-privacy-2026-11-v1',
  },
];

/** The wording of "nobody to alert" (W16), shown before the wearer records it. */
export const SOLO_TEXT: S['SoloAckTextOut'] = {
  version: '2026-11-v1',
  text: 'I understand that nobody will be alerted when I press SOS, until I add an emergency contact.',
  text_sha256: 'mock-solo-2026-11-v1',
};

const now = () => new Date();
const iso = (d: Date) => d.toISOString();
const firstName = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] || null;
const masked = (e164: string) => `${e164.slice(0, 3)}•••••••${e164.slice(-2)}`;
const normalizeCode = (raw: string) =>
  raw
    .replace(/[^a-z0-9]/gi, '')
    .toUpperCase()
    .replace(/^SVR/, '');

// ---- terms (PR01) ----

export const termsRequired = (userId: string) =>
  LEGAL_DOCUMENTS.some((d) => !legalOf(userId).has(`${d.document}:${d.version}`));

export function acceptTerms(userId: string, body: unknown): S['LegalAcceptOut'] | Problem {
  const items = (body as Partial<S['LegalAcceptIn']> | undefined)?.acceptances;
  if (!Array.isArray(items) || items.length === 0) return problem(422, 'validation_error');
  for (const item of items) {
    const doc = LEGAL_DOCUMENTS.find((d) => d.document === item.document);
    if (!doc || doc.version !== item.version) return problem(409, 'legal_version_outdated');
    if (doc.text_sha256 !== item.text_sha256) return problem(409, 'legal_text_changed');
  }
  for (const item of items) legalOf(userId).add(`${item.document}:${item.version}`);
  return { terms_required: termsRequired(userId) };
}

// ---- who is in a household ----

export type Access = { householdId: string; setup: HouseholdSetup; role: 'wearer' | CareRole };

/** The caller's active role in a household, or undefined for a stranger, a pending request or someone who left. */
export function accessTo(userId: string, householdId: string): Access | undefined {
  const setup = setupOf(householdId);
  if (!setup) return undefined;
  if (wearerIdOf(householdId) === userId) return { householdId, setup, role: 'wearer' };
  const member = setup.members.find((m) => m.userId === userId && m.status === 'active');
  return member ? { householdId, setup, role: member.role } : undefined;
}

/** Every household the user is an active member of, the one they wear first. */
export function householdsOf(userId: string): Access[] {
  const out: Access[] = [];
  for (const [id] of allSetups()) {
    const a = accessTo(userId, id);
    if (a) out.push(a);
  }
  return out.sort((a, b) => Number(b.role === 'wearer') - Number(a.role === 'wearer'));
}

const managers = (role: Access['role']) => role === 'wearer' || role === 'guardian';
const requestLive = (m: MockMember) =>
  m.status === 'pending_approval' && (!m.pendingExpiresAt || new Date(m.pendingExpiresAt) > now());

function expireInvites(setup: HouseholdSetup): void {
  for (const i of setup.invites)
    if (i.status === 'pending' && new Date(i.expires_at) <= now()) i.status = 'expired';
}

// ---- invitations (sender side) ----

export function liveInvites(setup: HouseholdSetup): S['MemberInviteItem'][] {
  expireInvites(setup);
  return setup.invites
    .filter((i) => i.status === 'pending')
    .map((i) => ({
      invite_id: i.invite_id,
      role: i.role,
      grants: i.grants,
      scope_version: i.scope_version,
      mobile_masked: masked(i.mobile),
      created_by: i.createdBy,
      expires_at: i.expires_at,
    }));
}

const findInvite = (setup: HouseholdSetup, inviteId: string) =>
  setup.invites.find((i) => i.invite_id === inviteId);

export function revokeInvite(access: Access, inviteId: string, actorId: string): null | Problem {
  const invite = findInvite(access.setup, inviteId);
  if (!invite || invite.status !== 'pending') return problem(404, 'member_invite_not_found');
  if (access.role !== 'wearer' && invite.createdBy !== actorId) return problem(403, 'insufficient_role');
  invite.status = 'revoked';
  return null;
}

export function editInviteGrants(
  access: Access,
  inviteId: string,
  body: unknown,
): S['MemberInviteItem'] | Problem {
  const invite = findInvite(access.setup, inviteId);
  if (!invite || !['pending', 'redeemed'].includes(invite.status)) return problem(410, 'invite_closed');
  if (invite.role === 'guardian') return problem(400, 'grants_not_applicable');
  const grants = (body as { grants?: S['MemberInviteItem']['grants'] } | undefined)?.grants;
  if (!grants) return problem(422, 'validation_error');
  invite.grants = { notes: 'off', reminders: 'off', music: 'off', ...grants };
  invite.scope_version += 1;
  return liveInvites(access.setup).find((i) => i.invite_id === inviteId) ?? toItem(invite);
}

const toItem = (i: MockInvite): S['MemberInviteItem'] => ({
  invite_id: i.invite_id,
  role: i.role,
  grants: i.grants,
  scope_version: i.scope_version,
  mobile_masked: masked(i.mobile),
  created_by: i.createdBy,
  expires_at: i.expires_at,
});

export function reissueInvite(
  access: Access,
  inviteId: string,
  actorId: string,
  newId: () => string,
  newCode: () => string,
): S['MemberInviteOut'] | Problem {
  expireInvites(access.setup);
  const old = findInvite(access.setup, inviteId);
  if (!old) return problem(404, 'member_invite_not_found');
  if (access.role !== 'wearer' && old.createdBy !== actorId) return problem(403, 'insufficient_role');
  if (!['pending', 'expired'].includes(old.status)) return problem(409, 'invite_closed');
  old.status = 'revoked';
  const fresh: MockInvite = {
    ...old,
    invite_id: newId(),
    code: newCode(),
    status: 'pending',
    createdAt: iso(now()),
    expires_at: iso(new Date(Date.now() + INVITE_TTL_MS)),
  };
  access.setup.invites.push(fresh);
  return out(fresh);
}

const out = (i: MockInvite): S['MemberInviteOut'] => ({
  invite_id: i.invite_id,
  code: i.code,
  role: i.role,
  grants: i.grants,
  scope_version: i.scope_version,
  expires_at: i.expires_at,
});

/** Checks before a new invitation, as the server does. */
export function canInvite(access: Access, role: CareRole, mobile: string): null | Problem {
  if (!managers(access.role)) return problem(403, 'insufficient_role');
  if (role === 'guardian' && access.role !== 'wearer') return problem(403, 'insufficient_role');
  expireInvites(access.setup);
  const live = access.setup.invites.filter((i) => i.status === 'pending');
  if (live.some((i) => i.mobile === mobile)) return problem(409, 'invite_exists');
  if (live.length >= MAX_LIVE_INVITES) return problem(409, 'invite_limit_reached');
  const wearer = userById(wearerIdOf(access.householdId) ?? '');
  const memberNumbers = access.setup.members
    .filter((m) => m.status !== 'removed')
    .map((m) => userById(m.userId)?.mobile);
  if (wearer?.mobile === mobile || memberNumbers.includes(mobile)) return problem(409, 'already_member');
  return null;
}

// ---- invitations (recipient side) ----

type Found = { invite: MockInvite; setup: HouseholdSetup; householdId: string };

function findByCodeOrId(ref: { code?: string | null; invite_id?: string | null }): Found | undefined {
  for (const [householdId, setup] of allSetups()) {
    expireInvites(setup);
    const invite = setup.invites.find((i) =>
      ref.code ? normalizeCode(i.code) === normalizeCode(ref.code) : i.invite_id === ref.invite_id,
    );
    if (invite) return { invite, setup, householdId };
  }
  return undefined;
}

/** A live invitation sent to this user's verified number, or why not. */
function recipientInvite(
  user: MockUser,
  ref: { code?: string | null; invite_id?: string | null },
): Found | Problem {
  const found = findByCodeOrId(ref);
  if (!found) return problem(404, 'member_invite_not_found');
  const { status } = found.invite;
  if (status === 'expired') return problem(410, 'invite_expired');
  if (status === 'revoked') return problem(410, 'invite_revoked');
  if (status !== 'pending') return problem(410, 'invite_used');
  if (!user.mobile) return problem(409, 'mobile_required');
  if (user.mobile !== found.invite.mobile) return problem(403, 'invite_number_mismatch');
  return found;
}

function preview({ invite, setup, householdId }: Found): S['InvitePreviewOut'] {
  return {
    invite_id: invite.invite_id,
    circle_id: householdId,
    wearer_first_name: firstName(setup.wearer?.name),
    inviter_first_name: firstName(userById(invite.createdBy)?.display_name) ?? 'Someone',
    role: invite.role,
    grants: invite.grants,
    scope_version: invite.scope_version,
    expires_at: invite.expires_at,
  };
}

export function validateInvite(user: MockUser, body: unknown): S['InvitePreviewOut'] | Problem {
  const code = (body as { code?: string } | undefined)?.code;
  if (!code) return problem(422, 'validation_error');
  const found = recipientInvite(user, { code });
  return isProblem(found) ? found : preview(found);
}

/** GET /me/invites: open invitations sent to my verified number, newest first. */
export function myInvites(user: MockUser): S['InvitePreviewOut'][] {
  if (!user.mobile) return [];
  const found: Found[] = [];
  for (const [householdId, setup] of allSetups()) {
    expireInvites(setup);
    for (const invite of setup.invites)
      if (invite.status === 'pending' && invite.mobile === user.mobile)
        found.push({ invite, setup, householdId });
  }
  return found.sort((a, b) => b.invite.createdAt.localeCompare(a.invite.createdAt)).map(preview);
}

const requestOut = (f: Found, m: MockMember): S['JoinRequestOut'] => ({
  circle_id: f.householdId,
  invite_id: f.invite.invite_id,
  role: m.role,
  status: 'pending_approval',
  grants: f.invite.grants,
  scope_version: f.invite.scope_version,
});

export function redeemInvite(user: MockUser, body: unknown): S['JoinRequestOut'] | Problem {
  const b = (body ?? {}) as {
    code?: string | null;
    invite_id?: string | null;
    scope_version?: number | null;
  };
  if (!b.code === !b.invite_id) return problem(422, 'validation_error');
  const again = findByCodeOrId(b);
  if (again && again.invite.status === 'redeemed') {
    const mine = again.setup.members.find(
      (m) => m.userId === user.id && m.inviteId === again.invite.invite_id,
    );
    if (mine && mine.status !== 'removed') return requestOut(again, mine); // the same person retrying
  }
  const found = recipientInvite(user, b);
  if (isProblem(found)) return found;
  if (b.scope_version != null && b.scope_version !== found.invite.scope_version)
    return problem(409, 'invite_scope_changed');
  const existing = found.setup.members.find((m) => m.userId === user.id);
  if (existing && (existing.status === 'active' || requestLive(existing)))
    return problem(409, 'already_member');
  found.invite.status = 'redeemed';
  const member: MockMember = {
    userId: user.id,
    role: found.invite.role,
    status: 'pending_approval',
    grants: found.invite.grants,
    version: (existing?.version ?? 0) + 1,
    inviteId: found.invite.invite_id,
    confirmedScope: found.invite.scope_version,
    requestedAt: iso(now()),
    pendingExpiresAt: iso(new Date(Date.now() + REQUEST_TTL_MS)),
    joinedAt: null,
  };
  if (existing) Object.assign(existing, member);
  else found.setup.members.push(member);
  return requestOut(found, member);
}

function myRequest(user: MockUser, inviteId: string): { found: Found; member: MockMember } | Problem {
  const found = findByCodeOrId({ invite_id: inviteId });
  const member = found?.setup.members.find((m) => m.userId === user.id && m.inviteId === inviteId);
  if (!found || !member || member.status !== 'pending_approval')
    return problem(404, 'member_invite_not_found');
  if (!requestLive(member)) return problem(410, 'request_expired');
  return { found, member };
}

export function confirmInvite(
  user: MockUser,
  inviteId: string,
  body: unknown,
): S['JoinRequestOut'] | Problem {
  const mine = myRequest(user, inviteId);
  if (isProblem(mine)) return mine;
  const version = (body as { scope_version?: number } | undefined)?.scope_version;
  if (version !== mine.found.invite.scope_version) return problem(409, 'invite_scope_changed');
  mine.member.confirmedScope = version;
  mine.member.grants = mine.found.invite.grants;
  return requestOut(mine.found, mine.member);
}

export function declineInvite(user: MockUser, inviteId: string): null | Problem {
  const found = findByCodeOrId({ invite_id: inviteId });
  if (!found) return problem(404, 'member_invite_not_found');
  if (found.invite.status === 'pending') {
    if (found.invite.mobile !== user.mobile) return problem(404, 'member_invite_not_found');
    found.invite.status = 'rejected';
    return null;
  }
  const mine = myRequest(user, inviteId);
  if (isProblem(mine)) return mine;
  mine.member.status = 'removed';
  found.invite.status = 'rejected';
  return null;
}

export function myJoinRequests(user: MockUser): S['MyRequestOut'][] {
  const out: S['MyRequestOut'][] = [];
  for (const [householdId, setup] of allSetups())
    for (const m of setup.members) {
      if (m.userId !== user.id || !requestLive(m)) continue;
      const invite = m.inviteId ? findInvite(setup, m.inviteId) : undefined;
      out.push({
        circle_id: householdId,
        wearer_name: setup.wearer?.name ?? null,
        role: m.role,
        requested_at: m.requestedAt,
        expires_at: m.pendingExpiresAt,
        invite_id: m.inviteId,
        grants: invite?.grants ?? m.grants,
        scope_version: invite?.scope_version ?? null,
        needs_confirmation: !!invite && m.confirmedScope !== invite.scope_version,
      });
    }
  return out.sort((a, b) => b.requested_at.localeCompare(a.requested_at));
}

// ---- members (manager side) ----

export function listMembers(access: Access): S['MemberOut'][] {
  const wearerId = wearerIdOf(access.householdId) ?? '';
  const wearer = userById(wearerId);
  const rows: S['MemberOut'][] = [
    {
      user_id: wearerId,
      display_name: wearer?.display_name ?? access.setup.wearer?.name ?? null,
      mobile_masked: wearer?.mobile ? masked(wearer.mobile) : null,
      role: 'wearer',
      status: 'active',
      relationship: null,
      joined_at: access.setup.createdAt,
      grants: {},
      version: 1,
    },
  ];
  for (const m of access.setup.members) {
    const visible = m.status === 'active' || (managers(access.role) && requestLive(m));
    if (!visible) continue;
    const u = userById(m.userId);
    rows.push({
      user_id: m.userId,
      display_name: u?.display_name ?? null,
      mobile_masked: u?.mobile ? masked(u.mobile) : null,
      role: m.role,
      status: m.status,
      relationship: null,
      joined_at: m.joinedAt,
      grants: m.grants,
      version: m.version,
    });
  }
  return rows;
}

/** A step-up code is needed: missing -> 400 otp_required, wrong -> 401 invalid_otp. */
function checkOtp(body: unknown): null | Problem {
  const otp = (body as { otp?: string | null } | undefined)?.otp;
  if (!otp) return problem(400, 'otp_required');
  return otp === STEP_UP_CODE ? null : problem(401, 'invalid_otp');
}

function pendingRequest(access: Access, userId: string): MockMember | Problem {
  const m = access.setup.members.find((x) => x.userId === userId && x.status === 'pending_approval');
  if (!m) return problem(404, 'member_not_found');
  if (!requestLive(m)) return problem(410, 'request_expired');
  return m;
}

/** Who may decide on a request: the wearer always; a guardian only for a viewer or caregiver they invited. */
function mayDecide(access: Access, m: MockMember, actorId: string): boolean {
  if (access.role === 'wearer') return true;
  if (access.role !== 'guardian' || m.role === 'guardian') return false;
  const invite = m.inviteId ? findInvite(access.setup, m.inviteId) : undefined;
  return invite?.createdBy === actorId;
}

export function approveMember(
  access: Access,
  userId: string,
  actorId: string,
  body: unknown,
): null | Problem {
  const m = pendingRequest(access, userId);
  if (isProblem(m)) return m;
  if (!mayDecide(access, m, actorId)) return problem(403, 'insufficient_role');
  const invite = m.inviteId ? findInvite(access.setup, m.inviteId) : undefined;
  if (invite && m.confirmedScope !== invite.scope_version) return problem(409, 'reconfirmation_required');
  if (m.role === 'guardian') {
    const otp = checkOtp(body);
    if (otp) return otp;
  }
  m.status = 'active';
  m.joinedAt = iso(now());
  m.pendingExpiresAt = null;
  m.version += 1;
  if (invite) invite.status = 'approved';
  return null;
}

export function rejectMember(access: Access, userId: string, actorId: string): null | Problem {
  const m = pendingRequest(access, userId);
  if (isProblem(m)) return m;
  if (!mayDecide(access, m, actorId)) return problem(403, 'insufficient_role');
  m.status = 'removed';
  m.version += 1;
  const invite = m.inviteId ? findInvite(access.setup, m.inviteId) : undefined;
  if (invite) invite.status = 'rejected';
  return null;
}

/** Remove someone, or leave (your own id). Removing a guardian is the wearer's, with a step-up code. */
export function removeMember(access: Access, userId: string, actorId: string, body: unknown): null | Problem {
  if (userId === wearerIdOf(access.householdId))
    return problem(409, userId === actorId ? 'wearer_cannot_leave' : 'wearer_cannot_be_removed');
  const m = access.setup.members.find((x) => x.userId === userId && x.status !== 'removed');
  if (!m) return problem(404, 'member_not_found');
  if (userId !== actorId) {
    if (!managers(access.role)) return problem(403, 'insufficient_role');
    if (m.role === 'guardian' && m.status === 'active') {
      if (access.role !== 'wearer') return problem(403, 'insufficient_role');
      const otp = checkOtp(body);
      if (otp) return otp;
    }
  }
  m.status = 'removed';
  m.version += 1;
  return null;
}

// ---- SOS plan (W11 to W18) ----

export function sosPlan(setup: HouseholdSetup): S['SosPlanOut'] {
  const enabled = setup.contacts.filter((c) => c.sos_enabled).length;
  return {
    ready: enabled >= 1 || setup.soloAck !== null,
    enabled_contacts: enabled,
    solo_acknowledged_at: setup.soloAck?.at ?? null,
    solo_ack_version: setup.soloAck?.version ?? null,
    regional_route_available: false, // no regional ambulance integration exists yet (W18)
  };
}

export function recordSolo(access: Access, body: unknown): S['SosPlanOut'] | Problem {
  if (access.role !== 'wearer') return problem(403, 'insufficient_role');
  const b = (body ?? {}) as Partial<S['SoloAckIn']>;
  if (b.version !== SOLO_TEXT.version || b.text_sha256 !== SOLO_TEXT.text_sha256)
    return problem(409, 'solo_ack_outdated');
  access.setup.soloAck ??= { version: SOLO_TEXT.version, at: iso(now()) };
  return sosPlan(access.setup);
}

export function withdrawSolo(access: Access): S['SosPlanOut'] | Problem {
  if (access.role !== 'wearer') return problem(403, 'insufficient_role');
  if (access.setup.soloAck && !access.setup.contacts.some((c) => c.sos_enabled))
    return problem(409, 'sos_plan_required');
  access.setup.soloAck = null;
  return sosPlan(access.setup);
}

// ---- setup deferral (PD03) and setup help (AS01 to AS03) ----

export function setDeferred(access: Access, deferred: boolean): null | Problem {
  if (access.role !== 'wearer') return problem(403, 'insufficient_role');
  if (deferred && !['pending_pairing', 'active'].includes(access.setup.state))
    return problem(409, 'invalid_circle_state');
  access.setup.deferredAt = deferred ? (access.setup.deferredAt ?? iso(now())) : null;
  return null;
}

const ASSISTABLE = ['pair_device', 'device_checks'] as const;

export function liveAssistance(setup: HouseholdSetup): S['AssistanceOut'][] {
  return setup.assistance
    .filter((a) => !a.endedAt && new Date(a.expires_at) > now())
    .map(({ endedAt: _e, ...a }) => a);
}

export function allowAssistance(
  access: Access,
  body: unknown,
  newId: () => string,
): S['AssistanceOut'] | Problem {
  if (access.role !== 'wearer') return problem(403, 'insufficient_role');
  const b = (body ?? {}) as Partial<S['AssistanceIn']>;
  const steps = [...new Set(b.steps ?? ASSISTABLE)];
  if (steps.length === 0 || steps.some((s) => !(ASSISTABLE as readonly string[]).includes(s)))
    return problem(400, 'step_not_assistable');
  const helper = access.setup.members.find(
    (m) => m.userId === b.helper_user_id && m.role === 'guardian' && m.status === 'active',
  );
  if (!helper) return problem(409, 'helper_must_be_guardian');
  const otp = checkOtp(body);
  if (otp) return otp;
  const granted = {
    id: newId(),
    helper_user_id: helper.userId,
    steps,
    expires_at: iso(new Date(Date.now() + ASSIST_TTL_MS)),
    endedAt: null,
  };
  access.setup.assistance.push(granted);
  const { endedAt: _e, ...shown } = granted;
  return shown;
}

export function endAssistance(access: Access, assistanceId: string, actorId: string): null | Problem {
  const a = access.setup.assistance.find((x) => x.id === assistanceId && !x.endedAt);
  if (!a) return problem(404, 'assistance_not_found');
  if (access.role !== 'wearer' && a.helper_user_id !== actorId) return problem(403, 'insufficient_role');
  a.endedAt = iso(now());
  return null;
}

// ---- Home and the routing gate (A09) ----

export function homeItem(a: Access): S['HomeCircle'] {
  const s = a.setup;
  const isProtected = s.drills.some((d) => d.status === 'passed');
  return {
    id: a.householdId,
    wearer_name: s.wearer?.name ?? null,
    state: s.state,
    my_role: a.role,
    protected: isProtected,
    next_action: null,
    notices: [],
    steps: [],
    pending_members: managers(a.role) ? s.members.filter(requestLive).length : 0,
    setup_deferred: s.deferredAt !== null,
    safety_ready: s.state === 'active' && isProtected,
  };
}

const everMember = (userId: string) =>
  allSetups().some(([id, s]) => wearerIdOf(id) === userId || s.members.some((m) => m.userId === userId));

export function contexts(user: MockUser, selected: string | null): S['ContextsOut'] {
  const terms = LEGAL_DOCUMENTS.map((d) => ({
    document: d.document,
    version: d.version,
    title: d.title,
    text_sha256: d.text_sha256,
    accepted: legalOf(user.id).has(`${d.document}:${d.version}`),
  }));
  const required = terms.some((t) => !t.accepted);
  const list = householdsOf(user.id).map(homeItem);
  const ctxs: S['ContextOut'][] = list.map((h) => ({
    circle_id: h.id,
    wearer_name: h.wearer_name,
    role: h.my_role,
    circle_state: h.state,
    protected: h.protected,
    next_action: h.next_action,
    setup_deferred: h.setup_deferred,
    safety_ready: h.safety_ready,
  }));
  const requests = myJoinRequests(user).map((r) => ({
    circle_id: r.circle_id,
    wearer_name: r.wearer_name,
    role: r.role,
    requested_at: r.requested_at,
  }));
  const invites = myInvites(user);
  const route = (name: S['RouteOut']['name'], extra?: Partial<S['RouteOut']>): S['RouteOut'] => ({
    name,
    circle_id: null,
    role: null,
    next_action: null,
    ...extra,
  });
  let chosen: S['RouteOut'];
  const pick = ctxs.find((c) => c.circle_id === selected) ?? (ctxs.length === 1 ? ctxs[0] : undefined);
  if (required) chosen = route('accept_terms');
  else if (pick) {
    const unfinished =
      pick.role === 'wearer' && !pick.setup_deferred && (pick.circle_state !== 'active' || !pick.protected);
    chosen = route(unfinished ? 'resume_setup' : 'home', {
      circle_id: pick.circle_id,
      role: pick.role,
      next_action: pick.next_action,
    });
  } else if (ctxs.length > 1) chosen = route('choose_context');
  else if (requests[0])
    chosen = route('pending_request', { circle_id: requests[0].circle_id, role: requests[0].role });
  else if (invites.length > 0) chosen = route('care_invite');
  else chosen = route(everMember(user.id) ? 'choose_role' : 'intro');
  return {
    route: chosen,
    terms: { required, documents: terms },
    contexts: ctxs,
    pending_requests: requests,
    pending_care_invites: invites.length,
  };
}
