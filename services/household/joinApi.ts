import { api, call, type components, type Grants } from '@/services/api';
import { fromServerRole, toGrants, type CareRole, type HouseholdRole } from './roles';

/**
 * Joining a household as a guardian, viewer or caregiver (IN01, IN02, G01 to G05, V01 to V05, C01 to C04), from the
 * invited person's side. An invitation works only for the verified number it was sent to; the server answers
 * `403 invite_number_mismatch` to anyone else and shows them nothing. (Backend name: circle.)
 */

type S = components['schemas'];

/** What an invitation offers, shown before the person asks to join. Nothing is used up by looking. */
export type InvitePreview = {
  invite_id: string;
  household_id: string;
  wearer_first_name: string | null;
  inviter_first_name: string;
  role: CareRole;
  grants: Grants;
  /** Send back when asking to join; the inviter may change the grants in between. */
  scope_version: number;
  expires_at: string;
};

/** A request to join, waiting for the wearer (or the guardian who invited) to approve it. Lapses after 24 hours. */
export type JoinRequest = {
  household_id: string;
  invite_id: string;
  role: CareRole;
  status: 'pending_approval';
  grants: Grants;
  scope_version: number;
};

export type MyJoinRequest = {
  household_id: string;
  wearer_name: string | null;
  role: HouseholdRole;
  requested_at: string;
  expires_at: string | null;
  invite_id: string | null;
  grants: Grants;
  scope_version: number | null;
  /** The inviter changed the grants after the request: show them again, then confirmInviteScope. */
  needs_confirmation: boolean;
};

const toPreview = (p: S['InvitePreviewOut']): InvitePreview => ({
  invite_id: p.invite_id,
  household_id: p.circle_id,
  wearer_first_name: p.wearer_first_name,
  inviter_first_name: p.inviter_first_name,
  role: fromServerRole(p.role),
  grants: toGrants(p.grants),
  scope_version: p.scope_version,
  expires_at: p.expires_at,
});

const toRequest = (r: S['JoinRequestOut']): JoinRequest => ({
  household_id: r.circle_id,
  invite_id: r.invite_id,
  role: fromServerRole(r.role),
  status: 'pending_approval',
  grants: toGrants(r.grants),
  scope_version: r.scope_version,
});

/** IN01: invitations sent to my verified number, newest first. For someone who installed the app without the code. */
export async function getMyInvites(): Promise<InvitePreview[]> {
  return (await call(api.GET('/api/v1/me/invites'))).map(toPreview);
}

/** G02, V02, C02: check a typed or linked code (IN02). Errors: `invite_number_mismatch`, `invite_expired`, ... */
export async function checkInviteCode(code: string): Promise<InvitePreview> {
  return toPreview(await call(api.POST('/api/v1/member-invites/validate', { body: { code } })));
}

/**
 * G03, V03, C03: ask to join, by the code or by an invitation from getMyInvites. Send the `scope_version` shown, so
 * a change made in between is caught (`409 invite_scope_changed`). Asking again returns the same request.
 */
export async function askToJoin(
  invite: { code: string } | { inviteId: string },
  scopeVersion?: number,
): Promise<JoinRequest> {
  const ref = 'code' in invite ? { code: invite.code } : { invite_id: invite.inviteId };
  const body = { ...ref, ...(scopeVersion === undefined ? {} : { scope_version: scopeVersion }) };
  return toRequest(await call(api.POST('/api/v1/member-invites/redeem', { body })));
}

/** While waiting: accept the grants the inviter changed (`needs_confirmation`). Until then approval is refused. */
export async function confirmInviteScope(inviteId: string, scopeVersion: number): Promise<JoinRequest> {
  return toRequest(
    await call(
      api.POST('/api/v1/member-invites/{invite_id}/confirm', {
        params: { path: { invite_id: inviteId } },
        body: { scope_version: scopeVersion },
      }),
    ),
  );
}

/** M09: say no, before or after asking to join. Nothing is shared. */
export async function declineInvite(inviteId: string): Promise<void> {
  await call(
    api.POST('/api/v1/member-invites/{invite_id}/decline', { params: { path: { invite_id: inviteId } } }),
  );
}

/** G04, V04, C04: my requests still waiting for approval, newest first. */
export async function getMyJoinRequests(): Promise<MyJoinRequest[]> {
  return (await call(api.GET('/api/v1/me/join-requests'))).map((r) => ({
    household_id: r.circle_id,
    wearer_name: r.wearer_name,
    role: fromServerRole(r.role),
    requested_at: r.requested_at,
    expires_at: r.expires_at,
    invite_id: r.invite_id,
    grants: toGrants(r.grants),
    scope_version: r.scope_version,
    needs_confirmation: r.needs_confirmation,
  }));
}
