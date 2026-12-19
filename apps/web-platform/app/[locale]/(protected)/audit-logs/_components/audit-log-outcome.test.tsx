// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AuditLogOutcome } from "./audit-log-outcome";

// The catalog is read on the server; the key each outcome reads is what is
// under test.
vi.mock("#components/message", () => ({
  Message: ({ message }: { message: string }) => message,
}));

afterEach(() => {
  cleanup();
});

describe("AuditLogOutcome", () => {
  it.each([
    ["success", "platform.audit.outcome.success"],
    ["failure", "platform.audit.outcome.failure"],
    ["", "platform.audit.outcome.unknown"],
    ["pending", "platform.audit.outcome.unknown"],
  ])("words the outcome %j from the catalog", (outcome, message) => {
    const { container } = render(<AuditLogOutcome outcome={outcome} />);

    expect(container.textContent).toBe(message);
  });
});
