"use server";

import { withPlatformSessionReauth } from "./auth-session";
import { assertSameOrigin } from "./csrf";
import { getPlatformLocale } from "./locale";
import { beginPlatformPasskeyConfirmation } from "./mfa";
import type { PasskeyCeremonyStartState } from "./mfa-action-state";

/**
 * Begin the assertion one of the signed-in operator's passkeys proves them
 * with, for a form that asks for a proof before it changes anything. The
 * browser has the passkey make it with what this answers, and the form's own
 * Action sends it to the API.
 */
export const beginPasskeyConfirmationAction =
  async (): Promise<PasskeyCeremonyStartState> => {
    await assertSameOrigin();
    const locale = await getPlatformLocale();

    const result = await withPlatformSessionReauth(() =>
      beginPlatformPasskeyConfirmation(locale)
    );

    return result.ok
      ? { message: "", ok: true, optionsJson: result.optionsJson }
      : { message: result.message, ok: false };
  };
