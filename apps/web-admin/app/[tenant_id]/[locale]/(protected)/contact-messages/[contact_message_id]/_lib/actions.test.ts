import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockAssignContactMessage,
  mockGetAccessToken,
  mockMarkContactMessageHandled,
  mockRedirect,
  mockReplyToContactMessage,
  mockUpdateStaffNote,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockAssignContactMessage: vi.fn(),
  mockGetAccessToken: vi.fn(() => Promise.resolve("session-token")),
  mockMarkContactMessageHandled: vi.fn(),
  mockRedirect: vi.fn(),
  mockReplyToContactMessage: vi.fn(),
  mockUpdateStaffNote: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/contact-message", () => ({
  assignContactMessage: mockAssignContactMessage,
  markContactMessageHandled: mockMarkContactMessageHandled,
  replyToContactMessage: mockReplyToContactMessage,
  updateContactMessageStaffNote: mockUpdateStaffNote,
}));

const contactMessageId = "018f0f80-0003-7000-8000-000000000001";

const TARGET_MISSING =
  "Could not tell which message this applies to. Reload the page and try again.";

const staffNoteFormData = (staffNote: string) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("contact_message_id", contactMessageId);
  formData.set("public_id", "SeedCNTCAAA1");
  formData.set("staff_note", staffNote);

  return formData;
};

const replyFormData = (body: string) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("contact_message_id", contactMessageId);
  formData.set("public_id", "SeedCNTCAAA1");
  formData.set("body", body);

  return formData;
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
});

describe("updateContactMessageStaffNoteAction", () => {
  it("saves the note trimmed and returns to the message with the saved toast", async () => {
    mockUpdateStaffNote.mockResolvedValueOnce({ ok: true });

    const { updateContactMessageStaffNoteAction } = await import("./actions");
    await updateContactMessageStaffNoteAction(
      null,
      staffNoteFormData("  Asked the reader for their device.\n")
    );

    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockUpdateStaffNote).toHaveBeenCalledWith(
      {
        contactMessageId,
        staffNote: "Asked the reader for their device.",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/contact-messages/SeedCNTCAAA1?note_saved=1"
    );
  });

  it("clears the note when the field is emptied, with the cleared toast", async () => {
    mockUpdateStaffNote.mockResolvedValueOnce({ ok: true });

    const { updateContactMessageStaffNoteAction } = await import("./actions");
    await updateContactMessageStaffNoteAction(null, staffNoteFormData("  \n "));

    expect(mockUpdateStaffNote).toHaveBeenCalledWith(
      expect.objectContaining({ staffNote: "" }),
      "en"
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/contact-messages/SeedCNTCAAA1?note_cleared=1"
    );
  });

  it("counts the limit in characters, not UTF-16 code units", async () => {
    mockUpdateStaffNote.mockResolvedValue({ ok: true });

    const { updateContactMessageStaffNoteAction } = await import("./actions");
    // 4000 characters, each two UTF-16 code units.
    await updateContactMessageStaffNoteAction(
      null,
      staffNoteFormData("😀".repeat(4000))
    );
    expect(mockUpdateStaffNote).toHaveBeenCalledTimes(1);

    const result = await updateContactMessageStaffNoteAction(
      null,
      staffNoteFormData("a".repeat(4001))
    );

    expect(result).toEqual({
      message: "Keep the note to 4,000 characters or fewer.",
      ok: false,
    });
    expect(mockUpdateStaffNote).toHaveBeenCalledTimes(1);
  });

  it("refuses a form that does not say which message it is for", async () => {
    const formData = staffNoteFormData("A note.");
    formData.set("contact_message_id", "");

    const { updateContactMessageStaffNoteAction } = await import("./actions");
    const result = await updateContactMessageStaffNoteAction(null, formData);

    expect(result).toEqual({ message: expect.stringMatching(/./u), ok: false });
    expect(mockUpdateStaffNote).not.toHaveBeenCalled();
  });

  it("keeps the staff member on the form with the API's refusal", async () => {
    mockUpdateStaffNote.mockResolvedValueOnce({
      message: "Could not save the staff note. Please try again later.",
      ok: false,
    });

    const { updateContactMessageStaffNoteAction } = await import("./actions");

    const result = await updateContactMessageStaffNoteAction(
      null,
      staffNoteFormData("A note.")
    );

    expect(result).toEqual({
      message: "Could not save the staff note. Please try again later.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("replyToContactMessageAction", () => {
  it("sends the answer trimmed and returns to the message with the sent toast", async () => {
    mockReplyToContactMessage.mockResolvedValueOnce({ ok: true });

    const { replyToContactMessageAction } = await import("./actions");
    await replyToContactMessageAction(
      null,
      replyFormData("\n  Every episode marked free.\nThe rest need a ticket.  ")
    );

    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockReplyToContactMessage).toHaveBeenCalledWith(
      {
        contactMessageId,
        body: "Every episode marked free.\nThe rest need a ticket.",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/contact-messages/SeedCNTCAAA1?replied=1"
    );
  });

  it("refuses an answer that is only whitespace", async () => {
    const { replyToContactMessageAction } = await import("./actions");

    const result = await replyToContactMessageAction(
      null,
      replyFormData("  \n ")
    );

    expect(result).toEqual({ message: "Write the answer.", ok: false });
    expect(mockReplyToContactMessage).not.toHaveBeenCalled();
  });

  it("counts the limit in characters, as the reader's form does", async () => {
    mockReplyToContactMessage.mockResolvedValue({ ok: true });

    const { replyToContactMessageAction } = await import("./actions");
    // 4000 characters, each two UTF-16 code units.
    await replyToContactMessageAction(null, replyFormData("😀".repeat(4000)));
    expect(mockReplyToContactMessage).toHaveBeenCalledTimes(1);

    const result = await replyToContactMessageAction(
      null,
      replyFormData("a".repeat(4001))
    );

    expect(result).toEqual({
      message: "Keep the answer to 4,000 characters or fewer.",
      ok: false,
    });
    expect(mockReplyToContactMessage).toHaveBeenCalledTimes(1);
  });

  it("refuses a form that does not say which message it answers", async () => {
    const formData = replyFormData("An answer.");
    formData.set("contact_message_id", "");

    const { replyToContactMessageAction } = await import("./actions");
    const result = await replyToContactMessageAction(null, formData);

    expect(result).toEqual({ message: expect.stringMatching(/./u), ok: false });
    expect(mockReplyToContactMessage).not.toHaveBeenCalled();
  });

  it("keeps the staff member on the form with the API's refusal", async () => {
    mockReplyToContactMessage.mockResolvedValueOnce({
      message: "Could not send the answer. Please try again later.",
      ok: false,
    });

    const { replyToContactMessageAction } = await import("./actions");

    const result = await replyToContactMessageAction(
      null,
      replyFormData("An answer.")
    );

    expect(result).toEqual({
      message: "Could not send the answer. Please try again later.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

const messageFormData = () => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("contact_message_id", contactMessageId);
  formData.set("public_id", "SeedCNTCAAA1");

  return formData;
};

describe.each([
  {
    flash: "handled",
    handled: true,
    name: "markContactMessageHandledAction",
  },
  {
    flash: "reopened",
    handled: false,
    name: "reopenContactMessageAction",
  },
] as const)("$name", ({ flash, handled, name }) => {
  it("states the new state and returns to the message with its toast", async () => {
    mockMarkContactMessageHandled.mockResolvedValueOnce({ ok: true });

    const actions = await import("./actions");
    await actions[name](null, messageFormData());

    expect(mockMarkContactMessageHandled).toHaveBeenCalledWith(
      { contactMessageId, handled, tenantId: TENANT_ID },
      "en"
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      `/contact-messages/SeedCNTCAAA1?${flash}=1`
    );
  });

  it("refuses a form that does not say which message it is for", async () => {
    const formData = messageFormData();
    formData.set("contact_message_id", "");

    const actions = await import("./actions");
    const result = await actions[name](null, formData);

    expect(result).toEqual({ message: TARGET_MISSING, ok: false });
    expect(mockMarkContactMessageHandled).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("stays on the message with the API's refusal", async () => {
    mockMarkContactMessageHandled.mockResolvedValueOnce({
      message: "Could not update the message.",
      ok: false,
    });

    const actions = await import("./actions");
    const result = await actions[name](null, messageFormData());

    expect(result).toEqual({
      message: "Could not update the message.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

const assigneeUserId = "018f0f80-0004-7000-8000-000000000001";

const assignFormData = (assignee: string) => {
  const formData = messageFormData();
  formData.set("assignee_user_id", assignee);

  return formData;
};

describe("assignContactMessageAction", () => {
  it.each([
    {
      assignee: assigneeUserId,
      flash: "assigned",
      title: "assigns the message to the chosen member of staff",
    },
    {
      assignee: "",
      flash: "unassigned",
      title: "clears the assignee when nobody is chosen",
    },
  ])("$title", async ({ assignee, flash }) => {
    mockAssignContactMessage.mockResolvedValueOnce({ ok: true });

    const { assignContactMessageAction } = await import("./actions");
    await assignContactMessageAction(null, assignFormData(assignee));

    expect(mockAssignContactMessage).toHaveBeenCalledWith(
      { contactMessageId, assigneeUserId: assignee, tenantId: TENANT_ID },
      "en"
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      `/contact-messages/SeedCNTCAAA1?${flash}=1`
    );
  });

  it("refuses an assignee that is not an account id", async () => {
    const { assignContactMessageAction } = await import("./actions");

    const result = await assignContactMessageAction(
      null,
      assignFormData("not-an-id")
    );

    expect(result).toEqual({
      message: "Choose a member of staff from the list, or Unassigned.",
      ok: false,
    });
    expect(mockAssignContactMessage).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("stays on the message with the API's refusal", async () => {
    mockAssignContactMessage.mockResolvedValueOnce({
      message: "Could not assign the message.",
      ok: false,
    });

    const { assignContactMessageAction } = await import("./actions");

    const result = await assignContactMessageAction(
      null,
      assignFormData(assigneeUserId)
    );

    expect(result).toEqual({
      message: "Could not assign the message.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

const expectNothingSent = () => {
  expect(mockMarkContactMessageHandled).not.toHaveBeenCalled();
  expect(mockAssignContactMessage).not.toHaveBeenCalled();
  expect(mockUpdateStaffNote).not.toHaveBeenCalled();
  expect(mockReplyToContactMessage).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  const writes = [
    [
      "markContactMessageHandledAction",
      async (actions: typeof import("./actions")) =>
        await actions.markContactMessageHandledAction(null, messageFormData()),
    ],
    [
      "reopenContactMessageAction",
      async (actions: typeof import("./actions")) =>
        await actions.reopenContactMessageAction(null, messageFormData()),
    ],
    [
      "assignContactMessageAction",
      async (actions: typeof import("./actions")) =>
        await actions.assignContactMessageAction(
          null,
          assignFormData(assigneeUserId)
        ),
    ],
    [
      "updateContactMessageStaffNoteAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateContactMessageStaffNoteAction(
          null,
          staffNoteFormData("Asked the reader for their device.")
        ),
    ],
    [
      "replyToContactMessageAction",
      async (actions: typeof import("./actions")) =>
        await actions.replyToContactMessageAction(
          null,
          replyFormData("Thank you for writing.")
        ),
    ],
  ] as const;

  it.each(writes)(
    "%s is refused for a request from another origin",
    async (_name, run) => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );

      await expect(run(await import("./actions"))).rejects.toThrow(
        "cross-origin request"
      );

      expectNothingSent();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it.each(writes)(
    "%s goes to sign-in for a request without a session",
    async (_name, run) => {
      await endSessionOnce(mockGetAccessToken, mockRedirect);

      await expectSignInRedirect(run(await import("./actions")));

      expectNothingSent();
    }
  );
});
