import { acceptLegalDocuments, getLegalDocuments } from '@/services/auth/legalApi';
import { verifyOtpAndSignIn, type PhoneNumber } from '@/services/auth/authApi';
import { useSession } from '@/services/auth/session';
import { getContexts } from '@/services/household/contextsApi';
import { forgetHousehold } from '@/services/household/householdApi';
import {
  askToJoin,
  checkInviteCode,
  confirmInviteScope,
  declineInvite,
  getMyInvites,
  getMyJoinRequests,
} from '@/services/household/joinApi';
import {
  approveMember,
  cancelInvite,
  changeInviteGrants,
  listMembers,
  listOpenInvites,
  reissueInvite,
  rejectMember,
  removeMember,
} from '@/services/household/membersApi';
import {
  allowSetupHelp,
  deferSetup,
  endSetupHelp,
  getSetupHelp,
  resumeSetup,
} from '@/services/household/setupApi';
import {
  getSoloText,
  getSosPlan,
  recordNobodyToAlert,
  withdrawNobodyToAlert,
} from '@/services/household/sosPlanApi';
import { createInvite, saveContacts } from '@/services/household/wearerApi';
import { DEMO_CODE } from '@/services/mocks/routes';
import { STEP_UP_CODE } from '@/services/mocks/access';
import { createWearerHousehold, INDIA, useMockBackend } from '@/test-utils/backend';

/** FE-36: the onboarding services against the mock backend. Several people take turns, each signing in. */
const RAVI: PhoneNumber = { countryCode: '+91', mobile: '9812345601' };
const NEHA: PhoneNumber = { countryCode: '+91', mobile: '9812345602' };

async function signInAs(p: PhoneNumber): Promise<string> {
  forgetHousehold();
  await verifyOtpAndSignIn(p, DEMO_CODE);
  await acceptLegalDocuments(await getLegalDocuments());
  return useSession.getState().userId as string;
}

let householdId = '';
let wearerId = '';

beforeEach(async () => {
  await useMockBackend();
  wearerId = await signInAs(INDIA);
  householdId = await createWearerHousehold();
});

async function joinAs(p: PhoneNumber, role: 'guardian' | 'viewer' | 'caregiver'): Promise<string> {
  await signInAs(INDIA);
  await createInvite(householdId, role === 'guardian' ? 'admin' : role, p);
  const id = await signInAs(p);
  const [invite] = await getMyInvites();
  await askToJoin({ inviteId: invite?.invite_id ?? '' }, invite?.scope_version);
  await signInAs(INDIA);
  await approveMember(householdId, id, role === 'guardian' ? STEP_UP_CODE : undefined);
  return id;
}

describe('terms and routing (PR01, A09)', () => {
  it('asks for the terms first, then routes a new account to the intro', async () => {
    await verifyOtpAndSignIn(RAVI, DEMO_CODE);
    expect((await getContexts()).route.name).toBe('accept_terms');
    const docs = await getLegalDocuments();
    expect(docs.map((d) => d.document)).toEqual(['terms', 'privacy_notice']);
    expect(await acceptLegalDocuments(docs, 'hi')).toEqual({ termsRequired: false });
    expect((await getContexts()).route).toEqual({
      name: 'intro',
      household_id: null,
      role: null,
      next_action: null,
    });
  });

  it('refuses terms that changed since they were shown', async () => {
    await verifyOtpAndSignIn(RAVI, DEMO_CODE);
    const [terms] = await getLegalDocuments();
    await expect(acceptLegalDocuments([{ ...terms!, text_sha256: 'old' }])).rejects.toMatchObject({
      code: 'legal_text_changed',
    });
  });

  it('sends a wearer with unfinished setup back to it', async () => {
    const ctx = await getContexts();
    expect(ctx.route).toMatchObject({ name: 'resume_setup', household_id: householdId, role: 'wearer' });
    expect(ctx.households[0]).toMatchObject({ role: 'wearer', safety_ready: false });
  });
});

describe('joining by invitation (IN01, IN02, G/V/C 01 to 05, M02)', () => {
  it('finds the invitation by number, asks to join, waits, and lands home once approved', async () => {
    await createInvite(householdId, 'caregiver', RAVI);
    const raviId = await signInAs(RAVI);
    expect((await getContexts()).route.name).toBe('care_invite');
    const [invite] = await getMyInvites();
    expect(invite).toMatchObject({ role: 'caregiver', household_id: householdId, wearer_first_name: 'Asha' });
    expect(invite?.grants).toEqual({ notes: 'read', reminders: 'write', music: 'read' });

    const request = await askToJoin({ inviteId: invite!.invite_id }, invite!.scope_version);
    expect(request).toMatchObject({ role: 'caregiver', status: 'pending_approval' });
    expect(await getMyInvites()).toEqual([]);
    expect((await getContexts()).route).toMatchObject({ name: 'pending_request', role: 'caregiver' });
    expect(await getMyJoinRequests()).toEqual([expect.objectContaining({ needs_confirmation: false })]);

    await signInAs(INDIA);
    const members = await listMembers(householdId);
    expect(members.map((m) => [m.role, m.status])).toEqual([
      ['wearer', 'active'],
      ['caregiver', 'pending_approval'],
    ]);
    await approveMember(householdId, raviId);

    await signInAs(RAVI);
    expect((await getContexts()).route).toMatchObject({
      name: 'home',
      household_id: householdId,
      role: 'caregiver',
    });
  });

  it('shows a code only to the number it was sent to', async () => {
    const { code } = await createInvite(householdId, 'viewer', RAVI);
    await signInAs(NEHA);
    await expect(checkInviteCode(code)).rejects.toMatchObject({ code: 'invite_number_mismatch' });
    await signInAs(RAVI);
    expect(await checkInviteCode(code.toLowerCase())).toMatchObject({ role: 'viewer' });
  });

  it('needs the step-up code to approve a guardian', async () => {
    await createInvite(householdId, 'admin', RAVI);
    const raviId = await signInAs(RAVI);
    const [invite] = await getMyInvites();
    await askToJoin({ inviteId: invite!.invite_id });
    await signInAs(INDIA);
    await expect(approveMember(householdId, raviId)).rejects.toMatchObject({ code: 'otp_required' });
    await expect(approveMember(householdId, raviId, '9999')).rejects.toMatchObject({ code: 'invalid_otp' });
    await approveMember(householdId, raviId, STEP_UP_CODE);
    expect((await listMembers(householdId)).find((m) => m.user_id === raviId)).toMatchObject({
      role: 'guardian',
      status: 'active',
    });
  });

  it('asks the person to confirm grants changed after they asked to join', async () => {
    const sent = await createInvite(householdId, 'viewer', RAVI);
    const raviId = await signInAs(RAVI);
    const asked = await askToJoin({ code: sent.code });
    await signInAs(INDIA);
    expect(await listOpenInvites(householdId)).toEqual([]); // already used to ask, so no longer open
    const changed = await changeInviteGrants(householdId, asked.invite_id, {
      notes: 'off',
      reminders: 'read',
      music: 'read',
    });
    expect(changed.scope_version).toBe(2);
    await expect(approveMember(householdId, raviId)).rejects.toMatchObject({
      code: 'reconfirmation_required',
    });

    await signInAs(RAVI);
    const [request] = await getMyJoinRequests();
    expect(request).toMatchObject({ needs_confirmation: true, scope_version: 2 });
    await confirmInviteScope(request!.invite_id!, 2);
    await signInAs(INDIA);
    await approveMember(householdId, raviId);
  });

  it('lets the invited person say no, and the wearer reject, reissue or cancel', async () => {
    await createInvite(householdId, 'viewer', RAVI);
    await signInAs(RAVI);
    const [invite] = await getMyInvites();
    await declineInvite(invite!.invite_id);
    expect(await getMyInvites()).toEqual([]);

    await signInAs(INDIA);
    const nehaInvite = await createInvite(householdId, 'viewer', NEHA);
    const [open] = await listOpenInvites(householdId);
    const fresh = await reissueInvite(householdId, open!.invite_id);
    expect(fresh.code).not.toBe(nehaInvite.code);
    expect(fresh.url).toContain(encodeURIComponent(fresh.code));
    const nehaId = await signInAs(NEHA);
    await expect(checkInviteCode(nehaInvite.code)).rejects.toMatchObject({ code: 'invite_revoked' });
    await askToJoin({ code: fresh.code });
    await signInAs(INDIA);
    await rejectMember(householdId, nehaId);
    expect((await listMembers(householdId)).map((m) => m.role)).toEqual(['wearer']);

    await createInvite(householdId, 'viewer', NEHA);
    const [again] = await listOpenInvites(householdId);
    await cancelInvite(householdId, again!.invite_id);
    expect(await listOpenInvites(householdId)).toEqual([]);
  });
});

describe('members (M03, G12)', () => {
  it('removes a guardian with the step-up code, lets a viewer leave, and never lets the wearer leave', async () => {
    const guardianId = await joinAs(RAVI, 'guardian');
    const viewerId = await joinAs(NEHA, 'viewer');
    await expect(removeMember(householdId, guardianId)).rejects.toMatchObject({ code: 'otp_required' });
    await removeMember(householdId, guardianId, STEP_UP_CODE);
    await expect(removeMember(householdId, wearerId)).rejects.toMatchObject({ code: 'wearer_cannot_leave' });

    await signInAs(NEHA);
    await removeMember(householdId, viewerId);
    expect((await getContexts()).route.name).toBe('choose_role');
  });
});

describe('SOS plan (W11 to W18)', () => {
  it('is ready with "nobody to alert", which cannot be withdrawn without a contact', async () => {
    expect(await getSosPlan(householdId)).toMatchObject({ ready: false, regional_route_available: false });
    const text = await getSoloText(householdId);
    await expect(recordNobodyToAlert(householdId, { ...text, version: 'old' })).rejects.toMatchObject({
      code: 'solo_ack_outdated',
    });
    expect(await recordNobodyToAlert(householdId, text)).toMatchObject({ ready: true, enabled_contacts: 0 });
    await expect(withdrawNobodyToAlert(householdId)).rejects.toMatchObject({ code: 'sos_plan_required' });
    await saveContacts(householdId, [{ name: 'Meera', country_code: '+91', mobile_number: '9812344410' }]);
    expect(await withdrawNobodyToAlert(householdId)).toMatchObject({ ready: true, enabled_contacts: 1 });
  });

  it('only the wearer records it', async () => {
    await joinAs(RAVI, 'guardian');
    await signInAs(RAVI);
    const text = await getSoloText(householdId);
    await expect(recordNobodyToAlert(householdId, text)).rejects.toMatchObject({ code: 'insufficient_role' });
  });
});

describe('setup deferral (PD03) and setup help (AS01 to AS03)', () => {
  it('goes Home with the apps, then back to setup', async () => {
    await deferSetup(householdId);
    expect((await getContexts()).route.name).toBe('home');
    await resumeSetup(householdId);
    expect((await getContexts()).route.name).toBe('resume_setup');
  });

  it('lets an active guardian help for a while, with the step-up code', async () => {
    const viewerId = await joinAs(NEHA, 'viewer');
    await expect(allowSetupHelp(householdId, viewerId, STEP_UP_CODE)).rejects.toMatchObject({
      code: 'helper_must_be_guardian',
    });
    const guardianId = await joinAs(RAVI, 'guardian');
    await expect(allowSetupHelp(householdId, guardianId, '9999')).rejects.toMatchObject({
      code: 'invalid_otp',
    });
    const help = await allowSetupHelp(householdId, guardianId, STEP_UP_CODE, ['pair_device']);
    expect(help).toMatchObject({ helper_user_id: guardianId, steps: ['pair_device'] });
    expect(await getSetupHelp(householdId)).toHaveLength(1);

    await signInAs(RAVI);
    await endSetupHelp(householdId, help.id); // the helper can end it too
    expect(await getSetupHelp(householdId)).toEqual([]);
  });
});
