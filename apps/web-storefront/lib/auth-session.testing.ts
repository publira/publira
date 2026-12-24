import { Code, ConnectError } from "@publira/api-client/errors";
import { vi } from "vitest";
import type { Mock } from "vitest";

import type * as AuthSessionModule from "./auth-session";

type WithPublicSessionReauth = typeof AuthSessionModule.withPublicSessionReauth;

/**
 * A stand-in for `withPublicSessionReauth` that runs the call it is given, and
 * records the locale, return path, and tenant the Action wrapped it with.
 */
export const createSessionReauthMock = (): Mock<WithPublicSessionReauth> =>
  vi.fn<WithPublicSessionReauth>((_locale, _returnTo, run) => run());

/** What a read or write of `#lib` rejects with once the session has ended. */
export const endedSessionError = (): ConnectError =>
  new ConnectError("invalid token", Code.Unauthenticated);

/**
 * Hands the next call of `mock` to the real `withPublicSessionReauth`. The test
 * file mocks what that reads: `next/headers`, `next/navigation`,
 * `#lib/session`, and `#lib/tenant`.
 */
export const runRealSessionReauthOnce = async (
  mock: Mock<WithPublicSessionReauth>
): Promise<void> => {
  const { withPublicSessionReauth } =
    await vi.importActual<typeof AuthSessionModule>("./auth-session");

  mock.mockImplementationOnce(withPublicSessionReauth);
};
