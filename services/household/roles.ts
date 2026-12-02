import type { components, Grants } from '@/services/api';

type ServerRole = components['schemas']['CircleRole'];

/**
 * A person's role in a household, in the app's words. The backend's `caretaker` is the app's caregiver; the other
 * three names are the same. The server's word appears only here, where the app talks to it.
 */
export type HouseholdRole = 'wearer' | 'guardian' | 'viewer' | 'caregiver';
/** The roles someone can be invited as (everyone but the wearer). */
export type CareRole = Exclude<HouseholdRole, 'wearer'>;

export function fromServerRole(role: 'guardian' | 'viewer' | 'caretaker'): CareRole;
export function fromServerRole(role: ServerRole): HouseholdRole;
export function fromServerRole(role: ServerRole): HouseholdRole {
  return role === 'caretaker' ? 'caregiver' : role;
}

export const toServerRole = (role: CareRole): 'guardian' | 'viewer' | 'caretaker' =>
  role === 'caregiver' ? 'caretaker' : role;

/** Grants as the server sends them (any app name, and loosely typed on some responses) as the app's Grants. */
export const toGrants = (grants: Record<string, unknown>): Grants => grants as Grants;
