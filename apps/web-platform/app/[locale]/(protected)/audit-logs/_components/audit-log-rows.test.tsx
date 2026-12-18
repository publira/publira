// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PlatformAuditLogSummary } from "#lib/audit-logs";

import { AuditLogRows } from "./audit-log-rows";

// The cells read the catalog on the server; the rows' keys are what is under
// test, so each cell only shows what tells the rows apart.
vi.mock("./audit-log-cells", () => ({
  ActorRoleCell: ({ role }: { role: string }) => role,
  AuditLogReason: () => null,
}));

vi.mock("./audit-log-outcome", () => ({
  AuditLogOutcome: () => null,
}));

vi.mock("./audit-action-name", () => ({
  AuditActionName: ({ action }: { action: string }) => action,
}));

vi.mock("./audit-log-target", () => ({
  AuditLogTarget: ({ log }: { log: PlatformAuditLogSummary }) => log.targetId,
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const entry = (
  overrides: Partial<PlatformAuditLogSummary> = {}
): PlatformAuditLogSummary => ({
  action: "platform_smtp_test_email_sent",
  actorName: "Avery Quinn",
  actorRole: "platform_super_admin",
  actorUserId: "11111111-1111-4111-8111-111111111111",
  actorUserPublicId: "operator_001",
  createdAt: "2026-03-24T10:00:00Z",
  outcome: "success",
  reason: "",
  targetId: "platform",
  targetName: "",
  targetPublicId: "",
  targetType: "smtp_config",
  tenantId: "",
  tenantName: "",
  ...overrides,
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AuditLogRows", () => {
  it("keys apart test emails one operator sent in the same second", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    render(
      <table>
        <tbody>
          <AuditLogRows
            auditLogs={[entry(), entry(), entry()]}
            locale="en"
            timeZone="UTC"
          />
        </tbody>
      </table>
    );

    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(
      consoleError.mock.calls.filter(([message]) =>
        String(message).includes("same key")
      )
    ).toEqual([]);
  });
});
