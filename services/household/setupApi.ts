import { api, call, type components } from '@/services/api';
import { realHouseholdId } from './householdApi';

/**
 * Wearer setup choices beyond the C screens (backend name: circle):
 * - PD03: use the apps before the pendant arrives. Routing then goes Home with safety shown as not ready; claiming a
 *   pendant ends it.
 * - AS01 to AS03: the wearer lets a guardian help with pairing and the checks for 30 minutes, on the wearer's own
 *   phone. The guardian sends the wearer's `installation_id` with the usual device calls. Consent, "nobody to alert"
 *   and the practice SOS stay the wearer's own.
 */

export type SetupHelp = components['schemas']['AssistanceOut'];
/** The steps a guardian may help with. */
export type HelpStep = 'pair_device' | 'device_checks';

const path = async (householdId: string) => ({ circle_id: await realHouseholdId(householdId) });

/** PD03: set the pendant up later (wearer only). Refused before consent (`409 invalid_circle_state`). */
export async function deferSetup(householdId: string): Promise<void> {
  await call(
    api.POST('/api/v1/circles/{circle_id}/setup/defer', { params: { path: await path(householdId) } }),
  );
}

/** Go back to the setup steps. */
export async function resumeSetup(householdId: string): Promise<void> {
  await call(
    api.DELETE('/api/v1/circles/{circle_id}/setup/defer', { params: { path: await path(householdId) } }),
  );
}

/**
 * AS01: let an active guardian help for 30 minutes (wearer only, with the wearer's step-up `otp`). Both steps unless
 * `steps` names fewer. Errors: `helper_must_be_guardian`, `step_not_assistable`, `otp_required`, `invalid_otp`.
 */
export async function allowSetupHelp(
  householdId: string,
  helperUserId: string,
  otp: string,
  steps?: HelpStep[],
): Promise<SetupHelp> {
  return call(
    api.POST('/api/v1/circles/{circle_id}/setup-assistance', {
      params: { path: await path(householdId) },
      body: { helper_user_id: helperUserId, otp, ...(steps ? { steps } : {}) },
    }),
  );
}

/** Help allowed right now (AS02 checks this before showing the guardian the setup steps). */
export async function getSetupHelp(householdId: string): Promise<SetupHelp[]> {
  return call(
    api.GET('/api/v1/circles/{circle_id}/setup-assistance', { params: { path: await path(householdId) } }),
  );
}

/** End the help now (the wearer or the helper). */
export async function endSetupHelp(householdId: string, helpId: string): Promise<void> {
  await call(
    api.DELETE('/api/v1/circles/{circle_id}/setup-assistance/{assistance_id}', {
      params: { path: { ...(await path(householdId)), assistance_id: helpId } },
    }),
  );
}
