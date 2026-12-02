/**
 * Two kinds of hand-written types:
 * 1. The app's own shapes for household setup (role, wearer profile, pendant, contacts, invite, drill). The screens
 *    use these; services/household maps them to and from the real API (/circles, /devices, /me), so the screens did
 *    not change when setup moved to the real backend.
 * 2. PENDING BACKEND: endpoints the app needs that the live server does not have yet (PendingPaths below), written
 *    in the same shape as schema.d.ts so the client stays typed. When one reaches the server: run
 *    `npm run api:generate`, then delete it here.
 */
export type Role = 'wearer' | 'caregiver';
export type HouseholdCreateIn = { role: Role };
export type HouseholdOut = { id: string; role: Role };
export type PushTokenIn = { token: string; platform: 'ios' | 'android' | 'web' };

/** C1 (and D2): the wearer's basics. `call_as` is how the voice assistant addresses them. No address in v0. */
export type WearerProfileIn = {
  name: string;
  call_as?: string | null;
  /** ISO date, YYYY-MM-DD. Required. */
  date_of_birth: string;
  /** Language ids, e.g. ['en', 'ta']. */
  languages: string[];
  health_notes?: string | null;
  pacemaker: boolean;
};
export type WearerProfileOut = WearerProfileIn;
/** A consent record. `version` is the version of the consent text the person agreed to. */
export type ConsentIn = { version: string; via: 'app' | 'link' };
/** C2: the one-time code from the card in the box (from the QR, or typed). */
export type ClaimIn = { code: string };
/** `quarantined`: reported lost or replaced; it can no longer be used. */
export type ClaimState = 'unverified' | 'verified' | 'quarantined';
export type DeviceOut = { id: string; serial: string; claim_state: ClaimState; is_owner: boolean };
/** C3: a random challenge the pendant signs to prove it is genuine. */
export type ChallengeOut = { challenge: string };
/** C3: the signed challenge, and the Bluetooth id of the pendant this phone paired with (the gateway). */
export type ActivateIn = { signature: string; pendant_id: string };
/** C5, C6 (and D3): an emergency contact. Needs no account; how they are alerted is decided by Svaraa. */
export type ContactIn = {
  name: string;
  relationship?: string | null;
  /** With the plus, e.g. "+91". */
  country_code: string;
  mobile_number: string;
  /** Alerted on SOS (default true). The SOS plan needs one enabled contact, or the wearer's "nobody to alert". */
  sos_enabled?: boolean;
};
/** The whole list, in alert order. Saving replaces the list. */
export type ContactsIn = { contacts: ContactIn[] };
export type ContactsOut = ContactsIn;
/**
 * C7: invite someone to help. The app's names for the server's roles (services/household/wearerApi.ts maps them):
 * - `admin`: the server's `guardian` (sees status, edits settings; only the wearer invites one). The C7 screen still
 *   says Admin; renaming it to guardian is a screen change (docs/open-items.md).
 * - `viewer`: the server's `viewer` (sees alerts; app access per grant).
 * - `caregiver`: the server's `caretaker` role (helps day to day; reminders `write` by default). The app always says
 *   caregiver; the server's word is used only on the wire.
 */
export type InviteRole = 'admin' | 'viewer' | 'caregiver';
/** Per app access for a viewer or caregiver. A missing app is `off`. */
export type AppGrant = 'off' | 'read' | 'write';
export type Grants = Partial<Record<'notes' | 'reminders' | 'music', AppGrant>>;
/** Who the invite is for: the code only works when signed in with this number. */
export type Invitee = { countryCode: string; mobile: string };
export type InviteIn = { role: InviteRole; invitee: Invitee; grants?: Grants };
export type InviteOut = {
  code: string;
  url: string;
  role: InviteRole;
  expires_at: string;
  grants: Grants;
  /** Send back when the invitee confirms what they saw. */
  scope_version: number;
};
/** C8: an SOS drill. Alerts go to the emergency contacts marked DRILL; it passes when one of them answers. */
export type DrillStatus = 'waiting' | 'passed' | 'expired';
export type DrillOut = {
  id: string;
  status: DrillStatus;
  started_at: string;
  /** The drill fails if nobody answers by then (five minutes after the start). */
  expires_at: string;
  /** Name of the contact who answered, once passed. */
  acknowledged_by?: string | null;
};

/**
 * Endpoints the app needs that the live server does not have yet, in the same shape as schema.d.ts (see the note at
 * the top). None right now: news moved to the real API (GET /news, GET /news/filters).
 */
export type PendingPaths = Record<never, never>;
