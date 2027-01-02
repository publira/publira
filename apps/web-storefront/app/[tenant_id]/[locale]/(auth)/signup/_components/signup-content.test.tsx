// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SignupContent } from "./signup-content";

const { mockGetTenantSignUp } = vi.hoisted(() => ({
  mockGetTenantSignUp: vi.fn(),
}));

// `<Message>` is an async Server Component only the Next.js compiler can
// render; the catalog is the real one.
vi.mock("#components/message", () => ({
  Message: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog("en"), "en")(message),
}));

vi.mock("#lib/tenant", () => ({ getTenantSignUp: mockGetTenantSignUp }));

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("tenant"),
}));

vi.mock("./signup-form", () => ({
  SignupFooter: ({ returnToPath }: { returnToPath: string }) => (
    <footer>Already have an account? Back to {returnToPath}</footer>
  ),
  SignupForm: ({ returnToPath }: { returnToPath: string }) => (
    <form aria-label="Sign up">
      <input name="returnTo" readOnly value={returnToPath} />
    </form>
  ),
}));

afterEach(cleanup);

describe("SignupContent", () => {
  it.each([
    ["the page the reader came from", "/en/series/abc", "/series/abc"],
    ["the home page for another site", "https://evil.example", "/"],
  ])("hands the form %s", async (_case, returnTo, expected) => {
    mockGetTenantSignUp.mockResolvedValueOnce({ open: true });

    render(
      await SignupContent({ searchParams: Promise.resolve({ returnTo }) })
    );

    expect(screen.getByRole("textbox")).toHaveProperty("value", expected);
  });

  it("keeps the page on the way back to sign-in while sign-up is closed", async () => {
    mockGetTenantSignUp.mockResolvedValueOnce({ open: false });

    render(
      await SignupContent({
        searchParams: Promise.resolve({ returnTo: "/series/abc" }),
      })
    );

    expect(screen.getByText(/Back to \/series\/abc/u)).toBeDefined();
  });

  it("offers the form while the tenant takes new readers", async () => {
    mockGetTenantSignUp.mockResolvedValueOnce({ open: true });

    render(await SignupContent({ searchParams: Promise.resolve({}) }));

    expect(screen.getByRole("form", { name: "Sign up" })).toBeDefined();
    expect(
      screen.queryByRole("heading", { name: "Sign-up is closed" })
    ).toBeNull();
  });

  it("shows the tenant's notice and no form while sign-up is closed", async () => {
    mockGetTenantSignUp.mockResolvedValueOnce({
      message: "We open again in spring.\nThank you for waiting.",
      open: false,
    });

    render(await SignupContent({ searchParams: Promise.resolve({}) }));

    expect(
      screen.getByRole("heading", { name: "Sign-up is closed" })
    ).toBeDefined();
    expect(
      screen.getByText(/We open again in spring\.\s+Thank you for waiting\./u)
    ).toBeDefined();
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.getByText(/Already have an account\?/u)).toBeDefined();
  });

  it("shows the site's own notice where the tenant wrote none", async () => {
    mockGetTenantSignUp.mockResolvedValueOnce({ open: false });

    render(await SignupContent({ searchParams: Promise.resolve({}) }));

    expect(
      screen.getByText("This site is not accepting new accounts right now.")
    ).toBeDefined();
    expect(screen.queryByRole("form")).toBeNull();
  });
});
