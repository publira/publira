import { RETURN_TO_HEADER_NAME } from "@publira/utils/login-path";
import type * as NextNavigationModule from "next/navigation";
import { expect, vi } from "vitest";

/**
 * What `next/headers` answers for a request the proxy recorded as `/series`
 * and that carries no cookie, which is all the redirect to sign-in reads.
 */
export const requestWithoutSession = {
  cookies: () => Promise.resolve({ get: () => null }),
  headers: () =>
    Promise.resolve(new Headers({ [RETURN_TO_HEADER_NAME]: "/series" })),
};

/**
 * Leaves the next call of an Action without a session. A test file that mocks
 * `next/navigation` passes its `redirect` too: the real one ends the Action by
 * throwing, and a mock that only records the call lets the write run after it.
 */
export const endSessionOnce = async (
  getAccessToken: { mockResolvedValueOnce: (token: string) => void },
  redirect?: {
    mockImplementationOnce: (
      implementation: typeof NextNavigationModule.redirect
    ) => void;
  }
): Promise<void> => {
  getAccessToken.mockResolvedValueOnce("");

  if (redirect) {
    const navigation =
      await vi.importActual<typeof NextNavigationModule>("next/navigation");

    redirect.mockImplementationOnce(navigation.redirect);
  }
};

/** Checks that an Action ended in the redirect to sign-in. */
export const expectSignInRedirect = async (
  action: Promise<unknown>
): Promise<void> => {
  await expect(action).rejects.toMatchObject({
    digest: expect.stringMatching(
      /^NEXT_REDIRECT;.*;\/login\?next=%2Fseries&reason=session_revoked;/u
    ),
  });
};
