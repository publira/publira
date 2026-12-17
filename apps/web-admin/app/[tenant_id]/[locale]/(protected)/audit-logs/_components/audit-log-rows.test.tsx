// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AuditLogItem } from "#lib/audit";

import { AuditLogRows } from "./audit-log-rows";

// The cells read the catalog on the server; the rows' keys are what is under
// test, so each cell only shows what tells the rows apart.
vi.mock("./audit-log-cells", () => ({
  AuditLogActionCell: ({ targetId }: { targetId: string }) => (
    <td>{targetId}</td>
  ),
  AuditLogActorCell: ({ actorName }: { actorName: string }) => (
    <td>{actorName}</td>
  ),
  AuditLogDateCell: ({ createdAt }: { createdAt: string }) => (
    <td>{createdAt}</td>
  ),
  AuditLogOutcomeCell: ({ outcome }: { outcome: string }) => <td>{outcome}</td>,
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

const renderRows = (auditLogs: readonly AuditLogItem[]) =>
  render(
    <table>
      <tbody>
        <AuditLogRows auditLogs={auditLogs} locale="en" timeZone="UTC" />
      </tbody>
    </table>
  );

const duplicateKeyWarnings = (consoleError: { mock: { calls: unknown[][] } }) =>
  consoleError.mock.calls.filter(([message]) =>
    String(message).includes("same key")
  );

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AuditLogRows", () => {
  it("keys apart the page images one upload recorded in the same second", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    renderRows([entry(), entry(), entry()]);

    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(duplicateKeyWarnings(consoleError)).toEqual([]);
  });

  it("keys apart entries that different API keys filed in the same second", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    renderRows([
      entry({
        actorApiKeyPrefix: "pbk_aaaaaaaaaaaa",
        actorName: "Import",
        actorRole: "api_key",
        actorUserId: "",
        actorUserPublicId: "",
      }),
      entry({
        actorApiKeyPrefix: "pbk_bbbbbbbbbbbb",
        actorName: "Sync",
        actorRole: "api_key",
        actorUserId: "",
        actorUserPublicId: "",
      }),
    ]);

    expect(screen.getAllByRole("row")).toHaveLength(2);
    expect(duplicateKeyWarnings(consoleError)).toEqual([]);
  });
});
