// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resolveServerTree } from "#components/resolve-server-tree.testing";
import { renderWithClientMessages } from "#lib/render-with-client-messages";

import SecuritySettingsPage from "./page";

const {
  mockGetMyMfaStatus,
  mockGetTenantSignInClients,
  mockListMyIdentities,
  mockListMyPasskeys,
} = vi.hoisted(() => ({
  mockGetMyMfaStatus: vi.fn(),
  mockGetTenantSignInClients: vi.fn(),
  mockListMyIdentities: vi.fn(),
  mockListMyPasskeys: vi.fn(),
}));

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("11111111-1111-4111-8111-111111111111"),
}));

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/auth", () => ({
  listMyIdentities: mockListMyIdentities,
  listMyPasskeys: mockListMyPasskeys,
}));

vi.mock("#lib/auth-session", () => ({
  withPublicSessionReauth: <T,>(
    _locale: string,
    _returnTo: string,
    run: () => Promise<T>
  ) => run(),
}));

vi.mock("#lib/mfa", () => ({
  getMyMfaStatus: mockGetMyMfaStatus,
}));

vi.mock("#lib/pending-passkey-registration", () => ({
  readPendingPasskeyRegistration: () => Promise.resolve(null),
}));

vi.mock("#lib/tenant", () => ({
  getTenantDisplayTimeZone: () => Promise.resolve("UTC"),
  getTenantSignInClients: mockGetTenantSignInClients,
}));

// `getMessages()` reads `next/root-params`, which only the Next.js compiler can
// provide. The catalog is the real one.
vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

// `<Message>` is an async Server Component, which the client renderer cannot
// mount. It resolves through the real catalog here, so the assertions stay on
// the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#components/locale-field", () => ({
  LocaleField: () => null,
}));

vi.mock("#components/locale-link", () => ({
  LocaleLink: ({
    children,
    href,
    ...props
  }: { children: ReactNode; href: string } & ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("./_lib/actions", () => ({
  changePasswordAction: vi.fn(),
  confirmEmailChangeWithProviderAction: vi.fn(),
  linkIdentityAction: vi.fn(),
  requestEmailChangeAction: vi.fn(),
  requestEmailChangeWithPasskeyAction: vi.fn(),
  unlinkIdentityAction: vi.fn(),
  unlinkIdentityWithPasskeyAction: vi.fn(),
  unlinkIdentityWithProviderAction: vi.fn(),
}));

vi.mock("./_lib/passkey-actions", () => ({
  beginPasskeyRegistrationAction: vi.fn(),
  beginPendingPasskeyRegistrationAction: vi.fn(),
  confirmPasskeyChangeWithProviderAction: vi.fn(),
  deletePasskeyAction: vi.fn(),
  deletePasskeyWithPasskeyAction: vi.fn(),
  discardPendingPasskeyRegistrationAction: vi.fn(),
  finishPasskeyRegistrationAction: vi.fn(),
  namePasskeyAction: vi.fn(),
}));

vi.mock("./_lib/mfa-actions", () => ({
  confirmMfaEnrollmentAction: vi.fn(),
  disableMfaAction: vi.fn(),
  disableMfaWithPasskeyAction: vi.fn(),
  disableMfaWithProviderAction: vi.fn(),
  regenerateMfaRecoveryCodesAction: vi.fn(),
  startMfaEnrollmentAction: vi.fn(),
}));

vi.mock("../_lib/passkey-confirmation-actions", () => ({
  beginPasskeyConfirmationAction: vi.fn(),
}));

afterEach(cleanup);

beforeEach(() => {
  mockGetMyMfaStatus.mockResolvedValue(null);
  mockGetTenantSignInClients.mockResolvedValue({});
  mockListMyIdentities.mockResolvedValue({
    hasPasskey: false,
    hasPassword: true,
    identities: [],
  });
  mockListMyPasskeys.mockResolvedValue([]);
});

const renderPage = async () => {
  await renderWithClientMessages(
    await resolveServerTree(
      SecuritySettingsPage({
        params: Promise.resolve({
          locale: "en",
          tenant_id: "11111111-1111-4111-8111-111111111111",
        }),
        searchParams: Promise.resolve({}),
      })
    )
  );
};

const sectionErrors = () =>
  screen.getAllByRole("alert").map((alert) => alert.textContent);

describe("SecuritySettingsPage", () => {
  it("reports a failed read of the account's sign-in methods in each section that shows them", async () => {
    mockListMyIdentities.mockRejectedValue(new Error("internal"));

    await renderPage();

    expect(sectionErrors()).toEqual([
      "Could not show the email address change",
      "Could not show your password settings",
      "Could not show your multi-factor authentication settings",
      "Could not show your passkeys",
      "Could not show your linked accounts",
    ]);
  });

  it("confirms with Microsoft for an account that has no password", async () => {
    mockGetTenantSignInClients.mockResolvedValue({
      microsoft: "microsoft-client",
    });
    mockListMyIdentities.mockResolvedValue({
      hasPasskey: false,
      hasPassword: false,
      identities: [
        {
          email: "",
          linkedAt: "2026-12-01T00:00:00Z",
          provider: "microsoft",
        },
      ],
    });

    await renderPage();

    expect(
      screen.getByRole("button", {
        name: "Confirm with Microsoft",
      })
    ).toBeTruthy();
    expect(screen.getByText("Microsoft")).toBeTruthy();
  });

  it("keeps the other sections when only the passkeys could not be read", async () => {
    mockListMyPasskeys.mockRejectedValue(new Error("internal"));

    await renderPage();

    expect(sectionErrors()).toEqual(["Could not show your passkeys"]);
    expect(
      screen.getByRole("region", {
        name: "Change email address",
      })
    ).toBeTruthy();
    expect(
      screen.getByRole("region", {
        name: "Change password",
      })
    ).toBeTruthy();
  });
});
