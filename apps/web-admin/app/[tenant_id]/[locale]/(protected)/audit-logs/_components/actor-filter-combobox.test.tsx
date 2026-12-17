// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import {
  cleanup,
  fireEvent,
  render as renderBase,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";

import { searchAuditActorsAction } from "../_lib/actor-candidates-action";
import { ActorFilterCombobox } from "./actor-filter-combobox";

vi.mock("#components/client-message", () => ({
  ClientMessage: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
  useClientMessages: () => bindMessages(sharedCatalog("en"), "en"),
}));

vi.mock("#lib/use-tenant-id", () => ({
  useTenantId: () => "TENANT001",
}));

vi.mock("../_lib/actor-candidates-action", () => ({
  searchAuditActorsAction: vi.fn(),
}));

vi.mock("@publira/ui-components/multi-combobox", async () => {
  const { Input } = await import("@publira/ui-components/input");

  return {
    Chip: () => null,
    ChipRemove: () => null,
    Chips: () => null,
    // The empty list's copy is asserted, so it renders what it is given.
    Empty: ({ children }: { children: ReactNode }) => <p>{children}</p>,
    Input: () => null,
    InputGroup: () => null,
    Items: () => null,
    Popup: ({ children }: { children: ReactNode }) => children,
    // One field stands in for the text box, and each option is a button that
    // adds its value to the selection the way a pick in the list does.
    Root: ({
      children,
      items,
      onSearch,
      onValueChange,
      value,
    }: {
      children: ReactNode;
      items: { label: string; value: string }[];
      onSearch?: (query: string) => void;
      onValueChange: (next: string[]) => void;
      value: string[];
    }) => (
      <>
        <Input
          aria-label="Actor"
          onChange={(event) => onSearch?.(event.target.value)}
        />
        {items.map((item) => (
          <button
            aria-pressed={value.includes(item.value)}
            key={item.value}
            onClick={() => onValueChange([...value, item.value])}
            type="button"
          >
            {item.label}
          </button>
        ))}
        {children}
      </>
    ),
  };
});

const mockSearchAuditActorsAction = vi.mocked(searchAuditActorsAction);

const MEMBER_ONE_ID = "018f0e6d-1000-7000-8000-000000000001";
const MEMBER_TWO_ID = "018f0e6d-1000-7000-8000-000000000002";
const MEMBER_FAR_ID = "018f0e6d-1000-7000-8000-000000000150";

const memberOne = {
  id: MEMBER_ONE_ID,
  name: "Member One",
  publicId: "USER001",
  role: "",
};

const memberTwo = {
  id: MEMBER_TWO_ID,
  name: "Member Two",
  publicId: "USER002",
  role: "",
};

const memberFar = {
  id: MEMBER_FAR_ID,
  name: "Member 150",
  publicId: "USER150",
  role: "",
};

const render = (ui: ReactNode) =>
  renderBase(<form>{ui}</form>, {
    wrapper: ({ children }) => (
      <AdminLocaleTestProvider locale="en">{children}</AdminLocaleTestProvider>
    ),
  });

/** The actor the form submits, by key and by `public_id` beside it. */
const submittedActor = (container: HTMLElement) => {
  const form = container.querySelector("form");
  const data = form ? new FormData(form) : undefined;

  return {
    actor: data?.get("actor") ?? null,
    actorPublicId: data?.get("actor_public_id") ?? null,
  };
};

afterEach(() => {
  cleanup();
});

describe("ActorFilterCombobox", () => {
  beforeEach(() => {
    mockSearchAuditActorsAction.mockReset();
    mockSearchAuditActorsAction.mockResolvedValue({ actors: [], ok: true });
  });

  it("offers the other members beside the applied actor, which is selected", () => {
    const { container } = render(
      <ActorFilterCombobox
        candidates={[memberOne, memberTwo]}
        defaultActor={memberOne}
        loadErrorMessage={undefined}
      />
    );

    expect(
      screen
        .getByRole("button", { name: "Member One (USER001)" })
        .getAttribute("aria-pressed")
    ).toBe("true");
    expect(
      screen
        .getByRole("button", { name: "Member Two (USER002)" })
        .getAttribute("aria-pressed")
    ).toBe("false");
    expect(submittedActor(container)).toEqual({
      actor: MEMBER_ONE_ID,
      actorPublicId: "USER001",
    });
  });

  it("offers an applied actor who is no longer a member first", () => {
    render(
      <ActorFilterCombobox
        candidates={[memberOne]}
        defaultActor={{ id: "", name: "", publicId: "GONE001", role: "" }}
        loadErrorMessage={undefined}
      />
    );

    expect(
      screen.getAllByRole("button").map((button) => button.textContent)
    ).toEqual(["GONE001", "Member One (USER001)"]);
  });

  it("replaces the applied actor with the one picked next", () => {
    const { container } = render(
      <ActorFilterCombobox
        candidates={[memberOne, memberTwo]}
        defaultActor={memberOne}
        loadErrorMessage={undefined}
      />
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Member Two (USER002)" })
    );

    expect(submittedActor(container)).toEqual({
      actor: MEMBER_TWO_ID,
      actorPublicId: "USER002",
    });
    expect(
      screen
        .getByRole("button", { name: "Member One (USER001)" })
        .getAttribute("aria-pressed")
    ).toBe("false");
  });

  it("finds a member the first read did not return by searching as the operator types", async () => {
    mockSearchAuditActorsAction.mockResolvedValue({
      actors: [memberFar],
      ok: true,
    });

    const { container } = render(
      <ActorFilterCombobox
        candidates={[memberOne]}
        defaultActor={undefined}
        loadErrorMessage={undefined}
      />
    );

    fireEvent.change(screen.getByLabelText("Actor"), {
      target: { value: "far@example.com" },
    });

    await waitFor(() => {
      expect(mockSearchAuditActorsAction).toHaveBeenCalledWith(
        "TENANT001",
        "far@example.com",
        "en"
      );
    });

    fireEvent.click(
      await screen.findByRole("button", { name: "Member 150 (USER150)" })
    );

    expect(submittedActor(container)).toEqual({
      actor: MEMBER_FAR_ID,
      actorPublicId: "USER150",
    });
  });

  it("names a member the previous release's server listed without a key by public ID alone", () => {
    const { container } = render(
      <ActorFilterCombobox
        candidates={[
          { ...memberOne, id: "" },
          { ...memberTwo, id: "" },
        ]}
        defaultActor={undefined}
        loadErrorMessage={undefined}
      />
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Member Two (USER002)" })
    );

    expect(submittedActor(container)).toEqual({
      actor: "USER002",
      actorPublicId: null,
    });
  });

  it("searches once typing pauses rather than on every keystroke", async () => {
    vi.useFakeTimers();

    try {
      render(
        <ActorFilterCombobox
          candidates={[]}
          defaultActor={undefined}
          loadErrorMessage={undefined}
        />
      );

      fireEvent.change(screen.getByLabelText("Actor"), {
        target: { value: "m" },
      });
      await vi.advanceTimersByTimeAsync(100);
      fireEvent.change(screen.getByLabelText("Actor"), {
        target: { value: "me" },
      });
      await vi.advanceTimersByTimeAsync(100);
      expect(mockSearchAuditActorsAction).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(300);

      expect(mockSearchAuditActorsAction).toHaveBeenCalledOnce();
      expect(mockSearchAuditActorsAction).toHaveBeenCalledWith(
        "TENANT001",
        "me",
        "en"
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports a failed read of the members instead of claiming none matches", () => {
    render(
      <ActorFilterCombobox
        candidates={[]}
        defaultActor={undefined}
        loadErrorMessage="Could not load the actors to choose from."
      />
    );

    expect(
      screen.getByText("Could not load the actors to choose from.")
    ).toBeDefined();
    expect(screen.queryByText("No actor matches.")).toBeNull();
  });

  it("reports a failed search instead of claiming none matches", async () => {
    mockSearchAuditActorsAction.mockResolvedValue({
      actors: [],
      message: "The search failed.",
      ok: false,
    });

    render(
      <ActorFilterCombobox
        candidates={[]}
        defaultActor={undefined}
        loadErrorMessage={undefined}
      />
    );

    expect(screen.getByText("No actor matches.")).toBeDefined();

    fireEvent.change(screen.getByLabelText("Actor"), {
      target: { value: "member" },
    });

    expect(await screen.findByText("The search failed.")).toBeDefined();
    expect(screen.queryByText("No actor matches.")).toBeNull();
  });
});
