import { api, call, type components } from '@/services/api';
import { realHouseholdId } from './householdApi';

/**
 * The SOS plan (W11 to W18): who is alerted when the wearer presses SOS. It is ready with at least one emergency
 * contact who has SOS alerts on, or with the wearer's own "nobody to alert" acknowledgement (W16). Members never
 * count. (Backend name: circle.)
 */

export type SosPlan = components['schemas']['SosPlanOut'];
/** The exact wording of "nobody to alert", with its version and hash to send back once the wearer agrees. */
export type SoloText = components['schemas']['SoloAckTextOut'];

const path = async (householdId: string) => ({
  params: { path: { circle_id: await realHouseholdId(householdId) } },
});

/**
 * W11, W15: whether the plan is ready. `regional_route_available` stays false until a real ambulance integration
 * exists (W18): never promise one.
 */
export async function getSosPlan(householdId: string): Promise<SosPlan> {
  return call(api.GET('/api/v1/circles/{circle_id}/sos-plan', await path(householdId)));
}

/** W16: the wording to show before the wearer records that there is nobody to alert. */
export async function getSoloText(householdId: string): Promise<SoloText> {
  return call(api.GET('/api/v1/circles/{circle_id}/sos-plan/solo-text', await path(householdId)));
}

/**
 * W16: the wearer, personally, records that there is nobody to alert (wearer only). Send back the `version` and
 * `text_sha256` of the wording shown; `409 solo_ack_outdated` means it changed, so show it again.
 */
export async function recordNobodyToAlert(householdId: string, shown: SoloText): Promise<SosPlan> {
  return call(
    api.POST('/api/v1/circles/{circle_id}/sos-plan/solo', {
      ...(await path(householdId)),
      body: { version: shown.version, text_sha256: shown.text_sha256 },
    }),
  );
}

/** Withdraw "nobody to alert". Refused with `409 sos_plan_required` while there is no enabled contact. */
export async function withdrawNobodyToAlert(householdId: string): Promise<SosPlan> {
  return call(api.DELETE('/api/v1/circles/{circle_id}/sos-plan/solo', await path(householdId)));
}
