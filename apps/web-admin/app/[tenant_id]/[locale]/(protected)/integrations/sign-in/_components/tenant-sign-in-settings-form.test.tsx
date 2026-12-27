// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import type * as ActionForm from "@publira/ui-components/action-form";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";
import type { TenantSignInSettings } from "#lib/tenant-sign-in-settings";

import { TenantSignInSettingsForm } from "./tenant-sign-in-settings-form";

const { action } = vi.hoisted(() => ({
  action: {
    current: (): Promise<ActionForm.State> => Promise.resolve(null),
  },
}));

vi.mock("../_lib/actions", () => ({
  updateTenantSignInSettingsAction: () => action.current(),
}));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

const WEB_CLIENT_ID = "123456789012-abc123.apps.googleusercontent.com";

const MICROSOFT_CLIENT_ID = "11111111-2222-3333-4444-555555555555";

const unsetSettings: TenantSignInSettings = {
  apple: {
    bundleIdentifier: "",
    enabled: false,
    keyId: "",
    privateKeyConfigured: false,
    privateKeyHint: "",
    ready: false,
    servicesId: "",
    teamId: "",
  },
  google: {
    enabled: false,
    iosClientId: "",
    ready: false,
    webClientId: "",
  },
  microsoft: {
    clientId: "",
    clientSecretConfigured: false,
    clientSecretHint: "",
    enabled: false,
    ready: false,
  },
};

const savedSettings: TenantSignInSettings = {
  apple: {
    bundleIdentifier: "com.example.reader",
    enabled: true,
    keyId: "2X9R4HXF34",
    privateKeyConfigured: true,
    privateKeyHint: "••••••••wIBAQQg",
    ready: true,
    servicesId: "com.example.web",
    teamId: "ABCDE12345",
  },
  google: {
    enabled: false,
    iosClientId: "",
    ready: false,
    webClientId: WEB_CLIENT_ID,
  },
  microsoft: {
    clientId: "",
    clientSecretConfigured: false,
    clientSecretHint: "",
    enabled: false,
    ready: false,
  },
};

const microsoftSettings: TenantSignInSettings = {
  ...unsetSettings,
  microsoft: {
    clientId: MICROSOFT_CLIENT_ID,
    clientSecretConfigured: true,
    clientSecretHint: "••••••••t9Qz",
    enabled: true,
    ready: true,
  },
};

const EnglishConsole = ({ children }: { children: ReactNode }) => (
  <AdminLocaleTestProvider locale="en">{children}</AdminLocaleTestProvider>
);

const renderForm = async (ui: ReactNode) => {
  await act(() => {
    render(ui, { wrapper: EnglishConsole });
  });
};

const submitButton = () =>
  screen.getByRole<HTMLButtonElement>("button", {
    name: "Save the sign-in providers",
  });

const posted = (name: string) => {
  const { form } = submitButton();

  if (!form) {
    throw new Error("the save button belongs to no form");
  }

  return new FormData(form).get(name);
};

const textbox = (name: RegExp | string) =>
  screen.getByRole<HTMLInputElement>("textbox", { name });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  action.current = () => Promise.resolve(null);
});

describe("TenantSignInSettingsForm", () => {
  it("asks for the Apple key as a file or pasted text where none is stored", async () => {
    await renderForm(
      <TenantSignInSettingsForm
        initialSettings={unsetSettings}
        tenantId="TENANT001"
      />
    );

    expect(
      document.querySelector(
        'input[type="file"][name="apple_private_key_file"]'
      )
    ).not.toBeNull();
    expect(textbox("Or paste the contents").getAttribute("name")).toBe(
      "apple_private_key"
    );
    expect(posted("apple_private_key_mode")).toBe("replace");
    // The iOS bundle ID is edited under App links, and none is named there.
    expect(screen.queryByRole("textbox", { name: "iOS bundle ID" })).toBeNull();
    expect(screen.getAllByText("Not set").length).toBeGreaterThan(0);
  });

  it("shows what is saved, the key only as its mask, and each provider's state", async () => {
    await renderForm(
      <TenantSignInSettingsForm
        initialSettings={savedSettings}
        tenantId="TENANT001"
      />
    );

    expect(textbox("Private key (.p8)").value).toBe("••••••••wIBAQQg");
    expect(textbox("Services ID").value).toBe("com.example.web");
    expect(textbox(/Team ID/u).value).toBe("ABCDE12345");
    expect(textbox(/Key ID/u).value).toBe("2X9R4HXF34");
    expect(textbox("Web client ID").value).toBe(WEB_CLIENT_ID);
    expect(textbox("iOS bundle ID").value).toBe("com.example.reader");
    expect(textbox("iOS bundle ID").readOnly).toBe(true);
    expect(posted("apple_private_key_mode")).toBe("keep");
    expect(posted("apple_private_key_configured")).toBe("1");
    expect(screen.getByText("Offered")).toBeDefined();
    expect(screen.getByText("Off")).toBeDefined();
  });

  it("says the site does not offer Apple saved without a Services ID", async () => {
    await renderForm(
      <TenantSignInSettingsForm
        androidApplicationId="com.example.reader"
        initialSettings={{
          ...savedSettings,
          apple: { ...savedSettings.apple, servicesId: "" },
        }}
        tenantId="TENANT001"
      />
    );

    expect(
      screen.getByText("Not shown. Enter a Services ID to show it on the site.")
    ).toBeDefined();
    expect(
      screen.getByText(
        "Not shown. Enter a Services ID and name the Android app under App links to show it in the Android app."
      )
    ).toBeDefined();
    expect(screen.getAllByText("Shown")).toHaveLength(1);
    // Google is off, so only Apple says where its button is.
    expect(screen.getAllByText("Where readers see its button")).toHaveLength(1);
  });

  it("says the site does not offer Google saved without a Web client ID", async () => {
    await renderForm(
      <TenantSignInSettingsForm
        androidApplicationId=""
        initialSettings={{
          ...savedSettings,
          google: {
            enabled: true,
            iosClientId: "123456789012-def456.apps.googleusercontent.com",
            ready: true,
            webClientId: "",
          },
        }}
        tenantId="TENANT001"
      />
    );

    expect(
      screen.getByText(
        "Not shown. Enter a Web client ID to show it on the site."
      )
    ).toBeDefined();
    expect(
      screen.getByText(
        "Not shown. Enter a Web client ID to show it in the Android app."
      )
    ).toBeDefined();
    // Whether the iOS app shows it also depends on the client the app was
    // built with, which the console cannot see.
    expect(
      screen.getByText("Shown in an iOS app built with this iOS client ID.")
    ).toBeDefined();
  });

  it("says why Apple's Android app has no answer when App links could not be read", async () => {
    const failure = "Could not load the app links. Please try again later.";
    await renderForm(
      <TenantSignInSettingsForm
        appLinksErrorMessage={failure}
        initialSettings={savedSettings}
        tenantId="TENANT001"
      />
    );

    expect(screen.getByText("Site")).toBeDefined();
    expect(screen.getByText("iOS app")).toBeDefined();
    expect(screen.getByText("Android app")).toBeDefined();
    // Apple's Android row, and Microsoft's redirect URIs.
    expect(screen.getAllByText(failure)).toHaveLength(2);
  });

  it("posts a removal until the operator keeps the key again", async () => {
    await renderForm(
      <TenantSignInSettingsForm
        initialSettings={savedSettings}
        tenantId="TENANT001"
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(posted("apple_private_key_mode")).toBe("clear");
    expect(
      screen.getByText("The stored key is removed when you save.")
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Keep the key" }));
    expect(posted("apple_private_key_mode")).toBe("keep");
  });

  it("posts each provider's switch as the operator leaves it", async () => {
    await renderForm(
      <TenantSignInSettingsForm
        initialSettings={savedSettings}
        tenantId="TENANT001"
      />
    );

    expect(posted("apple_enabled")).toBe("on");
    expect(posted("google_enabled")).toBeNull();

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Offer Sign in with Apple" })
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Offer Sign in with Google" })
    );

    expect(posted("apple_enabled")).toBeNull();
    expect(posted("google_enabled")).toBe("on");
    // Switched off, a provider still posts its fields, so the save keeps them.
    expect(posted("apple_team_id")).toBe("ABCDE12345");
  });

  it("shows Microsoft's app registration, its secret only as a mask, and where its button shows", async () => {
    await renderForm(
      <TenantSignInSettingsForm
        callbackUrls={{
          microsoft: "https://comics.example/api/v1/auth/microsoft/callback",
        }}
        initialSettings={microsoftSettings}
        tenantId="TENANT001"
      />
    );

    expect(textbox(/^Application \(client\) ID/u).value).toBe(
      MICROSOFT_CLIENT_ID
    );
    expect(textbox("Client secret").value).toBe("••••••••t9Qz");
    expect(posted("microsoft_enabled")).toBe("on");
    expect(posted("credential_microsoft_client_secret_mode")).toBe("keep");
    expect(posted("credential_microsoft_client_secret")).toBeNull();
    expect(
      screen.getByText("https://comics.example/api/v1/auth/microsoft/callback")
    ).toBeDefined();
    expect(screen.getByText("Site")).toBeDefined();
    expect(screen.getByText("Android app")).toBeDefined();
    expect(screen.getAllByText("Shown")).toHaveLength(2);
    expect(screen.getByText("iOS app")).toBeDefined();
    expect(
      screen.getByText(
        "Not shown. The iOS app shows Microsoft only beside Apple, so it needs Sign in with Apple shown in the iOS app."
      )
    ).toBeDefined();
  });

  it("shows the redirect URI of each app named under App links", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await renderForm(
      <TenantSignInSettingsForm
        appRedirectUris={{
          android: "msauth://com.example.comics/auth",
          ios: "msauth.com.example.reader://auth",
        }}
        initialSettings={unsetSettings}
        tenantId="TENANT001"
      />
    );

    expect(screen.getByText("msauth.com.example.reader://auth")).toBeDefined();
    expect(screen.getByText("msauth://com.example.comics/auth")).toBeDefined();
    expect(screen.getByText(/Mobile and desktop applications/u)).toBeDefined();

    await act(() => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "Copy the Android app's redirect URI",
        })
      );
    });
    expect(writeText).toHaveBeenLastCalledWith(
      "msauth://com.example.comics/auth"
    );

    await act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: "Copy the iOS app's redirect URI" })
      );
    });
    expect(writeText).toHaveBeenLastCalledWith(
      "msauth.com.example.reader://auth"
    );
  });

  it("shows no redirect URI for an app App links does not name", async () => {
    await renderForm(
      <TenantSignInSettingsForm
        appRedirectUris={{ ios: "msauth.com.example.reader://auth" }}
        initialSettings={unsetSettings}
        tenantId="TENANT001"
      />
    );

    expect(screen.getByText("App redirect URIs")).toBeDefined();
    expect(
      screen.queryByRole("button", {
        name: "Copy the Android app's redirect URI",
      })
    ).toBeNull();

    cleanup();
    await renderForm(
      <TenantSignInSettingsForm
        appRedirectUris={{}}
        initialSettings={unsetSettings}
        tenantId="TENANT001"
      />
    );

    expect(screen.queryByText("App redirect URIs")).toBeNull();
  });

  it("says why the redirect URIs are missing when App links could not be read", async () => {
    await renderForm(
      <TenantSignInSettingsForm
        appLinksErrorMessage="Could not load the app links. Please try again later."
        initialSettings={unsetSettings}
        tenantId="TENANT001"
      />
    );

    expect(screen.getByText("App redirect URIs")).toBeDefined();
    expect(
      screen.getByText("Could not load the app links. Please try again later.")
    ).toBeDefined();
  });

  it("replaces, removes, or keeps the stored Microsoft client secret", async () => {
    await renderForm(
      <TenantSignInSettingsForm
        initialSettings={microsoftSettings}
        tenantId="TENANT001"
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(posted("credential_microsoft_client_secret_mode")).toBe("replace");

    const secret = screen.getByLabelText<HTMLInputElement>("Client secret");
    expect(secret.type).toBe("password");
    fireEvent.change(secret, { target: { value: "new-secret" } });
    expect(posted("credential_microsoft_client_secret")).toBe("new-secret");

    fireEvent.click(screen.getByRole("button", { name: "Cancel the change" }));
    expect(posted("credential_microsoft_client_secret_mode")).toBe("keep");

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(posted("credential_microsoft_client_secret_mode")).toBe("clear");
    expect(screen.getByText("Removed when you save.")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(posted("credential_microsoft_client_secret_mode")).toBe("keep");
  });

  it("keeps the value typed and names the refused field beside it", async () => {
    const refusal =
      "Enter a client ID ending in .apps.googleusercontent.com, as the Google Cloud console shows it.";

    action.current = vi.fn((): Promise<ActionForm.State> =>
      Promise.resolve({
        fieldErrors: { google_ios_client_id: refusal },
        message: "Please check the information you entered.",
        ok: false,
      })
    );
    await renderForm(
      <TenantSignInSettingsForm
        initialSettings={savedSettings}
        tenantId="TENANT001"
      />
    );

    fireEvent.change(textbox("iOS client ID"), {
      target: { value: "ios.example.com" },
    });
    await act(() => {
      fireEvent.click(submitButton());
    });

    await waitFor(() => {
      expect(screen.getByText(refusal)).toBeDefined();
    });
    expect(textbox("iOS client ID").value).toBe("ios.example.com");
  });

  it("shows each provider the callback URL to register", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await renderForm(
      <TenantSignInSettingsForm
        callbackUrls={{
          apple: "https://comics.example/api/v1/auth/apple/callback",
          google: "https://comics.example/api/v1/auth/google/callback",
        }}
        initialSettings={savedSettings}
        tenantId="TENANT001"
      />
    );

    expect(
      screen.getByText("https://comics.example/api/v1/auth/apple/callback")
    ).toBeDefined();
    expect(
      screen.getByText("https://comics.example/api/v1/auth/google/callback")
    ).toBeDefined();

    const [appleCopy, googleCopy] = screen.getAllByRole<HTMLButtonElement>(
      "button",
      { name: "Copy the callback URL" }
    );

    expect(appleCopy?.matches(":disabled")).toBe(false);
    await act(() => {
      fireEvent.click(googleCopy);
    });
    expect(writeText).toHaveBeenCalledWith(
      "https://comics.example/api/v1/auth/google/callback"
    );
  });

  it("shows the Android app's Apple callback URL beside the storefront's", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await renderForm(
      <TenantSignInSettingsForm
        callbackUrls={{
          apple: "https://comics.example/api/v1/auth/apple/callback",
          appleAndroid:
            "https://comics.example/api/v1/auth/apple/callback/android",
        }}
        initialSettings={savedSettings}
        tenantId="TENANT001"
      />
    );

    expect(screen.getByText("Android app callback URL")).toBeDefined();
    expect(
      screen.getByText(
        "https://comics.example/api/v1/auth/apple/callback/android"
      )
    ).toBeDefined();

    const [, androidCopy] = screen.getAllByRole<HTMLButtonElement>("button", {
      name: "Copy the callback URL",
    });

    await act(() => {
      fireEvent.click(androidCopy);
    });
    expect(writeText).toHaveBeenCalledWith(
      "https://comics.example/api/v1/auth/apple/callback/android"
    );
  });

  it("leaves the callback URL out while the tenant has no domain", async () => {
    await renderForm(
      <TenantSignInSettingsForm
        initialSettings={savedSettings}
        tenantId="TENANT001"
      />
    );

    expect(
      screen.queryByRole("button", { name: "Copy the callback URL" })
    ).toBeNull();
  });

  it("shows the sender to register with Apple's private email relay", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await renderForm(
      <TenantSignInSettingsForm
        emailSender="noreply@mail.example.com"
        initialSettings={savedSettings}
        tenantId="TENANT001"
      />
    );

    expect(screen.getByText("Email sender")).toBeDefined();
    expect(screen.getByText("noreply@mail.example.com")).toBeDefined();
    expect(
      screen.getByText(/Sign in with Apple for Email Communication/u)
    ).toBeDefined();

    const copy = screen.getByRole<HTMLButtonElement>("button", {
      name: "Copy the sender address",
    });

    expect(copy.matches(":disabled")).toBe(false);
    await act(() => {
      fireEvent.click(copy);
    });
    expect(writeText).toHaveBeenCalledWith("noreply@mail.example.com");
  });

  it("says no sender is set where the tenant's mail names none", async () => {
    await renderForm(
      <TenantSignInSettingsForm
        emailSender=""
        initialSettings={savedSettings}
        tenantId="TENANT001"
      />
    );

    expect(
      screen.getByText("Not set. No sender is set for the tenant's mail yet.")
    ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Copy the sender address" })
    ).toBeNull();
  });

  it("says why the sender could not be read and keeps the settings editable", async () => {
    await renderForm(
      <TenantSignInSettingsForm
        emailSenderErrorMessage="Could not load the email sender. Please try again later."
        initialSettings={savedSettings}
        tenantId="TENANT001"
      />
    );

    expect(
      screen.getByText(
        "Could not load the email sender. Please try again later."
      )
    ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Copy the sender address" })
    ).toBeNull();
    expect(textbox("Services ID").matches(":disabled")).toBe(false);
    expect(submitButton().disabled).toBe(false);
  });

  it("keeps saving closed when the settings could not be read", async () => {
    await renderForm(
      <TenantSignInSettingsForm
        loadErrorMessage="Could not load the sign-in providers. Please try again later."
        tenantId="TENANT001"
      />
    );

    expect(
      screen.getByText(
        "Could not load the sign-in providers. Please try again later."
      )
    ).toBeDefined();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(submitButton().disabled).toBe(true);
  });
});
