import { api, call, type components } from '@/services/api';

/**
 * PR01: the terms of use and privacy notice every role accepts, and the step-up code for sensitive actions.
 * The document text comes from the server and is legal text, not an error message, so it is shown as sent.
 */

export type LegalDocument = components['schemas']['LegalDocumentOut'];

/** The current documents (no sign-in needed). Show each, then accept them together. */
export const getLegalDocuments = () => call(api.GET('/api/v1/legal/documents'));

/**
 * Accept the documents shown, with the `version` and `text_sha256` each was shown at. `409 legal_version_outdated`
 * or `legal_text_changed` = they changed meanwhile: load and show them again. `locale` = the language they were
 * shown in ('en' or 'hi'). Returns whether any document still needs accepting.
 */
export async function acceptLegalDocuments(
  shown: LegalDocument[],
  locale = 'en',
): Promise<{ termsRequired: boolean }> {
  const out = await call(
    api.POST('/api/v1/me/legal-acceptances', {
      body: {
        acceptances: shown.map((d) => ({
          document: d.document,
          version: d.version,
          text_sha256: d.text_sha256,
        })),
        locale,
      },
    }),
  );
  return { termsRequired: out.terms_required };
}

/**
 * Send a step-up code to the signed-in person's own number (60 second cooldown). Needed before approving, promoting,
 * demoting or removing a guardian, allowing setup help, and other sensitive actions; send it back as `otp`.
 */
export async function requestStepUpCode(): Promise<void> {
  await call(api.POST('/api/v1/me/step-up'));
}
