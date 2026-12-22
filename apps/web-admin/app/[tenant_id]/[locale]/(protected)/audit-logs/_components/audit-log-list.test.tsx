// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import type React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AuditLogItem } from "#lib/audit";

import { AuditLogList } from "./audit-log-list";

vi.mock("#lib/messages", () => ({
  getMessagesFor: () =>
    Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: React.ComponentProps<"a">) => (
    <a href={href}>{children}</a>
  ),
}));

// The rows read the catalog on the server and have tests of their own; here
// only whether the list renders them matters.
vi.mock("./audit-log-rows", () => ({
  AuditLogRows: ({ auditLogs }: { auditLogs: readonly AuditLogItem[] }) =>
    auditLogs.map((item) => (
      <tr key={item.targetId}>
        <td>{item.targetId}</td>
      </tr>
    )),
}));

const entry = (overrides: Partial<AuditLogItem> = {}): AuditLogItem => ({
  action: "episode_image_uploaded",
  actorApiKeyPrefix: "",
  actorName: "Avery Quinn",
  actorRole: "tenant_editor",
  actorUserId: "11111111-1111-4111-8111-111111111111",
  actorUserPublicId: "user_001",
  clientIp: "192.0.2.1",
  createdAt: "2026-03-24T10:00:00Z",
  outcome: "success",
  reason: "",
  targetId: "episode_001",
  targetType: "episode",
  ...overrides,
});

afterEach(() => {
  cleanup();
});

describe("AuditLogList", () => {
  it("says nothing has been recorded yet when no filter is set and the log has no other page", async () => {
    render(
      await AuditLogList({
        auditLogs: [],
        filtered: false,
        locale: "en",
        pageSize: 20,
        timeZone: "UTC",
      })
    );

    expect(
      screen.getByText("There are no audit log entries to show.")
    ).toBeTruthy();
    expect(
      screen.getByText("Nothing has been recorded in this tenant yet.")
    ).toBeTruthy();
    expect(screen.queryByText(/Widen them/u)).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("asks to widen the filters when they match nothing", async () => {
    render(
      await AuditLogList({
        auditLogs: [],
        filtered: true,
        locale: "en",
        pageSize: 20,
        timeZone: "UTC",
      })
    );

    expect(
      screen.getByText(
        "No entry matches these filters. Widen them, or reset the filters."
      )
    ).toBeTruthy();
    expect(
      screen.queryByText("Nothing has been recorded in this tenant yet.")
    ).toBeNull();
  });

  it("points to the pages around a page that lost its entries, filtered or not, and keeps its page links", async () => {
    render(
      await AuditLogList({
        auditLogs: [],
        filtered: true,
        locale: "en",
        nextHref: "?action=member_invited&token=next",
        pageSize: 20,
        timeZone: "UTC",
      })
    );

    expect(
      screen.getByText("No audit log entries to show on this page.")
    ).toBeTruthy();
    expect(screen.queryByText(/Widen them/u)).toBeNull();

    const pager = screen.getByRole("navigation", {
      name: "Audit log pagination",
    });

    const hrefs = [...pager.querySelectorAll("a")].map((link) =>
      link.getAttribute("href")
    );

    expect(hrefs).toEqual(["?action=member_invited&token=next"]);
  });

  it("lists the page's entries with the links to the pages around it", async () => {
    render(
      await AuditLogList({
        auditLogs: [entry()],
        filtered: false,
        locale: "en",
        nextHref: "?token=next",
        pageSize: 20,
        previousHref: "?token=previous",
        timeZone: "UTC",
      })
    );

    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getByText("episode_001")).toBeTruthy();
    expect(screen.getByText("Shows up to 20 entries per page.")).toBeTruthy();

    const pager = screen.getByRole("navigation", {
      name: "Audit log pagination",
    });

    const hrefs = [...pager.querySelectorAll("a")].map((link) =>
      link.getAttribute("href")
    );

    expect(hrefs).toEqual(["?token=previous", "?token=next"]);
  });
});
