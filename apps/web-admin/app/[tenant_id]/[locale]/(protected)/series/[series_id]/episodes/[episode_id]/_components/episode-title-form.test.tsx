// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import type * as ActionForm from "@publira/ui-components/action-form";
import { Fieldset } from "@publira/ui-components/fieldset";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import Link from "next/link";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";

import { EpisodeTitleForm } from "./episode-title-form";

const push = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

const DRAFT_KEY =
  "publira:web-admin:draft:episode-title:STAFF001:TENANT001:EP001:";

const wrapper = ({ children }: { children: ReactNode }) => (
  <AdminLocaleTestProvider locale="en">{children}</AdminLocaleTestProvider>
);

const renderForm = (
  action: (
    prevState: ActionForm.State,
    formData: FormData
  ) => Promise<ActionForm.State> = () => Promise.resolve(null)
) =>
  render(
    <EpisodeTitleForm
      action={action}
      draftKey={DRAFT_KEY}
      episodeId="EP001-ID"
      episodePublicId="EP001"
      initialTitle="Episode 1 — A beginning morning"
      seriesPublicId="SERIES001"
      tenantId="TENANT001"
    />,
    { wrapper }
  );

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("EpisodeTitleForm", () => {
  it("opens on the title the episode holds", () => {
    renderForm();

    expect(
      screen.getByRole<HTMLInputElement>("textbox", { name: /Title/u }).value
    ).toBe("Episode 1 — A beginning morning");
  });

  it("sends the new title with the episode it names", async () => {
    const action = vi.fn((_prevState: ActionForm.State, _formData: FormData) =>
      Promise.resolve(null)
    );

    renderForm(action);

    const input = screen.getByRole<HTMLInputElement>("textbox", {
      name: /Title/u,
    });

    fireEvent.change(input, { target: { value: "Episode 1 — Morning" } });
    fireEvent.click(screen.getByRole("button", { name: "Update title" }));

    await waitFor(() => {
      expect(action).toHaveBeenCalledOnce();
    });
    const formData = action.mock.calls[0]?.[1];
    expect(formData?.get("title")).toBe("Episode 1 — Morning");
    expect(formData?.get("episode_id")).toBe("EP001-ID");
    expect(formData?.get("episode_public_id")).toBe("EP001");
    expect(formData?.get("series_public_id")).toBe("SERIES001");
    expect(formData?.get("tenant_id")).toBe("TENANT001");
  });

  it("shows the refusal the Action returned", async () => {
    renderForm(() =>
      Promise.resolve({
        message: "Could not update the title. Please try again later.",
        ok: false,
      })
    );

    fireEvent.click(screen.getByRole("button", { name: "Update title" }));

    expect(
      await screen.findByText(
        "Could not update the title. Please try again later."
      )
    ).toBeTruthy();
  });

  it("writes the title in the language of its tab", async () => {
    const action = vi.fn((_prevState: ActionForm.State, _formData: FormData) =>
      Promise.resolve(null)
    );

    render(
      <EpisodeTitleForm
        action={action}
        draftKey={DRAFT_KEY}
        episodeId="EP001-ID"
        episodePublicId="EP001"
        initialTitle="Episode 1 — Morning"
        seriesPublicId="SERIES001"
        tenantId="TENANT001"
        translationLocale="en"
      >
        <nav aria-label="Languages" />
      </EpisodeTitleForm>,
      { wrapper }
    );

    expect(screen.getByRole("navigation", { name: "Languages" })).toBeTruthy();
    expect(
      screen.getByText("The title readers of the English site and app see.")
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Update title" }));

    await waitFor(() => {
      expect(action).toHaveBeenCalledOnce();
    });
    expect(action.mock.calls[0]?.[1].get("translation_locale")).toBe("en");
  });

  it("adds the title in a language the episode has none in yet", async () => {
    const action = vi.fn((_prevState: ActionForm.State, _formData: FormData) =>
      Promise.resolve(null)
    );

    render(
      <EpisodeTitleForm
        action={action}
        draftKey={DRAFT_KEY}
        episodeId="EP001-ID"
        episodePublicId="EP001"
        initialTitle=""
        seriesPublicId="SERIES001"
        tenantId="TENANT001"
        translated={false}
        translationLocale="en"
      />,
      { wrapper }
    );

    expect(
      screen.getByText("This episode has no English title yet", {
        exact: false,
      })
    ).toBeTruthy();

    const input = screen.getByRole<HTMLInputElement>("textbox", {
      name: /Title/u,
    });

    expect(input.value).toBe("");
    fireEvent.change(input, { target: { value: "Episode 1 — Morning" } });
    fireEvent.click(screen.getByRole("button", { name: "Add translation" }));

    await waitFor(() => {
      expect(action).toHaveBeenCalledOnce();
    });
    const formData = action.mock.calls[0]?.[1];
    expect(formData?.get("title")).toBe("Episode 1 — Morning");
    expect(formData?.get("translation_locale")).toBe("en");
  });
});

const titleInput = () =>
  screen.getByRole<HTMLInputElement>("textbox", { name: /Title/u });

const SAVED_TITLE = "Episode 1 — A beginning morning";

const keepDraft = (title: string, base = SAVED_TITLE, key = DRAFT_KEY) => {
  window.localStorage.setItem(key, JSON.stringify({ base, title }));
};

/** The draft kept under {@link DRAFT_KEY}, as the field stores it. */
const keptDraft = () =>
  z
    .object({ base: z.string(), title: z.string() })
    .parse(JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? "null"));

const NOT_KEPT =
  "Not saved, and not kept in this browser, so the changes are lost if you leave this page.";

const leaving = () => {
  const unload = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(unload);

  return unload.defaultPrevented;
};

describe("EpisodeTitleForm drafts", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    push.mockClear();
  });

  it("keeps a title typed and not saved in the browser, with the title it was typed over", () => {
    renderForm();

    fireEvent.change(titleInput(), { target: { value: "Episode 1 — Dusk" } });

    expect(keptDraft()).toEqual({
      base: SAVED_TITLE,
      title: "Episode 1 — Dusk",
    });
    expect(
      screen.getByText(
        "Not saved. Kept in this browser until you update the title or discard the changes."
      )
    ).toBeTruthy();
  });

  it("puts a kept title back into the field after a reload, without saving it", () => {
    keepDraft("Episode 1 — Dusk");
    const action = vi.fn(() => Promise.resolve(null));

    renderForm(action);

    expect(titleInput().value).toBe("Episode 1 — Dusk");
    expect(
      screen.getByText(
        "Restored the title you had not saved. It is not saved until you update the title."
      )
    ).toBeTruthy();
    expect(action).not.toHaveBeenCalled();
  });

  it("sends the restored title when the operator updates the title", async () => {
    keepDraft("Episode 1 — Dusk");

    const action = vi.fn((_prevState: ActionForm.State, _formData: FormData) =>
      Promise.resolve(null)
    );

    renderForm(action);
    fireEvent.click(screen.getByRole("button", { name: "Update title" }));

    await waitFor(() => {
      expect(action).toHaveBeenCalledOnce();
    });
    expect(action.mock.calls[0]?.[1].get("title")).toBe("Episode 1 — Dusk");
  });

  it("drops a kept title once the episode holds another title, as it does after an update redirects", () => {
    keepDraft("Episode 1 — Dusk", "Episode 1 — Before");

    renderForm();

    expect(titleInput().value).toBe(SAVED_TITLE);
    expect(screen.getByText("Saved.")).toBeTruthy();
    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("drops a kept title that differs from the saved one only by whitespace the update trims", () => {
    keepDraft(`  ${SAVED_TITLE} `);

    renderForm();

    expect(titleInput().value).toBe(SAVED_TITLE);
    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("leaves alone a draft another tab keeps over a newer saved title", () => {
    renderForm();

    act(() => {
      keepDraft("Episode 1 — Noon", "Episode 1 — Morning");
      window.dispatchEvent(new StorageEvent("storage", { key: DRAFT_KEY }));
    });

    expect(titleInput().value).toBe(SAVED_TITLE);
    expect(keptDraft()).toEqual({
      base: "Episode 1 — Morning",
      title: "Episode 1 — Noon",
    });
  });

  it("ignores a kept value it cannot read", () => {
    window.localStorage.setItem(DRAFT_KEY, "Episode 1 — Dusk");

    renderForm();

    expect(titleInput().value).toBe(SAVED_TITLE);
  });

  it("offers no draft kept under another operator's, tenant's, episode's, or language's key", () => {
    keepDraft(
      "Someone else's title",
      SAVED_TITLE,
      "publira:web-admin:draft:episode-title:STAFF002:TENANT001:EP001:"
    );

    renderForm();

    expect(titleInput().value).toBe(SAVED_TITLE);
    expect(screen.getByText("Saved.")).toBeTruthy();
  });

  it("leaves a kept title out of a field the operator cannot edit", () => {
    keepDraft("Episode 1 — Dusk");

    render(
      <Fieldset disabled>
        <EpisodeTitleForm
          action={() => Promise.resolve(null)}
          draftKey={DRAFT_KEY}
          episodeId="EP001-ID"
          episodePublicId="EP001"
          initialTitle={SAVED_TITLE}
          seriesPublicId="SERIES001"
          tenantId="TENANT001"
        />
      </Fieldset>,
      { wrapper }
    );

    expect(titleInput().value).toBe(SAVED_TITLE);
    expect(keptDraft()).toMatchObject({ title: "Episode 1 — Dusk" });
  });

  it("forgets the kept title once the title is updated", async () => {
    renderForm(() => Promise.resolve({ message: "Title updated.", ok: true }));

    fireEvent.change(titleInput(), { target: { value: "Episode 1 — Dusk" } });
    fireEvent.click(screen.getByRole("button", { name: "Update title" }));

    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(titleInput().value).toBe("Episode 1 — Dusk");
  });

  it("keeps the title when the update is refused", async () => {
    renderForm(() =>
      Promise.resolve({
        message: "Could not update the title. Please try again later.",
        ok: false,
      })
    );

    fireEvent.change(titleInput(), { target: { value: "Episode 1 — Dusk" } });
    fireEvent.click(screen.getByRole("button", { name: "Update title" }));

    expect(
      await screen.findByText(
        "Could not update the title. Please try again later."
      )
    ).toBeTruthy();
    expect(keptDraft()).toMatchObject({ title: "Episode 1 — Dusk" });
  });

  it("puts the saved title back and forgets the draft when the changes are discarded", () => {
    keepDraft("Episode 1 — Dusk");

    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));

    expect(titleInput().value).toBe(SAVED_TITLE);
    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(screen.getByText("Saved.")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Discard changes" })
    ).toBeNull();
  });

  it("forgets the draft when the title is typed back to the saved one", () => {
    renderForm();

    fireEvent.change(titleInput(), { target: { value: "Episode 1 — Dusk" } });
    fireEvent.change(titleInput(), { target: { value: SAVED_TITLE } });

    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(screen.getByText("Saved.")).toBeTruthy();
  });

  it("asks before leaving only while the browser cannot keep the changes", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException(
        "The quota has been exceeded.",
        "QuotaExceededError"
      );
    });

    renderForm();

    fireEvent.change(titleInput(), { target: { value: "Episode 1 — Dusk" } });

    expect(screen.getByText(NOT_KEPT)).toBeTruthy();
    expect(leaving()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));

    expect(leaving()).toBe(false);
  });

  it("does not ask before leaving while the changes are kept", () => {
    renderForm();

    fireEvent.change(titleInput(), { target: { value: "Episode 1 — Dusk" } });

    expect(leaving()).toBe(false);
  });

  it("stops promising to keep the changes once another tab replaces the draft", () => {
    renderForm();

    fireEvent.change(titleInput(), { target: { value: "Episode 1 — Dusk" } });
    act(() => {
      keepDraft("Episode 1 — Noon");
      window.dispatchEvent(new StorageEvent("storage", { key: DRAFT_KEY }));
    });

    expect(titleInput().value).toBe("Episode 1 — Dusk");
    expect(screen.getByText(NOT_KEPT)).toBeTruthy();
    expect(leaving()).toBe(true);
  });

  it("holds a link to another route until the operator chooses to leave, while the changes are not kept", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException(
        "The quota has been exceeded.",
        "QuotaExceededError"
      );
    });

    render(
      <>
        <Link href="/series/SERIES001/episodes/EP001?locale=ja">日本語</Link>
        <EpisodeTitleForm
          action={() => Promise.resolve(null)}
          draftKey={DRAFT_KEY}
          episodeId="EP001-ID"
          episodePublicId="EP001"
          initialTitle={SAVED_TITLE}
          seriesPublicId="SERIES001"
          tenantId="TENANT001"
        />
      </>,
      { wrapper }
    );

    fireEvent.change(titleInput(), { target: { value: "Episode 1 — Dusk" } });

    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    screen.getByRole("link", { name: "日本語" }).dispatchEvent(click);

    expect(click.defaultPrevented).toBe(true);

    const dialog = await screen.findByRole("dialog", {
      name: "Leave this page?",
    });

    expect(
      screen.getByText(
        "The title you have not saved is not kept in this browser and is lost if you leave."
      )
    ).toBeTruthy();
    expect(push).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Leave" }));

    expect(push).toHaveBeenCalledWith(
      "/series/SERIES001/episodes/EP001?locale=ja"
    );
  });

  it("lets a link through while the changes are kept", () => {
    render(
      <>
        <Link href="/series/SERIES001/episodes/EP001?locale=ja">日本語</Link>
        <EpisodeTitleForm
          action={() => Promise.resolve(null)}
          draftKey={DRAFT_KEY}
          episodeId="EP001-ID"
          episodePublicId="EP001"
          initialTitle={SAVED_TITLE}
          seriesPublicId="SERIES001"
          tenantId="TENANT001"
        />
      </>,
      { wrapper }
    );

    fireEvent.change(titleInput(), { target: { value: "Episode 1 — Dusk" } });

    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    screen.getByRole("link", { name: "日本語" }).dispatchEvent(click);

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("reports nothing saved for a language the episode has no title in yet", () => {
    render(
      <EpisodeTitleForm
        action={() => Promise.resolve(null)}
        draftKey={DRAFT_KEY}
        episodeId="EP001-ID"
        episodePublicId="EP001"
        initialTitle=""
        seriesPublicId="SERIES001"
        tenantId="TENANT001"
        translated={false}
        translationLocale="en"
      />,
      { wrapper }
    );

    expect(screen.queryByText("Saved.")).toBeNull();
  });
});
