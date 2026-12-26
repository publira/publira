// @vitest-environment jsdom

import { Checkbox } from "@publira/ui-components/checkbox";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MessageProps } from "#components/message";
import { verifyPlatformSession } from "#lib/auth-session";

import { PlatformOperatorFieldset } from "./platform-operator-fieldset";

vi.mock("#components/message", async () => {
  const { getMessagesFor } = await import("#lib/messages");
  const t = await getMessagesFor("en");

  return {
    // oxlint-disable-next-line publira/literal-message-key -- Stands in for `<Message>`, which resolves whatever key it is given.
    Message: ({ message, values }: MessageProps) => t(message, values),
  };
});

vi.mock("#lib/auth-session", () => ({ verifyPlatformSession: vi.fn() }));

const NOTICE =
  "Only an Operator or a Super admin can change this. You have read-only access.";

const signedInAs = (role: string) => {
  vi.mocked(verifyPlatformSession).mockResolvedValue({
    name: "Avery Quinn",
    publicId: "operator_001",
    role,
  });
};

const form = <button type="submit">Save</button>;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("PlatformOperatorFieldset", () => {
  it.each(["platform_operator", "platform_super_admin"])(
    "leaves the form as it is for a %s",
    async (role) => {
      signedInAs(role);

      render(await PlatformOperatorFieldset({ children: form }));

      expect(
        screen.getByRole("button", { name: "Save" }).matches(":disabled")
      ).toBe(false);
      expect(screen.queryByText(NOTICE)).toBeNull();
    }
  );

  it.each(["platform_auditor", "an unknown role"])(
    "disables the form for %s under a notice naming the roles that may change it",
    async (role) => {
      signedInAs(role);

      render(await PlatformOperatorFieldset({ children: form }));

      expect(
        screen.getByRole("button", { name: "Save" }).matches(":disabled")
      ).toBe(true);
      expect(screen.getByRole("status").textContent).toContain(NOTICE);
    }
  );

  // Base UI renders a checkbox as a `<span>`, which a disabled `<fieldset>`
  // alone does not reach: it would still toggle under the auditor's click.
  it("keeps an auditor from ticking a checkbox", async () => {
    signedInAs("platform_auditor");

    render(
      await PlatformOperatorFieldset({
        children: <Checkbox aria-label="Use path-style addressing" />,
      })
    );

    const checkbox = screen.getByRole("checkbox", {
      name: "Use path-style addressing",
    });

    fireEvent.click(checkbox);

    expect(checkbox.getAttribute("aria-checked")).toBe("false");
    expect(checkbox.getAttribute("aria-disabled")).toBe("true");
  });
});
