import { api, call } from '@/services/api';
import { verifyOtpAndSignIn } from '@/services/auth/authApi';
import { createInvite, saveContacts } from '@/services/household/wearerApi';
import { mockSetupOf } from '@/services/mocks/db';
import { DEMO_CODE } from '@/services/mocks/routes';
import { createWearerHousehold, INDIA, useMockBackend } from '@/test-utils/backend';

/** FE-35: the app against the V2 contract (backend PR #27), on the mock backend. */
let householdId = '';
const headers: { method: string; path: string; key: string | null }[] = [];
const RAVI = { countryCode: '+91', mobile: '9812345601' };
const contact = (name: string, mobile: string) => ({ name, country_code: '+91', mobile_number: mobile });

beforeEach(async () => {
  headers.length = 0;
  await useMockBackend((f) => async (input, init) => {
    // Clone, so reading the headers here does not use up the body.
    const req = input instanceof Request ? input.clone() : new Request(input as RequestInfo, init);
    headers.push({
      method: req.method,
      path: new URL(req.url).pathname,
      key: req.headers.get('idempotency-key'),
    });
    return f(input, init);
  });
  await verifyOtpAndSignIn(INDIA, DEMO_CODE);
  householdId = await createWearerHousehold();
});

describe('C7 invite', () => {
  it('sends the number, maps the app roles to the server roles and back', async () => {
    const caregiver = await createInvite(householdId, 'caregiver', RAVI);
    expect(caregiver).toMatchObject({
      role: 'caregiver',
      scope_version: 1,
      grants: { notes: 'read', reminders: 'write', music: 'read' },
    });
    const admin = await createInvite(householdId, 'admin', { countryCode: '+91', mobile: '9812345602' });
    expect(admin.role).toBe('admin');
    expect(mockSetupOf(householdId)?.invites.map((i) => i.role)).toEqual(['caretaker', 'guardian']);
  });

  it('allows one open invite per number', async () => {
    await createInvite(householdId, 'viewer', RAVI);
    await expect(createInvite(householdId, 'viewer', RAVI)).rejects.toMatchObject({
      code: 'invite_exists',
    });
  });

  it('refuses without a number, before calling the server', async () => {
    await expect(createInvite(householdId, 'viewer')).rejects.toMatchObject({ code: 'validation_error' });
    expect(headers.some((h) => h.path.endsWith('/member-invites'))).toBe(false);
  });
});

describe('emergency contacts and the SOS plan', () => {
  it('replaces a full list without ever removing the last contact', async () => {
    const five = ['01', '02', '03', '04', '05'].map((n) => contact(`Old ${n}`, `98123444${n}`));
    await saveContacts(householdId, five);
    const next = ['11', '12', '13', '14', '15'].map((n) => contact(`New ${n}`, `98123444${n}`));
    await saveContacts(householdId, next);
    expect(mockSetupOf(householdId)?.contacts.map((c) => c.name)).toEqual(next.map((c) => c.name));
  });

  it('answers 409 sos_plan_required for the last SOS contact', async () => {
    await saveContacts(householdId, [contact('Meera', '9812344410')]);
    const [only] = await call(
      api.GET('/api/v1/circles/{circle_id}/contacts', { params: { path: { circle_id: householdId } } }),
    );
    await expect(
      call(
        api.DELETE('/api/v1/circles/{circle_id}/contacts/{contact_id}', {
          params: { path: { circle_id: householdId, contact_id: only?.id ?? '' } },
        }),
      ),
    ).rejects.toMatchObject({ code: 'sos_plan_required' });
  });
});

describe('Idempotency-Key', () => {
  it('is sent on every write outside sign-in, never on reads or sign-in', async () => {
    await saveContacts(householdId, [contact('Meera', '9812344410')]);
    const writes = headers.filter((h) => h.method !== 'GET' && !h.path.startsWith('/api/v1/auth/'));
    expect(writes.length).toBeGreaterThan(0);
    for (const w of writes) expect(w.key).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(writes.map((w) => w.key)).size).toBe(writes.length);
    const others = headers.filter((h) => h.method === 'GET' || h.path.startsWith('/api/v1/auth/'));
    expect(others.some((h) => h.path.startsWith('/api/v1/auth/'))).toBe(true);
    expect(others.every((h) => h.key === null)).toBe(true);
  });
});
