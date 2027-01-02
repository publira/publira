// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import type { Metadata } from "next";
import { isValidElement } from "react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveServerTree } from "#components/resolve-server-tree.testing";

import { AuthHeader } from "./_components/auth-header";
import * as ConfirmEmail from "./confirm-email/page";
import * as ConfirmPassword from "./confirm-password/page";
import * as Login from "./login/page";
import * as TwoStep from "./login/two-step/page";
import * as Pay from "./pay/[provider_id]/[checkout_id]/page";
import * as ResendVerification from "./resend-verification/page";
import * as ResendVerificationRequested from "./resend-verification/requested/page";
import * as ResetPassword from "./reset-password/page";
import * as ResetPasswordRequested from "./reset-password/requested/page";
import * as Agreement from "./settings/agreement/page";
import * as Unsubscribe from "./settings/notifications/unsubscribe/page";
import * as SignupContinue from "./signup/continue/page";
import * as Signup from "./signup/page";
import * as SignupPending from "./signup/pending/page";
import * as Verify from "./verify/page";

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("11111111-1111-4111-8111-111111111111"),
}));

// The catalog is the real one, so two screens whose names read the same in it
// fail here too.
vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#lib/tenant")>()),
  getTenantSiteCopy: () =>
    Promise.resolve({ siteTagline: "Stories, one episode at a time" }),
  getTenantSiteLabel: () => Promise.resolve("Aoto Press"),
}));

type HeaderProps = ComponentProps<typeof AuthHeader>;

/** The `AuthHeader` a page places, found without rendering the form below it. */
const findHeader = (node: ReactNode): ReactElement<HeaderProps> | undefined => {
  for (const child of Array.isArray(node) ? node : [node]) {
    if (isValidElement<HeaderProps>(child)) {
      const header =
        child.type === AuthHeader ? child : findHeader(child.props.children);

      if (header) {
        return header;
      }
    }
  }

  return undefined;
};

const params = {
  checkout_id: "checkout",
  locale: "en",
  provider_id: "paidy",
  tenant_id: "11111111-1111-4111-8111-111111111111",
};

const props = {
  params: Promise.resolve(params),
  searchParams: Promise.resolve({}),
};

const screens: [
  pathname: string,
  generateMetadata: () => Promise<Metadata>,
  page: () => ReactNode,
][] = [
  [
    "/confirm-email",
    ConfirmEmail.generateMetadata,
    () => ConfirmEmail.default(props),
  ],
  [
    "/confirm-password",
    ConfirmPassword.generateMetadata,
    () => ConfirmPassword.default(props),
  ],
  ["/login", Login.generateMetadata, () => Login.default(props)],
  ["/login/two-step", TwoStep.generateMetadata, () => TwoStep.default(props)],
  ["/pay", Pay.generateMetadata, () => Pay.default(props)],
  [
    "/resend-verification",
    ResendVerification.generateMetadata,
    () => ResendVerification.default(props),
  ],
  [
    "/resend-verification/requested",
    ResendVerificationRequested.generateMetadata,
    () => ResendVerificationRequested.default(props),
  ],
  [
    "/reset-password",
    ResetPassword.generateMetadata,
    () => ResetPassword.default(),
  ],
  [
    "/reset-password/requested",
    ResetPasswordRequested.generateMetadata,
    () => ResetPasswordRequested.default(),
  ],
  [
    "/settings/agreement",
    Agreement.generateMetadata,
    () => Agreement.default(props),
  ],
  [
    "/settings/notifications/unsubscribe",
    Unsubscribe.generateMetadata,
    () => Unsubscribe.default(props),
  ],
  ["/signup", Signup.generateMetadata, () => Signup.default(props)],
  [
    "/signup/continue",
    SignupContinue.generateMetadata,
    () => SignupContinue.default(),
  ],
  [
    "/signup/pending",
    SignupPending.generateMetadata,
    () => SignupPending.default(props),
  ],
  ["/verify", Verify.generateMetadata, () => Verify.default(props)],
];

afterEach(cleanup);

describe("the <h1> of the auth screens", () => {
  it.each(screens)(
    "%s is headed with the name its <title> gives, under the site's name",
    async (_pathname, generateMetadata, page) => {
      const header = findHeader(page());

      if (!header) {
        throw new Error("The page places no AuthHeader.");
      }

      render(await resolveServerTree(AuthHeader(header.props)));

      const { title } = await generateMetadata();

      expect(
        screen.getAllByRole("heading").map(({ textContent }) => textContent)
      ).toEqual([title]);
      expect(screen.getByText("Aoto Press")).not.toBeNull();
    }
  );

  it("differs from screen to screen", async () => {
    const titles = await Promise.all(
      screens.map(async ([, generateMetadata]) => {
        const { title } = await generateMetadata();

        return title;
      })
    );

    expect(new Set(titles).size).toBe(screens.length);
  });
});
