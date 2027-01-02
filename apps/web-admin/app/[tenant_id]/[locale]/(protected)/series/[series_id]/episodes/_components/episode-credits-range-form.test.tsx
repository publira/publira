// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import {
  cleanup,
  fireEvent,
  render as renderBase,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";

import type { BulkEditEpisodeCreditsActionState } from "../episode-types";
import { EpisodeCreditsRangeForm } from "./episode-credits-range-form";
import { EpisodeSelectionProvider } from "./episode-selection";

vi.mock("#lib/use-tenant-id", () => ({
  useTenantId: () => "TENANT001",
}));

// Rendered through `Input`, the stand-in is the control its Field names.
vi.mock("@publira/ui-components/combobox", async () => {
  const { Input } = await import("@publira/ui-components/input");

  return {
    Empty: () => null,
    Input: () => null,
    Items: () => null,
    Popup: () => null,
    Root: ({
      disabled,
      items,
      onValueChange,
      value,
    }: {
      disabled?: boolean;
      items: { label: string; value: string }[];
      onValueChange: (next: string) => void;
      value: string;
    }) => (
      <Input
        disabled={disabled}
        onChange={(event) => onValueChange(event.target.value)}
        render={
          <select>
            <option value="">-</option>
            {items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        }
        value={value}
      />
    ),
  };
});

vi.mock("@publira/ui-components/checkbox", () => ({
  Checkbox: ({
    checked,
    disabled,
    id,
    onCheckedChange,
  }: {
    checked?: boolean;
    disabled?: boolean;
    id?: string;
    onCheckedChange?: (checked: boolean) => void;
  }) => (
    <input
      checked={checked === true}
      disabled={disabled}
      id={id}
      onChange={(event) => onCheckedChange?.(event.target.checked)}
      type="checkbox"
    />
  ),
}));

vi.mock("@publira/ui-components/dialog", () => ({
  Close: ({ render }: { render: ReactNode }) => render,
  Footer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const t = bindMessages(sharedCatalog("en"), "en");

const episodes = Array.from({ length: 40 }, (_, index) => ({
  id: `EP${String(index + 1).padStart(2, "0")}-ID`,
  published: index === 1,
  publicId: `EP${String(index + 1).padStart(2, "0")}`,
  title: `Episode ${index + 1}`,
}));

const creators = [
  { id: "CREATOR_B", name: "Artist B" },
  { id: "CREATOR_C", name: "Artist C" },
];

const creatorRoles = [{ id: "ROLE_ARTIST", name: "Artist" }];

type FormProps = ComponentProps<typeof EpisodeCreditsRangeForm>;

const rangeForm = (props: Partial<FormProps> = {}) => (
  <EpisodeCreditsRangeForm
    action={() => Promise.resolve(null)}
    canChangePublished
    canSetShare
    creatorRoles={creatorRoles}
    creators={creators}
    episodes={episodes}
    isEpisodePending={false}
    onRetryEpisodes={() => {}}
    seriesId="SERIES001"
    {...props}
  />
);

const render = ({
  initialSelectedIds = [],
  ...props
}: Partial<FormProps> & { initialSelectedIds?: readonly string[] } = {}) =>
  renderBase(rangeForm(props), {
    wrapper: ({ children }) => (
      <AdminLocaleTestProvider locale="en">
        <EpisodeSelectionProvider initialSelectedIds={initialSelectedIds}>
          {children}
        </EpisodeSelectionProvider>
      </AdminLocaleTestProvider>
    ),
  });

const episodeCheckbox = (publicId: string, title: string) =>
  screen.getByRole<HTMLInputElement>("checkbox", {
    name: t("admin.series.episodes.credits.episode_option", {
      id: publicId,
      title,
    }),
  });

const creatorPickers = () =>
  screen.getAllByRole<HTMLSelectElement>("combobox", { name: "Author" });

const applyButton = () => screen.getByRole("button", { name: "Apply" });

const edit = {
  current: Promise.withResolvers<BulkEditEpisodeCreditsActionState>(),
};

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  edit.current.resolve(null);
  edit.current = Promise.withResolvers<BulkEditEpisodeCreditsActionState>();
});

/**
 * Whether a control refuses input. A native control its `<fieldset>`
 * closes matches `:disabled`, and a Base UI radio says so with
 * `aria-disabled`.
 */
const isClosed = (element: HTMLElement) =>
  element.matches(":disabled") ||
  element.getAttribute("aria-disabled") === "true";

const submittedControls = () => [
  ...screen.getAllByRole("radio"),
  ...creatorPickers(),
  episodeCheckbox("EP01", "Episode 1"),
  episodeCheckbox("EP02", "Episode 2"),
];

describe("EpisodeCreditsRangeForm", () => {
  it("counts eleven checked episodes of a 40-episode series and does not enable apply until the credit is chosen", () => {
    render({
      initialSelectedIds: episodes.slice(0, 11).map((episode) => episode.id),
    });

    fireEvent.click(screen.getByRole("radio", { name: /Replace/u }));

    expect(screen.getByText("11 episodes selected.")).toBeDefined();
    expect(applyButton().hasAttribute("disabled")).toBe(true);
  });

  it("previews a replace on eleven checked episodes and applies it as one save", async () => {
    const action = vi.fn(
      (
        _prev: BulkEditEpisodeCreditsActionState,
        formData: FormData
      ): Promise<BulkEditEpisodeCreditsActionState> => {
        expect(formData.get("operation")).toBe("replace");
        expect(formData.get("episode_ids")).toBe(
          JSON.stringify(episodes.slice(0, 11).map((episode) => episode.id))
        );
        expect(formData.get("from_creator_id")).toBe("CREATOR_B");
        expect(formData.get("from_role_id")).toBe("ROLE_ARTIST");
        expect(formData.get("to_creator_id")).toBe("CREATOR_C");
        expect(formData.get("to_role_id")).toBe("ROLE_ARTIST");

        return Promise.resolve({
          changedEpisodeIds: episodes.slice(0, 11).map((episode) => episode.id),
          ok: true,
          reopenedEpisodeCount: 0,
          unchangedEpisodes: [],
        });
      }
    );

    render({
      action,
      initialSelectedIds: episodes.slice(0, 11).map((episode) => episode.id),
    });

    fireEvent.click(screen.getByRole("radio", { name: /Replace/u }));
    const [fromCreator, toCreator] = creatorPickers();

    if (!fromCreator || !toCreator) {
      throw new Error("replace offers two author pickers");
    }

    fireEvent.change(fromCreator, { target: { value: "CREATOR_B" } });
    fireEvent.change(toCreator, { target: { value: "CREATOR_C" } });

    expect(
      screen.getByText(
        t("admin.series.episodes.credits.preview_replace", {
          count: 11,
          from_creator: "Artist B",
          from_role: "Artist",
          to_creator: "Artist C",
          to_role: "Artist",
        })
      )
    ).toBeDefined();
    expect(applyButton().hasAttribute("disabled")).toBe(false);

    const form = applyButton().closest("form");

    if (!(form instanceof HTMLFormElement)) {
      throw new TypeError("apply is not inside a form");
    }

    fireEvent.submit(form);

    expect(await screen.findByText("Changed 11 episodes")).toBeDefined();
    expect(screen.getByText("Episode 1")).toBeDefined();
    expect(screen.getByText("Episode 11")).toBeDefined();
    expect(screen.queryByText("Episode 12")).toBeNull();
    expect(action).toHaveBeenCalledOnce();
  });

  it("posts a sparse selection in reading order, not in check order", async () => {
    const action = vi.fn(
      (
        _prev: BulkEditEpisodeCreditsActionState,
        formData: FormData
      ): Promise<BulkEditEpisodeCreditsActionState> => {
        expect(JSON.parse(String(formData.get("episode_ids")))).toEqual([
          "EP01-ID",
          "EP07-ID",
          "EP11-ID",
        ]);

        return Promise.resolve({
          changedEpisodeIds: ["EP01-ID", "EP07-ID", "EP11-ID"],
          ok: true,
          reopenedEpisodeCount: 0,
          unchangedEpisodes: [],
        });
      }
    );

    render({ action });

    fireEvent.click(episodeCheckbox("EP11", "Episode 11"));
    fireEvent.click(episodeCheckbox("EP01", "Episode 1"));
    fireEvent.click(episodeCheckbox("EP07", "Episode 7"));
    fireEvent.click(screen.getByRole("radio", { name: /Add/u }));
    const [creator] = creatorPickers();

    if (!creator) {
      throw new Error("add offers an author picker");
    }

    fireEvent.change(creator, { target: { value: "CREATOR_B" } });

    expect(screen.getByText("3 episodes selected.")).toBeDefined();
    expect(applyButton().hasAttribute("disabled")).toBe(false);

    const form = applyButton().closest("form");

    if (!(form instanceof HTMLFormElement)) {
      throw new TypeError("apply is not inside a form");
    }

    fireEvent.submit(form);

    expect(await screen.findByText("Changed 3 episodes")).toBeDefined();
    expect(action).toHaveBeenCalledOnce();
  });

  it("previews a set-share and posts the share as typed", async () => {
    const action = vi.fn(
      (
        _prev: BulkEditEpisodeCreditsActionState,
        formData: FormData
      ): Promise<BulkEditEpisodeCreditsActionState> => {
        expect(formData.get("operation")).toBe("set_share");
        expect(formData.get("creator_id")).toBe("CREATOR_B");
        expect(formData.get("role_id")).toBe("ROLE_ARTIST");
        expect(formData.get("share")).toBe("25");

        return Promise.resolve({
          changedEpisodeIds: ["EP01-ID", "EP02-ID", "EP03-ID"],
          ok: true,
          reopenedEpisodeCount: 0,
          unchangedEpisodes: [],
        });
      }
    );

    render({ action, initialSelectedIds: ["EP01-ID", "EP02-ID", "EP03-ID"] });

    fireEvent.click(screen.getByRole("radio", { name: /Set share/u }));
    const [creator] = creatorPickers();

    if (!creator) {
      throw new Error("set-share offers an author picker");
    }

    fireEvent.change(creator, { target: { value: "CREATOR_B" } });

    // The credit alone is not a set-share: the share has to be stated.
    expect(applyButton().hasAttribute("disabled")).toBe(true);

    fireEvent.change(screen.getByRole("textbox", { name: "Share (%)" }), {
      target: { value: "25" },
    });

    expect(
      screen.getByText(
        "Set the share of Artist B as Artist to 25% on 3 selected episodes."
      )
    ).toBeDefined();
    expect(applyButton().hasAttribute("disabled")).toBe(false);

    const form = applyButton().closest("form");

    if (!(form instanceof HTMLFormElement)) {
      throw new TypeError("apply is not inside a form");
    }

    fireEvent.submit(form);

    expect(await screen.findByText("Changed 3 episodes")).toBeDefined();
    expect(action).toHaveBeenCalledOnce();
  });

  // Only a tenant admin changes what a credit is paid.
  it("does not offer set-share to an editor", () => {
    render({ canSetShare: false });

    expect(screen.queryByRole("radio", { name: /Set share/u })).toBeNull();
    expect(screen.getByRole("radio", { name: /Replace/u })).toBeDefined();
    expect(screen.getByRole("radio", { name: /Remove/u })).toBeDefined();
  });

  // A published episode is not reviewed again, so while the tenant requires
  // review the API refuses an editor's operation that reaches one.
  it("holds an editor's operation on a selection with a published episode back until it is left out", () => {
    render({
      canChangePublished: false,
      initialSelectedIds: ["EP01-ID", "EP02-ID"],
    });

    const [creator] = creatorPickers();

    if (!creator) {
      throw new Error("add offers an author picker");
    }

    fireEvent.change(creator, { target: { value: "CREATOR_B" } });

    const held = t("admin.series.episodes.credits.published_admin_only");

    expect(screen.getByText(held)).toBeDefined();
    expect(screen.getAllByText("Published")).toHaveLength(1);
    expect(applyButton().hasAttribute("disabled")).toBe(true);

    // The mark is read out with the episode it belongs to.
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Episode 2 (EP02) Published" })
    );

    expect(screen.queryByText(held)).toBeNull();
    expect(applyButton().hasAttribute("disabled")).toBe(false);
  });

  it("applies to a published episode for a member who may change it", () => {
    render({ initialSelectedIds: ["EP02-ID"] });

    const [creator] = creatorPickers();

    if (!creator) {
      throw new Error("add offers an author picker");
    }

    fireEvent.change(creator, { target: { value: "CREATOR_B" } });

    expect(
      screen.queryByText(
        t("admin.series.episodes.credits.published_admin_only")
      )
    ).toBeNull();
    expect(screen.queryByText("Published")).toBeNull();
    expect(applyButton().hasAttribute("disabled")).toBe(false);
  });

  it("keeps apply disabled and says why while the share is not one", () => {
    render({ initialSelectedIds: ["EP01-ID"] });

    fireEvent.click(screen.getByRole("radio", { name: /Set share/u }));
    const [creator] = creatorPickers();

    if (!creator) {
      throw new Error("set-share offers an author picker");
    }

    fireEvent.change(creator, { target: { value: "CREATOR_B" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Share (%)" }), {
      target: { value: "120" },
    });

    expect(
      screen.getByText(
        "Enter each share as a percentage from 0 to 100, with up to two decimal places."
      )
    ).toBeDefined();
    expect(applyButton().hasAttribute("disabled")).toBe(true);
  });

  describe("telling an empty list from one that could not be read", () => {
    const lists: {
      emptyCopy: string;
      emptyProps: Partial<FormProps>;
      errorProps: Partial<FormProps>;
      list: string;
    }[] = [
      {
        emptyCopy: "No authors are available. Create an author first.",
        emptyProps: { creators: [] },
        errorProps: { creatorsErrorMessage: "Not read." },
        list: "authors",
      },
      {
        emptyCopy:
          "This tenant has no author roles. Create one on the author roles page first.",
        emptyProps: { creatorRoles: [] },
        errorProps: { creatorRolesErrorMessage: "Not read." },
        list: "author roles",
      },
      {
        emptyCopy: "This series has no episodes.",
        emptyProps: { episodes: [] },
        errorProps: { episodesErrorMessage: "Not read." },
        list: "episodes",
      },
    ];

    it.each(lists)(
      "says there are no $list when the list was read and is empty",
      ({ emptyCopy, emptyProps }) => {
        render(emptyProps);

        expect(screen.getByText(emptyCopy)).toBeDefined();
        expect(screen.queryByText("No matching episodes found.")).toBeNull();
      }
    );

    it.each(lists)(
      "shows only the error when the $list could not be read",
      ({ emptyCopy, emptyProps, errorProps }) => {
        render({ ...emptyProps, ...errorProps });

        expect(screen.getByText("Not read.")).toBeDefined();
        expect(screen.queryByText(emptyCopy)).toBeNull();
        expect(screen.queryByText("No matching episodes found.")).toBeNull();
      }
    );

    it("says no episode matches when the search leaves none of those read", () => {
      render();

      fireEvent.change(
        screen.getByRole("searchbox", { name: "Filter episodes" }),
        { target: { value: "no such episode" } }
      );

      expect(screen.getByText("No matching episodes found.")).toBeDefined();
    });
  });

  // The Action carries the operation, the credit, and the selection the form
  // held when it was submitted, so a change made while it is in flight would
  // not be the edit that gets applied.
  it("shows a refusal beside the author, the role, and the share it is about", async () => {
    render({
      action: () =>
        Promise.resolve({
          fieldErrors: {
            creator_id: "Refused author.",
            role_id: "Refused role.",
            share: "Refused share.",
          },
          message: "Refused.",
          ok: false,
        }),
      initialSelectedIds: ["EP01-ID"],
    });

    fireEvent.click(screen.getByRole("radio", { name: /Set share/u }));

    const [creator] = creatorPickers();
    const share = screen.getByRole("textbox", { name: /^Share/u });

    if (!creator) {
      throw new Error("set-share offers an author picker");
    }

    fireEvent.change(creator, { target: { value: "CREATOR_B" } });
    fireEvent.change(share, { target: { value: "25" } });
    fireEvent.click(applyButton());

    expect(await screen.findByText("Refused share.")).toBeDefined();
    expect(screen.getByText("Refused author.")).toBeDefined();
    expect(screen.getByText("Refused role.")).toBeDefined();
    expect(creator.getAttribute("aria-invalid")).toBe("true");
    expect(share.getAttribute("aria-invalid")).toBe("true");
  });

  it("closes the operation, the credit, and the selection while the edit is in flight", async () => {
    render({
      action: () => edit.current.promise,
      initialSelectedIds: ["EP01-ID"],
    });

    const [creator] = creatorPickers();

    if (!creator) {
      throw new Error("add offers an author picker");
    }

    fireEvent.change(creator, { target: { value: "CREATOR_B" } });

    for (const control of submittedControls()) {
      expect(isClosed(control)).toBe(false);
    }

    fireEvent.click(applyButton());

    await waitFor(() => {
      for (const control of submittedControls()) {
        expect(isClosed(control)).toBe(true);
      }
    });
  });

  describe("when one of its lists could not be read", () => {
    const unread: { list: string; props: Partial<FormProps> }[] = [
      {
        list: "authors",
        props: { creators: [], creatorsErrorMessage: "Not read." },
      },
      {
        list: "author roles",
        props: { creatorRoles: [], creatorRolesErrorMessage: "Not read." },
      },
      {
        list: "episodes",
        props: { episodes: [], episodesErrorMessage: "Not read." },
      },
    ];

    it.each(unread)("shows why the $list are missing", ({ props }) => {
      render(props);

      expect(screen.getByText("Not read.")).toBeDefined();
    });

    // Retrying reads all three lists again under the credit already chosen, so
    // the choice alone does not say that its author and role are still offered.
    it.each(unread)(
      "does not apply a complete edit once the $list are gone",
      ({ props }) => {
        const { rerender } = render({ initialSelectedIds: ["EP01-ID"] });

        const [creator] = creatorPickers();

        if (!creator) {
          throw new Error("add offers an author picker");
        }

        fireEvent.change(creator, { target: { value: "CREATOR_B" } });
        expect(applyButton().hasAttribute("disabled")).toBe(false);

        rerender(rangeForm(props));

        expect(applyButton().hasAttribute("disabled")).toBe(true);
      }
    );

    it("reads the lists again when the episodes are retried", () => {
      const onRetryEpisodes = vi.fn();
      render({
        episodes: [],
        episodesErrorMessage: "Not read.",
        onRetryEpisodes,
      });

      fireEvent.click(screen.getByRole("button", { name: "Try again" }));

      expect(onRetryEpisodes).toHaveBeenCalledOnce();
    });
  });
});
