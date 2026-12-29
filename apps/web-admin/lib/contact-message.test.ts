import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type * as ContactMessageModule from "./contact-message";

const {
  mockAssignContactMessage,
  mockGetAccessToken,
  mockGetContactMessage,
  mockGetContactMessageByReference,
  mockListContactMessages,
  mockListTenantMembers,
  mockMarkContactMessageHandled,
  mockReplyToContactMessage,
  mockUpdateContactMessageStaffNote,
} = vi.hoisted(() => ({
  mockAssignContactMessage: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetContactMessage: vi.fn(),
  mockGetContactMessageByReference: vi.fn(),
  mockListContactMessages: vi.fn(),
  mockListTenantMembers: vi.fn(),
  mockMarkContactMessageHandled: vi.fn(),
  mockReplyToContactMessage: vi.fn(),
  mockUpdateContactMessageStaffNote: vi.fn(),
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    contact: {
      assignContactMessage: mockAssignContactMessage,
      getContactMessage: mockGetContactMessage,
      getContactMessageByReference: mockGetContactMessageByReference,
      listContactMessages: mockListContactMessages,
      markContactMessageHandled: mockMarkContactMessageHandled,
      replyToContactMessage: mockReplyToContactMessage,
      updateContactMessageStaffNote: mockUpdateContactMessageStaffNote,
    },
    members: {
      listTenantMembers: mockListTenantMembers,
    },
  },
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

const adminContactMessage = {
  assigneeName: "",
  assigneePublicId: "",
  assigneeUserId: "",
  body: "The second episode will not open for me.",
  createdAt: "2026-06-01T00:00:00Z",
  handledAt: "",
  id: "018f0f80-0003-7000-8000-000000000001",
  publicId: "CONTACT0001",
  reference: "7K3MA-9QXTB",
  replyToEmail: "reader@example.com",
  senderName: "Reader One",
  senderPublicId: "READER00001",
  staffNote: "",
  status: "unhandled",
  subject: "Cannot open an episode",
};

const contactMessageItem = {
  ...adminContactMessage,
  entries: [],
  entryCount: 0,
};

const signInAgain = "Your session is no longer valid. Please sign in again.";

/**
 * A refusal the catalog has no shared wording for, so the operation's own
 * message is the one shown.
 */
const refusalWithoutSharedWording = () =>
  new ConnectError("refused", Code.FailedPrecondition);

describe("contact message lib", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("passes the state and the cursor through and maps one page", async () => {
    mockListContactMessages.mockResolvedValue({
      messages: [adminContactMessage],
      nextToken: "next-token",
      previousToken: "previous-token",
    });

    const { listContactMessages } = await import("./contact-message");

    const result = await listContactMessages("TENANT001", "en", {
      limit: 20,
      status: " unhandled ",
      token: "current-token",
    });

    expect(mockListContactMessages).toHaveBeenCalledWith(
      {
        limit: 20,
        status: "unhandled",
        tenant: { tenantId: "TENANT001" },
        token: "current-token",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({
      messages: [contactMessageItem],
      nextToken: "next-token",
      ok: true,
      previousToken: "previous-token",
    });
  });

  it("reads a tenant nobody has written to as an empty page rather than a failure", async () => {
    mockListContactMessages.mockResolvedValue({});

    const { listContactMessages } = await import("./contact-message");

    expect(await listContactMessages("TENANT001", "en")).toEqual({
      messages: [],
      nextToken: "",
      ok: true,
      previousToken: "",
    });
  });

  it("reads a message with no account behind it as one nobody is named on", async () => {
    mockListContactMessages.mockResolvedValue({
      messages: [
        {
          body: "Is there an app?",
          createdAt: "2026-06-02T00:00:00Z",
          id: "018f0f80-0003-7000-8000-000000000002",
          publicId: "CONTACT0002",
          replyToEmail: "guest@example.com",
        },
      ],
    });

    const { listContactMessages } = await import("./contact-message");
    const result = await listContactMessages("TENANT001", "en");

    expect(result.messages[0]).toEqual({
      assigneeName: "",
      assigneePublicId: "",
      assigneeUserId: "",
      body: "Is there an app?",
      createdAt: "2026-06-02T00:00:00Z",
      entries: [],
      entryCount: 0,
      handledAt: "",
      id: "018f0f80-0003-7000-8000-000000000002",
      publicId: "CONTACT0002",
      reference: "",
      replyToEmail: "guest@example.com",
      senderName: "",
      senderPublicId: "",
      staffNote: "",
      status: "unhandled",
      subject: "",
    });
  });

  it("reads the assignee apart from the state the API derived", async () => {
    mockListContactMessages.mockResolvedValue({
      messages: [
        {
          ...adminContactMessage,
          assigneeName: "Staff Two",
          assigneePublicId: "STAFF000002",
          assigneeUserId: "018f0f80-0001-7000-8000-000000000002",
          handledAt: "2026-06-03T00:00:00Z",
          status: "handled",
        },
      ],
    });

    const { listContactMessages } = await import("./contact-message");

    const {
      messages: [message],
    } = await listContactMessages("TENANT001", "en");

    expect(message).toMatchObject({
      assigneeName: "Staff Two",
      assigneePublicId: "STAFF000002",
      assigneeUserId: "018f0f80-0001-7000-8000-000000000002",
      status: "handled",
    });
  });

  it.each([
    { assigneeUserId: "", handledAt: "", status: "unhandled" },
    {
      assigneeUserId: "018f0f80-0001-7000-8000-000000000002",
      handledAt: "",
      status: "in_progress",
    },
    {
      assigneeUserId: "018f0f80-0001-7000-8000-000000000002",
      handledAt: "2026-06-03T00:00:00Z",
      status: "handled",
    },
  ])(
    "derives $status the way the API does when it names no state",
    async ({ assigneeUserId, handledAt, status }) => {
      mockListContactMessages.mockResolvedValue({
        messages: [
          { ...adminContactMessage, assigneeUserId, handledAt, status: "" },
        ],
      });

      const { listContactMessages } = await import("./contact-message");

      const {
        messages: [message],
      } = await listContactMessages("TENANT001", "en");

      expect(message?.status).toBe(status);
    }
  );

  it("asks for sign-in without calling the API when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { listContactMessages } = await import("./contact-message");
    const result = await listContactMessages("TENANT001", "en");

    expect(mockListContactMessages).not.toHaveBeenCalled();
    expect(result).toEqual({
      message: signInAgain,
      messages: [],
      nextToken: "",
      ok: false,
      previousToken: "",
      requiresSignIn: true,
    });
  });

  it("reports a rejected session as a value so the page can raise the redirect", async () => {
    mockListContactMessages.mockRejectedValue(
      new ConnectError("no session", Code.Unauthenticated)
    );

    const { listContactMessages } = await import("./contact-message");
    const result = await listContactMessages("TENANT001", "en");

    expect(result).toMatchObject({
      message: signInAgain,
      ok: false,
      requiresSignIn: true,
    });
  });

  it("reports a refused list as a message, not as a sign-in", async () => {
    mockListContactMessages.mockRejectedValue(refusalWithoutSharedWording());

    const { listContactMessages } = await import("./contact-message");
    const result = await listContactMessages("TENANT001", "en");

    expect(result).toMatchObject({
      message: "Could not load the contact messages. Please try again later.",
      messages: [],
      ok: false,
      requiresSignIn: false,
    });
  });

  it("reads one message in full", async () => {
    mockGetContactMessage.mockResolvedValue({
      message: { ...adminContactMessage, handledAt: "2026-06-03T00:00:00Z" },
    });

    const { getContactMessage } = await import("./contact-message");
    const result = await getContactMessage("TENANT001", "en", "CONTACT0001");

    expect(mockGetContactMessage).toHaveBeenCalledWith(
      { publicId: "CONTACT0001", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({
      contactMessage: {
        ...contactMessageItem,
        handledAt: "2026-06-03T00:00:00Z",
      },
      ok: true,
    });
  });

  it("reads the staff note with the message", async () => {
    mockGetContactMessage.mockResolvedValue({
      message: {
        ...adminContactMessage,
        staffNote: "Asked the reader for their device.",
      },
    });

    const { getContactMessage } = await import("./contact-message");
    const result = await getContactMessage("TENANT001", "en", "CONTACT0001");

    expect(result).toEqual({
      contactMessage: {
        ...contactMessageItem,
        staffNote: "Asked the reader for their device.",
      },
      ok: true,
    });
  });

  it("reads the exchange under the message in the order the API gave it", async () => {
    mockGetContactMessage.mockResolvedValue({
      message: {
        ...adminContactMessage,
        entries: [
          {
            authorName: "Kei Arata",
            authorPublicId: "STAFF000001",
            authorUserId: "018f0f80-0001-7000-8000-000000000001",
            body: "Every episode marked free.",
            createdAt: "2026-06-02T00:00:00Z",
            direction: "staff",
            fromEmail: "",
            id: "018f0f80-0004-7000-8000-000000000001",
          },
          {
            authorName: "",
            authorPublicId: "",
            authorUserId: "",
            body: "And on the app?",
            createdAt: "2026-06-03T00:00:00Z",
            direction: "reader",
            fromEmail: "reader.work@example.com",
            id: "018f0f80-0004-7000-8000-000000000002",
          },
        ],
        entryCount: 2,
      },
    });

    const { getContactMessage } = await import("./contact-message");
    const result = await getContactMessage("TENANT001", "en", "CONTACT0001");

    expect(result).toEqual({
      contactMessage: {
        ...contactMessageItem,
        entries: [
          {
            authorName: "Kei Arata",
            authorPublicId: "STAFF000001",
            body: "Every episode marked free.",
            createdAt: "2026-06-02T00:00:00Z",
            direction: "staff",
            fromEmail: "",
            id: "018f0f80-0004-7000-8000-000000000001",
          },
          {
            authorName: "",
            authorPublicId: "",
            body: "And on the app?",
            createdAt: "2026-06-03T00:00:00Z",
            direction: "reader",
            fromEmail: "reader.work@example.com",
            id: "018f0f80-0004-7000-8000-000000000002",
          },
        ],
        entryCount: 2,
      },
      ok: true,
    });
  });

  it.each([Code.NotFound, Code.PermissionDenied])(
    "reads a message the API will not show (%s) as not found",
    async (code) => {
      mockGetContactMessage.mockRejectedValue(
        new ConnectError("missing", code)
      );

      const { getContactMessage } = await import("./contact-message");

      expect(await getContactMessage("TENANT001", "en", "OTHER000001")).toEqual(
        { notFound: true, ok: false }
      );
    }
  );

  it("reports a failed read as a message, not as a missing one", async () => {
    mockGetContactMessage.mockRejectedValue(refusalWithoutSharedWording());

    const { getContactMessage } = await import("./contact-message");
    const result = await getContactMessage("TENANT001", "en", "CONTACT0001");

    expect(result).toEqual({
      message: "Could not load the contact message. Please try again later.",
      ok: false,
      requiresSignIn: false,
    });
  });

  it("reports an answer with no message in it as a failed read", async () => {
    mockGetContactMessage.mockResolvedValue({});

    const { getContactMessage } = await import("./contact-message");
    const result = await getContactMessage("TENANT001", "en", "CONTACT0001");

    expect(result).toEqual({
      message: "Could not load the contact message. Please try again later.",
      ok: false,
      requiresSignIn: false,
    });
  });

  it("asks for a sign-in when the session is rejected on reading one message", async () => {
    mockGetContactMessage.mockRejectedValue(
      new ConnectError("no session", Code.Unauthenticated)
    );

    const { getContactMessage } = await import("./contact-message");
    const result = await getContactMessage("TENANT001", "en", "CONTACT0001");

    expect(result).toEqual({
      message: signInAgain,
      ok: false,
      requiresSignIn: true,
    });
  });

  it("asks for a sign-in instead of reading one message without a session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { getContactMessage } = await import("./contact-message");
    const result = await getContactMessage("TENANT001", "en", "CONTACT0001");

    expect(mockGetContactMessage).not.toHaveBeenCalled();
    expect(result).toEqual({
      message: signInAgain,
      ok: false,
      requiresSignIn: true,
    });
  });

  it("finds the message a reference names", async () => {
    mockGetContactMessageByReference.mockResolvedValue({
      message: adminContactMessage,
    });

    const { findContactMessageByReference } = await import("./contact-message");

    const result = await findContactMessageByReference(
      "TENANT001",
      "en",
      "7k3ma 9qxtb"
    );

    expect(mockGetContactMessageByReference).toHaveBeenCalledWith(
      { reference: "7k3ma 9qxtb", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({ contactMessage: contactMessageItem, ok: true });
  });

  it.each([Code.NotFound, Code.InvalidArgument])(
    "finds nothing for a reference the API answers %s for",
    async (code) => {
      mockGetContactMessageByReference.mockRejectedValue(
        new ConnectError("refused", code)
      );

      const { findContactMessageByReference } =
        await import("./contact-message");

      expect(
        await findContactMessageByReference("TENANT001", "en", "nonsense")
      ).toEqual({ contactMessage: null, ok: true });
    }
  );

  it.each([
    {
      code: Code.Unavailable,
      message: "Could not connect to the server. Please try again later.",
    },
    {
      code: Code.Unimplemented,
      message: "Could not load the contact messages. Please try again later.",
    },
  ])(
    "reports a search the API could not run ($code) as a message, not as nothing found",
    async ({ code, message }) => {
      mockGetContactMessageByReference.mockRejectedValue(
        new ConnectError("failed", code)
      );

      const { findContactMessageByReference } =
        await import("./contact-message");

      expect(
        await findContactMessageByReference("TENANT001", "en", "7K3MA-9QXTB")
      ).toEqual({ message, ok: false, requiresSignIn: false });
    }
  );

  it("asks for a sign-in instead of searching without a session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { findContactMessageByReference } = await import("./contact-message");

    expect(
      await findContactMessageByReference("TENANT001", "en", "7K3MA-9QXTB")
    ).toEqual({ message: signInAgain, ok: false, requiresSignIn: true });
    expect(mockGetContactMessageByReference).not.toHaveBeenCalled();
  });

  it.each([true, false])("states the handled flag as %s", async (handled) => {
    mockMarkContactMessageHandled.mockResolvedValue({});

    const { markContactMessageHandled } = await import("./contact-message");

    const result = await markContactMessageHandled(
      {
        handled,
        contactMessageId: "018f0f80-0003-7000-8000-000000000001",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(mockMarkContactMessageHandled).toHaveBeenCalledWith(
      {
        handled,
        contactMessageId: "018f0f80-0003-7000-8000-000000000001",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({ ok: true });
  });

  it.each([
    {
      change: "marking handled",
      handled: true,
      message: "Could not mark the message handled. Please try again later.",
    },
    {
      change: "reopening",
      handled: false,
      message: "Could not reopen the message. Please try again later.",
    },
  ])("says that $change is what was refused", async ({ handled, message }) => {
    mockMarkContactMessageHandled.mockRejectedValue(
      refusalWithoutSharedWording()
    );

    const { markContactMessageHandled } = await import("./contact-message");

    const result = await markContactMessageHandled(
      {
        handled,
        contactMessageId: "018f0f80-0003-7000-8000-000000000001",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({ message, ok: false });
  });

  it("rethrows a rejected session so the Action can send staff to sign in", async () => {
    const error = new ConnectError("no session", Code.Unauthenticated);
    mockMarkContactMessageHandled.mockRejectedValue(error);

    const { markContactMessageHandled } = await import("./contact-message");

    await expect(
      markContactMessageHandled(
        {
          contactMessageId: "018f0f80-0003-7000-8000-000000000001",
          handled: true,
          tenantId: "TENANT001",
        },
        "en"
      )
    ).rejects.toBe(error);
  });

  it("does not call the API when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { markContactMessageHandled } = await import("./contact-message");

    const result = await markContactMessageHandled(
      {
        contactMessageId: "018f0f80-0003-7000-8000-000000000001",
        handled: true,
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(mockMarkContactMessageHandled).not.toHaveBeenCalled();
    expect(result).toEqual({ message: signInAgain, ok: false });
  });

  it.each(["018f0f80-0001-7000-8000-000000000002", ""])(
    "states the assignee %j",
    async (assigneeUserId) => {
      mockAssignContactMessage.mockResolvedValue({});

      const { assignContactMessage } = await import("./contact-message");

      const result = await assignContactMessage(
        {
          assigneeUserId,
          contactMessageId: "018f0f80-0003-7000-8000-000000000001",
          tenantId: "TENANT001",
        },
        "en"
      );

      expect(mockAssignContactMessage).toHaveBeenCalledWith(
        {
          assigneeUserId,
          contactMessageId: "018f0f80-0003-7000-8000-000000000001",
          tenant: { tenantId: "TENANT001" },
        },
        { headers: { Authorization: "Bearer session-token" } }
      );
      expect(result).toEqual({ ok: true });
    }
  );

  it.each([
    {
      assigneeUserId: "018f0f80-0001-7000-8000-000000000009",
      change: "assigning",
      message: "Could not assign the message. Please try again later.",
    },
    {
      assigneeUserId: "",
      change: "unassigning",
      message:
        "Could not clear the message's assignee. Please try again later.",
    },
  ])(
    "says that $change is what was refused",
    async ({ assigneeUserId, message }) => {
      mockAssignContactMessage.mockRejectedValue(refusalWithoutSharedWording());

      const { assignContactMessage } = await import("./contact-message");

      const result = await assignContactMessage(
        {
          assigneeUserId,
          contactMessageId: "018f0f80-0003-7000-8000-000000000001",
          tenantId: "TENANT001",
        },
        "en"
      );

      expect(result).toEqual({ message, ok: false });
    }
  );

  it("does not assign a message when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { assignContactMessage } = await import("./contact-message");

    const result = await assignContactMessage(
      {
        assigneeUserId: "018f0f80-0001-7000-8000-000000000002",
        contactMessageId: "018f0f80-0003-7000-8000-000000000001",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(mockAssignContactMessage).not.toHaveBeenCalled();
    expect(result).toEqual({ message: signInAgain, ok: false });
  });

  it("rethrows a session the assignment was refused for", async () => {
    const error = new ConnectError("no session", Code.Unauthenticated);
    mockAssignContactMessage.mockRejectedValue(error);

    const { assignContactMessage } = await import("./contact-message");

    await expect(
      assignContactMessage(
        {
          assigneeUserId: "",
          contactMessageId: "018f0f80-0003-7000-8000-000000000001",
          tenantId: "TENANT001",
        },
        "en"
      )
    ).rejects.toBe(error);
  });

  it.each(["The reader uses an old tablet.", ""])(
    "states the staff note %j",
    async (staffNote) => {
      mockUpdateContactMessageStaffNote.mockResolvedValue({});

      const { updateContactMessageStaffNote } =
        await import("./contact-message");

      const result = await updateContactMessageStaffNote(
        {
          staffNote,
          contactMessageId: "018f0f80-0003-7000-8000-000000000001",
          tenantId: "TENANT001",
        },
        "en"
      );

      expect(mockUpdateContactMessageStaffNote).toHaveBeenCalledWith(
        {
          staffNote,
          contactMessageId: "018f0f80-0003-7000-8000-000000000001",
          tenant: { tenantId: "TENANT001" },
        },
        { headers: { Authorization: "Bearer session-token" } }
      );
      expect(result).toEqual({ ok: true });
    }
  );

  it("reports a refused staff note as a message", async () => {
    mockUpdateContactMessageStaffNote.mockRejectedValue(
      refusalWithoutSharedWording()
    );

    const { updateContactMessageStaffNote } = await import("./contact-message");

    const result = await updateContactMessageStaffNote(
      {
        contactMessageId: "018f0f80-0003-7000-8000-000000000001",
        staffNote: "A note.",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({
      message: "Could not save the staff note. Please try again later.",
      ok: false,
    });
  });

  it("rethrows a session the staff note was refused for", async () => {
    const error = new ConnectError("no session", Code.Unauthenticated);
    mockUpdateContactMessageStaffNote.mockRejectedValue(error);

    const { updateContactMessageStaffNote } = await import("./contact-message");

    await expect(
      updateContactMessageStaffNote(
        {
          contactMessageId: "018f0f80-0003-7000-8000-000000000001",
          staffNote: "A note.",
          tenantId: "TENANT001",
        },
        "en"
      )
    ).rejects.toBe(error);
  });

  it("does not save a staff note when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { updateContactMessageStaffNote } = await import("./contact-message");

    const result = await updateContactMessageStaffNote(
      {
        contactMessageId: "018f0f80-0003-7000-8000-000000000001",
        staffNote: "A note.",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(mockUpdateContactMessageStaffNote).not.toHaveBeenCalled();
    expect(result).toEqual({ message: signInAgain, ok: false });
  });

  it("sends the answer for the message it names", async () => {
    mockReplyToContactMessage.mockResolvedValue({});

    const { replyToContactMessage } = await import("./contact-message");

    const result = await replyToContactMessage(
      {
        body: "Every episode marked free.",
        contactMessageId: "018f0f80-0003-7000-8000-000000000001",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(mockReplyToContactMessage).toHaveBeenCalledWith(
      {
        body: "Every episode marked free.",
        contactMessageId: "018f0f80-0003-7000-8000-000000000001",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({ ok: true });
  });

  it("reports a refused answer as a message", async () => {
    mockReplyToContactMessage.mockRejectedValue(refusalWithoutSharedWording());

    const { replyToContactMessage } = await import("./contact-message");

    const result = await replyToContactMessage(
      {
        body: "An answer.",
        contactMessageId: "018f0f80-0003-7000-8000-000000000001",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({
      message: "Could not send the answer. Please try again later.",
      ok: false,
    });
  });

  it("rethrows a session the answer was refused for", async () => {
    const error = new ConnectError("no session", Code.Unauthenticated);
    mockReplyToContactMessage.mockRejectedValue(error);

    const { replyToContactMessage } = await import("./contact-message");

    await expect(
      replyToContactMessage(
        {
          body: "An answer.",
          contactMessageId: "018f0f80-0003-7000-8000-000000000001",
          tenantId: "TENANT001",
        },
        "en"
      )
    ).rejects.toBe(error);
  });

  it("does not send an answer when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { replyToContactMessage } = await import("./contact-message");

    const result = await replyToContactMessage(
      {
        body: "An answer.",
        contactMessageId: "018f0f80-0003-7000-8000-000000000001",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(mockReplyToContactMessage).not.toHaveBeenCalled();
    expect(result).toEqual({ message: signInAgain, ok: false });
  });

  it("offers every active tenant admin across every page of members, and nobody else", async () => {
    mockListTenantMembers
      .mockResolvedValueOnce({
        members: [
          {
            email: "one@example.com",
            name: "Staff One",
            role: "tenant_admin",
            status: "active",
            userId: "018f0f80-0001-7000-8000-000000000001",
            userPublicId: "STAFF000001",
          },
          {
            email: "editor@example.com",
            name: "Editor",
            role: "tenant_editor",
            status: "active",
            userId: "018f0f80-0001-7000-8000-000000000003",
            userPublicId: "STAFF000003",
          },
          {
            email: "suspended@example.com",
            name: "Suspended",
            role: "tenant_admin",
            status: "suspended",
            userId: "018f0f80-0001-7000-8000-000000000004",
            userPublicId: "STAFF000004",
          },
        ],
        nextToken: "page-2",
      })
      .mockResolvedValueOnce({
        members: [
          {
            email: "two@example.com",
            name: "",
            role: "tenant_admin",
            status: "active",
            userId: "018f0f80-0001-7000-8000-000000000002",
            userPublicId: "STAFF000002",
          },
        ],
      });

    const { listContactMessageAssignees } = await import("./contact-message");
    const result = await listContactMessageAssignees("TENANT001", "en");

    expect(mockListTenantMembers).toHaveBeenLastCalledWith(
      { limit: 100, tenant: { tenantId: "TENANT001" }, token: "page-2" },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({
      assignees: [
        {
          name: "Staff One",
          userId: "018f0f80-0001-7000-8000-000000000001",
          userPublicId: "STAFF000001",
        },
        {
          name: "two@example.com",
          userId: "018f0f80-0001-7000-8000-000000000002",
          userPublicId: "STAFF000002",
        },
      ],
      ok: true,
    });
  });

  it("fails rather than offering the part of the staff it read", async () => {
    mockListTenantMembers
      .mockResolvedValueOnce({
        members: [
          {
            name: "Staff One",
            role: "tenant_admin",
            status: "active",
            userId: "018f0f80-0001-7000-8000-000000000001",
            userPublicId: "STAFF000001",
          },
        ],
        nextToken: "page-2",
      })
      .mockRejectedValueOnce(refusalWithoutSharedWording());

    const { listContactMessageAssignees } = await import("./contact-message");
    const result = await listContactMessageAssignees("TENANT001", "en");

    expect(result).toEqual({
      assignees: [],
      message:
        "Could not load the staff the message can be assigned to. Please try again later.",
      ok: false,
      requiresSignIn: false,
    });
  });

  it("fails when the member list repeats a page instead of ending", async () => {
    mockListTenantMembers.mockResolvedValue({
      members: [
        {
          name: "Staff One",
          role: "tenant_admin",
          status: "active",
          userId: "018f0f80-0001-7000-8000-000000000001",
          userPublicId: "STAFF000001",
        },
      ],
      nextToken: "page-2",
    });

    const { listContactMessageAssignees } = await import("./contact-message");
    const result = await listContactMessageAssignees("TENANT001", "en");

    expect(mockListTenantMembers).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      assignees: [],
      message:
        "Could not load the staff the message can be assigned to. Please try again later.",
      ok: false,
      requiresSignIn: false,
    });
  });

  it("asks for a sign-in when the session is rejected on listing the staff", async () => {
    mockListTenantMembers.mockRejectedValue(
      new ConnectError("no session", Code.Unauthenticated)
    );

    const { listContactMessageAssignees } = await import("./contact-message");
    const result = await listContactMessageAssignees("TENANT001", "en");

    expect(result).toEqual({
      assignees: [],
      message: signInAgain,
      ok: false,
      requiresSignIn: true,
    });
  });

  it("asks for sign-in without listing the staff when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { listContactMessageAssignees } = await import("./contact-message");
    const result = await listContactMessageAssignees("TENANT001", "en");

    expect(mockListTenantMembers).not.toHaveBeenCalled();
    expect(result).toEqual({
      assignees: [],
      message: signInAgain,
      ok: false,
      requiresSignIn: true,
    });
  });
});

describe("a failure no copy describes", () => {
  const calls: [
    name: string,
    rpc: Mock,
    call: (lib: typeof ContactMessageModule) => Promise<{ ok: boolean }>,
  ][] = [
    [
      "assignContactMessage",
      mockAssignContactMessage,
      (lib) =>
        lib.assignContactMessage(
          {
            assigneeUserId: "",
            contactMessageId: "018f0f80-0001-7000-8000-000000000001",
            tenantId: "TENANT001",
          },
          "en"
        ),
    ],
    [
      "findContactMessageByReference",
      mockGetContactMessageByReference,
      (lib) =>
        lib.findContactMessageByReference("TENANT001", "en", "REFERENCE001"),
    ],
    [
      "getContactMessage",
      mockGetContactMessage,
      (lib) => lib.getContactMessage("TENANT001", "en", "CONTACT00001"),
    ],
    [
      "listContactMessageAssignees",
      mockListTenantMembers,
      (lib) => lib.listContactMessageAssignees("TENANT001", "en"),
    ],
    [
      "listContactMessages",
      mockListContactMessages,
      (lib) => lib.listContactMessages("TENANT001", "en"),
    ],
    [
      "markContactMessageHandled",
      mockMarkContactMessageHandled,
      (lib) =>
        lib.markContactMessageHandled(
          {
            contactMessageId: "018f0f80-0001-7000-8000-000000000001",
            handled: true,
            tenantId: "TENANT001",
          },
          "en"
        ),
    ],
    [
      "replyToContactMessage",
      mockReplyToContactMessage,
      (lib) =>
        lib.replyToContactMessage(
          {
            body: "Thank you.",
            contactMessageId: "018f0f80-0001-7000-8000-000000000001",
            tenantId: "TENANT001",
          },
          "en"
        ),
    ],
    [
      "updateContactMessageStaffNote",
      mockUpdateContactMessageStaffNote,
      (lib) =>
        lib.updateContactMessageStaffNote(
          {
            contactMessageId: "018f0f80-0001-7000-8000-000000000001",
            staffNote: "",
            tenantId: "TENANT001",
          },
          "en"
        ),
    ],
  ];

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it.each(calls)("%s rethrows it", async (_, rpc, call) => {
    const error = new ConnectError("boom", Code.Internal);
    rpc.mockRejectedValueOnce(error);

    await expect(call(await import("./contact-message"))).rejects.toBe(error);
  });
});
