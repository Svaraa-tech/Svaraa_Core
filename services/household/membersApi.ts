import { api, call, type components, type Grants } from '@/services/api';
import { realHouseholdId } from './householdApi';
import { fromServerRole, toGrants, type CareRole, type HouseholdRole } from './roles';

/**
 * The people of a household, from the side of the wearer or a guardian (M01 to M03, W20, IN03, G07 to G09):
 * members and join requests, approving, rejecting and removing, and the open invitations. (Backend name: circle.)
 *
 * Who may do what is decided by the server: the wearer approves and removes anyone; a guardian approves only the
 * viewers and caregivers they invited, and cannot remove a guardian (`403 insufficient_role`). Approving or removing
 * a guardian needs the wearer's step-up code (`requestStepUpCode`, then `otp`).
 */

type S = components['schemas'];

export type Member = {
  user_id: string;
  display_name: string | null;
  mobile_masked: string | null;
  role: HouseholdRole;
  /** `pending_approval` = a join request (only the wearer and guardians see these). */
  status: 'active' | 'pending_approval' | 'removed';
  relationship: string | null;
  joined_at: string | null;
  grants: Grants;
  /** Send back when changing grants, so a change made by someone else first is caught. */
  version: number;
};

export type OpenInvite = {
  invite_id: string;
  role: CareRole;
  grants: Grants;
  scope_version: number;
  mobile_masked: string | null;
  created_by: string;
  expires_at: string;
};

/** A fresh invitation code. The code is shown only now, so share it straight away. */
export type InviteCode = {
  invite_id: string;
  code: string;
  url: string;
  role: CareRole;
  grants: Grants;
  scope_version: number;
  expires_at: string;
};

/**
 * The link put in an invitation message. PENDING BACKEND: there is no join page or app link at svaraa.ai yet, so the
 * link only carries the code for the app to read (svaraa.ai/i/<code>); the code can always be typed in.
 */
export const inviteUrl = (code: string) => `https://svaraa.ai/i/${encodeURIComponent(code)}`;

export const toInviteCode = (i: S['MemberInviteOut']): InviteCode => ({
  invite_id: i.invite_id,
  code: i.code,
  url: inviteUrl(i.code),
  role: fromServerRole(i.role),
  grants: toGrants(i.grants),
  scope_version: i.scope_version,
  expires_at: i.expires_at,
});

const household = async (id: string) => ({ circle_id: await realHouseholdId(id) });
const otpBody = (otp?: string) => (otp ? { otp } : undefined);

/** M01: the members, plus join requests for the wearer and guardians. The wearer comes first. */
export async function listMembers(householdId: string): Promise<Member[]> {
  const rows = await call(
    api.GET('/api/v1/circles/{circle_id}/members', { params: { path: await household(householdId) } }),
  );
  return rows.map((m) => ({
    user_id: m.user_id,
    display_name: m.display_name,
    mobile_masked: m.mobile_masked,
    role: fromServerRole(m.role),
    status: m.status,
    relationship: m.relationship,
    joined_at: m.joined_at,
    grants: toGrants(m.grants),
    version: m.version,
  }));
}

/**
 * M02: approve a join request. A guardian needs the wearer's step-up `otp` (`400 otp_required` without it).
 * Errors: `reconfirmation_required` (they must review changed grants first), `request_expired`, `insufficient_role`.
 */
export async function approveMember(householdId: string, userId: string, otp?: string): Promise<void> {
  await call(
    api.POST('/api/v1/circles/{circle_id}/members/{user_id}/approve', {
      params: { path: { ...(await household(householdId)), user_id: userId } },
      body: otpBody(otp),
    }),
  );
}

export async function rejectMember(householdId: string, userId: string): Promise<void> {
  await call(
    api.POST('/api/v1/circles/{circle_id}/members/{user_id}/reject', {
      params: { path: { ...(await household(householdId)), user_id: userId } },
    }),
  );
}

/**
 * M03: remove someone, or leave (G12, V12, C14) with your own user id. Removing a guardian is the wearer's, with a
 * step-up `otp`. The wearer can never leave or be removed (`409 wearer_cannot_leave`). Emergency contacts stay.
 */
export async function removeMember(householdId: string, userId: string, otp?: string): Promise<void> {
  await call(
    api.POST('/api/v1/circles/{circle_id}/members/{user_id}/remove', {
      params: { path: { ...(await household(householdId)), user_id: userId } },
      body: otpBody(otp),
    }),
  );
}

/** W20: the household's open invitations (wearer or guardian). */
export async function listOpenInvites(householdId: string): Promise<OpenInvite[]> {
  const rows = await call(
    api.GET('/api/v1/circles/{circle_id}/member-invites', { params: { path: await household(householdId) } }),
  );
  return rows.map((i) => ({
    invite_id: i.invite_id,
    role: fromServerRole(i.role),
    grants: toGrants(i.grants),
    scope_version: i.scope_version,
    mobile_masked: i.mobile_masked,
    created_by: i.created_by,
    expires_at: i.expires_at,
  }));
}

/** Cancel an open invitation. The wearer cancels any; a guardian only their own. */
export async function cancelInvite(householdId: string, inviteId: string): Promise<void> {
  await call(
    api.DELETE('/api/v1/circles/{circle_id}/member-invites/{invite_id}', {
      params: { path: { ...(await household(householdId)), invite_id: inviteId } },
    }),
  );
}

/**
 * Change what an invitation grants (viewers and caregivers only). The role never changes. If the person already
 * asked to join, they must confirm the new grants before anyone can approve them.
 */
export async function changeInviteGrants(
  householdId: string,
  inviteId: string,
  grants: Grants,
): Promise<OpenInvite> {
  const i = await call(
    api.PATCH('/api/v1/circles/{circle_id}/member-invites/{invite_id}', {
      params: { path: { ...(await household(householdId)), invite_id: inviteId } },
      body: { grants },
    }),
  );
  return {
    invite_id: i.invite_id,
    role: fromServerRole(i.role),
    grants: toGrants(i.grants),
    scope_version: i.scope_version,
    mobile_masked: i.mobile_masked,
    created_by: i.created_by,
    expires_at: i.expires_at,
  };
}

/** IN03: send an expired (or still open) invitation again, with a new code. The old code stops working. */
export async function reissueInvite(householdId: string, inviteId: string): Promise<InviteCode> {
  return toInviteCode(
    await call(
      api.POST('/api/v1/circles/{circle_id}/member-invites/{invite_id}/reissue', {
        params: { path: { ...(await household(householdId)), invite_id: inviteId } },
      }),
    ),
  );
}
