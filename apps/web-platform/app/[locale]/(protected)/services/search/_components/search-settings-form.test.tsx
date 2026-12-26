// @vitest-environment jsdom

import {
  SECRET_UPDATE_MODE_REPLACE,
  SECRET_UPDATE_MODE_UNCHANGED,
} from "@publira/utils/secret-update";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageProps } from "#components/message";
import { PlatformCatalogProvider } from "#components/platform-messages-context";
import { getMessagesFor, loadPlatformClientMessages } from "#lib/messages";
import type { PlatformMessageAccessor } from "#lib/messages";
import type { PlatformSearchSettings } from "#lib/search-settings-shared";

import { SearchSettingsForm } from "./search-settings-form";

/** The catalog the mocked `<Message>` renders from, once a test resolves it. */
interface CatalogState {
  t?: PlatformMessageAccessor;
}

const state = vi.hoisted((): CatalogState => ({}));

// `<Message>` is an async Server Component that only the Next.js compiler can
// render. The catalog is the real one, resolved ahead so the tree renders
// without suspending.
vi.mock("#components/message", () => ({
  Message: ({ message, values }: MessageProps) => state.t?.(message, values),
}));

const actions = vi.hoisted(() => ({
  testPlatformSearchConnectionAction: vi.fn(),
  updatePlatformSearchSettingsAction: vi.fn(),
}));

vi.mock("../_lib/actions", () => actions);

const storedSettings: PlatformSearchSettings = {
  analysis: "{}",
  buildFailure: null,
  buildState: "serving",
  defaultAnalysis: true,
  engine: "opensearch",
  hasPassword: true,
  index: "publira-catalog",
  localeAnalyses: {},
  revision: 3n,
  serving: {
    engine: "opensearch",
    index: "publira-catalog",
    revision: 3n,
    since: "2026-10-01T00:00:00Z",
    url: "https://search.example.com",
  },
  url: "https://search.example.com",
  username: "publira",
};

const messages = loadPlatformClientMessages("en");

const withMessages = (children: ReactNode) => (
  <Suspense fallback={null}>
    <PlatformCatalogProvider locale="en-US" messages={messages}>
      {children}
    </PlatformCatalogProvider>
  </Suspense>
);

const renderForm = async (settings: PlatformSearchSettings) => {
  let rendered: ReturnType<typeof render> | undefined;
  await act(async () => {
    rendered = render(withMessages(<SearchSettingsForm settings={settings} />));
    await messages;
  });

  if (!rendered) {
    throw new Error("The form did not render.");
  }

  return rendered;
};

/** The form data the last call of `action` was submitted with. */
const submitted = (action: ReturnType<typeof vi.fn>): FormData => {
  const formData = action.mock.calls.at(-1)?.[1];

  if (!(formData instanceof FormData)) {
    throw new TypeError("The action was not submitted.");
  }

  return formData;
};

beforeEach(async () => {
  state.t = await getMessagesFor("en");
  actions.updatePlatformSearchSettingsAction.mockResolvedValue({
    message: "Search settings saved.",
    ok: true,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("SearchSettingsForm", () => {
  it("never shows the stored password, and a save that leaves it alone keeps it", async () => {
    await renderForm(storedSettings);

    expect(screen.getByText("Saved (hidden)")).toBeTruthy();
    expect(screen.queryByLabelText(/^Password/u)).toBeNull();
    expect(screen.getByRole("textbox", { name: /^Username/u })).toHaveProperty(
      "value",
      "publira"
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Save search settings" })
    );
    await screen.findByText("Search settings saved.");

    const formData = submitted(actions.updatePlatformSearchSettingsAction);
    expect(formData.get("engine")).toBe("opensearch");
    expect(formData.get("credential_mode")).toBe("basic");
    expect(formData.get("password_update_mode")).toBe(
      String(SECRET_UPDATE_MODE_UNCHANGED)
    );
    expect(formData.get("password")).toBeNull();
  });

  it("shows the refusal to keep the stored password for another URL on the password field", async () => {
    const refusal =
      "The saved password is kept only for the URL it was saved for. To save another URL, choose Replace credentials and enter the username and the password again.";

    actions.updatePlatformSearchSettingsAction.mockResolvedValue({
      fieldErrors: { password: refusal },
      message: "Please check the information you entered.",
      ok: false,
    });
    await renderForm(storedSettings);

    fireEvent.change(screen.getByRole("textbox", { name: /^URL/u }), {
      target: { value: "https://search.elsewhere.example" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save search settings" })
    );

    const message = await screen.findByText(refusal);
    const formData = submitted(actions.updatePlatformSearchSettingsAction);
    expect(formData.get("url")).toBe("https://search.elsewhere.example");
    expect(formData.get("password_update_mode")).toBe(
      String(SECRET_UPDATE_MODE_UNCHANGED)
    );
    const replace = screen.getByRole("button", { name: "Replace credentials" });
    expect(replace.parentElement?.parentElement?.contains(message)).toBe(true);
  });

  it("asks for a new password, and sends it, only once the operator replaces the credential", async () => {
    await renderForm(storedSettings);

    fireEvent.click(
      screen.getByRole("button", { name: "Replace credentials" })
    );
    fireEvent.change(screen.getByLabelText(/^Password/u), {
      target: { value: "n3w-s3cret" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save search settings" })
    );
    await screen.findByText("Search settings saved.");

    const formData = submitted(actions.updatePlatformSearchSettingsAction);
    expect(formData.get("password_update_mode")).toBe(
      String(SECRET_UPDATE_MODE_REPLACE)
    );
    expect(formData.get("password")).toBe("n3w-s3cret");
  });

  it("leaves nothing to fill in or test once PostgreSQL is chosen", async () => {
    await renderForm(storedSettings);
    expect(screen.getByLabelText(/^URL/u)).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "PostgreSQL" }));

    expect(screen.queryByLabelText(/^URL/u)).toBeNull();
    expect(screen.queryByText("Authentication")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Test connection" })
    ).toBeNull();
  });

  it("offers a new engine's fields empty, with no authentication", async () => {
    await renderForm({
      ...storedSettings,
      engine: "sql",
      hasPassword: false,
      index: "",
      url: "",
      username: "",
    });
    expect(screen.queryByLabelText(/^URL/u)).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Elasticsearch" }));

    expect(screen.getByLabelText(/^URL/u)).toHaveProperty("value", "");
    expect(
      screen.getByRole("radio", { name: "No authentication" })
    ).toHaveProperty("ariaChecked", "true");
  });

  it.each([
    [
      ["analysis-icu", "analysis-nori"],
      true,
      "Plugins: analysis-icu, analysis-nori",
    ],
    [[], true, "Plugins: none"],
    [[], false, "Plugins: the engine didn't list them to this user."],
  ])(
    "lists the plugins a tested engine has (%j, listed %s)",
    async (plugins, pluginsListed, line) => {
      actions.testPlatformSearchConnectionAction.mockResolvedValue({
        message: "The connection works.",
        ok: true,
        result: {
          plugins,
          pluginsListed,
          failure: "",
          product: "OpenSearch",
          succeeded: true,
          version: "3.2.0",
        },
      });
      await renderForm(storedSettings);

      fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

      const results = await screen.findByRole("list", {
        name: "Connection test results",
      });

      expect(
        within(results)
          .getAllByRole("listitem")
          .map((item) => item.textContent)
      ).toEqual(["Engine: OpenSearch 3.2.0", line]);
      expect(screen.getByText("The connection works.")).toBeTruthy();
    }
  );

  it.each([
    [
      "the URL",
      () => {
        fireEvent.change(screen.getByRole("textbox", { name: /^URL/u }), {
          target: { value: "https://search-2.example.com" },
        });
      },
    ],
    [
      "the engine",
      () => {
        fireEvent.click(screen.getByRole("radio", { name: "Elasticsearch" }));
      },
    ],
    [
      "the credential",
      () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Replace credentials" })
        );
      },
    ],
    [
      "the authentication",
      () => {
        fireEvent.click(
          screen.getByRole("radio", { name: "No authentication" })
        );
      },
    ],
  ])(
    "drops a connection test result once %s it was run with changes",
    async (_value, change) => {
      actions.testPlatformSearchConnectionAction.mockResolvedValue({
        message: "The connection works.",
        ok: true,
        result: {
          failure: "",
          plugins: [],
          pluginsListed: true,
          product: "OpenSearch",
          succeeded: true,
          version: "3.2.0",
        },
      });
      await renderForm(storedSettings);

      fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
      await screen.findByRole("list", { name: "Connection test results" });

      change();

      expect(
        screen.queryByRole("list", { name: "Connection test results" })
      ).toBeNull();
      expect(screen.queryByText(/^The connection works/u)).toBeNull();
    }
  );

  it("keeps a connection test result while only the index alias changes", async () => {
    actions.testPlatformSearchConnectionAction.mockResolvedValue({
      message: "The connection works.",
      ok: true,
      result: {
        failure: "",
        plugins: [],
        pluginsListed: true,
        product: "OpenSearch",
        succeeded: true,
        version: "3.2.0",
      },
    });
    await renderForm(storedSettings);

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await screen.findByRole("list", { name: "Connection test results" });

    fireEvent.change(screen.getByRole("textbox", { name: /^Index alias/u }), {
      target: { value: "publira-catalog-2" },
    });

    expect(
      screen.getByRole("list", { name: "Connection test results" })
    ).toBeTruthy();
  });

  // A save refreshes the page with the settings it wrote, which reach the
  // mounted form as new defaults.
  it("shows the saved settings without changing a mounted field's default", async () => {
    const consoleError = vi.spyOn(console, "error");
    const { rerender } = await renderForm(storedSettings);

    rerender(
      withMessages(
        <SearchSettingsForm
          settings={{
            ...storedSettings,
            revision: 4n,
            url: "https://search-2.example.com",
          }}
        />
      )
    );

    expect(screen.getByLabelText(/^URL/u)).toHaveProperty(
      "value",
      "https://search-2.example.com"
    );
    expect(consoleError).not.toHaveBeenCalledWith(
      expect.stringContaining("Base UI")
    );
  });
});
