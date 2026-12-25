// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { verifyPlatformSession } from "#lib/auth-session";
import { listPlatformOperators } from "#lib/operators";
import type { PlatformOperatorSummary } from "#lib/operators";
import { renderResolvedServerComponent } from "#lib/render-resolved-server-component";
import { renderServerComponent } from "#lib/render-server-component";

import OperatorsPage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadPlatformMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadPlatformMessages };
});

vi.mock("#lib/auth-session", () => ({ verifyPlatformSession: vi.fn() }));

vi.mock("#lib/operators", () => ({
  listPlatformOperators: vi.fn(),
}));

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog("en"), "en")(message),
}));

// The Help link reads the platform's Help policy through a cached read,
// which needs the Cache Components runtime; its own tests cover it.
vi.mock("#components/console-help-link", () => ({
  ConsoleHelpLink: () => null,
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: React.ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const OPERATOR = {
  createdAt: "2026-01-02T03:04:05Z",
  email: "avery.quinn@example.com",
  id: "11111111-1111-4111-8111-111111111111",
  name: "Avery Quinn",
  publicId: "operator_001",
  role: "platform_super_admin",
  status: "active",
} satisfies PlatformOperatorSummary;

const renderPage = () =>
  renderServerComponent(
    <OperatorsPage
      params={Promise.resolve({ locale: "en" })}
      searchParams={Promise.resolve({})}
    />
  );

const signedInAs = (role: string) => {
  vi.mocked(verifyPlatformSession).mockResolvedValue({
    name: "Avery Quinn",
    publicId: "operator_001",
    role,
  });
};

beforeEach(() => {
  signedInAs("platform_super_admin");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("OperatorsPage", () => {
  it("shows the list and its pager once the read succeeds", async () => {
    vi.mocked(listPlatformOperators).mockResolvedValue({
      nextToken: "",
      ok: true,
      previousToken: "",
      operators: [OPERATOR],
    });

    await renderPage();

    expect(screen.getByRole("table")).toBeDefined();
    expect(
      screen.getByRole("navigation", { name: "Operator list pagination" })
    ).toBeDefined();
    expect(screen.queryByText("Could not display operators")).toBeNull();
  });

  it("replaces the list with its error when the read fails", async () => {
    vi.mocked(listPlatformOperators).mockResolvedValue({
      message: "The service is unavailable.",
      nextToken: "",
      ok: false,
      previousToken: "",
      operators: [],
    });

    await renderPage();

    expect(screen.getByText("Could not display operators")).toBeDefined();
    expect(screen.getByText("The service is unavailable.")).toBeDefined();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it.each([
    ["platform_auditor", 0],
    ["platform_operator", 0],
    ["platform_super_admin", 1],
  ])("shows a %s the Add operator link %i times", async (role, count) => {
    signedInAs(role);
    vi.mocked(listPlatformOperators).mockResolvedValue({
      nextToken: "",
      ok: true,
      previousToken: "",
      operators: [OPERATOR],
    });

    await renderPage();

    expect(
      screen.queryAllByRole("link", { name: "Add operator" })
    ).toHaveLength(count);
  });

  it("keeps the heading when the read throws", async () => {
    // React reports what the boundary caught.
    vi.spyOn(console, "error").mockReturnValue();
    vi.mocked(listPlatformOperators).mockRejectedValue(new Error("internal"));

    await renderResolvedServerComponent(
      OperatorsPage({
        params: Promise.resolve({ locale: "en" }),
        searchParams: Promise.resolve({}),
      })
    );

    expect(screen.getByText("Could not display operators")).toBeDefined();
    expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
    expect(
      screen.getByRole("heading", { level: 1, name: "Operators" })
    ).toBeDefined();
  });
});
