// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";

import { AdminToastProvider } from "./admin-toast-provider";
import { ClientMessage } from "./client-message";
import { FlashToast } from "./flash-toast";

const navigation = vi.hoisted(() => ({
  query: "",
  replace: vi.fn<(href: string, options: { scroll: boolean }) => void>(),
}));

const router = vi.hoisted(() => ({ replace: navigation.replace }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/access-tickets",
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(navigation.query),
}));

const renderToast = (type?: "destructive" | "success") =>
  render(
    <AdminLocaleTestProvider locale="en">
      <AdminToastProvider>
        <FlashToast keyName="issued" type={type}>
          <ClientMessage message="admin.access_tickets.issued" />
        </FlashToast>
      </AdminToastProvider>
    </AdminLocaleTestProvider>
  );

beforeEach(() => {
  navigation.query = "";
  navigation.replace.mockReset();
});

afterEach(cleanup);

describe("FlashToast", () => {
  it("raises its children once and drops the flag from the URL", async () => {
    navigation.query = "status=active&issued=1";
    renderToast();

    const region = await screen.findByRole("region", {
      name: "Action results",
    });

    await waitFor(() => {
      expect(region.textContent).toContain("The ticket was issued.");
    });
    expect(screen.getAllByText("The ticket was issued.")).toHaveLength(1);
    expect(navigation.replace.mock.calls).toEqual([
      ["/access-tickets?status=active", { scroll: false }],
    ]);
  });

  it("announces a destructive toast at once", async () => {
    navigation.query = "issued=1";
    renderToast("destructive");

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The ticket was issued.");
  });

  it("raises nothing without the flag", async () => {
    navigation.query = "status=active";
    renderToast();

    await screen.findByRole("region", { name: "Action results" });
    expect(screen.queryByText("The ticket was issued.")).toBeNull();
    expect(navigation.replace).not.toHaveBeenCalled();
  });
});
