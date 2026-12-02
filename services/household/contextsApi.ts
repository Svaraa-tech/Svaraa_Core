import { api, call, type components } from '@/services/api';
import { fromServerRole, type HouseholdRole } from './roles';

/**
 * A09: where the app goes after sign-in, decided by the server (GET /me/contexts). Call it before rendering
 * anything private, and again after accepting the terms or joining a household. (Backend name: circle.)
 *
 * Route names, in the order the server checks them:
 * - `accept_terms`: the current terms or privacy notice are not accepted yet (PR01, every role).
 * - `home` / `resume_setup`: the selected (or only) household. `resume_setup` = the wearer's setup is unfinished;
 *   `next_action` says which step.
 * - `choose_context`: several households and none selected (X02).
 * - `pending_request`: no household yet, waiting for approval (G04, V04, C04).
 * - `care_invite`: no household yet, an invitation waits for my number (IN02, see joinApi.getMyInvites).
 * - `intro`: a first-time account (A07). `choose_role`: otherwise (A08).
 */

type S = components['schemas'];
export type RouteName = S['RouteOut']['name'];

export type AppRoute = {
  name: RouteName;
  household_id: string | null;
  role: HouseholdRole | null;
  next_action: string | null;
};

export type HouseholdContext = {
  household_id: string;
  wearer_name: string | null;
  role: HouseholdRole;
  state: S['CircleState'];
  protected: boolean;
  next_action: string | null;
  setup_deferred: boolean;
  /** Consent, a verified pendant, an SOS plan and a passed practice. Never say SOS works when false. */
  safety_ready: boolean;
};

export type Contexts = {
  route: AppRoute;
  terms: S['TermsStatus'];
  households: HouseholdContext[];
  pending_requests: {
    household_id: string;
    wearer_name: string | null;
    role: HouseholdRole;
    requested_at: string;
  }[];
  pending_care_invites: number;
};

/** The routing gate. `selectedHouseholdId` = the household chosen last on this phone, if any. */
export async function getContexts(selectedHouseholdId?: string): Promise<Contexts> {
  const out = await call(
    api.GET('/api/v1/me/contexts', {
      params: { query: selectedHouseholdId ? { circle_id: selectedHouseholdId } : {} },
    }),
  );
  return {
    route: {
      name: out.route.name,
      household_id: out.route.circle_id,
      role: out.route.role ? fromServerRole(out.route.role) : null,
      next_action: out.route.next_action,
    },
    terms: out.terms,
    households: out.contexts.map((c) => ({
      household_id: c.circle_id,
      wearer_name: c.wearer_name,
      role: fromServerRole(c.role),
      state: c.circle_state,
      protected: c.protected,
      next_action: c.next_action,
      setup_deferred: c.setup_deferred ?? false,
      safety_ready: c.safety_ready ?? false,
    })),
    pending_requests: out.pending_requests.map((r) => ({
      household_id: r.circle_id,
      wearer_name: r.wearer_name,
      role: fromServerRole(r.role),
      requested_at: r.requested_at,
    })),
    pending_care_invites: out.pending_care_invites,
  };
}
